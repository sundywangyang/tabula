import { uiText } from '@tabula/core/locale';
import { app, BrowserWindow } from 'electron';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { IpcChannels } from '@tabula/bridge';
import type { ExtensionManifest, ExtensionPanel, ExtensionPreference, LayoutAccess } from '@tabula/bridge';
import { JsonRpcChannel } from './json-rpc-channel';
import { discoverExtensions, ensureDirectory, isNewer, managedDirectory, stageExtension, type ExtensionFiles } from './plugin-discovery';
import { ActivationManager } from './activation-manager';
import { ExtHostMethods, MainHostMethods } from './json-rpc-types';
import type { ExtensionValues, PreviewerContribution, ViewContribution } from '@tabula/bridge';
import { settings, validValue, validateContributions } from './contributions';
import { getConfig, setConfig } from '../store/config';

type Session = { rpc: JsonRpcChannel; ready: Promise<void>; panels: Map<string, ExtensionPanel>; commands: Set<string>;
  removed:Set<string>; views: Map<string, ViewContribution>; previewers: Map<string, PreviewerContribution> };
type Confirm = (next: ExtensionManifest, old?: ExtensionManifest) => Promise<boolean>;

function broadcast(channel: string, data?: unknown, windowId?: number) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
    if (windowId === undefined || win.webContents.id === windowId) win.webContents.send(channel, data);
  }
}

export class ExtensionHost {
  private discovered: ExtensionManifest[] = [];
  private root = '';
  private sessions = new Map<string, Session>();
  private activation = new ActivationManager();
  private asking = new Map<ExtensionManifest, Promise<boolean>>();
  private busy = false;
  initialized = false;
  layoutHandler?: (extension: ExtensionManifest, method: string, args: unknown[], active: () => boolean) => Promise<unknown>;
  promptLayout?: (ext: ExtensionManifest) => Promise<boolean>;

  constructor(private save: (prefs: ExtensionPreference[]) => void = () => {},
              private send: typeof broadcast = () => {}) {}

  async init(root: string, preferences: ExtensionPreference[] = []) {
    if (this.initialized) return;
    this.root = root;
    this.discovered = await discoverExtensions(root, !app.isPackaged);
    for (const ext of this.discovered) {
      const pref = preferences.find(p => p.id === ext.id);
      if (pref) {
        ext.enabled = pref.enabled && (ext.builtin || pref.version === ext.version);
        ext.fromStore = !ext.builtin && pref.store;
      }
      ext.layoutAccess = pref?.denyLayout ? 'deny' : 'ask';
    }
    console.log('[tabula] extension host: discovered ' + this.discovered.length + ' extensions');
    this.initialized = true;
  }

  directory() { return ensureDirectory(this.root); }
  onContributionsChanged?: () => void;

  private refresh() {
    this.onContributionsChanged?.();
    this.send(IpcChannels.EXT_CHANGED);
  }

  private configuration(ext:ExtensionManifest) {
    if (!ext.contributes?.configuration) return {};
    return settings(ext, getConfig('extensionSettings')?.find(item=>item.id===ext.id)?.values);
  }

  configure(id:string, key:string, value:ExtensionValues[string]|null) {
    const ext = this.get(id);
    const fields = ext.contributes?.configuration?.properties ?? {};
    if (!Object.hasOwn(fields,key) || (value!==null && !validValue(fields[key],value))) throw Error(uiText('配置项或取值无效'));
    const items = getConfig('extensionSettings') ?? [];
    const values = { ...items.find(item=>item.id===id)?.values };
    if (value === null) delete values[key];
    else values[key] = value;
    setConfig('extensionSettings', [...items.filter(item=>item.id!==id),{id,values}]);
    this.sessions.get(id)?.rpc.notify('extHost.configuration',{values:this.configuration(ext), key});
    this.send(IpcChannels.EXT_CHANGED);
  }

  list(): ExtensionManifest[] {
    return this.discovered.map(ext => {
      const session = this.sessions.get(ext.id);
      const c = { ...ext.contributes };
      const declared = new Map((c.commands ?? []).map(cmd=>[cmd.command,cmd]));
      for (const id of session?.commands ?? []) {
        if (!declared.has(id) && !session?.panels.has(id) && !c.panels?.some(p=>p.id===id))
          declared.set(id,{command:id,title:id});
      }
      c.commands = [...declared.values()].filter(it=>!session?.removed.has('commands/'+it.command));
      const views = new Map((c.views ?? []).map(v=>[v.id,v]));
      const previews = new Map((c.previewers ?? []).map(v=>[v.id,v]));
      session?.views.forEach((v,id) => views.set(id,v));
      session?.previewers.forEach((v,id) => previews.set(id,v));
      c.views = [...views.values()].filter(it=>!session?.removed.has('views/'+it.id));
      c.previewers = [...previews.values()].filter(it=>!session?.removed.has('previewers/'+it.id));
      return { ...ext, contributes:c, configurationValues:this.configuration(ext) };
    });
  }

