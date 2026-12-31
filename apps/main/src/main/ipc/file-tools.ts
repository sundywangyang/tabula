import type { FileOperations } from '../fs/operations';
import { ipcMain, shell } from 'electron';
import { IpcChannels } from '@tabula/bridge';
import { FileToolsService } from '../services/file-tools';
import * as tagsStore from '../store/tags-store';
import { mapError, ok } from '../fs/result';
import type { IpcContext } from './context';

export function registerFileToolsHandlers(ctx: IpcContext, operations: FileOperations) {
  const tools = new FileToolsService(progress => {
    for (const window of ctx.windowManager.getAllWindows()) if (!window.isDestroyed()) window.webContents.send(IpcChannels.TOOLS_PROGRESS, progress);
  }, operations, path => shell.trashItem(path));
  ipcMain.handle(IpcChannels.TOOLS_RUN, ({ sender }, method, input) => tools.run(method, input, progress => {
    if (!sender.isDestroyed()) sender.send(IpcChannels.TOOLS_PROGRESS, progress);
  }));

}

export function registerTagHandlers(remember?: (path:string)=>Promise<void>) {
  // =================== Tags (G008: 文件标记) ===================
  const tagsResult = (operation: () => unknown) => { try { return ok(operation()); } catch (error) { return mapError(error); } };
  ipcMain.handle(IpcChannels.TAGS_GET, (_e, path: string) => tagsResult(() => tagsStore.getTags(path)));
  ipcMain.handle(IpcChannels.TAGS_SET, (_e, path: string, tags: string[]) => {
    const result = tagsResult(() => tagsStore.setTags(path, tags));
    return result.ok && remember ? remember(path).then(() => result) : result;
  });
  ipcMain.handle(IpcChannels.TAGS_ADD, (_e, path: string, tag: string) => {
    const result = tagsResult(() => tagsStore.addTag(path, tag));
    return result.ok && remember ? remember(path).then(() => result) : result;
  });
  ipcMain.handle(IpcChannels.TAGS_REMOVE, (_e, path: string, tag: string) => {
    const result = tagsResult(() => tagsStore.removeTag(path, tag));
    return result.ok && remember ? remember(path).then(() => result) : result;
  });

}
