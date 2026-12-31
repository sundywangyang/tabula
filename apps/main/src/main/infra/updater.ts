import { uiText } from '@tabula/core/locale';
import { app, BrowserWindow } from 'electron';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProgressInfo, UpdateInfo as BuilderUpdateInfo } from 'electron-updater';
import { IpcChannels } from '@tabula/bridge';
import type { UpdateStatus, UpdateInfo } from '@tabula/bridge';
import { mainLogger as log } from './logger';

type Updater = typeof import('electron-updater')['autoUpdater'];
let client: Updater | undefined;
let status: UpdateStatus = {
  currentVersion: app.getVersion(),
  channel: /-preview\.\d+$/.test(app.getVersion()) ? 'preview' : 'latest',
  state: 'idle',
  devMode: !app.isPackaged,
  supported: app.isPackaged && process.platform === 'win32',
};

// The per-user NSIS page and Settings share this opt-out across application upgrades.
const optOutFile = () => join(app.getPath('userData'), 'updates-disabled');
function automaticChecks() {
  return status.automatic ??= status.supported && !existsSync(optOutFile());
}

export function setAutomaticUpdates(enabled: boolean): UpdateStatus {
  if (typeof enabled !== 'boolean' || !status.supported) throw new Error(uiText('无效的自动更新设置'));
  if (enabled) rmSync(optOutFile(), { force: true });
  else {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(optOutFile(), '', { flag: 'a' });
  }
  status.automatic = enabled;
  broadcast(IpcChannels.UPDATE_GET_STATUS, getStatus());
  return getStatus();
}

export function getStatus(): UpdateStatus {
  automaticChecks();
  return { ...status };
}

function broadcast(channel: string, payload?: unknown) {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    } catch {
      // A window may have been closed during a download.
    }
  }
}

function transition(state: UpdateStatus['state'], extra: Partial<UpdateStatus> = {}) {
  status = { ...status, state, error: undefined, progress: undefined, transfer: undefined,
    available: undefined, ...extra };
  broadcast(IpcChannels.UPDATE_GET_STATUS, getStatus());
}

function notAvailable() {
  transition('not-available');
  broadcast(IpcChannels.UPDATE_NOT_AVAILABLE);
}

function failed(error: unknown) {
  if (status.state === 'error') return; // electron-updater may emit and reject for one request.
  const message = error instanceof Error ? error.message : String(error);
  log.error('[updater] ' + message);
  // HTTP errors can contain an entire release feed. Keep them out of notifications.
  const detail = status.state === 'checking' ? uiText('无法检查更新，请检查网络后重试。')
    : status.state === 'installing' ? uiText('无法启动安装程序，请重新检查更新。')
    : uiText('下载或校验失败，请检查网络和磁盘空间后重试。');
  transition('error', { error: detail, available: status.available });
  broadcast(IpcChannels.UPDATE_ERROR, { message: detail });
}

function describeUpdate(info: BuilderUpdateInfo): UpdateInfo {
  return { version: info.version, releaseDate: info.releaseDate,
    releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined };
}

export async function initUpdater(): Promise<void> {
  if (client) return;
  if (!status.supported) {
    transition('disabled');
    return;
  }
  const { autoUpdater } = await import('electron-updater');
  if (client) return;
  autoUpdater.logger = {
    info: message => log.info('[updater] ' + message),
    warn: message => log.warn('[updater] ' + message),
    error: message => log.error('[updater] ' + message),
  };
  autoUpdater.channel = status.channel;
  // Setting the channel enables downgrades by default. Stay on newer builds only.
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = status.channel === 'preview';
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.disableWebInstaller = true;
  // electron-updater creates a local rollout UUID. Do not disclose it to the update provider.
  autoUpdater.requestHeaders = { ...autoUpdater.requestHeaders, 'x-user-staging-id': '' };

  autoUpdater.on('update-available', info => {
    const available = describeUpdate(info);
    transition('available', { available });
    broadcast(IpcChannels.UPDATE_AVAILABLE, available);
  });
  autoUpdater.on('update-not-available', notAvailable);
  autoUpdater.on('download-progress', (p: ProgressInfo) => {
    if (status.state !== 'downloading') return;
    const percent = Number.isFinite(p.percent) ? Math.max(0, Math.min(100, p.percent)) : 0;
    const transfer = { percent, transferred:p.transferred, total:p.total, bytesPerSecond:p.bytesPerSecond };
    transition('downloading', { available:status.available, progress:percent, transfer });
    broadcast(IpcChannels.UPDATE_DOWNLOAD_PROGRESS, transfer);
  });
  autoUpdater.on('update-downloaded', info => {
    const available = describeUpdate(info);
    transition('downloaded', { available });
    broadcast(IpcChannels.UPDATE_DOWNLOADED, available);
  });
  // Checks both emit and reject. Handle their result once, before notifying any windows.
  autoUpdater.on('error', error => {
    if (status.state !== 'checking') failed(error);
  });
  autoUpdater.on('update-cancelled', () => transition('idle'));
  client = autoUpdater;
  log.info('[updater] ' + status.currentVersion + ' (' + status.channel + ')');
}

export async function checkForUpdates(): Promise<UpdateStatus> {
  if (!status.supported) {
    transition('disabled');
    return getStatus();
  }
  if (['checking', 'downloading', 'downloaded', 'installing'].includes(status.state)) return getStatus();
  transition('checking');
  try {
    await initUpdater();
    await client!.checkForUpdates();
    if (status.state === 'checking') failed(new Error('Missing update result'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS') {
      notAvailable();
    } else {
      failed(error);
    }
  }
  return getStatus();
}

export async function downloadUpdate(): Promise<UpdateStatus> {
  if (!status.supported) transition('disabled');
  if (!client || status.state !== 'available') return getStatus();
  transition('downloading', { available:status.available, progress:0 });
  try {
    await client.downloadUpdate();
  } catch (error) { failed(error); }
  return getStatus();
}

export function installUpdate(): void {
  if (!client || status.state !== 'downloaded') return;
  transition('installing', { available:status.available });
  try {
    // An explicit click authorizes the NSIS upgrade and relaunch without another wizard.
    client.quitAndInstall(true, true);
  } catch (error) { failed(error); }
}

export function scheduleUpdateChecks() {
  if (!status.supported) return;
  const check = () => {
    if (automaticChecks() && ['idle', 'not-available', 'error'].includes(status.state)) void checkForUpdates();
  };
  const first = setTimeout(check, 5_000);
  const periodic = setInterval(check, 6 * 60 * 60 * 1000);
  first.unref();
  periodic.unref();
  app.once('before-quit', () => {
    clearTimeout(first);
    clearInterval(periodic);
  });
}
