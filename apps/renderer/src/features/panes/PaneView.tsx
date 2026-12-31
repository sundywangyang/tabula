/**
 * 窗格视图(叶子节点)
 *
 * 结构:
 * - TabBar(一条 tab chips)
 * - Toolbar / FileList / 底部 Breadcrumb
 *
 * 焦点 pane 通过选中态和标签前景区分。
 * activeTab.path 变化会触发 file-store.loadDir(用 useEffect 监听)。
 *
 * P2 v2: 拖动 tab 到 pane 边缘 = 「拖出新建窗口」。
 *  - 右边缘(右侧 80px 列)→ 右侧「拖出新建窗口」虚线占位
 *  - 下边缘(底部 80px 行)→ 底部「拖出新建窗口」虚线占位
 *  - drop → 调 window.tabula.windows.openWithTab + 从源 pane 移除 tab
 */
import { uiText } from '@tabula/core/locale';
import { lazy, Suspense, useEffect, useRef, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { LibraryPage } from '../library/LibraryPage';
import { HOME } from '../library/library';
import { canPatchListing, watchQueue } from '../../stores/file/live-directory';
import { locationKey, virtualPage } from '../../stores/file/locations';
import { FolderGlyph } from '../../components/FileGlyph';
import type { LayoutNode, Tab } from '@tabula/bridge';
import { Breadcrumb } from '../../components/Breadcrumb';
import { Toolbar } from '../../components/Toolbar';
import { SelectionInfo } from './SelectionInfo';
import { FileList } from '../file-list/FileList';
import { TrashPane, TrashToolbar } from '../trash/TrashPane';
import { useFileStore, type BreadcrumbSegment } from '../../stores/file-store';
import { useLayoutStore } from '../../stores/layout-store';
import { TabBar, TAB_DND_MIME, type TabDragPayload } from './TabBar';
import './PaneView.css';

const TRASH_PATH = 'trash:///';

const isTrashPane = (path?: string): boolean => path === TRASH_PATH;

const EDGE_THRESHOLD = 80; // px

const DockedPreview = lazy(() => import('../preview/PreviewPanel').then(m => ({ default: m.DockedPreview })));

export function PaneView({
  paneId,
  pane,
}: {
  paneId: string;
  pane: Extract<LayoutNode, { type: 'pane' }>;
}) {
  const activePaneId = useLayoutStore((s) => s.activePaneId);
  const focusPane = useLayoutStore((s) => s.pane.focusPane);
  const replaceTabPath = useLayoutStore((s) => s.pane.replaceTabPath);
  const closeTab = useLayoutStore((s) => s.pane.closeTab);
  const ensurePane = useFileStore((s) => s.ensurePane);

  const tabDrag = useLayoutStore((s) => s.tabDrag);
  const setDropEdge = useLayoutStore((s) => s.tabDragOps.setDropEdge);
  const tabDragEnd = useLayoutStore((s) => s.tabDragOps.end);

  const currentPath = useFileStore(s => s.panes[paneId]?.currentPath);
  const loading = useFileStore(s => s.panes[paneId]?.loading);
  const error = useFileStore(s => s.panes[paneId]?.error);
  const segments = useFileStore(s => s.panes[paneId]?.breadcrumb);
  const loadDir = useFileStore((s) => s.loadDir);

  const pathVisible = useFileStore(s => s.pathVisible);
  const info = useFileStore(s => s.infoPane === paneId);
  const preview = useFileStore(s => s.sidePreviewPane === paneId);
  const isFocused = activePaneId === paneId;
  const containerRef = useRef<HTMLDivElement>(null);

  // 挂载时确保 file-store 有 pane 数据空壳
  useEffect(() => {
    void ensurePane(paneId);
  }, [paneId, ensurePane]);

  // 监听 active tab path 变化:触发 loadDir(初始/切换 tab / goBack / goForward)
  // 非焦点 pane 不主动加载,节省启动时间和网络,等用户聚焦时再加载。
  const activeTab: Tab | undefined = pane.tabs.find((t) => t.id === pane.activeTabId);
  const activeTabPath = activeTab?.path;
  const isTrash = isTrashPane(activeTabPath);
  const isHome = activeTabPath === HOME;
  const library = virtualPage(activeTabPath);
  useEffect(() => {
    const path = currentPath;
    if (!path || loading || error || isTrash || virtualPage(path) || path !== activeTabPath || !window.tabula.fs.watchDirectory) return;
    const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let active = true;
    const pane = useFileStore.getState().panes[paneId];
    const incremental = !!pane && canPatchListing(pane.entries);
    const update = watchQueue(async names => {
      const files = useFileStore.getState();
      if (!active || files.panes[paneId]?.currentPath !== path) return;
      if (names) await files.watchBatch(paneId, path, token, names, () => active);
      else await files.refresh(paneId, true);
    });
    const off = window.tabula.fs.onDirectoryChanged((event) => {
      if (!active || event.paneId !== paneId || event.token !== token || event.path !== path) return;
      if (event.error) {
        useFileStore.getState().showToast(uiText`目录自动刷新不可用: ${event.error}；请手动刷新`, 'warn', 4000);
        return;
      }
      void update(event.names);
    });
    void window.tabula.fs.watchDirectory(paneId, path, token, incremental).then((result) => {
      if (active && !result.ok) useFileStore.getState().showToast(uiText`目录自动刷新不可用: ${result.error.message}；请手动刷新`, 'warn', 4000);
    }).catch((error) => { if (active) useFileStore.getState().showToast(uiText`目录自动刷新不可用: ${String(error)}；请手动刷新`, 'warn', 4000); });
    return () => { active = false; off(); void window.tabula.fs.unwatchDirectory(paneId, token).catch(() => undefined); };
  }, [paneId, currentPath, loading, error, activeTabPath, activeTab?.id, isTrash]);
  useEffect(() => {
    if (!activeTab) return;
    if (!activeTabPath) return;

    const cur = useFileStore.getState().panes[paneId];
    if (cur?.currentPath !== activeTabPath || cur.location !== locationKey(activeTab.id, activeTabPath)) {
      void loadDir(paneId, activeTabPath);
    }
  }, [paneId, activeTab, activeTabPath, loadDir, isFocused, isTrash]);

  // 全局兜底: tab 拖动走 Pointer Events,在 TabBar 内部用 ref 追踪 + window 监听器
  // 不需要 PaneView 这层兜底了 (Pointer Events useEffect 在 TabBar 内部处理 cleanup)

  const onFocusPane = () => {
    if (!isFocused) {
      // 关键修复: 用 requestAnimationFrame 把 focus 推迟到下一帧
      // 这样 mousedown → dragstart 完整事件链不受 React 重渲染干扰
      // (setTimeout 0 在某些情况下会跟 dragstart 竞争, rAF 更稳定)
      requestAnimationFrame(() => focusPane(paneId));
    }
  };

  const handleOpen = async () => {
    const p = await window.tabula.fs.pickDirectory();
    if (p) {
      if (activeTab) {
        replaceTabPath(paneId, activeTab.id, p);
      } else {
        void loadDir(paneId, p);
      }
    }
  };

  // 面包屑
  const breadcrumb: BreadcrumbSegment[] = segments ?? [];

  // =================== P2 v2: pane 边缘拖出 ===================

  /** 根据鼠标位置判断在哪条边缘(right/bottom/null) */
  const detectEdge = (
    clientX: number,
    clientY: number,
    rect: DOMRect,
  ): 'right' | 'bottom' | null => {
    const distRight = rect.right - clientX;
    const distBottom = rect.bottom - clientY;
    // 在右边缘带 且 比下边缘带近
    if (distRight <= EDGE_THRESHOLD && distRight <= distBottom) return 'right';
    if (distBottom <= EDGE_THRESHOLD) return 'bottom';
    return null;
  };

  const onContainerDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!tabDrag) return;
    if (!e.dataTransfer.types.includes(TAB_DND_MIME)) return;
    // 文件拖放(FileList 会处理)+ tab 拖动 但光标在 tab chip 上(chip 自己会处理)
    // 都不要在这接。我们只在「光标在边缘带」时介入。
    const rect = e.currentTarget.getBoundingClientRect();
    const edge = detectEdge(e.clientX, e.clientY, rect);
    if (!edge) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (tabDrag.dropEdge !== edge) {
      setDropEdge(edge);
    }
  };

  const onContainerDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!tabDrag) return;
    // 简单粗暴:leave 到 pane 外部时清掉(因为嵌套元素 dragleave 会抖动,这里只清 edge)
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    if (tabDrag.dropEdge) {
      setDropEdge(null);
    }
  };

  const onContainerDrop = async (e: ReactDragEvent<HTMLDivElement>) => {
    if (!tabDrag) return;
    const payloadStr = e.dataTransfer.getData(TAB_DND_MIME);
    if (!payloadStr) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const edge = detectEdge(e.clientX, e.clientY, rect);
    if (!edge) {
      // 不在边缘,不该在这 drop(可能由 tab chip 抢走了);忽略
      tabDragEnd();
      return;
    }
    let payload: TabDragPayload;
    try {
      payload = JSON.parse(payloadStr) as TabDragPayload;
    } catch {
      tabDragEnd();
      return;
    }
    // 在源 pane 找到这个 tab,取 path
    const layout = useLayoutStore.getState().rootLayout;
    let movedTab: Tab | null = null;
    const walk = (n: LayoutNode): boolean => {
      if (n.type === 'pane') {
        if (n.id === payload.paneId) {
          movedTab = n.tabs.find((t) => t.id === payload.tabId) ?? null;
          return movedTab !== null;
        }
        return false;
      }
      return n.children.some(walk);
    };
    walk(layout);
    if (!movedTab) {
      tabDragEnd();
      return;
    }
    const tab = movedTab as Tab;
    const initialPath = tab.path ?? '';
    const title = tab.title;

    // 从源 pane 移除
    closeTab(payload.paneId, payload.tabId);

    // 开新窗口
    try {
      if (initialPath) {
        await window.tabula.windows.openWithTab({ initialPath, title });
      } else {
        // 没有 path(预览 tab 等),退化为普通开窗
        await window.tabula.windows.open();
      }
    } catch (err) {
      console.warn('[PaneView] openWithTab failed', err);
      useFileStore.getState().showToast(uiText`拖出到新窗口失败: ${String(err)}`, 'error', 4000);
    } finally {
      tabDragEnd();
    }
  };

  const showRightZone = tabDrag?.dropEdge === 'right';
  const showBottomZone = tabDrag?.dropEdge === 'bottom';

  // 禁用 chrome 区域(tabs/breadcrumb/toolbar)上的右键 context menu
  // 这些是 UI 布局区,不需要原生右键菜单
  const blockContextMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
  };

  return (
    <div
      ref={containerRef}
      className={`pane-view ${isFocused ? 'pane-focused' : 'pane-unfocused'} ${
        tabDrag ? 'pane-drag-active' : ''
      }`}
      onMouseDown={onFocusPane}
      onMouseDownCapture={(event) => {
        if (event.button !== 3 && event.button !== 4) return;
        const target = event.target as HTMLElement;
        if (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
        event.preventDefault();
        focusPane(paneId);
        const navigation = useLayoutStore.getState().pane;
        if (event.button === 3) navigation.goBack(paneId); else navigation.goForward(paneId);
      }}
      data-pane-id={paneId}
      onDragOver={onContainerDragOver}
      onDragLeave={onContainerDragLeave}
      onDrop={onContainerDrop}
    >
      {isTrash ? <TrashToolbar /> : library && !isHome ? (
        <div className="library-bar">
          <strong>{activeTab?.title}</strong>
          <button onClick={() => void useFileStore.getState().openGlobalSearch()}>{uiText("搜索文件")}</button>
          <button onClick={handleOpen}>{uiText("打开文件夹…")}</button>
        </div>
      ) : (
        <Toolbar key={isHome ? 'home' : 'folder'} paneId={paneId} home={isHome ? { openFolder: handleOpen } : undefined} />
      )}
      <div
        className={`tab-bar-wrap ${tabDrag ? 'is-dragging' : ''}`}
        data-no-context-menu
        onContextMenu={blockContextMenu}
      >
        <TabBar paneId={paneId} pane={pane} />
      </div>

      <div className={'pane-content' + ((preview || info) && !isTrash && !library ? ' show-side' : '')}>
        {/* 空窗格(无 tabs):显示引导提示 */}
        {pane.activeTabId === null ? (
          <div className="pane-empty-state">
            <div className="pane-empty-icon"><FolderGlyph size={64} /></div>
            <div className="pane-empty-title">{uiText("暂无打开的文件夹")}</div>
            <div className="pane-empty-hint">{uiText("双击任意文件夹或在地址栏输入路径开始浏览")}</div>
          </div>
        ) : library ? (
          <LibraryPage paneId={paneId} query={activeTab?.resultQuery} path={activeTabPath!} key={activeTabPath} />
        ) : isTrash ? (
          <TrashPane paneId={paneId} />
        ) : (
          <>
            <FileList
              paneId={paneId}
              onOpenEntry={entry => void useFileStore.getState().openEntry(paneId, entry)}
            />
            {info && <SelectionInfo paneId={paneId}/>}
            {preview && !info && <Suspense fallback={null}><DockedPreview paneId={paneId} /></Suspense>}
            {/* P3 右键菜单已上移至 App 顶层(全局单例) */}
          </>
        )}
      </div>

      {pathVisible && (!library || isHome) && !isTrash && (
        <div className="pane-pathbar" data-no-context-menu onContextMenu={blockContextMenu}>
          <Breadcrumb home={isHome} segments={breadcrumb} onNavigate={(p) => {
            if (activeTab) replaceTabPath(paneId, activeTab.id, p);
            else void loadDir(paneId, p);
          }} onOpenPicker={handleOpen} />
        </div>
      )}

      {/* P2 v2: 拖出新建窗口的虚线占位 */}
      {showRightZone && (
        <div className="pane-drop-zone pane-drop-zone-right" aria-hidden>
          <div className="drop-zone-label">{uiText("拖出新建窗口")}</div>
        </div>
      )}
      {showBottomZone && (
        <div className="pane-drop-zone pane-drop-zone-bottom" aria-hidden>
          <div className="drop-zone-label">{uiText("拖出新建窗口")}</div>
        </div>
      )}
    </div>
  );
}
