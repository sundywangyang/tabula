import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SidebarPreferences, TabulaAPI } from '@tabula/bridge';
import { useFavoritesStore } from '../../stores/favorites-store';
import { Sidebar } from '../Sidebar';

let container: HTMLDivElement;
let root: Root;
let prefs: SidebarPreferences | undefined;
const open = vi.fn();
const settings = vi.fn();
const favorite = { id: 'f', path: 'C:/Desktop', label: '收藏的桌面', addedAt: 1 };
const buttons = (selector: string) => [...document.querySelectorAll<HTMLButtonElement>(selector)];
const section = (name: string) => '.sidebar-section[aria-label="' + name + '"]';
const toggle = (name: string) => section(name) + ' .sidebar-collapse-btn';
const click = (selector: string) => act(async () => buttons(selector)[0].click());
const press = (el: HTMLElement, key: string) => act(async () => {
  el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
});
const render = (currentPath = 'C:/files') => act(async () => {
  root.render(<Sidebar currentPath={currentPath} onOpenPath={open} onSettingsOpen={settings} />);
});

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  prefs = undefined;
  open.mockClear();
  settings.mockClear();
  useFavoritesStore.setState({ favorites: [favorite], history: [] });
  window.tabula = {
    config: {
      all: vi.fn(async () => ({})),
      get: vi.fn(async () => prefs),
      set: vi.fn(async (key, value) => { if (key === 'sidebarPreferences') prefs = value; }),
    },
    fs: {
      listDrives: vi.fn(async () => [
        { mount: 'C:/', label: 'C:', totalBytes: 1024 ** 3, freeBytes: 0, type: 'fixed' },
        { mount: 'D:/', label: 'USB', totalBytes: 0, freeBytes: 0, type: 'removable' },
      ]),
      listDir: vi.fn(async () => ({ ok: true, data: { entries: [
        { path: 'C:/Desktop/子目录', name: '子目录', isDirectory: true },
      ] } })),
    },
    platform: { specialPaths: vi.fn(async () => ({
      home: 'C:/user', desktop: 'C:/Desktop', documents: 'C:/docs', downloads: 'C:/dl',
      pictures: 'C:/pictures', music: 'C:/music', videos: 'C:/videos',
    })) },
    extensions: { getPanels: vi.fn(async () => []) },
  } as unknown as TabulaAPI;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

it('starts compact and restores folder choices and group visibility after remount', async () => {
  await render();
  expect(buttons('.sidebar-header').map(el => el.textContent)).toEqual(['常用位置', '快速访问', '此电脑', '整理工具', '最近访问']);
  expect(buttons(section('常用位置') + ' .sidebar-item').map(el => el.textContent)).toEqual(['首页', '个人目录', '桌面', '下载', '文档', '图片']);
  expect(buttons('.organizer .sidebar-item')).toHaveLength(0);
  await click('.sidebar-edit');
  const music = buttons('.sidebar-popup [role="checkbox"]').find(el => el.textContent === '音乐')!;
  expect(music.getAttribute('aria-checked')).toBe('false');
  await act(async () => music.click());
  expect(music.getAttribute('aria-checked')).toBe('true');
  await press(music, 'Escape');
  expect(document.querySelector('.sidebar-popup')).toBeNull();
  await click(toggle('整理工具'));
  await click(toggle('此电脑'));
  await act(async () => root.render(null));
  await render();
  expect(container.textContent).toContain('音乐');
  expect(buttons('.organizer .sidebar-item')).toHaveLength(4);
  expect(buttons('.sidebar-drive')).toHaveLength(0);
  await click('.sidebar-edit');
  await click('.sidebar-popup button:last-child');
  expect(container.textContent).not.toContain('音乐');
  expect(prefs?.expanded).toEqual({ organizer: true, drives: false });
});

it('keeps one active row for a pinned known location and navigates its children independently', async () => {
  await render('c:\\desktop\\');
  expect(buttons('.sidebar-item.active').map(el => el.textContent)).toEqual(['收藏的桌面']);
  await click('.sidebar-tree-toggle');
  expect(open).not.toHaveBeenCalled();
  await click('.sidebar-tree-label');
  expect(open).toHaveBeenCalledExactlyOnceWith('C:/Desktop/子目录');
  await render('C:/Desktop/子目录');
  expect(buttons('.sidebar-item.active').map(el => el.textContent)).toEqual(['子目录']);
  expect(document.querySelector('.sidebar-tree-item')?.closest('.sidebar-item:not(.sidebar-tree-item)')).toBeNull();
});

it('commits or cancels a favorite rename without navigating to it', async () => {
  await render();
  await press(buttons('.sidebar-row-button')[0], 'F2');
  const input = () => container.querySelector<HTMLInputElement>('.sidebar-rename-input')!;
  // An unfocused Electron window does not dispatch blur in response to input.blur().
  vi.spyOn(input(), 'blur').mockImplementation(() => {});
  input().value = '设计稿';
  await press(input(), 'Enter');
  expect(useFavoritesStore.getState().favorites[0].label).toBe('设计稿');
  await press(buttons('.sidebar-row-button')[0], 'F2');
  input().value = '临时';
  await press(input(), 'Escape');
  expect(useFavoritesStore.getState().favorites[0].label).toBe('设计稿');
  expect(open).not.toHaveBeenCalled();
});

it('keeps virtual locations out of quick access and history, then offers recent folders on demand', async () => {
  const paths = ['tabula://home', 'trash:///', 'C:/files', ...Array.from({ length: 24 }, (_, i) => 'C:/project' + i)];
  useFavoritesStore.setState({ favorites: [], history: paths.map(path => ({ path, visitedAt: 1 })) });
  await render('tabula://home');
  expect(buttons('.sidebar-add')[0].disabled).toBe(true);
  expect(buttons('[aria-current]').map(el => el.textContent)).toEqual(['首页']);
  await render('trash:///');
  expect(buttons('.sidebar-add')[0].disabled).toBe(true);
  expect(buttons('[aria-current]').map(el => el.textContent)).toEqual(['回收站']);
  await click('.sidebar-settings');
  expect(settings).toHaveBeenCalledOnce();
  await render('C:/files');
  await click(toggle('最近访问'));
  const visible = () => buttons(section('最近访问') + ' .sidebar-item:not(.sidebar-more)').map(el => el.textContent);
  expect(visible()).toEqual(['project0', 'project1', 'project2', 'project3', 'project4']);
  await click('.sidebar-more');
  expect(visible()).toHaveLength(20);
  await click('.sidebar-add');
  expect(useFavoritesStore.getState().favorites.map(f => f.path)).toEqual(['C:/files']);
});

it('distinguishes a full disk from unknown capacity and refreshes without opening it', async () => {
  await render();
  const [disk, usb] = buttons('.sidebar-drive');
  expect(disk.title).toContain('0 B 可用，共 1 GB');
  expect(disk.querySelector<HTMLElement>('.drive-meter.low > span')?.style.width).toBe('100%');
  expect(usb.textContent).toContain('USB');
  expect(usb.querySelector('.drive-meter')).toBeNull();
  await click('[aria-label="刷新驱动器列表"]');
  expect(window.tabula.fs.listDrives).toHaveBeenCalledTimes(2);
  expect(open).not.toHaveBeenCalled();
});
