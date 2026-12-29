import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppConfig, LayoutNode, TabulaAPI } from '@tabula/bridge';
import { makeFolderTab, useFileStore } from '../../../stores/file-store';
import { useLayoutStore } from '../../../stores/layout-store';
import { PaneView } from '../../panes/PaneView';
import { HOME, useResultStats } from '../library';

const path = 'C:/work/计划.xlsx';
let config: Partial<AppConfig>;
let container: HTMLDivElement;
let root: Root;
const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const click = (el: HTMLElement) => act(async () => el.click());

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  config = { recentFiles: [path, 'C:/work/演示.mp4'], pinnedFiles: [] };
  window.tabula = {
    config: {
      all: async () => ({ ...config }),
      get: async (key: keyof AppConfig) => config[key],
      set: async (key: keyof AppConfig, value: unknown) => { config = { ...config, [key]: value }; },
    },
    fs: { pickDirectory: vi.fn(async () => null), openPath: vi.fn(async () => ({ ok: true, data: { kind: 'file' } })) },
  } as unknown as TabulaAPI;
  const tab = makeFolderTab(HOME, '首页');
  const pane: Extract<LayoutNode, { type: 'pane' }> = {
    type: 'pane', id: 'right', activeTabId: tab.id, tabs: [makeFolderTab('C:/work'), tab],
  };
  useLayoutStore.setState({ rootLayout: pane, activePaneId: 'right' });
  useFileStore.setState({ panes: {} });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<PaneView paneId="right" pane={pane} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('uses the pane toolbar and a non-navigable Home breadcrumb without exposing the virtual path', async () => {
  expect(container.querySelector('.toolbar .toolbar-location')?.textContent).toBe('首页');
  expect(container.querySelector('.tab-active .tab-icon')?.getAttribute('data-kind')).toBe('home');
  expect(container.querySelector('.pane-pathbar [aria-current="page"]')?.textContent).toBe('首页');
  expect(container.querySelector(`[title="${HOME}"]`)).toBeNull();
  expect(button('向上一级').disabled).toBe(true);
  expect(button('新建')).toBeNull();
  await click(button('打开文件夹'));
  expect(window.tabula.fs.pickDirectory).toHaveBeenCalledOnce();
  await click(button('更多操作'));
  expect(document.querySelector('[data-menu-id="split-vertical"]')).not.toBeNull();
  expect(document.querySelector('[data-menu-id="delete"]')).toBeNull();
  await click(document.querySelector<HTMLButtonElement>('[data-menu-id="search"]')!);
  expect(useFileStore.getState().globalSearch).toMatchObject({ open: true, rootPath: 'C:/work' });
});

it('opens the original file and keeps pinned rows when clearing recent records', async () => {
  const file = container.querySelector<HTMLButtonElement>('.home-file')!;
  expect(file.title).toBe(path);
  expect(file.querySelector('.file-icon-sheet')).not.toBeNull();
  expect(container.querySelector('.file-icon-video')).not.toBeNull();
  await click(file);
  expect(window.tabula.fs.openPath).toHaveBeenCalledWith(path);
  await click(button('固定到首页'));
  expect(config.pinnedFiles).toEqual([path]);
  expect(useResultStats.getState().right.count).toBe(3);
  await click(button('移除记录'));
  expect(config.recentFiles).toEqual(['C:/work/演示.mp4']);
  await click(container.querySelector<HTMLInputElement>('.home-options input')!);
  expect(config.recordRecent).toBe(false);
  await click(container.querySelector<HTMLButtonElement>('.home-options button')!);
  expect(config.recentFiles).toEqual([]);
  expect(container.querySelectorAll('.home-row')).toHaveLength(1);
  await click(button('取消固定'));
  expect(config.pinnedFiles).toEqual([]);
  expect(useResultStats.getState().right.count).toBe(0);
});
