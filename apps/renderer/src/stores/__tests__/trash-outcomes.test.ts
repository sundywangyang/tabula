import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrashEntry } from '@tabula/bridge';
import { useFileStore } from '../file-store';
import { deferred, seedFiles } from './file-fixtures';

const [c, d]: TrashEntry[] = ['C:', 'D:'].map(drive => ({
  name: '资料.txt', itemPath: drive + '\\$Recycle.Bin\\$R123.txt',
  originalPath: drive + '\\目录\\资料.txt', size: 42, deletedTime: 123, isDirectory: false,
}));
const paths = [c.itemPath, d.itemPath];
const snapshot = (...entries: TrashEntry[]) => ({ entries, total: entries.length });
const list = (...entries: TrashEntry[]) => ({ ok: true, data: snapshot(...entries) });
const error = (message: string) => ({ ok: false, error: { code: 'UNKNOWN', message } });
const restored = (path: string) => ({ ok: true, data: { restoredPath: path } });
const files = useFileStore.getState;
const trashEmpty = vi.fn(), trashList = vi.fn(), trashRestore = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers();
  const mock = await seedFiles();
  Object.assign(mock.fs, { trashEmpty, trashList, trashRestore });
  useFileStore.setState({ trashItems: [c, d], trashSelectedPaths: new Set(paths), trashError: null, trashNotice: null,
    trashLoading: false, deletionReport: null });
});
afterEach(() => { vi.resetAllMocks(); vi.clearAllTimers(); vi.useRealTimers(); });

describe('01 · renderer uses verified drive results', () => {
  it('retains failed entries and selection and keeps the drive reason visible', async () => {
    trashEmpty.mockResolvedValue({ ...error('D: 拒绝访问'), snapshot: snapshot(d) });
    expect((await files().emptyTrash()).ok).toBe(false);
    expect(files().trashItems).toEqual([d]);
    expect(files().trashSelectedPaths).toEqual(new Set([d.itemPath]));
    expect(files().trashNotice).toContain('D: 拒绝访问');
    expect(files().trashError).toBeNull();
    expect(files().toasts).toMatchObject([{ kind: 'error' }]);
    expect(trashList).not.toHaveBeenCalled();
  });

  it('preserves both drives on total failure and allows a fresh clear', async () => {
    trashEmpty.mockResolvedValueOnce({ ...error('C: 占用；D: 权限不足'), snapshot: snapshot(c, d) })
      .mockResolvedValueOnce({ ok: true, snapshot: snapshot() });
    expect((await files().emptyTrash()).ok).toBe(false);
    expect(files().trashItems).toEqual([c, d]);
    expect(files().toasts[0]).toMatchObject({ kind: 'error', message: expect.stringContaining('C: 占用；D: 权限不足') });
    expect((await files().emptyTrash()).ok).toBe(true);
    expect(files().trashItems).toEqual([]);
    expect(files().trashNotice).toBeNull();
    expect(files().trashSelectedPaths.size).toBe(0);
  });

  it('waits for the verification read and prevents concurrent refresh, clear and restore', async () => {
    const pending = deferred<ReturnType<typeof list>>();
    trashEmpty.mockResolvedValue({ ok: true });
    trashList.mockReturnValue(pending.promise);
    const clearing = files().emptyTrash();
    await files().loadTrash();
    expect((await files().emptyTrash()).ok).toBe(false);
    expect((await files().restoreTrashItems(paths)).ok).toBe(false);
    expect(files().trashLoading).toBe(true);
    expect(files().trashItems).toEqual([c, d]);
    expect(files().toasts).toEqual([]);
    pending.resolve(list());
    expect(await clearing).toEqual({ ok: true });
    expect(trashRestore).not.toHaveBeenCalled();
    expect(trashEmpty).toHaveBeenCalledTimes(1);
    expect(trashList).toHaveBeenCalledTimes(1);
    expect(files().toasts).toMatchObject([{ kind: 'success', message: '回收站已清空' }]);
  });

  it('rejects a nominal success with leftover items', async () => {
    trashEmpty.mockResolvedValue({ ok: true });
    trashList.mockResolvedValue(list(c));
    expect((await files().emptyTrash()).ok).toBe(false);
    expect(files().trashItems).toEqual([c]);
    expect(files().toasts).toMatchObject([{ kind: 'error' }]);
  });

  it('preserves the last known entries when verification fails, then refreshes without repeating the clear', async () => {
    trashEmpty.mockRejectedValue(new Error('IPC 中断'));
    trashList.mockRejectedValueOnce(new Error('读取失败')).mockResolvedValueOnce(list(d));
    expect((await files().emptyTrash()).ok).toBe(false);
    expect(files().trashItems).toEqual([c, d]);
    expect(files().trashError).toContain('读取失败');
    expect(files().trashLoading).toBe(false);
    await files().loadTrash();
    expect(files().trashItems).toEqual([d]);
    expect(files().trashNotice).toBeNull();
    expect(trashEmpty).toHaveBeenCalledTimes(1);
  });
});

