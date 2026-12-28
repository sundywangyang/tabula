import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';

type Dimensions = { width: number; height: number };
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);

/** Shell thumbnails have already been scaled. Keep the original dimensions
 * without decoding the full image. Unknown or incomplete headers fall back
 * to the existing nativeImage decoder. */
function dimensions(header: Buffer): Dimensions | undefined {
  if (header.length >= 24 && header.subarray(0, 8).equals(pngSignature)
    && header.readUInt32BE(8) === 13 && header.toString('ascii', 12, 16) === 'IHDR') {
    return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
  }
  if (header[0] !== 0xff || header[1] !== 0xd8) return;

  // JPEG segment lengths include the two length bytes, but not the marker.
  let offset = 2;
  while (offset < header.length && header[offset] === 0xff) {
    while (header[offset] === 0xff) offset++;
    const marker = header[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > header.length) return;
    const length = header.readUInt16BE(offset);
    if (length < 2 || offset + length > header.length) return;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8) return;
      return { width: header.readUInt16BE(offset + 5), height: header.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
}

export type RasterInfo = Dimensions & { fingerprint?: string };

// Only thumbnail slots borrow these buffers. Never retain source files or an
// extra decoded bitmap in order to recognize duplicate images.
const BLOCK_SIZE = 64 * 1024;
const MAX_FINGERPRINT_SIZE = 1024 * 1024;
const buffers: Buffer[] = [];

export async function readRasterInfo(
  filePath: string, size: number, hasSizePeer: () => boolean,
): Promise<RasterInfo | undefined> {
  if (!/\.(png|jpe?g)$/i.test(filePath)) return;
  const file = await fs.open(filePath, 'r');
  const buffer = buffers.pop() ?? Buffer.allocUnsafe(BLOCK_SIZE);
  try {
    const fingerprint = size <= MAX_FINGERPRINT_SIZE && !filePath.startsWith('\\\\') && hasSizePeer();
    const limit = !fingerprint && /\.png$/i.test(filePath) ? 24 : BLOCK_SIZE;
    const { bytesRead } = await file.read(buffer, 0, Math.min(size, limit), 0);
    const info = dimensions(buffer.subarray(0, bytesRead));
    if (!info || !info.width || !info.height) return;
    if (!fingerprint) return info;

    const hash = createHash('sha256');
    hash.update(buffer.subarray(0, bytesRead));
    let offset = bytesRead;
    while (offset < size) {
      const read = await file.read(buffer, 0, Math.min(size - offset, BLOCK_SIZE), offset);
      if (!read.bytesRead || read.bytesRead > size - offset) return info; // Changed during the read.
      hash.update(buffer.subarray(0, read.bytesRead));
      offset += read.bytesRead;
    }
    return { ...info, fingerprint: hash.digest('hex') };
  } finally {
    buffers.push(buffer);
    await file.close();
  }
}
