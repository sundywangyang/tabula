// @vitest-environment node
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { unpackDirectory } from '@tabula/bridge';
import { listDir } from '../filesystem';
import * as attributes from '../attributes';

afterEach(() => vi.restoreAllMocks());

function record(name: string, id: number) {
  const bytes = Buffer.from(name, 'utf16le');
  const result = Buffer.alloc(2 + bytes.length + 54);
  result.writeUInt16LE(bytes.length);
  bytes.copy(result, 2);
  const start = 2 + bytes.length;
  result.writeUInt16LE(0o100666, start);
  result.writeUInt32LE(23, start + 2);
  [id, 123 + id, 1, 2, 3, 4.5].forEach((n, i) => result.writeDoubleLE(n, start + 6 + 8 * i));
  return result;
}

function refreshBuffer(names: string[]) {
  const stats = names.map((name, i) => record(name, i + 1).subarray(-54));
  const footer = Buffer.from('\0\0\0\0TFL1');
  footer.writeUInt32LE(names.length);
  return Buffer.concat([...stats, Buffer.from(names.join('\0') + '\0', 'utf16le'), footer]);
}

it('decodes fresh ordered file records and rejects partial, ambiguous or unsafe refreshes', () => {
  const names = ['β 🐣.txt', 'a.txt', '项目.txt'];
  const buffer = refreshBuffer(names);
  const decoded = attributes.decodeFileRefresh(buffer);
  expect(decoded.names).toEqual(names);
  expect(Buffer.from(decoded.records)).toEqual(Buffer.concat(names.map((name, i) => record(name, i + 1).subarray(-54))));
  const wrongMode = Buffer.from(buffer);
  wrongMode.writeUInt16LE(0, 54);
  const wrongCount = Buffer.from(buffer);
  wrongCount.writeUInt32LE(2, buffer.length - 8);
  const missingTerminator = Buffer.from(buffer);
  missingTerminator.writeUInt16LE(65, buffer.length - 10);
  for (const bad of [buffer.subarray(0, -1), buffer.subarray(2), wrongMode, wrongCount, missingTerminator,
    refreshBuffer(['a', 'a']), refreshBuffer(['z', 'a', 'z']), refreshBuffer(['', 'b']), refreshBuffer(['..']), refreshBuffer(['..\\other']),
    refreshBuffer(['a/b']), refreshBuffer(['a:b']), refreshBuffer(['a'.repeat(256)])]) {
    expect(() => attributes.decodeFileRefresh(bad)).toThrow();
  }
});

it('uses one fresh scan for a pane refresh, retains lazy paths and honors cancellation and folder scope', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tabula-refresh-'));
  try {
    const names = ['文.txt', 'new.txt'];
    const refresh = vi.spyOn(attributes, 'refreshLocalFiles').mockResolvedValue(attributes.decodeFileRefresh(refreshBuffer(names)));
    const scan = vi.spyOn(fs, 'readdir');
    const controller = new AbortController();
    const pane = () => listDir(root, controller.signal, undefined, true);
    const result = await pane();
    if (!result.ok || !('records' in result.data)) throw new Error('Expected a fresh local listing');
    expect(scan).not.toHaveBeenCalled();
    const { entries, ...transfer } = result.data;
    expect(Array.from(entries, e => e.path)).toEqual(names.map(n => join(root, n)));
    expect(Array.from(entries, e => e.name)).toEqual(names);
    expect(unpackDirectory(transfer).entries.map(e => [e.name, e.size])).toEqual([['文.txt', 124], ['new.txt', 125]]);
    await listDir(root);
    await listDir(root, controller.signal, 'folders', true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(scan).toHaveBeenCalledTimes(2);
    refresh.mockResolvedValueOnce(undefined);
    expect(await pane()).toMatchObject({ ok: true, data: { total: 0, entries: [] } });
    refresh.mockImplementationOnce(async () => { controller.abort(); return undefined; });
    expect((await pane()).ok).toBe(false);
    expect(scan).toHaveBeenCalledTimes(3);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('streams complete local pane listings in readdir order and falls back for missing, online or mixed entries', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tabula-transfer-'));
  try {
    const files = ['a.txt', 'β 🐣.txt', 'other.txt'];
    for (const file of files) await fs.writeFile(join(root, file), file);
    const rows = files.map((name, i) => record(name, i + 1));
    const end = Buffer.from('\0\0.\n');
    const output = Buffer.concat([...rows.slice().reverse(), end]);
    const listing = attributes.decodeListing(output);
    const localFile = vi.spyOn(listing, 'localFile');
    const metadata = vi.spyOn(attributes, 'listingMetadata').mockImplementation(async (_path, raw, _signal, _foldersOnly, compact) =>
      compact && raw.every(item => item.isFile()) ? attributes.decodeListing(output, raw) : listing);
    const pane = () => listDir(root, new AbortController().signal, undefined, true);
    const streamed = await pane();
    if (!streamed.ok || !('prefix' in streamed.data)) throw new Error('Expected a lazy local listing');
    expect(localFile).not.toHaveBeenCalled();
    const { entries, ...header } = streamed.data;
    const original = await listDir(root);
    if (!original.ok) throw new Error(original.error.message);
    const expected = original.data;
    // A tag lookup may iterate the names before IPC consumes the file rows.
    expect(Array.from(entries, e => e.name)).toEqual(expected.entries.map(e => e.name));
    expect(Array.from(entries, e => e.path)).toEqual(expected.entries.map(e => e.path));
    expect(unpackDirectory(header)).toStrictEqual(expected);
    expect(unpackDirectory(header).entries.find(e => e.name === files[1])?.fileId).toBe('23:2:4.5');

    const missing = attributes.decodeListing(Buffer.concat([...rows.slice(0, 2), end]));
    metadata.mockResolvedValue(missing);
    expect(await pane()).toEqual(await listDir(root));
    missing.flags.set('other.txt', { cloudState: 'online', size: 941, mtime: 123 });
    await fs.mkdir(join(root, 'sub'));
    const mixed = await pane();
    if (!mixed.ok || 'prefix' in mixed.data) throw new Error('Expected a materialized mixed listing');
    expect(mixed.data.entries.find(e => e.name === 'other.txt')).toMatchObject({
      cloudState: 'online', size: 941, mtime: 123, mode: 0,
    });
    expect(mixed.data.entries.find(e => e.name === 'sub')?.isDirectory).toBe(true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
