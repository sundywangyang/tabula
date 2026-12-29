import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { UpdateStatus } from '@tabula/bridge';
import { UpdateNotification, UpdateSettings } from '../UpdateNotification';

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
  };
  const previous = window.tabula;
  window.tabula = { update } as unknown as typeof window.tabula;
  const element = document.createElement('div');
  const root = createRoot(element);
  const click = (selector:string) => act(() => element.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    await act(async () => root.render(<><UpdateSettings /><UpdateNotification /></>));
    expect(element.textContent).toContain('预览版');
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
