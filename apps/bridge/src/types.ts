/**
 * 跨进程共享类型
 * 任何在主进程和渲染进程之间传递的对象都从这里导出。
 */

// =================== 文件系统 ===================

/** Directories are returned to the originating pane. Only files are launched by the OS. */
export type OpenPathResult = { kind: 'directory'; path: string } | { kind: 'file' };

export interface ImagePreview {
  bytes: Uint8Array;
  width?: number;
  height?: number;
  scaled: boolean;
}

export interface DirectoryWatchEvent { paneId: string; path: string; token: string; names?: string[]; error?: string }

export interface FsEntry {
  fileId?: string;
  cloudState?: 'online' | 'local';
  isHidden?: boolean;
  isSystem?: boolean;
  customIcon?: string;
  name: string;
  path: string;
  isDirectory: boolean;
  isFile: boolean;
  isSymlink: boolean;
  size: number;
  mtime: number;     // ms since epoch
  atime: number;
  ctime: number;
  birthtime: number;
  ext: string;       // 包含点,小写,目录为空字符串
  /**
   * POSIX 权限位(只读 owner)。Windows 上 fs.stat 不可用,值为 0。
   * 锁定判断: `(mode & 0o200) === 0` 表示文件对 owner 只读。
   * 注:必须用 owner-write 位(0o200),不能用 read 位(0o400);
   * 在 Windows 上 fs.chmod 0o444 → 100444,fs.chmod 0o644 → 100666,
   * 两种 mode 都含 0o400 位,无法区分。
   */
  mode: number;
}

export interface ListDirResult {
  path: string;
  entries: FsEntry[];
  total: number;
  /** Only tagged entries in this directory. Omitted if the tag store was unavailable. */
  tagsByPath?: Record<string, string[]>;
}

/** G010: 设置只读/可写状态，保留其他权限位。 */
export interface FsSetPermissionsRequest {
  path: string;
  readonly: boolean;
}

/** G011: 创建符号链接/快捷方式。Windows 上对目录走 junction,对文件走 file symlink。 */
export interface FsCreateSymlinkRequest {
  /** 源(被链接)路径 */
  target: string;
  /** 新建链接的目标路径 */
  linkPath: string;
}

/** G015: 计算文件哈希 (sha256/sha1/md5)。流式 createHash,适合大文件。 */
export interface FsChecksumRequest {
  /** 目标文件绝对路径 */
  path: string;
  /** 哈希算法;默认 sha256 */
  algorithm?: 'sha256' | 'sha1' | 'md5';
}

/** G015: 哈希结果 (hex) */
export interface FsChecksumResult {
  path: string;
  algorithm: string;
  /** hex-encoded hash */
  hash: string;
  /** 文件大小(字节) */
  size: number;
  /** 计算耗时(ms) */
  durationMs: number;
}

export type FsErrorCode =
  | 'ENOENT'
  | 'EACCES'
  | 'EPERM'
  | 'EEXIST'
  | 'ENOTDIR'
  | 'EISDIR'
  | 'EBUSY'
  | 'ABORT_ERR'
  | 'UNKNOWN';

/** A read-only snapshot taken when an operation failed, never a process handle. */
export interface FileLockInfo {
  path: string;
  owners: { pid: number; name: string }[];
}

export interface FsError {
  code: FsErrorCode;
  message: string;
  path?: string;
  lock?: FileLockInfo;
}

export interface MergeCollision {
  sourcePath: string;
  sourceName: string;
  destPath: string;
  destDir: string;
  destName: string;
  isDirectory: boolean;
  sourceIsDirectory: boolean;
  sourceSize: number;
  destSize: number;
  sourceMtime: number;
  destMtime: number;
  special?: boolean;
}

export interface FolderPreview {
  mergeRemoved: number;
  added: number;
  replaced: number;
  removed: number;
  version: string;
  additions: { source: string; dest: string; overwrite: boolean }[];
  conflicts: MergeCollision[];
  directories: string[];
}

