import { IpcChannels } from '@tabula/bridge';
import type { FileOperations } from '../fs/operations';

type Handle = (channel: string, listener: (event: any, ...args: any[]) => unknown) => void;

/** Shared by the real IPC registration and integration tests. */
export function registerFileOperationHandlers(handle: Handle, operations: FileOperations, transfer?: (mode: 'copy' | 'move', request: import('@tabula/bridge').MoveOrCopyRequest) => Promise<import('@tabula/bridge').Result<void>>): void {
  handle(IpcChannels.FS_CREATE_FILE, (_event, path) => operations.createFile(path));
  handle(IpcChannels.FS_WRITE_FILE, (_event, path, data) => operations.writeFile(path, data));
  handle(IpcChannels.FS_DELETE, (_event, paths, useTrash, expected) => operations.delete(paths, useTrash, expected));
  handle(IpcChannels.FS_RENAME, (_event, oldPath, newPath) => operations.rename(oldPath, newPath));
  handle(IpcChannels.FS_BATCH_RENAME, (_event, items) => operations.batchRename(items));
  handle(IpcChannels.FS_COPY, (_event, request) => transfer ? transfer('copy', request) : operations.copy(request));
  handle(IpcChannels.FS_MOVE, (_event, request) => transfer ? transfer('move', request) : operations.move(request));
  handle(IpcChannels.FS_CREATE_SHORTCUT, (_event, source, directory) => operations.createShortcut(source,directory));
  handle(IpcChannels.FS_GROUP_FOLDER, (_event, path, name, entries) => operations.groupFolder(path, name, entries));
  handle(IpcChannels.FS_MKDIR, (_event, path, name) => operations.mkdir(path, name));
}
