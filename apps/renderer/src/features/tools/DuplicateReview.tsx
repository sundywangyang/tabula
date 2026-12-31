import { uiText } from '@tabula/core/locale';
import { useState } from 'react';
import type { DuplicateGroup } from '@tabula/bridge';
import { sameFilePath } from '../../stores/file/paths';
import { useFileStore } from '../../stores/file-store';

export function suggestedRemovals(groups: DuplicateGroup[], preferred = '') {
  const prefix = preferred.replace(/[\\/]+$/,'');
  const result = new Set<string>();
  for (const group of groups) {
    const keep = prefix && group.paths.find(p => /[\\/]/.test(p[prefix.length]) && sameFilePath(p.slice(0,prefix.length),prefix)) || group.paths[0];
    for (const path of group.paths) if (path !== keep && !group.linked?.includes(path)) result.add(path);
  }
  return result;
}

export function DuplicateReview({ groups, reveal, formatSize }: {
  groups: DuplicateGroup[]; reveal: (path:string)=>Promise<void>; formatSize:(value:number)=>string;
}) {
  const [preferred,setPreferred] = useState('');
  const [remove,setRemove] = useState(()=>suggestedRemovals(groups));
  const [review,setReview] = useState(false);
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState('');
  const choices = groups.map(group=>({group,remove:group.paths.filter(p=>remove.has(p))}));
  const bytes = choices.reduce((sum,item)=>sum+item.group.size*item.remove.filter(p=>!item.group.linked?.includes(p)).length,0);
  function prefer(path: string) {
    setPreferred(path);
    setRemove(suggestedRemovals(groups,path));
  }
  async function apply() {
    setBusy(true);
    try {
      const response = await window.tabula.tools.run('recycleDuplicates',choices.filter(item=>item.remove.length));
      if (!response.ok) { setResult(response.error.message); return; }
      const { removed, failure } = response.data;
      setResult(uiText('已移入回收站 ') + removed.length + uiText(' 项') + (failure ? uiText('，已停止 · ') + failure : ''));
      const files=useFileStore.getState();
      for (const [id,pane] of Object.entries(files.panes)) {
        if (pane.entries.some(e=>removed.includes(e.path))) void files.refresh(id,true);
      }
    } catch(e) { setResult(String(e)); }
    finally { setBusy(false); }
  }
  if (result) return <article role="status"><strong>{result}</strong><p>{uiText("请重新扫描以获取最新清单。")}</p></article>;
  return <div className="duplicate-review">
    {!review && <div className="file-tools-actions">
      <button onClick={async()=>{const path=await window.tabula.fs.pickDirectory();if(path)prefer(path);}}>{uiText("选择优先保留目录")}</button>
      {preferred && <button onClick={()=>prefer('')}>{uiText("重置")}</button>}
      <small>{preferred || uiText('每组默认保留第一份')}</small>
    </div>}
    <div className="file-tools-actions">
      <strong>{uiText("待移入回收站")} {remove.size} {uiText("项 · 预计释放")} {formatSize(bytes)}</strong>
      {review ? <>
        <button disabled={busy} onClick={()=>setReview(false)}>{uiText("返回修改")}</button>
        <button disabled={busy || !remove.size} onClick={()=>void apply()}>{busy?uiText('复查中…'):uiText('确认移入回收站')}</button>
      </> : <button disabled={!remove.size} onClick={()=>setReview(true)}>{uiText("预览清理")}</button>}
    </div>
    <p>{uiText("勾选要移走的文件。每组至少保留一份，硬链接默认保留。清空回收站后才会释放相应空间。")}</p>
    {choices.map(({group,remove:targets})=><article key={group.hash}>
      <strong>{group.paths.length} {uiText("个相同文件 · 每份")} {formatSize(group.size)}</strong>
      <small>SHA-256 · {group.hash}</small>
      {group.paths.map(path=><div key={path} className="duplicate-item">
        {review ? <b>{remove.has(path)?uiText('移走'):uiText('保留')}</b> :
          <input type="checkbox" aria-label={uiText('移走 ')+path} checked={remove.has(path)}
            disabled={!remove.has(path) && targets.length===group.paths.length-1}
            onChange={e=>{const next = new Set(remove);if(e.target.checked) next.add(path);else next.delete(path);setRemove(next);}}/>}
        <span>{path}</span><button disabled={busy} onClick={()=>void reveal(path)}>{uiText("定位")}</button>
      </div>)}
    </article>)}
  </div>;
}
