import { uiText } from '@tabula/core/locale';
import { BrowserWindow, app, nativeImage } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IpcChannels, type SplashStatus } from '@tabula/bridge';
import { getWindowAppearance } from '../providers/window/appearance';
import { splashScreen, splashSize } from './splash-screen';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

/** Fast launches never create a second renderer or read the splash icon. */
export function scheduleSplash() {
  let latest: SplashStatus = { progress: 15, message: uiText('正在启动…') };
  let window: BrowserWindow | undefined;
  let loaded = false;
  let finished = false;

  const showTimer = setTimeout(() => {
    const initial = latest;
    const win = createSplash(initial);
    window = win;
    win.webContents.once('did-finish-load', () => {
      if (finished || win.isDestroyed()) return;
      loaded = true;
      if (initial !== latest) win.webContents.send(IpcChannels.SPLASH_PROGRESS, latest);
    });
    win.once('ready-to-show', () => {
      if (!finished && !win.isDestroyed()) win.showInactive();
    });
  }, 900);
  const timeout = setTimeout(finish, 5000);
  app.once('before-quit', finish);

  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(showTimer);
    clearTimeout(timeout);
    app.removeListener('before-quit', finish);
    // Do not leave a topmost, empty window over the first usable frame.
    if (window && !window.isDestroyed()) {
      if (window.isVisible()) window.close();
      else window.destroy();
    }
    window = undefined;
  }

  return {
    progress(progress: number | undefined, message: string) {
      if (finished) return;
      const value = progress !== undefined && Number.isFinite(progress)
        ? Math.max(0, Math.min(100, progress)) : undefined;
      latest = { progress: value, message };
      if (loaded && window && !window.isDestroyed()) window.webContents.send(IpcChannels.SPLASH_PROGRESS, latest);
    },
    finish,
  };
}

function createSplash(initial: SplashStatus) {
  const appearance = getWindowAppearance();
  const icon = nativeImage.createFromPath(app.isPackaged
    ? join(process.resourcesPath, 'resources', '256.png')
    : join(app.getAppPath(), 'build-assets', 'icon', 'png', '256.png')).toDataURL();
  const win = new BrowserWindow({
    ...splashSize,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/splash-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  win.setMenu(null);
  const html = splashScreen(appearance, icon, app.getVersion(), initial);
  void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch((error) => {
    if (!win.isDestroyed()) {
      console.error('[splash] load failed:', error);
      win.destroy();
    }
  });
  return win;
}
