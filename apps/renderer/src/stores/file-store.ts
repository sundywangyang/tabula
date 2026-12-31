/**
 * 全局文件状态(P2: 按 paneId 分片)
 *
 * 按职责组合 selection / preview / search / trash / thumbnail / archive slices。
 * P1: 视图模式 + 排序 + 多选 + 键盘导航 + 显示选项 + 重命名 + 路径补全
 * P2: 数据按 paneId 区分;layout-store 持有 LayoutNode 树 + activePaneId
 * P3: 剪贴板(copy/cut/paste)、拖放状态、toast、进度、新建/批量删除/重名冲突
 *
 * 共享(view / sort / 隐藏选项 / clipboard / dragState / toast / progress)
 * 走全局;每 pane 独立的数据
 * (currentPath / entries / selectedPaths / cursorPath / renameTarget / pathBar*)
 * 走 panes[paneId] 分片。
 */
import { uiText } from '@tabula/core/locale';
import { create } from 'zustand';
import { unpackDirectory, type FsEntry, type AppConfig, type FolderViewSettings, type ListDirResult, type Result } from '@tabula/bridge';
import { useLayoutStore } from './layout-store';
import type { FileStore, ClipboardState, ViewMode, SortDir, SortField, ConflictItem } from './file/types';
import { emptyPaneData } from './file/pane-data';
import { fileErrorMessage } from './file/error-message';
import { addressPath, needsSpecialPath, pathToBreadcrumb, joinPath, parentPath, basename, findPaneInLayout, sameFilePath } from './file/paths';
import { canPatchListing, mergeWatchBatch } from './file/live-directory';
import { displayEntries } from './file/view-selectors';
import { primeDirectoryTags } from './file/tag-cache';
import { createSelectionSlice } from './file/selection-slice';
import { createPreviewSlice } from './file/preview-slice';
import { createSearchSlice } from './file/search-slice';
import { createTrashSlice } from './file/trash-slice';
import { createThumbnailSlice } from './file/thumbnail-slice';
import { isVisible } from '@tabula/core/visibility';
import { savePlace, locationKey, priorPlace, virtualPage } from './file/locations';
import { decide } from './file/conflict-rules';
import { createArchiveSlice } from './file/archive-slice';
import { getCachedPlatform } from '../platform-cache';

export { makeFolderTab } from './folder-tab';
export type {
  BreadcrumbSegment,
  ViewMode,
  SortField,
  SortDir,
  GroupByMode,
  GroupSection,
  ClipboardState,
  DragState,
  ToastItem,
  ProgressInfo,
  ConflictItem,
  ConflictResolution,
  PendingConflicts,
  PaneFileData,
  PreviewState,
  GlobalSearchHit,
  GlobalSearchState,
  FileTypeFilter,
  ThumbnailEntry,
  FileStore,
} from './file/types';
export { groupEntries } from './file/view-selectors';
export { THUMBNAIL_EXTS, isThumbnailable } from './file/thumbnail-slice';

const VIEW_KEY = 'defaultView';

async function listPaneDirectory(path: string, request: number, previous?: FsEntry[]): Promise<Result<ListDirResult>> {
  const fs = window.tabula.fs;
  if (!fs.listPaneDirectory) return fs.cancelList ? fs.listDir(path, request) : fs.listDir(path);
  const result = await fs.listPaneDirectory(path, request);
  return result.ok ? { ok: true, data: unpackDirectory(result.data, previous, { transferRecords: true }) } : result;
}
const SORTBY_KEY = 'sortBy';
const SORTDIR_KEY = 'sortDir';

const EXT_KEY = 'showExtensions';

async function persistConfig<K extends keyof AppConfig>(key: K, value: AppConfig[K]): Promise<void> {
  try {
    await window.tabula.config.set(key, value);
  } catch (e) {
    console.warn('[file-store] persist failed', key, e);
  }
}

// =================== Store ===================

import { moveResults } from './file/search-actions';

