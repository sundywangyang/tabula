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
