import { uiText } from '@tabula/core/locale';
import type { DeleteItem, TrashEmptyResult, TrashEntry } from '@tabula/bridge';
import type { FileSlice, FileStore } from './types';
import { useLayoutStore } from '../layout-store';
import { inRecycleBin } from './deletion';

type Actions =
  | 'openTrashFilter' | 'filterTrash'
  | 'loadTrash'
  | 'restoreTrashItems'
  | 'permanentDeleteItems'
  | 'emptyTrash'
  | 'trashSelectOne'
  | 'trashToggleSelect'
  | 'trashRangeSelect'
  | 'trashClearSelection'
  | 'trashSelectAll'
  | 'getTrashCount';

const blank = { name: '', path: '', from: '', to: '', focus: 0 };
export function filterTrashEntries(entries: TrashEntry[], filter: FileStore['trashFilter']) {
  if (!filter) return entries;
  const name = filter.name.toLowerCase().trim(), path = filter.path.replaceAll('\\', '/').toLowerCase().trim();
  const start = filter.from ? new Date(filter.from + 'T00:00:00').getTime() : -Infinity;
  const end = filter.to ? new Date(filter.to + 'T23:59:59.999').getTime() : Infinity;
  return entries.filter(item => item.name.toLowerCase().includes(name) &&
    (!path || item.originalPath?.toLowerCase().replaceAll('\\', '/').includes(path)) &&
    item.deletedTime >= start && item.deletedTime <= end);
}

// A refresh always asks Windows for a new snapshot. Reuse the sorted view and
// scroll position only after all fields and the enumeration order match.
function sameTrashSnapshot(previous: TrashEntry[], next: TrashEntry[]) {
  return previous.length === next.length && previous.every((item, index) => {
    const other = next[index];
    return item.itemPath === other.itemPath && item.originalPath === other.originalPath &&
      item.name === other.name && item.deletedTime === other.deletedTime &&
      item.isDirectory === other.isDirectory && item.size === other.size;
  });
}

async function readTrash() {
  try {
    return await window.tabula.fs.trashList();
  } catch (err) {
    return { ok: false as const, error: { message: String(err) } };
  }
}

function snapshotState(previous: FileStore, result: Awaited<ReturnType<typeof readTrash>>) {
  // Preserve the last known items on read errors. The error view blocks actions
  // until a new snapshot is available.
  if (!result.ok) return { trashError: uiText('无法读取回收站 · ') + result.error.message, trashLoading: false };
  const { trashItems, trashSelectedPaths } = previous;
  const next = result.data.entries;
  if (sameTrashSnapshot(trashItems, next)) return { trashLoading: false };
  const selected = new Set<string>();
  if (trashSelectedPaths.size) {
    for (const item of filterTrashEntries(next, previous.trashFilter)) if (trashSelectedPaths.has(item.itemPath)) selected.add(item.itemPath);
  }
  return { trashItems: next, trashSelectedPaths: selected, trashLoading: false };
}

