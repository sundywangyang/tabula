import { useEffect, useRef, useState } from 'react';
import { useFileStore } from '../stores/file-store';
import { useUiDialogsStore } from '../stores/ui-dialogs-store';
import './DeletionReport.css';

const labels = { success: '成功', failed: '失败', skipped: '跳过', notRun: '未执行' };

export function DeletionReport() {
  const report = useFileStore(s => s.deletionReport);
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, confirm] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    confirm('');
    setNote('');
    if (report) dialog.current?.showModal();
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
      if (!files.trashItems.some(item => item.itemPath === path)) {
        setNote('回收站中已找不到该项目，请刷新后重试');
        return;
      }
      if (!retry) { files.trashSelectOne(path); close(); return; }
      if (mode === 'recycle' && confirming !== path) { confirm(path); return; }
      close();
      await (mode === 'recycle' ? files.permanentDeleteItems([path]) : files.restoreTrashItems([path]));
    }
  };
  return <dialog className="deletion-report ui-surface" ref={dialog} onCancel={close} aria-labelledby="deletion-heading">
    <h3 id="deletion-heading">已{mode === 'restore' ? '恢复' : '删除'} {count('success')} 项，失败 {count('failed')} 项</h3>
    <div>跳过 {count('skipped')} 项 · 未执行 {count('notRun')} 项</div>
    <div className="deletion-items">
      {items.map(({ path, reason, status }, index) => <section key={index} data-status={status}>
        <strong>{labels[status]}</strong> <span>{path}</span>
        {reason && <div>{reason}</div>}
        {status === 'failed' && <div>
          <button className="ui-control-button" onClick={() => void locate(path)}>定位</button>
          <button className="ui-control-button" onClick={() => void window.tabula.fs.writeClipboard(path + '\n' + reason)
            .then(() => setNote('已复制错误')).catch(e => setNote(String(e)))}>复制错误</button>
          <button className="ui-control-button" onClick={() => void locate(path, true)}>
            {confirming === path ? '确认永久删除此项' : '单独重试'}
          </button>
        </div>}
      </section>)}
    </div>
    <footer><span role="status">{note}</span><button className="ui-control-button" onClick={close}>完成</button></footer>
  </dialog>;
}
