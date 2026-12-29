import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useFileStore } from '../../stores/file-store';
import { useUiDialogsStore } from '../../stores/ui-dialogs-store';
import { basename, parentPath } from '../../stores/file/paths';
import { getCachedTags, subscribeTagsCache } from '../../stores/file/tag-cache';
import { formatSize } from '../file-list/views/shared';
import { FileThumb } from '../file-list/views/FileThumb';

export function SelectionInfo({paneId}:{paneId:string}) {
  const data = useFileStore(s=>s.panes[paneId]);
  const [,update] = useState(0);
  useEffect(()=>subscribeTagsCache(()=>update(n=>n+1)),[]);
  if (!data) return null;
  const selected = data.entries.filter(item=>data.selectedPaths.has(item.path));
  const entry = selected.length === 1 ? selected[0] : null;
  const items = selected.length ? selected : data.entries;
  const files = items.filter(item=>!item.isDirectory);
  const tags = entry && getCachedTags(entry.path);
  const location = entry ? parentPath(entry.path) : data.currentPath;
  const attributes = entry && [
    entry.isHidden && '隐藏', entry.isSymlink && '链接', entry.cloudState==='online' && '仅在线',
    entry.cloudState==='local' && '本地可用',
  ].filter(Boolean);
  return <aside className="pane-side-preview selection-info" data-no-context-menu aria-label="详细信息">
    <header>详细信息<button aria-label="关闭详细信息" onClick={()=>useFileStore.setState({infoPane:null})}><X size={15}/></button></header>
    {entry && <div className="browse-icon"><FileThumb entry={entry} variant="grid"/></div>}
    <h3>{entry?.name ?? (selected.length ? '已选 '+selected.length+' 项' : basename(location) || location)}</h3>
    <dl>
      <dt>位置</dt><dd>{location}</dd>
      {entry ? <>
        <dt>类型</dt><dd>{entry.isDirectory ? '文件夹' : (entry.ext ? entry.ext.slice(1).toUpperCase() : '普通')+' 文件'}</dd>
        {!entry.isDirectory && <><dt>大小</dt><dd>{entry.size>0 ? formatSize(entry.size) : '0 B'}（{entry.size.toLocaleString()} 字节）</dd></>}
        {!!entry.birthtime && <><dt>创建时间</dt><dd>{new Date(entry.birthtime).toLocaleString()}</dd></>}
        {!!entry.mtime && <><dt>修改时间</dt><dd>{new Date(entry.mtime).toLocaleString()}</dd></>}
        {!!attributes?.length && <><dt>属性</dt><dd>{attributes.join(' · ')}</dd></>}
        {!!tags?.length && <><dt>标签</dt><dd>{tags.join('、')}</dd></>}
      </> : <>
        <dt>{selected.length?'已选内容':'当前目录'}</dt><dd>{items.length-files.length} 个文件夹，{files.length} 个文件</dd>
        <dt>文件合计（不含子目录）</dt><dd>{formatSize(files.reduce((sum,item)=>sum+item.size,0))}</dd>
      </>}
    </dl>
    {entry && <button onClick={()=>useUiDialogsStore.getState().openPropertiesPanel(paneId,entry)}>查看属性</button>}
  </aside>;
}
