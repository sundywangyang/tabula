// @vitest-environment node
import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ mainLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

async function setup(isPackaged = true) {
  const client = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn(),
  });
  const load = vi.fn(() => ({ autoUpdater: client }));
  vi.doMock('electron', () => ({
    app: { getVersion: () => '1.0.0', isPackaged },
    BrowserWindow: { getAllWindows: () => [] },
  }));
  vi.doMock('electron-updater', load);
  const api = await import('../updater');
  return { api, client, load };
}

afterEach(() => {
  vi.doUnmock('electron');
  vi.doUnmock('electron-updater');
  vi.resetModules();
});

it('keeps the update library out of status queries and out-of-order requests', async () => {
  const { api, load } = await setup();
  expect(api.getStatus()).toMatchObject({ state: 'idle', supported: true });
  expect((await api.downloadUpdate()).state).toBe('idle');
  api.installUpdate();
  expect(load).not.toHaveBeenCalled();
});

it('does not load an update client in development', async () => {
  const { api, load } = await setup(false);
  expect((await api.checkForUpdates()).state).toBe('disabled');
  expect((await api.downloadUpdate()).state).toBe('disabled');
  expect(load).not.toHaveBeenCalled();
});

it('loads only on first check, installs hooks once and preserves explicit download and install', async () => {
  const { api, client, load } = await setup();
  client.checkForUpdates.mockImplementation(() => client.emit('update-available', { version: '2.0' }));
  client.downloadUpdate.mockImplementation(() => client.emit('update-downloaded', { version: '2.0' }));
  await Promise.all([api.checkForUpdates(), api.checkForUpdates(), api.initUpdater()]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(client.listenerCount('update-available')).toBe(1);
  expect(client.checkForUpdates).toHaveBeenCalledTimes(1);
  expect(client.autoDownload).toBe(false);
  expect(client.autoInstallOnAppQuit).toBe(false);
  expect(api.getStatus()).toMatchObject({ state: 'available', available: { version: '2.0' } });
  expect(client.downloadUpdate).not.toHaveBeenCalled();
  expect((await api.downloadUpdate()).state).toBe('downloaded');
  expect(client.quitAndInstall).not.toHaveBeenCalled();
  api.installUpdate();
  expect(client.quitAndInstall).toHaveBeenCalledWith(false, true);
});