export interface FolderReview {
  source: string;
  destination: string;
  version: string;
  merge: boolean;
}

export interface MoveOrCopyRequest {
  expectedSources?: SearchVersion[];
  folderReviews?: FolderReview[];
  sources: string[];
  destination: string;
  overwrite?: boolean;
  /** Per-source conflict decisions when a batch mixes overwrite and keep-both. */
  overwrites?: boolean[];
  /**
   * 可选:与 sources 一一对应的完整目标路径(用于在粘贴到同目录时
   * 显式指定 `- 副本` 后缀的新名)。
   *
   * 提供时,主进程用 `destinations[i]` 而不是默认的
   * `join(destination, basename(sources[i]))`,这样可避免:
   * - 同目录复制时 src===dest → fs.cp EINVAL
   * - 同目录移动时的 noop 误判
   *
   * 缺省或长度不足时,该下标回退到默认行为,保持向后兼容。
   */
  destinations?: string[];
  /** Clipboard generation to clear after a successful cut, if still current. */
  clipboardSequence?: number;
}

export interface FileTransferJob {
  retryOf?: string;
  retriedAs?: string;
  id: string;
  mode: 'copy' | 'move';
  source?: string;
  destination?: string;
  queuePosition?: number;
  failures?: { path: string; message: string }[];
  lock?: FileLockInfo;
  rollback?: 'none' | 'complete' | 'incomplete';
  verified?: boolean;
  status: 'interrupted' | 'resumed' | 'queued' | 'running' | 'pausing' | 'paused' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  totalItems: number;
  completedItems: number;
  totalBytes: number | null;
  completedBytes: number;
  currentPath: string | null;
  bytesPerSecond: number | null;
  remainingSeconds: number | null;
  error: string | null;
  warning: string | null;
}

export interface NativeFileClipboard {
  paths: string[];
  mode: 'copy' | 'cut';
  sequence: number;
}

/** 回收站条目 (P3) */
export interface TrashEntry {
  /** 回收站中的物理路径(唯一标识) */
  itemPath: string;
  /** 原始路径(可能为 null 表示无法解析) */
  originalPath: string | null;
  /** 文件名(从 originalPath 或 itemPath 解析) */
  name: string;
  /** 删除时间戳(ms since epoch;0 表示未知) */
  deletedTime: number;
  /** 文件大小(字节) */
  size: number;
  /** 是否为文件夹 */
  isDirectory: boolean;
}

export interface DeleteItem {
  path: string;
  lock?: FileLockInfo;
  status: 'success' | 'failed' | 'skipped' | 'notRun';
  reason?: string;
  /** Keep the recycle identifier for retry, and show the intended/verified paths separately. */
  originalPath?: string;
  restoredPath?: string;
  restoreDirectory?: string;
}
export type DeleteResult = Result<void> & { items?: DeleteItem[] };

export interface TrashListResult {
  entries: TrashEntry[];
  total: number;
}

/** Windows returns the post-operation snapshot even after a partial failure. */
export type TrashEmptyResult = Result<void> & { snapshot?: TrashListResult };
export type TrashRestoreResult = Result<void | { restoredPath: string }>;

/** P4 v1: 递归搜索请求参数 */
export interface SearchRequest {
  continuation?: string;
  roots?: string[];
  indexed?: boolean;
  refreshIndex?: boolean;
  allDepths?: boolean;
  visibility?: { showHidden: boolean; showDotFiles?: boolean; showSystem?: boolean };
  /** 搜索根目录 */
  path: string;
  /** 搜索关键词(模糊匹配) */
  query: string;
  /** 最大返回条数 */
  maxResults: number;
  /** 文件类型过滤(可选) */
  fileType?: FileTypeFilter;
  /** 递归深度限制(默认 3) */
  maxDepth?: number;
  minSize?: number;
  maxSize?: number;
  modifiedAfter?: number;
  modifiedBefore?: number;
}

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  rootPath: string;
  fileType: FileTypeFilter;
  minSize?: number;
  maxSize?: number;
  modifiedAfter?: number;
  modifiedBefore?: number;
  modifiedWithinDays?: number;
}

