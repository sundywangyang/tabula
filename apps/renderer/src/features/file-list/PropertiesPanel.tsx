/**
 * 属性模态对话框，显示文件/文件夹属性、权限及只读状态。
 *
 * G016: 文件夹大小计算改为后台异步。
 * - 点击「计算」 → invoke getDirSize, 立即拿到 jobId
 * - 通过 onDirSizeProgress 订阅该 job 的进度
 * - done=true 时取消订阅,显示结果;组件卸载时也取消订阅
 */
import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import { Link2, X } from 'lucide-react';
import { FileGlyph, FolderGlyph } from '../../components/FileGlyph';
import type { FsEntry } from '@tabula/bridge';
import './PropertiesPanel.css';
import { useModal } from '../../components/use-modal';

export interface PropertiesPanelProps {
  paneId: string;
  entry: FsEntry;
  onClose: () => void;
}

interface DirSizeInfo {
  size: number;
  processedEntries: number;
}

/** 格式化文件大小 */
function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 0 ? 2 : 0)} ${units[i]}`;
}

/** 格式化时间戳 */
function formatTime(ts: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 获取文件类型描述 */
function getTypeLabel(entry: FsEntry): string {
  if (entry.isDirectory) return uiText('文件夹');
  if (entry.isSymlink) return uiText('快捷方式');
  if (entry.ext) return uiText`${entry.ext.slice(1).toUpperCase()} 文件`;
  return uiText('文件');
}

export function PropertiesPanel({ paneId, entry, onClose }: PropertiesPanelProps) {
  const [dirSize, setDirSize] = useState<DirSizeInfo | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const calculationVersion = useRef(0);
  const panelRef = useRef<HTMLDivElement>(null);
  useModal(panelRef, onClose);
  const [mode, setMode] = useState(entry.mode);
  const [permissionError, setPermissionError] = useState('');
  useEffect(() => { void window.tabula.fs.stat(entry.path).then(result => { if (result.ok) setMode(result.data.mode); }); }, [entry.path]);

  // 聚焦面板
  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  // 组件卸载:取消订阅 + 取消未完成 job
  useEffect(() => {
    return () => {
      calculationVersion.current++;
      unsubRef.current?.();
      unsubRef.current = null;
      if (jobIdRef.current) {
        void window.tabula.fs.cancelDirSize(jobIdRef.current);
        jobIdRef.current = null;
      }
    };
  }, []);

  const handleCalcSize = async () => {
    if (!entry.isDirectory || calculating) return;
    setCalculating(true);
    setCalcError(null);
    const version = ++calculationVersion.current;

    let jobId: string | null = null;
    const queued: import('@tabula/bridge').DirSizeProgress[] = [];
    const accept = (p: import('@tabula/bridge').DirSizeProgress) => {
      if (version !== calculationVersion.current) return;
      if (!jobId) { queued.push(p); return; }
      if (p.jobId !== jobId) return;
      if (!p.done) { setDirSize({ size: p.totalBytes, processedEntries: p.processedEntries }); return; }
      unsubRef.current?.(); unsubRef.current = null; jobIdRef.current = null;
      setCalculating(false);
      if (p.cancelled || p.error) { setDirSize(null); setCalcError(p.cancelled ? uiText('已取消') : p.error ?? uiText('统计失败')); }
      else setDirSize({ size: p.totalBytes, processedEntries: p.processedEntries });
    };
    unsubRef.current = window.tabula.fs.onDirSizeProgress(accept);
    const startRes = await window.tabula.fs.getDirSize(entry.path);
    if (version !== calculationVersion.current) { if (startRes.ok) void window.tabula.fs.cancelDirSize(startRes.data.jobId); return; }
    if (!startRes.ok) {
      setCalculating(false);
      setCalcError(startRes.error.message);
      unsubRef.current?.(); unsubRef.current = null;
      return;
    }
    jobId = startRes.data.jobId;
    jobIdRef.current = jobId;

    queued.forEach(accept);
  };

  const handleCancel = async () => {
    if (!jobIdRef.current) return;
    await window.tabula.fs.cancelDirSize(jobIdRef.current);
  };

  const handleOpenInExplorer = () => {
    void window.tabula.fs.showInFolder(entry.path);
  };

  const icon = entry.isDirectory
    ? <FolderGlyph size={36} />
    : entry.isSymlink
      ? <Link2 size={36} strokeWidth={1.4} />
      : <FileGlyph ext={entry.ext} size={36} />;

  return (
    <div
      className="ui-overlay properties-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="ui-surface properties-panel"
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={uiText("属性详情")}
      >
        {/* Header */}
        <div className="properties-header">
          <span className="properties-icon">{icon}</span>
          <span className="properties-name" title={entry.name}>
            {entry.name}
          </span>
          <button className="properties-close" onClick={onClose} aria-label={uiText("关闭")}>
            <X size={15} />
          </button>
        </div>

        {/* Type badge */}
        <div className="properties-type-row">
          <span className="properties-type-badge">{getTypeLabel(entry)}</span>
        </div>

        {/* Info list */}
        <div className="properties-info">
          <div className="properties-row"><span className="properties-label">{uiText("权限")}</span><span className="properties-value">{(mode & 0o777).toString(8).padStart(3, '0')}</span></div>
          <div className="properties-row"><span className="properties-label">{uiText("只读")}</span><input aria-label={uiText("只读")} type="checkbox" checked={(mode & 0o200) === 0} onChange={async event => {
            setPermissionError('');
            const result = await window.tabula.fs.setPermissions({ path: entry.path, readonly: event.target.checked });
            if (!result.ok) { setPermissionError(result.error.message); return; }
            const stat = await window.tabula.fs.stat(entry.path); if (stat.ok) setMode(stat.data.mode);
          }} /></div>
          {permissionError && <p role="alert">{permissionError}</p>}
          <div className="properties-row">
            <span className="properties-label">{uiText("路径")}</span>
            <span className="properties-value properties-value-path" title={entry.path}>
              {entry.path}
            </span>
          </div>

          {entry.isDirectory ? (
            <>
              <div className="properties-row">
                <span className="properties-label">{uiText("大小")}</span>
                <span className="properties-value">
                  {dirSize ? (
                    formatSize(dirSize.size)
                  ) : (
                    <span className="properties-size-pending">{uiText("(未计算)")}</span>
                  )}
                  {' '}
                  {calculating ? (
                    <>
                      <span className="properties-calc-loading">
                        {uiText("计算中…(")}{dirSize?.processedEntries ?? 0} {uiText("个文件)")}
                      </span>
                      <button
                        className="properties-calc-btn"
                        onClick={handleCancel}
                      >
                        {uiText("取消")}
                      </button>
                    </>
                  ) : (
                    <button
                      className="properties-calc-btn"
                      onClick={handleCalcSize}
                      disabled={calculating}
                    >
                      {dirSize ? uiText('重新计算') : uiText('计算')}
                    </button>
                  )}
                </span>
              </div>
              {calcError && (
                <div className="properties-row properties-row-sub">
                  <span className="properties-label">{uiText("错误")}</span>
                  <span className="properties-value" style={{ color: 'var(--color-error, #e44)' }}>
                    {calcError}
                  </span>
                </div>
              )}
              {dirSize && !calcError && (
                <div className="properties-row properties-row-sub">
                  <span className="properties-label">{uiText("已统计")}</span>
                  <span className="properties-value">{dirSize.processedEntries} {uiText("个文件")}</span>
                </div>
              )}
            </>
          ) : (
            <div className="properties-row">
              <span className="properties-label">{uiText("大小")}</span>
              <span className="properties-value">{formatSize(entry.size)}</span>
            </div>
          )}

          <div className="properties-row">
            <span className="properties-label">{uiText("创建时间")}</span>
            <span className="properties-value">{formatTime(entry.birthtime)}</span>
          </div>

          <div className="properties-row">
            <span className="properties-label">{uiText("修改时间")}</span>
            <span className="properties-value">{formatTime(entry.mtime)}</span>
          </div>

          <div className="properties-row">
            <span className="properties-label">{uiText("访问时间")}</span>
            <span className="properties-value">{formatTime(entry.atime)}</span>
          </div>
        </div>

        {/* Actions */}
        <div className="properties-actions">
          <button className="properties-action-btn" onClick={handleOpenInExplorer}>
            {uiText("在文件资源管理器中打开")}
          </button>
          <button className="properties-action-btn properties-action-btn-secondary" onClick={onClose}>
            {uiText("关闭")}
          </button>
        </div>
      </div>
    </div>
  );
}
