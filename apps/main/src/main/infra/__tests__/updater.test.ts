// @vitest-environment node
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ mainLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const profiles: string[] = [];
async function setup(isPackaged = true, version = '1.0.0') {
  const profile = mkdtempSync(join(tmpdir(), 'tabula-update-test-'));
  profiles.push(profile);
  const client = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn(),
  });
  const load = vi.fn(() => ({ autoUpdater: client }));
  const app = Object.assign(new EventEmitter(), { getVersion: () => version, isPackaged, getPath: () => profile });
  const send = vi.fn();
  vi.doMock('electron', () => ({
    app,
    BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send } }] },
  }));
  vi.doMock('electron-updater', load);
  const api = await import('../updater');
  return { api, client, load, app, profile, send };
}

afterEach(() => {
  for (const path of profiles.splice(0)) rmSync(path, { recursive:true, force:true });
  vi.useRealTimers();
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
  expect(client).toMatchObject({requestHeaders:{'x-user-staging-id':''}});
  expect(client.autoInstallOnAppQuit).toBe(false);
  expect(api.getStatus()).toMatchObject({ state: 'available', available: { version: '2.0' } });
  expect(client.downloadUpdate).not.toHaveBeenCalled();
  expect((await api.downloadUpdate()).state).toBe('downloaded');
  expect(client.quitAndInstall).not.toHaveBeenCalled();
  api.installUpdate();
  expect(client.quitAndInstall).toHaveBeenCalledWith(true, true);
  expect(client).toMatchObject({ channel:'latest', allowPrerelease:false, allowDowngrade:false });
  api.installUpdate();
  expect(client.quitAndInstall).toHaveBeenCalledTimes(1);
});

it('checks preview releases after the first frame and periodically, stopping on quit', async () => {
  vi.useFakeTimers();
  const { api, client, load, app } = await setup(true, '0.1.1-preview.1');
  client.checkForUpdates.mockImplementation(() => client.emit('update-not-available'));
  api.scheduleUpdateChecks();
  await vi.advanceTimersByTimeAsync(4999);
  expect(load).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await vi.dynamicImportSettled();
  expect(client).toMatchObject({channel:'preview', allowPrerelease:true, allowDowngrade:false, disableWebInstaller:true});
  expect(api.getStatus()).toMatchObject({state:'not-available', channel:'preview'});
  await api.downloadUpdate();
  expect(client.downloadUpdate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6 * 3600_000);
  expect(client.checkForUpdates).toHaveBeenCalledTimes(2);
  app.emit('before-quit');
  await vi.advanceTimersByTimeAsync(6 * 3600_000);
  expect(client.checkForUpdates).toHaveBeenCalledTimes(2);
});

it('does not flash a network error while the first release on this channel is still building', async () => {
  const { api, client, send } = await setup(true, '0.1.2-preview.2');
  const pending = Object.assign(new Error('pending'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' });
  client.checkForUpdates.mockImplementationOnce(async () => {
    client.emit('error', pending);
    throw pending;
  }).mockImplementationOnce(() => client.emit('update-available', { version: '0.1.2-preview.3' }));
  expect(await api.checkForUpdates()).toMatchObject({ state: 'not-available', error: undefined });
  expect(send.mock.calls.map(([, data]) => data?.state).filter(Boolean)).toEqual(['checking', 'not-available']);
  expect(await api.checkForUpdates()).toMatchObject({ state: 'available', available: { version: '0.1.2-preview.3' } });
});

it('respects the installer opt-out and runtime changes while keeping manual checks available', async () => {
  vi.useFakeTimers();
  const {api, client, load, app, profile} = await setup();
  writeFileSync(join(profile, 'updates-disabled'), '');
  client.checkForUpdates.mockImplementation(() => client.emit('update-not-available'));
  api.scheduleUpdateChecks();
  await vi.advanceTimersByTimeAsync(6 * 3600_000);
  expect(api.getStatus().automatic).toBe(false);
  expect(load).not.toHaveBeenCalled();
  await api.checkForUpdates();
  expect(client.checkForUpdates).toHaveBeenCalledTimes(1);
  expect(api.setAutomaticUpdates(true).automatic).toBe(true);
  await vi.advanceTimersByTimeAsync(6 * 3600_000);
  expect(client.checkForUpdates).toHaveBeenCalledTimes(2);
  expect(api.setAutomaticUpdates(false).automatic).toBe(false);
  await vi.advanceTimersByTimeAsync(6 * 3600_000);
  expect(client.checkForUpdates).toHaveBeenCalledTimes(2);
  expect(() => api.setAutomaticUpdates('true' as unknown as boolean)).toThrow();
  app.emit('before-quit');
});

it('recovers from errors without disclosing the remote response or interrupting an active download', async () => {
  const { api, client, send } = await setup();
  client.checkForUpdates.mockImplementationOnce(async () => {
    const offline = new Error('raw feed');
    client.emit('error', offline);
    throw offline;
  })
    .mockImplementation(() => client.emit('update-available', { version:'1.1.0' }));
  expect((await api.checkForUpdates()).error).not.toContain('raw feed');
  expect(send.mock.calls.map(([, data]) => data?.state).filter(Boolean)).toEqual(['checking', 'error']);
  expect(await api.checkForUpdates()).toMatchObject({state:'available', error:undefined});
  client.downloadUpdate.mockImplementationOnce(() => client.emit('download-progress',
    {percent:45, bytesPerSecond:12, transferred:45, total:100}));
  expect(await api.downloadUpdate()).toMatchObject({state:'downloading', progress:45});
  await api.downloadUpdate();
  expect((await api.checkForUpdates()).state).toBe('downloading');
  expect(client.downloadUpdate).toHaveBeenCalledTimes(1);
  client.emit('error', new Error('checksum mismatch'));
  api.installUpdate();
  expect(client.quitAndInstall).not.toHaveBeenCalled();
  expect(api.getStatus()).toMatchObject({state:'error', available:{ version:'1.1.0' }});
  await api.checkForUpdates();
  client.downloadUpdate.mockImplementationOnce(() => client.emit('update-downloaded', {version:'1.1.0'}));
  await api.downloadUpdate();
  expect((await api.checkForUpdates()).state).toBe('downloaded');
  client.quitAndInstall.mockImplementationOnce(() => { throw new Error('install failed'); });
  api.installUpdate();
  expect(api.getStatus().state).toBe('error');
});
