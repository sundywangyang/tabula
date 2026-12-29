import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TabulaAPI } from '@tabula/bridge';
import { FolderDefault } from '../FolderDefault';

let root: Root;
let host: HTMLDivElement;
const folderDefault = vi.fn<TabulaAPI['windows']['folderDefault']>();
const control = () => host.querySelector('button')!;
const dialog = () => document.querySelector('[role="alertdialog"]');
const confirm = () => dialog()!.querySelector<HTMLButtonElement>('.primary')!;
async function mount(startup = false) {
  await act(async () => root.render(<StrictMode><FolderDefault startup={startup} /></StrictMode>));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  folderDefault.mockReset().mockImplementation(async action => ({
    ok: true, data: action === 'enable' ? 'enabled' : 'disabled',
  }));
  window.tabula = { windows: { folderDefault } } as unknown as TabulaAPI;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('starts with no consent, focuses the safe action and dismisses on Escape without writing', async () => {
  await mount(true);
  expect(dialog()?.textContent).toContain('Win+E');
  expect(document.activeElement?.textContent).toBe('保持现状');
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(dialog()).toBeNull();
  expect(folderDefault.mock.calls).toEqual([['offer']]);
});

it.each(['enabled', 'unavailable'] as const)('does not prompt at startup when %s', async data => {
  folderDefault.mockResolvedValue({ ok: true, data });
  await mount(true);
  expect(dialog()).toBeNull();
  expect(host.textContent).toBe('');
});

it('keeps keyboard focus on the chosen button while the workspace updates', async () => {
  await mount(true);
  confirm().focus();
  await act(async () => root.render(<StrictMode><FolderDefault startup /></StrictMode>));
  expect(document.activeElement).toBe(confirm());
  expect(folderDefault.mock.calls).toEqual([['offer']]);
});

it('asks again in settings, commits only on confirmation and offers restore', async () => {
  await mount();
  await act(async () => control().click());
  await act(async () => dialog()!.querySelector('button')!.click());
  expect(folderDefault.mock.calls).toEqual([['status']]);
  await act(async () => control().click());
  await act(async () => confirm().click());
  expect(dialog()).toBeNull();
  expect(control().textContent).toBe('恢复原设置');
  await act(async () => control().click());
  expect(control().textContent).toBe('设为默认…');
  expect(folderDefault.mock.calls).toEqual([['status'], ['enable'], ['restore']]);
});

it('reports failed changes without claiming success and retries with a read', async () => {
  await mount();
  await act(async () => control().click());
  folderDefault.mockResolvedValueOnce({ ok: false, error: { code: 'UNKNOWN', message: '拒绝访问' } });
  await act(async () => confirm().click());
  expect(host.textContent).toContain('拒绝访问');
  expect(control().textContent).toBe('重试');
  await act(async () => control().click());
  expect(folderDefault).toHaveBeenLastCalledWith('status');
  expect(control().textContent).toBe('设为默认…');
});
