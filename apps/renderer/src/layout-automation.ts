import { uiText } from '@tabula/core/locale';
import type { LayoutNode, Tab } from '@tabula/bridge';
import { useLayoutStore } from './stores/layout-store';
import { makeFolderTab } from './stores/folder-tab';
import { sameFilePath } from './stores/file/paths';

type Pane = Extract<LayoutNode,{type:'pane'}>;
function panes(node:LayoutNode):Pane[] {
  return node.type === 'pane' ? [node] : node.children.flatMap(panes);
}
const root = () => useLayoutStore.getState().rootLayout;

export async function layoutAction(method:string,[first,second,index]:unknown[]) {
  const { pane, activePaneId, hydrated } = useLayoutStore.getState();
  if (!hydrated) throw Error(uiText('窗口尚未就绪'));
  const all = panes(root());
  const target = (id:unknown) => {
    const match = all.find(p=>p.id === id);
    if (!match) throw Error(uiText('找不到窗格'));
    return match;
  };
  if (method === 'panes.getLayout') return root();
  if (method === 'tabs.list') return all.flatMap(p=>p.tabs);
  if (method === 'panes.focus') return pane.focusPane(target(first).id);
  if (method === 'panes.split') {
    if (second !== 'horizontal' && second !== 'vertical') throw Error(uiText('无效的分栏方向'));
    pane.splitPane(target(first).id,second);
    if (panes(root()).length <= all.length) throw Error(uiText('无法继续分栏'));
    return root();
  }
  if (method === 'panes.merge') {
    if (all.length < 2) throw Error(uiText('只有一个窗格'));
    pane.mergePane(target(first).id);
    if (panes(root()).length >= all.length) throw Error(uiText('无法合并窗格'));
    return root();
  }
  if (method === 'tabs.open') {
    const item = first as Partial<Tab>;
    if (typeof first !== 'string' && item?.type !== 'folder') throw Error(uiText('UNSUPPORTED · 仅可打开文件夹标签'));
    const path = typeof first === 'string' ? first : item.path;
    if (!path || !/^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(path)) throw Error(uiText('需要绝对目录路径'));
    const result = await window.tabula.fs.stat(path);
    if (!result.ok || !result.data.isDirectory) throw Error(uiText('目录不存在或不可用'));
    const active = panes(root()).find(p=>p.id === activePaneId);
    if (!active) throw Error(uiText('原窗格已关闭'));
    const previous = active.tabs.find(t=>t.path && sameFilePath(path,t.path));
    if (previous) { pane.activateTab(active.id,previous.id); return previous; }
    const tab = makeFolderTab(path);
    pane.openTab(active.id,tab);
    return tab;
  }
  if (!['tabs.move','tabs.close','tabs.activate'].includes(method)) throw Error(uiText('UNSUPPORTED · 不支持 ') + method);
  const owner = all.find(p=>p.tabs.some(t=>t.id===first));
  const tab = owner?.tabs.find(t=>t.id===first);
  if (!owner || !tab) throw Error(uiText('找不到标签'));
  if (method === 'tabs.activate') {
    pane.activateTab(owner.id,tab.id);
    return pane.focusPane(owner.id);
  }
  if (method === 'tabs.close') {
    if (tab.pinned || !tab.closable || tab.dirty) throw Error(uiText('无法关闭固定或未保存的标签'));
    pane.closeTab(owner.id,tab.id);
    if (panes(root()).some(p=>p.tabs.some(t=>t.id===tab.id))) throw Error(uiText('关闭标签失败'));
    return;
  }
  const to = target(second);
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > to.tabs.length) throw Error(uiText('无效的目标位置'));
  const adjust = owner.id === to.id && owner.tabs.indexOf(tab) < index ? 1 : 0;
  pane.moveTab(owner.id,tab.id,to.id,index + adjust);
  const after = panes(root()).find(p=>p.id===to.id)?.tabs;
  if (!after || after[Math.min(index,after.length-1)]?.id !== tab.id) throw Error(uiText('移动标签失败'));
}