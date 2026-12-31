import { expect, it, vi } from 'vitest';
import type { FsEntry } from '@tabula/bridge';
import { canPatchListing, mergeWatchBatch, watchQueue } from '../file/live-directory';

const entry = (name: string, id = '1:100:123'): FsEntry => ({
  name, path: 'C:/test/' + name, fileId: id, size: 10, mode: 0, mtime: 12,
  ctime: 123, birthtime: 11, atime: 12, ext: '', isFile: true, isDirectory: false, isSymlink: false,
});

it('preserves unaffected references, accepts edits, rejects ambiguous replacements and special entries', () => {
  const files = [entry('one'), entry('two','1:101:123')];
  const changes = [{ ...entry('one','1:100:222'), size: 14 }, entry('three','1:102:123')];
  const updated = mergeWatchBatch(files, changes)!;
  expect(canPatchListing(updated)).toBe(true);
  expect(updated[1]).toBe(files[1]);
  expect(updated.map(row => row.size)).toEqual([14,10,10]);
  expect(files.map(row => row.size)).toEqual([10,10]);
  for (const row of [entry('ONE'), entry('one','1:105:123'), { ...entry('one'), isSymlink: true },
    { ...entry('one'), birthtime: 25 }, { ...entry('one'), cloudState: 'online' as const },
    { ...entry('one'), isHidden: true }]) expect(mergeWatchBatch(files, [row])).toBeNull();
  expect(mergeWatchBatch(files, [entry('new'),entry('NEW')])).toBeNull();
});

it('coalesces changes during a slow fetch and lets the idle reconciliation win', async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const run = vi.fn(() => pending);
  const notify = watchQueue(run);
  const first = notify(['one']);
  await notify(['two']);
  await notify(['three']);
  await notify();
  await notify(['four']);
  expect(run).toHaveBeenCalledTimes(1);
  release();
  await first;
  expect(run.mock.calls).toEqual([[['one']], [undefined]]);
});
