import { language } from '@tabula/core/locale';
import { uiText } from '@tabula/core/locale';
import { type ReactNode, useEffect, useState } from 'react';
import { ChevronRight, Folder } from 'lucide-react';
import type { FsEntry } from '@tabula/bridge';
import { isVisible } from '@tabula/core/visibility';
import { useFileStore } from '../stores/file-store';
import { sameFilePath } from '../stores/file/paths';

interface BranchProps {
  path: string;
  currentPath: string;
  onOpenPath: (path: string) => void;
  onDragOver?: (event: React.DragEvent<HTMLElement>, path: string) => void;
  onDragLeave?: (event: React.DragEvent<HTMLElement>) => void;
  onDrop?: (event: React.DragEvent<HTMLElement>, path: string) => void;
  dropTarget?: string | null;
  depth?: number;
  renderRow?: (toggle: ReactNode) => ReactNode;
}

// A branch owns its disclosure state. Its row and descendants are siblings so
// selection, hover, keyboard activation and drops never bubble to a parent row.
export function SidebarTree({ path, depth = 0, renderRow, ...actions }: BranchProps) {
  const { currentPath, onOpenPath, onDragOver, onDragLeave, onDrop, dropTarget } = actions;
  const showDotFiles = useFileStore(s => s.showDotFiles);
  const showSystem = useFileStore(s => s.showSystem);
  const showHidden = useFileStore(s => s.showHidden);
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<FsEntry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError('');
    void window.tabula.fs.listDir(path, undefined, 'folders').then(result => {
      if (!active) return;
      if (result.ok) {
        setChildren(result.data.entries
          .filter(entry => entry.isDirectory && !entry.isSymlink)
          .sort((a, b) => a.name.localeCompare(b.name, language())));
      } else setError(result.error.message);
    }).catch(reason => { if (active) setError(String(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, path]);

  const toggle = depth < 16 && (
    <button className="sidebar-tree-toggle" aria-label={uiText`${open ? uiText('收起') : uiText('展开')}目录 ${path}`} aria-expanded={open}
      onClick={() => {
        if (open) setChildren([]);
        setOpen(!open);
      }}>
      <ChevronRight size={12} aria-hidden="true" />
    </button>
  );
  const visible = open && !loading && !error
    ? children.filter(child => isVisible(child, { showHidden, showSystem, showDotFiles })) : [];
  return <>
    {renderRow ? renderRow(toggle) : toggle}
    {open && <div className="sidebar-tree-children">
      {loading && <div className="sidebar-empty" role="status">{uiText("正在加载…")}</div>}
      {error && <div className="sidebar-empty" title={error}>{uiText("无法读取目录")}</div>}
      {!loading && !error && visible.length === 0 && <div className="sidebar-empty">{uiText("没有子文件夹")}</div>}
      {visible.map(child => {
        const active = sameFilePath(currentPath, child.path);
        return <SidebarTree key={child.path} {...actions} path={child.path} depth={depth + 1}
          renderRow={control => (
            <div className={`sidebar-item sidebar-tree-item${active ? ' active' : ''}${dropTarget === child.path ? ' drag-over' : ''}`}
              style={{ '--tree-depth': depth + 1 } as React.CSSProperties}
              onDragOver={event => { event.stopPropagation(); onDragOver?.(event, child.path); }}
              onDragLeave={onDragLeave}
              onDrop={event => { event.stopPropagation(); onDrop?.(event, child.path); }}>
              {control}
              <button className="sidebar-row-button sidebar-tree-label" onClick={() => onOpenPath(child.path)}
                aria-current={active ? 'location' : undefined} title={child.path}>
                <span className="sidebar-icon"><Folder size={16} /></span>
                <span className="sidebar-name">{child.name}</span>
              </button>
            </div>
          )} />;
      })}
    </div>}
  </>;
}
