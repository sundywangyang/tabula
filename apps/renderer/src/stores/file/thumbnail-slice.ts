import type { FileSlice, ThumbnailEntry } from './types';

/** 支持缩略图的图片扩展名(与主进程 thumbnail.ts 的 IMAGE_EXTS 保持一致) */
export const THUMBNAIL_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp',
  '.ico', '.heic', '.avif', '.tiff', '.tif', '.psd', '.raw',
]);

export function isThumbnailable(ext: string): boolean {
  return THUMBNAIL_EXTS.has(ext.toLowerCase());
}

// Match the main process capacity. Only the requesting images consume these
// promises, so populating the cache need not wake every file-store subscriber.
const CACHE_CAPACITY = 200;
type Pending = { mtime: number; promise: Promise<ThumbnailEntry | null> };

export const createThumbnailSlice: FileSlice<'peekThumbnail' | 'loadThumbnail' | 'clearThumbnails'> = () => {
  const cache = new Map<string, ThumbnailEntry>();
  const pending = new Map<string, Pending>();

  return {
    peekThumbnail: (path, mtime) => {
      const cached = cache.get(path);
      return cached?.mtime === mtime ? cached.dataUrl : undefined;
    },

    loadThumbnail: async (path, mtime) => {
      const cached = cache.get(path);
      if (cached?.mtime === mtime) {
        cache.delete(path);
        cache.set(path, cached);
        return cached;
      }
      if (cached) cache.delete(path);
      const active = pending.get(path);
      if (active?.mtime === mtime) return active.promise;

      const promise: Promise<ThumbnailEntry | null> = Promise.resolve()
        .then(() => window.tabula.fs.getThumbnail(path))
        .then(result => {
          // Discard a response superseded by a refresh or a cache clear.
          if (!result.ok || pending.get(path)?.promise !== promise) return null;
          const entry = { dataUrl: result.data.dataUrl, mtime: result.data.mtime, loadedAt: Date.now() };
          cache.delete(path);
          cache.set(path, entry);
          if (cache.size > CACHE_CAPACITY) cache.delete(cache.keys().next().value!);
          return entry;
        })
        .catch(() => null)
        .finally(() => {
          if (pending.get(path)?.promise === promise) pending.delete(path);
        });
      pending.set(path, { mtime, promise });
      return promise;
    },

    clearThumbnails: () => {
      pending.clear();
      cache.clear();
    },
  };
};
