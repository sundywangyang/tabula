import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileStore } from '../file-store';
import { deferred, entry, seedFiles } from './file-fixtures';

const files = useFileStore.getState;
let mock: Awaited<ReturnType<typeof seedFiles>>;
beforeEach(async () => {
  mock = await seedFiles();
  useFileStore.setState({ showHidden: false, showSystem: false, showDotFiles: false, deletionReport: null });
});
afterEach(() => { vi.restoreAllMocks(); });
const src = 'C:\\from\\Project';
const dst = 'C:\\to\\Project';
const dir = 'C:\\to';
const collision = (name: string, time = 2) => ({
  sourceName: name, destName: name, sourcePath: src + '\\' + name, destPath: dst + '\\' + name, destDir: dst,
  isDirectory: false, sourceIsDirectory: false, sourceSize: 10, destSize: 2, sourceMtime: time, destMtime: 1,
});
async function folder() {
  mock.fs.stat.mockImplementation(async path => ({ ok: true, data: { ...entry(path), isDirectory: true } }));
  mock.fs.exists.mockImplementation(async path => path === dst || path.endsWith('a (2).txt'));
  const previewMerge = vi.fn(async () => ({ ok: true, data: {
    version: 'snapshot', directories: [src], added: 1, replaced: 3, removed: 1, mergeRemoved: 0,
    additions: [{ source: src + '\\new', dest: dst + '\\new', overwrite: false }],
    conflicts: [collision('a.txt'), collision('b.txt', 1), { ...collision('mixed'), isDirectory: true }],
  } }));
  Object.assign(mock.fs, { previewMerge });
  await files().performBulk([src], dir, 'copy', 'p');
}
describe('01 · decisions before commit', () => {
  it('does not write on cancel, even after a file decision', async () => {
    await folder();
    await files().resolveConflict('merge');
    await files().resolveConflict('overwrite');
    await files().resolveConflict('cancelAll');
    expect(mock.fs.copy).not.toHaveBeenCalled();
    expect(files().pendingConflicts).toBeNull();
  });
  it('applies newer only to files, skips equal times and asks for mismatched types', async () => {
    await folder();
    await files().resolveConflict('merge');
    await files().resolveConflict('newer', undefined, true);
    expect(files().pendingConflicts?.queue[0].sourceName).toBe('mixed');
    expect(mock.fs.copy).not.toHaveBeenCalled();
    await files().resolveConflict('skip');
    expect(mock.fs.copy).toHaveBeenCalledWith(expect.objectContaining({
      destinations: [dst + '\\new', dst + '\\a.txt'], overwrites: [false, true],
    }));
  });
  it('keeps both by choosing an unoccupied name; explicit replacement uses the entire root', async () => {
    await folder();
    await files().resolveConflict('merge');
    await files().resolveConflict('keepBoth', undefined, true);
    await files().resolveConflict('skip');
    expect(mock.fs.copy).toHaveBeenCalledWith(expect.objectContaining({
      destinations: [dst + '\\new', dst + '\\a (3).txt', dst + '\\b (2).txt'], overwrites: [false, false, false],
    }));
    await folder();
    await files().resolveConflict('overwrite');
    expect(mock.fs.copy).toHaveBeenLastCalledWith(expect.objectContaining({ sources: [src], destinations: [dst], overwrites: [true] }));
  });
});
it('02 · interrupts a search and discards a late result after a new request', async () => {
  const old = deferred<any>();
  const cancelSearch = vi.fn(async () => {});
  const search = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce({ ok: true, data: {
    entries: [entry('C:\\fresh')], total: 1, elapsedMs: 5, truncated: false,
  } });
  Object.assign(mock.fs, { search, cancelSearch });
  await files().openGlobalSearch();
  const pending = files().runGlobalSearch('old', dir, 'all');
  files().cancelGlobalSearch();
  expect(files().globalSearch.cancelled).toBe(true);
  expect(cancelSearch).toHaveBeenCalledOnce();
  await files().runGlobalSearch('fresh', dir, 'all', { minSize: 1 }, true, 10000);
  old.resolve({ ok: true, data: { entries: [entry('C:\\old')] } });
  await pending;
  expect(files().globalSearch.results.map(e => e.name)).toEqual(['fresh']);
  expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ minSize: 1, allDepths: true, maxResults: 10000 }));
});
it('03 · surfaces failed trash enumeration and recovers with retry', async () => {
  const trashList = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ ok: true, data: { entries: [] } });
  Object.assign(mock.fs, { trashList });
  await files().loadTrash();
  expect(files().trashError).toContain('无法读取回收站');
  await files().loadTrash();
  expect(files().trashError).toBeNull();
  expect(files().trashLoading).toBe(false);
});
it('04 · revealing a dot name does not expose Hidden or System items', async () => {
  const path = 'C:\\initial\\.dot';
  mock.fs.listDir.mockResolvedValueOnce({ ok: true, data: { entries: [entry(path)], path: 'C:\\initial', total: 1 } });
  await files().revealInPane('p', path);
  expect(files().showHidden).toBe(false);
  expect(files().showDotFiles).toBe(true);
  expect(files().showSystem).toBe(false);
  files().setVisibility('showDotFiles', false);
  expect(files().panes.p.selectedPaths.size).toBe(0);
  expect(mock.config.set).toHaveBeenCalledWith('showDotFiles', false);
});

it('keeps the rendered trash snapshot only after a complete matching refresh', async () => {
  const item = { itemPath: 'bin', originalPath: 'C:\\one', name: 'one', deletedTime: 4, size: 42, isDirectory: false };
  const next = deferred<any>();
  const trashList = vi.fn().mockResolvedValueOnce({ ok: true, data: { entries: [item] } })
    .mockReturnValueOnce(next.promise)
    .mockResolvedValueOnce({ ok: true, data: { entries: [{ ...item, size: 89 }] } })
    .mockResolvedValueOnce({ ok: true, data: { entries: [] } });
  Object.assign(mock.fs, { trashList });
  await files().loadTrash();
  files().trashSelectOne('bin');
  const initial = files().trashItems;
  const pending = files().loadTrash();
  expect(files().trashLoading).toBe(true);
  expect(files().trashItems).toBe(initial);
  next.resolve({ ok: true, data: { entries: [{ ...item }] } });
  await pending;
  expect(files().trashItems).toBe(initial);
  expect(files().trashLoading).toBe(false);
  await files().loadTrash();
  expect(files().trashItems[0].size).toBe(89);
  expect(files().trashSelectedPaths.has('bin')).toBe(true);
  await files().loadTrash();
  expect(files().trashItems).toEqual([]);
  expect(files().trashSelectedPaths.size).toBe(0);
  expect(trashList).toHaveBeenCalledTimes(4);
});
