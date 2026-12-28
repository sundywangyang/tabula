/**
 * 回收站视图 (P3)
 *
 * 当 pane 的 active tab path 为 `trash:///` 时渲染此组件。
 * 显示回收站条目列表，支持排序、右键菜单、键盘快捷键。
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModal } from '../../components/use-modal';
import { useLayoutStore } from '../../stores/layout-store';
import type { TrashEntry } from '@tabula/bridge';
import { FileGlyph, FolderGlyph } from '../../components/FileGlyph';
import { ChevronDown, ChevronUp, RefreshCw, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import { useFileStore } from '../../stores/file-store';
import './TrashPane.css';

export type TrashSortField = 'name' | 'size' | 'deletedTime';
export type TrashSortDir = 'asc' | 'desc';

const nameOrder = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

interface Props {
  paneId: string;
}

export function TrashPane({ paneId }: Props) {
  const trashItems = useFileStore((s) => s.trashItems);
  const trashLoading = useFileStore((s) => s.trashLoading);
  const trashError = useFileStore((s) => s.trashError);
  const trashSelected = useFileStore((s) => s.trashSelectedPaths);

  const loadTrash = useFileStore((s) => s.loadTrash);
  const restoreTrashItems = useFileStore((s) => s.restoreTrashItems);
  const permanentDeleteItems = useFileStore((s) => s.permanentDeleteItems);
  const trashClearSelection = useFileStore((s) => s.trashClearSelection);
  const trashSelectAll = useFileStore((s) => s.trashSelectAll);

  const [sortBy, setSortBy] = useState<TrashSortField>('deletedTime');
  const [sortDir, setSortDir] = useState<TrashSortDir>('desc');
  const [ctxMenu, setCtxMenu] = useState<TrashMenu | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // 挂载时加载
  useLayoutEffect(() => {
    if (!useFileStore.getState().trashLoading) void loadTrash();
  }, [loadTrash]);

  useEffect(() => {
    if (trashLoading) setCtxMenu(null);
  }, [trashLoading]);

  // 全局点击关闭右键菜单
  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtxMenu(null); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  // 排序
  const sortedItems = useMemo(() => {
    const list = [...trashItems];
    list.sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'name':
          cmp = nameOrder.compare(a.name, b.name);
          break;
        case 'size':
          cmp = a.size - b.size;
          break;
        case 'deletedTime':
          cmp = a.deletedTime - b.deletedTime;
          break;
      }
      return sortDir === 'desc' ? -cmp : cmp;
    });
    return list;
  }, [trashItems, sortBy, sortDir]);

  const cycleSort = (field: TrashSortField) => {
    if (sortBy !== field) { setSortBy(field); setSortDir('asc'); }
    else { setSortDir((d) => (d === 'asc' ? 'desc' : 'asc')); }
  };

  // 恢复
  const handleRestore = async (itemPath: string) => {
    setCtxMenu(null);
    await restoreTrashItems([itemPath]);
  };

  // 永久删除(单条)
  const handlePermanentDelete = async (itemPath: string) => {
    setCtxMenu(null);
    await permanentDeleteItems([itemPath]);
  };

  // 键盘快捷键
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (trashLoading || useLayoutStore.getState().activePaneId !== paneId || document.querySelector('[aria-modal="true"]')) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;

      if (e.key === 'Delete' && !e.shiftKey) {
        if (trashSelected.size === 0) return;
        e.preventDefault();
        void permanentDeleteItems(Array.from(trashSelected));
      }
      if (e.shiftKey && (e.key === 'Delete' || e.key === 'Del')) {
        if (trashSelected.size === 0) return;
        e.preventDefault();
        void restoreTrashItems(Array.from(trashSelected));
      }
      if (e.ctrlKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        trashSelectAll();
      }
      if (e.key === 'Escape') {
        if (ctxMenu) setCtxMenu(null);
        else trashClearSelection();
      }
      if (e.key === 'F5') {
        e.preventDefault();
        void loadTrash();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paneId, ctxMenu, trashLoading, trashSelected, permanentDeleteItems, restoreTrashItems, loadTrash, trashSelectAll, trashClearSelection]);

  // 自动 focus
  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  if (trashLoading && !trashItems.length) {
    return (
      <div className="trash-pane" ref={containerRef} tabIndex={0}>
        <div className="trash-pane-loading" role="status">
          <Trash2 size={36} strokeWidth={1.25} aria-hidden="true" />
          <div>正在读取回收站…</div>
        </div>
      </div>
    );
  }

  if (trashError) {
    return (
      <div className="trash-pane" ref={containerRef} tabIndex={0}>
        <div className="trash-pane-error">
          <div className="error-icon"><TriangleAlert size={36} strokeWidth={1.5} aria-hidden="true" /></div>
          <div className="error-message">{trashError}</div>
          <button className="trash-retry-btn" onClick={() => void loadTrash()}>重试</button>
        </div>
      </div>
    );
  }

  return (
    <div className="trash-pane" ref={containerRef} tabIndex={0} aria-busy={trashLoading}>
      {/* 表头 */}
      <div className="trash-header">
        <SortTh field="name" label="名称" sortBy={sortBy} sortDir={sortDir} onSort={cycleSort} className="col-name" />
        <SortTh field="size" label="大小" sortBy={sortBy} sortDir={sortDir} onSort={cycleSort} className="col-size" />
        <SortTh field="deletedTime" label="删除时间" sortBy={sortBy} sortDir={sortDir} onSort={cycleSort} className="col-mtime" />
        <div className="col col-orig-path">原路径</div>
      </div>

      {/* 列表 */}
      {sortedItems.length === 0 ? (
        <div className="trash-empty">
          <div className="trash-empty-icon"><Trash2 size={42} strokeWidth={1.25} aria-hidden="true" /></div>
          <div>回收站为空</div>
        </div>
      ) : (
        <TrashList sortedItems={sortedItems} setCtxMenu={setCtxMenu} />
      )}

      {/* 右键菜单 */}
      {!trashLoading && ctxMenu && (
        <div
          className="sidebar-ctxmenu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            className="sidebar-ctxmenu-item"
            onClick={() => handleRestore(ctxMenu.itemPath)}
          >
            <RotateCcw size={14} aria-hidden="true" /> 恢复
          </button>
          <button
            className="sidebar-ctxmenu-item danger"
            onClick={() => handlePermanentDelete(ctxMenu.itemPath)}
          >
            <Trash2 size={14} aria-hidden="true" /> 永久删除
          </button>
        </div>
      )}
    </div>
  );
}