/** P4 v1: 文件类型过滤 */
export type FileTypeFilter = 'all' | 'image' | 'document' | 'code' | 'archive';

/** P4 v1: 搜索结果条目 */
export type SearchVersion = Pick<SearchHit, 'path' | 'fileId' | 'size' | 'mtime' | 'isDirectory'>;
export interface SearchHit {
  fileId?: string;
  root?: string;
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: number;
  /** 匹配分数(越高越相关) */
  score: number;
  /** 匹配类型: exact=精确, prefix=前缀, substring=子串, fuzzy=模糊 */
  matchType: 'exact' | 'prefix' | 'substring' | 'fuzzy';
}

/** P4 v1: 搜索结果 */
export interface SearchCoverage {
  roots?: { path: string; scanned: number; state: 'pending' | 'partial' | 'complete' | 'unreadable' }[];
  indexedAt?: number;
  scanned: number;
  depthLimited: number;
  unreadable: number;
  hidden: number;
  links: number;
  skippedPaths: string[];
  hitLimit: boolean;
  scanLimit: boolean;
  cancelled: boolean;
}

export interface SearchResult {
  /** Opaque, single-use cursor for the next page in the same window. */
  continuation?: string;
  coverage?: SearchCoverage;
  entries: SearchHit[];
  total: number;
  /** 搜索用时(ms) */
  elapsedMs: number;
  /** 是否被截断 */
  truncated: boolean;
}

/** 目录大小统计结果 */
export interface DirSizeResult {
  /** 字节 */
  size: number;
  /** 文件数 */
  fileCount: number;
  /** 目录数 */
  dirCount: number;
  /** 计算耗时(ms) */
  elapsedMs: number;
}

/** G016: 异步目录大小进度事件(主进程 → 渲染端) */
export interface DirSizeProgress {
  /** 唯一 jobId(由 startDirSize 返回) */
  jobId: string;
  /** 被扫描的根路径 */
  path: string;
  /** 已统计的 entry 数(文件 + 目录) */
  processedEntries: number;
  /** 已统计的字节数 */
  totalBytes: number;
  /** 是否被取消 */
  cancelled: boolean;
  /** 是否完成(true = 不再有后续事件) */
  done: boolean;
  /** 错误信息(done=true && error != null 时) */
  error?: string;
}

/** 驱动器 / 盘符 (P5: 侧边栏「此电脑」section) */
export interface DriveInfo {
  /** 挂载点,Windows 下形如 `C:\\` / `D:\\`;POSIX 下形如 `/` */
  mount: string;
  /** 盘符/卷标(人类可读) */
  label: string;
  /** 字节;0 = 未知 */
  totalBytes: number;
  /** 字节;0 = 未知 */
  freeBytes: number;
  type: 'fixed' | 'removable' | 'network' | 'cdrom' | 'unknown';
  /** 文件系统类型(可选项,Mac/Linux 才有;Windows 留空) */
  fsType?: string;
}

// =================== 标签 ===================

export type TabType = 'folder' | 'preview' | 'plugin-view';

export interface Tab {
  resultQuery?: { url: string; request: SearchRequest; queriedAt: number };
  id: string;
  type: TabType;
  path?: string;             // folder 类型
  pluginId?: string;         // plugin-view 类型
  viewType?: string;
  viewState?: Record<string, unknown>;
  title: string;
  icon?: string;
  pinned: boolean;
  closable: boolean;
  history: string[];
  historyIndex: number;
  dirty?: boolean;
}

// =================== 窗格布局 ===================

export type LayoutNode =
  | {
      type: 'split';
      /** P2 v2: 唯一 id,用于 split-handle 拖动时定位节点做 setSplitSizes。
       *  旧版 (P0/P1 早期) 持久化数据可能没有 id,hydrate 时用 makeSplitId() 回填。 */
      id?: string;
      dir: 'horizontal' | 'vertical';
      sizes: number[];   // 0-100, 比例
      children: LayoutNode[];
    }
  | {
      type: 'pane';
      id: string;
      tabs: Tab[];
      activeTabId: string | null;
    };

