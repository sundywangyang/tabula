import { uiText } from '@tabula/core/locale';
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { UpdateStatus } from '@tabula/bridge';
import { X } from 'lucide-react';
import { appIcon } from '../../components/app-icon';
import './UpdateNotification.css';

function useUpdateStatus() {
  const [status, setStatus] = useState<UpdateStatus>();
  useEffect(() => {
    // A broadcast from another window takes precedence over a pending initial query.
    let initial = true;
    const off = window.tabula.update.onStatus(value => {
      initial = false;
      setStatus(value);
    });
    void window.tabula.update.getStatus().then(value => { if (initial) setStatus(value); });
    return () => { initial = false; off(); };
  }, []);
  return status;
}

function describe(status: UpdateStatus) {
  if (!status.supported) return status.devMode ? uiText('开发模式不检查更新') : uiText('当前平台不支持应用内更新');
  const version = status.available?.version;
  switch (status.state) {
    case 'checking': return uiText('正在检查更新…');
    case 'not-available': return uiText('已是最新版本');
    case 'available': return uiText('发现新版本 v') + version;
    case 'downloading': return uiText('正在下载 v') + version;
    case 'downloaded': return 'v' + version + uiText(' 已下载，重启后完成安装');
    case 'installing': return uiText('正在重启安装…');
    case 'error': return status.error;
    default: return status.automatic === false ? uiText('仅在你点击「立即检查」时查询新版本') : uiText('启动后自动检查，下载和安装前会询问你');
  }
}

function UpdateAction({ status, className }: { status: UpdateStatus; className: string }) {
  const { state } = status;
  const label = state === 'available' ? uiText('立即下载') : state === 'downloaded' ? uiText('立即重启并安装')
    : state === 'error' ? uiText('重试') : uiText('立即检查');
  function run() {
    const api = window.tabula.update;
    if (state === 'available') return api.download();
    if (state === 'downloaded') return api.install();
    return api.check();
  }
  if (!status.supported || ['checking', 'downloading', 'installing'].includes(state)) return null;
  return <button className={className} onClick={() => void run()}>{label}</button>;
}

export function UpdateSettings() {
  const status = useUpdateStatus();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!status) return null;
  async function changeAutomatic(enabled: boolean) {
    setSaving(true);
    setFailed(false);
    try { await window.tabula.update.setAutomatic(enabled); }
    catch { setFailed(true); }
    finally { setSaving(false); }
  }
  return (
    <>
      <div className="settings-row">
        <div className="settings-row-label">
          <div className="settings-row-title">{uiText("检查更新 ·")} {status.channel === 'preview' ? uiText('预览版') : uiText('正式版')}</div>
          <div className="settings-row-desc" role="status">
            {describe(status)}{status.state === 'downloading' && ' · ' + Math.round(status.progress ?? 0) + '%'}
          </div>
        </div>
        <div className="settings-row-value"><UpdateAction status={status} className="settings-link-button" /></div>
      </div>
      {status.supported && (
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <div className="settings-toggle-label">{uiText("自动检查更新")}</div>
            <div className="settings-toggle-desc">{uiText("启动后及每 6 小时连接 GitHub 检查版本。关闭后仍可手动检查。")}</div>
            {failed && <div role="alert">{uiText("未能保存设置，请检查配置目录的写入权限。")}</div>}
          </div>
          <button type="button" className={'settings-toggle ' + (status.automatic ? 'on' : 'off')}
            role="switch" aria-label={uiText("自动检查更新")} aria-checked={!!status.automatic}
            disabled={saving} onClick={() => void changeAutomatic(!status.automatic)}>
            <span className="settings-toggle-thumb" />
          </button>
        </div>
      )}
    </>
  );
}

// showModal() makes everything outside the dialog inert, regardless of z-index.
// Tabula also closes dialogs by unmounting them without a native close event.
function UpdateLayer({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const sync = () => setDialog(document.activeElement?.closest<HTMLDialogElement>('dialog[open]')
      ?? document.querySelector<HTMLDialogElement>('dialog[open]'));
    const observer = new MutationObserver(records => {
      if ((dialog && !dialog.isConnected) || records.some(r => r.type === 'attributes')) sync();
    });
    observer.observe(document.body, { subtree: true, attributeFilter: ['open'], childList: !!dialog });
    sync();
    return () => observer.disconnect();
  }, [dialog]);

  const notification = <div className="update-notif" role="dialog" aria-label={uiText("软件更新")}>{children}</div>;
  return dialog ? createPortal(notification, dialog) : notification;
}

export function UpdateNotification() {
  const status = useUpdateStatus();
  const [dismissed, setDismissed] = useState(false);
  const phase = status?.state;
  // Background download stays hidden through progress events, then announces completion.
  useEffect(() => { setDismissed(false); }, [phase, status?.available?.version]);
  if (!status?.available || dismissed || phase === 'installing') return null;
  const transfer = status.transfer;
  const progress = Math.round(status.progress ?? 0);
  return (
    <UpdateLayer>
      <div className="update-notif-card">
        <img src={appIcon} alt="" className="update-notif-icon" width={42} height={42} />
        <div className="update-notif-body">
          <div className="update-notif-title" role="status">{describe(status)}</div>
          {phase === 'available' && status.available.releaseNotes && (
            <div className="update-notif-notes">{status.available.releaseNotes}</div>
          )}
          {phase === 'downloading' && <>
            <div className="update-notif-progress" role="progressbar" aria-label={uiText("更新下载")} aria-valuenow={progress}>
              <div className="update-notif-progress-fill" style={{ width: progress + '%' }} />
            </div>
            <div className="update-notif-meta">
              {progress}% {transfer && <>· {formatBytes(transfer.transferred)} / {formatBytes(transfer.total)} · {formatBytes(transfer.bytesPerSecond)}/s</>}
            </div>
          </>}
          {phase === 'downloaded' && <div className="update-notif-meta">{uiText("请先保存工作，等待正在执行的文件任务完成。")}</div>}
          <div className="update-notif-actions">
            <UpdateAction status={status} className="update-notif-primary" />
            <button className="update-notif-secondary" onClick={() => setDismissed(true)}>
              {phase === 'downloading' ? uiText('后台下载') : uiText('稍后再说')}
            </button>
          </div>
        </div>
        <button className="update-notif-close" onClick={() => setDismissed(true)} aria-label={uiText("关闭更新通知")}>
          <X size={14} />
        </button>
      </div>
    </UpdateLayer>
  );
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return value.toFixed(value >= 100 ? 0 : 1) + ' ' + units[i];
}