  async fileSystem(path:string, type:'open'|'change') {
    if (!this.initialized || this.busy) return;
    await Promise.allSettled(this.discovered.filter(ext=>ext.enabled && ext.activationEvents.some(event=>
      event === 'onFileSystem' || event === 'onFileSystem:file' || event === 'onFileSystem:*')).map(async ext=>{
      try {
        const session = await this.start(ext);
        if (ext.enabled && this.sessions.get(ext.id)===session) session.rpc.notify('extHost.fileSystem',{path,type});
      } catch { this.changed(); }
    }));
  }

  async render(id:string, kind:'views'|'previewers', provider:string, path:string, windowId:number) {
    const ext = this.list().find(e=>e.enabled && e.id===id);
    if (this.busy || !ext || (kind!=='views' && kind!=='previewers') || !ext.contributes[kind]?.some(item=>item.id===provider))
      throw Error(uiText('扩展视图已不可用'));
    const session = await this.start(this.get(id)).catch(error=>{ this.changed(); throw error; });
    return session.rpc.request('extHost.render',{kind,id:provider,path,windowId});
  }
  get(id: string) {
    const ext = this.discovered.find(e => e.id === id);
    if (!ext) throw Error(uiText('找不到该扩展，请刷新后重试'));
    return ext;
  }

  private changed() {
    this.save(this.discovered.map(e => ({
      id: e.id, version: e.version, enabled: e.enabled, denyLayout: e.layoutAccess === 'deny', store: !!e.fromStore,
    })));
    this.refresh();
  }

  // Serialize changes across windows, including confirmation and rollback.
  async manage<T>(task: () => Promise<T>) {
    if (this.busy) throw Error(uiText('正在管理其他扩展，请稍后重试'));
    this.busy = true;
    try { return await task(); } finally { this.busy = false; }
  }

  async setLayoutAccess(id: string, access: LayoutAccess) {
    const ext = this.get(id);
    if (!ext.permissions?.includes('layout') || !['ask', 'allow', 'deny'].includes(access)) throw Error(uiText('无效的权限设置'));
    this.asking.delete(ext);
    ext.layoutAccess = access;
    this.changed();
  }

  private async requestLayout(ext: ExtensionManifest, rpc: JsonRpcChannel, input: unknown) {
    const { id, token, requestId, method, args } = input as {id: string; token: string; requestId: number; method: string; args: unknown[]};
    const active = () => id === ext.id && ext.enabled && ext.layoutAccess !== 'deny' &&
      this.sessions.get(id)?.rpc === rpc && this.activation.canAccessLayout(id, token);
    try {
      if (!active()) throw Error(uiText('PERMISSION_DENIED · 扩展未授权访问布局'));
      if (ext.layoutAccess !== 'allow') {
        if (!this.promptLayout) throw Error(uiText('窗口尚未就绪'));
        let pending = this.asking.get(ext);
        if (!pending) {
          pending = this.promptLayout(ext);
          this.asking.set(ext, pending);
        }
        try {
          const allowed = await pending;
          if (active() && this.asking.get(ext) === pending) {
            ext.layoutAccess = allowed ? 'allow' : 'ask';
            this.send(IpcChannels.EXT_CHANGED);
          }
        } finally {
          if (this.asking.get(ext) === pending) this.asking.delete(ext);
        }
      }
      if (!active() || ext.layoutAccess !== 'allow') throw Error(uiText('PERMISSION_DENIED · 未授权访问布局'));
      if (!this.layoutHandler) throw Error(uiText('窗口尚未就绪'));
      const value = await this.layoutHandler(ext, method, args, active);
      rpc.notify('extHost.layoutResult', { requestId, value });
    } catch (error) { rpc.notify('extHost.layoutResult', { requestId, error: String(error) }); }
  }