export interface WindowSessionSnapshot {
  rootLayout: LayoutNode;
  activePaneId: string;
  selections?: Record<string, { path: string; paths: string[]; cursorPath: string | null }>;
}
export interface SavedWindowSession { id: string; snapshot: WindowSessionSnapshot }

export type SplitDirection = 'horizontal' | 'vertical';

export interface PaneState {
  id: string;
  active: boolean;
  bounds?: { x: number; y: number; width: number; height: number };
}

// =================== 窗口 ===================

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface AppWindowState {
  id: string;
  bounds: WindowBounds;
  maximized: boolean;
  rootLayout: LayoutNode;
  activePaneId: string;
}

/** P2 v2: 拖出 tab 到新窗口时的入参 */
export interface OpenWithTabRequest {
  initialPath: string;
  title?: string;
}

// =================== 扩展 ===================

export type LayoutAccess = 'ask' | 'allow' | 'deny';
export interface ExtensionPreference {
  id: string;
  version: string;
  enabled: boolean;
  denyLayout: boolean;
  store: boolean;
}

export interface ExtensionManifest {
  layoutAccess?: LayoutAccess;
  fromStore?: boolean;
  activationError?: string;
  permissions?: 'layout'[];
  id: string;
  name: string;
  displayName: string;
  version: string;
  description?: string;
  publisher?: string;
  main: string;
  engines: { app: string };
  activationEvents: string[];
  configurationValues?: ExtensionValues;
  contributes: ExtensionContributions;
  path: string;          // 本地路径
  enabled: boolean;
  builtin: boolean;
}

export type StoreExtension = Pick<ExtensionManifest, 'id' | 'displayName' | 'version' | 'description' | 'permissions' | 'publisher'> & {
  remote: boolean;
  update?: boolean;
};

/** 运行时扩展面板(注册到侧边栏) */
export interface ExtensionPanel {
  id: string;
  extensionId: string;
  title: string;
  icon?: string;
  location: 'left' | 'right' | 'bottom';
}

export interface ExtensionSetting {
  type: 'boolean' | 'string' | 'number';
  title?: string;
  description?: string;
  default?: string | boolean | number;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
}
export type ExtensionValues = Record<string, string | boolean | number>;
export interface ExtensionContributions {
  configuration?: { title?: string; properties: Record<string, ExtensionSetting> };
  commands?: CommandContribution[];
  panels?: PanelContribution[];
  previewers?: PreviewerContribution[];
  views?: ViewContribution[];
  themes?: ThemeContribution[];
  keybindings?: KeybindingContribution[];
}

export interface CommandContribution {
  command: string;
  title: string;
  category?: string;
  icon?: string;
  when?: string;
}

export interface PanelContribution {
  id: string;
  title: string;
  icon?: string;
  location: 'left' | 'right' | 'bottom';
  when?: string;
}

export interface PreviewerContribution {
  id: string;
  scheme?: string;
  extension?: string;
  mimeType?: string;
  priority?: number;
}

export interface ViewContribution {
  id: string;
  name: string;
  when?: string;
}

export interface ThemeContribution {
  id: string;
  label: string;
  type: 'light' | 'dark' | 'hc';
  colors?: Record<string,string>;
}

export interface KeybindingContribution {
  command: string;
  key: string;
  when?: string;
  mac?: string;
  win?: string;
  linux?: string;
}

// =================== 配置 ===================

export interface FolderViewSettings {
  iconSize?: number;
  viewMode?: 'list' | 'grid' | 'details' | 'columns' | 'gallery';
  sortBy?: 'name' | 'size' | 'mtime' | 'type';
  sortDir?: 'asc' | 'desc' | null;
  columnWidths?: Partial<Record<'size' | 'mtime' | 'type', number>>;
  visibleColumns?: Partial<Record<'size' | 'mtime' | 'type', boolean>>;
}