describe('02 · per-item outcomes and retry', () => {
  it('shows the verified path even for a single restore', async () => {
    const actual = 'C:\\目录\\资料 (2).txt';
    trashRestore.mockResolvedValue(restored(actual));
    trashList.mockResolvedValue(list(d));
    expect(await files().restoreTrashItems([c.itemPath])).toEqual({ ok: true });
    expect(files().deletionReport?.items).toMatchObject([{ path: c.itemPath, status: 'success', restoredPath: actual }]);
    expect(files().trashItems).toEqual([d]);
  });

  it.each(['已取消恢复', '访问被拒绝', '原路径已被占用', '原目录不存在'])(
    'keeps a failed item for retry, preserves its successful sibling and replaces only the retried row (%s)', async reason => {
      trashRestore.mockResolvedValueOnce(error(reason)).mockResolvedValueOnce(restored(d.originalPath!))
        .mockResolvedValueOnce(restored(c.originalPath!));
      trashList.mockResolvedValueOnce(list(c)).mockResolvedValueOnce(list());
      expect((await files().restoreTrashItems(paths)).ok).toBe(false);
      expect(files().trashItems).toEqual([c]);
      expect(files().deletionReport?.items).toMatchObject([
        { status: 'failed', originalPath: c.originalPath, reason }, { status: 'success', restoredPath: d.originalPath },
      ]);
      expect((await files().restoreTrashItems([c.itemPath])).ok).toBe(true);
      expect(files().deletionReport?.items).toMatchObject([
        { status: 'success', restoredPath: c.originalPath }, { status: 'success', restoredPath: d.originalPath },
      ]);
      expect(trashRestore.mock.calls).toEqual([[c.itemPath, c.originalPath], [d.itemPath, d.originalPath], [c.itemPath, c.originalPath]]);
      expect(files().trashItems).toEqual([]);
    });

  it('does not claim success for an item still listed in the bin after a nominal success', async () => {
    trashRestore.mockResolvedValue(restored(c.originalPath!));
    trashList.mockResolvedValue(list(c, d));
    expect((await files().restoreTrashItems([c.itemPath])).ok).toBe(false);
    expect(files().deletionReport?.items[0]).toMatchObject({ status: 'failed', reason: expect.stringContaining('仍在回收站') });
    expect(files().deletionReport?.items[0].restoredPath).toBeUndefined();
    expect(files().toasts[0].kind).toBe('error');
  });

  it('continues after a transport error and reads back the batch exactly once', async () => {
    trashRestore.mockRejectedValueOnce(new Error('IPC 中断')).mockResolvedValueOnce(restored(d.originalPath!));
    trashList.mockResolvedValue(list(c));
    expect((await files().restoreTrashItems([...paths, c.itemPath])).ok).toBe(false);
    expect(trashRestore).toHaveBeenCalledTimes(2);
    expect(trashList).toHaveBeenCalledTimes(1);
    expect(files().trashLoading).toBe(false);
    expect(files().deletionReport?.items.map(row => row.status)).toEqual(['failed', 'success']);
  });
});
