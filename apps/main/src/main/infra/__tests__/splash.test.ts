// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { scheduleSplash } from '../splash';

const mocks = vi.hoisted(() => ({
  window: vi.fn(), send: vi.fn(), close: vi.fn(), destroy: vi.fn(),
  show: vi.fn(), load: vi.fn(), icon: vi.fn(),
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: Object.assign(new EventEmitter(), { getAppPath: () => '.', getVersion: () => '1.0' }),
    nativeImage: { createFromPath: () => ({ toDataURL: () => { mocks.icon(); return 'data:image/png;base64,AA=='; } }) },
    BrowserWindow: class extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), { send: mocks.send });
      visible = false;
      constructor(options: unknown) { super(); mocks.window(this, options); }
      setMenu() {}
      async loadURL(url: string) { mocks.load(url); }
      showInactive() { this.visible = true; mocks.show(); }
      isVisible() { return this.visible; }
      isDestroyed() { return false; }
      close = mocks.close;
      destroy = mocks.destroy;
    },
  };
});
vi.mock('../../providers/window/appearance', () => ({ getWindowAppearance: () => ({
  theme: 'light', background: '#fff', foreground: '#111', secondary: '#666', separator: '#ccc', accent: '#007aff',
}) }));

beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

it('never starts a second renderer when the main window is ready quickly', () => {
  const session = scheduleSplash();
  vi.advanceTimersByTime(899);
  session.finish();
  vi.advanceTimersByTime(5500);
  expect(mocks.window).not.toHaveBeenCalled();
  expect(mocks.icon).not.toHaveBeenCalled();
});

it('ships a complete, script-free first frame with the real version and latest status', () => {
  const session = scheduleSplash();
  session.progress(80, '准备 <test> & 文件…');
  vi.advanceTimersByTime(900);
  const [win, options] = mocks.window.mock.calls[0];
  expect(options).toMatchObject({
    transparent: true, show: false, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
  });
  const html = decodeURIComponent(mocks.load.mock.calls[0][0]);
  expect(html).toContain('版本 1.0');
  expect(html).toContain('准备 &lt;test&gt; &amp; 文件…');
  expect(html).toContain('aria-valuenow="80"');
  expect(html).toContain('width:80%');
  expect(html).not.toContain('<script');
  expect(mocks.show).not.toHaveBeenCalled();
  win.webContents.emit('did-finish-load');
  expect(mocks.send).not.toHaveBeenCalled();
  win.emit('ready-to-show');
  expect(mocks.show).toHaveBeenCalledOnce();
  session.progress(150, 'done');
  expect(mocks.send).toHaveBeenCalledWith('splash:progress', { progress: 100, message: 'done' });
  session.finish();
  expect(mocks.close).toHaveBeenCalledOnce();
  session.progress(75, 'stale');
  expect(mocks.send).toHaveBeenCalledOnce();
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
  const [win] = mocks.window.mock.calls[0];
  session.finish();
  win.emit('ready-to-show');
  win.webContents.emit('did-finish-load');
  expect(mocks.show).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.destroy).toHaveBeenCalledOnce();
  expect(mocks.close).not.toHaveBeenCalled();
});

it('clears a slow splash even if the main window never signals readiness', () => {
  scheduleSplash();
  vi.advanceTimersByTime(5500);
  expect(mocks.destroy).toHaveBeenCalledOnce();
});