export type SmartCollection = { id: string; name: string } & (
  | { kind: 'tag'; tag: string }
  | { kind: 'recent'; roots: string[]; extension: string; days: number }
);
export interface NamedWorkspace { id: string; name: string; snapshot: WindowSessionSnapshot }
export type SidebarLocation = 'home' | 'desktop' | 'downloads' | 'documents' | 'pictures' | 'music' | 'videos';
export type SidebarGroup = 'locations' | 'favorites' | 'drives' | 'organizer' | 'extensions' | 'history';
export interface SidebarPreferences {
  locations?: SidebarLocation[];
  expanded?: Partial<Record<SidebarGroup, boolean>>;
}

export type FolderDefaultAction = 'offer' | 'status' | 'enable' | 'restore';
export type FolderDefaultState = 'enabled' | 'disabled' | 'unavailable';

export interface AppConfig {
  folderDefaultPromptSeen?: boolean;
  sidebarPreferences?: SidebarPreferences;
  fileShelf?: import('./tools').ShelfReference[];
  smartCollections?: SmartCollection[];
  namedWorkspaces?: NamedWorkspace[];
  pinyinJump?: boolean;
  recentFiles?: string[];
  favorites?: { id: string; path: string; label: string; addedAt: number }[];
  pinnedFiles?: string[];
  recordRecent?: boolean;
  searchRoots?: string[];
  folderViews?: Record<string, FolderViewSettings>;
  sidebarWidth?: number;
  savedSearches?: SavedSearch[];
  windowSessionsV1?: SavedWindowSession[];
  thumbnailSize?: number;
  theme: 'light' | 'dark' | 'system';
  accentColor?: string;
  language: 'zh-CN' | 'en-US' | string;
  showHidden: boolean;
  showSystem?: boolean;
  showDotFiles?: boolean;
  showExtensions: boolean;
  defaultView: 'list' | 'grid' | 'details' | 'columns' | 'gallery';
  sortBy: 'name' | 'size' | 'mtime' | 'type';
  sortDir: 'asc' | 'desc' | null;
  confirmDelete: boolean;
  openInNewTab: boolean;
  extensionsDir: string;
  extensionSettings?: {id:string; values:ExtensionValues}[];
  extensionTheme?: string;
  extensionPreferences?: ExtensionPreference[];
}

// =================== 快捷键 (P7 v1) ===================

/** 规范化后的键组合。用于 IPC 跨进程传递 + 持久化。 */
export interface KeyCombo {
  /** 主键的小写名称(`p` / `f5` / `arrowup` / `delete` / `enter` / `escape` 等) */
  key: string;
  /** Ctrl 修饰键(Windows/Linux 下等价于 Meta) */
  ctrl: boolean;
  /** Alt / Option 修饰键 */
  alt: boolean;
  /** Shift 修饰键 */
  shift: boolean;
  /** Meta 修饰键(macOS 的 Cmd;Windows/Linux 下与 Ctrl 重合,作为补充信息) */
  meta: boolean;
}

/** 可自定义的命令元信息。 */
export interface CommandSpec {
  extensionId?: string;
  /** 命令 id,如 `file.open` */
  id: string;
  /** 显示名,如「打开选中项」 */
  title: string;
  /** 分类,如「文件 / 标签 / 窗格 / 视图 / 设置」,用于在设置页分组 */
  category: string;
  /** 默认键组合(由主进程内置,不可改) */
  defaultCombo: KeyCombo | null;
  /** 描述(可选) */
  description?: string;
  /** 是否为系统保留命令(返回 null 即不可改) */
  reserved: boolean;
}

/** 当前生效绑定(commandId → combo;用户未改时即 defaultCombo) */
export interface ShortcutBinding {
  commandId: string;
  /** 当前生效组合(null 表示未绑定) */
  combo: KeyCombo | null;
  /** 是否为用户自定义(否则是默认值) */
  customized: boolean;
}

