// @vitest-environment node
import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { zipSync } from 'fflate';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ArchiveProgress } from '@tabula/bridge';
import { ZipArchiveProvider } from '../zip-provider';

// Write an ASCII placeholder of the same byte length, then put legacy bytes
// in both headers without setting the UTF-8 flag.
function legacy(raw: Buffer, unicode?: string, stale = false) {
  const field = Buffer.alloc(5);
  field[0] = 1;
  field.writeUInt32LE(stale ? 0 : crc32(raw), 1);
  const extra = unicode ? { 0x7075: Buffer.concat([field, Buffer.from(unicode)]) } : undefined;
  const zip = Buffer.from(zipSync({
    ['x'.repeat(raw.length)]: [Buffer.from('payload'), { extra }],
    'other.txt': Buffer.from('other'),
  }));
  const directory = zip.readUInt32LE(zip.length - 6);
  raw.copy(zip, 30);
  // Some writers include the Unicode Path only in the central directory.
  if (unicode) zip.writeUInt16LE(0xffff, 30 + raw.length);
  raw.copy(zip, directory + 46);
  return zip;
}

let dir: string, archive: string, destination: string, provider: ZipArchiveProvider;
beforeEach(async () => {
  const root = resolve('out/test-fixtures');
  await fs.mkdir(root, { recursive: true });
  dir = await fs.mkdtemp(join(root, 'zip-names-'));
  archive = join(dir, '压缩包.zip');
  destination = join(dir, 'out');
  provider = new ZipArchiveProvider();
});
afterEach(async () => {
  provider.__clearAllJobs();
  await fs.rm(dir, { recursive: true, force: true });
});

async function extract(selectedEntries?: string[]) {
  const end = new Promise<ArchiveProgress>(resolve => {
    const stop = provider.onJobUpdate(event => {
      if (['done', 'error', 'cancelled'].includes(event.phase)) { stop(); resolve(event); }
    });
  });
  const result = await provider.extract({ archive, destination, selectedEntries });
  if (!result.ok) throw Error(result.error.message);
  return end;
}

const gbk = Buffer.from('d6d0cec4d7cac1cf5fb5bcb3f6b0fc31322e31342fd6d0cec42e747874', 'hex');
const name = '中文资料_导出包12.14/中文.txt';
it.each([
  ['GBK', legacy(gbk), name],
  ['UTF-8 without bit 11', legacy(Buffer.from('中文项目/目录.txt')), '中文项目/目录.txt'],
  ['Unicode path', legacy(Buffer.from('alias.txt'), '原文件/名称.txt'), '原文件/名称.txt'],
  ['stale Unicode path', legacy(gbk, '过期.txt', true), name],
  ['single-byte fallback', legacy(Buffer.from('café.txt', 'latin1')), 'café.txt'],
] as const)('lists and extracts the same selected %s name', async (_encoding, zip, expected) => {
  await fs.writeFile(archive, zip);
  const listed = await provider.list(archive);
  expect(listed.ok && listed.data.entries.map(e => e.path)).toContain(expected);
  expect(await extract([expected])).toMatchObject({ phase: 'done', currentEntry: expected, processed: 1 });
  expect(await fs.readFile(join(destination, expected), 'utf8')).toBe('payload');
  await expect(fs.stat(join(destination, 'other.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(archive)).toEqual(zip);
});

it('keeps Unicode Path names when the central directory uses ZIP64 offsets', async () => {
  const bytes = legacy(Buffer.from('alias.txt'), '中文/文件.txt');
  const end = bytes.length - 22;
  const eocd = bytes.subarray(end);
  const zip64 = Buffer.alloc(76);
  zip64.writeUInt32LE(0x06064b50);
  zip64.writeBigUInt64LE(44n, 4);
  zip64.writeBigUInt64LE(2n, 24);
  zip64.writeBigUInt64LE(2n, 32);
  zip64.writeUInt32LE(eocd.readUInt32LE(12), 40);
  zip64.writeUInt32LE(eocd.readUInt32LE(16), 48);
  zip64.writeUInt32LE(0x07064b50, 56);
  zip64.writeBigUInt64LE(BigInt(end), 64);
  zip64.writeUInt32LE(1, 72);
  eocd.fill(0xff, 8, 20);
  await fs.writeFile(archive, Buffer.concat([bytes.subarray(0, end), zip64, eocd]));
  expect(await extract()).toMatchObject({ phase: 'done', processed: 2 });
  expect(await fs.readFile(join(destination, '中文/文件.txt'), 'utf8')).toBe('payload');
});

it.each(['../outside.txt', 'other.txt', 'file.txt:stream'])('validates decoded targets before writing (%s)', async name => {
  await fs.writeFile(archive, legacy(Buffer.from('alias.txt'), name));
  expect(await extract()).toMatchObject({ phase: 'error', error: { code: 'ARCHIVE_INVALID' } });
  await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(fs.stat(join(dir, 'outside.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('detects a pre-existing decoded path instead of writing a second garbled file', async () => {
  await fs.writeFile(archive, legacy(gbk));
  await fs.mkdir(join(destination, name.split('/')[0]), { recursive: true });
  await fs.writeFile(join(destination, name), 'keep');
  expect(await extract()).toMatchObject({ phase: 'error', error: { code: 'DESTINATION_EXISTS' } });
  expect(await fs.readFile(join(destination, name), 'utf8')).toBe('keep');
  expect(await fs.readdir(destination)).toEqual([name.split('/')[0]]);
});
