import { uiText } from '@tabula/core/locale';
import { useFileStore } from '../file-store';
import { useUiDialogsStore } from '../ui-dialogs-store';
import { useLayoutStore } from '../layout-store';
import { findPaneInLayout, sameFilePath } from './paths';

export function requestGroupFolder(paneId:string) {
  const files=useFileStore.getState();
  const data=files.panes[paneId];
  if (!data || !data.selectedPaths.size) {files.showToast(uiText('请先选择要整理的项目'),'warn');return false;}
  const entries=data.entries.filter(entry=>data.selectedPaths.has(entry.path));
  if (entries.length!==data.selectedPaths.size || entries.some(item=>item.isSymlink || item.cloudState==='online')) {
    files.showToast(uiText('请选择已在本地且可用的文件或文件夹，暂不支持链接'),'warn');
    return false;
  }
  useUiDialogsStore.setState({newFolderOpen:true,newFolderTargetPane:paneId,groupSelection:{parent:data.currentPath,entries}});
  return true;
}

export async function submitGroupFolder(paneId:string,name:string) {
  const group=useUiDialogsStore.getState().groupSelection;
  if (!group) return;
  const files=useFileStore.getState();
  const {parent,entries}=group;
  const current=()=>{
    const pane=findPaneInLayout(useLayoutStore.getState().rootLayout,paneId);
    const tab=pane?.type==='pane' && pane.tabs.find(t=>t.id===pane.activeTabId);
    return tab && sameFilePath(tab.path??'',parent) && sameFilePath(useFileStore.getState().panes[paneId]?.currentPath ?? '',parent);
  };
  if (!current()) {files.showToast(uiText('目录已切换，请重新选择'),'warn');return;}
  try {
    const result=await window.tabula.fs.groupFolder(parent,name.trim(),entries.map(({path,fileId,size,mtime,isDirectory})=>({path,fileId,size,mtime,isDirectory})));
    if (!result.ok) throw Error(result.error.message);
    if (current() && useLayoutStore.getState().activePaneId===paneId) {
      await files.refresh(paneId);
      if (current()) files.selectOne(paneId,result.data);
    }
    files.showToast(uiText('已整理 ')+entries.length+uiText(' 项，可撤销'),'success');
  } catch (error) { files.showToast(String(error),'error',5000); }
}
