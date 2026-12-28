// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { scheduleSplash } from '../splash';

const mocks = vi.hoisted(() => ({ window: vi.fn(), send: vi.fn(), close: vi.fn(), destroy: vi.fn() }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: Object.assign(new EventEmitter(), { getAppPath: () => '.', getVersion: () => '1.0' }),
    nativeImage: { createFromPath: () => ({ toDataURL: () => '' }) },
    BrowserWindow: class extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), { send: mocks.send, executeJavaScript: async () => {} });
      visible = false;
      constructor() { super(); mocks.window(this); }
      setMenu() {}
      async loadURL() {}
      show() { this.visible = true; }
      isVisible() { return this.visible; }
      isDestroyed() { return false; }
      close = mocks.close;
      destroy = mocks.destroy;
    },
  };
});
vi.mock('../../providers/window/appearance', () => ({ getWindowAppearance: () => ({ theme: 'light' }) }));

beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it('never starts a second renderer when the main window is ready quickly', () => {
  const session = scheduleSplash();
  vi.advanceTimersByTime(500);
  session.finish();
  vi.advanceTimersByTime(5500);
  expect(mocks.window).not.toHaveBeenCalled();
});

it('shows the latest progress on a slow startup and closes only once', () => {
  const session = scheduleSplash();
  session.progress(35, 'discover');
  vi.advanceTimersByTime(950);
  const win = mocks.window.mock.calls[0][0] as EventEmitter & { webContents: EventEmitter };
  session.progress(60, 'prepare');
  win.emit('ready-to-show');
  win.webContents.emit('did-finish-load');
  expect(mocks.send).toHaveBeenCalledWith('splash:progress', { progress: 60, message: 'prepare' });
  session.finish();
  session.finish();
  vi.advanceTimersByTime(5000);
  expect(mocks.close).toHaveBeenCalledOnce();
});

it('destroys an undrawn splash if startup completes during loading', () => {
  const session = scheduleSplash();
  vi.advanceTimersByTime(950);
  session.finish();
  expect(mocks.destroy).toHaveBeenCalledOnce();
  expect(mocks.close).not.toHaveBeenCalled();
});

it('clears a slow splash even if the main window never signals readiness', () => {
  scheduleSplash();
  vi.advanceTimersByTime(5500);
  expect(mocks.destroy).toHaveBeenCalledOnce();
});
