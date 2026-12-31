import { uiText } from '@tabula/core/locale';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronRight, ChevronLeft, Play, Pause, Expand } from 'lucide-react';
import type { FsEntry } from '@tabula/bridge';
import { useFileStore } from '../../../stores/file-store';
import { useLayoutStore } from '../../../stores/layout-store';
import { basename, parentPath, sameFilePath } from '../../../stores/file/paths';
import { computeFilteredSorted } from '../../../stores/file/view-selectors';
import { FileThumb } from './FileThumb';
import { RenameInput } from './RenameInput';
import { ListView } from './ListView';
import { displayName, formatSize, type FileViewProps } from './shared';
import './BrowseViews.css';

const Preview = lazy(()=>import('../../preview/PreviewPanel').then(module=>({default:module.PreviewPanel})));
type Props = FileViewProps & { paneId:string; path:string };

function LeadingItem({entry}: {entry:FsEntry}) {
  return <div className="browse-placeholder">
    <div className="browse-icon"><FileThumb variant="grid" entry={entry}/></div>
    <strong>{entry.name}</strong>
    <small>{entry.isDirectory ? uiText('文件夹') : entry.cloudState === 'online' ? uiText('仅在线，打开时下载') : formatSize(entry.size)}</small>
  </div>;
}

function InlinePreview({entry}: {entry:FsEntry}) {
  if (entry.isDirectory || entry.cloudState === 'online' || entry.size > 32 * 1024 ** 2) return <LeadingItem entry={entry}/>;
  return <Suspense fallback={<LeadingItem entry={entry}/>}>
    <Preview key={JSON.stringify([entry.path,entry.mtime,entry.size])} side={{entry,close:()=>{}}}/>
  </Suspense>;
}

// Directory pane loads use positive IDs. Keep transient reads in a separate range.
let neighborRequest=0;

// Neighbor columns are navigation surfaces, never part of the current directory's selection.
function Neighbor({path,paneId,active}:{path:string;paneId:string;active?:string}) {
  const [rows,setRows] = useState<FsEntry[]>([]);
  const [notice,setNotice] = useState(uiText('正在读取…'));
  const [retry,setRetry] = useState(0);
  const hidden = useFileStore(s=>s.showHidden);
  const system = useFileStore(s=>s.showSystem);
  const dot = useFileStore(s=>s.showDotFiles);
  const refresh = useFileStore(s=>s.panes[paneId]?.entries);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let current = true;
    const id=--neighborRequest;
    let pending=false;
    const timer = setTimeout(async()=>{
      try {
        pending=true;
        const list = await window.tabula.fs.listDir(path,id);
        pending=false;
        if (!current) return;
        if (!list.ok) throw Error(list.error.message);
        const entries = computeFilteredSorted(list.data.entries,{sortBy:'name',sortDir:'asc',showHidden:hidden,showSystem:system,showDotFiles:dot});
        setRows(entries);
        setNotice(entries.length ? '' : uiText('没有可见项目'));
      } catch (error) { if (current) {setRows([]);setNotice(String(error));} }
    },100);
    return ()=>{
      current=false;
      clearTimeout(timer);
      if (pending) void window.tabula.fs.cancelList?.(id).catch(()=>{});
    };
  },[path,hidden,system,dot,retry,refresh]);
  const virtual = useVirtualizer({count:rows.length,getScrollElement:()=>ref.current,estimateSize:()=>32,overscan:5});
  useEffect(()=>{
    const idx = active ? rows.findIndex(row=>sameFilePath(active,row.path)) : -1;
    if (idx>=0) virtual.scrollToIndex(idx,{align:'center'});
  },[rows,active]);
  const navigate = (entry:FsEntry) => {
    const layout = useLayoutStore.getState();
    layout.pane.focusPane(paneId);
    if (active && entry.isDirectory) void layout.pane.navigate(paneId,entry.path);
    else void useFileStore.getState().revealInPane(paneId,entry.path);
  };
  return <section data-no-context-menu className="browse-column neighbor-column" aria-label={active ? uiText('上级目录') : uiText('子目录')}>
    <button className="column-title" title={path} onClick={()=>void useLayoutStore.getState().pane.navigate(paneId,path)}>{basename(path)||path}</button>
    <div className="column-entries" ref={ref}>
      {notice && <div className="column-notice">{notice}{notice.startsWith('Error') && <button onClick={()=>setRetry(n=>n+1)}>{uiText("重试")}</button>}</div>}
      <div style={{height:virtual.getTotalSize(),position:'relative'}}>
        {virtual.getVirtualItems().map(item=>{
          const entry=rows[item.index];
          return <button key={entry.path} className="column-entry" title={entry.path} tabIndex={-1}
            aria-current={active && sameFilePath(active,entry.path) ? 'location' : undefined}
            style={{top:item.start}} onClick={()=>navigate(entry)}>
            <FileThumb entry={entry} variant="row"/><span>{entry.name}</span>{entry.isDirectory && <ChevronRight size={13}/>}
          </button>;
        })}
      </div>
    </div>
  </section>;
}

