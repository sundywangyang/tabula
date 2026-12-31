import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { LayoutNode } from '@tabula/bridge';
import { useFileStore } from '../stores/file-store';
import { useLayoutStore } from '../stores/layout-store';
import { parentPath, sameFilePath } from '../stores/file/paths';

type Action = 'open' | 'copy' | 'move';
type Request = { paneId: string; paths: string[]; action: Action };
const useRequest = create<{ value: Request | null }>(() => ({ value: null }));
export const sendAcross = (paneId: string, paths: string[], action: Action) => {
  if (paths.length) useRequest.setState({ value: { paneId, paths: [...paths], action } });
};
export function destinations(root: LayoutNode, paneId: string): { id: string; path: string }[] {
  if (root.type === 'split') return root.children.flatMap(n => destinations(n, paneId));
  if (root.id === paneId) return [];
  const path = root.tabs.find(t => t.id === root.activeTabId)?.path ?? '';
  return [{ id: root.id, path }];
}
export function sameDestination(paths: string[], target: string) {
  return !target || /^(tabula|trash):/.test(target) ||
    paths.some(p => sameFilePath(p, target) || sameFilePath(parentPath(p), target));
}
const close = () => useRequest.setState({ value: null });
const label = { copy: uiText('复制'), move: uiText('移动'), open: uiText('打开文件夹') };
export function AcrossPanes() {
  const request = useRequest(s => s.value);
  const root = useLayoutStore(s => s.rootLayout);
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState('');
  useEffect(() => { setChoice(''); if (request) dialog.current?.showModal(); }, [request]);
  if (!request) return null;
  const { paneId, paths, action } = request;
  const targets = destinations(root, paneId);
  const chosen = targets.length === 1 ? targets[0] : targets.find(t => t.id === choice);
  const browse = action === 'open';
  const invalid = !chosen ? !(browse && !targets.length) : !browse && sameDestination(paths, chosen.path);
  async function confirm() {
    if (invalid) return;
    const layout = useLayoutStore.getState();
    const target = destinations(layout.rootLayout, paneId).find(t => t.id === chosen?.id);
    if (chosen && target?.path !== chosen.path) return;
    close();
    if (browse) {
      const id = target?.id ?? layout.pane.splitPane(paneId, 'horizontal');
      layout.pane.focusPane(id);
      await layout.pane.navigate(id, paths[0]);
    } else if (target) {
      await useFileStore.getState().performBulk(paths, target.path, action, paneId);
    }
  }
  return <dialog ref={dialog} aria-label={uiText("双栏操作")} className="ui-surface across-panel" onCancel={close}>
    <h3>{browse ? uiText('在另一栏打开') : label[action] + uiText('到另一栏')} · {paths.length} {uiText("项")}</h3>
    <div className="across-paths">{paths.map(p => <div key={p}>{p}</div>)}</div>
    {targets.length === 0 && <p>{browse ? uiText('将新建右侧窗格，只浏览文件夹。') : uiText('请先分屏并打开目标目录。')}</p>}
    {targets.map((t,i) => <label key={t.id}>
      <input type="radio" name="dest" checked={chosen?.id === t.id} onChange={() => setChoice(t.id)}/>
      {uiText("目标栏")} {i+1}　{t.path || uiText('空窗格')}
    </label>)}
    {chosen && invalid && <p>{uiText("同目录、选中目录自身或虚拟页面不能作为传输目标。")}</p>}
    <footer><button onClick={close}>{uiText("取消")}</button><button disabled={invalid} onClick={() => void confirm()}>{label[action]}</button></footer>
  </dialog>;
}
