/**
 * 应用根组件
 *
 * P0: TitleBar + Sidebar + Main(单 pane)
 * P1: 主区域里塞 Toolbar / PathBar / StatusBar
 * P2: 主区域渲染 <LayoutView node={rootLayout}/> 树,根节点包含 PathBar(全局模态)
 * P3: 加 Toast / ConflictDialog / NewFolder Dialog / 批量删除确认 Dialog
 * P4: 加 PreviewPanel(单文件 Space 预览)+ GlobalSearch(Ctrl+P)+ 当前目录搜索(Ctrl+F)
 * P7: 加 PerfPanel(Ctrl+Shift+P)+ 首屏 paint 埋点 + 内存订阅
 * P7: 关键路径只 import TitleBar/Sidebar/PathBar/StatusBar/Toast/Conflict/Input/Confirm/PaneContainer
 *     重组件(Settings/PreviewPanel/GlobalSearch)走 React.lazy + Suspense 懒加载
 */
import { uiText } from '@tabula/core/locale';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useShelf } from './stores/file/shelf';
import { ensureStartupDirectory } from './stores/startup-directory';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { submitGroupFolder } from './stores/file/group-folder';
import { PathBar } from './components/PathBar';
import { StatusBar } from './components/StatusBar';
import { ToastHost } from './components/Toast';
import { layoutAction } from './layout-automation';
import { listenExternal } from './external-open';
import { AcrossPanes } from './components/AcrossPanes';
import { DeletionReport } from './components/DeletionReport';
import { ConflictDialog } from './components/ConflictDialog';
import { InputDialog } from './components/InputDialog';
import { NewTabDialog } from './components/NewTabDialog';
import { ConfirmDialog } from './components/ConfirmDialog';
import { confirmDeletion, deletionMessage, requestDeletion, type DeleteRequest } from './stores/file/deletion';
import { PropertiesPanel } from './features/file-list/PropertiesPanel';
import { BatchRenameDialog } from './features/file-list/BatchRenameDialog';
const FileToolsDialog = lazy(() => import('./features/tools/FileToolsDialog').then(module => ({ default: module.FileToolsDialog })));
import { ContextMenu } from './components/ContextMenu';
import { useExtensionRegistry } from './stores/extension-store';
import { ExtensionPanelView } from './components/ExtensionPanelView';
import { CommandPalette } from './features/command-palette/CommandPalette';
import { runCommandById } from './command-dispatcher';
import { handleNativeCloseTabCommand, handleShortcutKeyDown } from './keyboard-shortcuts';
import { IpcChannels } from '@tabula/bridge';
import { LayoutView } from './features/panes/PaneContainer';
import { PerfPanel } from './features/perf/PerfPanel';
import { UpdateNotification } from './features/update/UpdateNotification';
import { FolderDefault } from './features/settings/FolderDefault';
import { useFileStore } from './stores/file-store';
import { useLayoutStore } from './stores/layout-store';
import { useFavoritesStore } from './stores/favorites-store';
import { useThemeStore } from './stores/theme-store';
import { useKeymapStore } from './stores/keymap-store';
import { useUiDialogsStore } from './stores/ui-dialogs-store';
import { makeFolderTab } from './stores/file-store';
import { usePerfStore } from './stores/perf-store';
import { reportFirstPaint, pullStartupTimings } from './perf/perf-client';
import { getCachedRootPath, getCachedPlatform } from './platform-cache';
import './styles/app.css';

// P7:重组件懒加载(仅在用户首次触发时下载对应的 chunk)
// - PreviewPanel 仅在预览时加载，Markdown 代码高亮按需加载
// - GlobalSearch 仅 Ctrl+P 时加载
// - Settings 仅 Ctrl+, 时加载
const PreviewPanel = lazy(() =>
  import('./features/preview/PreviewPanel').then((m) => ({ default: m.PreviewPanel })),
);
const FileShelf = lazy(() => import('./features/organizer/FileShelf'));
const GlobalSearch = lazy(() =>
  import('./features/search/GlobalSearch').then((m) => ({ default: m.GlobalSearch })),
);
const Settings = lazy(() =>
  import('./features/settings/Settings').then((m) => ({ default: m.Settings })),
);

