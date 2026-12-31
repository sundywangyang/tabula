import { uiText } from '@tabula/core/locale';
import { useFileStore } from '../file-store';
import { sameFilePath } from './paths';
import { getCachedPlatform } from '../../platform-cache';

export async function createShortcuts(paths:string[], directory:string) {
  const files=useFileStore.getState();
  const label=getCachedPlatform()==='macos'?uiText('替身'):uiText('快捷方式');
  const failures:string[]=[];
  for (const source of paths) {
    try {
      const result=await window.tabula.fs.createShortcut(source,directory);
      if (!result.ok) failures.push(source+' · '+result.error.message);
    } catch (error) {failures.push(String(error));}
  }
  for (const [id,data] of Object.entries(useFileStore.getState().panes)) {
    if (sameFilePath(data.currentPath,directory)) void files.refresh(id,true);
  }
  files.showToast(uiText('已创建 ')+(paths.length-failures.length)+uiText(' 个')+label+
    (failures.length?uiText('，失败 ')+failures.length+uiText(' 项 · ')+failures[0]:''),failures.length?'warn':'success',failures.length?5000:2000);
}
