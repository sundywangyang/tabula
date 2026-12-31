/**
 * 确认对话框 (P3)
 *
 * 替代 window.confirm —— 用于批量删除等危险操作确认。
 * 渲染一个简单的模态框。
 */
import { uiText } from '@tabula/core/locale';
import { useCallback, useEffect, useRef } from 'react';
import { useModal } from './use-modal';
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
  defaultCancel?: boolean;
  checking?: boolean;
  onOk: () => void;
  onCancel: () => void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  return props.open ? <OpenDialog {...props} /> : null;
}

function OpenDialog({
  defaultCancel = false,
  title,
  message,
  warning,
  okLabel = uiText('确定'),
  cancelLabel = uiText('取消'),
  danger = false,
  checking = false,
  onOk,
  onCancel,
}: ConfirmDialogProps) {
  const okRef = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useModal(dialog, useCallback(() => cancel.current(), []));
  useEffect(() => {
    if (!defaultCancel && !checking) okRef.current?.focus();
  }, [defaultCancel, checking]);

  return (
    <div
      className="ui-overlay confirm-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div ref={dialog} className="ui-surface confirm-dialog" role="alertdialog" aria-modal="true" aria-label={title}>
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
            {checking ? uiText('正在检查…') : okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
