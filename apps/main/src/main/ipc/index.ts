/**
 * IPC 路由注册
 *
 * 组合各领域的 IPC 注册，保持主进程 API 的统一入口。
 */
import { uiText } from '@tabula/core/locale';
import { ipcMain, dialog, shell, app, clipboard, BrowserWindow, nativeImage } from 'electron';
import { chmod } from 'node:fs/promises';
import { openWindowsApplicationChooser } from '../services/open-with';
import { getArchiveApplications, openWithArchiveApplication } from '../services/archive-applications';
import { rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { IpcChannels, packDirectory } from '@tabula/bridge';
import type {
  AppConfig,
  FolderViewSettings,
  WindowSessionSnapshot,
  FsChecksumRequest,
  FsCreateSymlinkRequest,
  FsErrorCode,
  FsSetPermissionsRequest,
  UpdateStatus,
} from '@tabula/bridge';
import {
  handleSetPermissions,
  handleCreateSymlink,
  handleChecksum,
  handleStartDrag,
  pickPlatformFallbackIcon,
} from './handlers';
import { ImageRequests } from '../fs/image-preview';
import { openInbox, explorerMenu } from '../window/explorer';
import { registerFolderDefault } from './folder-default';
import { previewMerge } from '../fs/folder-merge';
import * as fsService from '../fs/filesystem';
import { openPath } from '../fs/open-path';
import { FileOperations } from '../fs/operations';
import { ejectDrive } from '../providers/drive/eject';
import { DirectoryWatchManager, MAX_WATCH_NAMES, validWatchName } from '../fs/directory-watch';
import { TransferJobs } from '../fs/transfer-jobs';
import { macFileClipboard, runAppKit } from '../fs/mac-file-clipboard';
import { readWindowsFileClipboard, writeWindowsFileClipboard, clearWindowsFileClipboard } from '../fs/windows-file-clipboard';
import { mapError, ok } from '../fs/result';
import { readRtf } from '../fs/rtf';
import { registerFileOperationHandlers } from './file-operations';
import * as trashService from '../fs/trash';
import * as dirSizeService from '../fs/dir-size';
import { getThumbnail } from '../fs/thumbnail';
import { getConfig, setConfig, getAllConfig, setFolderView } from '../store/config';
import { registerLayout } from './layout';
import { extensionHost } from '../ext-host/extension-host';
import { getLogPaths, readTail, installLogSink } from '../infra/logger';
import {
  checkForUpdates,
  setAutomaticUpdates,
  downloadUpdate,
  installUpdate,
  getStatus as getUpdaterStatus,
} from '../infra/updater';
import { registerShortcutsHandlers } from './shortcuts';
import {
  registerPerfIpcHandlers,
} from '../perf/perf-service';
import { dispatchRunCommand } from '../keymap/command-dispatcher';
import { getWindowProvider } from '../providers/window';
import { getShellProvider } from '../providers/shell';
import * as tagsStore from '../store/tags-store';
import { undoManager } from '../undo/undo-manager';
import { recordActivity } from '../store/activity-store';
import { folderIcons, migrateFolderIcons } from '../services/folder-icons';
import { DragIconCache, fitDragIcon } from './drag-icon-cache';

import type { IpcContext } from './context';
import { registerArchiveHandlers } from './archive';
import { registerFileToolsHandlers, registerTagHandlers } from './file-tools';
export type { IpcContext } from './context';

export function registerIpcHandlers(ctx: IpcContext) {
  const watchedSenders = new Set<number>();
  const directoryWatch = new DirectoryWatchManager((id, event) => {
    const target = ctx.windowManager.getAllWindows().find((window) => !window.isDestroyed() && window.webContents.id === id);
    target?.webContents.send(IpcChannels.FS_DIRECTORY_CHANGED, event);
  });
  ipcMain.handle(IpcChannels.FS_WATCH_DIRECTORY, (event, paneId: string, path: string, token: string, incremental?: boolean) => {
    const id = event.sender.id;
    if (!watchedSenders.has(id)) {
      watchedSenders.add(id);
      event.sender.once('destroyed', () => { directoryWatch.stopOwner(id); watchedSenders.delete(id); });
    }
    try { directoryWatch.start(id, paneId, path, token, incremental === true && process.platform === 'win32' && /^[a-z]:[\\/]/i.test(path)); return { ok: true, data: undefined }; }
    catch (error) { return { ok: false, error: { code: 'UNKNOWN', message: String(error) } }; }
  });
  ipcMain.handle(IpcChannels.FS_READ_WATCH_BATCH, (event, paneId: string, path: string, token: string, names: string[]) => {
    if (!directoryWatch.accepts(event.sender.id, paneId, path, token) ||
        !Array.isArray(names) || !names.length || names.length > MAX_WATCH_NAMES || !names.every(validWatchName)) return null;
    return fsService.readWatchBatch(path, names);
  });
  ipcMain.handle(IpcChannels.FS_UNWATCH_DIRECTORY, (event, paneId: string, token: string) => {
    directoryWatch.stop(event.sender.id, paneId, token);
  });
  const dragIcons = new DragIconCache(path => app.getFileIcon(path, { size: 'normal' }));
  const historyDir = join(app.getPath('userData'), 'undo', `${process.pid}-${Date.now()}`);
  const fileOperations = new FileOperations(historyDir, (path) => shell.trashItem(path), undoManager, {
    shortcut: async (source,destination) => {
      if (process.platform==='win32') {
        if (!shell.writeShortcutLink(destination,'create',{target:source})) throw Error(uiText('创建快捷方式失败'));
      } else if (process.platform==='darwin') {
        if (await runAppKit({action:'alias',source,destination})!==true) throw Error(uiText('创建替身失败'));
      } else throw Error(uiText('当前系统不支持快捷方式，可使用符号链接'));
    },
    migrate: (mappings, copy) => { tagsStore.migrateTags(mappings, copy); migrateFolderIcons(mappings, copy); }, record: recordActivity,
  });
  const macClipboard=macFileClipboard();
  const transfers = new TransferJobs(fileOperations, (job) => {
    for (const window of ctx.windowManager.getAllWindows()) if (!window.isDestroyed()) window.webContents.send(IpcChannels.TRANSFER_UPDATE, job);
  }, async (mode, request) => {
    if (mode === 'move' && request.clipboardSequence !== undefined) {
      if (process.platform==='darwin') await macClipboard.clear(request.clipboardSequence);
      else if (process.platform==='win32') await clearWindowsFileClipboard(request.clipboardSequence);
    }
  }, join(app.getPath('userData'), 'transfers'));
  ipcMain.handle(IpcChannels.TRANSFER_START, (_event, mode, request) => {
    if (mode !== 'copy' && mode !== 'move') throw new Error(uiText('无效的文件任务类型'));
    return transfers.start(mode, request).id;
  });
  ipcMain.handle(IpcChannels.TRANSFER_LIST, () => transfers.list());
  ipcMain.handle(IpcChannels.TRANSFER_CANCEL, (_event, id: string) => transfers.cancel(id));
  ipcMain.handle(IpcChannels.TRANSFER_CONTROL, (_event, id, action) => action === 'verify' ? transfers.verify(id) : transfers.control(id, action));
  ipcMain.handle(IpcChannels.TRANSFER_RETRY, (_event, id: string) => transfers.retry(id));
  registerFileToolsHandlers(ctx, fileOperations);

  // Finish queued mutations and remove history backups on normal exit. Failed recovery backups remain intact.
  app.once('will-quit', (event) => {
    event.preventDefault();
    transfers.cancelAll(true);
    void transfers.waitForIdle().then(() => fileOperations.history.disposeAll()).finally(async () => {
      await rmdir(historyDir).catch(() => undefined);
      app.quit();
    });
  });
  const notifyOtherWindows = (senderId: number) => {
    for (const window of ctx.windowManager.getAllWindows()) {
      if (!window.isDestroyed() && window.webContents.id !== senderId) window.webContents.send(IpcChannels.FS_CHANGED);
    }
  };
  // =================== App ===================
  ipcMain.handle(IpcChannels.APP_VERSION, () => app.getVersion());
  ipcMain.handle(IpcChannels.APP_READY, () => true);
  ipcMain.handle(IpcChannels.APP_OPEN_DEVTOOLS, () => {
    ctx.windowManager.getMainWindow()?.webContents.openDevTools({ mode: 'detach' });
  });
  ipcMain.handle(IpcChannels.APP_RELOAD, () => {
    ctx.windowManager.getMainWindow()?.webContents.reload();
  });

  // =================== Platform ===================
  ipcMain.handle(IpcChannels.PLATFORM_GET, () => {
    const id = process.platform;
    if (id === 'win32') return 'windows';
    if (id === 'darwin') return 'macos';
    return 'linux';
  });
  ipcMain.handle(IpcChannels.PLATFORM_DEFAULT_ROOT, () => getWindowProvider().getDefaultRootPath());
  ipcMain.handle(IpcChannels.PLATFORM_SPECIAL_PATHS, () => ({
    home: app.getPath('home'), desktop: app.getPath('desktop'), downloads: app.getPath('downloads'),
    documents: app.getPath('documents'), pictures: app.getPath('pictures'), music: app.getPath('music'),
    videos: app.getPath('videos'), temp: app.getPath('temp'),
  }));

  // =================== FS ===================
  const listings = new WeakMap<Electron.WebContents, Map<number,AbortController>>();
  ipcMain.handle(IpcChannels.FS_CANCEL_LIST, ({ sender }, id: number) => { listings.get(sender)?.get(id)?.abort(); });
  ipcMain.handle(IpcChannels.FS_CHECK_DIRECTORY, (_event, path: string) => fsService.checkDirectory(path, shell));
  ipcMain.handle(IpcChannels.FS_LIST_DIR, async ({ sender }, p: string, id?: number, scope?: 'folders', compact?: boolean) => {
    const pending = listings.get(sender) ?? new Map<number,AbortController>();
    const controller = new AbortController();
    if (id !== undefined) {
      listings.set(sender, pending);
      pending.set(id, controller);
    }
    const result = await fsService.listDir(p, controller.signal, scope, compact === true && scope !== 'folders').finally(() => {
      if (id !== undefined && pending.get(id) === controller) pending.delete(id);
    });
    if (!result.ok || scope === 'folders') return result;
    const listing = result.data;
    let tagsByPath: Record<string, string[]> | undefined;
    try {
      tagsByPath = tagsStore.getDirectoryTags(listing.entries);
    } catch (error) {
      // A broken tag file must not block browsing or clear known tags.
      console.warn('[ipc] Failed to read directory tags', error);
    }
    if ('prefix' in listing) {
      const { entries, ...metadata } = listing;
      return ok({ ...metadata, tagsByPath });
    }
    if (tagsByPath) listing.tagsByPath = tagsByPath;
    const { entries } = listing;
    const folders = entries.filter(entry => entry.isDirectory && entry.cloudState !== 'online');
    if (folders.length) {
      const icons = folderIcons(folders.map(entry => entry.path));
      for (const folder of folders) {
        if (icons[folder.path]) folder.customIcon = icons[folder.path];
      }
    }
    return compact === true ? ok(packDirectory(listing)) : result;
  });
  ipcMain.handle(IpcChannels.FS_READ_FILE, (_e, p: string, enc?: 'utf-8' | 'binary') =>
    fsService.readFile(p, enc),
  );
  ipcMain.handle(IpcChannels.FS_READ_RTF, (_e, p: string) => readRtf(p));
  registerFileOperationHandlers(ipcMain.handle.bind(ipcMain), fileOperations, (mode, request) => transfers.start(mode, request).result);
  ipcMain.handle(IpcChannels.FS_EXISTS, (_e, p: string) => fsService.exists(p));
  ipcMain.handle(IpcChannels.FS_PREVIEW_MERGE, (_e, source, destination) => previewMerge(source, destination));
  ipcMain.handle(IpcChannels.FS_STAT, (_e, p: string) => fsService.stat(p));

  ipcMain.handle(IpcChannels.FS_PICK_DIRECTORY, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle(IpcChannels.FS_PICK_FILE, async (e, opts) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showOpenDialog(win!, {
      properties: opts?.multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: opts?.filters,
    });
    if (result.canceled) return null;
    return opts?.multi ? result.filePaths : result.filePaths[0];
  });
  ipcMain.handle(IpcChannels.FS_SHOW_IN_FOLDER, (_e, p: string) => shell.showItemInFolder(p));
  ipcMain.handle(IpcChannels.FS_OPEN_PATH, async (_e, p: string) => {
    const result = await openPath(p, shell);
    if (result.ok && result.data.kind === 'file' && getConfig('recordRecent') !== false) {
      const key = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
      setConfig('recentFiles', [p, ...(getConfig('recentFiles') ?? []).filter(item => key(item) !== key(p))].slice(0, 50));
    }
    return result;
  });
  ipcMain.handle(IpcChannels.FS_EJECT_DRIVE, async (event, mount: string) => {
    const result = await ejectDrive(mount, () => directoryWatch.suspendDrive(mount));
    if (result.ok) for (const win of ctx.windowManager.getAllWindows()) {
      if (!win.isDestroyed() && win.webContents.id !== event.sender.id) win.webContents.send(IpcChannels.FS_DRIVE_EJECTED, mount);
    }
    return result;
  });
  ipcMain.handle(IpcChannels.FS_LIST_DRIVES, () => fsService.listDrives());

  // =================== Trash (P3 v1) ===================
  ipcMain.handle(IpcChannels.FS_TRASH_LIST, () => trashService.trashList());
  ipcMain.handle(IpcChannels.FS_TRASH_RESTORE, (_e, itemPath: string, originalPath?: string, directory?: string) =>
    trashService.trashRestore(itemPath, originalPath, directory),
  );
  ipcMain.handle(IpcChannels.FS_TRASH_EMPTY, () => trashService.trashEmpty());

  // =================== Search (P4 v1) ===================
  const indexes = new WeakMap<Electron.WebContents, fsService.SearchIndex>();
  const searches = new Map<number, AbortController>();
  ipcMain.handle(IpcChannels.FS_CANCEL_SEARCH, ({ sender }) => {
    searches.get(sender.id)?.abort();
    const index = indexes.get(sender);
    if (index) index.cursor = undefined;
  });
  ipcMain.handle(IpcChannels.FS_SEARCH, async ({ sender }, req) => {
    const id = sender.id;
    searches.get(id)?.abort();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    searches.set(id, controller);
    sender.once('destroyed', cancel);
    try {
      const index = indexes.get(sender) ?? {};
      indexes.set(sender, index);
      return await fsService.search(req, controller.signal, index);
    } finally {
      if (searches.get(id) === controller) searches.delete(id);
      sender.removeListener('destroyed', cancel);
    }
  });

  // =================== Dir size (G016: 后台异步 + 取消) ===================
  ipcMain.handle(IpcChannels.FS_GET_DIR_SIZE, (_e, p: string) =>
    dirSizeService.handleGetDirSize(p),
  );
  ipcMain.handle(IpcChannels.FS_CANCEL_DIR_SIZE, (_e, id: string) =>
    dirSizeService.handleCancelDirSize(id),
  );

  // =================== Clipboard (new) ===================
  ipcMain.handle(IpcChannels.FS_READ_FILE_CLIPBOARD, async () => {
    try {
      if (process.platform==='darwin') return ok(await macClipboard.read());
      if (process.platform!=='win32') throw new Error(uiText('当前平台不支持原生文件剪贴板'));
      return ok(await readWindowsFileClipboard());
    }
    catch (error) { return mapError(error); }
  });
  ipcMain.handle(IpcChannels.FS_WRITE_FILE_CLIPBOARD, async (_e, paths: string[], mode: 'copy' | 'cut') => {
    try {
      if (process.platform==='darwin') return ok(await macClipboard.write(paths,mode));
      if (process.platform!=='win32' || !['copy','cut'].includes(mode)) throw new Error(uiText('不支持的剪贴板操作'));
      return ok(await writeWindowsFileClipboard(paths,mode));
    }
    catch (error) { return mapError(error); }
  });
  ipcMain.handle(IpcChannels.FS_CLEAR_FILE_CLIPBOARD, async (_e, sequence: number) => {
    try {
      if (process.platform==='darwin') return ok(await macClipboard.clear(sequence));
      if (process.platform!=='win32') throw new Error(uiText('当前平台不支持原生文件剪贴板'));
      return ok(await clearWindowsFileClipboard(sequence));
    }
    catch (error) { return mapError(error); }
  });
  ipcMain.handle(IpcChannels.FS_WRITE_CLIPBOARD, (_e, text: string) => {
    clipboard.writeText(text);
  });

  // =================== Open With (new) ===================
  ipcMain.handle(IpcChannels.FS_ARCHIVE_APPLICATIONS, (_event, path: string) => getArchiveApplications(path));
  ipcMain.handle(IpcChannels.FS_OPEN_WITH_ARCHIVE_APPLICATION, (event, path: string, id: string) =>
    openWithArchiveApplication(path, id, error => {
      if (!event.sender.isDestroyed()) event.sender.send(IpcChannels.FS_OPEN_WITH_ARCHIVE_ERROR, error.message);
    }));
  ipcMain.handle(IpcChannels.FS_OPEN_WITH_DIALOG, async (event, p: string) => {
    if (process.platform === 'win32') return openWindowsApplicationChooser(p);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;

    const result = await dialog.showOpenDialog(win, {
      title: uiText('选择要使用的程序'),
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return;
    const program = result.filePaths[0];

    // 平台特定 spawn 走 platform adapter
    return getShellProvider().openWith(p, program);
  });

  // 「另存为」对话框(用于压缩时用户指定 zip 路径和文件名)
  ipcMain.handle(IpcChannels.FS_SAVE_DIALOG, async (e, opts?: {
    title?: string;
    defaultPath?: string;
    filters?: Electron.FileFilter[];
  }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const result = await dialog.showSaveDialog(win!, {
      title: opts?.title ?? uiText('保存文件'),
      defaultPath: opts?.defaultPath,
      filters: opts?.filters ?? [{ name: uiText('ZIP 压缩文件'), extensions: ['zip'] }],
    });
    return result.canceled ? null : result.filePath;
  });

  // =================== Set Permissions (G010: 锁定/解锁) ===================
  // Windows: fs.chmod 0o444/0o644 走 ReadOnly bit;Unix: 标准 POSIX 模式位
  ipcMain.handle(IpcChannels.FS_SET_PERMISSIONS, (_e, req: FsSetPermissionsRequest) =>
    handleSetPermissions(req, chmod),
  );

  // =================== Create Symlink (G011: 创建快捷方式) ===================
  // Windows: junction(目录)/ file symlink(文件);Unix: dir / file
  ipcMain.handle(IpcChannels.FS_CREATE_SYMLINK, (_e, req: FsCreateSymlinkRequest) =>
    handleCreateSymlink(req),
  );

  // =================== Checksum (G015: SHA-256 / SHA-1 / MD5) ===================
  // 流式 createReadStream + crypto.createHash,大文件友好
  ipcMain.handle(IpcChannels.FS_CHECKSUM, (_e, req: FsChecksumRequest) =>
    handleChecksum(req),
  );

  // =================== Thumbnail (P7 v1) ===================
  const images = new WeakMap<Electron.WebContents, ImageRequests>();
  ipcMain.handle(IpcChannels.FS_CANCEL_IMAGE, ({ sender }) => images.get(sender)?.cancel());
  ipcMain.handle(IpcChannels.FS_PREVIEW_IMAGE, ({ sender }, path, original) => {
    let requests = images.get(sender);
    if (!requests) {
      requests = new ImageRequests();
      images.set(sender, requests);
      sender.once('destroyed', () => requests?.cancel());
    }
    return requests.request(path, original === true);
  });
  ipcMain.handle(IpcChannels.FS_GET_THUMBNAIL, (_e, p: string) => {
    return getThumbnail(p);
  });

  // Native dragging can run a nested OS event loop. Do not block the renderer
  // with sendSync while it is handling a drag or receiving an internal drop.
  ipcMain.on(IpcChannels.FS_PREPARE_DRAG_ICON, (_e, path: string) => { void dragIcons.prepare(path); });
  ipcMain.on(IpcChannels.FS_START_DRAG, async (e, requestId: string, paths: string[]) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) {
      e.reply(IpcChannels.FS_START_DRAG_RESULT, requestId, { ok: false, error: { code: 'UNKNOWN', message: 'No window' } });
      return;
    }
    // G018: 图标按平台选择 — macOS 不识别 .ico 会导致 nativeImage 为空 → startDrag 抛错。
    // packaged 走 resourcesPath/resources;dev 走 app.getAppPath()/build-assets/icon。
    const iconBase = app.isPackaged
      ? join(process.resourcesPath, 'resources')
      : app.getAppPath();
    const fallbackIconPath = pickPlatformFallbackIcon(iconBase, app.isPackaged);
    const first = Array.isArray(paths) && typeof paths[0] === 'string' ? paths[0] : '';
    const systemIcon = first ? await dragIcons.get(first) : null;
    if (e.sender.isDestroyed()) return;
    const fallbackIcon = nativeImage.createFromPath(fallbackIconPath ?? '');
    const previewIcon = fallbackIcon.isEmpty() && first ? nativeImage.createFromPath(first) : fallbackIcon;
    const icon = systemIcon && !systemIcon.isEmpty() ? systemIcon : previewIcon;
    const result = handleStartDrag(paths, {
      startDrag: (item) => {
        // Other Tabula windows receive the same native Files payload as an
        // external drop. Share only validated sources for the duration of the drag.
        const peers = ctx.windowManager.getAllWindows()
          .filter(window => !window.isDestroyed() && window !== win);
        const notify = (sources: string[] | null) => {
          for (const peer of peers) {
            if (!peer.isDestroyed()) peer.webContents.send(IpcChannels.FS_PEER_DRAG, sources);
          }
        };
        try {
          notify(item.files ?? [item.file]);
          e.sender.startDrag(item);
        } finally {
          notify(null);
        }
      },
      createImage: (p) => nativeImage.createFromPath(p),
      fallbackIconPath: fallbackIconPath ?? '',
      dragIcon: icon.isEmpty() ? undefined : fitDragIcon(icon),
    });
    if (!e.sender.isDestroyed()) e.reply(IpcChannels.FS_START_DRAG_RESULT, requestId, result);
  });

  registerLayout(extensionHost, () => BrowserWindow.getFocusedWindow() ?? ctx.windowManager.getMainWindow());

  // =================== Windows ===================
  registerFolderDefault(ctx);
  ipcMain.handle(IpcChannels.WIN_EXTERNAL_TAKE, e =>
    e.sender === ctx.windowManager.getMainWindow()?.webContents ? openInbox.take() : []);
  ipcMain.handle(IpcChannels.WIN_EXPLORER_MENU, (_e, enabled?: boolean) => {
    if (process.platform !== 'win32' || !app.isPackaged) return {
      ok: false, error: { code: 'UNKNOWN', message: uiText('请在 Windows 安装版或独立版中设置此项') },
    };
    return explorerMenu(process.execPath, enabled);
  });
  ipcMain.handle(IpcChannels.WIN_OPEN, (_e, initialPath?: string, snapshot?: WindowSessionSnapshot) => {
    const win = ctx.windowManager.createMainWindow({ initialPath });
    if (snapshot) saveWindowSession(win.webContents, snapshot);
    return win.id.toString();
  });
  // P2 v2: 拖出 tab 到新窗口
  ipcMain.handle(IpcChannels.WIN_OPEN_WITH_TAB, (_e, req: { initialPath: string; title?: string; }) => {
    const win = ctx.windowManager.createMainWindow({ initialPath: req.initialPath });
    if (req.title) {
      win.setTitle(req.title);
    }
    return win.id.toString();
  });
  // P2 v2: 新窗口启动时由渲染进程询问初始路径
  ipcMain.handle(IpcChannels.WIN_GET_BOOT_PATH, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return win ? ctx.windowManager.getInitialPath(win.id.toString()) : null;
  });
  const getSenderSession = (sender: Electron.WebContents) => {
    const win = BrowserWindow.fromWebContents(sender);
    const session = win && ctx.windowManager.getSession(win.id);
    if (!session) throw new Error(uiText('窗口会话不可用'));
    return session;
  };
  const saveWindowSession = (sender: Electron.WebContents, snapshot: WindowSessionSnapshot) => {
    const session = getSenderSession(sender);
    if (!snapshot || !snapshot.rootLayout || !snapshot.activePaneId) throw new Error(uiText('窗口会话无效'));
    const saved = getConfig('windowSessionsV1') ?? [];
    const index = saved.findIndex(item => item.id === session.id);
    const next = [...saved];
    if (index < 0) next.push({ id: session.id, snapshot }); else next[index] = { id: session.id, snapshot };
    setConfig('windowSessionsV1', next);
  };
  ipcMain.handle(IpcChannels.WIN_SESSION_GET, (event) => {
    const session = getSenderSession(event.sender);
    const snapshot = (getConfig('windowSessionsV1') ?? []).find(item => item.id === session.id)?.snapshot ?? null;
    return { snapshot, allowLegacy: session.allowLegacy };
  });
  ipcMain.handle(IpcChannels.WIN_SESSION_SET, (event, snapshot: WindowSessionSnapshot) => saveWindowSession(event.sender, snapshot));
  ipcMain.on(IpcChannels.WIN_SESSION_SET_SYNC, (event, snapshot: WindowSessionSnapshot) => {
    try { saveWindowSession(event.sender, snapshot); event.returnValue = true; }
    catch (error) { console.warn(uiText('窗口会话保存失败'), error); event.returnValue = false; }
  });
  ipcMain.handle(IpcChannels.WIN_CLOSE, (_e, id: string) => {
    ctx.windowManager.getWindow(id)?.close();
  });
  // 关闭当前窗口（渲染进程自己调用）
  ipcMain.handle(IpcChannels.WIN_CLOSE_CURRENT, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    win?.close();
  });
  ipcMain.handle(IpcChannels.WIN_MINIMIZE, (e) => {
    const win = ctx.windowManager.getWindow(e.sender.id.toString()) ?? ctx.windowManager.getMainWindow();
    win?.minimize();
  });
  ipcMain.handle(IpcChannels.WIN_MAXIMIZE, (e) => {
    const win = ctx.windowManager.getWindow(e.sender.id.toString()) ?? ctx.windowManager.getMainWindow();
    if (!win) return;
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  });
  ipcMain.handle(IpcChannels.WIN_IS_MAXIMIZED, (e) => {
    const win = ctx.windowManager.getWindow(e.sender.id.toString()) ?? ctx.windowManager.getMainWindow();
    return win?.isMaximized() ?? false;
  });
  ipcMain.handle(IpcChannels.WIN_LIST, () => {
    return ctx.windowManager.getAllWindows().map((w) => w.id.toString());
  });
  ipcMain.handle(IpcChannels.WIN_FOCUS, (_e, id: string) => {
    ctx.windowManager.getWindow(id)?.focus();
  });

  // =================== Extensions (P6) ===================
  ipcMain.handle(IpcChannels.EXT_LIST, () => extensionHost.list());
  ipcMain.handle(IpcChannels.EXT_ENABLE, (_e, id: string) => extensionHost.enable(id));
  ipcMain.handle(IpcChannels.EXT_DISABLE, (_e, id: string) => extensionHost.disable(id));
  ipcMain.handle(IpcChannels.EXT_INSTALL, async (_e, sourcePath: string) => {
    try {
      const userExtensionsDir = getConfig('extensionsDir');
      const manifest = await extensionHost.install(sourcePath, userExtensionsDir);
      return { ok: true, data: manifest };
    } catch (err) {
      const error = err as Error;
      return { ok: false, error: { code: 'UNKNOWN' as FsErrorCode, message: error.message } };
    }
  });
  ipcMain.handle(IpcChannels.EXT_UNINSTALL, async (_e, id: string) => {
    const userExtensionsDir = getConfig('extensionsDir');
    await extensionHost.uninstall(id, userExtensionsDir);
  });
  ipcMain.handle(IpcChannels.EXT_INVOKE_COMMAND, async (_e, command: string, args: unknown[]) => {
    return extensionHost.invokeCommand(command, ...(args ?? []));
  });
  ipcMain.handle(IpcChannels.EXT_GET_PANELS, () => extensionHost.getRegisteredPanels());

  // =================== Config ===================
  ipcMain.handle(IpcChannels.CFG_GET, (_e, key: keyof AppConfig) => getConfig(key));
  ipcMain.handle(IpcChannels.CFG_SET, (_e, key: keyof AppConfig, value: unknown) =>
    setConfig(key, value as never),
  );
  ipcMain.handle(IpcChannels.CFG_ALL, () => getAllConfig());
  // Window sessions can include thousands of selected paths. Keep those out
  // of the sidebar's focus-time refresh.
  ipcMain.handle(IpcChannels.CFG_ORGANIZER, () => {
    const { smartCollections, namedWorkspaces, fileShelf } = getAllConfig();
    return { smartCollections, namedWorkspaces, shelfCount: fileShelf?.length ?? 0 };
  });
  const folderKey = (path: string) => {
    if (typeof path !== 'string' || !path || path.length > 32768) throw new Error(uiText('目录路径无效'));
    const normalized = path.replace(/[\\/]+/g, '/').replace(/\/$/, '');
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  };
  ipcMain.handle(IpcChannels.CFG_FOLDER_VIEW_GET, (_e, path: string) => getConfig('folderViews')?.[folderKey(path)] ?? null);
  ipcMain.handle(IpcChannels.CFG_FOLDER_VIEW_SET, (_e, path: string, patch: FolderViewSettings, rememberDefault?: boolean) => {
    if (!patch || typeof patch !== 'object' ||
      (patch.viewMode !== undefined && !['list', 'grid', 'details', 'columns', 'gallery'].includes(patch.viewMode)) ||
      (patch.iconSize !== undefined && (!Number.isInteger(patch.iconSize) || patch.iconSize < 40 || patch.iconSize > 160)) ||
      (patch.sortBy !== undefined && !['name', 'size', 'mtime', 'type'].includes(patch.sortBy)) ||
      (patch.sortDir !== undefined && patch.sortDir !== null && !['asc', 'desc'].includes(patch.sortDir)) ||
      (patch.columnWidths !== undefined && (!patch.columnWidths || Object.entries(patch.columnWidths).some(([key, value]) => !['size', 'mtime', 'type'].includes(key) || typeof value !== 'number' || !Number.isFinite(value) || value < 60 || value > 600))) ||
      (patch.visibleColumns !== undefined && (!patch.visibleColumns || Object.entries(patch.visibleColumns).some(([key, value]) => !['size', 'mtime', 'type'].includes(key) || typeof value !== 'boolean')))) throw new Error(uiText('目录视图设置无效'));
    setFolderView(folderKey(path), patch, rememberDefault === true);
  });

  // =================== P7 Update ===================
  ipcMain.handle(IpcChannels.UPDATE_SET_AUTOMATIC, (_event, enabled: boolean) => setAutomaticUpdates(enabled));
  ipcMain.handle(IpcChannels.UPDATE_CHECK, async (): Promise<UpdateStatus> => {
    return checkForUpdates();
  });
  ipcMain.handle(IpcChannels.UPDATE_DOWNLOAD, async (): Promise<UpdateStatus> => {
    return downloadUpdate();
  });
  ipcMain.handle(IpcChannels.UPDATE_INSTALL, () => {
    installUpdate();
  });
  ipcMain.handle(IpcChannels.UPDATE_GET_STATUS, (): UpdateStatus => {
    return getUpdaterStatus();
  });

  // =================== P7 Log ===================
  // 安装渲染端 → 主进程的 log:entry 接收(写 renderer.log + 推给所有窗口)
  installLogSink();

  ipcMain.handle(IpcChannels.LOG_GET_PATHS, () => getLogPaths());
  ipcMain.handle(
    IpcChannels.LOG_GET_LINES,
    async (_e, opts?: { source?: 'main' | 'renderer'; limit?: number; }) => {
      const source = opts?.source ?? 'main';
      const limit = opts?.limit ?? 200;
      return readTail(source, limit);
    },
  );
  // 注: IpcChannels.LOG_ENTRY 走 installLogSink() 注册(在 installLogSink 内)

  // =================== P7 Shortcuts ===================
  registerShortcutsHandlers();

  // =================== P7 v1 收口:命令执行 (Ctrl+Shift+P 命令面板) ===================
  // 渲染端命令面板 / 其它来源请求执行一条内置命令;主进程校验合法性后,
  // 通过 `commands:run-command` 事件把命令 id 推回发起方所在的渲染窗口。
  // 实际命令体在渲染端(`runCommandById` 统一执行),这样保持「单一来源」
  // — 同一份命令体既被 keydown handler 触发,也被命令面板触发。
  ipcMain.handle(
    IpcChannels.COMMANDS_RUN,
    (evt, commandId: string, args?: unknown[]) =>
      dispatchRunCommand(evt, commandId, args),
  );

  // =================== P7 Perf ===================
  // 仅注册 IPC handler,内存采样定时器由 main/index.ts bootstrap 单独启动
  // (避免 IPC 注册被混入定时器副作用,也便于 perf 模块职责单一)
  registerPerfIpcHandlers(ctx);

  // =================== Shell:打开系统终端 ===================
  ipcMain.handle(IpcChannels.SHELL_OPEN_TERMINAL, async (_e, path: string) => {
    return getShellProvider().openTerminal(path);
  });

  registerArchiveHandlers();

  registerTagHandlers();

  // =================== Undo / Redo (G012) ===================
  // 弹栈 → 执行 op.undo() → 推到 redo 栈。
  // 空栈时返回 { ok: true, data: null }(渲染端 Ctrl+Z 没东西时静默 noop)。
  // op.undo() 抛错 → 包成 IO_ERROR Result。
  ipcMain.handle(IpcChannels.UNDO_UNDO, async (event) => {
    try {
      const op = await undoManager.undo();
      if (op) notifyOtherWindows(event.sender.id);
      return {
        ok: true,
        data: op ? { id: op.id, label: op.label, timestamp: op.timestamp } : null,
      };
    } catch (err) {
      const e = err as Error;
      return { ok: false, error: { code: 'IO_ERROR', message: e.message } };
    }
  });
  ipcMain.handle(IpcChannels.UNDO_REDO, async (event) => {
    try {
      const op = await undoManager.redo();
      if (op) notifyOtherWindows(event.sender.id);
      return {
        ok: true,
        data: op ? { id: op.id, label: op.label, timestamp: op.timestamp } : null,
      };
    } catch (err) {
      const e = err as Error;
      return { ok: false, error: { code: 'IO_ERROR', message: e.message } };
    }
  });
  ipcMain.handle(IpcChannels.UNDO_GET_STACK, async () => {
    return { ok: true, data: undoManager.getStack() };
  });
}
