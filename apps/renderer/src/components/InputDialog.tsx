/**
 * 简单输入对话框 (P3)
 *
 * 用于新建文件夹/文件时让用户输入名称。
 * 也用于批量删除确认(替代 window.confirm 风格)。
 */
import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import { FileGlyph, FolderGlyph } from './FileGlyph';
import './InputDialog.css';

export interface InputDialogProps {
  open: boolean;
  title: string;
  kind?: 'folder' | 'file';
  placeholder?: string;
  defaultValue?: string;
  okLabel?: string;
  cancelLabel?: string;
  warning?: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

export function InputDialog({
  open,
  title,
  kind,
  placeholder = '',
  defaultValue = '',
  okLabel = uiText('确定'),
  cancelLabel = uiText('取消'),
  warning,
  onSubmit,
  onCancel,
}: InputDialogProps) {
  const [value, setValue] = useState(defaultValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setValue(defaultValue);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        // 选中扩展名前缀
        const dot = defaultValue.lastIndexOf('.');
        if (dot > 0) inputRef.current?.setSelectionRange(0, dot);
        else inputRef.current?.select();
      });
    }
  }, [open, defaultValue]);

  if (!open) return null;

  return (
    <div
      className="ui-overlay input-dialog-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="ui-surface input-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="input-dialog-title">
          {kind === 'folder' && <FolderGlyph size={36} />}
          {kind === 'file' && <FileGlyph ext=".txt" size={36} />}
          {title}
        </div>
        <input
          ref={inputRef}
          aria-label={placeholder || title}
          className="input-dialog-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          spellCheck={false}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              if (value.trim()) onSubmit(value);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onCancel();
            }
          }}
        />
        {warning && <div className="input-dialog-warning">{warning}</div>}
        <div className="input-dialog-actions">
          <button className="ui-control-button input-dialog-btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            className="ui-control-button input-dialog-btn input-dialog-btn-primary"
            disabled={!value.trim()}
            onClick={() => value.trim() && onSubmit(value)}
          >
            {okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