  // Each active extension has its own process. Stopping it drops require caches, timers and registrations.
  private async start(ext: ExtensionManifest): Promise<Session> {
    const existing = this.sessions.get(ext.id);
    if (existing) { await existing.ready; return existing; }
    const rpc = new JsonRpcChannel();
    const session: Session = { rpc, ready: Promise.resolve(), panels: new Map(), commands: new Set(), removed:new Set(), views:new Map(), previewers:new Map() };
    this.sessions.set(ext.id, session);
    rpc.onNotification((method, params) => {
      if (this.sessions.get(ext.id) !== session || !ext.enabled) return;
      if (method === 'mainHost.layout') void this.requestLayout(ext, rpc, params);
      if (method === 'mainHost.unregister') {
        const {kind,id} = params as {kind: 'commands'|'panels'|'views'|'previewers'; id:string};
        if (!['commands','panels','views','previewers'].includes(kind)) return;
        session[kind].delete(id);
        session.removed.add(kind+'/'+id);
        this.refresh();
      }
      if (method === 'mainHost.provider') {
        const {kind,descriptor} = params as {kind:string; descriptor:ViewContribution & PreviewerContribution};
        if (kind !== 'views' && kind !== 'previewers') return;
        try { validateContributions({[kind]:[descriptor]}); } catch { return; }
        session[kind].set(descriptor.id, descriptor);
        session.removed.delete(kind+'/'+descriptor.id);
        if (this.activation.isActivated(ext.id)) this.refresh();
      }
      if (method === MainHostMethods.REGISTER_COMMAND) {
        const {command} = params as { command:string };
        if (typeof command !== 'string' || !command) return;
        session.commands.add(command);
        session.removed.delete('commands/'+command);
        if (this.activation.isActivated(ext.id)) this.refresh();
      }
      if (method === MainHostMethods.REGISTER_PANEL) {
        const panel = params as ExtensionPanel;
        if (typeof panel.id !== 'string' || typeof panel.title !== 'string') return;
        session.removed.delete('panels/'+panel.id);
        const location = panel.location ?? ext.contributes?.panels?.find(p=>p.id===panel.id)?.location;
        session.panels.set(panel.id, { id: panel.id, title: panel.title, extensionId: ext.id,
          icon: typeof panel.icon === 'string' ? panel.icon : undefined, location: location==='right'||location==='bottom'?location:'left' });
        if (this.activation.isActivated(ext.id)) this.refresh();
      }
      if (method === MainHostMethods.PANEL_DATA) {
        const { panelId, payload, windowId } = params as { panelId: string; payload: unknown; windowId?: number };
        const panel = session.panels.get(panelId);
        if (panel) this.send(IpcChannels.EXT_PANEL_DATA, { panelId, title: panel.title, extensionId: ext.id, ...(panel.location !== 'left' ? {location:panel.location} : {}), payload }, windowId);
      }
    });
    rpc.onExit = () => {
      if (this.sessions.get(ext.id) !== session) return;
      this.sessions.delete(ext.id);
      this.activation.forget(ext.id);
      this.asking.delete(ext);
      ext.activationError = uiText('扩展进程已退出，请重新启用');
      ext.enabled = false;
      if (ext.layoutAccess === 'allow') ext.layoutAccess = 'ask';
      this.refresh();
    };
    session.ready = (async () => {
      rpc.start();
      await rpc.request(ExtHostMethods.INITIALIZE, { extensions: [ext], userExtensionsDir: this.root });
      if (ext.contributes?.configuration) rpc.notify('extHost.configuration',{values:this.configuration(ext)});
      await this.activation.activate(ext, rpc);
      if (!this.busy && this.discovered.includes(ext)) this.refresh();
    })();
    try {
      await session.ready;
      ext.activationError = undefined;
      return session;
    } catch (error) {
      if (this.sessions.get(ext.id) === session) this.sessions.delete(ext.id);
      this.activation.forget(ext.id);
      rpc.stop();
      ext.enabled = false;
      ext.activationError = String(error);
      throw error;
    }
  }

  private async stop(ext: ExtensionManifest) {
    const session = this.sessions.get(ext.id);
    this.asking.delete(ext);
    if (ext.layoutAccess === 'allow') ext.layoutAccess = 'ask';
    if (!session) return;
    this.sessions.delete(ext.id);
    await this.activation.deactivate(ext.id, session.rpc);
    session.rpc.stop();
  }

  async activateOnStartup() {
    await Promise.allSettled(this.discovered
      .filter(ext => ext.enabled && (!ext.activationEvents.length || ext.activationEvents.some(e => e === 'onStartup' || e === '*')))
      .map(ext => this.start(ext)));
  }

  async enable(id: string) {
    const ext = this.get(id);
    ext.enabled = true;
    try { await this.start(ext); } finally { this.changed(); }
  }

  async disable(id: string) {
    const ext = this.get(id);
    ext.enabled = false;
    await this.stop(ext);
    this.changed();
  }

