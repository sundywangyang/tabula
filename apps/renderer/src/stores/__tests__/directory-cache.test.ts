import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileStore } from '../file-store';
import { getCachedTags, setCachedTags, subscribeTagsCache } from '../file/tag-cache';
import { addTagForPath, removeTagForPath, loadTagsForPath } from '../../components/context-menu/tags';
import { deferred, listing, seedFiles } from './file-fixtures';

const store = () => useFileStore.getState();
const folder = 'C:\\sample';
const a = folder + '\\a.txt';
const b = folder + '\\b.txt';
function tagged(tagsByPath: Record<string, string[]>) {
  const { data } = listing(folder, ['a.txt', 'b.txt']);
  return { ok: true as const, data: { ...data, tagsByPath } };
}
let mock: Awaited<ReturnType<typeof seedFiles>>;

beforeEach(async () => {
  vi.useFakeTimers();
  mock = await seedFiles();
  store().clearThumbnails();
});
afterEach(() => {
  setCachedTags(a, []);
  setCachedTags(b, []);
  store().clearThumbnails();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('directory tag snapshots', () => {
  it('batches updates, skips equal snapshots and removes old tags only after a successful read', async () => {
    const changed = vi.fn();
    const unsubscribe = subscribeTagsCache(changed);
    try {
      const first = { [a]: ['one'], [b]: ['two'] };
      mock.fs.listDir.mockResolvedValueOnce(tagged(first)).mockResolvedValueOnce(tagged({ [a]: ['one'], [b]: ['two'] }))
        .mockResolvedValueOnce(listing(folder, ['a.txt', 'b.txt'])).mockResolvedValueOnce(tagged({}));
      await store().loadDir('p', folder);
      expect(changed).toHaveBeenCalledOnce();
      await store().refresh('p');
      await store().refresh('p');
      expect(getCachedTags(a)).toEqual(['one']);
      expect(getCachedTags(b)).toEqual(['two']);
      expect(changed).toHaveBeenCalledOnce();
      await store().refresh('p');
      expect(getCachedTags(a)).toEqual([]);
      expect(getCachedTags(b)).toEqual([]);
      expect(changed).toHaveBeenCalledTimes(2);
    } finally { unsubscribe(); }
  });

  it('rejects stale snapshots after a newer refresh', async () => {
    const stale = deferred<ReturnType<typeof tagged>>();
    await store().loadDir('p', folder);
    mock.fs.listDir.mockImplementationOnce(() => stale.promise).mockResolvedValueOnce(tagged({ [a]: ['new'] }));
    const oldRefresh = store().refresh('p');
    await store().refresh('p');
    stale.resolve(tagged({ [a]: ['old'] }));
    await oldRefresh;
    expect(getCachedTags(a)).toEqual(['new']);
  });

  it('keeps menu changes when an older tag lookup returns', async () => {
    const stale = deferred<{ ok: true; data: string[] }>();
    Object.assign(window.tabula, { tags: {
      get: () => stale.promise, add: vi.fn().mockResolvedValue({ ok: true }), remove: vi.fn().mockResolvedValue({ ok: true }),
    } });
    const loading = loadTagsForPath(a);
    await addTagForPath(a, 'work');
    stale.resolve({ ok: true, data: [] });
    await loading;
    expect(getCachedTags(a)).toEqual(['work']);
    await removeTagForPath(a, 'work');
    expect(getCachedTags(a)).toEqual([]);
  });
});

function thumb(mtime = 1) {
  return { ok: true as const, data: { dataUrl: 'image-' + mtime, mtime } };
}
describe('thumbnail requests', () => {
  it('can display a cached version on remount without requesting or touching stale data', async () => {
    const getThumbnail = vi.fn().mockResolvedValue(thumb(1));
    Object.assign(mock.fs, { getThumbnail });
    expect(store().peekThumbnail(a, 1)).toBeUndefined();
    await store().loadThumbnail(a, 1);
    expect(store().peekThumbnail(a, 2)).toBeUndefined();
    expect(store().peekThumbnail(a, 1)).toBe('image-1');
    store().clearThumbnails();
    expect(store().peekThumbnail(a, 1)).toBeUndefined();
    expect(getThumbnail).toHaveBeenCalledOnce();
  });

  it('coalesces hits and evicts the least recently used of 200 entries without store updates', async () => {
    const getThumbnail = vi.fn().mockResolvedValue(thumb());
    Object.assign(mock.fs, { getThumbnail });
    const notify = vi.fn();
    const unsubscribe = useFileStore.subscribe(notify);
    try {
      const load = (i: number) => store().loadThumbnail(i + '.png', 1);
      await Promise.all([load(0), load(0)]);
      for (let i = 1; i < 200; i++) await load(i);
      await load(0);
      await load(200);
      await load(0);
      expect(getThumbnail).toHaveBeenCalledTimes(201);
      await load(1);
      expect(getThumbnail).toHaveBeenCalledTimes(202);
      expect(notify).not.toHaveBeenCalled();
    } finally { unsubscribe(); }
  });

  it('does not publish an old version or repopulate after a clear', async () => {
    const old = deferred<ReturnType<typeof thumb>>();
    const clearing = deferred<ReturnType<typeof thumb>>();
    const getThumbnail = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(thumb(2))
      .mockReturnValueOnce(clearing.promise).mockResolvedValueOnce(thumb(3));
    Object.assign(mock.fs, { getThumbnail });
    const first = store().loadThumbnail(a, 1);
    expect((await store().loadThumbnail(a, 2))?.dataUrl).toBe('image-2');
    old.resolve(thumb());
    expect(await first).toBeNull();
    expect((await store().loadThumbnail(a, 2))?.dataUrl).toBe('image-2');
    const third = store().loadThumbnail(a, 3);
    store().clearThumbnails();
    clearing.resolve(thumb(3));
    expect(await third).toBeNull();
    expect((await store().loadThumbnail(a, 3))?.dataUrl).toBe('image-3');
    expect(getThumbnail).toHaveBeenCalledTimes(4);
  });
});