/** 冲突信息:setBinding 失败时返回 */
export interface ShortcutConflict {
  /** 想绑定的 commandId */
  commandId: string;
  /** 尝试使用的组合 */
  combo: KeyCombo;
  /** 已被哪个命令占用 */
  conflictingCommandId: string;
  /** 已被占用命令的标题(给 UI 直接显示) */
  conflictingTitle: string;
}

/** 跨进程快捷键错误码(扩展 FsErrorCode) */
export type ShortcutErrorCode =
  | 'UNKNOWN_COMMAND'
  | 'RESERVED_COMMAND'
  | 'RESERVED_COMBO'
  | 'CONFLICT'
  | 'INVALID_COMBO'
  | 'UNKNOWN';

export interface ShortcutError {
  code: ShortcutErrorCode;
  message: string;
  conflict?: ShortcutConflict;
}

/** setBinding 的返回:成功 ok,失败时携带冲突/错误码 */
export type SetBindingResult =
  | { ok: true; data: { commandId: string; combo: KeyCombo | null } }
  | { ok: false; error: ShortcutError };


// =================== 命令执行 (P7 v1 收口) ===================

/** P7 v1 收口:运行一条内置命令 */
export interface RunCommandInput {
  /** 命令 id(如 `file.open`) */
  commandId: string;
  /** 透传给命令的可选参数(预留,目前内置命令不消费) */
  args?: unknown[];
}

/** 运行结果。命令不存在 / 已被用户禁用时返回 ok=false + 错误码 */
export type RunCommandErrorCode = 'UNKNOWN_COMMAND' | 'UNKNOWN';

export interface RunCommandError {
  code: RunCommandErrorCode;
  message: string;
}

export type RunCommandResult =
  | { ok: true; data: { commandId: string } }
  | { ok: false; error: RunCommandError };


// =================== IPC 响应包装 ===================

/**
 * 通用 IPC Result 包装。error 域开放为 E,默认 FsError 保持向后兼容。
 * 新 domain 可写 `Result<T, MyError>` 等。
 */
export type Result<T, E = FsError> = { ok: true; data: T } | { ok: false; error: E };

/** 缩略图结果(主进程 → 渲染端) */
export interface ThumbnailResult {
  /** base64 data URL(已 resize 到 ~128px,可直接 `<img src=...>`) */
  dataUrl: string;
  /** 输出 mime,通常是 image/jpeg */
  mime: string;
  /** 原图尺寸(像素) */
  width: number;
  height: number;
  /** 缩略图尺寸(像素) */
  thumbWidth: number;
  thumbHeight: number;
  /** 文件 mtime(用于渲染端缓存失效判定) */
  mtime: number;
  /** 文件大小(字节) */
  size: number;
}

// =================== 性能埋点 (P7 v1) ===================

/** 一条埋点(渲染端 → 主进程) */
export interface PerfEvent {
  /** 阶段:startup / first-paint / list-render / scroll / ipc-call */
  phase: 'startup' | 'first-paint' | 'list-render' | 'scroll' | 'ipc-call' | 'app';
  /** 子事件名,例如 `fs:list-dir`、`pane-render` */
  name: string;
  /** 耗时 ms(可选) */
  durationMs?: number;
  /** 附加 metadata(条目数、错误码等) */
  meta?: Record<string, string | number | boolean>;
  /** 上报时间戳(ms since epoch) */
  ts: number;
}

/** 启动阶段计时(主进程记录,渲染进程拉取) */
export interface StartupTimings {
  /** app.whenReady 触发时刻(ms since process start 相对值) */
  whenReadyMs: number;
  /** 主窗口创建完成(ready-to-show 触发)时刻 */
  windowReadyMs: number;
  /** 扩展宿主初始化完成 */
  extHostReadyMs: number;
  /** 渲染端首屏 paint 完成 */
  firstPaintMs: number;
  /** 进程启动 → 首屏可交互总耗时(估算) */
  totalMs: number;
}