export const createTrashSlice: FileSlice<Actions> = (set, get) => ({
  openTrashFilter: () => set(state => ({ trashFilter: { ...(state.trashFilter ?? blank), focus: (state.trashFilter?.focus ?? 0) + 1 } })),
  filterTrash: patch => set(state => {
    const trashFilter = patch ? { ...(state.trashFilter ?? blank), ...patch } : null;
    const keep = filterTrashEntries(state.trashItems, trashFilter).filter(item => state.trashSelectedPaths.has(item.itemPath));
    return { trashFilter, trashSelectedPaths: new Set(keep.map(item => item.itemPath)) };
  }),
  loadTrash: async () => {
    if (get().trashLoading) return;
    set({ trashLoading: true, trashError: null, trashNotice: null });
    const result = await readTrash();
    set(snapshotState(get(), result));
  },

  restoreTrashItems: async (itemPaths, directory) => {
    if (!itemPaths.length) return { ok: true };
    const state = get();
    if (state.trashLoading || state.trashError) return { ok: false };
    set({ trashLoading: true, trashNotice: null });
    const items = new Map(state.trashItems.map(item => [item.itemPath, item]));
    const report: DeleteItem[] = [];
    for (const path of new Set(itemPaths)) {
      const item = items.get(path);
      const originalPath = item?.originalPath ?? undefined;
      try {
        if (!item) throw new Error(uiText('回收站项目已变化，请刷新后重试'));
        const res = directory ? await window.tabula.fs.trashRestore(path, originalPath, directory)
          : await window.tabula.fs.trashRestore(path, originalPath);
        report.push(res.ok
          ? { path, originalPath, restoreDirectory: directory, status: 'success', restoredPath: res.data?.restoredPath ?? originalPath }
          : { path, originalPath, restoreDirectory: directory, status: 'failed', reason: res.error.message });
      } catch (err) {
        report.push({ path, originalPath, restoreDirectory: directory, status: 'failed', reason: String(err) });
      }
    }
    const snapshot = await readTrash();
    if (snapshot.ok) {
      const remaining = new Set(snapshot.data.entries.map(item => item.itemPath));
      for (const item of report) {
        if (item.status === 'success' && remaining.has(item.path)) {
          item.status = 'failed';
          item.reason = uiText('项目仍在回收站中，无法确认恢复结果');
          delete item.restoredPath;
        }
      }
    }
    // Keep the rest of a batch visible when retrying a single failed row.
    const previous = state.deletionReport;
    const retry = report.length === 1 && previous?.mode === 'restore' &&
      previous.items.some(item => item.path === report[0].path && item.status === 'failed');
    const rows = retry ? previous.items.map(item => item.path === report[0].path ? report[0] : item) : report;
    set({ ...snapshotState(get(), snapshot), deletionReport: { mode: 'restore', items: rows } });
    const failures = report.filter(item => item.status === 'failed');
    const failed = failures.length;
    // The active bin already shows the per-item report. Keep the brief
    // notification for operations that completed after a tab change.
    if (inRecycleBin(useLayoutStore.getState().activePaneId)) return { ok: failed === 0 };
    if (failed) {
      const restored = report.length - failed;
      const summary = restored === 0 ? uiText`恢复失败（${failed} 项）` : uiText`已恢复 ${restored} 项，${failed} 项失败`;
      get().showToast(`${summary}: ${failures[0].reason}`, restored === 0 ? 'error' : 'warn', 5000);
    } else {
      get().showToast(uiText`已恢复 ${report.length} 项`, 'success', 2000);
    }
    return { ok: failed === 0 };
  },

  permanentDeleteItems: async (itemPaths) => {
    if (!itemPaths.length) return { ok: true };
    const res = await window.tabula.fs.delete(itemPaths, false);
    if (res.items?.length && (!res.ok || res.items.length > 1)) {
      set({ deletionReport: { mode: 'recycle', items: res.items } });
    }
    if (!res.ok) {
      if (res.items) {
        const removed = new Set(res.items.filter(item => item.status === 'success').map(item => item.path));
        set({ trashItems: get().trashItems.filter(item => !removed.has(item.itemPath)), trashSelectedPaths: new Set() });
      }
      get().showToast(uiText`永久删除失败: ${res.error.message}`, 'error', 4000);
      return { ok: false, error: res.error.message };
    }
    get().showToast(uiText`已永久删除 ${itemPaths.length} 项`, 'success', 2500);
    const remaining = get().trashItems.filter((x) => !itemPaths.includes(x.itemPath));
    set({ trashItems: remaining, trashSelectedPaths: new Set() });
    return { ok: true };
  },

  emptyTrash: async () => {
    if (get().trashLoading || get().trashError) return { ok: false };
    set({ trashLoading: true, trashNotice: null });
    let res: TrashEmptyResult;
    try {
      res = await window.tabula.fs.trashEmpty();
    } catch (err) {
      res = { ok: false, error: { code: 'UNKNOWN', message: String(err) } };
    }
    // Windows supplies its verified snapshot. Other providers and interrupted
    // IPC calls must be followed by a new enumeration, even on failure.
    const snapshot = res.snapshot ? { ok: true as const, data: res.snapshot } : await readTrash();
    let error = res.ok ? '' : res.error.message || uiText('系统未完成清空');
    if (!snapshot.ok) {
      error = [error, uiText('无法核对清空结果 · ') + snapshot.error.message].filter(Boolean).join('；');
    } else if (!error && (snapshot.data.entries.length || snapshot.data.total)) {
      error = uiText('回收站仍有项目，请刷新后重试');
    }
    const notice = error ? uiText('清空未完成 · ') + error : null;
    set({ ...snapshotState(get(), snapshot), trashNotice: notice, trashError: snapshot.ok ? null : notice });
    if (notice) {
      if (!inRecycleBin(useLayoutStore.getState().activePaneId)) get().showToast(notice, 'error', 5000);
      return { ok: false, error };
    }
    get().showToast(uiText('回收站已清空'), 'success', 2500);
    return { ok: true };
  },

  trashSelectOne: (itemPath) => {
    set({ trashSelectedPaths: new Set([itemPath]) });
  },

  trashToggleSelect: (itemPath) => {
    const sel = new Set(get().trashSelectedPaths);
    if (sel.has(itemPath)) sel.delete(itemPath);
    else sel.add(itemPath);
    set({ trashSelectedPaths: sel });
  },

  trashRangeSelect: (itemPath, ordered, anchor, additive) => {
    // The visible order may differ from the order returned by the system.
    const end = ordered.findIndex(item => item.itemPath === itemPath);
    if (end < 0) return;
    const current = get().trashSelectedPaths;
    const index = anchor && current.has(anchor) ? ordered.findIndex(item => item.itemPath === anchor) : -1;
    const start = index < 0 ? end : index;
    const next = additive ? new Set(current) : new Set<string>();
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++) next.add(ordered[i].itemPath);
    set({ trashSelectedPaths: next });
  },

  trashClearSelection: () => {
    set({ trashSelectedPaths: new Set() });
  },

  trashSelectAll: () => {
    const all = filterTrashEntries(get().trashItems, get().trashFilter).map((x) => x.itemPath);
    set({ trashSelectedPaths: new Set(all) });
  },

  getTrashCount: () => get().trashItems.length
});
