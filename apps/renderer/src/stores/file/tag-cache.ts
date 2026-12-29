import type { ListDirResult } from '@tabula/bridge';

// Keep only tagged paths. An untagged directory should not grow the cache.
const tagsCache = new Map<string, string[]>();
const listeners = new Set<() => void>();
const empty: string[] = [];

export function getCachedTags(path: string): string[] {
  return tagsCache.get(path) ?? empty;
}

function update(path: string, tags: string[]): boolean {
  const prev = getCachedTags(path);
  if (prev === tags || (prev.length === tags.length && prev.every((tag, i) => tag === tags[i]))) return false;
  if (tags.length) tagsCache.set(path, tags);
  else tagsCache.delete(path);
  return true;
}

export function setCachedTags(path: string, tags: string[]): void {
  if (update(path, tags)) listeners.forEach(fn => fn());
}

/** Apply only accepted listings. A missing snapshot means the read failed. */
export function primeDirectoryTags({ entries, tagsByPath }: ListDirResult): void {
  if (!tagsByPath || (!tagsCache.size && !Object.keys(tagsByPath).length)) return;
  let changed = false;
  for (const { path } of entries) {
    if (update(path, tagsByPath[path] ?? empty)) changed = true;
  }
  if (changed) listeners.forEach(fn => fn());
}

export function subscribeTagsCache(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
