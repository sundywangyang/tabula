import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../../stores/layout-store';
import { useFileStore } from '../../../stores/file-store';
import { FileList } from '../FileList';
import { PropertiesPanel } from '../PropertiesPanel';
import { buildMenuItems } from '../../../components/ContextMenu';
import { setCachedReadonly, getCachedReadonly } from '../../../components/readonly-cache';
import { parseArchive } from '../../preview/PreviewPanel';
import { encodeTar } from '@tabula/core';
import { gzipSync, strToU8, zipSync } from 'fflate';
import type { FsEntry, TabulaAPI, DirSizeProgress } from '@tabula/bridge';
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (options: { count: number; estimateSize: (index: number) => number }) => {
    let total = 0;
    const items = Array.from({ length: options.count }, (_, index) => {
      const size = options.estimateSize(index);
      const item = { index, key: index, start: total, size };
      total += size;
      return item;
    });
    return { getTotalSize: () => total, getVirtualItems: () => items, scrollToIndex() { }, measure() { } };
  },
}));
vi.mock('../../../perf/use-file-list-perf', () => ({ useFileListPerfReport() { } }));
const entry = (name: string, mode = 0o644): FsEntry => ({ name, path: 'C:/fixtures/' + name, mode, ext: '.txt', isDirectory: false, isFile: true, isSymlink: false, size: 5, mtime: 1, atime: 1, ctime: 1, birthtime: 1 });
let root: Root; let container: HTMLDivElement; let bridge: any;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', class { observe() { } unobserve() { } disconnect() { } });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  bridge = { config: { set: vi.fn(async () => { }) }, tags: { get: vi.fn(async () => ({ ok: true, data: [] })) }, fs: { stat: vi.fn(async (path: string) => ({ ok: true, data: entry(path.split('/').pop()!) })), setPermissions: vi.fn(async () => ({ ok: true })), onDirSizeProgress: vi.fn(() => () => { }), cancelDirSize: vi.fn(async () => ({ ok: true })) } };
  window.tabula = bridge as TabulaAPI;
  useLayoutStore.setState({ activePaneId: 'p' });
  useFileStore.setState({ panes: {}, sortBy: 'name', sortDir: 'asc', thumbnailSize: 64, toasts: [] });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe('roadmap interaction regressions', () => {
  it.each(['details', 'list'] as const)('%s renders 32px entries below 28px group headers', async viewMode => {
    const entries = [entry('a.txt'), entry('b.txt')];
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode, groupBy: 'type' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const header = container.querySelector<HTMLElement>('.file-list-group-header')!;
    const rows = [...container.querySelectorAll<HTMLElement>('[data-entry-path]')];
    expect(header.style.height).toBe('28px');
    expect(rows.map(row => [row.style.transform, row.style.height])).toEqual([
      ['translateY(28px)', '32px'], ['translateY(60px)', '32px'],
    ]);
    expect(container.querySelector<HTMLElement>('.file-list')!.style.getPropertyValue('--file-row-h')).toBe('32px');
  });

  it('reuses visible rows at the same scroll position when toggling details', async () => {
    const entries = Array.from({ length: 8000 }, (_, i) => entry(String(i).padStart(4, '0') + '.txt'));
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode: 'list', groupBy: 'none' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const body = container.querySelector<HTMLElement>('.list-view')!;
    body.scrollTop = 7976 * 32;
    await act(async () => body.dispatchEvent(new Event('scroll')));
    const row = body.querySelector('[data-entry-path="C:/fixtures/7999.txt"]');
    expect(row).toBeTruthy();
    expect(body.querySelectorAll('[data-entry-path]').length).toBeLessThan(50);
    expect(row?.querySelector('.col-size')).toBeNull();
    await act(async () => useFileStore.getState().setViewMode('p', 'details'));
    expect(container.querySelector('.details-view')).toBe(body);
    expect(body.scrollTop).toBe(7976 * 32);
    expect(body.querySelector('[data-entry-path="C:/fixtures/7999.txt"]')).toBe(row);
    expect(row?.querySelector('.col-size')).toBeTruthy();
  });

  it('commits every repeated key immediately but scrolls once to the final cursor', async () => {
    const entries = Array.from({ length: 120 }, (_, i) => entry(String(i).padStart(3, '0') + '.txt'));
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set([entries[0].path]), cursorPath: entries[0].path, lastClickedPath: entries[0].path, renameTarget: null, searchQuery: '', searchOpen: false, viewMode: 'details', groupBy: 'none' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const list = container.querySelector<HTMLElement>('.file-list')!;
    const body = container.querySelector<HTMLElement>('.details-view')!;
    // Let the initial restored-cursor positioning finish before measuring repeats.
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    const measure = vi.fn(() => 320);
    Object.defineProperty(body, 'clientHeight', { get: measure });
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', vi.fn((fn: FrameRequestCallback) => { frame = fn; return 1; }));
    const key = (key: string) => list.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, shiftKey: true }));
    await act(async () => {
      for (let i = 1; i <= 80; ++i) {
        key('ArrowDown');
        expect(useFileStore.getState().panes.p.cursorPath).toBe(entries[i].path);
      }
    });
    expect([...useFileStore.getState().panes.p.selectedPaths]).toEqual(entries.slice(0, 81).map(e => e.path));
    expect(measure).not.toHaveBeenCalled();
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    await act(async () => frame!(1));
    expect(measure).toHaveBeenCalledOnce();
    expect(body.scrollTop).toBe(81 * 32 - 320);
    await act(async () => body.dispatchEvent(new Event('scroll')));
    expect(body.querySelector<HTMLElement>('.cursor')?.dataset.entryPath).toBe(entries[80].path);
    await act(async () => { key('ArrowUp'); key('ArrowUp'); });
    expect(useFileStore.getState().panes.p.selectedPaths.size).toBe(79);
    expect(useFileStore.getState().panes.p.lastClickedPath).toBe(entries[0].path);
    await act(async () => frame!(2));
    expect(body.querySelector<HTMLElement>('.cursor')?.dataset.entryPath).toBe(entries[78].path);
  });

  it('keeps single moves on the next frame and bounds the delay of sustained bursts', async () => {
    const entries = Array.from({ length: 120 }, (_, i) => entry(String(i).padStart(3, '0') + '.txt'));
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode: 'details', groupBy: 'none' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const list = container.querySelector<HTMLElement>('.file-list')!;
    const body = container.querySelector<HTMLElement>('.details-view')!;
    Object.defineProperty(body, 'clientHeight', { value: 320 });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
    const step = async (count: number) => act(async () => {
      for (let i = 0; i < count; i++) list.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown', shiftKey: true }));
    });
    const draw = async (now: number) => act(async () => { frames.shift()!(now); });
    const cursor = () => body.querySelector<HTMLElement>('.cursor')?.dataset.entryPath;
    await step(1);
    await draw(100);
    expect(cursor()).toBe(entries[0].path);
    await step(1);
    await draw(116);
    expect(cursor()).toBe(entries[1].path);
    await step(40);
    await draw(132);
    expect(useFileStore.getState().panes.p.cursorPath).toBe(entries[41].path);
    expect(cursor()).toBe(entries[1].path);
    await step(20);
    await draw(148);
    expect(cursor()).toBe(entries[61].path);
    expect(body.scrollTop).toBe(62 * 32 - 320);
    expect(frames).toHaveLength(0);
  });

  it('cancels pending keyboard scrolls on a pointer selection or unmount', async () => {
    const entries = Array.from({ length: 60 }, (_, i) => entry(String(i).padStart(2, '0') + '.txt'));
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode: 'list', groupBy: 'none' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const list = container.querySelector<HTMLElement>('.file-list')!;
    const body = container.querySelector<HTMLElement>('.list-view')!;
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 42));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const end = () => list.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }));
    await act(async () => { end(); });
    expect(useFileStore.getState().panes.p.cursorPath).toBe(entries.at(-1)!.path);
    await act(async () => body.querySelector<HTMLElement>('[data-entry-path]')!.click());
    expect(cancelAnimationFrame).toHaveBeenCalledWith(42);
    expect(body.querySelector<HTMLElement>('.cursor')?.dataset.entryPath).toBe(entries[0].path);
    vi.mocked(cancelAnimationFrame).mockClear();
    await act(async () => { end(); });
    await act(async () => root.render(null));
    expect(cancelAnimationFrame).toHaveBeenCalledWith(42);
  });

  it('grid geometry follows thumbnail changes and keeps group headers compact', async () => {
    const entries = [entry('a.txt'), entry('b.txt')];
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode: 'grid', groupBy: 'type' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    expect(container.querySelector<HTMLElement>('.grid-row')!.style.height).toBe('112px');
    await act(async () => useFileStore.setState({ thumbnailSize: 128 }));
    expect(container.querySelector<HTMLElement>('.file-list-group-header')!.style.height).toBe('28px');
    expect(container.querySelector<HTMLElement>('.grid-row')!.style.height).toBe('176px');
    expect(container.querySelector<HTMLElement>('.grid-row')!.style.transform).toBe('translateY(28px)');
  });

  it.each([
    { viewMode: 'details' as const, height: 320, thumbnailSize: 64, nextIndex: 9 },
    { viewMode: 'list' as const, height: 320, thumbnailSize: 64, nextIndex: 9 },
    { viewMode: 'grid' as const, height: 528, thumbnailSize: 128, nextIndex: 6 },
  ])('$viewMode pages by the visible rows at the current thumbnail size', async ({ viewMode, height, thumbnailSize, nextIndex }) => {
    const entries = Array.from({ length: 30 }, (_, index) => entry(`${String(index).padStart(2, '0')}.txt`));
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode, groupBy: 'none' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const fileList = container.querySelector<HTMLElement>('.file-list')!;
    const body = container.querySelector<HTMLElement>('.file-list-body')!;
    Object.defineProperty(fileList, 'clientWidth', { value: 600 });
    Object.defineProperties(body, { clientHeight: { value: height }, clientWidth: { value: 600 } });
    await act(async () => { useFileStore.setState({ thumbnailSize }); useFileStore.getState().selectOne('p', entries[0].path); });
    await act(async () => fileList.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'PageDown' })));
    expect(useFileStore.getState().panes.p.cursorPath).toBe(entries[nextIndex].path);
    await act(async () => fileList.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'PageUp' })));
    expect(useFileStore.getState().panes.p.cursorPath).toBe(entries[0].path);
  });

  it.each(['list', 'grid'] as const)('%s keeps grouped order, range selection and live filtering', async viewMode => {
    const entries = [entry('a.txt'), { ...entry('b.js'), ext: '.js' }, entry('c.txt')];
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode, groupBy: 'type' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const rows = [...container.querySelectorAll<HTMLElement>('[data-entry-path]')];
    expect(rows.map(row => row.dataset.entryPath)).toEqual([entries[0].path, entries[2].path, entries[1].path]);
    await act(async () => rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => rows[1].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
    expect([...useFileStore.getState().panes.p.selectedPaths]).toEqual([entries[0].path, entries[2].path]);
    await act(async () => useFileStore.getState().setFileType('p', 'code'));
    expect([...container.querySelectorAll<HTMLElement>('[data-entry-path]')].map(row => row.dataset.entryPath)).toEqual([entries[1].path]);
  });

  it('rubber-band selects both files under a group header through actual component mouse events', async () => {
    const entries = [entry('a.txt'), entry('b.txt')];
    useFileStore.setState({ panes: { p: { entries, currentPath: 'C:/fixtures', breadcrumb: [], loading: false, error: null, selectedPaths: new Set(), cursorPath: null, lastClickedPath: null, renameTarget: null, searchQuery: '', searchOpen: false, viewMode: 'details', groupBy: 'type' } } });
    await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => { }} />));
    const body = container.querySelector('.file-list-body') as HTMLElement;
    body.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, bottom: 500, right: 600, width: 600, height: 500, toJSON() { } });
    await act(async () => body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 500, clientY: 100 })));
    await act(async () => window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 500, clientY: 36 })));
    expect([...useFileStore.getState().panes.p.selectedPaths]).toEqual(entries.map(e => e.path));
    await act(async () => useFileStore.getState().setSearchQuery('p', 'b.txt'));
    expect(container.querySelectorAll('[data-entry-path]')).toHaveLength(1);
  });
  it('mixed selection locks every file and caches newly read permissions', async () => {
    const a = entry('writable.txt'), b = entry('readonly.txt', 0o444); const modes = new Map([[a.path, a.mode], [b.path, b.mode]]);
    bridge.fs.stat.mockImplementation(async (path: string) => ({ ok: true, data: { ...a, path, mode: modes.get(path) } }));
    bridge.fs.setPermissions.mockImplementation(async (request: any) => { modes.set(request.path, request.readonly ? 0o444 : 0o644); return { ok: true }; });
    setCachedReadonly(a.path, a.mode);
    const items = buildMenuItems({ paneId: 'p', targetEntry: a, isEmptySpace: false, selectedPaths: new Set([a.path, b.path]), currentPath: 'C:/fixtures', clipboard: null, actions: useFileStore.getState() });
    await items.find(item => item.label === '锁定')!.action!();
    expect(bridge.fs.setPermissions.mock.calls.map(([request]: any) => request.readonly)).toEqual([true, true]);
    expect(getCachedReadonly(a.path)).toBe(0o444); expect(getCachedReadonly(b.path)).toBe(0o444);
  });
  it('properties traps focus, exposes permissions and receives progress delivered before the job response', async () => {
    let listener: (progress: DirSizeProgress) => void = () => { };
    const directory = { ...entry('folder'), isDirectory: true, isFile: false };
    bridge.fs.onDirSizeProgress.mockImplementation((fn: typeof listener) => { listener = fn; return () => { }; });
    bridge.fs.getDirSize = vi.fn(async () => { listener({ jobId: 'fast', path: directory.path, totalBytes: 0, processedEntries: 0, done: true, cancelled: false }); return { ok: true, data: { jobId: 'fast' } }; });
    await act(async () => root.render(<PropertiesPanel paneId="p" entry={directory} onClose={() => { }} />));
    const panel = container.querySelector('[role=dialog]')!; expect(panel.getAttribute('aria-modal')).toBe('true'); expect(panel.textContent).toContain('权限');
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' })));
    expect(panel.contains(document.activeElement)).toBe(true);
    const calculate = [...container.querySelectorAll('button')].find(button => button.textContent === '计算')!;
    await act(async () => calculate.click());
    expect(container.textContent).toContain('0 B'); expect(container.textContent).toContain('重新计算'); expect(container.textContent).not.toContain('计算中…');
    bridge.fs.showInFolder = vi.fn(async () => { });
    const reveal = [...container.querySelectorAll('button')].find(button => button.textContent === '在文件资源管理器中打开')!;
    await act(async () => reveal.click());
    expect(bridge.fs.showInFolder).toHaveBeenCalledWith(directory.path);
  });
  it('previews ZIP, TAR and TGZ entries and text correctly', async () => {
    const zip = zipSync({ 'hello.txt': strToU8('hello') });
    expect(await parseArchive(zip.buffer as ArrayBuffer, '.zip')).toEqual([expect.objectContaining({ name: 'hello.txt', size: 5, preview: 'hello' })]);
    const tar = encodeTar([{ name: '中文.txt', data: strToU8('内容'), directory: false }]);
    const compressed = gzipSync(tar);
    expect((await parseArchive(tar.buffer as ArrayBuffer, '.tar'))[0].preview).toBe('内容');
    expect((await parseArchive(compressed.buffer as ArrayBuffer, '.tgz'))[0].name).toBe('中文.txt');
  });
});
