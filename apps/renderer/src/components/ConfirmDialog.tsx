/**
 * 确认对话框 (P3)
 *
 * 替代 window.confirm —— 用于批量删除等危险操作确认。
 * 渲染一个简单的模态框。
 */
import { useEffect, useRef } from 'react';
import { Trash2, TriangleAlert } from 'lucide-react';
import './ConfirmDialog.css';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  warning?: string;
  okLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  checking?: boolean;
  onOk: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  warning,
  okLabel = '确定',
  cancelLabel = '取消',
  danger = false,
  checking = false,
  onOk,
  onCancel,
}: ConfirmDialogProps) {
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open && !checking) {
      requestAnimationFrame(() => okRef.current?.focus());
    }
  }, [open, checking]);

  if (!open) return null;

  return (
    <div
      className="ui-overlay confirm-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="ui-surface confirm-dialog" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="confirm-title">
          {danger && <span className="confirm-icon">{warning ? <TriangleAlert size={28} /> : <Trash2 size={26} />}</span>}
          {title}
        </div>
        <div className="confirm-message">{message}</div>
        {warning && <div className="confirm-warning">{warning}</div>}
        <div className="confirm-actions">
          <button className="ui-control-button confirm-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            ref={okRef}
            disabled={checking}
            className={`ui-control-button confirm-btn ${danger ? 'confirm-btn-danger' : 'confirm-btn-primary'}`}
            onClick={onOk}
          >
            {checking ? '正在检查…' : okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
