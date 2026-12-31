import { uiText } from '@tabula/core/locale';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FolderDefaultAction, FolderDefaultState, Result } from '@tabula/bridge';
import { appIcon } from '../../components/app-icon';
import { useModal } from '../../components/use-modal';
import { useFileStore } from '../../stores/file-store';
import './FolderDefault.css';

async function request(action: FolderDefaultAction): Promise<Result<FolderDefaultState>> {
  try { return await window.tabula.windows.folderDefault(action); }
  catch { return { ok: false, error: { code: 'UNKNOWN', message: uiText('无法连接文件夹关联服务，请重试。') } }; }
}

function FolderPrompt({ cancel, confirm }: { cancel: () => void; confirm: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useModal(panel, cancel);
  return createPortal(
    <div className="ui-overlay folder-default-overlay" onMouseDown={e => {
      if (e.target === e.currentTarget) cancel();
    }}>
      <div ref={panel} role="alertdialog" aria-modal="true" aria-labelledby="folder-default-title"
        aria-describedby="folder-default-detail" className="ui-surface folder-default-prompt">
        <img src={appIcon} width={48} height={48} alt="" />
        <h2 id="folder-default-title">{uiText("默认用 Tabula 打开文件夹？")}</h2>
        <div id="folder-default-detail">
          <p>{uiText("双击普通文件夹时，Tabula 会在新标签页中打开它。")}</p>
          <p>{uiText("仅对当前账户生效，Win+E 和文件选择框保持不变。")}</p>
          <p>{uiText("可随时在「设置 → 操作」中恢复原来的打开方式。")}</p>
        </div>
        <div className="folder-default-actions">
          <button className="ui-control-button" onClick={cancel}>{uiText("保持现状")}</button>
          <button className="ui-control-button primary" onClick={confirm}>{uiText("设为默认")}</button>
        </div>
      </div>
    </div>, document.body,
  );
}

export function FolderDefault({ startup = false }: { startup?: boolean }) {
  const [status, setStatus] = useState<FolderDefaultState>();
  const [prompt, setPrompt] = useState(false);
  const cancel = useCallback(() => setPrompt(false), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    // Wait for the workspace to mount and coalesce React's development remount.
    const timer = setTimeout(async () => {
      if (startup && document.querySelector('[aria-modal="true"]')) return;
      const result = await request(startup ? 'offer' : 'status');
      if (!live) return;
      if (!result.ok) { setError(result.error.message); return; }
      setStatus(result.data);
      if (startup && result.data === 'disabled' && !document.querySelector('[aria-modal="true"]')) setPrompt(true);
    }, 0);
    return () => { live = false; clearTimeout(timer); };
  }, [startup]);

  async function apply(action: 'enable' | 'restore' | 'status') {
    setBusy(true);
    setError('');
    const result = await request(action);
    setBusy(false);
    if (!result.ok) {
      if (startup) useFileStore.getState().showToast(result.error.message, 'error', 6000);
      else { setError(result.error.message); setStatus(undefined); }
      return;
    }
    setStatus(result.data);
    if (startup && result.data === 'enabled') useFileStore.getState().showToast(uiText('已设为默认，可在「设置 → 操作」中恢复。'), 'success');
  }

  const enabled = status === 'enabled';
  const unavailable = status === 'unavailable';
  const description = error || (busy ? uiText('正在更新文件夹打开方式…')
    : unavailable ? uiText('仅 Windows 安装版支持此选项，卸载时会恢复原设置。')
    : enabled ? uiText('已默认用 Tabula 打开普通文件夹。Win+E 仍打开资源管理器。')
    : status ? uiText('双击普通文件夹时，在 Tabula 的新标签页中打开。')
    : uiText('正在读取 Windows 设置…'));
  return <>
    {!startup && <div className="settings-row folder-default-row">
      <div className="settings-row-label">
        <div className="settings-row-title">{uiText("默认文件夹打开方式")}</div>
        <div className="settings-row-desc" role="status">{description}</div>
      </div>
      {!unavailable && <button className="settings-link-button settings-row-value"
        disabled={busy || (!status && !error)}
        onClick={() => error ? void apply('status') : enabled ? void apply('restore') : setPrompt(true)}>
        {error ? uiText('重试') : enabled ? uiText('恢复原设置') : uiText('设为默认…')}
      </button>}
    </div>}
    {prompt && <FolderPrompt cancel={cancel} confirm={() => {
      setPrompt(false);
      void apply('enable');
    }} />}
  </>;
}