export const useFileStore = create<FileStore>((set, get, store) => {
  let nextDirectoryRequest = 0;
  let pathBarGeneration = 0;
  let clipboardGeneration = 0;
  let pendingClipboardWrite: Promise<void> = Promise.resolve();
  let pendingClipboardRead: Promise<void> = Promise.resolve();
  const nativeClipboard = () => ['windows','macos'].includes(getCachedPlatform()) && typeof window.tabula.fs.readFileClipboard === 'function';
  const setFileClipboard = (paneId: string, mode: 'copy' | 'cut', explicit?: string[], results?: ClipboardState['results']) => {
    const data = get().panes[paneId];
    if (!(explicit?.length ?? data?.selectedPaths.size)) { get().showToast(uiText('未选中任何项'), 'warn'); return; }
    const paths = explicit ?? Array.from(data.selectedPaths);
    const generation = ++clipboardGeneration;
    set({ clipboard: { mode, paths, sourcePaneId: paneId, results } });
    if (!nativeClipboard()) {
      void navigator.clipboard?.writeText(paths.join('\n')).catch(() => null);
      get().showToast(uiText`已${mode === 'copy' ? uiText('复制') : uiText('剪切')} ${paths.length} 项`, 'info', 2000);
      return;
    }
    pendingClipboardWrite = pendingClipboardWrite.then(async () => {
      const result = await window.tabula.fs.writeFileClipboard(paths, mode);
      if (!result.ok) throw new Error(result.error.message);
      if (generation === clipboardGeneration) set({ clipboard: { ...result.data, sourcePaneId: paneId, results } });
      get().showToast(uiText`已${mode === 'copy' ? uiText('复制') : uiText('剪切')} ${paths.length} 项`, 'info', 2000);
    }).catch((error) => {
      if (generation === clipboardGeneration) set({ clipboard: null });
      get().showToast(uiText`系统剪贴板写入失败: ${String(error)}`, 'error', 4000);
    });
  };
  const completeCut = async (sources: string[]) => {
    const cb = get().clipboard;
    if (!cb || cb.mode !== 'cut' || !cb.paths.every((path) => sources.some((source) => sameFilePath(path, source)))) return;
    if (nativeClipboard() && cb.sequence !== undefined) {
      try {
        const result = await window.tabula.fs.clearFileClipboard(cb.sequence);
        if (!result.ok) { get().showToast(uiText`文件已移动，但剪贴板清理失败: ${result.error.message}`, 'warn', 4000); return; }
        if (!result.data) { void get().syncFileClipboard(); return; }
      } catch (error) { get().showToast(uiText`文件已移动，但剪贴板清理失败: ${String(error)}`, 'warn', 4000); return; }
    }
    if (get().clipboard === cb) set({ clipboard: null });
  };
  const directoryRequests = new Map<string, number>();
  const refreshing = new Set<string>();
  const manualRefresh = new Map<string, { start: number; last: number; repeated: boolean }>();
  const abortListing = (paneId: string) => {
    const request = directoryRequests.get(paneId);
    manualRefresh.delete(paneId);
    const wasRefreshing = refreshing.delete(paneId);
    if (request !== undefined && (wasRefreshing || get().panes[paneId]?.loading)) void window.tabula.fs.cancelList?.(request).catch(() => {});
    directoryRequests.delete(paneId);
  };
  const folderViewRevisions = new Map<string, number>();
  const saveFolderView = (paneId: string, patch: FolderViewSettings, rememberDefault = false) => {
    const path = get().panes[paneId]?.currentPath;
    if (!path || !window.tabula.config.setFolderView) {
      if (rememberDefault && patch.viewMode) void persistConfig(VIEW_KEY, patch.viewMode);
      return;
    }
    folderViewRevisions.set(paneId, (folderViewRevisions.get(paneId) ?? 0) + 1);
    const save = rememberDefault
      ? window.tabula.config.setFolderView(path, patch, true)
      : window.tabula.config.setFolderView(path, patch);
    void save.catch(error => get().showToast(uiText`保存目录视图失败: ${String(error)}`, 'warn'));
  };
  const refreshAffected = async (sources: string[], destination: string) => {
    const normalize = (path: string) => {
      const normalized = path.replace(/[\\/]+/g, '/').replace(/\/$/, '');
      return /^[a-z]:/i.test(normalized) ? normalized.toLowerCase() : normalized;
    };
    const directories = new Set([destination, ...sources.map(parentPath)].map(normalize));
    await Promise.all(Object.entries(get().panes)
      .filter(([, data]) => directories.has(normalize(data.currentPath)))
      .map(([id]) => get().refresh(id)));
  };

  const deleteSelection = async (paneId: string, useTrash: boolean, confirmed?: string[]) => {
    const data = get().panes[paneId];
    const paths = confirmed ?? [...(data?.selectedPaths ?? [])];
    if (!paths.length) return { ok: true, count: 0 };
    const node = findPaneInLayout(useLayoutStore.getState().rootLayout, paneId);
    const tab = node?.type === 'pane' && node.tabs.find(item => item.id === node.activeTabId);
    const entries = new Set(data?.entries.filter(item => isVisible(item, get())).map(item => item.path));
    // A directory watch or navigation may have changed the selection while the dialog was open.
    if (!data || data.loading || data.error || !tab || tab.path !== data.currentPath ||
      paths.length !== data.selectedPaths.size || new Set(paths).size !== paths.length ||
      paths.some(path => !data.selectedPaths.has(path) || !entries.has(path) || sameFilePath(path, data.currentPath))) {
      const error = uiText('删除目标已变化，请重新选择并确认');
      get().showToast(error, 'warn', 4000);
      return { ok: false, error, count: 0 };
    }
    const result = await window.tabula.fs.delete(paths, useTrash);
    const items = result.items ?? [];
    const count = result.items ? items.filter(item => item.status === 'success').length : result.ok ? paths.length : 0;
    if (items.length && (!result.ok || items.length > 1)) {
      set({ deletionReport: { items, mode: useTrash ? 'trash' : 'permanent', paneId } });
    }
    const current = get().panes[paneId];
    if ((count || result.items) && current?.currentPath === data.currentPath && !current.loading) {
      await get().refresh(paneId, true);
    }
    if (!result.ok) {
      // The modal already shows the owner and retry action. A second toast
      // could otherwise outlive a successful retry and still report a lock.
      if (!items.some(item => item.lock)) {
        get().showToast(uiText`已删除 ${count} 项，失败 ${items.filter(i => i.status === 'failed').length || 1} 项 · ${fileErrorMessage(result.error)}`, 'error', 4000);
      }
      return { ok: false, error: result.error.message, count };
    }
    if (!useTrash) get().showToast(uiText`已永久删除 ${count} 项`, 'success', 2500);
    return { ok: true, count };
  };

  return {
    pendingSessionSelections: {},
    setSessionSelections: (selections) => set({ pendingSessionSelections: selections }),
    // 视图(共享)
    sortBy: 'name',
    thumbnailSize: 64,
    setThumbnailSize: (value) => { const size = Math.max(40, Math.min(160, Math.round(value))); set({ thumbnailSize: size }); void persistConfig('thumbnailSize', size); },
    setFileType: (paneId, fileType) => set(s => ({ panes: { ...s.panes, [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), fileType, selectedPaths: new Set(), cursorPath: null } } })),
    revealInPane: async (paneId, path) => {
      const layout = useLayoutStore.getState();
      const pane = findPaneInLayout(layout.rootLayout, paneId);
      if (pane?.type !== 'pane' || !pane.activeTabId) return;
      const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
      if (slash < 0) return;
      const parent = slash === 0 ? path.slice(0, 1) : /^[a-z]:$/i.test(path.slice(0, slash)) ? path.slice(0, slash + 1) : path.slice(0, slash);
      const request = await layout.pane.navigate(paneId, parent);
      const current = useLayoutStore.getState();
      const active = findPaneInLayout(current.rootLayout, paneId);
      const data = get().panes[paneId];
      // Path equality alone cannot distinguish a previous visit to the same directory.
      if (request === null || directoryRequests.get(paneId) !== request ||
        current.activePaneId !== layout.activePaneId || active?.type !== 'pane' ||
        active.activeTabId !== pane.activeTabId || data?.currentPath !== parent ||
        active.tabs.find(tab => tab.id === active.activeTabId)?.path !== parent) return;
      const entry = data.entries.find(item => sameFilePath(item.path, path));
      if (!entry) {
        get().showToast(uiText('目标已不存在，请重新搜索'), 'warn');
        return;
      }
      set(s => ({
        panes: { ...s.panes, [paneId]: {
          ...data, searchQuery: '', fileType: 'all', selectedPaths: new Set([entry.path]),
          cursorPath: entry.path, lastClickedPath: entry.path,
        } },
        ...(entry.isHidden || (entry.name.startsWith('.') && getCachedPlatform() !== 'windows') ? { showHidden: true } : {}),
        ...(entry.isSystem ? { showSystem: true } : {}),
        ...(entry.name.startsWith('.') ? { showDotFiles: true } : {}),
      }));
      if (entry.isHidden || entry.isSystem || entry.name.startsWith('.')) {
        const kinds = [entry.isHidden && uiText('隐藏'), entry.isSystem && uiText('系统'), entry.name.startsWith('.') && uiText('点')].filter(Boolean);
        get().showToast(uiText('已定位到') + kinds.join('、') + (entry.isDirectory ? uiText('文件夹') : uiText('文件')) + uiText('，当前会话已显示该类别'), 'info', 4200);
      }
      current.pane.focusPane(paneId);
    },
    sortDir: 'asc',
    pinyinJump: false,
    setPinyinJump: enabled => { set({ pinyinJump: enabled }); void persistConfig('pinyinJump', enabled); },
    showHidden: false,
    showDotFiles: false,
    showSystem: false,
    showExtensions: true,

    // 路径栏
    pathBarOpen: false,
    pathBarTargetPaneId: null,
    pathBarValue: '',
    pathBarError: null,
    pathBarCompletions: [],

    // P3
    clipboard: null,
    dragState: null,
    toasts: [],
    progress: null,
    pendingConflicts: null,

    // P4
    previewState: null,
    pathVisible: true,
    statusVisible: true,
    sidePreviewPane: null,
    infoPane: null,
    toggleInspector: (paneId, kind) => set(s => ({
      infoPane: kind === 'info' ? (s.infoPane === paneId ? null : paneId) : s.infoPane === paneId ? null : s.infoPane,
      sidePreviewPane: kind === 'preview' ? (s.sidePreviewPane === paneId ? null : paneId) : s.sidePreviewPane === paneId ? null : s.sidePreviewPane,
    })),
    setIconSize: (paneId, size) => {
      if (!get().panes[paneId] || !Number.isFinite(size)) return;
      const patch = { iconSize: Math.min(160, Math.max(40, Math.round(size))), viewMode: 'grid' as const };
      set(s => ({ panes: { ...s.panes, [paneId]: {...s.panes[paneId], ...patch, slideshow:false} } }));
      saveFolderView(paneId,patch);
    },
    globalSearch: {
      open: false,
      query: '',
      fileType: 'all',
      rootPath: '',
      scannedDrives: [],
      scanning: false,
      scanError: null,
      entries: [],
      results: [],
      selectedIndex: 0,
      page: 0,
      pageSize: 100,
      elapsedMs: 0,
    },

    // P3: 回收站
    deletionReport: null,
    trashItems: [],
    trashLoading: false,
    trashError: null,
    trashNotice: null,
    trashFilter: null,
    trashSelectedPaths: new Set(),

    // Archive (压缩 / 解压)
    archiveJobs: new Map(),
    archiveToasts: new Map(),
    archivePaneIds: new Map(),

    // panes
    panes: {},

    // ============ Pane 数据生命周期 ============
    ensurePane: async (paneId, initialView) => {
      if (!get().panes[paneId]) {
        // Publish the shell before awaiting configuration, so concurrent loads share it.
        const pane = emptyPaneData();
        if (initialView) pane.viewMode = initialView;
        set((s) => ({ panes: { ...s.panes, [paneId]: pane } }));
        if (initialView) return;
        // 尝试从持久化配置读 viewMode 默认值(没有则用 'details')
        let defaultView: ViewMode = 'details';
        try {
          const all = await window.tabula.config.all();
          if (all.defaultView) defaultView = all.defaultView as ViewMode;
        } catch {
          /* noop */
        }
        set((s) => {
          const data = s.panes[paneId];
          if (!data || (data.currentPath && typeof window.tabula.config.getFolderView === 'function') || data.viewMode !== 'details') return s;
          return { panes: { ...s.panes, [paneId]: { ...data, viewMode: defaultView } } };
        });
      }
    },

    removePaneData: (paneId) => {
      abortListing(paneId);
      set((s) => {
        if (!(paneId in s.panes)) return s;
        const next = { ...s.panes };
        delete next[paneId];
        return { panes: next };
      });
    },

    clearPaneDirectory: (paneId) => {
      abortListing(paneId);
      set((s) => {
        const data = s.panes[paneId];
        if (!data) return s;
        return { panes: { ...s.panes, [paneId]: { ...emptyPaneData(), viewMode: data.viewMode, groupBy: data.groupBy, fileType: data.fileType } } };
      });
    },

    // ============ 目录 ============
    cancelLoading: paneId => {
      if (!get().panes[paneId]?.loading) return;
      abortListing(paneId);
      set(s => ({ panes: { ...s.panes, [paneId]: { ...s.panes[paneId], loading: false, error: uiText('已取消连接') } } }));
    },
    loadDir: async (paneId, path) => {
      abortListing(paneId);
      const active = findPaneInLayout(useLayoutStore.getState().rootLayout, paneId);
      const location = locationKey(active?.type === 'pane' && active.activeTabId || paneId, path);
      const previous = get().panes[paneId];
      if (previous?.location !== location) savePlace(previous);
      if (virtualPage(path) || path === 'trash:///') {
        directoryRequests.delete(paneId);
        set(s => ({ panes: { ...s.panes, [paneId]: { ...emptyPaneData(), location, currentPath: path } } }));
        return null;
      }
      const prior = previous?.location === location ? undefined : priorPlace(location);
      const request = ++nextDirectoryRequest;
      directoryRequests.set(paneId, request);
      const viewRevision = folderViewRevisions.get(paneId) ?? 0;
      const supportsFolderViews = typeof window.tabula.config.getFolderView === 'function';
      const folderView = supportsFolderViews
        ? window.tabula.config.getFolderView(path).catch(() => null) : Promise.resolve(null);
      const defaultView = supportsFolderViews && typeof window.tabula.config.get === 'function'
        ? window.tabula.config.get('defaultView').catch(() => 'details' as ViewMode) : Promise.resolve('details' as ViewMode);
      // 无 active tab 时自动建一个 tab 再加载
      const layout = useLayoutStore.getState();
      const paneNode = findPaneInLayout(layout.rootLayout, paneId);
      if (paneNode?.type === 'pane' && !paneNode.activeTabId) {
        const tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const title = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
        useLayoutStore.getState().pane.openTab(paneId, {
          id: tabId,
          type: 'folder',
          title,
          path,
          pinned: false,
          closable: true,
          history: [path],
          historyIndex: 0,
        });
      }
      get().ensurePane(paneId);
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: {
            ...(s.panes[paneId] ?? emptyPaneData()),
            loading: true,
            error: null,
            currentPath: path, location, slideshow: false,
            entries: [],
            breadcrumb: pathToBreadcrumb(path),
            selectedPaths: new Set(),
            cursorPath: null,
            lastClickedPath: null,
            renameTarget: null,
            searchQuery: '',
            searchOpen: false,
          },
        },
      }));
      let result;
      try {
        result = await listPaneDirectory(path, request);
      } catch (error) {
        result = { ok: false as const, error: { message: String(error) } };
      }
      const rememberedView = await folderView;
      const fallbackView = await defaultView;
      if (directoryRequests.get(paneId) !== request || get().panes[paneId]?.currentPath !== path) return null;
      if ((folderViewRevisions.get(paneId) ?? 0) === viewRevision && supportsFolderViews) {
        set(s => ({ panes: { ...s.panes, [paneId]: { ...s.panes[paneId],
          viewMode: rememberedView?.viewMode ?? fallbackView,
          iconSize: rememberedView?.iconSize,
          customSort: rememberedView?.sortBy !== undefined || rememberedView?.sortDir !== undefined,
          sortBy: rememberedView?.sortBy ?? s.sortBy,
          sortDir: rememberedView?.sortDir !== undefined ? rememberedView.sortDir : s.sortDir,
          columnWidths: rememberedView?.columnWidths ?? {},
          visibleColumns: rememberedView?.visibleColumns ?? {},
        } } }));
      }
      if (result.ok) {
        primeDirectoryTags(result.data);
        set((s) => {
          const pending = s.pendingSessionSelections[paneId] ?? prior;
          const matches = pending && sameFilePath(pending.path, path);
          const paths = matches && (pending.paths.length || pending.cursorPath)
            ? new Set(result.data.entries.filter(entry => isVisible(entry, s)).map(entry => entry.path)) : null;
          const remaining = { ...s.pendingSessionSelections };
          if (pending) delete remaining[paneId];
          return ({
          pendingSessionSelections: remaining,
          panes: {
            ...s.panes,
            [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), entries: result.data.entries, loading: false,
              ...(prior ? { searchQuery: prior.searchQuery, searchOpen: prior.searchOpen, fileType: prior.fileType } : {}),
              ...(pending && paths ? { selectedPaths: new Set(pending.paths.filter(item => paths.has(item))), cursorPath: pending.cursorPath && paths.has(pending.cursorPath) ? pending.cursorPath : null,
                lastClickedPath: pending.cursorPath && paths.has(pending.cursorPath) ? pending.cursorPath : null } : {}) },
          },
        }); });
        return request;
      } else {
        set((s) => ({
          panes: {
            ...s.panes,
            [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), loading: false, error: result.error.message, entries: [] },
          },
        }));
        return null;
      }
    },

    // Repeated manual commands can share a scan. A watcher or completed mutation
    // must start a fresh scan even when the previous one has not returned yet.
    requestRefresh: (paneId) => {
      const pane = get().panes[paneId];
      if (!pane?.currentPath || pane.loading) return;
      const now = performance.now();
      const burst = manualRefresh.get(paneId);
      // When several commands have already shared a scan, its final few
      // keystrokes can arrive just after a fast listing completes. Only join
      // an existing rapid burst, never a retry or a filesystem notification.
      if (burst && !pane.error && now - burst.start < 200 && now - burst.last < 80 &&
          (refreshing.has(paneId) || burst.repeated)) {
        burst.last = now;
        burst.repeated = true;
        return;
      }
      if (refreshing.has(paneId)) return;
      void get().refresh(paneId);
      manualRefresh.set(paneId, { start: now, last: now, repeated: false });
    },
    watchBatch: async (paneId, path, token, names, active) => {
      const before = get().panes[paneId];
      if (!active() || before?.currentPath !== path || before.loading || refreshing.has(paneId)) return;
      const request = directoryRequests.get(paneId);
      const changes = canPatchListing(before.entries) && window.tabula.fs.readWatchBatch
        ? await window.tabula.fs.readWatchBatch(paneId, path, token, names).catch(() => null) : null;
      const pane = get().panes[paneId];
      if (!active() || request !== directoryRequests.get(paneId) || pane?.currentPath !== path ||
          pane.loading || pane.entries !== before.entries) return;
      const direction = pane.sortDir === undefined ? get().sortDir : pane.sortDir;
      const entries = direction && pane.viewMode !== 'columns' && changes?.length === names.length
        ? mergeWatchBatch(pane.entries, changes) : null;
      if (!entries) return get().refresh(paneId, true);
      set(s => ({ panes: { ...s.panes, [paneId]: { ...pane, entries } } }));
    },
    refresh: async (paneId, preserveSelection = false) => {
      const data = get().panes[paneId];
      if (!data?.currentPath) return;
      abortListing(paneId);
      refreshing.add(paneId);
      const request = ++nextDirectoryRequest;
      directoryRequests.set(paneId, request);
      let result;
      try {
        result = await listPaneDirectory(data.currentPath, request, data.entries);
      } catch (error) {
        result = { ok: false as const, error: { message: String(error) } };
      } finally {
        if (directoryRequests.get(paneId) === request) refreshing.delete(paneId);
      }
      if (directoryRequests.get(paneId) !== request || get().panes[paneId]?.currentPath !== data.currentPath) return;
      if (result.ok) {
        primeDirectoryTags(result.data);
        set((s) => ({
          panes: {
            ...s.panes,
            [paneId]: (() => {
              const pane = s.panes[paneId];
              // Neighbor columns use the identity of the listing to refresh their own paths.
              const entries = pane.viewMode === 'columns' && pane.entries === result.data.entries
                ? pane.entries.slice() : result.data.entries;
              const updated = { ...pane, entries, loading: false, error: null };
              if (!preserveSelection) return { ...updated, selectedPaths: new Set<string>() };
              if (!pane.selectedPaths.size && !pane.cursorPath && !pane.lastClickedPath) return updated;
              const present = new Set<string>();
              let cursorPath = null, lastClickedPath = null;
              for (const entry of updated.entries) {
                if (!isVisible(entry, s)) continue;
                if (pane.selectedPaths.has(entry.path)) present.add(entry.path);
                if (entry.path === pane.cursorPath) cursorPath = entry.path;
                if (entry.path === pane.lastClickedPath) lastClickedPath = entry.path;
                // Avoid hashing the rest of a large listing once all tracked paths are accounted for.
                if (present.size === pane.selectedPaths.size && cursorPath === pane.cursorPath &&
                    lastClickedPath === pane.lastClickedPath) break;
              }
              const selectedPaths = new Set([...pane.selectedPaths].filter(path => present.has(path)));
              return { ...updated, selectedPaths, cursorPath, lastClickedPath };
            })(),
          },
        }));
      } else {
        set((s) => ({
          panes: {
            ...s.panes,
            [paneId]: { ...s.panes[paneId], loading: false, error: result.error.message },
          },
        }));
      }
    },

    // ============ 视图(per-pane) ============
    setViewMode: (paneId, mode) => {
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), viewMode: mode, slideshow: false },
        },
      }));
      saveFolderView(paneId, { viewMode: mode }, true);
    },

    setDetailColumns: (paneId, settings, persist = true) => {
      if (!get().panes[paneId]) return;
      set(s => ({ panes: { ...s.panes, [paneId]: { ...s.panes[paneId], ...settings } } }));
      if (persist) saveFolderView(paneId, settings);
    },

    // G007: 设置 pane 的分组模式(per-pane;v1 不持久化,UI 渲染延后实现)
    setGroupBy: (paneId, mode) => {
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), groupBy: mode },
        },
      }));
    },

    setDefaultSort: (sortBy, sortDir) => {
      const { activePaneId } = useLayoutStore.getState();
      const pane = get().panes[activePaneId];
      const patch = { sortBy, sortDir };
      // Folders with no local override inherit defaults. Respect overrides in other panes.
      set(s => ({ ...patch, panes: Object.fromEntries(Object.entries(s.panes).map(([id,data])=>
        [id, id===activePaneId || !data.customSort ? { ...data,...patch } : data])) }));
      if (pane?.customSort) saveFolderView(activePaneId, patch);
      void persistConfig(SORTBY_KEY, sortBy);
      void persistConfig(SORTDIR_KEY, sortDir);
    },

    cycleSort: (field, paneId) => {
      const pane = paneId ? get().panes[paneId] : undefined;
      const sortBy = pane?.sortBy ?? get().sortBy;
      const sortDir = pane?.sortDir !== undefined ? pane.sortDir : get().sortDir;
      let nextDir: SortDir;
      if (sortBy !== field) {
        nextDir = 'asc';
      } else {
        if (sortDir === 'asc') nextDir = 'desc';
        else if (sortDir === 'desc') nextDir = null;
        else nextDir = 'asc';
      }
      if (paneId && pane) {
        set(s => ({ panes: { ...s.panes, [paneId]: { ...s.panes[paneId], customSort: true, sortBy: field, sortDir: nextDir } } }));
        saveFolderView(paneId, { sortBy: field, sortDir: nextDir });
      } else {
        set({ sortBy: field, sortDir: nextDir });
        void persistConfig(SORTBY_KEY, field);
        void persistConfig(SORTDIR_KEY, nextDir);
      }
    },

    toggleShowHidden: () => get().setVisibility('showHidden', !get().showHidden),
    setVisibility: (key, value) => {
      if (get()[key] === value) return;
      const linkedDots = key === 'showHidden' && getCachedPlatform() !== 'windows';
      set(s => ({
        [key]: value,
        ...(linkedDots ? { showDotFiles: value } : {}),
        panes: Object.fromEntries(Object.entries(s.panes).map(([id, pane]) => [id, {
          ...pane, selectedPaths: new Set<string>(), cursorPath: null, lastClickedPath: null,
        }])),
      }));
      void persistConfig(key, value);
      if (linkedDots) void persistConfig('showDotFiles', value);
      const gs = get().globalSearch;
      if (gs.open) void get().runGlobalSearch(gs.query, gs.rootPath, gs.fileType, gs.criteria, gs.allDepths, gs.limit);
    },

    toggleShowExtensions: () => {
      const v = !get().showExtensions;
      set({ showExtensions: v });
      void persistConfig(EXT_KEY, v);
    },

    hydrateFromConfig: async (snapshot) => {
      try {
        const all = snapshot ?? await window.tabula.config.all();
        set({
          sortBy: (all.sortBy ?? 'name') as SortField,
          sortDir: (all.sortDir !== undefined ? all.sortDir : 'asc') as SortDir,
          pinyinJump: !!all.pinyinJump,
          showHidden: all.showHidden ?? false,
          showDotFiles: all.showDotFiles ?? (getCachedPlatform() !== 'windows' && !!all.showHidden),
          showSystem: all.showSystem ?? false,
          showExtensions: all.showExtensions ?? true,
          thumbnailSize: Math.max(40, Math.min(160, all.thumbnailSize ?? 64)),
        });
      } catch (e) {
        console.warn('[file-store] hydrate failed', e);
      }
    },

    ...createSelectionSlice(set, get, store),

    // ============ 重命名 ============
    beginRename: (paneId, path) => {
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), renameTarget: path },
        },
      }));
    },

    endRename: (paneId) => {
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), renameTarget: null },
        },
      }));
    },

    renameEntry: async (paneId, oldPath, newName) => {
      const trimmed = newName.trim();
      if (!trimmed) {
        const msg = uiText('重命名失败: 名称不能为空');
        get().showToast(msg, 'error', 4000);
        return { ok: false, error: msg };
      }
      const oldName = basename(oldPath);
      if (trimmed === oldName) {
        set((s) => ({
          panes: {
            ...s.panes,
            [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), renameTarget: null },
          },
        }));
        return { ok: true };
      }
      const data = get().panes[paneId];
      const parent = parentPath(oldPath);
      const newPath = joinPath(parent, trimmed);
      // POSIX rename(2) 在目标已存在时静默覆盖 — 必须 stat 预检
      // 注意:排除"自己改自己名"的情况(trimmed === oldName 已上面拦截,但 basename
      // 大小写敏感的 FS 上 case-only rename 是允许的,这里也放过)
      if (!sameFilePath(newPath, oldPath)) {
        const exists = await window.tabula.fs.stat(newPath);
        if (exists.ok) {
          const msg = uiText`重命名失败: 已存在同名项 "${trimmed}"`;
          get().showToast(msg, 'error', 4000);
          return { ok: false, error: msg };
        }
      }
      const res = await window.tabula.fs.rename(oldPath, newPath);
      if (!res.ok) {
        const msg = uiText`重命名失败: ${fileErrorMessage(res.error)}`;
        get().showToast(msg, 'error', 4000);
        return { ok: false, error: msg };
      }
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), renameTarget: null },
        },
      }));
      if (data?.currentPath) {
        await get().refresh(paneId);
      }
      return { ok: true };
    },

    // ============ 删除 ============
    deleteSelected: (paneId, paths) => deleteSelection(paneId, true, paths),
    permanentDelete: (paneId, paths) => deleteSelection(paneId, false, paths),

    // ============ 路径栏 ============
    openPathBar: (paneId, initial) => {
      pathBarGeneration++;
      const data = get().panes[paneId];
      set({
        pathBarOpen: true,
        pathBarTargetPaneId: paneId,
        pathBarValue: initial ?? data?.currentPath ?? '',
        pathBarError: null,
        pathBarCompletions: [],
      });
    },

    closePathBar: () => {
      pathBarGeneration++;
      set({ pathBarOpen: false, pathBarValue: '', pathBarError: null, pathBarCompletions: [] });
    },

    setPathBarValue: (value) => {
      pathBarGeneration++;
      set({ pathBarValue: value, pathBarError: null, pathBarCompletions: [] });
    },

    completePathBar: async () => {
      const { pathBarTargetPaneId } = get();
      let {pathBarValue} = get();
      if (!pathBarValue) return;
      const generation = ++pathBarGeneration;
      try {
        const special=needsSpecialPath(pathBarValue) ? await window.tabula.platform.specialPaths() : undefined;
        if (generation !== pathBarGeneration) return;
        const current=pathBarTargetPaneId ? get().panes[pathBarTargetPaneId]?.currentPath : '';
        pathBarValue=addressPath(pathBarValue,current??'',special);
      } catch (error) {
        if (generation===pathBarGeneration) set({pathBarError:String(error)});
        return;
      }
      const m = pathBarValue.match(/^(.*[\\/])([^\\/]*)$/);
      let base: string;
      let prefix: string;
      if (m) {
        base = m[1]!;
        prefix = m[2]!.toLowerCase();
      } else {
        if (/^[a-zA-Z]:$/.test(pathBarValue)) {
          base = pathBarValue + '\\';
          prefix = '';
        } else {
          const cur = pathBarTargetPaneId ? get().panes[pathBarTargetPaneId]?.currentPath : '';
          base = cur ?? '';
          prefix = pathBarValue.toLowerCase();
        }
      }
      void (async () => {
        let res;
        try {
          res = await window.tabula.fs.listDir(base, undefined, 'folders');
        } catch (error) {
          if (generation === pathBarGeneration) set({ pathBarError: error instanceof Error ? error.message : uiText('无法读取目录') });
          return;
        }
        if (generation !== pathBarGeneration) return;
        if (!res.ok) {
          set({ pathBarError: res.error.message, pathBarCompletions: [] });
          return;
        }
        const dirs = res.data.entries
          .filter((e) => e.isDirectory && isVisible(e, get()) && (prefix === '' || e.name.toLowerCase().startsWith(prefix)))
          .map((e) => joinPath(base, e.name));
        if (dirs.length === 0) {
          set({ pathBarError: uiText('没有匹配的目录'), pathBarCompletions: [] });
          return;
        }
        if (dirs.length === 1) {
          set({ pathBarValue: joinPath(dirs[0]!, ''), pathBarCompletions: dirs, pathBarError: null });
          return;
        }
        const names = dirs.map((p) => basename(p));
        const minLen = names.reduce((min,n)=>Math.min(min,n.length),Infinity);
        let common = '';
        for (let i = 0; i < minLen; i++) {
          const c = names[0]![i]!.toLowerCase();
          if (names.every((n) => n[i]!.toLowerCase() === c)) common += names[0]![i];
          else break;
        }
        const newValue =
          common.length > prefix.length ? joinPath(base, common) : pathBarValue;
        set({
          pathBarValue: newValue,
          pathBarCompletions: dirs,
          pathBarError: null,
        });
      })();
    },

    submitPathBar: async () => {
      const { pathBarValue, pathBarCompletions, pathBarTargetPaneId } = get();
      const generation = ++pathBarGeneration;
      let target = pathBarValue.trim();
      if (!target) {
        set({ pathBarError: uiText('路径不能为空') });
        return;
      }
      if (pathBarCompletions.length > 0 && target.endsWith('\\') === false && target.endsWith('/') === false) {
        const first = pathBarCompletions[0];
        if (first?.toLowerCase().startsWith(target.toLowerCase())) {
          target = first;
        }
      }
      let res;
      try {
        const special=needsSpecialPath(target) ? await window.tabula.platform.specialPaths() : undefined;
        if (generation !== pathBarGeneration) return;
        const current=pathBarTargetPaneId ? get().panes[pathBarTargetPaneId]?.currentPath : '';
        target=addressPath(target,current??'',special);
        res = await window.tabula.fs.checkDirectory(target);
      } catch (error) {
        if (generation === pathBarGeneration) set({ pathBarError: error instanceof Error ? error.message : uiText('无法打开此目录') });
        return;
      }
      if (generation !== pathBarGeneration) return;
      if (!res.ok) {
        set({ pathBarError: res.error.message });
        return;
      }
      if (!pathBarTargetPaneId || !findPaneInLayout(useLayoutStore.getState().rootLayout, pathBarTargetPaneId)) {
        set({ pathBarError: uiText('目标窗格已关闭，请重新打开转到路径') });
        return;
      }
      set({ pathBarOpen: false, pathBarValue: '', pathBarError: null, pathBarCompletions: [] });
      if (pathBarTargetPaneId) {
        await useLayoutStore.getState().pane.navigate(pathBarTargetPaneId, res.data);
      }
    },

    // ============ 过滤+排序输出 ============
    getFilteredSortedEntries: (paneId) => {
      const data = get().panes[paneId];
      if (!data) return [];
      const { sortBy, sortDir, showHidden, showSystem, showDotFiles } = get();
      return displayEntries(data, { sortBy: data.sortBy ?? sortBy, sortDir: data.sortDir !== undefined ? data.sortDir : sortDir, showHidden, showSystem, showDotFiles });
    },

    // ============ P3: 工具 - 取 pane 路径 ============
    getPanePath: (paneId) => {
      return get().panes[paneId]?.currentPath ?? '';
    },

    getPanePathByLayout: (paneId) => {
      // 走 file-store 缓存的 currentPath(loadDir 同步)
      // 不再回退 layout-store(避免循环 import)
      return get().panes[paneId]?.currentPath ?? null;
    },

    // ============ P3: 剪贴板 ============
    copyPaths: (paneId, paths) => setFileClipboard(paneId, 'copy', paths),
    copySelected: (paneId) => setFileClipboard(paneId, 'copy'),

    cutResults: (paneId, results) => setFileClipboard(paneId, 'cut', results.map(row => row.path), results),
    cutSelected: (paneId) => setFileClipboard(paneId, 'cut'),

    syncFileClipboard: async () => {
      if (!nativeClipboard()) return;
      const generation = clipboardGeneration;
      pendingClipboardRead = pendingClipboardRead.then(async () => {
        await pendingClipboardWrite;
        try {
          const result = await window.tabula.fs.readFileClipboard();
          if (generation !== clipboardGeneration) return;
          if (!result.ok) throw new Error(result.error.message);
          const prior = get().clipboard;
          if (!prior && !result.data.paths.length) return;
          if (prior?.results && prior.sequence === result.data.sequence && result.data.mode === 'cut' &&
            prior.paths.length === result.data.paths.length && prior.paths.every((p,i) => sameFilePath(p, result.data.paths[i]))) return;
          set({ clipboard: result.data.paths.length ? { ...result.data, sourcePaneId: null } : null });
        } catch (error) {
          if (generation === clipboardGeneration) {
            set({ clipboard: null });
            get().showToast(uiText`读取系统剪贴板失败: ${String(error)}`, 'warn', 4000);
          }
        }
      });
      await pendingClipboardRead;
    },

    clearClipboard: () => {
      clipboardGeneration++;
      set({ clipboard: null });
    },

    // ============ P3: 粘贴 ============
    pasteToPane: async (paneId, moveHere = false) => {
      const target = get().getPanePathByLayout(paneId);
      if (nativeClipboard()) await get().syncFileClipboard();
      const cb = get().clipboard;
      if (!cb || cb.paths.length === 0) {
        get().showToast(uiText('剪贴板为空'), 'warn');
        return;
      }
      const destDir = get().getPanePath(paneId) || get().getPanePathByLayout(paneId) || '';
      if (!destDir) {
        get().showToast(uiText('无法确定目标目录'), 'error');
        return;
      }
      const node=findPaneInLayout(useLayoutStore.getState().rootLayout,paneId);
      const active=node?.type==='pane' && node.tabs.find(tab=>tab.id===node.activeTabId);
      if (moveHere && (!target || target !== destDir || !active || !sameFilePath(active.path ?? '',target) || /^(tabula|trash):/.test(target))) {
        get().showToast(uiText('目标位置已变化，请在文件夹中重新操作'), 'warn');
        return;
      }
      const mode: 'copy' | 'move' = moveHere || cb.mode === 'cut' ? 'move' : 'copy';
      if (cb.results && mode === 'move') {
        try {
          const { sources, skipped } = await moveResults(cb.results, destDir);
          await completeCut(cb.paths);
          if (sources.length) await refreshAffected(sources, destDir);
          get().showToast(uiText`已移动 ${sources.length} 项，跳过 ${skipped.length} 项`, skipped.length ? 'warn' : 'success');
        } catch (error) { get().showToast(String(error), 'error'); }
        return;
      }
      await get().performBulk(cb.paths, destDir, mode, paneId);
    },

    // ============ P3: 拖放 ============
    startDrag: (paths, sourcePaneId) => {
      set({
        dragState: { paths, sourcePaneId, effect: 'copy', targetPath: null, targetKind: null },
      });
    },

    setDragTarget: (targetPath, targetKind, effect='copy') => {
      const cur = get().dragState;
      if (!cur) return;
      set({
        dragState: { ...cur, targetPath, targetKind, effect },
      });
    },

    endDrag: () => {
      set({ dragState: null });
    },

    // ============ P3: 新建 / 批量打开 ============
    createFolder: async (paneId, name) => {
      const trimmed = name.trim();
      if (!trimmed) return { ok: false, error: uiText('名称不能为空') };
      const destDir = get().getPanePath(paneId);
      if (!destDir) return { ok: false, error: uiText('当前目录未加载') };
      // 目标已存在 → 拒绝(POSIX mkdir 目录已存在会返回 EEXIST,但写文件式的 fs.mkdir
      // 实现可能直接当 OK 处理;统一用 stat 预检避免覆盖/歧义)
      const target = joinPath(destDir, trimmed);
      const exists = await window.tabula.fs.stat(target);
      if (exists.ok) {
        const msg = uiText`已存在同名项: ${trimmed}`;
        get().showToast(msg, 'error', 4000);
        return { ok: false, error: msg };
      }
      const res = await window.tabula.fs.mkdir(destDir, trimmed);
      if (!res.ok) {
        get().showToast(uiText`新建文件夹失败: ${res.error.message}`, 'error', 4000);
        return { ok: false, error: res.error.message };
      }
      get().showToast(uiText`已新建文件夹: ${trimmed}`, 'success', 2000);
      await get().refresh(paneId);
      return { ok: true, path: res.data };
    },

    createFile: async (paneId, name) => {
      const trimmed = name.trim();
      if (!trimmed) return { ok: false, error: uiText('名称不能为空') };
      const destDir = get().getPanePath(paneId);
      if (!destDir) return { ok: false, error: uiText('当前目录未加载') };
      const target = joinPath(destDir, trimmed);
      // 预检只用于提前提示，最终由主进程独占创建。
      const exists = await window.tabula.fs.stat(target);
      if (exists.ok || exists.error.code !== 'ENOENT') {
        const error = exists.ok ? uiText`已存在同名项: ${trimmed}` : exists.error.message;
        get().showToast(error, 'error', 4000);
        return { ok: false, error };
      }
      const res = await window.tabula.fs.createFile(target);
      if (!res.ok) {
        const error = res.error.code === 'EEXIST' || res.error.code === 'EISDIR'
          ? uiText`已存在同名项: ${trimmed}` : res.error.message;
        get().showToast(uiText`新建文件失败: ${error}`, 'error', 4000);
        return { ok: false, error };
      }
      get().showToast(uiText`已新建文件: ${trimmed}`, 'success', 2000);
      await get().refresh(paneId);
      return { ok: true, path: target };
    },

    openEntry: async (paneId, entry) => {
      let directory = entry.path;
      if (!entry.isDirectory) {
        const source = findPaneInLayout(useLayoutStore.getState().rootLayout, paneId);
        try {
          const result = await window.tabula.fs.openPath(entry.path);
          if (!result.ok) {
            get().showToast(result.error.message, 'error');
            return;
          }
          if (result.data.kind === 'file') return 'file';
          directory = result.data.path;
        } catch (error) {
          get().showToast(String(error), 'error');
          return;
        }
        // A delayed shortcut lookup must not redirect a different tab.
        const current = findPaneInLayout(useLayoutStore.getState().rootLayout, paneId);
        if (source?.type !== 'pane' || current?.type !== 'pane' || source.activeTabId !== current.activeTabId) return;
      }
      await useLayoutStore.getState().pane.navigate(paneId, directory);
      return 'directory';
    },

    openSelected: async (paneId) => {
      const data = get().panes[paneId];
      if (!data || data.selectedPaths.size === 0) return;
      const entries = data.entries;
      for (const p of data.selectedPaths) {
        const e = entries.find((x) => x.path === p);
        if (!e) continue;
        // Stop at the first folder, including a shortcut to one.
        if (await get().openEntry(paneId, e) === 'directory') break;
      }
    },

    // ============ P3: Toast / Progress ============
    showToast: (message, kind = 'info', durationMs = 3000, details) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      set((s) => ({
        toasts: [...s.toasts, { id, message, kind, duration: durationMs, createdAt: Date.now(), details }],
      }));
      if (durationMs > 0) {
        setTimeout(() => get().dismissToast(id), durationMs);
      }
      return id;
    },

    dismissToast: (id) => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },

    setProgress: (p) => {
      set({ progress: p });
    },

    // ============ P3: 冲突解决 ============
    resolveConflict: async (resolution, newName, applyAll) => {
      const pending = get().pendingConflicts;
      if (!pending) return;
      if (resolution === 'cancelAll') {
        set({ pendingConflicts: null });
        get().showToast(uiText('已取消粘贴'), 'info', 2000);
        return;
      }
      if (!pending.queue.length) return;
      let pc;
      try {
        pc = await decide(pending, resolution, newName, applyAll);
      } catch (error) {
        get().showToast((error as Error).message, 'error');
        return;
      }
      if (get().pendingConflicts !== pending) return;
      if (pc.queue.length === 0) {
        const allOps = [...pc.autoResolved, ...pc.resolved];
        set({ pendingConflicts: null });
        if (!allOps.length && !(pc.mode === 'move' && pc.reviews.some(review => review.merge))) {
          get().showToast(uiText('无文件需要处理'), 'info', 1500);
          return;
        }
        const verb = pc.mode === 'copy' ? uiText('复制') : uiText('移动');
        get().setProgress({
          operation: pc.mode,
          count: allOps.length,
          message: uiText`正在${verb} ${allOps.length} 项…`,
        });
        try {
          let success = 0;
          let firstError: string | null = null;
          const operations = allOps.filter((op) => op.dest !== op.source);
          const cb = get().clipboard;
          const completedSources = pc.skipped ? operations.map(op => op.source) : pc.sources;
          const request = {
            ...(pc.reviews.length ? { folderReviews: pc.reviews } : {}),
            sources: operations.map((op) => op.source),
            destination: pc.destinationDir,
            destinations: operations.map((op) => op.dest),
            overwrites: operations.map((op) => op.overwrite),
            clipboardSequence: pc.mode === 'move' && cb?.mode === 'cut' && cb.paths.every((path) => completedSources.some(source => sameFilePath(path, source))) ? cb.sequence : undefined,
          };
          const result = await window.tabula.fs[pc.mode === 'copy' ? 'copy' : 'move'](request);
          if (!result.ok && result.error.code === 'ABORT_ERR') {
            get().setProgress(null);
            get().showToast(uiText('操作已取消，文件已回滚'), 'info', 2500);
            await refreshAffected(pc.sources, pc.destinationDir);
            return;
          }
          if (result.ok) success = operations.length;
          else firstError = fileErrorMessage(result.error);
          get().setProgress(null);
          if (pc.mode === 'move' && !firstError) await completeCut(completedSources);
          if (firstError) {
            get().showToast(
              uiText`${verb}失败: ${firstError} (成功 ${success}/${allOps.length})`,
              'error',
              4000,
            );
          } else {
            get().showToast(uiText`已${verb} ${success} 项`, 'success', 2500);
          }
          await refreshAffected(pc.sources, pc.destinationDir);
        } catch (e) {
          get().setProgress(null);
          get().showToast(uiText`${verb}失败: ${String(e)}`, 'error', 4000);
        }
        return;
      }
      // 有更多冲突,更新队列继续处理
      set({ pendingConflicts: { ...pc } });
    },

    ...createTrashSlice(set, get, store),

    // ============ P4: 当前目录过滤 (Ctrl+F) ============
    openSearch: (paneId) => {
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), searchOpen: true },
        },
      }));
    },
    closeSearch: (paneId) => {
      // Esc 退出 / 清空:折叠面板,但保留 query(用户可以再 Ctrl+F 出来)
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), searchOpen: false },
        },
      }));
    },
    setSearchQuery: (paneId, q) => {
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), searchQuery: q },
        },
      }));
    },
    clearSearch: (paneId) => {
      set((s) => ({
        panes: {
          ...s.panes,
          [paneId]: { ...(s.panes[paneId] ?? emptyPaneData()), searchQuery: '', searchOpen: false },
        },
      }));
    },

    ...createPreviewSlice(set, get, store),

    ...createSearchSlice(set, get, store),

    // ============ P3: 批量 copy / move 入口 ============
    performBulk: async (sources, destDir, mode, paneId) => {
      if (sources.length === 0) return { ok: true, moved: 0 };
      // 不能把目录粘贴到自己或子目录(简单防呆:检测 destDir 是否在 sources 之下)
      // v1:不防呆,交给用户
      // 先扫冲突
      const conflicts: ConflictItem[] = [];
      const autoResolved: { source: string; dest: string; overwrite: boolean; }[] = [];
      for (const src of sources) {
        if (!src) continue;
        if (mode === 'move' && sameFilePath(src, destDir)) continue;
        const srcName = basename(src);
        if (!srcName) {
          continue;
        }
        const dest = joinPath(destDir, srcName);
        if (sameFilePath(dest, src)) {
          // 同源同目标:move 直接跳过;copy 在同目录需生成新名(加 -copy)
          if (mode === 'move') {
            continue;
          }
          // copy:在同目录生成带序号的副本名
          const dotIdx = srcName.lastIndexOf('.');
          const base = dotIdx > 0 ? srcName.slice(0, dotIdx) : srcName;
          const ext = dotIdx > 0 ? srcName.slice(dotIdx) : '';
          let copyName = base + uiText(' - 副本') + ext;
          let copyDest = joinPath(destDir, copyName);
          let counter = 2;
          while ((await window.tabula.fs.exists(copyDest)) && counter <= 99) {
            copyName = base + uiText(' - 副本 (') + counter + ')' + ext;
            copyDest = joinPath(destDir, copyName);
            counter++;
          }
          const exists = await window.tabula.fs.exists(copyDest);
          if (exists) {
            get().showToast(uiText('无法生成不重名的副本'), 'error', 3000);
            continue;
          }
          autoResolved.push({ source: src, dest: copyDest, overwrite: false });
          continue;
        }
        const exists = await window.tabula.fs.exists(dest);
        if (exists) {
          // 收集 stat
          const [from, to] = await Promise.all([window.tabula.fs.stat(src), window.tabula.fs.stat(dest)]);
          if (!from.ok || !to.ok) {
            const error = !from.ok ? from.error.message : !to.ok ? to.error.message : uiText('无法读取冲突项目');
            get().showToast(error, 'error');
            return { ok: false, moved: 0, error };
          }
          const item: ConflictItem = {
            sourcePath: src, sourceName: srcName, destPath: dest, destDir, destName: srcName,
            isDirectory: to.data.isDirectory, sourceIsDirectory: from.data.isDirectory,
            sourceSize: from.data.size, sourceMtime: from.data.mtime, destSize: to.data.size, destMtime: to.data.mtime,
            special: from.data.isSymlink || to.data.isSymlink,
          };
          if (item.isDirectory && item.sourceIsDirectory && !item.special) {
            const preview = await window.tabula.fs.previewMerge(src, dest);
            if (!preview.ok) {
              get().showToast(uiText('无法生成合并预览 · ') + preview.error.message, 'error');
              return { ok: false, moved: 0, error: preview.error.message };
            }
            item.preview = preview.data;
          }
          conflicts.push(item);
        } else {
          autoResolved.push({ source: src, dest, overwrite: false });
        }
      }
      if (conflicts.length > 0) {
        set({
          pendingConflicts: {
            paneId: paneId ?? '',
            sources,
            destinationDir: destDir,
            mode,
            resolved: [],
            queue: conflicts,
            autoResolved,
          },
        });
        return { ok: true, moved: 0 }; // 等待用户解决
      }
      // Every item already resides in the destination: don't issue an empty
      // move or present a conflict/success message for an operation that did nothing.
      if (autoResolved.length === 0) return { ok: true, moved: 0 };
      // 无冲突,直接执行
      const verb = mode === 'copy' ? uiText('复制') : uiText('移动');
      get().setProgress({ operation: mode, count: autoResolved.length, message: uiText`正在${verb} ${autoResolved.length} 项…` });
      try {
        let success = 0;
        let firstError: string | null = null;
        const request = {
          sources: autoResolved.map((op) => op.source),
          destination: destDir,
          // 透传 op.dest, including generated keep-both names. One batch creates one undo entry.
          destinations: autoResolved.map((op) => op.dest),
          overwrites: autoResolved.map((op) => op.overwrite),
          clipboardSequence: mode === 'move' && get().clipboard?.mode === 'cut' && get().clipboard!.paths.every((path) => autoResolved.some((op) => sameFilePath(path, op.source))) ? get().clipboard?.sequence : undefined,
        };
        const result = await window.tabula.fs[mode === 'copy' ? 'copy' : 'move'](request);
        if (!result.ok && result.error.code === 'ABORT_ERR') {
          get().setProgress(null);
          get().showToast(uiText('操作已取消，文件已回滚'), 'info', 2500);
          await refreshAffected(sources, destDir);
          return { ok: false, moved: 0, error: result.error.message };
        }
        if (result.ok) success = autoResolved.length;
        else firstError = fileErrorMessage(result.error);
        get().setProgress(null);
        if (firstError) {
          get().showToast(uiText`${verb}失败: ${firstError} (成功 ${success}/${autoResolved.length})`, 'error', 4000);
          return { ok: false, moved: success, error: firstError };
        } else {
          get().showToast(uiText`已${verb} ${success} 项`, 'success', 2500);
          if (mode === 'move') await completeCut(autoResolved.map((op) => op.source));
          await refreshAffected(sources, destDir);
          return { ok: true, moved: success };
        }
      } catch (e) {
        get().setProgress(null);
        get().showToast(uiText`${verb}失败: ${String(e)}`, 'error', 4000);
        return { ok: false, moved: 0, error: String(e) };
      }
    },

    ...createThumbnailSlice(set, get, store),

    ...createArchiveSlice(set, get, store),
  };
});
