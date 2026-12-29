import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig, TabulaAPI, WindowSessionSnapshot } from '@tabula/bridge';
import { useFileStore } from '../file-store';
import { makeFolderTab } from '../folder-tab';
import { useLayoutStore } from '../layout-store';
import { deferred, listing, seedFiles } from './file-fixtures';
import { ensureStartupDirectory } from '../startup-directory';
import { prepareWorkspace } from '../startup-workspace';
import { useThemeStore } from '../theme-store';
import { useFavoritesStore } from '../favorites-store';

let snapshot: WindowSessionSnapshot;
beforeEach(async () => {
  await seedFiles();
  const tab = makeFolderTab('C:\\restored');
  snapshot = { rootLayout: { type: 'pane', id: 'saved', tabs: [tab], activeTabId: tab.id }, activePaneId: 'saved',
    selections: { saved: { path: 'C:\\restored', paths: ['C:\\restored\\a.txt', 'C:\\restored\\removed.txt'], cursorPath: 'C:\\restored\\a.txt' } } };
  window.tabula.windows = { getSession: vi.fn(async () => ({ snapshot, allowLegacy: false })),
    saveSession: vi.fn(async () => {}), saveSessionSync: vi.fn(() => true) } as unknown as TabulaAPI['windows'];
  useLayoutStore.setState({ hydrated: false });
  useFileStore.getState().setSessionSelections({});
});

describe('window sessions', () => {
  it('reuses one read-only preferences snapshot while restoring the correct window session', async () => {
    const saved = { id: 'first', path: 'C:\\saved', label: '收藏', addedAt: 1 };
    const history = { path: 'C:\\visited', visitedAt: 1 };
    const preferences = {
      theme: 'dark', accentColor: '#22cc44', defaultView: 'grid', favorites: [saved], history: [history],
      showHidden: true, showDotFiles: false, sidebarWidth: 200, sortBy: 'size', pinyinJump: true,
    };
    const read = vi.mocked(window.tabula.config.all);
    read.mockClear().mockResolvedValue(preferences as unknown as AppConfig);
    vi.mocked(window.tabula.config.set).mockClear();
    const config = await useThemeStore.getState().hydrate();
    await prepareWorkspace(config);
    expect(useLayoutStore.getState().activePaneId).toBe('saved');
    expect(useFileStore.getState().panes.saved.viewMode).toBe('grid');
    expect(useFileStore.getState()).toMatchObject({ showHidden: true, showDotFiles: false, sortBy: 'size', pinyinJump: true });
    expect(useThemeStore.getState()).toMatchObject({ mode: 'dark', accentColor: '#22cc44' });
    expect(useFavoritesStore.getState()).toMatchObject({ history: [history], favorites: [saved] });
    expect(read).toHaveBeenCalledOnce();
    expect(window.tabula.windows.getSession).toHaveBeenCalledOnce();
    expect(window.tabula.config.set).not.toHaveBeenCalled();
  });

  it('starts the active directory before mount and reuses it during boot', async () => {
    const list = vi.mocked(window.tabula.fs.listDir);
    list.mockClear();
    await prepareWorkspace();
    expect(useFileStore.getState().panes.saved.currentPath).toBe('C:\\restored');
    expect(useFileStore.getState().panes.saved.loading).toBe(false);
    expect(list).toHaveBeenCalledOnce();
    await ensureStartupDirectory('saved', 'C:\\restored');
    expect(list).toHaveBeenCalledOnce();
  });

  it('does not block the window or duplicate a slow initial read', async () => {
    const pending = deferred<ReturnType<typeof listing>>();
    const list = vi.mocked(window.tabula.fs.listDir);
    list.mockClear().mockImplementationOnce(() => pending.promise);
    vi.useFakeTimers();
    try {
      const boot = prepareWorkspace();
      await vi.advanceTimersByTimeAsync(16);
      await boot;
      expect(useFileStore.getState().panes.saved.loading).toBe(true);
      await ensureStartupDirectory('saved', 'C:\\restored');
      expect(list).toHaveBeenCalledOnce();
      pending.resolve(listing('C:\\restored'));
      await vi.advanceTimersByTimeAsync(0);
      expect(useFileStore.getState().panes.saved.loading).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('builds only the final selection snapshot after a keyboard burst and flushes on close', async () => {
    await prepareWorkspace();
    const paths = new Set(['C:\\restored\\a.txt']);
    const iter = vi.spyOn(paths, Symbol.iterator);
    const layout = useLayoutStore.getState();
    const pane = useFileStore.getState().panes.saved;
    useFileStore.setState({ panes: { saved: { ...pane, selectedPaths: paths } } });
    vi.useFakeTimers();
    try {
      for (let i = 0; i < 80; i++) layout.queuePersist();
      expect(iter).not.toHaveBeenCalled();
      expect(window.tabula.windows.saveSession).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(400);
      expect(iter).toHaveBeenCalledOnce();
      expect(window.tabula.windows.saveSession).toHaveBeenCalledOnce();
      layout.queuePersist();
      layout.persistOnUnload();
      expect(window.tabula.windows.saveSessionSync).toHaveBeenCalledWith(expect.objectContaining({
        selections: expect.objectContaining({ saved: expect.objectContaining({ paths: ['C:\\restored\\a.txt'] }) }),
      }));
      await vi.advanceTimersByTimeAsync(400);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores the window layout and only selections still present on disk', async () => {
    await useLayoutStore.getState().hydrateFromConfig();
    expect(useLayoutStore.getState().activePaneId).toBe('saved');
    await useFileStore.getState().loadDir('saved', 'C:\\restored');
    const pane = useFileStore.getState().panes.saved;
    expect([...pane.selectedPaths]).toEqual(['C:\\restored\\a.txt']);
    expect(pane.cursorPath).toBe('C:\\restored\\a.txt');
    await ensureStartupDirectory('saved', 'C:\\restored');
    expect([...useFileStore.getState().panes.saved.selectedPaths]).toEqual(['C:\\restored\\a.txt']);
    useLayoutStore.getState().persistOnUnload();
    expect(window.tabula.windows.saveSessionSync).toHaveBeenCalledWith(expect.objectContaining({ activePaneId: 'saved', selections: { saved: { path: 'C:\\restored', paths: ['C:\\restored\\a.txt'], cursorPath: 'C:\\restored\\a.txt' } } }));
  });
  it('does not copy the legacy layout into a freshly created second window', async () => {
    vi.mocked(window.tabula.windows.getSession).mockResolvedValue({ snapshot: null, allowLegacy: false });
    vi.mocked(window.tabula.config.all).mockClear();
    const previous = useLayoutStore.getState().rootLayout;
    await useLayoutStore.getState().hydrateFromConfig();
    expect(useLayoutStore.getState().rootLayout).toEqual(previous);
    expect(window.tabula.config.all).not.toHaveBeenCalled();
  });
});
