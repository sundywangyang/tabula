import { uiText } from '@tabula/core/locale';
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
    entry.isHidden && uiText('隐藏'), entry.isSymlink && uiText('链接'), entry.cloudState==='online' && uiText('仅在线'),
    entry.cloudState==='local' && uiText('本地可用'),
  ].filter(Boolean);
  return <aside className="pane-side-preview selection-info" data-no-context-menu aria-label={uiText("详细信息")}>
    <header>{uiText("详细信息")}<button aria-label={uiText("关闭详细信息")} onClick={()=>useFileStore.setState({infoPane:null})}><X size={15}/></button></header>
    {entry && <div className="browse-icon"><FileThumb entry={entry} variant="grid"/></div>}
    <h3>{entry?.name ?? (selected.length ? uiText('已选 ')+selected.length+uiText(' 项') : basename(location) || location)}</h3>
    <dl>
      <dt>{uiText("位置")}</dt><dd>{location}</dd>
      {entry ? <>
        <dt>{uiText("类型")}</dt><dd>{entry.isDirectory ? uiText('文件夹') : (entry.ext ? entry.ext.slice(1).toUpperCase() : uiText('普通'))+uiText(' 文件')}</dd>
        {!entry.isDirectory && <><dt>{uiText("大小")}</dt><dd>{entry.size>0 ? formatSize(entry.size) : '0 B'}（{entry.size.toLocaleString()} {uiText("字节）")}</dd></>}
        {!!entry.birthtime && <><dt>{uiText("创建时间")}</dt><dd>{new Date(entry.birthtime).toLocaleString()}</dd></>}
        {!!entry.mtime && <><dt>{uiText("修改时间")}</dt><dd>{new Date(entry.mtime).toLocaleString()}</dd></>}
        {!!attributes?.length && <><dt>{uiText("属性")}</dt><dd>{attributes.join(' · ')}</dd></>}
        {!!tags?.length && <><dt>{uiText("标签")}</dt><dd>{tags.join('、')}</dd></>}
      </> : <>
        <dt>{selected.length?uiText('已选内容'):uiText('当前目录')}</dt><dd>{items.length-files.length} {uiText("个文件夹，")}{files.length} {uiText("个文件")}</dd>
        <dt>{uiText("文件合计（不含子目录）")}</dt><dd>{formatSize(files.reduce((sum,item)=>sum+item.size,0))}</dd>
      </>}
    </dl>
    {entry && <button onClick={()=>useUiDialogsStore.getState().openPropertiesPanel(paneId,entry)}>{uiText("查看属性")}</button>}
  </aside>;
}
