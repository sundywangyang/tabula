import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import { Folder, File, ChevronRight } from 'lucide-react';
import type { ArchiveEntry, ArchiveProgress } from '@tabula/bridge';
import { useFileStore } from '../../../stores/file-store';

export function SevenView({ path }: { path: string }) {
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [directory, setDirectory] = useState('');
  const [selection, setSelection] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [listing, setListing] = useState(false);
  const [job, setJob] = useState('');
  const revision = useRef(0);
  const active = useRef('');
  const output = useRef('');
  async function read(key: string) {
    const id = ++revision.current;
    setListing(true);
    setMessage(uiText('正在读取目录…'));
    try {
      const result = await window.tabula.archive.list(path, key);
      if (id !== revision.current) return;
      setEntries(result.ok ? result.data.entries : []);
      setMessage(result.ok ? uiText('共 ') + result.data.totalEntries + uiText(' 项') : result.error.message);
      setDirectory('');
      setSelection([]);
    } catch (e) { setMessage(String(e)); }
    finally { if (id === revision.current) setListing(false); }
  }
  function update(p: ArchiveProgress) {
    if (active.current !== p.jobId) return;
    if (p.phase === 'done' || p.phase === 'cancelled' || p.phase === 'error') {
      active.current = '';
      setJob('');
      const partial = p.writtenPaths?.length ? uiText('，已写入 ') + p.writtenPaths.length + uiText(' 项') : '';
      setMessage(p.phase === 'done' ? uiText('解压完成 · ') + p.processed + uiText(' 项') :
        (p.phase === 'cancelled' ? uiText('解压已取消') : p.error?.message || uiText('解压失败')) + partial);
      const files = useFileStore.getState();
      for (const pane of Object.keys(files.panes)) {
        if (files.panes[pane].currentPath === output.current) void files.refresh(pane, true);
      }
    } else setMessage(uiText('正在解压 · ') + p.processed + uiText(' 项'));
  }
  useEffect(() => {
    void read('');
    const off = window.tabula.archive.onJobUpdate(update);
    return () => {
      revision.current++;
      off();
      if (active.current) void window.tabula.archive.cancelJob(active.current);
    };
  }, [path]);

  async function extract() {
    const id = revision.current;
    setListing(true);
    try {
      const destination = await window.tabula.fs.pickDirectory();
      if (!destination || revision.current !== id) return;
      const result = await window.tabula.archive.extract({ archive: path, destination, password, selectedEntries: selection });
      if (!result.ok) { setMessage(result.error.message); return; }
      if (id !== revision.current) { await window.tabula.archive.cancelJob(result.data.jobId); return; }
      output.current = destination;
      active.current = result.data.jobId;
      setJob(active.current);
      setMessage(uiText('正在解压…'));
      const status = await window.tabula.archive.getJob(active.current);
      if (status.ok) update(status.data);
    } catch (e) { setMessage(String(e)); }
    finally { setListing(false); }
  }
  const rows = new Map<string, boolean>();
  for (const entry of entries) {
    if (!entry.path.startsWith(directory)) continue;
    const rest = entry.path.slice(directory.length);
    const name = rest.split('/')[0];
    if (name) rows.set(name, rest.includes('/') || entry.isDirectory);
  }
  const busy = !!job || listing;
  return <div className="seven-view daily-body">
    <div className="daily-line">
      {path.toLowerCase().endsWith('.7z') && <input type="password" placeholder={uiText("密码（如需要）")} aria-label={uiText("压缩包密码")} autoComplete="off" value={password} disabled={busy}
        onChange={e=>setPassword(e.target.value)} onKeyDown={e=>{ if(e.key==='Enter') void read(password); }}/>}
      <button disabled={busy} onClick={()=>void read(password)}>{uiText("读取目录")}</button>
      <button className="daily-go" disabled={busy || selection.length===0} onClick={()=>void extract()}>{uiText("解压已选（")}{selection.length}）</button>
      {job && <button onClick={()=>void window.tabula.archive.cancelJob(job)}>{uiText("取消解压")}</button>}
    </div>
    <div className="daily-line">
      <button disabled={!directory} onClick={()=>setDirectory(directory.replace(/[^/]+\/$/,''))}>{uiText("上一级")}</button>
      <strong>/{directory}</strong><span role="status">{message}</span>
    </div>
    <div className="daily-scroll">
      {[...rows].map(([name, folder]) => {
        const item = directory + name;
        return <div key={item} className="daily-row">
          <input type="checkbox" aria-label={uiText('选择 ') + name} checked={selection.includes(item)} disabled={busy}
            onChange={e=>setSelection(e.target.checked ? [...selection,item] : selection.filter(i=>i!==item))}/>
          {folder ? <Folder size={16}/> : <File size={16}/>}
          {folder ? <button onClick={()=>setDirectory(item + '/')}>{name} <ChevronRight size={12}/></button> : <span>{name}</span>}
        </div>;
      })}
    </div>
  </div>;
}
