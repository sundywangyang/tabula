import { uiText } from '@tabula/core/locale';
import { create } from 'zustand';
import type { LayoutNode, Tab } from '@tabula/bridge';
import type { GlobalSearchState } from '../../stores/file/types';
import { sameFilePath } from '../../stores/file/paths';
import { useFileStore, makeFolderTab } from '../../stores/file-store';
import { useLayoutStore } from '../../stores/layout-store';

export const HOME = 'tabula://home';
export const useResultStats = create<Record<string, { count: number; selected: number }>>(()=>({}));
export interface SavedResults {
  search: GlobalSearchState;
  top: number;
  selected: Set<string>;
}
const pages = new Map<string, SavedResults>();
export const getResults = (path: string) => pages.get(path);
// Retain snapshots reachable via Back/Forward or Reopen Closed Tab.
function discardUnreachableResults() {
  if (!pages.size) return;
  const unused = new Set(pages.keys());
  const retain = (tab: Tab) => {
    if (tab.path) unused.delete(tab.path);
    for (const path of tab.history) unused.delete(path);
  };
  function visit(node: LayoutNode) {
    if (node.type === 'split') node.children.forEach(visit);
    else node.tabs.forEach(retain);
  }
  const { rootLayout, closedTabs } = useLayoutStore.getState();
  visit(rootLayout);
  closedTabs.forEach(item => retain(item.tab));
  for (const path of unused) pages.delete(path);
}
export function keepResults(pane: string, search: GlobalSearchState) {
  discardUnreachableResults();
  const tab = makeFolderTab('', uiText('搜索 · ') + (search.query || search.fileType));
  const url = 'tabula://results/' + tab.id;
  const request = search.request ?? {
    path: search.rootPath, roots: search.roots, query: search.query, indexed: search.indexed,
    allDepths: search.allDepths, fileType: search.fileType, maxDepth: 5, maxResults: search.limit ?? 500, ...search.criteria,
  };
  tab.resultQuery = { url, request, queriedAt: search.queriedAt ?? Date.now() };
  pages.set(url, { search, top: 0, selected: new Set() });
  useLayoutStore.getState().pane.openTab(pane, { ...tab, path: url, history: [url], historyIndex: 0 });
}
export function openHome(pane: string) {
  useLayoutStore.getState().pane.openTab(pane, makeFolderTab(HOME, uiText('首页')));
}
export async function togglePin(path: string, force?: boolean) {
  const pins = await window.tabula.config.get('pinnedFiles') ?? [];
  const others = pins.filter(p => !sameFilePath(p, path));
  const pin = force ?? (others.length === pins.length);
  await window.tabula.config.set('pinnedFiles', pin ? [path, ...others] : others);
  useFileStore.getState().showToast(pin ? uiText('文件已固定到首页') : uiText('已取消固定'), 'success');
  window.dispatchEvent(new Event('tabula-library-changed'));
}
export function replaceResults(url: string, search: GlobalSearchState) {
  const page = { search, top: 0, selected: new Set<string>() };
  pages.set(url, page);
  return page;
}
