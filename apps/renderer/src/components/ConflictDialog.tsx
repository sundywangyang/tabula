import { uiText } from '@tabula/core/locale';
import { useEffect, useState } from 'react';
import { useFileStore } from '../stores/file-store';
import { isFilePair } from '../stores/file/conflict-rules';
import { TriangleAlert, Folder } from 'lucide-react';
import './ConflictDialog.css';

function details(folder?: boolean, bytes?: number, mtime?: number) {
  return [folder ? uiText('文件夹') : uiText('文件'), !folder && bytes !== undefined && bytes.toLocaleString() + uiText(' 字节'),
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
  const verb = pending.mode === 'copy' ? uiText('复制') : uiText('移动');
  return (
    <div className="ui-overlay conflict-overlay">
      <div className="ui-surface conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
        <div className="conflict-header">
          <span className="conflict-icon">{plan ? <Folder size={18} /> : <TriangleAlert size={18} />}</span>
          <span id="conflict-title" className="conflict-title">
            {plan ? uiText('合并同名文件夹') : files ? verb + uiText('时发生名称冲突') : uiText('类型不同或包含链接，请单独确认')}
          </span>
          <span className="conflict-progress">{uiText("待确认")} {pending.queue.length} {uiText("项")}</span>
        </div>
        <div className="conflict-body">
          <div className="conflict-row">
            <span className="conflict-label">{uiText("来源")}</span>
            <div className="conflict-value conflict-path" title={head.sourcePath}>{head.sourcePath}
              <div className="conflict-info">{details(head.sourceIsDirectory, head.sourceSize, head.sourceMtime)}</div>
            </div>
          </div>
          <div className="conflict-row">
            <span className="conflict-label">{uiText("目标")}</span>
            <div className="conflict-value conflict-path" title={head.destPath}>{head.destPath}
              <div className="conflict-info">{details(head.isDirectory, head.destSize, head.destMtime)}</div>
            </div>
          </div>
        </div>
        {plan ? <div className="conflict-preview">
          <strong>{uiText("合并内容")}</strong>　{uiText("新增")} {plan.added} {uiText("· 待确认替换")} {plan.replaced} {uiText("· 移除")} {plan.mergeRemoved}{uiText("（保留目标独有项）")}
          <br /><strong>{uiText("整夹替换")}</strong>　{uiText("新增")} {plan.added} {uiText("· 替换")} {plan.replaced} {uiText("· 移除")} {plan.removed}
          <div className="conflict-info">{uiText("按文件和空目录统计，假设同名项选择替换。所有选择确认后才开始")}{verb}。</div>
        </div> : files ? <label className="conflict-apply">
          <input type="checkbox" checked={all} onChange={e => apply(e.target.checked)} />
          {uiText("对本批同类文件冲突全部应用（手动重命名除外）")}
        </label> : <div className="conflict-preview">{uiText("替换会移除目标及其中的所有内容。也可以保留两份或跳过此项。")}</div>}
        <div className="conflict-rename-row">
          <input className="conflict-rename-input" aria-label={uiText("重命名为")} value={name} onChange={e => rename(e.target.value)} spellCheck={false} />
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('rename', name)}>{uiText("重命名")}</button>
        </div>
        <div className="conflict-actions">
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('cancelAll')}>{uiText("取消")}</button>
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('skip', undefined, all)}>{uiText("跳过")}</button>
          <button className="ui-control-button conflict-btn" onClick={() => void resolve('keepBoth', undefined, all)}>{uiText("保留两份")}</button>
          {files && <button className="ui-control-button conflict-btn" title={uiText("仅当来源修改时间较晚时覆盖，否则跳过")} onClick={() => void resolve('newer', undefined, all)}>{uiText("仅用较新版本")}</button>}
          <button className="ui-control-button conflict-btn conflict-btn-danger" onClick={() => void resolve('overwrite', undefined, all)}>
            {plan ? uiText('整夹替换') : files ? uiText('覆盖') : uiText('确认替换')}
          </button>
          {plan && <button className="ui-control-button conflict-btn conflict-merge" autoFocus onClick={() => void resolve('merge')}>{uiText("合并内容")}</button>}
        </div>
      </div>
    </div>
  );
}
