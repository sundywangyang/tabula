import { uiText } from '@tabula/core/locale';
import { makeFolderTab, useFileStore } from './stores/file-store';
import { parentPath } from './stores/file/paths';
import { useLayoutStore } from './stores/layout-store';

export async function openExternal(path: string) {
  const file = useFileStore.getState();
  const stat = await window.tabula.fs.stat(path);
  if (!stat.ok) { file.showToast(uiText('无法打开 ') + path + ' · ' + stat.error.message, 'error', 6000); return; }
  const layout = useLayoutStore.getState();
  const id = layout.activePaneId;
  const parent = stat.data.isDirectory ? path : parentPath(path);
  layout.pane.openTab(id, makeFolderTab(parent));
  if (stat.data.isDirectory) await file.loadDir(id, path);
  else await file.revealInPane(id, path);
}

// Listen first and then drain, so a launch racing window hydration cannot be lost.
export function listenExternal() {
  const api = window.tabula.windows;
  if (!api.onExternalReady) return;
  let serial = Promise.resolve();
  const drain = () => {
    serial = serial.then(async () => {
      // takeExternal consumes the entire batch. One rejected IPC call must
      // not discard the rest of it or change the order of the tabs.
      for (const path of await api.takeExternal()) {
        try { await openExternal(path); }
        catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          useFileStore.getState().showToast(uiText('无法打开 ') + path + ' · ' + reason, 'error', 6000);
        }
      }
    }).catch(err => { useFileStore.getState().showToast(String(err), 'error'); });
  };
  const off = api.onExternalReady(drain);
  drain();
  return off;
}
