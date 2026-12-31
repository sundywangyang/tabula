/**
 * 扩展面板视图
 *
 * 监听 ext-host 通过 ext:panel-data 推送过来的 panel 数据,
 * 显示成浮层(覆盖在 .pane-content 上方)。
 *
 * P6 v1: 一个简单的浮层,只显示 payload 内容。
 * P6 v2: 多个 panel 并列/标签页切换。
 */
import { uiText } from '@tabula/core/locale';
import { useEffect, useState } from 'react';
import { X, RefreshCw } from 'lucide-react';
import { Tooltip } from './Tooltip';
import { useFileStore } from '../stores/file-store';
import { useLayoutStore } from '../stores/layout-store';
import { useExtensions } from '../stores/extension-store';
import { ExtensionContent, renderPayload } from './ExtensionContent';
import './ExtensionPanelView.css';

interface PanelData {
  location?: 'left'|'right'|'bottom';
  title?: string;
  panelId: string;
  extensionId: string;
  /** ext-host 通过 mainHost.panelData 推过来的实际数据,格式由 extension 自己定义 */
  payload: unknown;
  /** 时间戳(用于判断数据新鲜度) */
  receivedAt: number;
}

export function ExtensionPanelView() {
  const [panels, setPanels] = useState<Map<string, PanelData>>(new Map());

  useEffect(() => {
    const api = window.tabula.extensions;
    const off = api.onPanelData((data) => {
      setPanels((prev) => {
        const next = new Map(prev);
        next.set(data.extensionId + '/' + data.panelId, { ...data, receivedAt: Date.now() });
        return next;
      });
    });
    const unsubscribe = api.onChanged?.(() => {
      void api.getPanels().then(list => setPanels(prev => new Map([...prev].filter(([, data]) =>
        list.some(p => p.extensionId === data.extensionId && p.id === data.panelId)))));
    });
    return () => { off(); unsubscribe?.(); };
  }, []);

  const [view,showView]=useState<{owner:string;id:string;name:string}>();
  const [revision,refreshView]=useState(0);
  const enabled=useExtensions(s=>s.enabled);
  const paneId=useLayoutStore(s=>s.activePaneId);
  const currentPath=useFileStore(s=>s.panes[paneId]?.currentPath ?? '');
  useEffect(()=>{
    const open=(e:Event)=>showView((e as CustomEvent).detail);
    window.addEventListener('tabula-view',open);
    return ()=>window.removeEventListener('tabula-view',open);
  },[]);
  useEffect(()=>{
    if (view && !enabled.some(e=>e.id===view.owner && e.contributes.views?.some(v=>v.id===view.id))) showView(undefined);
  },[view,enabled]);

  if (!view && panels.size === 0) return null;


  const last = Array.from(panels.values()).sort((a, b) => b.receivedAt - a.receivedAt)[0]!;

  const close = () => {
    if (view) {showView(undefined);return;}
    setPanels((prev) => {
      const next = new Map(prev);
      next.delete(last.extensionId + '/' + last.panelId);
      return next;
    });
  };

  const refresh = () => {
    if (view) {refreshView(v=>v+1);return;}
    const activePanePath = useActivePanePath();
    void window.tabula.extensions
      .invokePanel(last.extensionId, last.panelId, activePanePath)
      .then(result => { if (!result.ok) useFileStore.getState().showToast(result.error.message, 'error', 4000); })
      .catch(error => useFileStore.getState().showToast(uiText('刷新失败，') + String(error), 'error'));
  };

  return (
    <div className="ui-overlay ext-panel-overlay" data-location={view?'right':last.location??'left'} role="dialog" aria-label={uiText("扩展面板")}>
      <div className="ui-surface ext-panel-window">
        <div className="ext-panel-header">
          <span className="ext-panel-title">{view?.name ?? uiText(last.title ?? last.extensionId)}</span>
          <span className="ext-panel-subtitle" />
          <div className="ext-panel-actions">
            <Tooltip label={uiText("刷新")}>
              <button className="ext-panel-btn" onClick={refresh} aria-label={uiText("刷新")}>
                <RefreshCw size={14} />
              </button>
            </Tooltip>
            <Tooltip label={uiText("关闭")}>
              <button className="ext-panel-btn" onClick={close} aria-label={uiText("关闭")}>
                <X size={14} />
              </button>
            </Tooltip>
          </div>
        </div>
        <div className="ext-panel-body">
          {view ? <ExtensionContent kind="views" owner={view.owner} id={view.id} path={currentPath} revision={revision}/> : renderPayload(last.payload)}
        </div>
      </div>
    </div>
  );
}

/** 拿当前 active pane 的 path */
function useActivePanePath(): string {
  return useFileStore.getState().panes[useLayoutStore.getState().activePaneId ?? '']?.currentPath ?? '';
}
