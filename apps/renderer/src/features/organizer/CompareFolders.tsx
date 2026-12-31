import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import type { Comparison, CompareRequest } from '@tabula/bridge';
import { basename } from '../../stores/file/paths';
import { destinations } from '../../components/AcrossPanes';
import { useLayoutStore } from '../../stores/layout-store';
import { useFileStore } from '../../stores/file-store';

const label = { left:uiText('仅左侧'), right:uiText('仅右侧'), 'left-newer':uiText('左侧较新'), 'right-newer':uiText('右侧较新'),
  different:uiText('内容不同'), conflict:uiText('文件与目录冲突') };
function initial(): CompareRequest {
  const layout = useLayoutStore.getState();
  const panes = destinations(layout.rootLayout,'').filter(p=>p.path && !/^(trash|tabula):/.test(p.path));
  return { left:panes[0]?.path || '', right:panes[1]?.path || '', exclude:['.git','node_modules','Temp'], direction:'left-to-right' };
}
export function CompareFolders() {
  const [options,setOptions] = useState(initial);
  const [exclude,setExclude] = useState(options.exclude.join(', '));
  const [preview,setPreview] = useState<Comparison>();
  const job = useRef('');
  useEffect(() => window.tabula.tools.onProgress?.(event => {
    if (!job.current || event.jobId !== job.current || !event.comparison) return;
    setPreview(event.comparison);
    setSelected(new Set(event.comparison.items.filter(row => row.copy).map(row => row.relative)));
    setStatus(uiText('差异已列出，正在核对其余文件，完成后可复制'));
  }), []);
  const [status,setStatus] = useState('');
  const [busy,setBusy] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [all,setAll] = useState(true);
  function change(value: Partial<CompareRequest>) {
    setOptions(o=>({...o,...value}));
    setPreview(undefined);
    setStatus('');
  }
  async function run(apply: boolean) {
    setBusy(true);
    setStatus(apply?uiText('正在重新核对并复制…'):uiText('正在核对文件内容…'));
    try {
      if (!apply) {
        setPreview(undefined);
        setAll(true);
        job.current = crypto.randomUUID();
        const result = await window.tabula.tools.run('compare', { ...options, jobId: job.current });
        if (!result.ok) throw Error(result.error.message);
        setPreview(result.data);
        setSelected(new Set(result.data.items.filter(row => row.copy).map(row => row.relative)));
        setStatus(uiText('预演完成，尚未写入'));
        setAll(true);
      } else if (preview?.version) {
        const result = await window.tabula.tools.run('incrementalCopy',{...options,version:preview.version,selected:[...selected]});
        if (!result.ok) throw Error(result.error.message);
        setPreview(undefined);
        setStatus(uiText('已复制 ') + result.data + uiText(' 项，保留目标独有项'));
        const files = useFileStore.getState();
        const target = options.direction === 'left-to-right' ? options.right : options.left;
        for(const [id,p] of Object.entries(files.panes)) if(p.currentPath===target) void files.refresh(id,true);
      }
    } catch(e) { setStatus(String(e)); setPreview(undefined); }
    finally { job.current = ''; setBusy(false); }
  }
  const pending = preview?.items.filter(r=>r.copy) ?? [];
  const bytes = pending.reduce((total,row) => total + (selected.has(row.relative) ? row.bytes : 0), 0);
  function toggle(path: string, checked: boolean) {
    const next = new Set(selected);
    const parts = path.split(/[\\/]/);
    for (const row of pending) {
      const other = row.relative.split(/[\\/]/);
      if (checked && other.every((part,i) => parts[i] === part)) next.add(row.relative);
      if (!checked && parts.every((part,i) => other[i] === part)) next.delete(row.relative);
    }
    setSelected(next);
  }
  return <>
    {(['left','right'] as const).map(side=><div className="daily-line" key={side}>
      <span>{side==='left'?uiText('左侧'):uiText('右侧')}</span>
      <input title={options[side]} aria-label={side==='left'?uiText('左侧目录'):uiText('右侧目录')} disabled={busy} value={options[side]} onChange={e=>change({[side]:e.target.value})}/>
      <button disabled={busy} onClick={async()=>{const path=await window.tabula.fs.pickDirectory(); if(path) change({[side]:path});}}>{uiText("选择目录")}</button>
    </div>)}
    <div className="daily-line"><span>{uiText("排除")}</span>
      <input aria-label={uiText("排除目录")} placeholder={uiText("目录名，用逗号分隔")} disabled={busy} value={exclude}
        onChange={e=>{setExclude(e.target.value);change({exclude:e.target.value.split(/[,，]/)});}}/>
      <select aria-label={uiText("复制方向")} disabled={busy} value={options.direction} onChange={e=>change({direction:e.target.value as CompareRequest['direction']})}>
        <option value="left-to-right">{uiText("左侧 → 右侧")}</option><option value="right-to-left">{uiText("右侧 → 左侧")}</option>
      </select>
      <button disabled={busy || !options.left || !options.right} onClick={()=>void run(false)}>{uiText("比较并预演")}</button>
    </div>
    <p>{uiText("仅复制源端独有、较新或同时间但内容不同的项。保留目标独有和较新文件，跳过链接、仅在线项及类型冲突。")}</p>
    <div className="daily-line"><strong role="status">{status}</strong>
      {preview && <button onClick={()=>setAll(!all)}>{all?uiText('只看待复制'):uiText('全部差异')}</button>}
    </div>
    {preview && <>
      <div className="copy-direction" title={options.direction==='left-to-right' ? options.left+' → '+options.right : options.right+' → '+options.left}>
        {options.direction==='left-to-right' ? (basename(options.left)||options.left)+' → '+(basename(options.right)||options.right)
          : (basename(options.right)||options.right)+' → '+(basename(options.left)||options.left)}
      </div>
      <div className="daily-scroll">{(all?preview.items:pending).map(row=><div key={row.relative} className="daily-row">
        <input type="checkbox" aria-label={uiText('复制 ') + row.relative} checked={selected.has(row.relative)}
          disabled={busy || !row.copy} onChange={e=>toggle(row.relative,e.target.checked)}/>
        <span>{row.relative}{row.directory?'/':''}</span><small>{label[row.status]}</small>
        <b className={selected.has(row.relative)?'will-copy':''}>{!selected.has(row.relative)?uiText('跳过'):row.status==='left'||row.status==='right'?uiText('新增'):uiText('覆盖')}</b>
      </div>)}</div>
      <div className="daily-line"><span>{uiText("相同")} {preview.equal} {uiText("· 排除")} {preview.ignored} {uiText("· 待复制")} {selected.size} {uiText("项 · 预计")} {bytes.toLocaleString()} {uiText("字节")}</span>
        <button disabled={busy || !pending.length} onClick={()=>setSelected(selected.size ? new Set() : new Set(pending.map(row=>row.relative)))}>{selected.size?uiText('取消全选'):uiText('全选可复制项')}</button>
        <button className="daily-go" disabled={busy || !preview.version || !selected.size} onClick={()=>void run(true)}>{uiText("执行单向复制")}</button></div>
    </>}
  </>;
}
