import type { FileSlice } from './types';

type Actions =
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

export const createTrashSlice: FileSlice<Actions> = (set, get) => ({
  // ============ P3: 回收站 ============
  loadTrash: async () => {
    set({ trashLoading: true, trashError: null });
    const result = await window.tabula.fs.trashList().catch(error => ({ ok: false as const, error: { message: String(error) } }));
    if (result.ok) {
      set({ trashItems: result.data.entries, trashLoading: false });
    } else {
      set({ trashItems: [], trashSelectedPaths: new Set(), trashLoading: false, trashError: '无法读取回收站 · ' + result.error.message });
    }
  },

  restoreTrashItems: async (itemPaths) => {
    if (!itemPaths.length) return { ok: true };
    const items = get().trashItems;
    const report: import('@tabula/bridge').DeleteItem[] = [];
    let failed = 0;
    let firstError: string | null = null;
    for (const itemPath of itemPaths) {
      const item = items.find((x) => x.itemPath === itemPath);
      const res = await window.tabula.fs.trashRestore(itemPath, item?.originalPath ?? undefined);
      report.push(res.ok ? { path: itemPath, status: 'success' } : { path: itemPath, status: 'failed', reason: res.error.message });
      if (!res.ok) {
        failed++;
        firstError ??= res.error.message;
      }
    }
    if (failed || report.length > 1) set({ deletionReport: { mode: 'restore', items: report } });
    if (failed > 0) {
      const restored = itemPaths.length - failed;
      const summary = restored === 0 ? `恢复失败（${failed} 项）` : `已恢复 ${restored} 项，${failed} 项失败`;
      get().showToast(`${summary}: ${firstError}`, restored === 0 ? 'error' : 'warn', 5000);
    } else {
      get().showToast(`已恢复 ${itemPaths.length} 项`, 'success', 2000);
    }
    await get().loadTrash();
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
      get().showToast(`永久删除失败: ${res.error.message}`, 'error', 4000);
      return { ok: false, error: res.error.message };
    }
    get().showToast(`已永久删除 ${itemPaths.length} 项`, 'success', 2500);
    const remaining = get().trashItems.filter((x) => !itemPaths.includes(x.itemPath));
    set({ trashItems: remaining, trashSelectedPaths: new Set() });
    return { ok: true };
  },

  emptyTrash: async () => {
    const res = await window.tabula.fs.trashEmpty();
    if (!res.ok) {
      get().showToast(`清空回收站失败: ${res.error.message}`, 'error', 4000);
      return { ok: false, error: res.error.message };
    }
    get().showToast('回收站已清空', 'success', 2500);
    set({ trashItems: [], trashSelectedPaths: new Set() });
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

  trashRangeSelect: (itemPath) => {
    const items = get().trashItems;
    const endIdx = items.findIndex((x) => x.itemPath === itemPath);
    if (endIdx < 0) return;
    const sel = new Set(get().trashSelectedPaths);
    for (let i = 0; i <= endIdx; i++) sel.add(items[i]!.itemPath);
    set({ trashSelectedPaths: sel });
  },

  trashClearSelection: () => {
    set({ trashSelectedPaths: new Set() });
  },

  trashSelectAll: () => {
    const all = get().trashItems.map((x) => x.itemPath);
    set({ trashSelectedPaths: new Set(all) });
  },

  getTrashCount: () => get().trashItems.length
});
