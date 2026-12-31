import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import { Folder, History, X } from 'lucide-react';
import { useFavoritesStore } from '../stores/favorites-store';
import { basename } from '../stores/file/paths';
import { useFileStore } from '../stores/file-store';
import './NewTabDialog.css';

export function PathBar() {
  const open = useFileStore((s) => s.pathBarOpen);
  const value = useFileStore((s) => s.pathBarValue);
  const error = useFileStore((s) => s.pathBarError);
  const completions = useFileStore((s) => s.pathBarCompletions);
  const setValue = useFileStore((s) => s.setPathBarValue);
  const submit = useFileStore((s) => s.submitPathBar);
  const close = useFileStore((s) => s.closePathBar);
  const complete = useFileStore((s) => s.completePathBar);
  const history = useFavoritesStore((s) => s.history);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [highlight,setHighlight] = useState(-1);
  const candidates=completions.length>1?completions:history.map(item=>item.path);
  const chosen=candidates[highlight];
  useEffect(()=>{setHighlight(-1);},[value,open,completions]);
  useEffect(()=>{if(highlight>=0) document.getElementById('path-option-'+highlight)?.scrollIntoView?.({block:'nearest'});},[highlight]);

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    const frame = requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); });
    return () => { cancelAnimationFrame(frame); requestRef.current++; };
  }, [open]);

  if (!open) return null;

  const openPath = async (path: string) => {
    if (busy || !path.trim()) return;
    const request = ++requestRef.current;
    if (path !== value) setValue(path);
    setBusy(true);
    try {
      await submit();
    } finally {
      if (request === requestRef.current) setBusy(false);
    }
  };

  return (
    <div className="ui-overlay new-tab-overlay path-bar-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="ui-surface new-tab-dialog" role="dialog" aria-modal="true" aria-labelledby="path-bar-title"
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div className="new-tab-heading">
          <div><h2 id="path-bar-title">{uiText("转到路径")}</h2><p>{uiText("支持 ~、上级目录 .. 和相对路径，按 Tab 补全。")}</p></div>
          <button className="new-tab-close" onClick={close} aria-label={uiText("关闭")}><X size={16} /></button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void openPath(chosen ?? value); }}>
          <label htmlFor="path-bar-path">{uiText("目录路径")}</label>
          <div className="new-tab-input-wrap">
            <Folder size={16} aria-hidden="true" />
            <input id="path-bar-path" ref={inputRef} value={value} disabled={busy} placeholder={uiText("输入路径或 ~")} role="combobox" aria-controls="path-options" aria-expanded={!!candidates.length}
              aria-activedescendant={chosen ? 'path-option-'+highlight : undefined}
              onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                const cycle = e.key === 'Tab' && completions.length>1;
                if (candidates.length && (cycle || e.key==='ArrowDown' || e.key==='ArrowUp')) {
                  e.preventDefault();
                  const back=e.key==='ArrowUp' || (cycle && e.shiftKey);
                  setHighlight(i=>back?(i<=0?candidates.length-1:i-1):(i+1)%candidates.length);
                } else if (e.key==='Tab' && !e.shiftKey && value) {e.preventDefault(); complete();}
                else if (e.key==='ArrowRight' && chosen && inputRef.current?.selectionEnd===value.length) {
                  e.preventDefault(); setValue(chosen+(chosen.includes('\\')?'\\':'/'));
                }
              }} spellCheck={false} autoComplete="off" />
          </div>
          {error && <div className="new-tab-error" role="alert">{error}</div>}
          <div className="new-tab-history-heading"><History size={14} /> {completions.length>1?uiText('候选目录 · ↑ ↓ 选择，→ 继续补全'):uiText('最近访问')}</div>
          <div className="new-tab-history" id="path-options" role="listbox" aria-label={completions.length>1?uiText('候选目录'):uiText('历史路径')}>
            {candidates.length ? candidates.slice(Math.max(0,highlight-24),Math.max(0,highlight-24)+50).map((path,i) => {
              const index=i+Math.max(0,highlight-24);
              return <button type="button" id={'path-option-'+index} key={path} role="option" aria-selected={highlight===index}
                className="new-tab-history-item" disabled={busy} title={path} onClick={() => void openPath(path)}>
                <Folder size={15} aria-hidden="true" /><span>{basename(path)||path}</span>
                {completions.length<=1 && <small>{path}</small>}
              </button>;
            }) : <div className="new-tab-empty">{uiText("暂无历史路径")}</div>}
          </div>
          <div className="new-tab-actions">
            <button type="button" className="new-tab-button" onClick={close}>{uiText("取消")}</button>
            <button type="submit" className="new-tab-button primary" disabled={busy || !value.trim()}>{busy ? uiText('正在打开…') : uiText('打开')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
