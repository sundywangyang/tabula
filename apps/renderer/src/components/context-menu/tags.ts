import { useFileStore } from '../../stores/file-store';
import { getCachedTags, setCachedTags } from '../../stores/file/tag-cache';

export { getCachedTags, setCachedTags, subscribeTagsCache } from '../../stores/file/tag-cache';

/** 给路径添加 tag(IPC + 写缓存) */
export async function addTagForPath(path: string, tag: string): Promise<void> {
  const result = await window.tabula.tags.add(path, tag);
  if (!result.ok) { useFileStore.getState().showToast(result.error.message, 'error'); return; }
  const cur = getCachedTags(path);
  if (!cur.includes(tag)) {
    setCachedTags(path, [...cur, tag]);
  }
}

/** 给路径移除 tag(IPC + 写缓存) */
export async function removeTagForPath(path: string, tag: string): Promise<void> {
  const result = await window.tabula.tags.remove(path, tag);
  if (!result.ok) { useFileStore.getState().showToast(result.error.message, 'error'); return; }
  const cur = getCachedTags(path);
  setCachedTags(path, cur.filter((t) => t !== tag));
}

/** 主进程拉一次 path 的 tags(并写缓存) */
export async function loadTagsForPath(path: string): Promise<string[]> {
  const before = getCachedTags(path);
  const result = await window.tabula.tags.get(path);
  if (!result.ok || before !== getCachedTags(path)) return getCachedTags(path);
  setCachedTags(path, result.data);
  return result.data;
}
