/** This preload runs in the isolated splash window, never the workspace. */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { IpcChannels as Channels, SplashStatus } from '@tabula/bridge';

// Keep both sandboxed preloads self-contained. A runtime import shared with
// the main preload would emit a separate CommonJS chunk that neither can load.
const channels = {
  SPLASH_PROGRESS: 'splash:progress',
  SPLASH_MESSAGE: 'splash:message',
} satisfies Pick<typeof Channels, 'SPLASH_PROGRESS' | 'SPLASH_MESSAGE'>;

function subscribe<T>(channel: string, cb: (payload: T) => void) {
  const wrapped = (_event: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api = {
  onProgress: (cb: (status: SplashStatus) => void) => subscribe(channels.SPLASH_PROGRESS, cb),
  onMessage: (cb: (status: { message: string }) => void) => subscribe(channels.SPLASH_MESSAGE, cb),
};
contextBridge.exposeInMainWorld('tabulaSplash', api);

// Initial progress is part of the page. Only apply updates after the DOM exists.
window.addEventListener('DOMContentLoaded', () => {
  const track = document.getElementById('track');
  const fill = document.getElementById('fill');
  const message = document.getElementById('msg');
  const percent = document.getElementById('percent');
  if (!track || !fill || !message || !percent) return;

  api.onProgress(({ progress, message: text }) => {
    if (typeof progress === 'number' && Number.isFinite(progress)) {
      const value = Math.min(100, Math.max(0, progress));
      track.setAttribute('aria-valuenow', String(value));
      percent.textContent = fill.style.width = value + '%';
    } else {
      track.removeAttribute('aria-valuenow');
      percent.textContent = fill.style.width = '';
    }
    message.textContent = text;
  });
  api.onMessage(({ message: text }) => { message.textContent = text; });
}, { once: true });
