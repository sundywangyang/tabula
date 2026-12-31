/**
 * 回收站视图 (P3)
 *
 * 当 pane 的 active tab path 为 `trash:///` 时渲染此组件。
 * 显示回收站条目列表，支持排序、右键菜单、键盘快捷键。
 */
import { language } from '@tabula/core/locale';
import { uiText } from '@tabula/core/locale';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModal } from '../../components/use-modal';
import type { TrashEntry } from '@tabula/bridge';
import { FileGlyph, FolderGlyph } from '../../components/FileGlyph';
import { FolderInput, Search, X, ChevronDown, ChevronUp, RefreshCw, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import { useFileStore } from '../../stores/file-store';
import { filterTrashEntries } from '../../stores/file/trash-slice';
import { requestDeletion } from '../../stores/file/deletion';
import './TrashPane.css';

export type TrashSortField = 'name' | 'size' | 'deletedTime';
export type TrashSortDir = 'asc' | 'desc';

const nameOrder = new Intl.Collator(language(), { numeric: true, sensitivity: 'base' });

interface Props {
  paneId: string;
}

export function TrashPane({ paneId }: Props) {
  const trashItems = useFileStore((s) => s.trashItems);
  const trashLoading = useFileStore((s) => s.trashLoading);
  const trashError = useFileStore((s) => s.trashError);
  const trashNotice = useFileStore((s) => s.trashNotice);
  const trashSelected = useFileStore((s) => s.trashSelectedPaths);

  const loadTrash = useFileStore((s) => s.loadTrash);
  const restoreTrashItems = useFileStore((s) => s.restoreTrashItems);

  const filter = useFileStore(s => s.trashFilter);
  const updateFilter = useFileStore(s => s.filterTrash);
  const search = useRef<HTMLInputElement>(null);
  const [destination, setDestination] = useState<{ paths: string[]; folder: string; snapshot: TrashEntry[] } | null>(null);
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
    const list = [...filterTrashEntries(trashItems, filter)];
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
  }, [trashItems, sortBy, sortDir, filter]);

  const cycleSort = (field: TrashSortField) => {
    if (sortBy !== field) { setSortBy(field); setSortDir('asc'); }
    else { setSortDir((d) => (d === 'asc' ? 'desc' : 'asc')); }
  };

  const selectedCount = trashSelected.size > 1 ? ' ' + trashSelected.size + uiText(' 项') : '';
  // Both delete shortcuts go through the keymap. Restore is an explicit action.
  async function actOnSelection(action: 'restore' | 'restoreTo' | 'delete') {
    setCtxMenu(null);
    if (!ctxMenu || !trashSelected.has(ctxMenu.itemPath)) return;
    if (action === 'restoreTo') {
      const folder = await window.tabula.fs.pickDirectory();
      if (folder) setDestination({ folder, paths: [...trashSelected], snapshot: trashItems });
      return;
    }
    if (action === 'restore') void restoreTrashItems([...trashSelected]);
    else requestDeletion(paneId, true);
  }

  // 自动 focus
  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (filter && !trashLoading && containerRef.current?.closest('.pane-focused')) {
      search.current?.focus(); search.current?.select();
    }
  }, [filter?.focus]);

  if (trashLoading && !trashItems.length) {
    return (
      <div className="trash-pane" ref={containerRef} tabIndex={0}>
        <div className="trash-pane-loading" role="status">
          <Trash2 size={36} strokeWidth={1.25} aria-hidden="true" />
          <div>{uiText("正在读取回收站…")}</div>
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
          <button className="trash-retry-btn" onClick={() => void loadTrash()}>{uiText("重试")}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="trash-pane" ref={containerRef} tabIndex={0} aria-busy={trashLoading}>
      {trashNotice && <div className="trash-notice" role="alert">
        <TriangleAlert size={15} aria-hidden />
        <span>{trashNotice}</span>
        <button className="trash-retry-btn" disabled={trashLoading} onClick={() => void loadTrash()}>{uiText("刷新")}</button>
      </div>}
      {destination && createPortal(<RestoreDestination folder={destination.folder} count={destination.paths.length}
        finish={confirmed => {
          setDestination(null);
          if (!confirmed) return;
          const current = useFileStore.getState();
          if (current.trashItems !== destination.snapshot || current.trashLoading)
            return void current.showToast(uiText('回收站内容已变化，请重新选择'), 'warn');
          void restoreTrashItems(destination.paths, destination.folder);
        }} />, document.body)}
      {filter && <div className="trash-filter" role="search" onKeyDown={e => {
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.stopPropagation(); e.preventDefault();
          if (e.key === 'Escape') updateFilter(null);
          containerRef.current?.focus();
        }
      }}>
        <input ref={search} aria-label={uiText("回收站名称")} placeholder={uiText("名称")} value={filter.name} onChange={e => updateFilter({ name: e.target.value })} />
        <input aria-label={uiText("回收站原路径")} placeholder={uiText("原路径")} value={filter.path} onChange={e => updateFilter({ path: e.target.value })} />
        <label>{uiText("删除日期")} <input type="date" aria-label={uiText("开始日期")} value={filter.from} max={filter.to} onChange={e => updateFilter({ from: e.target.value })} /></label>
        <label>{uiText("至")} <input type="date" aria-label={uiText("结束日期")} value={filter.to} min={filter.from} onChange={e => updateFilter({ to: e.target.value })} /></label>
        <span role="status">{sortedItems.length} / {trashItems.length} {uiText("项")}</span>
        <button className="trash-refresh-btn" title={uiText("清除筛选")} onClick={() => updateFilter(null)}><X size={15} /></button>
      </div>}
      {/* 表头 */}
      <div className="trash-header">
        <SortTh field="name" label={uiText("名称")} sortBy={sortBy} sortDir={sortDir} onSort={cycleSort} className="col-name" />
        <SortTh field="size" label={uiText("大小")} sortBy={sortBy} sortDir={sortDir} onSort={cycleSort} className="col-size" />
        <SortTh field="deletedTime" label={uiText("删除时间")} sortBy={sortBy} sortDir={sortDir} onSort={cycleSort} className="col-mtime" />
        <div className="col col-orig-path">{uiText("原路径")}</div>
      </div>

      {/* 列表 */}
      {sortedItems.length === 0 ? (
        <div className="trash-empty">
          <div className="trash-empty-icon"><Trash2 size={42} strokeWidth={1.25} aria-hidden="true" /></div>
          <div>{trashItems.length ? uiText('没有符合筛选条件的项目') : trashNotice ? uiText('当前未列出项目，请刷新核对') : uiText('回收站为空')}</div>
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
            onClick={() => actOnSelection('restore')}
          >
            <RotateCcw size={14} aria-hidden="true" /> {uiText("恢复")}{selectedCount}
          </button>
          <button className="sidebar-ctxmenu-item" onClick={() => void actOnSelection('restoreTo')}>
            <FolderInput size={14} aria-hidden /> {uiText("还原到指定目录…")}
          </button>
          <button
            className="sidebar-ctxmenu-item danger"
            onClick={() => actOnSelection('delete')}
          >
            <Trash2 size={14} aria-hidden="true" /> {uiText("永久删除")}{selectedCount}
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
  const anchor = useRef<string | null>(null);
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
    if (e.shiftKey) {
      if (!anchor.current || !trashSelected.has(anchor.current)) anchor.current = item.itemPath;
      trashRangeSelect(item.itemPath, sortedItems, anchor.current, e.ctrlKey || e.metaKey);
      return;
    }
    anchor.current = item.itemPath;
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
    if (!trashSelected.has(item.itemPath)) {
      anchor.current = item.itemPath;
      trashSelectOne(item.itemPath);
    }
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
              title={uiText`原始路径: ${item.originalPath ?? uiText('未知')}\n回收站路径: ${item.itemPath}`}
            >
              <div className="col col-name">
                <span className="row-icon">{item.isDirectory ? <FolderGlyph /> : <FileGlyph ext={item.name.match(/\.[^.]+$/)?.[0] ?? ''} />}</span>
                <span className="row-name">{item.name}</span>
              </div>
              <div className="col col-size">{item.isDirectory ? '—' : formatSize(item.size)}</div>
              <div className="col col-mtime">{formatDate(item.deletedTime)}</div>
              <div className="col col-orig-path" title={item.originalPath ?? uiText('未知')}>
                {item.originalPath ?? <span className="trash-unknown-path">{uiText("未知")}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

function RestoreDestination({ folder, count, finish }: { folder: string; count: number; finish: (ok: boolean) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const cancel = useCallback(() => finish(false), [finish]);
  useModal(panel, cancel);
  return <div className="ui-overlay confirm-overlay">
    <div className="ui-surface confirm-dialog" ref={panel} role="alertdialog" aria-modal="true" aria-label={uiText("还原到指定目录")}>
      <div className="confirm-title">{uiText("还原")} {count} {uiText("项到指定目录")}</div>
      <div className="confirm-message" style={{ overflowWrap: 'anywhere' }}>{folder}</div>
      <p>{uiText("如有同名项目，将自动添加序号，保留两份。")}</p>
      <div className="confirm-actions">
        <button className="ui-control-button confirm-btn" onClick={cancel}>{uiText("取消")}</button>
        <button className="ui-control-button confirm-btn" onClick={() => finish(true)}>{uiText("还原")}</button>
      </div>
    </div>
  </div>;
}

export function TrashToolbar() {
  const filtering = useFileStore(s => !!s.trashFilter);
  const count = useFileStore((s) => s.trashItems.length);
  const loading = useFileStore((s) => s.trashLoading);
  const error = useFileStore((s) => s.trashError);
  const loadTrash = useFileStore((s) => s.loadTrash);
  const [confirm, setConfirm] = useState(false);
  const close = useCallback(() => setConfirm(false), []);
  return (
    <div className="trash-toolbar" data-no-context-menu>
      <span className="trash-title"><Trash2 size={19} aria-hidden /> {uiText("回收站")}</span>
      <div className="trash-toolbar-actions">
        {loading && count > 0 && <span role="status" className="trash-pane-loading trash-refresh-status">{uiText("处理中…")}</span>}
        <button className="trash-refresh-btn" aria-label={uiText("筛选回收站")} aria-pressed={filtering} title={uiText("筛选回收站 (Ctrl+F)")}
          onClick={() => useFileStore.getState().openTrashFilter()}><Search size={16} /></button>
        <button className="trash-refresh-btn" disabled={loading} onClick={() => void loadTrash()} title={uiText("刷新 (F5)")} aria-label={uiText("刷新回收站")}>
          <RefreshCw size={16} aria-hidden />
        </button>
        <button className="trash-empty-btn" onClick={() => setConfirm(true)} disabled={loading || !!error || !count || filtering} title={filtering ? uiText('请先关闭筛选以清空整个回收站') : uiText('清空回收站')}>
          {uiText("清空")}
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
      <div ref={panel} className="ui-surface confirm-dialog" role="alertdialog" aria-modal="true" aria-label={uiText("清空回收站")}>
        <div className="confirm-title"><span className="confirm-icon"><TriangleAlert size={28} aria-hidden /></span>{uiText("清空回收站")}</div>
        <div className="confirm-message">{uiText("要永久删除回收站中的全部")} {count} {uiText("项吗？")}</div>
        <div className="confirm-warning">{uiText("清空后无法恢复这些项目。")}</div>
        <div className="confirm-actions">
          <button className="ui-control-button confirm-btn" onClick={close}>{uiText("取消")}</button>
          <button className="ui-control-button confirm-btn confirm-btn-danger" onClick={() => {
            close();
            void useFileStore.getState().emptyTrash();
          }}>{uiText("清空")}</button>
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
      title={uiText`按${label}排序`}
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
