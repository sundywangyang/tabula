import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { UpdateStatus } from '@tabula/bridge';
import { UpdateNotification, UpdateSettings } from '../UpdateNotification';

it('keeps update actions above settings and accessible across native dialog lifetimes', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const previous = window.tabula;
  const download = vi.fn();
  const status: UpdateStatus = {
    currentVersion: '0.1.1-preview.1', channel: 'preview', supported: true, devMode: false,
    state: 'available', available: { version: '0.1.2-preview.1' },
  };
  const style = document.createElement('style');
  style.textContent = ['../UpdateNotification.css', '../../settings/Settings.css', '../../settings/FolderDefault.css']
    .map(path => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n');
  const host = document.createElement('div');
  const dialog = document.createElement('dialog');
  const root = createRoot(host);
  document.head.append(style);
  document.body.append(host, dialog);
  window.tabula = { update: { getStatus: async () => status, onStatus: () => () => {}, download } } as unknown as typeof window.tabula;
  try {
    await act(async () => root.render(<>
      <UpdateNotification />
      <div className="settings-overlay" />
      <div className="folder-default-overlay" />
    </>));
    const layer = (selector: string) => Number(getComputedStyle(host.querySelector(selector)!).zIndex);
    expect(layer('.update-notif')).toBeGreaterThan(layer('.settings-overlay'));
    expect(layer('.update-notif')).toBeGreaterThan(layer('.folder-default-overlay'));

    await act(async () => { dialog.open = true; });
    expect(host.querySelector('.update-notif')).toBeNull();
    await act(() => dialog.querySelector<HTMLButtonElement>('.update-notif-primary')!.click());
    expect(download).toHaveBeenCalledOnce();
    await act(async () => { dialog.remove(); });
    expect(host.querySelector('.update-notif-primary')?.textContent).toBe('立即下载');
  } finally {
    await act(() => root.unmount());
    host.remove();
    dialog.remove();
    style.remove();
    window.tabula = previous;
  }
});

it('keeps settings usable after dismissal and announces a finished background download', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const subscribers = new Set<(value:UpdateStatus) => void>();
  const status: UpdateStatus = {
    currentVersion:'0.1.1-preview.0', channel:'preview', supported:true, devMode:false, state:'idle',
  };
  const send = (patch:Partial<UpdateStatus>) => {
    Object.assign(status, patch);
    subscribers.forEach(receive => receive({ ...status }));
  };
  const update = {
    getStatus: async () => ({ ...status }),
    onStatus: (fn:(value:UpdateStatus) => void) => { subscribers.add(fn); return () => subscribers.delete(fn); },
    check: vi.fn(), download:vi.fn(), install:vi.fn(),
    setAutomatic: vi.fn(async (automatic: boolean) => send({automatic})),
  };
  const previous = window.tabula;
  window.tabula = { update } as unknown as typeof window.tabula;
  const element = document.createElement('div');
  const root = createRoot(element);
  const click = (selector:string) => act(() => element.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    await act(async () => root.render(<><UpdateSettings /><UpdateNotification /></>));
    expect(element.textContent).toContain('预览版');
    await act(() => send({automatic:true}));
    await act(async () => element.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    expect(update.setAutomatic).toHaveBeenCalledWith(false);
    expect(element.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    expect(element.textContent).toContain('仅在你点击');
    await click('.settings-link-button');
    expect(update.check).toHaveBeenCalledOnce();
    await act(() => send({state:'error', error:'检查失败'}));
    expect(element.querySelector('[role="dialog"]')).toBeNull();
    await act(() => send({state:'available', available:{version:'0.1.1-preview.1'}}));
    await click('.update-notif-secondary');
    expect(element.querySelector('[role="dialog"]')).toBeNull();
    await click('.settings-link-button');
    expect(update.download).toHaveBeenCalledOnce();
    await act(() => send({state:'downloading', progress:30}));
    await click('.update-notif-secondary');
    await act(() => send({progress:60}));
    expect(element.textContent).toContain('60%');
    expect(element.querySelector('[role="dialog"]')).toBeNull();
    await act(() => send({state:'downloaded'}));
    expect(update.install).not.toHaveBeenCalled();
    await click('.update-notif-primary');
    expect(update.install).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount());
    window.tabula = previous;
  }
  expect(subscribers.size).toBe(0);
});
