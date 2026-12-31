import { uiText } from '@tabula/core/locale';
import { app, ipcMain } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { IpcChannels, type FolderDefaultAction, type FolderDefaultState, type Result } from '@tabula/bridge';
import { getConfig, setConfig } from '../store/config';
import type { IpcContext } from './context';

const run = promisify(execFile);
const unavailable = { ok: true, data: 'unavailable' } as const;
const failure = (message: string): Result<never> => ({ ok: false, error: { code: 'UNKNOWN', message } });

export function registerFolderDefault({ windowManager, isExternalLaunch }: IpcContext) {
  const firstWindow = windowManager.getMainWindow();
  const workspace = pathToFileURL(join(__dirname, '../renderer/index.html')).href;
  const helper = join(__dirname, 'TabulaFolders.exe').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
  // A movable unpacked build has no uninstall hook to restore the association.
  const installed = process.platform === 'win32' && app.isPackaged
    && existsSync(join(dirname(process.execPath), 'Uninstall Tabula.exe'));

  // One writer across all windows. Read back the actual registration, never infer
  // the default from the prompt preference or the independent right-click menu.
  let queue = Promise.resolve();
  ipcMain.handle(IpcChannels.WIN_FOLDER_DEFAULT, (event, action: FolderDefaultAction) => {
    if (!installed) return unavailable;
    if (event.senderFrame !== event.sender.mainFrame || event.sender.getURL() !== workspace ||
        !windowManager.getAllWindows().some(win => win.webContents === event.sender))
      return failure(uiText('仅限 Tabula 主界面设置文件夹打开方式。'));
    if (action !== 'offer' && action !== 'status' && action !== 'enable' && action !== 'restore')
      return failure(uiText('无效的文件夹关联操作。'));
    const request = queue.then(async (): Promise<Result<FolderDefaultState>> => {
      if (action === 'offer' && (isExternalLaunch || !firstWindow || firstWindow.isDestroyed()
          || event.sender !== firstWindow.webContents || getConfig('folderDefaultPromptSeen'))) return unavailable;
      if (!existsSync(helper)) return failure(uiText('缺少文件夹关联组件，请重新安装 Tabula。'));
      try {
        const { stdout } = await run(helper, [action === 'offer' ? 'status' : action, process.execPath],
          { windowsHide: true, timeout: 10000, encoding: 'utf8' });
        const data = stdout.trim();
        if (data !== 'enabled' && data !== 'disabled') return failure(uiText('无法确认 Windows 文件夹打开方式。'));
        if (action !== 'status') setConfig('folderDefaultPromptSeen', true);
        return { ok: true, data };
      } catch (error) {
        return failure((error as { stderr?: string }).stderr?.trim() || uiText('无法访问 Windows 文件夹关联，请检查权限后重试。'));
      }
    });
    queue = request.then(() => {}, () => {});
    return request;
  });
}
