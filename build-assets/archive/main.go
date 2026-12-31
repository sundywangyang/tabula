// Each invocation runs inside a single-use JS worker. The codecs only receive
// a byte buffer, never a filesystem path, a destination or command-line flags.
package main

import (
	"bytes"
	"compress/bzip2"
	"errors"
	"hash/crc32"
	"io"
	"strings"
	"syscall/js"
	"unicode/utf8"

	"github.com/bodgit/sevenzip"
	"github.com/nwaples/rardecode/v2"
)

const limit = 256 << 20

var (
	invalid     = errors.New("invalid archive")
	badChecksum = errors.New("content checksum mismatch")
)

// The worker vets the original path and cumulative size before allocating
// output. No bytes are returned to the app until the entire request succeeds.
func want(job js.Value, name string, size, packed int64, dir bool) (bool, error) {
	if !utf8.ValidString(name) || size < 0 || size > 1<<53-1 {
		return false, invalid
	}
	name = strings.ReplaceAll(name, "\\", "/")
	if dir {
		name = strings.TrimSuffix(name, "/")
	}
	action := job.Call("entry", name, size, packed, dir).Int()
	if action < 0 || (action > 0 && (dir || size > limit)) {
		return false, invalid
	}
	return action > 0, nil
}

func copyFile(job js.Value, src io.Reader, size int64, checksum uint32) error {
	buf := make([]byte, size)
	// A RAR reader can report a checksum error with the final bytes.
	// io.ReadFull would ignore that error once the buffer is full.
	var extra [1]byte
	for offset := 0; ; {
		dst := buf[offset:]
		if len(dst) == 0 {
			dst = extra[:]
		}
		n, err := src.Read(dst)
		offset += n
		if err == io.EOF && offset == len(buf) {
			break
		}
		if err != nil {
			return err
		}
		if n == 0 || offset > len(buf) {
			return invalid
		}
	}
	if checksum != 0 && crc32.ChecksumIEEE(buf) != checksum {
		return badChecksum
	}
	out := js.Global().Get("Uint8Array").New(len(buf))
	js.CopyBytesToJS(out, buf)
	job.Call("content", out)
	return nil
}

func decode7z(job js.Value, raw []byte) error {
	r, err := sevenzip.NewReaderWithPassword(bytes.NewReader(raw), int64(len(raw)), job.Get("password").String())
	if err != nil {
		return err
	}
	for _, f := range r.File {
		mode := f.Mode()
		if !mode.IsRegular() && !mode.IsDir() {
			return invalid
		}
		read, err := want(job, f.Name, int64(f.UncompressedSize), 0, mode.IsDir())
		if err != nil {
			return err
		}
		if read {
			src, err := f.Open()
			if err != nil {
				return err
			}
			err = copyFile(job, src, int64(f.UncompressedSize), f.CRC32)
			closeErr := src.Close()
			if err != nil {
				return err
			}
			if closeErr != nil {
				return closeErr
			}
		}
	}
	return nil
}

func decodeRAR(job js.Value, raw []byte) error {
	r, err := rardecode.NewReader(bytes.NewReader(raw), rardecode.MaxDictionarySize(limit))
	if err != nil {
		return err
	}
	for {
		f, err := r.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if f.Encrypted || f.HeaderEncrypted {
			return rardecode.ErrArchivedFileEncrypted
		}
		if f.UnKnownSize || f.LinkType != 0 || (!f.Mode().IsRegular() && !f.Mode().IsDir()) {
			return invalid
		}
		read, err := want(job, f.Name, f.UnPackedSize, f.PackedSize, f.IsDir)
		if err != nil {
			return err
		}
		if read {
			if err := copyFile(job, r, f.UnPackedSize, 0); err != nil {
				return err
			}
		}
	}
}

// A .bz2 stream has no directory or stored file name. Count the output
// without buffering it for listing, then decode only when selected.
func decodeBzip2(job js.Value, raw []byte) error {
	open := func() io.Reader { return bzip2.NewReader(bytes.NewReader(raw)) }
	size, err := io.Copy(io.Discard, io.LimitReader(open(), limit+1))
	if err != nil || size > limit {
		return invalid
	}
	read, err := want(job, job.Get("member").String(), size, int64(len(raw)), false)
	if err != nil || !read {
		return err
	}
	return copyFile(job, open(), size, 0)
}

func main() {
	job := js.Global().Get("archiveJob")
	defer func() {
		if recover() != nil {
			job.Set("status", "invalid")
		}
	}()
	input := job.Get("bytes")
	raw := make([]byte, input.Length())
	js.CopyBytesToGo(raw, input)
	var err error
	if job.Get("format").String() == "bz2" {
		err = decodeBzip2(job, raw)
	} else if job.Get("format").String() == "rar" {
		err = decodeRAR(job, raw)
	} else {
		err = decode7z(job, raw)
	}
	var readErr *sevenzip.ReadError
	switch {
	case err == nil:
		job.Set("status", "ok")
	case errors.Is(err, badChecksum):
		job.Set("status", "checksum")
	case (errors.As(err, &readErr) && readErr.Encrypted) ||
		errors.Is(err, rardecode.ErrArchiveEncrypted) || errors.Is(err, rardecode.ErrArchivedFileEncrypted):
		job.Set("status", "encrypted")
	default:
		job.Set("status", "invalid")
	}
}
