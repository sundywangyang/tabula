import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../layout-store';
import { makeFolderTab, useFileStore } from '../file-store';
import { deferred, listing, seedFiles } from './file-fixtures';

let mock: Awaited<ReturnType<typeof seedFiles>>;
const store = () => useFileStore.getState();

beforeEach(async () => { vi.useFakeTimers(); mock = await seedFiles(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('directory request ownership', () => {
  it('routes a folder shortcut to its originating pane and stops multi-open at that folder', async () => {
    mock.fs.listDir.mockResolvedValueOnce(listing('C:\\initial', ['first.lnk', 'other.txt']));
    await store().loadDir('p', 'C:\\initial');
    store().selectOne('p', 'C:\\initial\\first.lnk');
    store().toggleSelect('p', 'C:\\initial\\other.txt');
    mock.fs.openPath.mockResolvedValueOnce({ ok: true, data: { kind: 'directory', path: 'D:\\target' } });
    await store().openSelected('p');
    expect(mock.fs.openPath).toHaveBeenCalledOnce();
    expect(store().panes.p.currentPath).toBe('D:\\target');
    const pane = useLayoutStore.getState().getActivePane();
    expect(pane).toMatchObject({ type: 'pane', tabs: [{ history: ['C:\\initial', 'D:\\target'] }] });
  });

  it('does not redirect a new active tab when shortcut resolution returns late', async () => {
    const pending = deferred<Awaited<ReturnType<typeof mock.fs.openPath>>>();
    mock.fs.openPath.mockReturnValueOnce(pending.promise);
    const request = store().openEntry('p', { path: 'C:\\folder.lnk' });
    const next = makeFolderTab('C:\\next');
    useLayoutStore.getState().pane.openTab('p', next);
    pending.resolve({ ok: true, data: { kind: 'directory', path: 'D:\\target' } });
    await request;
    expect(useLayoutStore.getState().getActivePane()).toMatchObject({ type: 'pane', activeTabId: next.id, tabs: [{}, { path: next.path }] });
    expect(mock.fs.listDir).not.toHaveBeenCalledWith('D:\\target');
  });

  it('preserves surviving selection and clears removed cursor on automatic refresh', async () => {
    mock.fs.listDir.mockResolvedValueOnce(listing('C:\\initial', ['a.txt', 'b.txt']));
    await store().loadDir('p', 'C:\\initial');
    store().selectOne('p', 'C:\\initial\\a.txt');
    store().toggleSelect('p', 'C:\\initial\\b.txt');
    mock.fs.listDir.mockResolvedValueOnce(listing('C:\\initial', ['a.txt', 'new.txt']));
    await store().refresh('p', true);
    expect([...store().panes.p.selectedPaths]).toEqual(['C:\\initial\\a.txt']);
    expect(store().panes.p.cursorPath).toBeNull();
  });
  it('shares in-flight manual requests but invalidates them on a filesystem event', async () => {
    await store().loadDir('p', 'C:\\initial');
    const first = deferred<ReturnType<typeof listing>>();
    const cancelList = vi.fn().mockResolvedValue(undefined);
    Object.assign(mock.fs, { cancelList });
    mock.fs.listDir.mockClear().mockImplementationOnce(() => first.promise);
    for (let i = 0; i < 5; i++) store().requestRefresh('p');
    expect(mock.fs.listDir).toHaveBeenCalledTimes(1);
    const [path, request] = mock.fs.listDir.mock.calls[0] as unknown as [string, number];
    expect(request).toBeTypeOf('number');
    mock.fs.listDir.mockResolvedValueOnce(listing(path, ['new.txt']));
    await store().refresh('p', true);
    expect(cancelList).toHaveBeenCalledWith(request);
    first.resolve(listing(path, ['old.txt']));
    await first.promise;
    expect(store().panes.p.entries[0].name).toBe('new.txt');
    store().requestRefresh('p');
    expect(mock.fs.listDir).toHaveBeenCalledTimes(3);
  });

  it('joins the tail of a rapid manual burst, then permits normal requests and immediate retries', async () => {
    const path = 'C:\\initial';
    await store().loadDir('p', path);
    const first = deferred<ReturnType<typeof listing>>();
    mock.fs.listDir.mockClear().mockImplementationOnce(() => first.promise);
    store().requestRefresh('p');
    vi.advanceTimersByTime(35);
    store().requestRefresh('p');
    first.resolve(listing(path, ['new.txt']));
    await vi.advanceTimersByTimeAsync(30);
    expect(store().panes.p.entries[0].name).toBe('new.txt');
    store().requestRefresh('p');
    expect(mock.fs.listDir).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(210);
    mock.fs.listDir.mockRejectedValueOnce(new Error('retry'));
    store().requestRefresh('p');
    await vi.advanceTimersByTimeAsync(1);
    expect(store().panes.p.error).toContain('retry');
    store().requestRefresh('p');
    expect(mock.fs.listDir).toHaveBeenCalledTimes(3);
  });

  it('uses the current sort, filter and visibility for selection without mutating the old list', async () => {
    mock.fs.listDir.mockResolvedValueOnce(listing('C:\\initial', ['b.txt', 'a.txt', '.dot']));
    await store().loadDir('p', 'C:\\initial');
    const view = () => store().getFilteredSortedEntries('p');
    const original = view();
    expect(original.map(e => e.name)).toEqual(['a.txt', 'b.txt']);
    store().selectOne('p', original[0].path);
    store().rangeSelect('p', original[1].path);
    expect(view()).toBe(original);
    store().cycleSort('name', 'p');
    expect(view()[0].name).toBe('b.txt');
    useFileStore.setState({ showDotFiles: true });
    expect(view()).toHaveLength(3);
    store().setSearchQuery('p', '.dot');
    expect(view().map(e => e.name)).toEqual(['.dot']);
    store().setSearchQuery('p', '');
    store().setGroupBy('p', 'type');
    expect(view()).not.toBe(original);
    expect(original.map(e => e.name)).toEqual(['a.txt', 'b.txt']);
    await store().refresh('p');
    expect(view().map(e => e.name)).toEqual(['a.txt']);
  });

  it('ignores an older directory response after a newer navigation finishes', async () => {
    const older = deferred<ReturnType<typeof listing>>();
    const newer = deferred<ReturnType<typeof listing>>();
    mock.fs.listDir.mockImplementation((path) => path === 'C:\\old' ? older.promise : newer.promise);
    const first = store().loadDir('p', 'C:\\old');
    const second = store().loadDir('p', 'C:\\new');
    newer.resolve(listing('C:\\new', ['new.txt'])); await second;
    older.resolve(listing('C:\\old', ['old.txt'])); await first;
    expect(store().panes.p.currentPath).toBe('C:\\new');
    expect(store().panes.p.entries.map((item) => item.name)).toEqual(['new.txt']);
  });

  it('does not allow an old refresh to overwrite a new directory', async () => {
    await store().loadDir('p', 'C:\\old');
    const oldRefresh = deferred<ReturnType<typeof listing>>();
    mock.fs.listDir.mockImplementation((path) => path === 'C:\\old' ? oldRefresh.promise : Promise.resolve(listing(path, ['new.txt'])));
    const refresh = store().refresh('p');
    await store().loadDir('p', 'C:\\new');
    oldRefresh.resolve(listing('C:\\old')); await refresh;
    expect(store().panes.p.entries[0].path).toBe('C:\\new\\new.txt');
  });

  it('rejects stale requests even after navigating A -> B -> A', async () => {
    const older = deferred<ReturnType<typeof listing>>();
    mock.fs.listDir.mockImplementationOnce(() => older.promise);
    const first = store().loadDir('p', 'C:\\A');
    await store().loadDir('p', 'C:\\B');
    mock.fs.listDir.mockResolvedValueOnce(listing('C:\\A', ['latest.txt']));
    await store().loadDir('p', 'C:\\A');
    older.resolve(listing('C:\\A', ['stale.txt'])); await first;
    expect(store().panes.p.entries[0].name).toBe('latest.txt');
  });

  it('clears old actionable entries while loading and ignores stale failures', async () => {
    await store().loadDir('p', 'C:\\initial');
    const older = deferred<ReturnType<typeof listing>>();
    mock.fs.listDir.mockImplementationOnce(() => older.promise);
    const first = store().loadDir('p', 'C:\\slow');
    expect(store().panes.p.entries).toEqual([]);
    await store().loadDir('p', 'C:\\new');
    older.reject(new Error('old failure')); await first;
    expect(store().panes.p.error).toBeNull();
    expect(store().panes.p.currentPath).toBe('C:\\new');
  });

  it('does not recreate a pane removed during a directory request', async () => {
    const pending = deferred<ReturnType<typeof listing>>();
    mock.fs.listDir.mockImplementationOnce(() => pending.promise);
    const request = store().loadDir('p', 'C:\\slow');
    store().removePaneData('p');
    pending.resolve(listing('C:\\slow')); await request;
    expect(store().panes.p).toBeUndefined();
  });

  it('late configuration preserves a loaded new pane and concurrent initialization is idempotent', async () => {
    store().removePaneData('p');
    const config = deferred<Record<string, unknown>>();
    mock.config.all.mockImplementation(() => config.promise);
    const first = store().ensurePane('p');
    const second = store().ensurePane('p');
    await store().loadDir('p', 'C:\\new');
    config.resolve({ defaultView: 'grid' }); await Promise.all([first, second]);
    expect(store().panes.p.currentPath).toBe('C:\\new');
    expect(store().panes.p.entries).toHaveLength(1);
    expect(store().panes.p.viewMode).toBe('grid');
    expect(mock.config.all).toHaveBeenCalledTimes(2); // the initial seed and one shared initialization
  });

  it('address-bar navigation updates the tab path and back history', async () => {
    mock.fs.listDir.mockClear();
    store().openPathBar('p', 'C:\\from-address-bar');
    await store().submitPathBar();
    expect(mock.fs.checkDirectory).toHaveBeenCalledWith('C:\\from-address-bar');
    expect(mock.fs.listDir).toHaveBeenCalledTimes(1);
    const pane = useLayoutStore.getState().getActivePane();
    expect(pane?.type).toBe('pane');
    if (pane?.type === 'pane') {
      const tab = pane.tabs.find((item) => item.id === pane.activeTabId)!;
      expect(tab.path).toBe('C:\\from-address-bar');
      expect(tab.history).toEqual(['C:\\initial', 'C:\\from-address-bar']);
    }
    useLayoutStore.getState().pane.goBack('p');
    await Promise.resolve();
    expect(store().panes.p.currentPath).toBe('C:\\initial');
  });
});

describe('conflict execution', () => {
  beforeEach(() => {
    // An existing file pair must be readable to offer version comparison.
    mock.fs.stat.mockResolvedValue({ ok: true, data: { isDirectory: false, size: 3, mtime: 42 } });
  });
  it('uses the entered keep-both name for an actual copy', async () => {
    mock.fs.exists.mockImplementation(async (path) => path === 'C:\\dest\\a.txt');
    mock.fs.stat.mockResolvedValue({ ok: true, data: { isDirectory: false } });
    await store().performBulk(['C:\\source\\a.txt'], 'C:\\dest', 'copy', 'p');
    await store().resolveConflict('rename', 'kept.txt');
    expect(mock.fs.copy).toHaveBeenCalledWith(expect.objectContaining({
      sources: ['C:\\source\\a.txt'], destinations: ['C:\\dest\\kept.txt'], overwrites: [false],
    }));
    expect(store().pendingConflicts).toBeNull();
  });

  it('keeps the dialog pending for invalid or already occupied names', async () => {
    mock.fs.exists.mockResolvedValue(true);
    await store().performBulk(['C:\\source\\a.txt'], 'C:\\dest', 'copy', 'p');
    await store().resolveConflict('rename', '../escape.txt');
    await store().resolveConflict('rename', 'occupied.txt');
    expect(store().pendingConflicts?.queue).toHaveLength(1);
    expect(mock.fs.copy).not.toHaveBeenCalled();
  });

  it('passes the overwrite decision to move and refreshes both panes without navigating either', async () => {
    await store().loadDir('p', 'C:\\source');
    await store().ensurePane('destination-pane');
    await store().loadDir('destination-pane', 'C:\\dest');
    mock.fs.exists.mockResolvedValue(true);
    await store().performBulk(['C:\\source\\a.txt'], 'C:\\dest', 'move', 'p');
    mock.fs.listDir.mockClear();
    await store().resolveConflict('overwrite');
    expect(mock.fs.move).toHaveBeenCalledWith(expect.objectContaining({ destinations: ['C:\\dest\\a.txt'], overwrites: [true] }));
    expect(mock.fs.listDir).toHaveBeenCalledWith('C:\\source');
    expect(mock.fs.listDir).toHaveBeenCalledWith('C:\\dest');
    expect(store().panes.p.currentPath).toBe('C:\\source');
    expect(store().panes['destination-pane'].currentPath).toBe('C:\\dest');
  });
});
