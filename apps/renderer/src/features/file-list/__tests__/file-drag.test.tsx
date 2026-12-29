import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FsEntry, TabulaAPI } from '@tabula/bridge';
import { FileList } from '../FileList';
import { emptyPaneData } from '../../../stores/file/pane-data';
import { useFileStore } from '../../../stores/file-store';
import { useLayoutStore } from '../../../stores/layout-store';

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: (index: number) => number }) => {
    let total = 0;
    const items = Array.from({ length: count }, (_, index) => {
      const size = estimateSize(index);
      const item = { index, start: total, size };
      total += size;
      return item;
    });
    return { getTotalSize: () => total, getVirtualItems: () => items, measure: () => {} };
  },
}));
vi.mock('../../../perf/use-file-list-perf', () => ({ useFileListPerfReport: () => {} }));

const entry = (name: string, isDirectory = false): FsEntry => ({
  name, path: `C:/work/${name}`, isDirectory, isFile: !isDirectory, isSymlink: false,
  size: 0, mtime: 0, atime: 0, ctime: 0, birthtime: 0, ext: '', mode: 0,
});
const files = [entry('a'), entry('b'), entry('folder', true)];
let container: HTMLDivElement;
let root: Root;
let transfer: { types: string[]; files: File[]; effectAllowed: string; dropEffect: string; setData: ReturnType<typeof vi.fn> };
const bulk = vi.fn(async () => ({ ok: true, moved: 1 }));
const nativeDrag = vi.fn(() => new Promise<import('@tabula/bridge').Result<void>>(() => {}));
const prepareIcon = vi.fn();

function event(target: Element, type: string, options: MouseEventInit = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, ...options });
  Object.defineProperty(e, 'dataTransfer', { value: transfer });
  target.dispatchEvent(e);
  return e;
}
function row(name: string) {
  const el = [...container.querySelectorAll<HTMLElement>('[data-entry-path]')].find(x => x.dataset.entryPath === `C:/work/${name}`);
  if (!el) throw new Error(`Missing row ${name}`);
  return el;
}

beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  window.tabula = { fs: { startDrag: nativeDrag, prepareDragIcon: prepareIcon, getPathForFile: () => 'C:/external' }, tags: { get: vi.fn(async () => ({ ok: true, data: [] })) } } as unknown as TabulaAPI;
  transfer = { types: [], files: [], effectAllowed: '', dropEffect: '', setData: vi.fn() };
  bulk.mockClear(); nativeDrag.mockClear(); prepareIcon.mockClear();
  useFileStore.setState({ panes: { p: { ...emptyPaneData(), currentPath: 'C:/work', entries: files } }, dragState: null, performBulk: bulk });
  useLayoutStore.setState({ activePaneId: 'p' });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<FileList paneId="p" onOpenEntry={() => {}} />));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