/** 进程内存快照(主进程采样) */
export interface MemorySample {
  /** 采样时间戳 */
  ts: number;
  /** 主进程 rss(MB) */
  mainRss: number;
  /** 主进程 heapUsed(MB) */
  mainHeapUsed: number;
  /** 渲染进程 rss(MB),如可取(Windows 任务管理器值近似) */
  rendererRss: number;
  /** 渲染进程 heapUsed(MB) */
  rendererHeapUsed: number;
}

/** 性能报告(主进程聚合) */
export interface PerfReport {
  startup: StartupTimings;
  /** 最近 200 条埋点 */
  events: PerfEvent[];
  /** 最近 200 条内存采样 */
  memory: MemorySample[];
  /** 累计 IPC 调用次数(按 channel) */
  ipcCallCount: Record<string, number>;
}

// =================== P7 启动屏 ===================

/** 启动屏对外的状态消息(主进程 → 渲染端 splash) */
export interface SplashStatus {
  /** 0-100,undefined 表示未知(纯 indeterminate spinner) */
  progress?: number;
  /** 当前阶段的标签,如"正在加载扩展…" */
  message: string;
}

// =================== P7 自动更新 ===================

export type UpdateChannelState =
  | 'idle'           // 初始
  | 'checking'       // 正在检查
  | 'available'      // 发现了新版本
  | 'not-available'  // 检查完成,没有新版本
  | 'downloading'    // 正在下载
  | 'downloaded'     // 下载完成,等待用户重启安装
  | 'installing'     // 用户已点"立即更新",正在退出
  | 'error'          // 出错
  | 'disabled';      // 当前环境(开发模式 / 平台不支持)下不检查

export interface UpdateInfo {
  version: string;
  releaseDate?: string;
  releaseNotes?: string;
}

export interface UpdateStatus {
  automatic?: boolean;
  state: UpdateChannelState;
  channel: 'latest' | 'preview';
  currentVersion: string;
  available?: UpdateInfo;
  /** 0-100 */
  progress?: number;
  transfer?: DownloadProgress;
  /** 错误信息(state === 'error' 时) */
  error?: string;
  /** 是否为开发模式(dev / unpackaged 走 disabled 状态) */
  devMode: boolean;
  /** 平台是否支持自动更新(macOS 需签名、Linux AppImage 才支持,Windows 全支持) */
  supported: boolean;
}

export interface DownloadProgress {
  percent: number;        // 0-100
  transferred: number;    // 字节
  total: number;          // 字节
  bytesPerSecond: number;
}

// =================== P7 错误日志 ===================

export interface LogPaths {
  /** 日志目录绝对路径(<userData>/logs) */
  dir: string;
  /** 主进程日志文件 */
  main: string;
  /** 渲染进程日志文件 */
  renderer: string;
}

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogEntry {
  level: LogLevel;
  message: string;
  /** 'main' or 'renderer' */
  source: 'main' | 'renderer';
  /** ms since epoch */
  timestamp: number;
}

// =================== Tags (文件标记,G008) ===================

/** 完整 tags 状态(path → string[])。 */
export type TagsState = Record<string, string[]>;

// =================== Undo / Redo (G012) ===================

/** UndoOperation 的对外展示形态(IPC 跨进程用,不暴露 do/undo 闭包)。 */
export interface UndoOperationInfo {
  /** 唯一 id(UUID-like) */
  id: string;
  /** 人类可读描述,例如 "Delete 3 files" */
  label: string;
  /** 入栈时间(ms since epoch) */
  timestamp: number;
}

/** undo/redo 两栈快照(IPC 返回) */
export interface UndoStackSnapshot {
  undo: UndoOperationInfo[];
  redo: UndoOperationInfo[];
}

// =================== Archive (压缩 / 解压) ===================

/** 已检测到、可打开指定压缩文件的本机应用。 */
export interface ArchiveApplication { id: string; name: string }
export type ArchiveApplicationOpenResult = { method: 'application' | 'system-chooser' };
/** An enabled extraction action in an installed Windows shell extension. */
export interface ArchiveExtractCommand { id: string; tool: string; label: string }

