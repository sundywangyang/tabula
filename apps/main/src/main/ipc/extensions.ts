import { uiText } from '@tabula/core/locale';
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { IpcChannels, type Result, type ExtensionManifest, type LayoutAccess } from '@tabula/bridge';
import { extensionHost as host } from '../ext-host/extension-host';
import { getAllCommands } from '../keymap/command-catalog';
import { initKeymap } from '../keymap/keymap-manager';
import { commandSpecs } from '../ext-host/contributions';
import { ExtensionCatalog } from '../ext-host/extension-catalog';
import { readExtensionZip } from '../ext-host/plugin-discovery';

async function manage<T>(task: () => Promise<T | null>): Promise<Result<T>> {
  try {
    const data = await host.manage(task);
    if (data === null) return { ok: false, error: { code: 'ABORT_ERR', message: uiText('已取消') } };
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: { code: 'UNKNOWN', message: error instanceof Error ? error.message : String(error) } };
  }
}

async function confirm(event: IpcMainInvokeEvent, ext: ExtensionManifest, action: string, detail: string) {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning', title: uiText('Tabula · 扩展'), cancelId: 0, defaultId: 0,
    buttons: [uiText('取消'), action], message: uiText`${action}「${uiText(ext.displayName)}」？`,
    detail: ext.id + '  v' + ext.version + '\n' + detail,
  });
  return response === 1;
}

function trust(ext: ExtensionManifest) {
  return uiText('扩展可以使用 Node.js 读写本机文件、访问网络和运行程序。请仅安装或启用可信来源的扩展。') +
    (ext.permissions?.includes('layout') ? uiText('\n此扩展还申请访问标签和窗格，使用前需另行授权。') : '');
}

export function registerExtensions() {
  const syncCommands = () => initKeymap([...getAllCommands(), ...commandSpecs(host.list())]);
  syncCommands();
  host.onContributionsChanged = () => {
    syncCommands();
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send(IpcChannels.SHORTCUTS_CHANGED);
  };
  const catalog = new ExtensionCatalog(join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'extension-store'));
  ipcMain.handle(IpcChannels.EXT_LIST, () => host.list());
  ipcMain.handle(IpcChannels.EXT_DIRECTORY, () => host.directory());
  ipcMain.handle(IpcChannels.EXT_CATALOG, async (_event, refresh) => {
    const items = await catalog.list(host.list(), refresh === true);
    if (refresh) for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IpcChannels.EXT_CHANGED);
    }
    return items;
  });
  ipcMain.handle(IpcChannels.EXT_ENABLE, (event, id: string) => manage(async () => {
    const ext = host.get(id);
    if (!ext.builtin && !await confirm(event, ext, uiText('启用'), trust(ext))) return null;
    await host.enable(id);
  }));
  ipcMain.handle(IpcChannels.EXT_DISABLE, (_e, id: string) => manage(() => host.disable(id)));
  ipcMain.handle(IpcChannels.EXT_LAYOUT_ACCESS, (_e, id: string, access: LayoutAccess) =>
    manage(() => host.setLayoutAccess(id, access)));
  ipcMain.handle(IpcChannels.EXT_INSTALL, (event, value: string, source: 'zip' | 'store' = 'zip') => manage(async () => {
    const store = source === 'store';
    const files = store ? await catalog.files(value) : await readExtensionZip(value);
    return host.install(files, store, (next, previous) => confirm(event, next, previous ? uiText('更新') : uiText('安装'),
      (store ? uiText('来自 Tabula 扩展商店') : uiText('来自 ZIP 文件 · ') + value) + '\n' +
      (previous ? uiText('将替换 v') + previous.version + uiText(' 的整个扩展目录，保留启用状态。\n') : '') + trust(next)));
  }));
  ipcMain.handle(IpcChannels.EXT_UNINSTALL, (event, id: string) => manage(async () => {
    const ext = host.get(id);
    if (ext.builtin) throw Error(uiText('内置扩展只能停用'));
    if (!await confirm(event, ext, uiText('卸载'), uiText('扩展目录及其中的文件将移到回收站。\n') + ext.path)) return null;
    await host.uninstall(id, dir => shell.trashItem(dir));
  }));
  ipcMain.handle(IpcChannels.EXT_CONFIGURE, (_event,id,key,value) => manage(async()=>host.configure(id,key,value)));
  ipcMain.handle(IpcChannels.EXT_RENDER, (event,id,kind,provider,path) => host.render(id,kind,provider,path,event.sender.id));
  ipcMain.handle(IpcChannels.EXT_INVOKE_COMMAND, (event, command: string, args: unknown[]) =>
    host.runCommand(command, args ?? [], event.sender.id, commandSpecs(host.list()).find(c=>c.id===command)?.extensionId));
  ipcMain.handle(IpcChannels.EXT_INVOKE_PANEL, async (event, id, panelId, path): Promise<Result<void>> => {
    try {
      await host.invokePanel(id, panelId, path, event.sender.id);
      return { ok: true, data: undefined };
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      const message = cause.includes('PERMISSION_DENIED')
        ? uiText('没有标签和窗格权限，可在「设置 → 扩展 → 权限与详情」中修改。')
        : cause.replace(/^-32603: (Error: )?/, '');
      return { ok: false, error: { code: 'UNKNOWN', message } };
    }
  });
  ipcMain.handle(IpcChannels.EXT_GET_PANELS, () => host.getRegisteredPanels());
}
