import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import { useFileStore } from '../stores/file-store';
import { useUiDialogsStore } from '../stores/ui-dialogs-store';
import { FileLockNotice } from './FileLockNotice';
import './DeletionReport.css';

const labels = { success: uiText('成功'), failed: uiText('失败'), skipped: uiText('跳过'), notRun: uiText('未执行') };

export function DeletionReport() {
  const report = useFileStore(s => s.deletionReport);
  const busy = useFileStore(s => s.trashLoading);
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, confirm] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    confirm('');
    setNote('');
    if (report && !dialog.current?.open) dialog.current?.showModal();
  }, [report]);
  if (!report) return null;
  const { items, mode, paneId } = report;
  const count = (status: keyof typeof labels) => items.filter(item => item.status === status).length;
  const close = () => useFileStore.setState({ deletionReport: null });
  const locate = async (path: string, retry = false) => {
    const files = useFileStore.getState();
    if (paneId) {
      close();
      await files.revealInPane(paneId, path);
      if (retry && useFileStore.getState().panes[paneId]?.selectedPaths.has(path)) {
        const ui = useUiDialogsStore.getState();
        const ask = mode === 'trash' ? ui.setConfirmDelete : ui.setConfirmPermanentDelete;
        ask({ paneId, paths: [path] });
      }
    } else {
      if (files.trashLoading) return;
      if (files.trashError) { setNote(uiText('请先刷新回收站后再操作')); return; }
      const current = files.trashItems.find(item => item.itemPath === path);
      if (!current || (mode === 'restore' && (current.originalPath ?? undefined) !== items.find(item => item.path === path)?.originalPath)) {
        setNote(uiText('回收站中已找不到该项目，请刷新后重试'));
        return;
      }
      if (!retry) { files.trashSelectOne(path); close(); return; }
      if (mode === 'restore') { await files.restoreTrashItems([path], items.find(i => i.path === path)?.restoreDirectory); return; }
      if (mode === 'recycle' && confirming !== path) { confirm(path); return; }
      close();
      await files.permanentDeleteItems([path]);
    }
  };
  return <dialog className="deletion-report ui-surface" ref={dialog} onCancel={close} aria-labelledby="deletion-heading">
    <h3 id="deletion-heading">{uiText("已")}{mode === 'restore' ? uiText('恢复') : uiText('删除')} {count('success')} {uiText("项，失败")} {count('failed')} {uiText("项")}</h3>
    {mode !== 'restore' && <div>{uiText("跳过")} {count('skipped')} {uiText("项 · 未执行")} {count('notRun')} {uiText("项")}</div>}
    <div className="deletion-items">
      {items.map(({ path, originalPath, restoredPath, reason, status, lock }, index) => <section key={index} data-status={status}>
        <strong>{mode === 'restore' && restoredPath ? uiText('已恢复到') : labels[status]}</strong>{' '}
        <span>{restoredPath ?? originalPath ?? path}</span>
        {restoredPath && originalPath && restoredPath !== originalPath && <div>{uiText("原路径")} {originalPath}</div>}
        {lock && <FileLockNotice lock={lock} />}
        {reason && (lock ? <details className="file-lock-details"><summary>{uiText('错误详情')}</summary>{reason}</details> : <div>{reason}</div>)}
        {status === 'failed' && <div>
          <button className="ui-control-button" disabled={!paneId && busy} onClick={() => void locate(path)}>{uiText("定位")}</button>
          <button className="ui-control-button" onClick={() => void window.tabula.fs.writeClipboard((originalPath ?? path) + '\n' + reason)
            .then(() => setNote(uiText('已复制错误'))).catch(e => setNote(String(e)))}>{uiText("复制错误")}</button>
          <button className="ui-control-button" disabled={!paneId && busy} onClick={() => void locate(path, true)}>
            {confirming === path ? uiText('确认永久删除此项') : uiText('单独重试')}
          </button>
        </div>}
      </section>)}
    </div>
    <footer><span role="status">{mode === 'restore' && busy ? uiText('正在恢复…') : note}</span><button className="ui-control-button" onClick={close}>{uiText("完成")}</button></footer>
  </dialog>;
}
