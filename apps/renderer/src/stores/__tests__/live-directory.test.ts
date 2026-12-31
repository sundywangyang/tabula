import { expect, it, vi } from 'vitest';
import type { FsEntry } from '@tabula/bridge';
import { emptyPaneData } from '../file/pane-data';
import { computeFilteredSorted, displayEntries } from '../file/view-selectors';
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

it('merges watch appends like a full stable sort and invalidates on edits or view changes', () => {
  for (const sortBy of ['name', 'size', 'type', 'mtime'] as const) {
    for (const sortDir of ['asc', 'desc'] as const) {
      const opts = { sortBy, sortDir, showHidden: false, searchQuery: 'it' };
      const data = { ...emptyPaneData(), searchQuery: opts.searchQuery, entries: [entry('it10'), entry('it2'), entry('no')] };
      const original = displayEntries(data, opts);
      const files = mergeWatchBatch(data.entries, [entry('it3'), entry('.it0'), entry('else'), entry('it1')])!;
      const next = { ...data, entries: files };
      expect(displayEntries(next, opts)).toEqual(computeFilteredSorted(files, opts));
      expect(displayEntries(data, opts)).toBe(original);
      const all = { ...opts, showHidden: true };
      expect(displayEntries(next, all)).toEqual(computeFilteredSorted(files, all));
      const edited = mergeWatchBatch(files, [{ ...entry('it2'), size: 1, mtime: 0 }])!;
      expect(displayEntries({ ...next, entries: edited }, all)).toEqual(computeFilteredSorted(edited, all));
    }
  }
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