  async install(files: ExtensionFiles, store: boolean, confirm: Confirm) {
    const next = await stageExtension(files, this.root);
    const staging = next.path;
    try {
      const old = this.discovered.find(e => e.id.toLowerCase() === next.id.toLowerCase());
      if (old?.builtin) throw Error(uiText('内置扩展随 Tabula 更新，不能被其他扩展覆盖'));
      if (old && (old.id !== next.id || !isNewer(next.version, old.version))) throw Error(uiText('已安装相同或更高版本'));
      next.enabled = old?.enabled ?? true;
      next.fromStore = store;
      next.layoutAccess = old?.layoutAccess === 'deny' ? 'deny' : 'ask';
      if (!await confirm(next, old)) return null;
      const target = old ? await managedDirectory(this.root, old) : join(this.root, next.id);
      if (!old && await fs.lstat(target).catch(e => { if (e.code !== 'ENOENT') throw e; return null; })) {
        throw Error(uiText('同名目录已存在，请检查扩展目录'));
      }
      const backup = join(this.root, '.previous-' + randomUUID());
      if (old) await this.stop(old);
      let moved = false, installed = false;
      try {
        if (old) { await fs.rename(target, backup); moved = true; }
        await fs.rename(staging, target);
        installed = true;
        next.path = target;
        if (next.enabled) await this.start(next);
      } catch (error) {
        if (installed) await fs.rename(target, staging);
        if (moved) await fs.rename(backup, target);
        if (old?.enabled) await this.start(old);
        this.changed();
        throw error;
      }
      if (old) this.discovered[this.discovered.indexOf(old)] = next;
      else this.discovered.push(next);
      this.changed();
      if (moved) await fs.rm(backup, { recursive: true, force: true }).catch(console.warn);
      return next;
    } finally {
      await fs.rm(staging, { recursive: true, force: true }).catch(console.warn);
    }
  }

  async uninstall(id: string, remove: (dir: string) => Promise<void>) {
    const ext = this.get(id);
    const dir = await managedDirectory(this.root, ext);
    await this.stop(ext);
    try { await remove(dir); }
    catch (error) {
      if (ext.enabled) await this.start(ext);
      this.changed();
      throw error;
    }
    this.discovered = this.discovered.filter(e => e !== ext);
    this.changed();
  }

  getRegisteredPanels() {
    const all = new Map<string, ExtensionPanel>();
    for (const ext of this.discovered) {
      if (!ext.enabled) continue;
      for (const p of ext.contributes?.panels ?? []) if (!this.sessions.get(ext.id)?.removed.has('panels/'+p.id)) all.set(ext.id + '/' + p.id, { ...p, extensionId: ext.id });
      for (const p of this.sessions.get(ext.id)?.panels.values() ?? []) all.set(ext.id + '/' + p.id, p);
    }
    return [...all.values()];
  }

  async invokeCommand(command: string, ...args: unknown[]) {
    return this.runCommand(command,args);
  }

  async runCommand(command:string,args:unknown[],windowId?:number,owner?:string) {
    if (this.busy) throw Error(uiText('正在管理扩展，请稍后再试'));
    const panel = this.getRegisteredPanels().find(p => p.id === command);
    const ext = this.discovered.find(e => e.enabled && (!owner || e.id===owner) && !this.sessions.get(e.id)?.removed.has('commands/'+command) && (e.id === panel?.extensionId ||
      e.activationEvents.includes('onCommand:' + command) ||
      e.contributes?.commands?.some(c => c.command === command) || this.sessions.get(e.id)?.commands.has(command)));
    if (!ext) throw Error('Command not found: ' + command);
    const session = await this.start(ext).catch(error => { this.changed(); throw error; });
    return session.rpc.request(ExtHostMethods.INVOKE_COMMAND, { command, args, ...(windowId===undefined ? {} : {windowId}) });
  }

  async invokePanel(id: string, panelId: string, panePath: string, windowId: number) {
    if (this.busy) throw Error(uiText('正在管理扩展，请稍后再试'));
    const panel = this.getRegisteredPanels().find(p => p.extensionId === id && p.id === panelId);
    if (!panel) throw Error(uiText('面板已停用或已移除'));
    const session = await this.start(this.get(id)).catch(error => { this.changed(); throw error; });
    await session.rpc.request(ExtHostMethods.INVOKE_COMMAND, { command: panelId, args: [{ panePath }], windowId });
  }

  dispose() {
    for (const [id, session] of this.sessions) {
      this.activation.forget(id);
      session.rpc.stop();
    }
    this.sessions.clear();
    this.initialized = false;
  }
}

export const extensionHost = new ExtensionHost(prefs => setConfig('extensionPreferences', prefs), broadcast);

export async function initExtensionHost(): Promise<void> {
  if (extensionHost.initialized) return;
  await extensionHost.init(join(app.getPath('userData'), 'extensions'), getConfig('extensionPreferences'));
  app.once('before-quit', () => extensionHost.dispose());
  await extensionHost.activateOnStartup();
}
