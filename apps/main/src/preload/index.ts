/**
 * Preload 脚本
 *
 * 通过 contextBridge 暴露白名单 API 给渲染进程。
 * 渲染进程通过 `window.tabula.xxx` 调用。
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { IpcChannels } from '@tabula/bridge';
import type {
  ArchiveProgress,
  CompressRequest,
  DirSizeProgress,
  ExtractRequest,
  FsChecksumRequest,
  FsCreateSymlinkRequest,
  FsSetPermissionsRequest,
  Result,
  TabulaAPI,
} from '@tabula/bridge';

// 事件订阅封装
function makeEvents() {
  return {
    on<T = unknown>(channel: string, listener: (payload: T) => void): () => void {
      const wrapped = (_e: IpcRendererEvent, payload: T) => listener(payload);
      ipcRenderer.on(channel, wrapped);
      return () => ipcRenderer.removeListener(channel, wrapped);
    },
    off(channel: string, listener: (...args: any[]) => void): void {
      ipcRenderer.removeListener(channel, listener);
    },
  };
}

/**
 * 主进程主动 push 的事件通道(send 方向);contextBridge 这边走 events.on 统一订阅。
 * 下面 PERF_PUSH_CHANNELS 列出来,perf.onMemorySample 自动用这个列表路由。
 */
const PERF_PUSH_CHANNELS: readonly string[] = [IpcChannels.PERF_MEMORY_SAMPLE];

