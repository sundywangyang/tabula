/** CommonJS extensions can import this module or use activate(context) directly. */
export const VERSION = '0.1.0';
export const API_STATUS = 'live' as const;

// ==================== 类型 ====================

/** 可释放资源 */
export interface Disposable {
  dispose(): void;
}

/** 注册命令的处理函数 */
export type CommandHandler = (...args: unknown[]) => unknown;

/** 面板描述符 */
export interface PanelDescriptor {
  id: string;
  title: string;
  icon?: string;
  location?: 'left' | 'right' | 'bottom';
}

// ==================== ExtensionContext ====================

export interface LayoutTab { id:string; type:string; title:string; path?:string }
export type Layout =
  | {type:'pane';id:string;tabs:LayoutTab[];activeTabId:string|null}
  | {type:'split';dir:'horizontal'|'vertical';sizes:number[];children:Layout[]};

export interface FileEvent { path:string; type:'open'|'change'; name?: string }
export type SettingValue = string | boolean | number;
export interface ProviderRequest {path:string; panePath:string}
export type Provider = (request:ProviderRequest) => unknown | Promise<unknown>;
export interface Previewer { id:string; extension?:string; mimeType?:string; scheme?:string; priority?:number }
export interface ExtensionContext {
  readonly language: 'zh-CN' | 'en-US';
  pushPanelData(id:string, payload:unknown):void;
  configuration: {
    get(key:string, fallback?:SettingValue):SettingValue|undefined;
    onDidChange(callback:(key:string)=>void):Disposable;
  };
  views: { register(view:{ id:string; name:string }, provider:Provider): Disposable };
  previewers: { register(previewer:Previewer, provider:Provider): Disposable };
  /** Requires permissions ["layout"] and approval for this session. */
  tabs: {
    open(path:string): Promise<LayoutTab>;
    list(): Promise<LayoutTab[]>;
    close(id:string): Promise<void>;
    activate(id:string): Promise<void>;
    move(id:string,targetPane:string,index:number): Promise<void>;
  };
  panes: {
    getLayout(): Promise<Layout>;
    split(id:string,dir:'horizontal'|'vertical'): Promise<Layout>;
    merge(id:string): Promise<Layout>;
    focus(id:string): Promise<void>;
    /** Unsupported. Rejects instead of discarding a live layout. */
    setLayout(layout:Layout): Promise<never>;
  };
  /** 生命周期结束时自动 dispose 的资源 */
  subscriptions: Disposable[];

  /** 命令注册 API */
  commands: {
    /** 注册一个命令，返回 disposable */
    registerCommand(cmd: string, handler: CommandHandler): Disposable;
  };

  /** 面板注册 API */
  panels: {
    /** 注册一个侧边栏面板 */
    register(panel: PanelDescriptor): Disposable;
  };

  /** 工作区 API（受限制的文件访问） */
  workspace: {
    onDidChangeFileSystem(callback:(event:FileEvent)=>void):Disposable;
    /** 读取文件内容（UTF-8） */
    readFile(path: string): Promise<string>;
  };

  /** 插件根目录路径 */
  rootPath: string;

  /** 插件 ID */
  extensionId: string;
}

// ==================== 导出 ====================

function context(): ExtensionContext {
  const ctx = (globalThis as unknown as { __tabulaContext?: ExtensionContext }).__tabulaContext;
  if (!ctx) throw Error('Tabula extension API requires an active extension host');
  return ctx;
}

// Resolve lazily so the module can be imported before activate().
function api<K extends keyof ExtensionContext>(section: K) {
  return new Proxy({}, {
    get: (_, property) => Reflect.get(context()[section] as object, property),
  }) as ExtensionContext[K];
}
export const commands = api('commands');
export const panels = api('panels');
export const workspace = api('workspace');
export const configuration = api('configuration');
export const views = api('views');
export const previewers = api('previewers');
export const tabs = api('tabs');
export const panes = api('panes');
export const pushPanelData = (id:string, data:unknown) => context().pushPanelData(id, data);
