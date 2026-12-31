import type { FileSlice } from './types';
import type { GlobalSearchHit, FileTypeFilter } from './types';
import { useLayoutStore } from '../layout-store';
import { getCachedRootPath } from '../../platform-cache';
import { findPaneInLayout } from './paths';

// =================== P4: 全局搜索过滤 ===================

/**
 * 模糊匹配:query 中所有字符按顺序在 name 中出现即命中(大小写不敏感)。
 * 也支持子串匹配(更宽松,作为 fallback)。
 * 评分:子串匹配优先,模糊匹配次之。
 */
function scoreMatch(name: string, q: string): number {
  if (!q) return 0;
  const n = name.toLowerCase();
  const ql = q.toLowerCase();
  if (n === ql) return 1000;
  if (n.startsWith(ql)) return 500;
  if (n.includes(ql)) return 100;
  // 模糊:ql 字符按顺序在 n 中全部出现
  let i = 0;
  for (const ch of n) {
    if (ch === ql[i]) i++;
    if (i === ql.length) return 10;
  }
  return -1;
}

function filterGlobalHits(entries: GlobalSearchHit[], query: string): GlobalSearchHit[] {
  if (!query) {
    // 没输入:返回前 200 项
    return entries.slice(0, 200);
  }
  const scored = entries
    .map((e) => ({ e, s: scoreMatch(e.name, query) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s);
  return scored.slice(0, 200).map((x) => x.e);
}

type Actions =
  | 'openGlobalSearch'
  | 'runGlobalSearch'
  | 'cancelGlobalSearch'
  | 'closeGlobalSearch'
  | 'setGlobalSearchQuery'
  | 'setGlobalSearchFileType'
  | 'setGlobalSearchSelectedIndex'
  | 'setGlobalSearchPage'
  | 'recomputeGlobalResults';

export const createSearchSlice: FileSlice<Actions> = (set, get) => {
  let searchSequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function interrupt() {
    searchSequence++;
    if (timer) clearTimeout(timer);
    if (get().globalSearch.scanning) void window.tabula.fs.cancelSearch?.().catch(() => {});
  }
  return ({
  cancelGlobalSearch: () => {
    interrupt();
    set(s => ({ globalSearch: { ...s.globalSearch, scanning: false, cancelled: true, results: [], entries: [] } }));
  },
  // ============ P4: 全局搜索 (Ctrl+P / Ctrl+Shift+F) ============
  openGlobalSearch: async () => {
    interrupt();
    // 获取当前 pane 的路径作为搜索根目录
    const layout = useLayoutStore.getState();
    const activePaneId = layout.activePaneId;
    const paneNode = findPaneInLayout(layout.rootLayout, activePaneId);
    const localPath = paneNode?.type === 'pane'
      ? get().getPanePath(activePaneId) || getCachedRootPath()
      : getCachedRootPath();

    const rootPath = /^(tabula|trash):/.test(localPath)
      ? (paneNode?.type === 'pane' && paneNode.tabs.find(t => t.path && !/^(tabula|trash):/.test(t.path))?.path || getCachedRootPath())
      : localPath;
    set({
      globalSearch: {
        open: true,
        query: '',
        fileType: 'all',
        rootPath,
        scannedDrives: [rootPath],
        scanning: false,
        scanError: null,
        entries: [],
        results: [],
        selectedIndex: 0,
        page: 0,
        pageSize: 100,
        elapsedMs: 0,
      },
    });
  },

  /** P4 v1: 执行递归搜索 */
  runGlobalSearch: async (query, rootPath, fileType, criteria = get().globalSearch.criteria ?? {}, allDepths = false, limit = 500, continuation) => {
    interrupt();
    const requestId = searchSequence;
    const previous = get().globalSearch;
    const { roots, indexed, refreshIndex } = previous;
    if (indexed) allDepths = true;
    if (!query.trim() && fileType === 'all' && Object.values(criteria).every(value => value === undefined)) {
      set((s) => ({
        globalSearch: {
          ...s.globalSearch,
          entries: [],
          results: [],
          elapsedMs: 0, scanning: false, criteria, hasSearched: false,
          coverage: undefined, truncated: false, cancelled: false, allDepths, limit, scanError: null,
        },
      }));
      return;
    }

    set((s) => ({
      globalSearch: {
        ...s.globalSearch, query, fileType, rootPath, scanning: true, refreshIndex: false, scanError: null, criteria,
        cancelled: false, allDepths, limit, coverage: undefined, hasSearched: false, continuation: undefined,
        ...(!continuation && { entries: [], results: [], page: 0, selectedIndex: 0 }), truncated: false,
      },
    }));

    const request = {
      path: rootPath, roots, indexed, refreshIndex,
      query: query.trim(),
      maxResults: limit, allDepths,
      visibility: { showHidden: get().showHidden, showSystem: get().showSystem, showDotFiles: get().showDotFiles },
      fileType,
      maxDepth: 5,
      ...criteria,
    };
    let res;
    try { res = await window.tabula.fs.search(continuation ? { ...request, continuation } : request); } catch (error) { res = { ok: false as const, error: { message: String(error) } }; }
    if (requestId !== searchSequence || !get().globalSearch.open) return;

    if (!res.ok) {
      set((s) => ({
        globalSearch: {
          ...s.globalSearch,
          scanning: false,
          scanError: res.error.message,
          entries: [], results: [], selectedIndex: 0, page: 0, truncated: false, hasSearched: true,
        },
      }));
      return;
    }

    const page: GlobalSearchHit[] = res.data.entries.map((e) => ({
      name: e.name,
      path: e.path,
      isDirectory: e.isDirectory,
      size: e.size,
      mtime: e.mtime,
      fileId: e.fileId,
      driveRoot: e.root ?? rootPath,
      score: e.score,
      matchType: e.matchType,
    }));
    const entries = continuation
      ? previous.entries.concat(page).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      : page;
    set((s) => ({
      globalSearch: {
        ...s.globalSearch,
        scanning: false,
        entries,
        results: entries,
        selectedIndex: 0,
        page: 0,
        elapsedMs: (continuation ? previous.elapsedMs : 0) + res.data.elapsedMs, request, queriedAt: Date.now(),
        continuation: res.data.continuation,
        truncated: res.data.truncated,
        coverage: res.data.coverage,
        cancelled: res.data.coverage?.cancelled,
        hasSearched: true,
      },
    }));
  },

  closeGlobalSearch: () => {
    interrupt();
    if (get().globalSearch.continuation) void window.tabula.fs.cancelSearch?.().catch(() => {});
    set((s) => ({ globalSearch: { ...s.globalSearch, open: false, continuation: undefined, query: '' } }));
  },

  setGlobalSearchQuery: (q) => {
    interrupt();
    set(s => ({ globalSearch: { ...s.globalSearch, query: q, selectedIndex: 0, scanning: false, cancelled: false,
      results: [], entries: [], hasSearched: false, truncated: false, coverage: undefined, scanError: null } }));
    timer = setTimeout(() => { const cur = get().globalSearch; if (cur.open) void get().runGlobalSearch(q, cur.rootPath || getCachedRootPath(), cur.fileType); }, 250);
  },

  setGlobalSearchFileType: (fileType: FileTypeFilter) => {
    set(s => ({ globalSearch: { ...s.globalSearch, fileType, selectedIndex: 0 } }));
    const cur = get().globalSearch;
    void get().runGlobalSearch(cur.query, cur.rootPath || getCachedRootPath(), fileType);
  },

  setGlobalSearchSelectedIndex: (idx) => {
    const cur = get().globalSearch;
    if (cur.results.length === 0) return;
    const clamped = Math.max(0, Math.min(cur.results.length - 1, idx));
    set({ globalSearch: { ...cur, selectedIndex: clamped } });
  },

  setGlobalSearchPage: (page: number) => {
    const cur = get().globalSearch;
    const maxPage = Math.max(0, Math.ceil(cur.results.length / cur.pageSize) - 1);
    set({ globalSearch: { ...cur, page: Math.max(0, Math.min(maxPage, page)) } });
  },

  recomputeGlobalResults: () => {
    const cur = get().globalSearch;
    set({
      globalSearch: {
        ...cur,
        results: filterGlobalHits(cur.entries, cur.query),
      },
    });
  }
  });
};