const api: TabulaAPI = {
  locale: process.argv.includes('--tabula-lang=en-US') ? 'en-US' : 'zh-CN',
  transfers: {
    start: (mode, request) => ipcRenderer.invoke(IpcChannels.TRANSFER_START, mode, request),
    list: () => ipcRenderer.invoke(IpcChannels.TRANSFER_LIST),
    control: (id, action) => ipcRenderer.invoke(IpcChannels.TRANSFER_CONTROL, id, action),
    cancel: (id) => ipcRenderer.invoke(IpcChannels.TRANSFER_CANCEL, id),
    retry: (id) => ipcRenderer.invoke(IpcChannels.TRANSFER_RETRY, id),
    onUpdate: (listener) => {
      const wrapped = (_event: IpcRendererEvent, job: import('@tabula/bridge').FileTransferJob) => listener(job);
      ipcRenderer.on(IpcChannels.TRANSFER_UPDATE, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.TRANSFER_UPDATE, wrapped);
    },
  },
  tools: {
    run: (method, input) => ipcRenderer.invoke(IpcChannels.TOOLS_RUN, method, input),
    onProgress: (listener) => {
      const wrapped = (_event: IpcRendererEvent, progress: import('@tabula/bridge').ToolProgress) => listener(progress);
      ipcRenderer.on(IpcChannels.TOOLS_PROGRESS, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.TOOLS_PROGRESS, wrapped);
    },
  },
  app: {
    version: () => ipcRenderer.invoke(IpcChannels.APP_VERSION),
    ready: () => ipcRenderer.invoke(IpcChannels.APP_READY),
    openDevTools: () => ipcRenderer.invoke(IpcChannels.APP_OPEN_DEVTOOLS),
    reload: () => ipcRenderer.invoke(IpcChannels.APP_RELOAD),
  },

  platform: {
    get: () => ipcRenderer.invoke(IpcChannels.PLATFORM_GET),
    defaultRootPath: () => ipcRenderer.invoke(IpcChannels.PLATFORM_DEFAULT_ROOT),
    specialPaths: () => ipcRenderer.invoke(IpcChannels.PLATFORM_SPECIAL_PATHS),
  },

  // P7 启动屏
  splash: {
    ready: () => {
      ipcRenderer.send(IpcChannels.SPLASH_READY);
      return Promise.resolve();
    },
    onProgress: (listener) => {
      const wrapped = (_e: IpcRendererEvent, payload: { progress: number; message: string }) =>
        listener(payload);
      ipcRenderer.on(IpcChannels.SPLASH_PROGRESS, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.SPLASH_PROGRESS, wrapped);
    },
  },

  // P7 自动更新
  update: {
    setAutomatic: enabled => ipcRenderer.invoke(IpcChannels.UPDATE_SET_AUTOMATIC, enabled),
    check: () => ipcRenderer.invoke(IpcChannels.UPDATE_CHECK),
    download: () => ipcRenderer.invoke(IpcChannels.UPDATE_DOWNLOAD),
    install: () => ipcRenderer.invoke(IpcChannels.UPDATE_INSTALL),
    getStatus: () => ipcRenderer.invoke(IpcChannels.UPDATE_GET_STATUS),
    onStatus: (listener) => {
      const wrapped = (_event: IpcRendererEvent, status: Parameters<typeof listener>[0]) => listener(status);
      ipcRenderer.on(IpcChannels.UPDATE_GET_STATUS, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.UPDATE_GET_STATUS, wrapped);
    },
    onAvailable: (listener) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (_e: IpcRendererEvent, payload: any) => listener(payload);
      ipcRenderer.on(IpcChannels.UPDATE_AVAILABLE, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.UPDATE_AVAILABLE, wrapped);
    },
    onNotAvailable: (listener) => {
      const wrapped = () => listener();
      ipcRenderer.on(IpcChannels.UPDATE_NOT_AVAILABLE, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.UPDATE_NOT_AVAILABLE, wrapped);
    },
    onDownloadProgress: (listener) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (_e: IpcRendererEvent, payload: any) => listener(payload);
      ipcRenderer.on(IpcChannels.UPDATE_DOWNLOAD_PROGRESS, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.UPDATE_DOWNLOAD_PROGRESS, wrapped);
    },
    onDownloaded: (listener) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (_e: IpcRendererEvent, payload: any) => listener(payload);
      ipcRenderer.on(IpcChannels.UPDATE_DOWNLOADED, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.UPDATE_DOWNLOADED, wrapped);
    },
    onError: (listener) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (_e: IpcRendererEvent, payload: any) => listener(payload);
      ipcRenderer.on(IpcChannels.UPDATE_ERROR, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.UPDATE_ERROR, wrapped);
    },
  },

  // P7 错误日志
  log: {
    getPaths: () => ipcRenderer.invoke(IpcChannels.LOG_GET_PATHS),
    getLines: (opts) => ipcRenderer.invoke(IpcChannels.LOG_GET_LINES, opts),
    write: (level, message) => {
      // 走 IPC 推给主进程 log:entry 接收 → installLogSink() 写 renderer.log
      ipcRenderer.send(IpcChannels.LOG_ENTRY, {
        level,
        message,
        source: 'renderer',
        timestamp: Date.now(),
      });
      return Promise.resolve();
    },
    onEntry: (listener) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (_e: IpcRendererEvent, payload: any) => listener(payload);
      ipcRenderer.on(IpcChannels.LOG_ENTRY, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.LOG_ENTRY, wrapped);
    },
  },

  // P7 性能埋点 (sibling p7-perf)
  perf: {
    report: (event) => ipcRenderer.invoke(IpcChannels.PERF_REPORT, event),
    snapshot: () => ipcRenderer.invoke(IpcChannels.PERF_SNAPSHOT),
    getStartupTimings: () => ipcRenderer.invoke(IpcChannels.PERF_STARTUP_TIMES),
    getMemorySamples: (limit) => ipcRenderer.invoke(IpcChannels.PERF_MEMORY_SAMPLE, limit),
    onMemorySample: (listener) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (_e: IpcRendererEvent, payload: any) => listener(payload);
      ipcRenderer.on(IpcChannels.PERF_MEMORY_SAMPLE, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.PERF_MEMORY_SAMPLE, wrapped);
    },
  },

  fs: {
    checkDirectory: p => ipcRenderer.invoke(IpcChannels.FS_CHECK_DIRECTORY, p),
    listDir: (p, request, scope) => ipcRenderer.invoke(IpcChannels.FS_LIST_DIR, p, request, scope),
    listPaneDirectory: (p, request) => ipcRenderer.invoke(IpcChannels.FS_LIST_DIR, p, request, undefined, true),
    cancelList: request => ipcRenderer.invoke(IpcChannels.FS_CANCEL_LIST, request),
    readFileClipboard: () => ipcRenderer.invoke(IpcChannels.FS_READ_FILE_CLIPBOARD),
    writeFileClipboard: (paths, mode) => ipcRenderer.invoke(IpcChannels.FS_WRITE_FILE_CLIPBOARD, paths, mode),
    clearFileClipboard: (sequence) => ipcRenderer.invoke(IpcChannels.FS_CLEAR_FILE_CLIPBOARD, sequence),
    watchDirectory: (paneId, path, token, incremental) => ipcRenderer.invoke(IpcChannels.FS_WATCH_DIRECTORY, paneId, path, token, incremental),
    readWatchBatch: (paneId, path, token, names) => ipcRenderer.invoke(IpcChannels.FS_READ_WATCH_BATCH, paneId, path, token, names),
    unwatchDirectory: (paneId, token) => ipcRenderer.invoke(IpcChannels.FS_UNWATCH_DIRECTORY, paneId, token),
    onDirectoryChanged: (listener) => {
      const wrapped = (_event: IpcRendererEvent, payload: import('@tabula/bridge').DirectoryWatchEvent) => listener(payload);
      ipcRenderer.on(IpcChannels.FS_DIRECTORY_CHANGED, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.FS_DIRECTORY_CHANGED, wrapped);
    },
    readFile: (p, enc) => ipcRenderer.invoke(IpcChannels.FS_READ_FILE, p, enc),
    readRtf: (p) => ipcRenderer.invoke(IpcChannels.FS_READ_RTF, p),
    createFile: (p) => ipcRenderer.invoke(IpcChannels.FS_CREATE_FILE, p),
    writeFile: (p, data) => ipcRenderer.invoke(IpcChannels.FS_WRITE_FILE, p, data),
    delete: (paths, useTrash, expected) => ipcRenderer.invoke(IpcChannels.FS_DELETE, paths, useTrash, expected),
    rename: (oldPath, newPath) => ipcRenderer.invoke(IpcChannels.FS_RENAME, oldPath, newPath),
    batchRename: (items) => ipcRenderer.invoke(IpcChannels.FS_BATCH_RENAME, items),
    getPathForFile: (file) => webUtils.getPathForFile(file),
    move: (req) => ipcRenderer.invoke(IpcChannels.FS_MOVE, req),
    copy: (req) => ipcRenderer.invoke(IpcChannels.FS_COPY, req),
    createShortcut: (source,directory) => ipcRenderer.invoke(IpcChannels.FS_CREATE_SHORTCUT,source,directory),
    groupFolder: (path, name, entries) => ipcRenderer.invoke(IpcChannels.FS_GROUP_FOLDER, path, name, entries),
    mkdir: (p, name) => ipcRenderer.invoke(IpcChannels.FS_MKDIR, p, name),
    exists: (p) => ipcRenderer.invoke(IpcChannels.FS_EXISTS, p),
    stat: (p) => ipcRenderer.invoke(IpcChannels.FS_STAT, p),
    pickDirectory: () => ipcRenderer.invoke(IpcChannels.FS_PICK_DIRECTORY),
    pickFile: (opts) => ipcRenderer.invoke(IpcChannels.FS_PICK_FILE, opts),
    showInFolder: (p) => ipcRenderer.invoke(IpcChannels.FS_SHOW_IN_FOLDER, p),
    openPath: (p) => ipcRenderer.invoke(IpcChannels.FS_OPEN_PATH, p),
    ejectDrive: mount => ipcRenderer.invoke(IpcChannels.FS_EJECT_DRIVE, mount),
    onDriveEjected: listener => {
      const wrapped = (_event: IpcRendererEvent, mount: string) => listener(mount);
      ipcRenderer.on(IpcChannels.FS_DRIVE_EJECTED, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.FS_DRIVE_EJECTED, wrapped);
    },
    listDrives: () => ipcRenderer.invoke(IpcChannels.FS_LIST_DRIVES),
    trashList: () => ipcRenderer.invoke(IpcChannels.FS_TRASH_LIST),
    trashRestore: (itemPath, originalPath, directory) =>
      ipcRenderer.invoke(IpcChannels.FS_TRASH_RESTORE, itemPath, originalPath, directory),
    trashEmpty: () => ipcRenderer.invoke(IpcChannels.FS_TRASH_EMPTY),
    previewImage: (path, original) => ipcRenderer.invoke(IpcChannels.FS_PREVIEW_IMAGE, path, original),
    cancelImage: () => ipcRenderer.invoke(IpcChannels.FS_CANCEL_IMAGE),
    previewMerge: (source, destination) => ipcRenderer.invoke(IpcChannels.FS_PREVIEW_MERGE, source, destination),
    cancelSearch: () => ipcRenderer.invoke(IpcChannels.FS_CANCEL_SEARCH),
    search: (req) => ipcRenderer.invoke(IpcChannels.FS_SEARCH, req),
    getThumbnail: (p) => ipcRenderer.invoke(IpcChannels.FS_GET_THUMBNAIL, p),
    // G016: 后台异步目录大小计算。invoke 立即返回 { jobId },进度走 fs:dir-size-progress 推送
    getDirSize: (p) => ipcRenderer.invoke(IpcChannels.FS_GET_DIR_SIZE, p),
    cancelDirSize: (jobId: string) =>
      ipcRenderer.invoke(IpcChannels.FS_CANCEL_DIR_SIZE, jobId),
    onDirSizeProgress: (listener: (progress: DirSizeProgress) => void) => {
      const wrapped = (_e: IpcRendererEvent, payload: DirSizeProgress) => listener(payload);
      ipcRenderer.on(IpcChannels.FS_DIR_SIZE_PROGRESS, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.FS_DIR_SIZE_PROGRESS, wrapped);
    },
    writeClipboard: (text) => ipcRenderer.invoke(IpcChannels.FS_WRITE_CLIPBOARD, text),
    openWithDialog: (p) => ipcRenderer.invoke(IpcChannels.FS_OPEN_WITH_DIALOG, p),
    getArchiveApplications: (p) => ipcRenderer.invoke(IpcChannels.FS_ARCHIVE_APPLICATIONS, p),
    openWithArchiveApplication: (p, id) => ipcRenderer.invoke(IpcChannels.FS_OPEN_WITH_ARCHIVE_APPLICATION, p, id),
    onOpenWithArchiveError: listener => {
      const wrapped = (_e: IpcRendererEvent, message: string) => listener(message);
      ipcRenderer.on(IpcChannels.FS_OPEN_WITH_ARCHIVE_ERROR, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.FS_OPEN_WITH_ARCHIVE_ERROR, wrapped);
    },
    saveDialog: (opts) => ipcRenderer.invoke(IpcChannels.FS_SAVE_DIALOG, opts ?? {}),
    setPermissions: (req: FsSetPermissionsRequest) =>
      ipcRenderer.invoke(IpcChannels.FS_SET_PERMISSIONS, req),
    createSymlink: (req: FsCreateSymlinkRequest) =>
      ipcRenderer.invoke(IpcChannels.FS_CREATE_SYMLINK, req),
    // G015: 流式计算文件哈希
    checksum: (req: FsChecksumRequest) =>
      ipcRenderer.invoke(IpcChannels.FS_CHECKSUM, req),
    // G012: 撤销 / 重做 / 拉取两栈快照
    undo: () => ipcRenderer.invoke(IpcChannels.UNDO_UNDO),
    redo: () => ipcRenderer.invoke(IpcChannels.UNDO_REDO),
    getUndoStack: () => ipcRenderer.invoke(IpcChannels.UNDO_GET_STACK),
    startDrag: (paths: string[]) => new Promise<Result<void>>((resolve) => {
      const requestId = `${Date.now()}-${Math.random()}`;
      const onResult = (_event: IpcRendererEvent, id: string, result: Result<void>) => {
        if (id !== requestId) return;
        ipcRenderer.removeListener(IpcChannels.FS_START_DRAG_RESULT, onResult);
        resolve(result);
      };
      ipcRenderer.on(IpcChannels.FS_START_DRAG_RESULT, onResult);
      ipcRenderer.send(IpcChannels.FS_START_DRAG, requestId, paths);
    }),
    prepareDragIcon: (path: string) => ipcRenderer.send(IpcChannels.FS_PREPARE_DRAG_ICON, path),
  },

  onLayoutRequest: listener => {
    const run = async (_event: IpcRendererEvent, id:string, method:string, args:unknown[]) => {
      try { ipcRenderer.send(IpcChannels.LAYOUT_RESPONSE, id, { value:await listener(method,args) }); }
      catch (error) { ipcRenderer.send(IpcChannels.LAYOUT_RESPONSE, id, { error:String(error) }); }
    };
    ipcRenderer.on(IpcChannels.LAYOUT_REQUEST,run);
    return () => ipcRenderer.removeListener(IpcChannels.LAYOUT_REQUEST,run);
  },
  tabs: {
    open: (t) => ipcRenderer.invoke(IpcChannels.TABS_OPEN, t),
    close: (id) => ipcRenderer.invoke(IpcChannels.TABS_CLOSE, id),
    activate: (id) => ipcRenderer.invoke(IpcChannels.TABS_ACTIVATE, id),
    move: (id, target, idx) => ipcRenderer.invoke(IpcChannels.TABS_MOVE, id, target, idx),
    list: () => ipcRenderer.invoke(IpcChannels.TABS_LIST),
  },

  panes: {
    split: (id, dir) => ipcRenderer.invoke(IpcChannels.PANES_SPLIT, id, dir),
    merge: (id) => ipcRenderer.invoke(IpcChannels.PANES_MERGE, id),
    focus: (id) => ipcRenderer.invoke(IpcChannels.PANES_FOCUS, id),
    getLayout: () => ipcRenderer.invoke(IpcChannels.PANES_LAYOUT_GET),
    setLayout: (layout) => ipcRenderer.invoke(IpcChannels.PANES_LAYOUT_SET, layout),
  },

  windows: {
    onExternalReady: listener => {
      const notify = () => listener();
      ipcRenderer.on(IpcChannels.WIN_EXTERNAL_READY, notify);
      return () => { ipcRenderer.removeListener(IpcChannels.WIN_EXTERNAL_READY, notify); };
    },
    takeExternal: () => ipcRenderer.invoke(IpcChannels.WIN_EXTERNAL_TAKE),
    explorerMenu: enabled => ipcRenderer.invoke(IpcChannels.WIN_EXPLORER_MENU, enabled),
    folderDefault: action => ipcRenderer.invoke(IpcChannels.WIN_FOLDER_DEFAULT, action),
    open: (initialPath, snapshot) => ipcRenderer.invoke(IpcChannels.WIN_OPEN, initialPath, snapshot),
    openWithTab: (req) => ipcRenderer.invoke(IpcChannels.WIN_OPEN_WITH_TAB, req),
    getBootPath: () => ipcRenderer.invoke(IpcChannels.WIN_GET_BOOT_PATH),
    getSession: () => ipcRenderer.invoke(IpcChannels.WIN_SESSION_GET),
    saveSession: (snapshot) => ipcRenderer.invoke(IpcChannels.WIN_SESSION_SET, snapshot),
    saveSessionSync: (snapshot) => ipcRenderer.sendSync(IpcChannels.WIN_SESSION_SET_SYNC, snapshot),
    close: (id) => ipcRenderer.invoke(IpcChannels.WIN_CLOSE, id),
    closeCurrent: () => ipcRenderer.invoke(IpcChannels.WIN_CLOSE_CURRENT),
    minimize: () => ipcRenderer.invoke(IpcChannels.WIN_MINIMIZE),
    maximize: () => ipcRenderer.invoke(IpcChannels.WIN_MAXIMIZE),
    isMaximized: () => ipcRenderer.invoke(IpcChannels.WIN_IS_MAXIMIZED),
    list: () => ipcRenderer.invoke(IpcChannels.WIN_LIST),
    focus: (id) => ipcRenderer.invoke(IpcChannels.WIN_FOCUS, id),
  },

  extensions: {
    list: () => ipcRenderer.invoke(IpcChannels.EXT_LIST),
    enable: (id) => ipcRenderer.invoke(IpcChannels.EXT_ENABLE, id),
    disable: (id) => ipcRenderer.invoke(IpcChannels.EXT_DISABLE, id),
    install: (path, source) => ipcRenderer.invoke(IpcChannels.EXT_INSTALL, path, source),
    uninstall: (id) => ipcRenderer.invoke(IpcChannels.EXT_UNINSTALL, id),
    catalog: (refresh) => ipcRenderer.invoke(IpcChannels.EXT_CATALOG, refresh),
    directory: () => ipcRenderer.invoke(IpcChannels.EXT_DIRECTORY),
    setLayoutAccess: (id, access) => ipcRenderer.invoke(IpcChannels.EXT_LAYOUT_ACCESS, id, access),
    onChanged: (cb) => {
      const listener = () => cb();
      ipcRenderer.on(IpcChannels.EXT_CHANGED, listener);
      return () => ipcRenderer.removeListener(IpcChannels.EXT_CHANGED, listener);
    },
    configure: (id, key, value) => ipcRenderer.invoke(IpcChannels.EXT_CONFIGURE, id, key, value),
    render: (id, kind, provider, path) => ipcRenderer.invoke(IpcChannels.EXT_RENDER, id, kind, provider, path),
    invokeCommand: (cmd, ...args) => ipcRenderer.invoke(IpcChannels.EXT_INVOKE_COMMAND, cmd, args),
    invokePanel: (id, panel, path) => ipcRenderer.invoke(IpcChannels.EXT_INVOKE_PANEL, id, panel, path),
    getPanels: () => ipcRenderer.invoke(IpcChannels.EXT_GET_PANELS),
    onPanelData: (cb: (data: { panelId: string; extensionId: string; payload: unknown }) => void) => {
      const listener = (_e: IpcRendererEvent, data: { panelId: string; extensionId: string; payload: unknown }) => cb(data);
      ipcRenderer.on(IpcChannels.EXT_PANEL_DATA, listener);
      return () => ipcRenderer.removeListener(IpcChannels.EXT_PANEL_DATA, listener);
    },
  },

  config: {
    get: (k) => ipcRenderer.invoke(IpcChannels.CFG_GET, k),
    set: (k, v) => ipcRenderer.invoke(IpcChannels.CFG_SET, k, v),
    all: () => ipcRenderer.invoke(IpcChannels.CFG_ALL),
    organizer: () => ipcRenderer.invoke(IpcChannels.CFG_ORGANIZER),
    getFolderView: (path) => ipcRenderer.invoke(IpcChannels.CFG_FOLDER_VIEW_GET, path),
    setFolderView: (path, patch, rememberDefault) => ipcRenderer.invoke(IpcChannels.CFG_FOLDER_VIEW_SET, path, patch, rememberDefault),
  },

  // P7 快捷键 (sibling p7-shortcuts)
  shortcuts: {
    getAll: () => ipcRenderer.invoke(IpcChannels.SHORTCUTS_GET_ALL),
    getBindings: () => ipcRenderer.invoke(IpcChannels.SHORTCUTS_GET_BINDINGS),
    setBinding: (commandId, combo) =>
      ipcRenderer.invoke(IpcChannels.SHORTCUTS_SET_BINDING, commandId, combo),
    windowsPreset: (trash, confirmed, style) => ipcRenderer.invoke(IpcChannels.SHORTCUTS_WINDOWS, trash, confirmed, style),
    onChanged: listener => {
      ipcRenderer.on(IpcChannels.SHORTCUTS_CHANGED, listener);
      return () => ipcRenderer.removeListener(IpcChannels.SHORTCUTS_CHANGED, listener);
    },
    resetAll: () => ipcRenderer.invoke(IpcChannels.SHORTCUTS_RESET_ALL),
  },

  // P7 v1 收口:命令执行(供命令面板 Ctrl+Shift+P 调用)
  commands: {
    run: (commandId, args) =>
      ipcRenderer.invoke(IpcChannels.COMMANDS_RUN, commandId, args ?? []),
  },

  events: makeEvents(),

  // 在指定目录打开系统终端(Windows = PowerShell;macOS = Terminal;Linux = 常见终端之一)
  shell: {
    openTerminal: (path) => ipcRenderer.invoke(IpcChannels.SHELL_OPEN_TERMINAL, path),
  },

  // 归档 (压缩 / 解压)
  archive: {
    getExtractCommands: path => ipcRenderer.invoke(IpcChannels.ARCHIVE_EXTRACT_COMMANDS, path),
    invokeExtractCommand: (path, id) => ipcRenderer.invoke(IpcChannels.ARCHIVE_INVOKE_EXTRACT_COMMAND, path, id),
    list: (archivePath: string, password?: string) =>
      ipcRenderer.invoke(IpcChannels.ARCHIVE_LIST, archivePath, password),
    compress: (req: CompressRequest) =>
      ipcRenderer.invoke(IpcChannels.ARCHIVE_COMPRESS, req),
    extract: (req: ExtractRequest) =>
      ipcRenderer.invoke(IpcChannels.ARCHIVE_EXTRACT, req),
    getJob: (jobId: string) => ipcRenderer.invoke(IpcChannels.ARCHIVE_GET_JOB, jobId),
    cancelJob: (jobId: string) =>
      ipcRenderer.invoke(IpcChannels.ARCHIVE_CANCEL_JOB, jobId),
    onJobUpdate: (listener: (progress: ArchiveProgress) => void) => {
      const wrapped = (_e: IpcRendererEvent, payload: ArchiveProgress) => listener(payload);
      ipcRenderer.on(IpcChannels.ARCHIVE_JOB_UPDATE, wrapped);
      return () => ipcRenderer.removeListener(IpcChannels.ARCHIVE_JOB_UPDATE, wrapped);
    },
  },

  // G008: 标签 (文件标记)
  tags: {
    get: (p: string) => ipcRenderer.invoke(IpcChannels.TAGS_GET, p),
    set: (p: string, tags: string[]) => ipcRenderer.invoke(IpcChannels.TAGS_SET, p, tags),
    add: (p: string, tag: string) => ipcRenderer.invoke(IpcChannels.TAGS_ADD, p, tag),
    remove: (p: string, tag: string) => ipcRenderer.invoke(IpcChannels.TAGS_REMOVE, p, tag),
  },
};

contextBridge.exposeInMainWorld('tabula', api);
