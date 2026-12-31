/**
 * IPC 通道常量
 *
 * 命名规范: `<domain>:<action>` 全部小写,冒号分隔。
 * - `fs:*`       文件系统
 * - `tabs:*`     标签
 * - `panes:*`    窗格
 * - `win:*`      窗口
 * - `ext:*`      扩展
 * - `cfg:*`      配置/设置
 * - `app:*`      应用
 * - `splash:*`   P7 启动屏
 * - `update:*`   P7 自动更新
 * - `log:*`      P7 错误日志
 */
export const IpcChannels = {
  TOOLS_RUN: 'tools:run',
  TOOLS_PROGRESS: 'tools:progress',
  // 文件系统
  FS_CHECK_DIRECTORY: 'fs:check-directory',
  FS_LIST_DIR: 'fs:list-dir',
  FS_CANCEL_LIST: 'fs:cancel-list',
  LIBRARY_CHANGED: 'library:changed',
  FS_CHANGED: 'fs:changed',
  FS_READ_WATCH_BATCH: 'fs:read-watch-batch',
  FS_WATCH_DIRECTORY: 'fs:watch-directory',
  FS_UNWATCH_DIRECTORY: 'fs:unwatch-directory',
  FS_DIRECTORY_CHANGED: 'fs:directory-changed',
  TRANSFER_START: 'transfer:start',
  TRANSFER_LIST: 'transfer:list',
  TRANSFER_CONTROL: 'transfer:control',
  TRANSFER_CANCEL: 'transfer:cancel',
  TRANSFER_RETRY: 'transfer:retry',
  TRANSFER_UPDATE: 'transfer:update',
  FS_READ_FILE: 'fs:read-file',
  FS_READ_RTF: 'fs:read-rtf',
  FS_CREATE_FILE: 'fs:create-file',
  FS_WRITE_FILE: 'fs:write-file',
  FS_GET_THUMBNAIL: 'fs:get-thumbnail',
  FS_DELETE: 'fs:delete',
  FS_RENAME: 'fs:rename',
  FS_BATCH_RENAME: 'fs:batch-rename',
  FS_MOVE: 'fs:move',
  FS_COPY: 'fs:copy',
  FS_CREATE_SHORTCUT: 'fs:create-shortcut',
  FS_GROUP_FOLDER: 'fs:group-folder',
  FS_MKDIR: 'fs:mkdir',
  FS_EXISTS: 'fs:exists',
  FS_STAT: 'fs:stat',
  FS_PICK_DIRECTORY: 'fs:pick-directory',
  FS_PICK_FILE: 'fs:pick-file',
  FS_SHOW_IN_FOLDER: 'fs:show-in-folder',
  FS_OPEN_PATH: 'fs:open-path',
  FS_EJECT_DRIVE: 'fs:eject-drive',
  FS_DRIVE_EJECTED: 'fs:drive-ejected',
  FS_LIST_DRIVES: 'fs:list-drives',
  FS_TRASH_LIST: 'fs:trash-list',
  FS_TRASH_RESTORE: 'fs:trash-restore',
  FS_TRASH_EMPTY: 'fs:trash-empty',
  FS_PREVIEW_IMAGE: 'fs:preview-image',
  FS_CANCEL_IMAGE: 'fs:cancel-image',
  FS_PREVIEW_MERGE: 'fs:preview-merge',
  FS_CANCEL_SEARCH: 'fs:cancel-search',
  FS_SEARCH: 'fs:search',
  FS_GET_DIR_SIZE: 'fs:get-dir-size',
  FS_CANCEL_DIR_SIZE: 'fs:cancel-dir-size',
  // 事件: 主进程 → 渲染端
  FS_DIR_SIZE_PROGRESS: 'fs:dir-size-progress',
  FS_WRITE_CLIPBOARD: 'fs:write-clipboard',
  FS_READ_FILE_CLIPBOARD: 'fs:read-file-clipboard',
  FS_WRITE_FILE_CLIPBOARD: 'fs:write-file-clipboard',
  FS_CLEAR_FILE_CLIPBOARD: 'fs:clear-file-clipboard',
  FS_OPEN_WITH_DIALOG: 'fs:open-with-dialog',
  FS_ARCHIVE_APPLICATIONS: 'fs:archive-applications',
  FS_OPEN_WITH_ARCHIVE_APPLICATION: 'fs:open-with-archive-application',
  FS_OPEN_WITH_ARCHIVE_ERROR: 'fs:open-with-archive-error',
  FS_SAVE_DIALOG: 'fs:save-dialog',
  FS_SET_PERMISSIONS: 'fs:set-permissions',
  FS_CREATE_SYMLINK: 'fs:create-symlink',
  FS_CHECKSUM: 'fs:checksum',
  // G018: 启动一次系统原生拖拽(把文件作为文件而非路径文本拖出到外部 app)
  // 渲染端在 dragstart 中立即发送请求，拖拽结束或失败后返回结果。
  FS_START_DRAG: 'fs:start-drag',
  FS_START_DRAG_RESULT: 'fs:start-drag-result',
  FS_PEER_DRAG: 'fs:peer-drag',
  FS_PREPARE_DRAG_ICON: 'fs:prepare-drag-icon',

  // 标签
  LAYOUT_REQUEST: 'layout:request',
  LAYOUT_RESPONSE: 'layout:response',
  TABS_OPEN: 'tabs:open',
  TABS_CLOSE: 'tabs:close',
  TABS_ACTIVATE: 'tabs:activate',
  TABS_MOVE: 'tabs:move',
  TABS_LIST: 'tabs:list',

  // 窗格
  PANES_SPLIT: 'panes:split',
  PANES_MERGE: 'panes:merge',
  PANES_FOCUS: 'panes:focus',
  PANES_LAYOUT_GET: 'panes:layout-get',
  PANES_LAYOUT_SET: 'panes:layout-set',

  // 窗口
  WIN_EXTERNAL_READY: 'win:external-ready',
  WIN_EXTERNAL_TAKE: 'win:external-take',
  WIN_EXPLORER_MENU: 'win:explorer-menu',
  WIN_FOLDER_DEFAULT: 'win:folder-default',
  WIN_OPEN: 'win:open',
  WIN_OPEN_WITH_TAB: 'win:open-with-tab',   // P2 v2:拖出 tab 到新窗口
  WIN_GET_BOOT_PATH: 'win:get-boot-path',   // P2 v2:新窗口启动时询问初始路径
  WIN_SESSION_GET: 'win:session-get',
  WIN_SESSION_SET: 'win:session-set',
  WIN_SESSION_SET_SYNC: 'win:session-set-sync',
  WIN_CLOSE: 'win:close',
  WIN_CLOSE_CURRENT: 'win:close-current',
  WIN_MINIMIZE: 'win:minimize',
  WIN_MAXIMIZE: 'win:maximize',
  WIN_IS_MAXIMIZED: 'win:is-maximized',
  WIN_LIST: 'win:list',
  WIN_FOCUS: 'win:focus',

  // 扩展
  EXT_LIST: 'ext:list',
  EXT_ENABLE: 'ext:enable',
  EXT_DISABLE: 'ext:disable',
  EXT_INSTALL: 'ext:install',
  EXT_UNINSTALL: 'ext:uninstall',
  EXT_CATALOG: 'ext:catalog',
  EXT_DIRECTORY: 'ext:directory',
  EXT_LAYOUT_ACCESS: 'ext:layout-access',
  EXT_CHANGED: 'ext:changed',
  EXT_CONFIGURE: 'ext:configure',
  EXT_RENDER: 'ext:render',
  EXT_INVOKE_COMMAND: 'ext:invoke-command',
  EXT_INVOKE_PANEL: 'ext:invoke-panel',
  EXT_GET_PANELS: 'ext:get-panels',
  // 主进程 → renderer 的 ext-host 推送(panel 数据等)
  EXT_PANEL_DATA: 'ext:panel-data',

  // 配置
  CFG_GET: 'cfg:get',
  CFG_SET: 'cfg:set',
  CFG_ALL: 'cfg:all',
  CFG_ORGANIZER: 'cfg:organizer',
  CFG_FOLDER_VIEW_GET: 'cfg:folder-view-get',
  CFG_FOLDER_VIEW_SET: 'cfg:folder-view-set',

  // 快捷键 (P7 v1)
  SHORTCUTS_GET_ALL: 'shortcuts:get-all',
  SHORTCUTS_GET_BINDINGS: 'shortcuts:get-bindings',
  SHORTCUTS_SET_BINDING: 'shortcuts:set-binding',
  SHORTCUTS_WINDOWS: 'shortcuts:windows',
  SHORTCUTS_CHANGED: 'shortcuts:changed',
  SHORTCUTS_RESET_ALL: 'shortcuts:reset-all',

  // 命令执行 (P7 v1 收口)
  COMMANDS_RUN: 'commands:run',
  // 主进程 → 渲染端:通知渲染端执行指定命令(用于命令面板 / 跨进程派发)
  COMMANDS_RUN_COMMAND: 'commands:run-command',

  // 应用
  APP_READY: 'app:ready',
  APP_VERSION: 'app:version',
  APP_OPEN_DEVTOOLS: 'app:open-devtools',
  APP_RELOAD: 'app:reload',

  // Shell:打开系统终端(在指定目录)
  SHELL_OPEN_TERMINAL: 'shell:open-terminal',

  // 平台检测
  PLATFORM_GET: 'platform:get',
  PLATFORM_DEFAULT_ROOT: 'platform:default-root',
  PLATFORM_SPECIAL_PATHS: 'platform:special-paths',

  // 性能埋点 (P7 v1)
  PERF_REPORT: 'perf:report',            // 渲染端 → 主进程上报埋点
  PERF_SNAPSHOT: 'perf:snapshot',        // 主进程 → 渲染端拉取当前快照
  PERF_MEMORY_SAMPLE: 'perf:memory-sample', // 主进程推 → 渲染端(10s 周期)
  PERF_STARTUP_TIMES: 'perf:startup-times', // 渲染端拉取启动阶段耗时

  // P7 启动屏
  SPLASH_READY: 'splash:ready',              // 渲染端通知主进程: 我可以显示了
  SPLASH_PROGRESS: 'splash:progress',        // 主进程 → 渲染端: 进度 0-100 + 标签
  SPLASH_MESSAGE: 'splash:message',          // 主进程 → 渲染端: 状态文本

  // P7 自动更新
  UPDATE_CHECK: 'update:check',              // 触发一次更新检查
  UPDATE_SET_AUTOMATIC: 'update:set-automatic',
  UPDATE_DOWNLOAD: 'update:download',        // 触发下载(已发现新版本时)
  UPDATE_INSTALL: 'update:install',          // 退出并安装(已下载完成时)
  UPDATE_GET_STATUS: 'update:get-status',    // 取当前状态
  // 事件: 主进程 → 渲染端
  UPDATE_AVAILABLE: 'update:available',      // 推: { version, releaseDate, releaseNotes? }
  UPDATE_NOT_AVAILABLE: 'update:not-available',
  UPDATE_DOWNLOAD_PROGRESS: 'update:download-progress',  // { percent, transferred, total }
  UPDATE_DOWNLOADED: 'update:downloaded',    // 推: { version }
  UPDATE_ERROR: 'update:error',              // 推: { message }

  // P7 错误日志
  LOG_GET_PATHS: 'log:get-paths',            // → { main, renderer, dir }
  LOG_GET_LINES: 'log:get-lines',            // 读最近 N 行(渲染端做"近期错误"展示)
  // 事件: 主进程 → 渲染端
  LOG_ENTRY: 'log:entry',                    // 推: { level, message, source: 'main'|'renderer', timestamp }

  // 归档 (压缩 / 解压)
  ARCHIVE_LIST: 'archive:list',              // 列归档内 entry → ArchiveInfo
  ARCHIVE_EXTRACT_COMMANDS: 'archive:extract-commands',
  ARCHIVE_INVOKE_EXTRACT_COMMAND: 'archive:invoke-extract-command',
  ARCHIVE_COMPRESS: 'archive:compress',      // 启动压缩任务 → { jobId }
  ARCHIVE_EXTRACT: 'archive:extract',        // 启动解压任务 → { jobId }
  ARCHIVE_GET_JOB: 'archive:get-job',        // 拉取任务当前状态
  ARCHIVE_CANCEL_JOB: 'archive:cancel-job',  // 取消任务
  // 事件: 主进程 → 渲染端
  ARCHIVE_JOB_UPDATE: 'archive:job-update',  // 推: ArchiveProgress

  // 标签 (文件标记,G008)
  TAGS_GET: 'tags:get',          // 取某路径的标签列表
  TAGS_SET: 'tags:set',          // 覆盖设置整组标签
  TAGS_ADD: 'tags:add',          // 添加单个标签(去重)
  TAGS_REMOVE: 'tags:remove',    // 移除单个标签

  // 撤销/重做 (G012)
  UNDO_UNDO: 'undo:undo',             // 弹栈 → undo
  UNDO_REDO: 'undo:redo',             // 弹 redo 栈 → redo
  UNDO_GET_STACK: 'undo:get-stack',   // 拉取两栈快照(给 UI 展示)
} as const;

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels];
