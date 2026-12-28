import { useEffect, useState } from 'react';
import { useFileStore } from '../stores/file-store';
import { isFilePair } from '../stores/file/conflict-rules';
import { TriangleAlert, Folder } from 'lucide-react';
import './ConflictDialog.css';

function details(folder?: boolean, bytes?: number, mtime?: number) {
  return [folder ? '文件夹' : '文件', !folder && bytes !== undefined && bytes.toLocaleString() + ' 字节',
    mtime !== undefined && new Date(mtime).toLocaleString()].filter(Boolean).join(' · ');
}

export function ConflictDialog() {
  const pending = useFileStore(s => s.pendingConflicts);
  const resolve = useFileStore(s => s.resolveConflict);
  const [name, rename] = useState('');
  const [all, apply] = useState(false);
  const head = pending?.queue[0];
  useEffect(() => {
    rename(head?.sourceName ?? '');
    apply(false);
    if (!head) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); void resolve('cancelAll'); }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [head, resolve]);
  if (!pending || !head) return null;
  const plan = head.preview;
  const files = isFilePair(head);
  const verb = pending.mode === 'copy' ? '复制' : '移动';
  return (
    <div className="ui-overlay conflict-overlay">
      <div className="ui-surface conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
        <div className="conflict-header">
          <span className="conflict-icon">{plan ? <Folder size={18} /> : <TriangleAlert size={18} />}</span>
          <span id="conflict-title" className="conflict-title">
            {plan ? '合并同名文件夹' : files ? verb + '时发生名称冲突' : '类型不同或包含链接，请单独确认'}
          </span>
          <span className="conflict-progress">待确认 {pending.queue.length} 项</span>
        </div>
        <div className="conflict-body">
          <div className="conflict-row">
            <span className="conflict-label">来源</span>
            <div className="conflict-value conflict-path" title={head.sourcePath}>{head.sourcePath}
              <div className="conflict-info">{details(head.sourceIsDirectory, head.sourceSize, head.sourceMtime)}</div>
            </div>
          </div>
          <div className="conflict-row">
            <span className="conflict-label">目标</span>
            <div className="conflict-value conflict-path" title={head.destPath}>{head.destPath}
              <div className="conflict-info">{details(head.isDirectory, head.destSize, head.destMtime)}</div>
            </div>
          </div>
        </div>
        {plan ? <div className="conflict-preview">
          <strong>合并内容</strong>　新增 {plan.added} · 待确认替换 {plan.replaced} · 移除 {plan.mergeRemoved}（保留目标独有项）
          <br /><strong>整夹替换</strong>　新增 {plan.added} · 替换 {plan.replaced} · 移除 {plan.removed}
          <div className="conflict-info">按文件和空目录统计，假设同名项选择替换。所有选择确认后才开始{verb}。</div>
        </div> : files ? <label className="conflict-apply">
          <input type="checkbox" checked={all} onChange={e => apply(e.target.checked)} />
          对本批同类文件冲突全部应用（手动重命名除外）
        </label> : <div className="conflict-preview">替换会移除目标及其中的所有内容。也可以保留两份或跳过此项。</div>}
        <div className="conflict-rename-row">
          <input className="conflict-rename-input" aria-label="重命名为" value={name} onChange={e => rename(e.target.value)} spellCheck={false} />
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('rename', name)}>重命名</button>
        </div>
        <div className="conflict-actions">
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('cancelAll')}>取消</button>
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('skip', undefined, all)}>跳过</button>
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('keepBoth', undefined, all)}>保留两份</button>
          {files && <button className="ui-control-button conflict-btn" title="仅当来源修改时间较晚时覆盖，否则跳过" onClick={() => void resolve('newer', undefined, all)}>仅用较新版本</button>}
          <button className="ui-control-button conflict-btn conflict-btn-danger" onClick={() => void resolve('overwrite', undefined, all)}>
            {plan ? '整夹替换' : files ? '覆盖' : '确认替换'}
          </button>
          {plan && <button className="ui-control-button conflict-btn conflict-merge" autoFocus onClick={() => void resolve('merge')}>合并内容</button>}
        </div>
      </div>
    </div>
  );
}
