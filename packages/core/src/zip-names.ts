// fflate's filter visits central directory records in order, but only exposes
// its string key. Keep that key for looking up bytes and decode the original
// filename separately for display, selection and filesystem checks.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
let gb18030: TextDecoder | undefined;

function nameCrc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function decodeLegacyName(bytes: Uint8Array, fallback: string): string {
  // Some writers store UTF-8 without setting bit 11. Older Chinese Windows
  // writers instead use CP936 (GBK), a subset of GB18030.
  try { return utf8.decode(bytes); } catch { /* try the legacy code page */ }
  try {
    gb18030 ??= new TextDecoder('gb18030', { fatal: true });
    return gb18030.decode(bytes);
  } catch {
    // Keep fflate's lossless single-byte spelling instead of introducing U+FFFD.
    return fallback;
  }
}

/** Call once for each fflate filter callback, including skipped entries. */
export function createZipNameReader(bytes: Uint8Array,
  inspect?: (crc: number, mode: number, flags: number) => void): (key: string) => string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (pos: number) => view.getUint16(pos, true);
  const u32 = (pos: number) => view.getUint32(pos, true);
  const invalid = () => new Error('ZIP 目录损坏，无法读取文件名');
  const min = Math.max(0, bytes.length - 22 - 0xffff);
  let end = bytes.length - 22;
  while (end >= min && u32(end) !== 0x06054b50) end--;
  if (end < min) throw invalid();
  let offset = u32(end + 16);
  if (end >= 20 && u32(end - 20) === 0x07064b50) {
    const zip64 = Number(view.getBigUint64(end - 12, true));
    if (zip64 + 56 > end - 20 || u32(zip64) !== 0x06064b50) throw invalid();
    offset = Number(view.getBigUint64(zip64 + 48, true));
    end = zip64;
  }

  return key => {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw invalid();
    inspect?.(u32(offset + 16), u16(offset + 40), u16(offset + 8));
    const flagged = (u16(offset + 8) & 0x800) !== 0;
    const start = offset + 46;
    const extra = start + u16(offset + 28);
    const limit = extra + u16(offset + 30);
    offset = limit + u16(offset + 32);
    if (offset > end || extra === start) throw invalid();
    const raw = bytes.subarray(start, extra);
    if (flagged) {
      try { return utf8.decode(raw); } catch { throw invalid(); }
    }
    // Info-ZIP Unicode Path (0x7075) is authoritative only for the matching
    // original name. A stale or truncated field must not rename another entry.
    for (let pos = extra; pos + 4 <= limit;) {
      const next = pos + 4 + u16(pos + 2);
      if (next > limit) break;
      if (u16(pos) === 0x7075 && next > pos + 9 && bytes[pos + 4] === 1 && u32(pos + 5) === nameCrc32(raw)) {
        try { return utf8.decode(bytes.subarray(pos + 9, next)); } catch { /* invalid optional field */ }
      }
      pos = next;
    }
    return decodeLegacyName(raw, key);
  };
}
