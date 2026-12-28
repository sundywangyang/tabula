import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TabulaAPI } from '@tabula/bridge';
import { getCachedPlatform } from '../../platform-cache';
import { TitleBar } from '../TitleBar';

vi.mock('../../platform-cache', () => ({ getCachedPlatform: vi.fn() }));

let host: HTMLDivElement;
let root: Root;
const toggle = vi.fn();
const settings = vi.fn();
const oldBridge = window.tabula;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  let maximized = false;
  window.tabula = {
    windows: {
      closeCurrent: vi.fn(),
      minimize: vi.fn(),
      maximize: vi.fn(async () => { maximized = !maximized; }),
      isMaximized: vi.fn(async () => maximized),
    },
  } as unknown as TabulaAPI;
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.tabula = oldBridge;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderBar(visible: boolean) {
  await act(async () => {
    root.render(<TitleBar sidebarVisible={visible} onToggleSidebar={toggle} onSettingsOpen={settings} />);
  });
}
async function click(label: string) {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}

it.each(['windows', 'linux'] as const)('wires the three %s controls and updates the zoom action', async platform => {
  vi.mocked(getCachedPlatform).mockReturnValue(platform);
  await renderBar(true);
  expect([...host.querySelectorAll('.win-ctrl-btn')].map(el => el.getAttribute('aria-label')))
    .toEqual(['关闭', '最小化', '最大化']);
  await click('最大化');
  await click('还原');
  await click('最小化');
  await click('关闭');
  expect(window.tabula.windows.maximize).toHaveBeenCalledTimes(2);
  expect(window.tabula.windows.minimize).toHaveBeenCalledOnce();
  expect(window.tabula.windows.closeCurrent).toHaveBeenCalledOnce();
});

it('leaves space for native macOS controls and keeps settings available without a sidebar', async () => {
  vi.mocked(getCachedPlatform).mockReturnValue('macos');
  await renderBar(true);
  expect(host.querySelector('.title-bar.is-mac')).toBeTruthy();
  expect(host.querySelector('.win-ctrl-btn')).toBeNull();
  expect(window.tabula.windows.isMaximized).not.toHaveBeenCalled();
  await click('隐藏侧边栏');
  await renderBar(false);
  await click('设置');
  await click('显示侧边栏');
  expect(toggle).toHaveBeenCalledTimes(2);
  expect(settings).toHaveBeenCalledOnce();
});
