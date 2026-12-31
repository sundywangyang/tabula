import { uiText } from '@tabula/core/locale';
import { requestGroupFolder } from './stores/file/group-folder';
import { useFileStore } from './stores/file-store';
import { useLayoutStore } from './stores/layout-store';
import { useFavoritesStore } from './stores/favorites-store';
import { formatSize,formatDate } from './features/file-list/views/shared';

const sizes = {largest:160, large:112, medium:72, small:40};

export function fitDetails(paneId:string,column?:'size'|'mtime'|'type') {
  const files = useFileStore.getState();
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return;
  context.font = '13px '+getComputedStyle(document.body).fontFamily;
  const width = (text:string)=>Math.min(600,Math.ceil(context.measureText(text).width)+32);
  const widths = {size:74,mtime:102,type:74};
  const seen = new Set<string>();
  for (const entry of files.getFilteredSortedEntries(paneId)) {
    for (const [key, text] of [['size',formatSize(entry.size)],['mtime',formatDate(entry.mtime)],['type',entry.isDirectory?uiText('文件夹'):entry.ext || uiText('文件')]] as const) {
      if ((column && column!==key) || seen.has(key+text)) continue;
      seen.add(key+text);
      widths[key] = Math.max(widths[key],width(text));
    }
  }
  files.setDetailColumns(paneId,{columnWidths:column?{...files.panes[paneId]?.columnWidths,[column]:widths[column]}:widths});
}

/** Return undefined for commands owned by the main dispatcher. */
export function runBrowseCommand(id:string, paneId:string, path?:string):boolean|undefined {
  const files=useFileStore.getState();
  const data=files.panes[paneId];
  const layout=useLayoutStore.getState();
  const local=!!path && !/^(tabula|trash):/.test(path) && data?.currentPath===path;
  switch (id) {
    case 'view.path': useFileStore.setState({pathVisible:!files.pathVisible}); return true;
    case 'view.status': useFileStore.setState({statusVisible:!files.statusVisible}); return true;
    case 'view.sidebar': window.dispatchEvent(new Event('tabula:toggle-sidebar')); return true;
    case 'view.hidden': files.toggleShowHidden(); return true;
    case 'navigation.address': files.openPathBar(paneId); return true;
    case 'navigation.history': files.openPathBar(paneId,''); return true;
    case 'navigation.focus-next': {
      const regions = ['.sidebar','.pane-focused .toolbar','.pane-focused .file-list','.pane-focused .pane-pathbar'];
      const targets = regions.map(query=>{
        const node=document.querySelector<HTMLElement>(query);
        if (!node) return null;
        return {node,focus:node.matches('[tabindex]') ? node : [...node.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')].find(el=>el.offsetWidth>0)};
      }).filter(item=>item?.focus);
      const index=targets.findIndex(item=>item?.node.contains(document.activeElement));
      targets[(index+1)%targets.length]?.focus?.focus();
      return true;
    }
    case 'navigation.desktop': case 'navigation.home': case 'navigation.documents': case 'navigation.downloads': {
      const key=id.split('.')[1] as 'desktop'|'home'|'documents'|'downloads';
      void window.tabula.platform.specialPaths().then(paths=>{
        if (paths[key]) return layout.pane.navigate(paneId,paths[key]);
      }).catch(error=>files.showToast(String(error),'error'));
      return true;
    }
    case 'navigation.favorites': {
      if (!local) return false;
      const selected=data.entries.find(item=>data.selectedPaths.size===1 && data.selectedPaths.has(item.path));
      const target=selected?.isDirectory?selected.path:path;
      const added=useFavoritesStore.getState().addFavorite(target);
      files.showToast(added?uiText('已加入快速访问'):uiText('目录已在快速访问中'),'info');
      return true;
    }
    case 'file.group-folder': return local && requestGroupFolder(paneId);
    case 'file.copy-path':
      if (!local || !data.selectedPaths.size) return false;
      void window.tabula.fs.writeClipboard([...data.selectedPaths].join('\n')).then(()=>files.showToast(uiText('已复制路径'),'success')).catch(error=>files.showToast(String(error),'error'));
      return true;
    case 'file.paste-move':
      if (!local) return false;
      void files.pasteToPane(paneId,true);
      return true;
    case 'view.grid': case 'view.list': case 'view.details': case 'view.columns': case 'view.gallery':
      if (!local) return false;
      files.setViewMode(paneId,id.slice(5) as typeof data.viewMode);
      return true;
    case 'view.small': case 'view.medium': case 'view.large': case 'view.largest':
      if (!local) return false;
      files.setIconSize(paneId,sizes[id.slice(5) as keyof typeof sizes]);
      return true;
    case 'view.fit':
      if (!local || data.viewMode!=='details') return false;
      fitDetails(paneId);
      return true;
    case 'view.slides':
      if (!local) return false;
      if (data.viewMode!=='gallery') files.setViewMode(paneId,'gallery');
      useFileStore.setState(s=>({panes:{...s.panes,[paneId]:{...s.panes[paneId],slideshow:!data.slideshow}}}));
      return true;
  }
}
