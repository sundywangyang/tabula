import type { BrowserWindow } from 'electron';
import { IpcChannels } from '@tabula/bridge';

/**
 * Electron can signal ready-to-show while the themed document is still empty.
 * Also wait for React to mount this window's workspace, in either event order.
 */
export function showOnFirstFrame(win: BrowserWindow, onFirstShow?: () => void) {
  const ipc = win.webContents.ipc;
  let fallback: ReturnType<typeof setTimeout> | undefined;

  // Each source is subscribed once. Only start the missing-signal timeout
  // after one arrives, never while the document is still loading.
  function onReady() {
    if (fallback === undefined) fallback = setTimeout(show, 5000);
    else show();
  }

  function cleanup() {
    clearTimeout(fallback);
    win.removeListener('closed', cleanup);
    win.removeListener('ready-to-show', onReady);
    ipc.removeListener(IpcChannels.SPLASH_READY, onReady);
  }

  function show() {
    cleanup();
    if (win.isDestroyed()) return;
    win.show();
    onFirstShow?.();
  }

  win.once('closed', cleanup);
  win.once('ready-to-show', onReady);
  ipc.once(IpcChannels.SPLASH_READY, onReady);
}