function FileOverlays() {
  const previewOpen = useFileStore(s => !!s.previewState);
  const shelfPane = useShelf(state => state.paneId);
  const searchOpen = useFileStore(s => s.globalSearch.open);
  return (
    <>
      {previewOpen && <Suspense fallback={null}><PreviewPanel /></Suspense>}
      {shelfPane && <Suspense fallback={null}><FileShelf paneId={shelfPane}/></Suspense>}
      {searchOpen && <Suspense fallback={null}><GlobalSearch /></Suspense>}
    </>
  );
}

export function App({ initialSidebarWidth }: { initialSidebarWidth?: number }) {
  useExtensionRegistry();
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const statusVisible = useFileStore(s => s.statusVisible);
  useEffect(()=>{
    const toggle = () => setSidebarVisible(value=>!value);
    window.addEventListener('tabula:toggle-sidebar',toggle);
    return ()=>window.removeEventListener('tabula:toggle-sidebar',toggle);
  },[]);
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    typeof initialSidebarWidth === 'number' ? Math.max(160, Math.min(480, initialSidebarWidth)) : 230);
  const sidebarWidthRef = useRef(sidebarWidth);
  const stopSidebarResize = useRef<(() => void) | null>(null);
  sidebarWidthRef.current = sidebarWidth;
  useEffect(() => () => stopSidebarResize.current?.(), []);
  const resizeSidebar = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX, startWidth = sidebarWidthRef.current;
    stopSidebarResize.current?.();
    const move = (next: PointerEvent) => {
      const width = Math.max(160, Math.min(480, startWidth + next.clientX - startX));
      sidebarWidthRef.current = width; setSidebarWidth(width);
    };
    const cleanup = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); stopSidebarResize.current = null; };
    const end = () => {
      cleanup();
      void window.tabula.config.set('sidebarWidth', sidebarWidthRef.current).catch(console.warn);
    };
    stopSidebarResize.current = cleanup;
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };

  // P3: dialog state — 集中到 ui-dialogs-store(P7 v1 收口),
  // 这样命令面板(runCommandById)也能直接驱动 dialog 开关,
  // 不用走 custom event 绕一圈。
  const groupSelection = useUiDialogsStore(s=>s.groupSelection);
  const newFolderOpen = useUiDialogsStore((s) => s.newFolderOpen);
  const setNewFolder = useUiDialogsStore((s) => s.setNewFolder);
  const newFileOpen = useUiDialogsStore((s) => s.newFileOpen);
  const newFileTargetPane = useUiDialogsStore((s) => s.newFileTargetPane);
  const setNewFile = useUiDialogsStore((s) => s.setNewFile);
  const newTargetPane = useUiDialogsStore((s) => s.newFolderTargetPane);
  const confirmDeleteOpen = useUiDialogsStore((s) => s.confirmDeleteOpen);
  const confirmDeleteData = useUiDialogsStore((s) => s.confirmDeleteData);
  const setConfirmDelete = useUiDialogsStore((s) => s.setConfirmDelete);
  const confirmPermanentDeleteOpen = useUiDialogsStore(
    (s) => s.confirmPermanentDeleteOpen,
  );
  const confirmPermanentDeleteData = useUiDialogsStore(
    (s) => s.confirmPermanentDeleteData,
  );
  const setConfirmPermanentDelete = useUiDialogsStore(
    (s) => s.setConfirmPermanentDelete,
  );
  const settingsOpen = useUiDialogsStore((s) => s.settingsOpen);
  const setSettingsOpen = useUiDialogsStore((s) => s.setSettingsOpen);

  // P3: 属性面板
  const propertiesPanel = useUiDialogsStore((s) => s.propertiesPanel);
  const toolsDialog = useUiDialogsStore(s => s.toolsDialog);
  const closeTools = useUiDialogsStore(s => s.closeTools);
  const closePropertiesPanel = useUiDialogsStore((s) => s.closePropertiesPanel);

  // P3: 批量重命名
  const batchRename = useUiDialogsStore((s) => s.batchRename);
  const closeBatchRename = useUiDialogsStore((s) => s.closeBatchRename);

  // file-store
  const loadDir = useFileStore((s) => s.loadDir);
  const refresh = useFileStore((s) => s.refresh);
  const ensurePane = useFileStore((s) => s.ensurePane);

  // P3
  const createFolder = useFileStore((s) => s.createFolder);
  const createFile = useFileStore((s) => s.createFile);

  // Validate folder entries separately from the Recycle Bin snapshot.
  const deletion = confirmPermanentDeleteData ?? confirmDeleteData;
  const targets = deletion?.bin ? undefined : deletion?.paths;
  const [checked, setChecked] = useState<{ paths: string[]; warning: string }>();
  useEffect(() => {
    if (!targets?.length) { setChecked(undefined); return; }
    let active = true;
    void (async () => {
      for (let start = 0; start < targets.length && active; start += 16) {
        const paths = targets.slice(start, start + 16);
        const exists = await Promise.all(paths.map(path => window.tabula.fs.exists(path).catch(() => false)));
        if (!active) return;
        const missing = exists.indexOf(false);
        if (missing !== -1) {
          setChecked({ paths: targets, warning: uiText('以下项目不存在或无法访问，操作可能中断：') + paths[missing] });
          return;
        }
      }
      if (active) setChecked({ paths: targets, warning: '' });
    })();
    return () => { active = false; };
  }, [targets]);
  const checkingTargets = !!targets?.length && checked?.paths !== targets;
  const deleteWarning = checkingTargets ? '' : checked?.warning ?? '';
  const getPanePath = useFileStore((s) => s.getPanePath);
  const showToast = useFileStore((s) => s.showToast);

  // P5
  const recordVisit = useFavoritesStore((s) => s.recordVisit);
  const themeSetEffective = useThemeStore((s) => s.setEffective);

  // P7 v1: 快捷键(从主进程拉命令 + 绑定)
  useEffect(() => window.tabula.shortcuts.onChanged?.(() => { void useKeymapStore.getState().refresh(); }), []);
  const hydrateKeymap = useKeymapStore((s) => s.hydrate);

  // layout-store
  const rootLayout = useLayoutStore((s) => s.rootLayout);
  const activePaneId = useLayoutStore((s) => s.activePaneId);
  const [readyForPaths, setReadyForPaths] = useState(false);
  useEffect(() => { if (readyForPaths) return listenExternal(); }, [readyForPaths]);
  const hydrated = useLayoutStore((s) => s.hydrated);
  useEffect(() => window.tabula.onLayoutRequest?.(layoutAction), []);

  const activePath = useFileStore(s => s.panes[activePaneId]?.currentPath ?? '');
  const pane = findPaneInLayout(rootLayout, activePaneId);
  const activeTabPath = pane?.type === 'pane' ? pane.tabs.find(tab => tab.id === pane.activeTabId)?.path : undefined;
  const inTrash = activeTabPath === 'trash:///';

  useEffect(() => {
    const unsubscribe = useFileStore.subscribe((next, previous) => {
      const ids = new Set([...Object.keys(next.panes), ...Object.keys(previous.panes)]);
      if ([...ids].some(id => {
        const a = next.panes[id], b = previous.panes[id];
        return !a || !b || a.currentPath !== b.currentPath || a.selectedPaths !== b.selectedPaths || a.cursorPath !== b.cursorPath;
      })) useLayoutStore.getState().queuePersist();
    });
    const flush = () => useLayoutStore.getState().persistOnUnload();
    window.addEventListener('beforeunload', flush);
    return () => { unsubscribe(); window.removeEventListener('beforeunload', flush); };
  }, []);

  // 所有 paneId(用于 StatusBar 提示)
  const paneCount = useLayoutStore((s) => s.countPanes());
  const activePaneIndex = useMemo(() => {
    const ids = useLayoutStore.getState().getAllPaneIds();
    const idx = ids.indexOf(activePaneId);
    return idx < 0 ? 1 : idx + 1;
  }, [activePaneId, rootLayout]);

  // 启动:加载配置 + 布局
  useEffect(() => {
    // React has committed the workspace. Hidden native windows can suspend rAF
    // until shown, so the paint measurement below must not gate visibility.
    void window.tabula.splash.ready();

    // P7 v1:订阅主进程推过来的内存采样;拉取启动计时
    const offMem = window.tabula.perf.onMemorySample((sample) => {
      usePerfStore.getState().setMemory(sample);
    });
    void pullStartupTimings().then(usePerfStore.getState().setStartupTimings).catch(() => undefined);

    void (async () => {
      if (getCachedPlatform()==='windows') void useFileStore.getState().syncFileClipboard();
      // P7 v1: 拉快捷键配置(electron-store 持久化的用户覆盖)
      await hydrateKeymap();

      // P2 v2: 检查 boot 路径(由 win:open-with-tab 注入的开窗初始路径)
      // 如果有,说明这个窗口是被「拖出 tab」开的,把 boot 路径记下来
      // 并写入当前 pane 的 path。
      let bootPath: string | null = null;
      try {
        bootPath = await window.tabula.windows.getBootPath();
      } catch {
        bootPath = null;
      }

      const layout = useLayoutStore.getState().rootLayout;
      const active = useLayoutStore.getState().activePaneId;
      const ids = useLayoutStore.getState().getAllPaneIds();
      await Promise.all(ids.map((id) => ensurePane(id)));
      const activePane = findPaneInLayout(layout, active);
      let initPath = '';
      if (activePane && activePane.type === 'pane' && activePane.activeTabId) {
        const tab = activePane.tabs.find((t) => t.id === activePane.activeTabId);
        if (tab?.path) {
          initPath = tab.path;
          // PaneView may already have started loading this path after hydration.
          // A second load would clear the selection just restored by the first.
          await ensureStartupDirectory(active, initPath);
        }
      }
      // P2 v2: boot 路径优先(被「拖出」开的窗口,默认 tab 替换为 boot 路径)
      if (bootPath) {
        // 找到当前 active pane + active tab,replace 它的 path
        const replaceable = findPaneInLayout(useLayoutStore.getState().rootLayout, active);
        if (replaceable?.type === 'pane' && replaceable.activeTabId) {
          useLayoutStore
            .getState()
            .pane.replaceTabPath(active, replaceable.activeTabId, bootPath);
          await loadDir(active, bootPath);
        }
        initPath = bootPath;
      } else if (!initPath) {
        initPath = getCachedRootPath();
        await loadDir(active, initPath);
        const newTab = makeFolderTab(initPath, uiText('主页'));
        useLayoutStore.getState().pane.openTab(active, newTab);
      }
      setReadyForPaths(true);
    })();

    // P7 v1:首次 paint 后上报(用双 rAF 等到下一帧 commit 完)
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        reportFirstPaint({ url: window.location.pathname });
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      offMem();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // P5: 跟随系统主题(mode === 'system' 时,监听 OS 主题变化)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const mode = useThemeStore.getState().mode;
      if (mode === 'system') {
        themeSetEffective(mq.matches ? 'dark' : 'light');
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [themeSetEffective]);

  // P5: 监听 active pane 路径变化 → 记录到 history
  useEffect(() => {
    if (!activePath) return;
    recordVisit(activePath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath]);

  // P3: 监听 toolbar 触发的"新建文件夹/文件"事件
  useEffect(() => {
    const onNewFolder = (e: Event) => {
      const detail = (e as CustomEvent).detail as { paneId: string };
      setNewFolder(true, detail.paneId);
    };
    const onNewFile = (e: Event) => {
      const detail = (e as CustomEvent).detail as { paneId: string };
      setNewFile(true, detail.paneId);
    };
    const onConfirmDelete = (e: Event) => {
      const { paneId, paths, permanent } = (e as CustomEvent<DeleteRequest>).detail;
      if (paths?.length) requestDeletion(paneId, permanent === true, paths);
    };
    // P7 v1 收口:主进程 `commands:run-command` 事件回推后,统一派发到
    // 命令执行器(与 App.tsx keydown handler 走同一条路径)。
    // 这里走 IPC 事件(`window.tabula.events.on` 订阅主进程 webContents.send),
    // 不是 window custom event。
    const offRunCommand = window.tabula.events.on<{ commandId: string }>(
      IpcChannels.COMMANDS_RUN_COMMAND,
      (payload) => {
        if (payload && typeof payload.commandId === 'string') {
          if (payload.commandId === 'tab.close') handleNativeCloseTabCommand();
          else runCommandById(payload.commandId);
        }
      },
    );
    window.addEventListener('tabula:new-folder', onNewFolder);
    window.addEventListener('tabula:new-file', onNewFile);
    window.addEventListener('tabula:confirm-delete', onConfirmDelete);

    // P3: 属性面板
    const onShowProperties = (e: Event) => {
      const detail = (e as CustomEvent<{ paneId: string; entry: import('@tabula/bridge').FsEntry }>).detail;
      useUiDialogsStore.getState().openPropertiesPanel(detail.paneId, detail.entry);
    };
    window.addEventListener('tabula:show-properties', onShowProperties);

    // P3: 批量重命名
    const onBatchRename = (e: Event) => {
      const detail = (e as CustomEvent<{ paneId: string; paths: string[]; names: string[] }>).detail;
      useUiDialogsStore.getState().openBatchRename(detail.paneId, detail.paths, detail.names);
    };
    window.addEventListener('tabula:batch-rename', onBatchRename);

    // Archive (压缩 / 解压) 进度推送
    const offArchiveUpdate = window.tabula.archive.onJobUpdate((progress) => {
      useFileStore.getState().updateArchiveJob(progress);
    });
    const offLibrary = window.tabula.events.on(IpcChannels.LIBRARY_CHANGED, () => {
      window.dispatchEvent(new Event('tabula-library-changed'));
      void useFavoritesStore.getState().hydrate();
    });
    const offFileChange = window.tabula.events.on(IpcChannels.FS_CHANGED, () => {
      const file = useFileStore.getState();
      for (const paneId of Object.keys(file.panes)) void file.refresh(paneId);
    });
    const offPeerDrag = window.tabula.events.on<string[] | null>(IpcChannels.FS_PEER_DRAG, paths => {
      const file = useFileStore.getState();
      if (paths) file.startDrag(paths, null);
      else if (file.dragState?.sourcePaneId === null) file.endDrag();
    });

    return () => {
      window.removeEventListener('tabula:new-folder', onNewFolder);
      window.removeEventListener('tabula:new-file', onNewFile);
      window.removeEventListener('tabula:confirm-delete', onConfirmDelete);
      window.removeEventListener('tabula:show-properties', onShowProperties);
      window.removeEventListener('tabula:batch-rename', onBatchRename);
      offRunCommand();
      offArchiveUpdate();
      offLibrary();
      offFileChange();
      offPeerDrag();
    };
  }, []);

  // All configurable shortcuts use the current binding table, including unbound defaults.
  useEffect(() => {
    window.addEventListener('keydown', handleShortcutKeyDown, true);
    return () => window.removeEventListener('keydown', handleShortcutKeyDown, true);
  }, []);

  useEffect(() => {
    const updateClipboard = () => {
      // On macOS the pasteboard is read only for an explicit paste operation.
      if (getCachedPlatform()==='windows') void useFileStore.getState().syncFileClipboard();
    };
    window.addEventListener('focus', updateClipboard);
    return () => window.removeEventListener('focus', updateClipboard);
  }, []);

  useEffect(() => {
    return window.tabula.fs.onOpenWithArchiveError?.(message => useFileStore.getState().showToast(message, 'error', 4000));
  }, []);

  const renderLayout = useMemo(() => {
    if (!hydrated) return null;
    return rootLayout;
  }, [hydrated, rootLayout]);

  const titleBar = <TitleBar sidebarVisible={sidebarVisible}
    onToggleSidebar={() => setSidebarVisible(v => !v)} onSettingsOpen={() => setSettingsOpen(true)} />;

  return (
    <div className="app-root">
      {!sidebarVisible && titleBar}

      <div className="app-body">
        {sidebarVisible && (
          <div className="sidebar-container" style={{ width: sidebarWidth }}>
            {titleBar}
            <Sidebar currentPath={activeTabPath ?? activePath}
              onOpenPath={(p) => { void useLayoutStore.getState().pane.navigate(activePaneId, p); }}
              onSettingsOpen={() => setSettingsOpen(true)} />
            <div className="sidebar-resize" role="separator" aria-label={uiText("调整侧边栏宽度")} aria-orientation="vertical" onPointerDown={resizeSidebar} />
          </div>
        )}

        <div className="app-main">
          {renderLayout ? (
            <LayoutView node={renderLayout} />
          ) : (
            <div className="layout-loading">{uiText("加载布局…")}</div>
          )}
          <PathBar />
          {statusVisible && <StatusBar
            inTrash={inTrash}
            paneCount={paneCount}
            activePaneIndex={activePaneIndex}
          />}
        </div>
      </div>

      {/* P3: 全局 dialog / toast */}
      <ToastHost />
      <NewTabDialog />
      <ConflictDialog />
      <DeletionReport />
      <AcrossPanes />

      {/* P3: 全局右键菜单(单例,挂在 App 顶层,从 data-pane-id 推断目标 pane) */}
      <ContextMenu />

      {/* P6: 扩展面板浮层(订阅 ext:panel-data 推送,渲染 ext-host 推过来的数据) */}
      <ExtensionPanelView />

      {/* P7 v1: 快捷命令面板(单例,Ctrl+Shift+P 打开) */}
      <CommandPalette />

      {/* P4: 预览 / 全局搜索 — 懒加载(Suspense 兜底) */}
      <FileOverlays />

      {/* P7: 性能面板 (Ctrl+Shift+P) */}
      <PerfPanel />

      {/* P7: 自动更新通知(右上角) */}
      <UpdateNotification />
      {readyForPaths && getCachedPlatform() === 'windows' && <FolderDefault startup />}

      <InputDialog
        open={newFolderOpen}
        kind="folder"
        title={groupSelection ? uiText('用所选 ')+groupSelection.entries.length+uiText(' 项新建文件夹') : uiText('新建文件夹')}
        placeholder={uiText("新文件夹名称")}
        defaultValue=""
        okLabel={uiText("创建")}
        onSubmit={(name) => {
          if (groupSelection && newTargetPane) void submitGroupFolder(newTargetPane,name);
          else if (newTargetPane) void createFolder(newTargetPane, name);
          setNewFolder(false, null);
        }}
        onCancel={() => setNewFolder(false, null)}
      />
      <InputDialog
        open={newFileOpen}
        kind="file"
        title={uiText("新建文件")}
        placeholder={uiText("新文件名称(例如 new.txt)")}
        defaultValue="new.txt"
        okLabel={uiText("创建")}
        onSubmit={(name) => {
          if (newFileTargetPane) void createFile(newFileTargetPane, name);
          setNewFile(false, null);
        }}
        onCancel={() => setNewFile(false, null)}
      />
      {deletion && (
        <ConfirmDialog
          open={confirmDeleteOpen || confirmPermanentDeleteOpen}
          title={confirmPermanentDeleteOpen ? uiText('确认永久删除') : uiText('确认删除')}
          message={deletionMessage(deletion, confirmPermanentDeleteOpen)}
          checking={checkingTargets}
          warning={[
            confirmPermanentDeleteOpen && (deletion.bin ? uiText('删除后将无法恢复。') : uiText('将跳过回收站，删除后无法撤销。')),
            deleteWarning,
          ].filter(Boolean).join(' ')}
          okLabel={confirmPermanentDeleteOpen ? uiText('永久删除') : uiText('移到回收站')}
          danger
          defaultCancel={confirmPermanentDeleteOpen}
          onOk={() => {
            if (checkingTargets) return;
            if (confirmPermanentDeleteOpen) setConfirmPermanentDelete(null);
            else setConfirmDelete(null);
            void confirmDeletion(deletion, confirmPermanentDeleteOpen);
          }}
          onCancel={() => confirmPermanentDeleteOpen ? setConfirmPermanentDelete(null) : setConfirmDelete(null)}
        />
      )}
      {/* P5: 设置页 — 懒加载(Suspense 兜底) */}
      {settingsOpen && (
        <Suspense fallback={null}>
          <Settings onClose={() => setSettingsOpen(false)} />
        </Suspense>
      )}

      {/* P3: 属性详情面板 */}
      {toolsDialog && <Suspense fallback={null}><FileToolsDialog dialog={toolsDialog} onClose={closeTools} /></Suspense>}
      {propertiesPanel.open && propertiesPanel.entry && (
        <PropertiesPanel
          paneId={propertiesPanel.paneId!}
          entry={propertiesPanel.entry}
          onClose={closePropertiesPanel}
        />
      )}

      {/* P3: 批量重命名对话框 */}
      {batchRename.open && (
        <BatchRenameDialog
          paneId={batchRename.paneId ?? activePaneId}
          paths={batchRename.paths}
          names={batchRename.names}
          onClose={closeBatchRename}
          onRenamed={() => {
            if (batchRename.paneId) void refresh(batchRename.paneId);
          }}
        />
      )}
    </div>
  );
}

// =================== 工具:在 layout 树里查 pane / 邻居 ===================

import type { LayoutNode } from '@tabula/bridge';

function findPaneInLayout(node: LayoutNode, paneId: string): LayoutNode | null {
  if (node.type === 'pane') return node.id === paneId ? node : null;
  for (const c of node.children) {
    const r = findPaneInLayout(c, paneId);
    if (r) return r;
  }
  return null;
}
