// @vitest-environment node
import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showOnFirstFrame } from '../first-frame';

function setup() {
  const ipc = new EventEmitter();
  const onShow = vi.fn();
  const win = Object.assign(new EventEmitter(), {
    webContents: { ipc }, isDestroyed: () => false, show: vi.fn(),
  });
  showOnFirstFrame(win as unknown as BrowserWindow, onShow);
  return { win, ipc, onShow };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it.each(['native', 'workspace'])('shows once if %s signals first', (first) => {
  const { win, ipc, onShow } = setup();
  if (first === 'native') win.emit('ready-to-show');
  else ipc.emit('splash:ready');
  expect(win.show).not.toHaveBeenCalled();
  ipc.emit('splash:ready');
  win.emit('ready-to-show');
  expect(win.show).toHaveBeenCalledOnce();
  expect(onShow).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('does not let another window dismiss the splash and cleans up a closed window', () => {
  const first = setup(), second = setup();
  first.win.emit('ready-to-show');
  second.ipc.emit('splash:ready');
  expect(first.win.show).not.toHaveBeenCalled();
  first.win.emit('closed');
  expect(first.ipc.listenerCount('splash:ready')).toBe(0);
  second.win.emit('ready-to-show');
  vi.advanceTimersByTime(6000);
  expect(second.win.show).toHaveBeenCalledOnce();
  expect(first.win.show).not.toHaveBeenCalled();
  expect(first.onShow).not.toHaveBeenCalled();
});

it('does not strand a hidden window or show it twice if a signal is missing', () => {
  const { win, ipc, onShow } = setup();
  vi.advanceTimersByTime(6000);
  expect(win.show).not.toHaveBeenCalled();
  win.emit('ready-to-show');
  vi.advanceTimersByTime(4999);
  expect(win.show).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  ipc.emit('splash:ready');
  expect(win.show).toHaveBeenCalledOnce();
  expect(onShow).toHaveBeenCalledOnce();
  expect(ipc.listenerCount('splash:ready')).toBe(0);
});
