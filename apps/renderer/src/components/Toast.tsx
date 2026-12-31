/**
 * Toast 通知 (P3)
 *
 * 顶栏右侧飘字 3s 自动消失。
 * 多条可堆叠。
 */
import { uiText } from '@tabula/core/locale';
import type { ReactNode } from 'react';
import { Info, CircleCheck, TriangleAlert, CircleX, X } from 'lucide-react';
import { useFileStore } from '../stores/file-store';
import './Toast.css';

const KIND_ICON: Record<string, ReactNode> = {
  info: <Info size={16} />,
  success: <CircleCheck size={16} />,
  warn: <TriangleAlert size={16} />,
  error: <CircleX size={16} />,
};

export function ToastHost() {
  const toasts = useFileStore((s) => s.toasts);
  const dismiss = useFileStore((s) => s.dismissToast);
  const archiveToasts = useFileStore(s => s.archiveToasts);

  if (toasts.length === 0) return null;

  return (
    <div className="toast-host">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} role="status" onClick={() => dismiss(t.id)}>
          <span className="toast-icon">{KIND_ICON[t.kind] ?? <Info size={16} />}</span>
          <div className="toast-message">
            {t.message}
            {t.details?.length ? (
              <details className="toast-details" onClick={event => event.stopPropagation()}>
                <summary>{uiText("查看路径清单")}</summary>
                <div tabIndex={0}>{t.details.join('\n')}</div>
              </details>
            ) : null}
          </div>
          {[...archiveToasts].find(([, id]) => id === t.id) && <button className="toast-cancel" onClick={event => { event.stopPropagation(); const job = [...archiveToasts].find(([, id]) => id === t.id)?.[0]; if (job) void useFileStore.getState().cancelArchive(job); }}>{uiText("取消任务")}</button>}
          <button className="toast-close" onClick={(e) => { e.stopPropagation(); dismiss(t.id); }} title={uiText("关闭")}>
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