export function ColumnsView({path,paneId,...props}:Props) {
  const parent = parentPath(path);
  const entry = props.selectedPaths.size===1 ? props.entries.find(row=>props.selectedPaths.has(row.path)) : undefined;
  const preview = useFileStore(s=>s.sidePreviewPane===paneId || s.infoPane===paneId);
  const stack = useRef<HTMLDivElement>(null);
  const child = entry?.isDirectory && !entry.isSymlink && entry.cloudState!=='online';
  useEffect(()=>{
    const el=stack.current;
    if (el) el.scrollLeft = el.scrollWidth;
  },[path,entry?.path,preview]);
  return <div className="browse-columns" ref={stack}>
    {parent && <Neighbor key={'parent:'+parent} path={parent} paneId={paneId} active={path}/>}
    <section className="browse-column current-column" aria-label={uiText("当前目录")}>
      <div className="column-title" title={path}>{basename(path)||path}</div>
      {props.entries.length ? <ListView {...props}/> : <div className="column-notice">{uiText("没有可见项目")}</div>}
    </section>
    {entry && (child ? <Neighbor key={entry.path} path={entry.path} paneId={paneId}/> :
      !preview && <section className="browse-column browse-preview" data-no-context-menu><InlinePreview entry={entry}/></section>)}
  </div>;
}

export function GalleryView({entries,paneId,bodyRef,cursorPath,selectedPaths,showExtensions,renameTarget,...props}:Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const playing = useFileStore(s=>!!s.panes[paneId]?.slideshow);
  const play = (slideshow:boolean) => useFileStore.setState(s=>({panes:{...s.panes,[paneId]:{...s.panes[paneId],slideshow}}}));
  const active = useLayoutStore(s=>s.activePaneId===paneId);
  const virtual = useVirtualizer({horizontal:true,count:entries.length,getScrollElement:()=>ref.current,estimateSize:()=>98,overscan:4});
  const index = Math.max(0,entries.findIndex(entry=>entry.path===cursorPath));
  const entry = entries[index];
  const subset = selectedPaths.size>1 ? selectedPaths : null;
  const slides = useMemo(()=>entries.filter(row=>!row.isDirectory && row.cloudState!=='online' &&
    row.size <= 32 * 1024 ** 2 && (!subset || subset.has(row.path))),[entries,subset]);
  const step = (delta:number) => {
    if (playing) play(false);
    const next = entries[(entries.length+index+delta)%entries.length];
    if (next) useFileStore.getState().selectOne(paneId,next.path);
  };
  useEffect(()=>{ if (entry) virtual.scrollToIndex(index,{align:'auto'}); },[index,entry]);
  useEffect(()=>{
    if (!playing || !active || renameTarget || !slides.length) return;
    const timer = setInterval(()=>{
      if (document.querySelector('dialog[open],[aria-modal="true"],.ui-overlay,.context-menu') || useFileStore.getState().previewState || useFileStore.getState().dragState) return;
      const next = slides[(slides.indexOf(entry)+1)%slides.length];
      // Playback only advances the preview cursor. It must not silently change a file operation's targets.
      useFileStore.getState().setCursor(paneId,next.path);
    },3000);
    return ()=>clearInterval(timer);
  },[playing,slides,index,renameTarget,paneId,active]);
  if (!entry) return null;
  return <>
    <div className="browse-preview gallery-stage" data-no-context-menu>
      <InlinePreview entry={entry}/>
    </div>
    <div className="gallery-controls" data-no-context-menu>
      <button aria-label={uiText("上一项")} onClick={()=>step(-1)}><ChevronLeft size={16}/></button>
      <span>{index+1} / {entries.length}</span>
      <button aria-label={uiText("下一项")} onClick={()=>step(1)}><ChevronRight size={16}/></button>
      <button disabled={!slides.length} aria-label={playing?uiText('暂停播放'):uiText('播放幻灯片')} aria-pressed={playing} onClick={()=>play(!playing)}>{playing?<Pause size={15}/>:<Play size={15}/>}</button>
      <button aria-label={uiText("快速预览")} disabled={entry.isDirectory || entry.cloudState==='online'} onClick={()=>useFileStore.getState().openPreview(entry)}><Expand size={15}/></button>
    </div>
    <div className="gallery-strip" ref={el=>{ref.current=el;if(bodyRef) bodyRef.current=el;}}
      onWheel={e=>{if(!e.ctrlKey && e.deltaY && !e.deltaX)e.currentTarget.scrollLeft+=e.deltaY;}}>
      <div style={{position:'relative',width:virtual.getTotalSize(),height:94}}>
        {virtual.getVirtualItems().map(item=>{
          const row=entries[item.index];
          return <div data-entry-path={row.path} key={row.path} title={row.path}
            className={'gallery-cell'+(selectedPaths.has(row.path)?' selected':'')+(item.index===index?' cursor':'')}
            style={{left:item.start}} onClick={e=>props.onRowClick(row,e)} onDoubleClick={()=>props.onRowDoubleClick(row)}
            draggable={renameTarget!==row.path} onDragStart={e=>props.onRowDragStart(row,e)} onDragEnd={props.onRowDragEnd}>
            <div className="browse-icon"><FileThumb entry={row} variant="grid"/></div>
            {renameTarget===row.path ? <RenameInput entry={row} showExtensions={showExtensions} onCancel={props.onRenameCancel}
              onSubmit={name=>props.onRenameSubmit(row.path,name)}/> : <span>{displayName(row,showExtensions)}</span>}
          </div>;
        })}
      </div>
    </div>
  </>;
}