/** 当前支持的归档格式 (v1: 仅 zip) */
export type ArchiveFormat = 'zip' | 'tar' | 'tgz' | '7z' | 'rar' | 'bz2';

/** 归档中的一个 entry */
export interface ArchiveEntry {
  encrypted?: boolean;
  /** entry 在归档内的路径(用 / 分隔) */
  path: string;
  /** 原始字节数(目录为 0) */
  size: number;
  /** 压缩后字节数 */
  compressedSize: number;
  /** 是否为目录 */
  isDirectory: boolean;
  /** 可选 CRC32(部分 entry 没有,例如目录) */
  crc32?: number;
}

/** `archive:list` 的返回 */
export interface ArchiveInfo {
  format: ArchiveFormat;
  totalEntries: number;
  /** 所有 entry 解压后总字节数 */
  totalSize: number;
  /** 归档自身字节数(可与 totalSize 对比压缩率) */
  totalCompressedSize: number;
  entries: ArchiveEntry[];
}

/** `archive:compress` 的入参 */
export interface CompressRequest {
  /** 要压缩的文件 / 文件夹路径列表(支持混传) */
  sources: string[];
  /** 输出的 .zip 绝对路径 */
  destination: string;
  /** 0-9;默认 6;0 = 不压缩 (store) */
  level?: number;
  /** 触发压缩的 paneId(用于完成后自动刷新该 pane);可选 */
  sourcePaneId?: string;
}

/** `archive:extract` 的入参 */
export interface ExtractRequest {
  password?: string;
  /** 归档文件绝对路径 */
  archive: string;
  /** 解压目标目录(必须已存在或可创建) */
  destination: string;
  /** 仅解压这些 entry 的路径;空 = 全部 */
  selectedEntries?: string[];
  /** 目标文件已存在时是否覆盖;默认 false */
  overwrite?: boolean;
}

/** 归档任务状态机阶段 */
export type ArchiveJobPhase =
  | 'pending'      // 已入队,等待开始
  | 'reading'      // 正在读取源文件
  | 'compressing'  // 正在 fflate.zip
  | 'writing'      // 正在写入目标 .zip
  | 'extracting'   // 正在解压 + 写盘
  | 'done'         // 成功完成
  | 'error'        // 失败
  | 'cancelled';   // 用户取消

/** 归档任务进度事件(主进程推送) */
export interface ArchiveProgress {
  jobId: string;
  phase: ArchiveJobPhase;
  /** 已处理 entry 数 */
  processed: number;
  /** 总 entry 数(扫描完成后才能确定;扫描中 = -1) */
  total: number;
  /** 当前正在处理的 entry 路径 */
  currentEntry?: string;
  /** 0-100;phase = done/error/cancelled 时未填 */
  percent?: number;
  /** phase = error 时 */
  error?: ArchiveError;
  /** 失败或取消时，已创建或开始写入的路径，最后一项可能仅部分写入。 */
  writtenPaths?: string[];
}

/** 归档操作错误码 */
export type ArchiveErrorCode =
  | 'ARCHIVE_NOT_FOUND'   // 归档文件不存在
  | 'ARCHIVE_INVALID'     // 损坏 / 不是 ZIP 格式
  | 'ARCHIVE_UNSUPPORTED' // 不支持的格式 / 版本
  | 'ARCHIVE_ENCRYPTED'   // 加密归档(暂不支持)
  | 'JOB_NOT_FOUND'       // jobId 不存在
  | 'JOB_ALREADY_RUNNING' // 同 destination 正在被处理
  | 'DESTINATION_EXISTS'  // 解压目标已存在且未设置 overwrite
  | 'IO_ERROR'            // 读写失败
  | 'UNKNOWN';

export interface ArchiveError {
  code: ArchiveErrorCode;
  message: string;
  path?: string;
}
