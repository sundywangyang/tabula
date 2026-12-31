import { uiText } from '@tabula/core/locale';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChartColumn, Clock3, FolderOpen, FolderSearch, HardDrive, LayoutGrid, PackagePlus,
  Puzzle, RefreshCw, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import type { ExtensionManifest, LayoutAccess, Result, StoreExtension } from '@tabula/bridge';
import { makeFolderTab, useFileStore } from '../../stores/file-store';
import { useLayoutStore } from '../../stores/layout-store';
import { ExtensionFields } from './ExtensionFields';
import './ExtensionManager.css';

const icons: Record<string, typeof Puzzle> = {
  'sample-file-stats': ChartColumn, 'recent-files': Clock3, 'empty-folders': FolderSearch,
  'large-files': HardDrive, 'tab-overview': LayoutGrid,
};

function unwrap<T>(r: Result<T>) {
  if (r.ok) return r.data;
  if (r.error.code === 'ABORT_ERR') return null;
  throw Error(r.error.message);
}

export function ExtensionManager({ onClose }: { onClose: () => void }) {
  const api = window.tabula.extensions;
  const [installed, setInstalled] = useState<ExtensionManifest[]>([]);
  const [catalog, setCatalog] = useState<StoreExtension[]>([]);
  const [store, setStore] = useState(false);
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const serial = useRef(0);
  const expandedRow = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => { expandedRow.current?.scrollIntoView?.({ block: 'nearest' }); }, [detail]);
  useEffect(() => { if (notice) feedback.current?.scrollIntoView?.({ block: 'nearest' }); }, [notice]);
  const reload = useCallback(async () => {
    const n = ++serial.current;
    try {
      const list = await api.list();
      if (n === serial.current) setInstalled(list);
      const items = await api.catalog();
      if (n === serial.current) setCatalog(items);
    } catch (error) {
      if (n === serial.current) setNotice({ text: String(error), error: true });
    }
  }, [api]);

  useEffect(() => {
    const off = api.onChanged(() => void reload());
    void reload();
    return () => { ++serial.current; off(); };
  }, [api, reload]);

  async function run(label: string, action: () => Promise<string | null | void>) {
    if (busy) return;
    setNotice(undefined);
    setBusy(label);
    try {
      const text = await action();
      if (text) setNotice({ text });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      setBusy('');
      await reload();
    }
  }

  async function openDirectory() {
    const path = await api.directory();
    const { pane, activePaneId } = useLayoutStore.getState();
    pane.openTab(activePaneId, makeFolderTab(path));
    onClose();
  }

  async function install(id?: string) {
    const path = id ?? await window.tabula.fs.pickFile({ filters: [{ name: uiText('扩展安装包'), extensions: ['zip'] }] });
    if (!path || typeof path !== 'string') return;
    const ext = unwrap(await api.install(path, id ? 'store' : 'zip'));
    if (!ext) return;
    setDetail('');
    setQuery('');
    if (!id) setStore(false);
    return uiText(ext.displayName) + ' v' + ext.version + (ext.enabled ? uiText(' 已启用') : uiText(' 已更新，保持停用'));
  }

  async function check() {
    try {
      const items = await api.catalog(true);
      const n = items.filter(item => item.update).length;
      return n ? uiText`共有 ${n} 个扩展可以更新` : uiText('商店已刷新，已安装的商店扩展均为最新版本');
    } catch {
      throw Error(uiText('暂时无法刷新在线商店，仍可安装随包扩展或从 ZIP 安装。'));
    }
  }

  const updates = catalog.filter(item => item.update).length;
  const rows = (store ? catalog : installed).filter(item =>
    [item.id, item.displayName, uiText(item.displayName), item.description, uiText(item.description ?? ''), item.publisher].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const section = (showStore: boolean) => {
    setStore(showStore); setQuery(''); setDetail(''); setNotice(undefined);
  };

  return <section className="extension-manager" aria-label={uiText("扩展管理")}>
    <div className="em-heading">
      <h2>{uiText("扩展")}</h2>
      <button className="em-button" disabled={!!busy} onClick={() => void run(uiText('打开目录'), openDirectory)}>
        <FolderOpen size={14} />{uiText("打开扩展目录")}
      </button>
      <button className="em-button" disabled={!!busy} onClick={() => void run(uiText('安装'), () => install())}>
        <PackagePlus size={14} />{uiText("从 ZIP 安装")}
      </button>
    </div>
    <div className="em-nav">
      <div className="em-segment" role="group" aria-label={uiText("扩展列表")}>
        <button aria-pressed={!store} onClick={() => section(false)}>{uiText("已安装")} <span>{installed.length}</span></button>
        <button aria-pressed={store} onClick={() => section(true)}>{uiText("扩展商店")}</button>
      </div>
      <label className="em-search">
        <Search size={14} /><input aria-label={uiText("搜索扩展")} placeholder={uiText("搜索扩展")} value={query}
          onChange={e => setQuery(e.currentTarget.value)} />
      </label>
      <button disabled={!!busy} className="em-text" onClick={() => void run(uiText('检查更新'), check)}
        title={uiText("连接 GitHub，检查扩展商店更新")}>
        <RefreshCw size={13} />{busy === uiText('检查更新') ? uiText('检查中…') : uiText('检查更新') + (updates ? ' (' + updates + ')' : '')}
      </button>
    </div>
    {notice && <div ref={feedback} className={'em-notice' + (notice.error ? ' failed' : '')} role={notice.error ? 'alert' : 'status'}>
      <span>{notice.text}</span><button aria-label={uiText("关闭提示")} onClick={() => setNotice(undefined)}><X size={14} /></button>
    </div>}
    {busy && busy !== uiText('检查更新') && <div role="status" className="em-notice">{uiText("正在")}{busy}…</div>}
    <div className="em-list">
      {rows.map(item => {
        const ext = installed.find(e => e.id === item.id);
        const listing = catalog.find(c => c.id === item.id);
        const Icon = Object.hasOwn(icons, item.id) ? icons[item.id] : Puzzle;
        const expanded = detail === item.id;
        const layout = item.permissions?.includes('layout');
        const origin = store ? listing?.remote ? uiText('在线') : uiText('离线可用') : ext?.builtin ? uiText('内置') : ext?.fromStore ? uiText('商店') : uiText('本地');
        return <div ref={expanded ? expandedRow : undefined} className="em-item" key={item.id} data-extension={item.id}>
          <div className="em-row">
            <div className="em-icon" data-id={item.id}><Icon size={21} /></div>
            <div className="em-info">
              <div className="em-name"><strong>{uiText(item.displayName)}</strong><span className="em-badge">{origin}</span>
                <span>v{item.version}</span></div>
              <div className="em-desc">{item.description ? uiText(item.description) : item.id}</div>
            </div>
            <div className="em-actions">
              {listing?.update && <button className="em-button primary" disabled={!!busy}
                onClick={() => void run(uiText('更新'), () => install(item.id))}>{uiText("更新至")} {listing.version}</button>}
              {store && !ext && <button disabled={!!busy} className="em-button primary"
                onClick={() => void run(uiText('安装'), () => install(item.id))}>{uiText("安装")}</button>}
              {store && ext && !listing?.update && <button className="em-text"
                onClick={() => { section(false); setDetail(item.id); }}>{uiText("已安装")}</button>}
              {!store && ext && <button className={'settings-toggle ' + (ext.enabled ? 'on' : 'off')}
                role="switch" disabled={!!busy} aria-checked={ext.enabled} aria-label={uiText(item.displayName)}
                title={ext.enabled ? uiText('停用') : uiText('启用')} onClick={() => void run(ext.enabled ? uiText('停用') : uiText('启用'), async () => {
                  unwrap(await (ext.enabled ? api.disable(ext.id) : api.enable(ext.id)));
                })}><span className="settings-toggle-thumb" /></button>}
            </div>
          </div>
          {ext?.activationError && <div role="alert" className="em-failure">{uiText("启动失败 ·")} {ext.activationError}</div>}
          <div className="em-tools">
            <button aria-expanded={expanded} onClick={() => setDetail(expanded ? '' : item.id)}>
              <ShieldCheck size={13} />{expanded ? uiText('收起详情') : uiText('权限与详情')}{!expanded && layout && uiText(' · 标签和窗格')}
            </button>
            {!store && ext && !ext.builtin && <button disabled={!!busy} className="em-remove"
              onClick={() => void run(uiText('卸载'), async () => {
                if (unwrap(await api.uninstall(ext.id)) === null) return;
                setDetail('');
                return uiText`已卸载「${uiText(ext.displayName)}」`;
              })}><Trash2 size={12} />{uiText("卸载")}</button>}
          </div>
          {expanded && <div className="em-detail">
            <div>{item.publisher || uiText('未注明作者')} · {item.id}</div>
            <div>{uiText("扩展能通过 Node.js 读写本机文件、访问网络和运行程序。仅启用可信扩展。")}</div>
            {layout ? <>
              <label>{uiText("标签和窗格")}
                {ext && !store && <select disabled={!!busy} value={ext.layoutAccess ?? 'ask'}
                  onChange={e => {
                    const next = e.currentTarget.value as LayoutAccess;
                    void run(uiText('保存权限'), async () => { unwrap(await api.setLayoutAccess(ext.id, next)); });
                  }}>
                  <option value="ask">{uiText("使用时询问")}</option><option value="allow">{uiText("本次允许")}</option><option value="deny">{uiText("始终拒绝")}</option>
                </select>}
              </label>
              <div>{uiText("允许后可读取打开的路径、操作标签和调整分栏。停用、更新或退出会撤销本次授权。")}</div>
            </> : <div>{uiText("未申请访问标签和窗格。")}</div>}
            {ext && !store && <ExtensionFields ext={ext} disabled={!!busy}
              save={(key,value)=>void run(uiText('保存配置'),async()=>{unwrap(await api.configure(ext.id,key,value));})}/>}
            {ext?.builtin && <div>{uiText("内置扩展随 Tabula 更新，可随时停用。")}</div>}
            {!store && ext && !ext.builtin && <div>{uiText("安装位置 ·")} {ext.path}</div>}
          </div>}
        </div>;
      })}
      {!rows.length && <div className="em-empty">{query ? uiText('没有匹配的扩展') : store ? uiText('暂无可用扩展') : uiText('暂未安装任何扩展')}</div>}
    </div>
    <p className="em-foot">{store ? uiText('随应用提供的扩展可离线安装。点「检查更新」连接 GitHub 刷新商店。')
      : uiText('在左侧边栏展开「扩展」即可使用已启用的工具。安装新版 ZIP 可更新本地扩展。')}</p>
  </section>;
}
