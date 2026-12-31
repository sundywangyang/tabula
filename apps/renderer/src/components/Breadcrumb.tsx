/**
 * 面包屑导航
 * P3: 每个路径段作为拖放目标
 */
import { uiText } from '@tabula/core/locale';
import { useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronRight, FolderOpen, HardDrive, House } from 'lucide-react';
import { FolderGlyph } from './FileGlyph';
import { dragOverDirectory, dropIntoDirectory, leaveDirectory } from '../features/file-list/file-drag';
import './Breadcrumb.css';
import { useFileStore } from '../stores/file-store';
import type { BreadcrumbSegment } from '../stores/file-store';

export function Breadcrumb({
  home,
  segments,
  onNavigate,
  onOpenPicker,
}: {
  home?: boolean;
  segments: BreadcrumbSegment[];
  onNavigate: (path: string) => void;
  onOpenPicker: () => void;
}) {
  const dragState = useFileStore((s) => s.dragState);

  const pathRef = useRef<HTMLDivElement>(null);
  const currentPath = segments.at(-1)?.path;
  useLayoutEffect(() => {
    const path = pathRef.current;
    if (!path) return;
    const revealCurrent = () => { path.scrollLeft = path.scrollWidth; };
    revealCurrent();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealCurrent);
    observer.observe(path);
    return () => observer.disconnect();
  }, [currentPath]);

  // 双击 .breadcrumb-path 空白处 → 复制当前文件夹路径
  // e.target === e.currentTarget 避开 segment 按钮和 › 分隔符
  const handlePathDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const last = segments[segments.length - 1]?.path;
    if (!last) {
      useFileStore.getState().showToast(uiText('当前没有路径可复制'), 'warn', 1800);
      return;
    }
    void navigator.clipboard
      ?.writeText(last)
      .then(() => {
        useFileStore.getState().showToast(uiText`已复制: ${last}`, 'success', 1800);
      })
      .catch(() => {
        useFileStore.getState().showToast(uiText('复制失败 (剪贴板权限?)'), 'error', 2000);
      });
  };

  return (
    <div className="breadcrumb">
      <button className="breadcrumb-picker" onClick={onOpenPicker} title={home ? uiText('打开文件夹…') : uiText('打开文件夹 (Ctrl+O)')}>
        <FolderOpen size={14} strokeWidth={1.6} />
      </button>
      <div
        ref={pathRef}
        className="breadcrumb-path"
        onDoubleClick={home ? undefined : handlePathDoubleClick}
        title={home ? undefined : uiText('双击空白处复制当前路径')}
      >
        {home ? (
          <span className="breadcrumb-segment" aria-current="page"><House size={14} />{uiText("首页")}</span>
        ) : segments.length === 0 ? (
          <span className="breadcrumb-empty">{uiText("未选择目录")}</span>
        ) : (
          segments.map((seg, i) => {
            const isOver =
              dragState &&
              dragState.targetKind === 'breadcrumb' &&
              dragState.targetPath === seg.path;
            return (
              <span key={seg.path} className="breadcrumb-segment-wrap">
                <button
                  className={`breadcrumb-segment ${isOver ? 'drag-over' : ''}`}
                  onClick={() => onNavigate(seg.path)}
                  onDragOver={e => dragOverDirectory(e, seg.path, 'breadcrumb')}
                  onDragLeave={leaveDirectory}
                  onDrop={e => void dropIntoDirectory(e, seg.path)}
                >
                  {i === 0 ? <HardDrive size={14} /> : <FolderGlyph size={15} />}
                  <span>{seg.name}</span>
                </button>
                {i < segments.length - 1 && <ChevronRight className="breadcrumb-sep" size={12} />}
              </span>
            );
          })
        )}
      </div>
    </div>
  );
}
