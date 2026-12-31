/**
 * 状态栏
 *
 * P1: 项目数、选中数、排序方式、视图模式
 * P2: 加 layout 提示(active pane index / total panes)
 * P3: 加 clipboard 状态(copy / cut 模式 + 计数)+ 进度提示
 * P4: 加搜索过滤提示 + 全局搜索快捷键提示(Ctrl+P)
 */
import { uiText } from '@tabula/core/locale';
import './StatusBar.css';
import { useKeyboardPane } from '../features/file-list/use-keyboard-pane';
import { useResultStats } from '../features/library/library';
import { useFileStore, type SortField } from '../stores/file-store';
import { basename } from '../stores/file/paths';
import { copyBlockReason } from '../features/file-list/file-drag';
import { useLayoutStore } from '../stores/layout-store';
import { ThemeToggle } from './ThemeToggle';
import { TransferPanel } from './TransferPanel';
import { Link2, Copy, Scissors, Search, LoaderCircle, X } from 'lucide-react';

function FileCopyHint() {
  const drag = useFileStore(s => s.dragState);
  if (!drag?.targetPath) return null;
  const link = drag.effect === 'link';
  const reason = !link ? copyBlockReason(drag.paths, drag.targetPath) : undefined;
  return (
    <div className="file-copy-hint" role="status">
      {reason ?? <>
        {link ? <Link2 size={16} aria-hidden/> : <Copy size={16} aria-hidden />}
        {link ? uiText('为 ')+drag.paths.length+uiText(' 项创建快捷方式到') : uiText('复制 ')+drag.paths.length+uiText(' 项到')}
        <strong>{basename(drag.targetPath) || drag.targetPath}</strong>
      </>}
    </div>
  );
}

const SORT_LABELS: Record<SortField, string> = {
  name: uiText('名称'),
  size: uiText('大小'),
  mtime: uiText('修改时间'),
  type: uiText('类型'),
};

function ItemCounts({ activePaneId, inTrash }: { activePaneId: string; inTrash: boolean }) {
  const results = useResultStats(stats => stats[activePaneId]);
  const count = useFileStore(s => inTrash ? s.trashItems.length : results?.count ?? s.panes[activePaneId]?.entries.length ?? 0);
  const paneSelection = useKeyboardPane(activePaneId, () => useFileStore.getState().panes[activePaneId]?.selectedPaths.size ?? 0);
  const selectedTrash = useFileStore(s => inTrash ? s.trashSelectedPaths.size : 0);
  const selectedCount = inTrash ? selectedTrash : results?.selected ?? paneSelection;
  return <>
    {count} {uiText("项")}{selectedCount > 0 ? <strong className="status-selected"> {uiText("· 已选")} {selectedCount}</strong> : null}
  </>;
}

export function StatusBar({
  inTrash,
  paneCount,
  activePaneIndex,
}: {
  inTrash: boolean;
  paneCount: number;
  activePaneIndex: number;
}) {
  const activePaneId = useLayoutStore(s => s.activePaneId);
  const sortBy = useFileStore(s => s.panes[activePaneId]?.sortBy ?? s.sortBy);
  const sortDir = useFileStore(s => s.panes[activePaneId]?.sortDir !== undefined ? s.panes[activePaneId].sortDir! : s.sortDir);
  const sortDirText = sortDir === 'asc' ? '↑' : sortDir === 'desc' ? '↓' : uiText('(无)');
  const clipboard = useFileStore((s) => s.clipboard);
  const progress = useFileStore((s) => s.progress);
  const searchQuery = useFileStore((s) => s.panes[activePaneId]?.searchQuery ?? '');
  const clearSearch = useFileStore((s) => s.clearSearch);
  return (
    <div className="status-bar">
      <FileCopyHint />
      <div className="status-left">
        <span className="status-item">
          <ItemCounts activePaneId={activePaneId} inTrash={inTrash} />
        </span>
        {!inTrash && searchQuery && (
          <>
            <span className="status-divider">·</span>
            <span
              className="status-item status-filter"
              title={uiText`当前目录过滤: ${searchQuery}`}
            >
              <Search size={12} /> {uiText("过滤:")} <strong>{searchQuery}</strong>
              <button
                className="status-filter-clear"
                onClick={() => clearSearch(activePaneId)}
                title={uiText("清空过滤")}
              >
                <X size={11} />
              </button>
            </span>
          </>
        )}
        {clipboard && clipboard.paths.length > 0 && (
          <>
            <span className="status-divider">·</span>
            <span
              className={`status-item status-clipboard ${
                clipboard.mode === 'cut' ? 'status-clipboard-cut' : ''
              }`}
              title={
                clipboard.mode === 'cut'
                  ? uiText`将粘贴 ${clipboard.paths.length} 项(按 Ctrl+V 粘贴到当前目录)`
                  : uiText`已复制 ${clipboard.paths.length} 项(可粘贴)`
              }
            >
              {clipboard.mode === 'cut' ? <Scissors size={12} /> : <Copy size={12} />} {clipboard.mode === 'cut' ? uiText('将粘贴') : uiText('已复制')} {clipboard.paths.length} {uiText("项")}
            </span>
          </>
        )}
        {progress && (
          <>
            <span className="status-divider">·</span>
            <span className="status-item status-progress" title={progress.message}>
              <LoaderCircle size={12} /> {progress.message}
            </span>
          </>
        )}
      </div>
      <div className="status-right">
        <TransferPanel />
        {!inTrash && (
          <span className="status-item" title={uiText`排序:${SORT_LABELS[sortBy]} ${sortDirText}`}>
            {SORT_LABELS[sortBy]} {sortDirText}
          </span>
        )}
        {paneCount > 1 && (
          <span className="status-item" title={uiText`当前窗格 ${activePaneIndex}，共 ${paneCount} 个窗格`}>
            {uiText("窗格")} {activePaneIndex} / {paneCount}
          </span>
        )}
        <ThemeToggle />
      </div>
    </div>
  );
}