describe('file drag', () => {
  it.each([
    ['details', 'click'],
    ['list', 'drag end'],
    ['grid', 'native drag'],
  ] as const)('%s keeps focus on the list until the %s ends', async (viewMode, gesture) => {
    await act(async () => useFileStore.setState(s => ({ panes: { p: { ...s.panes.p, viewMode } } })));
    const list = container.querySelector<HTMLElement>('.file-list')!;
    const input = container.querySelector<HTMLInputElement>('[data-typeahead]')!;
    const name = row('a').querySelector('.row-name, .grid-name')!;
    await act(async () => list.focus());
    expect(document.activeElement).toBe(input);
    // jsdom doesn't reliably propagate :active or focus to the row's ancestors.
    const matches = list.matches.bind(list);
    const pressed = vi.spyOn(list, 'matches').mockImplementation(selector => selector === ':active' || matches(selector));
    await act(async () => {
      event(name, 'mousedown', { buttons: 1 });
      list.focus();
    });
    pressed.mockRestore();
    expect(document.activeElement).toBe(list);
    // Neither drag path is guaranteed to deliver mouseup to the source.
    await act(async () => {
      if (gesture === 'click') event(name, 'mouseup');
      if (gesture === 'drag end') {
        event(name, 'dragstart');
        expect(document.activeElement).toBe(list);
        event(name, 'dragend');
      }
      if (gesture === 'native drag') {
        nativeDrag.mockResolvedValueOnce({ ok: true, data: undefined });
        event(name, 'dragstart');
        expect(document.activeElement).toBe(list);
      }
    });
    expect(useFileStore.getState().dragState).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it.each(['copyLink', 'copy', 'copyMove', 'all'])('copies a plain native %s drag into the hovered folder', async (allowed) => {
    await act(async () => event(row('a'), 'dragstart'));
    expect(nativeDrag).toHaveBeenCalledWith(['C:/work/a']);
    expect(useFileStore.getState().dragState?.effect).toBe('copy');
    transfer.types = ['Files'];
    transfer.effectAllowed = allowed;
    await act(async () => event(row('folder'), 'dragover'));
    expect(transfer.dropEffect).toBe('copy');
    expect(useFileStore.getState().dragState?.effect).toBe('copy');
    expect(row('folder').classList.contains('file-drop-target')).toBe(true);
    await act(async () => event(row('folder'), 'drop'));
    expect(bulk).toHaveBeenCalledOnce();
    expect(bulk).toHaveBeenCalledWith(['C:/work/a'], 'C:/work/folder', 'copy', 'p');
    expect(useFileStore.getState().dragState).toBeNull();
  });

  it.each(['ctrlKey', 'shiftKey'])('copies a multi-selection even with %s held', async (modifier) => {
    await act(async () => useFileStore.setState(s => ({ panes: { ...s.panes, p: { ...s.panes.p, selectedPaths: new Set(['C:/work/a', 'C:/work/b']) } } })));
    await act(async () => event(row('a'), 'dragstart'));
    expect(nativeDrag).toHaveBeenCalledWith(['C:/work/a', 'C:/work/b']);
    transfer.effectAllowed = 'copyLink';
    await act(async () => event(row('folder'), 'dragover', { [modifier]: true }));
    await act(async () => event(row('folder'), 'drop', { [modifier]: true }));
    expect(transfer.dropEffect).toBe('copy');
    expect(bulk).toHaveBeenCalledWith(['C:/work/a', 'C:/work/b'], 'C:/work/folder', 'copy', 'p');
  });

  it('does nothing when an internal drag is released in the same directory', async () => {
    await act(async () => useFileStore.setState(s => ({ panes: { ...s.panes, p: { ...s.panes.p, currentPath: 'c:\\WORK\\' } } })));
    await act(async () => event(row('a'), 'dragstart', { ctrlKey: true }));
    await act(async () => event(row('a'), 'dragover', { ctrlKey: true }));
    await act(async () => event(row('a'), 'drop', { ctrlKey: true }));
    expect(bulk).not.toHaveBeenCalled();
    expect(useFileStore.getState().dragState).toBeNull();
  });

  it('does not clear selection on grid item mousedown and drags only an unselected item', async () => {
    await act(async () => useFileStore.setState(s => ({ panes: { ...s.panes, p: { ...s.panes.p, viewMode: 'grid', selectedPaths: new Set(['C:/work/a']) } } })));
    await act(async () => event(row('b'), 'mousedown'));
    expect([...useFileStore.getState().panes.p.selectedPaths]).toEqual(['C:/work/a']);
    await act(async () => event(row('b'), 'dragstart'));
    expect(useFileStore.getState().dragState?.paths).toEqual(['C:/work/b']);
  });

  it('copies an external file to the folder under the pointer', async () => {
    transfer.types = ['Files']; transfer.files = [new File(['x'], 'external')];
    transfer.effectAllowed = 'copyLink';
    await act(async () => event(row('folder'), 'dragover'));
    expect(transfer.dropEffect).toBe('copy');
    await act(async () => event(row('folder'), 'drop'));
    expect(bulk).toHaveBeenCalledWith(['C:/external'], 'C:/work/folder', 'copy', 'p');
  });

  it('starts the native drag on dragstart and does not restart it on dragleave', async () => {
    let dragStart: MouseEvent;
    await act(async () => { dragStart = event(row('a'), 'dragstart'); });
    expect(dragStart!.defaultPrevented).toBe(true);
    expect(nativeDrag).toHaveBeenCalledTimes(1);
    await act(async () => event(row('a'), 'dragleave'));
    expect(nativeDrag).toHaveBeenCalledTimes(1);
    expect(useFileStore.getState().dragState?.paths).toEqual(['C:/work/a']);
  });

  it('passes every selected item to the native drag', async () => {
    await act(async () => useFileStore.setState(s => ({ panes: { ...s.panes, p: { ...s.panes.p, selectedPaths: new Set(['C:/work/a', 'C:/work/b']) } } })));
    await act(async () => event(row('b'), 'dragstart'));
    expect(nativeDrag).toHaveBeenCalledWith(['C:/work/b', 'C:/work/a']);
  });

  it('does not start a copy on cancellation or let a late reply cancel the next drag', async () => {
    let finish!: () => void;
    nativeDrag.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ ok: true, data: undefined });
    }));
    await act(async () => event(row('a'), 'dragstart'));
    await act(async () => event(row('folder'), 'dragover'));
    await act(async () => event(row('b'), 'dragstart'));
    await act(async () => finish());
    expect(useFileStore.getState().dragState?.paths).toEqual(['C:/work/b']);
    expect(bulk).not.toHaveBeenCalled();
  });

  it('ignores a plain drop onto the dragged directory itself', async () => {
    await act(async () => event(row('folder'), 'dragstart'));
    await act(async () => event(row('folder'), 'drop'));
    expect(bulk).not.toHaveBeenCalled();
    expect(useFileStore.getState().dragState).toBeNull();
  });

  it('prepares the hovered and pressed file icon before a drag', async () => {
    await act(async () => event(row('b'), 'mouseover'));
    await act(async () => event(row('b'), 'mousedown'));
    expect(prepareIcon).toHaveBeenCalledWith('C:/work/b');
    expect(nativeDrag).not.toHaveBeenCalled();
  });

  it('reports native drag failures and clears the drag state', async () => {
    nativeDrag.mockImplementationOnce(async () => ({ ok: false, error: { code: 'ENOENT', message: 'File not found' } }));
    await act(async () => event(row('a'), 'dragstart'));
    expect(useFileStore.getState().dragState).toBeNull();
    expect(useFileStore.getState().toasts.some(t => t.message.includes('File not found'))).toBe(true);
  });
});

it.each([
  ['windows',{altKey:true}],
  ['macos',{altKey:true,metaKey:true}],
] as const)('uses a native link for a modified drag on %s without copying or moving',async(platform,modifiers)=>{
  const cache=await import('../../../platform-cache');
  const platformMock=vi.spyOn(cache,'getCachedPlatform').mockReturnValue(platform);
  const createShortcut=vi.fn(async()=>({ok:true,data:'created'}));
  Object.assign(window.tabula.fs,{createShortcut});
  try {
    await act(async()=>event(row('a'),'dragstart'));
    await act(async()=>event(row('folder'),'dragover',modifiers));
    expect(transfer.dropEffect).toBe('link');
    expect(useFileStore.getState().dragState?.effect).toBe('link');
    await act(async()=>event(row('folder'),'drop',modifiers));
    expect(createShortcut).toHaveBeenCalledWith('C:/work/a','C:/work/folder');
    expect(bulk).not.toHaveBeenCalled();
    expect(useFileStore.getState().dragState).toBeNull();
  } finally {platformMock.mockRestore();}
});
