// @vitest-environment node
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { packFilePages, unpackDirectory, type FsEntry } from '@tabula/bridge';
import { listDir } from '../filesystem';
import * as attributes from '../attributes';

afterEach(() => vi.restoreAllMocks());

it('streams complete local pane listings in readdir order and falls back for missing, online or mixed entries', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tabula-transfer-'));
  try {
    const files = ['a.txt', 'β 🐣.txt', 'other.txt'];
    for (const file of files) await fs.writeFile(join(root, file), file);
    const original = await listDir(root);
    if (!original.ok) throw new Error(original.error.message);
    const expected = original.data;
    const cached = new Map(expected.entries.slice().reverse().map(e => [e.name, e]));
    const localFile = vi.fn((name: string): FsEntry | undefined => cached.get(name));
    const flags = new Map<string, { cloudState: 'online'; size: number; mtime: number }>();
    vi.spyOn(attributes, 'listingMetadata').mockResolvedValue({
      flags, hasFile: name => cached.has(name), localFile,
    });
    const pane = () => listDir(root, new AbortController().signal, undefined, true);
    const streamed = await pane();
    if (!streamed.ok || !('prefix' in streamed.data)) throw new Error('Expected a lazy local listing');
    expect(localFile).not.toHaveBeenCalled();
    const { entries, ...header } = streamed.data;
    // A tag lookup may iterate the names before IPC consumes the file rows.
    expect(Array.from(entries, e => e.name)).toEqual(expected.entries.map(e => e.name));
    expect(unpackDirectory({ ...header, pages: packFilePages(entries) })).toStrictEqual(expected);
    expect(await listDir(root)).toEqual(original);

    cached.delete('other.txt');
    expect(await pane()).toEqual(original);
    flags.set('other.txt', { cloudState: 'online', size: 941, mtime: 123 });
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
