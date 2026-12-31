// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { unpackDirectory } from '@tabula/bridge';
import { decodeDirectoryFlags, decodeListing } from '../attributes';

const encoded = (name: string) => Buffer.from(name, 'utf16le').toString('base64');

describe('large directory attributes', () => {
  it('accepts a complete empty scan and keeps hidden, system and cloud attributes distinct', () => {
    expect(decodeDirectoryFlags('.\r\n').size).toBe(0);
    const data = decodeDirectoryFlags([
      '1:' + encoded('隐藏 1.txt'),
      '2:' + encoded('system'),
      '3:' + encoded('both'),
      '8:' + encoded('local'),
      '7:4294967297:1700010000777:' + encoded('云 🐣'),
      '.', '',
    ].join('\r\n'));
    expect(Object.fromEntries(data)).toEqual({
      '隐藏 1.txt': { isHidden: true },
      system: { isSystem: true },
      both: { isSystem: true, isHidden: true },
      local: { cloudState: 'local' },
      '云 🐣': { isHidden: true, isSystem: true, cloudState: 'online', size: 4294967297, mtime: 1700010000777 },
    });
  });
  it('rejects incomplete, malformed or duplicated entries instead of returning partial results', () => {
    const item = '1:' + encoded('文');
    for (const bad of ['', item, item + '\n' + item + '\n.', '99:QQA=\n.', '4:abc:3:QQA=\n.', '4:QQA=\n.']) {
      expect(() => decodeDirectoryFlags(bad)).toThrow();
    }
  });
});

// WindowsDirectoryFlags uses UTF-16 names and little-endian binary statistics.
function record(name: string, mode = 0o100666) {
  const filename = Buffer.from(name, 'utf16le');
  const out = Buffer.alloc(2 + filename.length + 54);
  out.writeUInt16LE(filename.length);
  filename.copy(out, 2);
  const start = 2 + filename.length;
  out.writeUInt16LE(mode, start);
  out.writeUInt32LE(0xfffffff1, start + 2);
  [123, 4294967311, 900.5, 1001.75, 2002.375, 2050.125].forEach((n, i) => out.writeDoubleLE(n, start + 6 + i * 8));
  return out;
}

describe('large directory metadata', () => {
  const name = '测试 🐣.TXT';
  const hidden = 'other.txt';
  const end = Buffer.from('\0\0' + '1:' + encoded(hidden) + '\r\n.\r\n', 'ascii');

  it('matches the exact name independently of listing order, retaining file identity, timestamps and flags', () => {
    const listing = decodeListing(Buffer.concat([record('b.txt'), record(name, 0o100444), end]));
    expect(listing.localFile?.(name, 'D:/test/' + name)).toEqual({
      name, path: 'D:/test/' + name, mode: 0o100444, ext: '.txt', size: 4294967311,
      birthtime: 900.5, atime: 1001.75, mtime: 2002.375, ctime: 2050.125,
      isDirectory: false, isFile: true, isSymlink: false, fileId: '4294967281:123:2050.125',
    });
    expect(listing.localFile?.('B.txt', 'B.txt')).toBeUndefined();
    expect(listing.localFile?.(hidden, hidden)).toBeUndefined();
    expect(listing.flags.get(hidden)).toEqual({ isHidden: true });
    expect(listing.localFile?.('b.txt', 'b.txt')?.mode).toBe(0o100666);
  });

  it('falls back to normal stat on unsupported systems while preserving sparse online metadata', () => {
    const listing = decodeListing(Buffer.from('\0\0' + '4:513:1234:' + encoded(name) + '\n.\n'));
    expect(listing.localFile?.(name, name)).toBeUndefined();
    expect(listing.flags.get(name)).toEqual({ cloudState: 'online', size: 513, mtime: 1234 });
  });

  it('packs in readdir order and refuses to pair changed names, missing stats or flags by position', () => {
    const files = [{ name }, { name: 'other.TXT' }];
    const first = record(name, 0o100444), second = record(files[1].name);
    const complete = Buffer.from('\0\0.\r\n');
    const native = Buffer.concat([first, second, complete]);
    const ordered = attributes(native);
    expect(ordered).toStrictEqual(attributes(Buffer.concat([second, first, complete])));
    expect(ordered[0]).toMatchObject({ name, ext: '.txt', mode: 0o100444 });
    expect(ordered[1]).toMatchObject({ name: files[1].name, mode: 0o100666 });
    // Concurrent appends can land before, between or after the requested
    // rows. Missing originals and special entries still require fallback.
    const extra = record('000-new.txt');
    expect(attributes(Buffer.concat([extra, first, second, complete]))).toStrictEqual(ordered);
    expect(attributes(Buffer.concat([first, extra, second, complete]))).toStrictEqual(ordered);
    expect(attributes(Buffer.concat([first, second, extra, complete]))).toStrictEqual(ordered);
    expect(decodeListing(Buffer.concat([extra, first, record('newer'), complete]), files).records).toBeUndefined();
    expect(decodeListing(Buffer.concat([first, second, extra, end]), files).records).toBeUndefined();
    const raced = decodeListing(native, [{ name: 'renamed' }, files[1]]);
    expect(raced.records).toBeUndefined();
    expect(raced.localFile?.('renamed', 'C:/renamed')).toBeUndefined();
    expect(decodeListing(Buffer.concat([first, complete]), files).records).toBeUndefined();
    expect(decodeListing(Buffer.concat([first, end]), files).flags.get(hidden)).toEqual({ isHidden: true });
    for (const bad of [native.subarray(0, -3), native.subarray(0, -6), Buffer.concat([record(name, 0), second, complete]),
      Buffer.concat([first, first, complete])]) expect(() => decodeListing(bad, files)).toThrow();

    function attributes(output: Buffer) {
      const { records } = decodeListing(output, files);
      expect(records?.byteLength).toBe(108);
      return unpackDirectory({ path: 'C:/', prefix: 'C:/', total: 2, names: JSON.stringify(files.map(f => f.name)), records: records! }).entries;
    }
  });

  it('rejects truncation, invalid modes, conflicting attributes, odd names and duplicates', () => {
    const row = record(name);
    for (const bad of [[row], [row.subarray(0, -6), end], [record(name, 0), end],
      [record(hidden), end], [Buffer.from([1, 0, 4]), end], [row, row, end]]) {
      expect(() => decodeListing(Buffer.concat(bad))).toThrow();
    }
  });
});
