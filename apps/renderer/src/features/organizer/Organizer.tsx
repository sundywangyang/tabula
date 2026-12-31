import { uiText } from '@tabula/core/locale';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Columns2, Cloud, Inbox, FolderSearch, Layers, Tag, X } from 'lucide-react';
import type { NamedWorkspace, SmartCollection, SyncRoot } from '@tabula/bridge';
import { makeFolderTab, useFileStore } from '../../stores/file-store';
import { useLayoutStore } from '../../stores/layout-store';
import { SidebarSection } from '../../components/SidebarSection';
import { useShelf } from '../../stores/file/shelf';
import { CompareFolders } from './CompareFolders';
import './Organizer.css';

type Section = 'collections' | 'workspaces' | 'compare' | 'storage';
const titles = { collections: uiText('智能文件夹'), workspaces: uiText('工作区'), compare: uiText('目录比较'), storage: uiText('云盘与网络') };
const uid = () => crypto.randomUUID();
const isFolder = (path?: string) => !!path && !/^(tabula|trash):/.test(path);
function report(e: unknown) { useFileStore.getState().showToast(String(e), 'error'); }

export function Organizer({ currentPath, onOpen, expanded, onExpandedChange }: {
  currentPath?: string;
  onOpen: (p: string) => void;
  expanded?: boolean;
  onExpandedChange: (value: boolean) => void;
}) {
  const shelfCount = useShelf(s => s.count);
  const [section,setSection] = useState<Section>();
  const [rules,setRules] = useState<SmartCollection[]>([]);
  const [spaces,setSpaces] = useState<NamedWorkspace[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const close = ()=>setSection(undefined);
  const refresh = useCallback(async () => {
    const { config } = window.tabula;
    const info = await (config.organizer?.() ?? config.all());
    const { smartCollections, namedWorkspaces } = info;
    if ('shelfCount' in info) useShelf.setState({ count: info.shelfCount ?? 0 });
    setRules(previous => smartCollections?.length ? smartCollections : previous.length ? [] : previous);
    setSpaces(previous => namedWorkspaces?.length ? namedWorkspaces : previous.length ? [] : previous);
  },[]);
  useEffect(()=>{
    void refresh().catch(report);
    const focus = () => void refresh().catch(report);
    window.addEventListener('focus',focus);
    return () => window.removeEventListener('focus',focus);
  },[refresh]);
  useEffect(()=>{ if (section) dialog.current?.showModal(); },[section]);
  async function storeRules(next: SmartCollection[]) {
    await window.tabula.config.set('smartCollections',next);
    setRules(next);
    window.dispatchEvent(new Event('tabula-collections'));
  }
  async function storeSpaces(next: NamedWorkspace[]) {
    await window.tabula.config.set('namedWorkspaces',next);
    setSpaces(next);
  }
  function open(rule: SmartCollection) {
    const layout = useLayoutStore.getState();
    layout.pane.openTab(layout.activePaneId,makeFolderTab('tabula://collection/' + rule.id,rule.name));
  }
  const isExpanded = expanded ?? (rules.length > 0);
  return <>
    <SidebarSection title={uiText("整理工具")} className="organizer" expanded={isExpanded} onToggle={() => onExpandedChange(!isExpanded)}>
      <button className="sidebar-item shelf-toggle" onClick={() => useShelf.setState({ paneId: useLayoutStore.getState().activePaneId })}>
        <span className="sidebar-icon"><Inbox size={16} /></span>
        <span className="sidebar-name">{uiText('暂存区')}</span>
        {shelfCount > 0 && <span className="cloud-label">{shelfCount}</span>}
      </button>
      <button className="sidebar-item" onClick={() => setSection('collections')}>
        <span className="sidebar-icon"><FolderSearch size={16} /></span>
        <span className="sidebar-name">{uiText("智能文件夹")}</span>
      </button>
      {rules.map(rule => {
        const active = currentPath === 'tabula://collection/' + rule.id;
        return <button className={`sidebar-item pinned-rule${active ? ' active' : ''}`} key={rule.id}
          aria-current={active ? 'page' : undefined} title={rule.name} onClick={() => open(rule)}>
          <span className="sidebar-icon">{rule.kind === 'tag' ? <Tag size={16} /> : <FolderSearch size={16} />}</span>
          <span className="sidebar-name">{rule.name}</span>
        </button>;
      })}
      {([['workspaces',Layers],['compare',Columns2],['storage',Cloud]] as const).map(([id,Icon]) =>
        <button key={id} className="sidebar-item" onClick={() => setSection(id)}>
          <span className="sidebar-icon"><Icon size={16} /></span><span className="sidebar-name">{titles[id]}</span>
        </button>)}
    </SidebarSection>
    {section && <dialog ref={dialog} className="ui-surface organizer-dialog daily-body" aria-modal="true"
      aria-label={titles[section]} onCancel={close}>
      <header><button aria-label={uiText("关闭整理面板")} onClick={close}><X size={14}/></button><strong>{titles[section]}</strong></header>
      {section === 'collections' && <CollectionEditor path={isFolder(currentPath)?currentPath!:''} rules={rules} save={storeRules}/>}
      {section === 'workspaces' && <WorkspaceEditor spaces={spaces} save={storeSpaces} close={close}/>}
      {section === 'compare' && <CompareFolders/>}
      {section === 'storage' && <Storage onOpen={p=>{close();onOpen(p);}}/>}
    </dialog>}
  </>;
}

function CollectionEditor({path,rules,save}: {path:string;rules:SmartCollection[];save:(next:SmartCollection[])=>Promise<void>}) {
  const [recent,setRecent] = useState(false);
  const [tag,setTag] = useState('');
  const [tags,setTags] = useState<string[]>([]);
  const [roots,setRoots] = useState<string[]>(path ? [path] : []);
  const [days,setDays] = useState(7);
  const [extension,setExtension] = useState('png');
  const [name,setName] = useState('');
  const ext = extension.trim().replace(/^\./,'').toLowerCase();
  const label = recent ? name.trim() || uiText('近 ') + days + uiText(' 天的 ') + ext.toUpperCase() : tag.trim();
  useEffect(()=>{void window.tabula.tools.run('tagNames',undefined).then(r=>{ if(r.ok) setTags(r.data); });},[]);
  function add() {
    const rule: SmartCollection = recent
      ? { kind:'recent',id:uid(),name:label,roots,extension:ext,days }
      : { kind:'tag',id:uid(),name:label,tag:label };
    void save([...rules,rule]).catch(report);
  }
  return <>
    <div className="daily-line">
      <select aria-label={uiText("集合类型")} value={recent?'recent':'tag'} onChange={e=>setRecent(e.target.value==='recent')}>
        <option value="tag">{uiText("文件标签")}</option><option value="recent">{uiText("最近修改")}</option>
      </select>
      {recent ? <>
        <span>{uiText("近")}</span><input aria-label={uiText("天数")} type="number" min={1} max={36500} value={days} onChange={e=>setDays(Number(e.target.value))}/><span>{uiText("天")}</span>
        <input aria-label={uiText("扩展名")} value={extension} onChange={e=>setExtension(e.target.value)} placeholder="png"/>
      </> : <>
        <input list="known-tags" aria-label={uiText("固定标签")} placeholder={uiText("输入或选择标签")} value={tag} onChange={e=>setTag(e.target.value)}/>
        <datalist id="known-tags">{tags.map(t=><option key={t} value={t}/>)}</datalist>
      </>}
      <button className="daily-go" disabled={!label || rules.some(r=>r.name===label) || recent && (!roots.length || !Number.isInteger(days) || days<1 || days>36500 || !/^[\w-]+$/.test(ext))} onClick={add}>{uiText("固定到侧栏")}</button>
    </div>
    {recent && <>
      <div className="daily-line"><input aria-label={uiText("集合名称")} value={name} onChange={e=>setName(e.target.value)} placeholder={label}/>
        <button onClick={async()=>{const p=await window.tabula.fs.pickDirectory(); if(p && !roots.includes(p))setRoots([...roots,p]);}}>{uiText("添加范围")}</button>
      </div>
      {roots.map(p=><div className="daily-row" key={p}><span>{p}</span><button onClick={()=>setRoots(roots.filter(r=>r!==p))}>{uiText("移除范围")}</button></div>)}
    </>}
    <p>{recent?uiText('每次打开都从当前时间向前计算，并扫描所选目录。'):uiText('标签跨目录匹配已标记的文件。')}{uiText("移除集合会保留源文件和标签。")}</p>
    <div className="daily-scroll">{rules.map(r=><div className="daily-row" key={r.id}>
      <span>{r.name}<small>{r.kind==='tag'?uiText('文件标签'):r.roots.join(' · ')}</small></span>
      <button onClick={()=>void save(rules.filter(item=>item.id!==r.id)).catch(report)}>{uiText("移除集合")}</button>
    </div>)}</div>
  </>;
}

function WorkspaceEditor({spaces,save,close}:{spaces:NamedWorkspace[];save:(next:NamedWorkspace[])=>Promise<void>;close:()=>void}) {
  const [name,setName] = useState('');
  const layout = useLayoutStore.getState();
  const label = name.trim();
  return <>
    <div className="daily-line"><input value={name} placeholder={uiText("工作区名称")} aria-label={uiText("工作区名称")} onChange={e=>setName(e.target.value)}/>
      <button className="daily-go" disabled={!label || spaces.some(s=>s.name===label)} onClick={()=>{
        void save([...spaces,{id:uid(),name:label,snapshot:structuredClone(layout.snapshot())}]).then(()=>setName('')).catch(report);
      }}>{uiText("保存当前布局")}</button></div>
    <p>{uiText("保存所有窗格、标签和选中位置。切换会替换本窗口的布局，可另开窗口保留当前布局。")}</p>
    <div className="daily-scroll">{spaces.map(s=><div className="daily-row" key={s.id}>
      <span>{s.name}</span>
      <button onClick={()=>{layout.restoreWorkspace(s.snapshot);close();}}>{uiText("切换")}</button>
      <button onClick={()=>void window.tabula.windows.open(undefined,s.snapshot).then(close).catch(report)}>{uiText("新窗口打开")}</button>
      <button onClick={()=>void save(spaces.filter(item=>item.id!==s.id)).catch(report)}>{uiText("移除")}</button>
    </div>)}</div>
  </>;
}

function Storage({onOpen}:{onOpen:(path:string)=>void}) {
  const [roots,setRoots] = useState<SyncRoot[]>([]);
  const [path,setPath] = useState('');
  const [busy,setBusy] = useState(true);
  const [notice,setNotice] = useState('');
  useEffect(()=>{
    let disposed=false;
    void window.tabula.tools.run('syncRoots',undefined).then(result=>{
      if(disposed)return;
      if(result.ok)setRoots(result.data);else setNotice(result.error.message);
      setBusy(false);
    });
    return ()=>{disposed=true;};
  },[]);
  return <>
    <div className="daily-line"><input aria-label={uiText("网络目录")} placeholder={uiText("输入网络共享路径或本地目录")} value={path} onChange={e=>setPath(e.target.value)}/>
      <button className="daily-go" disabled={!path.trim()} onClick={()=>onOpen(path.trim())}>{uiText("打开目录")}</button></div>
    <p>{uiText("已映射的网络驱动器可在「此电脑」打开。仅在线文件按需下载。")}</p>
    <div className="daily-scroll">{roots.map(r=><div className="daily-row" key={r.path}>
      <span>{r.name}<small>{r.path}</small></span><button onClick={()=>onOpen(r.path)}>{uiText("打开")}</button>
    </div>)}</div>
    {!roots.length && <p role="status">{busy?uiText('正在查找同步目录…'):notice || uiText('未检测到已配置的同步目录')}</p>}
  </>;
}