const rowHeight = 32;
const overscan = 6;
type TrashMenu = { itemPath: string; x: number; y: number };

// Every row has the same height. Keep only the visible range, including a
// small scroll margin, and leave these rows mounted while a refresh runs.
const TrashList = memo(function TrashList({ sortedItems, setCtxMenu }: {
  sortedItems: TrashEntry[];
  setCtxMenu: (menu: TrashMenu) => void;
}) {
  const trashSelected = useFileStore((s) => s.trashSelectedPaths);
  const restoreTrashItems = useFileStore((s) => s.restoreTrashItems);
  const trashSelectOne = useFileStore((s) => s.trashSelectOne);
  const trashToggleSelect = useFileStore((s) => s.trashToggleSelect);
  const trashRangeSelect = useFileStore((s) => s.trashRangeSelect);
  const trashClearSelection = useFileStore((s) => s.trashClearSelection);
  const listRef = useRef<HTMLDivElement>(null);
  const [{ start, end }, setRange] = useState({ start: 0, end: 0 });

  useLayoutEffect(() => {
    const list = listRef.current!;
    const update = () => {
      const first = Math.max(0, Math.floor(list.scrollTop / rowHeight) - overscan);
      const last = Math.min(sortedItems.length, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight) + overscan);
      setRange(prev => prev.start === first && prev.end === last ? prev : { start: first, end: last });
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(list);
    list.addEventListener('scroll', update, { passive: true });
    return () => {
      resize.disconnect();
      list.removeEventListener('scroll', update);
    };
  }, [sortedItems.length]);

  // 行点击
  const handleRowClick = (item: TrashEntry, e: React.MouseEvent) => {
    if (e.shiftKey) { trashRangeSelect(item.itemPath); return; }
    if (e.ctrlKey || e.metaKey) { trashToggleSelect(item.itemPath); return; }
    if (trashSelected.size === 1 && trashSelected.has(item.itemPath)) {
      trashClearSelection();
    } else {
      trashSelectOne(item.itemPath);
    }
  };

  // 右键菜单
  const handleCtxMenu = (e: React.MouseEvent, item: TrashEntry) => {
    e.preventDefault();
    e.stopPropagation();
    if (!trashSelected.has(item.itemPath)) trashSelectOne(item.itemPath);
    setCtxMenu({ itemPath: item.itemPath, x: e.clientX, y: e.clientY });
  };

  return (
    <div className="trash-list" ref={listRef}>
      <div style={{ position: 'relative', height: sortedItems.length * rowHeight }}>
        {sortedItems.slice(start, end).map((item, offset) => {
          const index = start + offset;
          return (
            <div
              key={item.itemPath}
              style={{ height: rowHeight, transform: `translateY(${index * rowHeight}px)` }}
              data-index={index}
              className={`trash-row ${index % 2 ? 'striped' : ''} ${trashSelected.has(item.itemPath) ? 'selected' : ''}`}
              onClick={(e) => handleRowClick(item, e)}
              onContextMenu={(e) => handleCtxMenu(e, item)}
              onDoubleClick={() => { void restoreTrashItems([item.itemPath]); }}
              title={`原始路径: ${item.originalPath ?? '未知'}\n回收站路径: ${item.itemPath}`}
            >
              <div className="col col-name">
                <span className="row-icon">{item.isDirectory ? <FolderGlyph /> : <FileGlyph ext={item.name.match(/\.[^.]+$/)?.[0] ?? ''} />}</span>
                <span className="row-name">{item.name}</span>
              </div>
              <div className="col col-size">{item.isDirectory ? '—' : formatSize(item.size)}</div>
              <div className="col col-mtime">{formatDate(item.deletedTime)}</div>
              <div className="col col-orig-path" title={item.originalPath ?? '未知'}>
                {item.originalPath ?? <span className="trash-unknown-path">未知</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

export function TrashToolbar() {
  const count = useFileStore((s) => s.trashItems.length);
  const loading = useFileStore((s) => s.trashLoading);
  const error = useFileStore((s) => s.trashError);
  const loadTrash = useFileStore((s) => s.loadTrash);
  const [confirm, setConfirm] = useState(false);
  const close = useCallback(() => setConfirm(false), []);
  return (
    <div className="trash-toolbar" data-no-context-menu>
      <span className="trash-title"><Trash2 size={19} aria-hidden /> 回收站</span>
      <div className="trash-toolbar-actions">
        {loading && count > 0 && <span role="status" className="trash-pane-loading trash-refresh-status">刷新中…</span>}
        <button className="trash-refresh-btn" disabled={loading} onClick={() => void loadTrash()} title="刷新 (F5)" aria-label="刷新回收站">
          <RefreshCw size={16} aria-hidden />
        </button>
        <button className="trash-empty-btn" onClick={() => setConfirm(true)} disabled={loading || !!error || !count} title="清空回收站">
          清空
        </button>
      </div>
      {confirm && createPortal(<EmptyTrashConfirmation count={count} close={close} />, document.body)}
    </div>
  );
}

function EmptyTrashConfirmation({ count, close }: { count: number; close: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useModal(panel, close);
  return (
    <div className="ui-overlay confirm-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={panel} className="ui-surface confirm-dialog" role="alertdialog" aria-modal="true" aria-label="清空回收站">
        <div className="confirm-title"><span className="confirm-icon"><TriangleAlert size={28} aria-hidden /></span>清空回收站</div>
        <div className="confirm-message">要永久删除回收站中的全部 {count} 项吗？</div>
        <div className="confirm-warning">清空后无法恢复这些项目。</div>
        <div className="confirm-actions">
          <button className="ui-control-button confirm-btn" onClick={close}>取消</button>
          <button className="ui-control-button confirm-btn confirm-btn-danger" onClick={() => {
            close();
            void useFileStore.getState().emptyTrash();
          }}>清空</button>
        </div>
      </div>
    </div>
  );
}

// =================== Sort Header ===================

function SortTh({
  field, label, sortBy, sortDir, onSort, className,
}: {
  field: TrashSortField;
  label: string;
  sortBy: TrashSortField;
  sortDir: TrashSortDir;
  onSort: (f: TrashSortField) => void;
  className: string;
}) {
  const active = sortBy === field;
  const SortIcon = sortDir === 'asc' ? ChevronUp : ChevronDown;
  return (
    <button
      type="button"
      className={`${className} sort-header ${active ? 'sort-active' : ''}`}
      onClick={() => onSort(field)}
      title={`按${label}排序`}
    >
      {label}{active && <SortIcon size={12} className="sort-arrow" aria-hidden="true" />}
    </button>
  );
}

// =================== Helpers ===================

function formatSize(bytes: number): string {
  if (bytes === 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(ms: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}
