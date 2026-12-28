/**
 * 侧边栏 (P5 完整版)
 *
 * Sections:
 * - 快速访问:favorites(可点跳转,右键菜单:重命名/删除;顶部 + 按钮加当前目录)
 * - 历史:history(最近 50 条,可点跳转;右键可清除)
 * - 此电脑:drives(从 fs.listDrives 拉;可点跳到根)
 * - 当前:当前路径只读显示
 *
 * 拖放:P3 已支持 — favorites / drives / 当前 都作为 drop target。
 */
import { type DragEvent as ReactDragEvent, useEffect, useState } from 'react';
import { ChevronRight, CircleArrowDown, FileText, Film, Folder, HardDrive, History, House, Images, Monitor, Music2, Plus, Plug, RefreshCw, Star, Trash2, X } from 'lucide-react';
import type { DriveInfo, TabulaAPI } from '@tabula/bridge';
import { useFileStore } from '../stores/file-store';
import { useFavoritesStore } from '../stores/favorites-store';
import { useLayoutStore } from '../stores/layout-store';
import { openHome } from '../features/library/library';
import { Organizer } from '../features/organizer/Organizer';
import { SidebarTree } from './SidebarTree';
import './Sidebar.css';

function formatBytes(n: number): string {
  if (!n || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

type ContextMenuState =
  | { kind: 'favorite'; path: string; x: number; y: number }
  | { kind: 'history'; path: string; x: number; y: number }
  | null;

export function Sidebar({
  currentPath,
  onOpenPath,
}: {
  currentPath: string;
  onOpenPath: (path: string) => void;
}) {
  const dragState = useFileStore((s) => s.dragState);
  const setDragTarget = useFileStore((s) => s.setDragTarget);
  const endDrag = useFileStore((s) => s.endDrag);
  const performBulk = useFileStore((s) => s.performBulk);
  const showToast = useFileStore((s) => s.showToast);

  const favorites = useFavoritesStore((s) => s.favorites);
  const history = useFavoritesStore((s) => s.history);
  const removeFavorite = useFavoritesStore((s) => s.removeFavorite);
  const renameFavorite = useFavoritesStore((s) => s.renameFavorite);
  const addFavorite = useFavoritesStore((s) => s.addFavorite);
  const clearHistory = useFavoritesStore((s) => s.clearHistory);

  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState<string>('');
  const [historyCollapsed, setHistoryCollapsed] = useState(true);
  const [drivesCollapsed, setDrivesCollapsed] = useState(false);
  const [favoritesCollapsed, setFavoritesCollapsed] = useState(false);
  const [specialPaths, setSpecialPaths] = useState<Awaited<ReturnType<TabulaAPI['platform']['specialPaths']>> | null>(null);

  useEffect(() => {
    let active = true;
    if (typeof window.tabula.platform?.specialPaths === 'function') {
      void window.tabula.platform.specialPaths().then(paths => { if (active) setSpecialPaths(paths); }).catch(console.warn);
    }
    return () => { active = false; };
  }, []);

  // 拉驱动器列表(组件挂载时一次 + 手动刷新按钮)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const list = await window.tabula.fs.listDrives();
        if (!cancelled) setDrives(Array.isArray(list) ? list : []);
      } catch (e) {
        console.warn('[Sidebar] listDrives failed', e);
      }
    };
    void load();
    window.addEventListener('tabula:refresh-drives', load);
    return () => {
      cancelled = true;
      window.removeEventListener('tabula:refresh-drives', load);
    };
  }, []);

  // 全局点击关闭右键菜单
  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCtxMenu(null);
        setRenamingPath(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const handleItemDragOver = (
    e: ReactDragEvent<HTMLElement>,
    targetPath: string,
  ) => {
    if (!dragState || !targetPath) return;
    e.preventDefault();
    e.stopPropagation();
    const effect = 'move';
    e.dataTransfer.dropEffect = effect;
    setDragTarget(targetPath, 'sidebar', effect);
  };

  const handleItemDrop = async (
    e: ReactDragEvent<HTMLElement>,
    targetPath: string,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const state = useFileStore.getState().dragState;
    if (!state || !targetPath) {
      endDrag();
      return;
    }
    await performBulk(state.paths, targetPath, 'move', state.sourcePaneId);
    endDrag();
  };

  // 右键菜单:favorite
  const openFavoriteCtx = (e: React.MouseEvent, path: string) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ kind: 'favorite', path, x: e.clientX, y: e.clientY });
  };

  const openHistoryCtx = (e: React.MouseEvent, path: string) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ kind: 'history', path, x: e.clientX, y: e.clientY });
  };

  const handleAddCurrent = () => {
    if (!currentPath) {
      showToast('当前未选择目录,无法收藏', 'warn', 2000);
      return;
    }
    if (favorites.some((f) => f.path === currentPath)) {
      showToast('已在收藏中', 'info', 1500);
      return;
    }
    addFavorite(currentPath);
    showToast(`已收藏: ${currentPath}`, 'success', 1800);
  };

  const commitRename = () => {
    if (renamingPath && renameValue.trim()) {
      renameFavorite(renamingPath, renameValue);
    }
    setRenamingPath(null);
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-section" aria-label="常用位置">
        <div className="sidebar-header-row"><span className="sidebar-header">常用位置</span></div>
        <button className={`sidebar-item ${currentPath === 'tabula://home' ? 'active' : ''}`} onClick={() => openHome(useLayoutStore.getState().activePaneId)}>
          <span className="sidebar-icon"><House size={14} /></span><span className="sidebar-name">首页</span>
        </button>
        {specialPaths && ([
          ['个人目录', specialPaths.home, House], ['桌面', specialPaths.desktop, Monitor],
          ['文档', specialPaths.documents, FileText], ['下载', specialPaths.downloads, CircleArrowDown],
          ['图片', specialPaths.pictures, Images], ['音乐', specialPaths.music, Music2], ['影片', specialPaths.videos, Film],
        ] as const).map(([label, path, Icon]) => path &&
          <button key={label} className={`sidebar-item ${currentPath === path ? 'active' : ''} ${dragState?.targetKind === 'sidebar' && dragState.targetPath === path ? 'drag-over' : ''}`} title={path} onClick={() => onOpenPath(path)}
            onDragOver={e => handleItemDragOver(e, path)} onDragLeave={() => setDragTarget(null, null, dragState?.effect ?? 'move')} onDrop={e => void handleItemDrop(e, path)}>
            <span className="sidebar-icon"><Icon size={14} /></span><span className="sidebar-name">{label}</span>
          </button>)}
        <button className={`sidebar-item ${currentPath === 'trash:///' ? 'active' : ''}`} onClick={() => {
          const layout = useLayoutStore.getState();
          const path = 'trash:///';
          layout.pane.openTab(layout.activePaneId, { id: `trash-${Date.now()}`, type: 'folder', path, title: '回收站', pinned: false, closable: true, history: [path], historyIndex: 0 });
        }}><span className="sidebar-icon"><Trash2 size={14} /></span><span className="sidebar-name">回收站</span></button>
      </div>
      <Organizer currentPath={currentPath} onOpen={onOpenPath} />
      {/* 快速访问 */}
      <div className="sidebar-section">
        <div className="sidebar-header-row">
          <button
            className="sidebar-collapse-btn"
            onClick={() => setFavoritesCollapsed((v) => !v)}
            title={favoritesCollapsed ? '展开快速访问' : '折叠快速访问'}
            aria-expanded={!favoritesCollapsed}
          >
            <ChevronRight className={`sidebar-chevron ${favoritesCollapsed ? 'collapsed' : ''}`} size={14} />
            <span className="sidebar-header">快速访问</span>
          </button>
          {!favoritesCollapsed && (
            <button
              className="sidebar-header-btn"
              onClick={handleAddCurrent}
              title={`收藏当前目录${currentPath ? `: ${currentPath}` : ''}`}
            >
              <Plus size={14} />
            </button>
          )}
        </div>
        {!favoritesCollapsed && (favorites.length === 0 ? (
          <button className="sidebar-item sidebar-add" onClick={handleAddCurrent} disabled={!currentPath}>
            <span className="sidebar-icon"><Star size={16} /></span>收藏当前文件夹
          </button>
        ) : (
          favorites.map((f) => {
            const isOver =
              dragState &&
              dragState.targetKind === 'sidebar' &&
              dragState.targetPath === f.path;
            const isRenaming = renamingPath === f.path;
            return (
              <div
                key={f.id}
                className={`sidebar-item ${currentPath === f.path ? 'active' : ''} ${
                  isOver ? 'drag-over' : ''
                }`}
                onClick={() => onOpenPath(f.path)}
                onContextMenu={(e) => openFavoriteCtx(e, f.path)}
                onDragOver={(e) => handleItemDragOver(e, f.path)}
                onDragLeave={() => setDragTarget(null, null, dragState?.effect ?? 'move')}
                onDrop={(e) => void handleItemDrop(e, f.path)}
                title={f.path}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') onOpenPath(f.path); }}
              >
                <span className="sidebar-icon"><Folder size={16} /></span>
                {isRenaming ? (
                  <input
                    className="sidebar-rename-input"
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') setRenamingPath(null);
                    }}
                  />
                ) : (
                  <span className="sidebar-name">{f.label}</span>
                )}
                <button
                  className="sidebar-remove-btn"
                  title={`移除 "${f.label}"`}
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    removeFavorite(f.path);
                    showToast('已从收藏移除', 'info', 1500);
                  }}
                >
                  <X size={12} />
                </button>
                <SidebarTree path={f.path} currentPath={currentPath} onOpenPath={onOpenPath} onDragOver={handleItemDragOver} onDrop={(event, path) => void handleItemDrop(event, path)} />
              </div>
            );
          })
        ))}
      </div>

      {/* 此电脑 / 驱动器 */}
      <div className="sidebar-section">
        <div className="sidebar-header-row">
          <button
            className="sidebar-collapse-btn"
            onClick={() => setDrivesCollapsed((v) => !v)}
            title={drivesCollapsed ? '展开此电脑' : '折叠此电脑'}
            aria-expanded={!drivesCollapsed}
          >
            <ChevronRight className={`sidebar-chevron ${drivesCollapsed ? 'collapsed' : ''}`} size={14} />
            <span className="sidebar-header">此电脑</span>
          </button>
          {!drivesCollapsed && (
            <button
              className="sidebar-header-btn"
              onClick={async () => {
                try {
                  const list = await window.tabula.fs.listDrives();
                  setDrives(Array.isArray(list) ? list : []);
                } catch (e) {
                  console.warn('[Sidebar] refresh drives failed', e);
                }
              }}
              title="刷新驱动器列表"
            >
              <RefreshCw size={13} />
            </button>
          )}
        </div>
        {!drivesCollapsed && (drives.length === 0 ? (
          <div className="sidebar-empty">未检测到驱动器</div>
        ) : (
          drives.map((d) => {
            const isOver =
              dragState &&
              dragState.targetKind === 'sidebar' &&
              dragState.targetPath === d.mount;
            const sizeText =
              d.totalBytes > 0
                ? `${formatBytes(d.freeBytes)} 可用 / ${formatBytes(d.totalBytes)}`
                : '';
            const mountName = d.mount.replace(/[\\/]+$/, '') || d.mount;
            const labelDisplay = d.label && d.label.replace(/[\\/]+$/, '').toLowerCase() !== mountName.toLowerCase()
              ? `${d.label} (${mountName})` : mountName;
            return (
              <button
                key={d.mount}
                className={`sidebar-item sidebar-drive ${currentPath === d.mount ? 'active' : ''} ${
                  isOver ? 'drag-over' : ''
                }`}
                onClick={() => onOpenPath(d.mount)}
                onDragOver={(e) => handleItemDragOver(e, d.mount)}
                onDragLeave={() => setDragTarget(null, null, dragState?.effect ?? 'move')}
                onDrop={(e) => void handleItemDrop(e, d.mount)}
                title={`${d.mount}${sizeText ? ` · ${sizeText}` : ''}`}
              >
                <span className="sidebar-icon"><HardDrive size={13} /></span>
                <span className="sidebar-drive-info">
                  <span className="sidebar-name">{labelDisplay}</span>
                  {d.totalBytes > 0 && <span className="drive-meter" aria-hidden="true">
                    <span style={{ width: `${Math.max(0, Math.min(100, 100 * (1 - d.freeBytes / d.totalBytes)))}%` }} />
                  </span>}
                  {sizeText && <span className="sidebar-meta">{sizeText}</span>}
                </span>
              </button>
            );
          })
        ))}
      </div>

      {/* P6 v1:扩展面板 — 渲染扩展注册的面板入口 */}
      <ExtensionPanels />

      {/* 历史 */}
      <div className="sidebar-section">
        <div className="sidebar-header-row">
          <button
            className="sidebar-collapse-btn"
            onClick={() => setHistoryCollapsed((v) => !v)}
            title={historyCollapsed ? '展开历史' : '折叠历史'}
            aria-expanded={!historyCollapsed}
          >
            <ChevronRight className={`sidebar-chevron ${historyCollapsed ? 'collapsed' : ''}`} size={14} />
            <span className="sidebar-header">历史</span>
          </button>
          {!historyCollapsed && history.length > 0 && (
            <button
              className="sidebar-header-btn"
              onClick={clearHistory}
              title="清空历史"
            >
              <X size={12} />
            </button>
          )}
        </div>
        {!historyCollapsed && (history.length === 0 ? (
          <div className="sidebar-empty">暂无历史</div>
        ) : (
          history.slice(0, 20).map((h, idx) => {
            const isOver =
              dragState &&
              dragState.targetKind === 'sidebar' &&
              dragState.targetPath === h.path;
            const segs = h.path.split(/[\\/]/).filter(Boolean);
            const display = segs[segs.length - 1] || h.path;
            return (
              <button
                key={`${h.path}-${idx}`}
                className={`sidebar-item ${currentPath === h.path ? 'active' : ''} ${
                  isOver ? 'drag-over' : ''
                }`}
                onClick={() => onOpenPath(h.path)}
                onContextMenu={(e) => openHistoryCtx(e, h.path)}
                onDragOver={(e) => handleItemDragOver(e, h.path)}
                onDragLeave={() => setDragTarget(null, null, dragState?.effect ?? 'move')}
                onDrop={(e) => void handleItemDrop(e, h.path)}
                title={h.path}
              >
                <span className="sidebar-icon"><History size={14} /></span>
                <span className="sidebar-name">{display}</span>
              </button>
            );
          })
        ))}
      </div>

      {/* 右键菜单(自定义渲染,不走浏览器默认) */}
      {ctxMenu && (
        <div
          className="sidebar-ctxmenu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {ctxMenu.kind === 'favorite' && (
            <>
              <button
                className="sidebar-ctxmenu-item"
                onClick={() => {
                  setRenamingPath(ctxMenu.path);
                  const f = favorites.find((x) => x.path === ctxMenu.path);
                  setRenameValue(f?.label ?? '');
                  setCtxMenu(null);
                }}
              >
                重命名
              </button>
              <button
                className="sidebar-ctxmenu-item danger"
                onClick={() => {
                  removeFavorite(ctxMenu.path);
                  showToast('已从收藏移除', 'info', 1500);
                  setCtxMenu(null);
                }}
              >
                删除
              </button>
            </>
          )}
          {ctxMenu.kind === 'history' && (
            <button
              className="sidebar-ctxmenu-item"
              onClick={() => {
                onOpenPath(ctxMenu.path);
                setCtxMenu(null);
              }}
            >
              打开
            </button>
          )}
        </div>
      )}
    </aside>
  );
}

/** P6 v1:扩展面板入口 — 渲染扩展注册到侧边栏的面板 */
function ExtensionPanels() {
  const [panels, setPanels] = useState<
    Array<{ id: string; extensionId: string; title: string; icon?: string; location: string }>
  >([]);
  const [extCollapsed, setExtCollapsed] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const list = await window.tabula.extensions.getPanels();
        if (!cancelled) setPanels(list);
      } catch (e) {
        console.warn('[ExtensionPanels] getPanels failed', e);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, []);

  if (panels.length === 0) return null;

  return (
    <div className="sidebar-section">
      <div className="sidebar-header-row">
        <button
          className="sidebar-collapse-btn"
          onClick={() => setExtCollapsed((v) => !v)}
          title={extCollapsed ? '展开扩展' : '折叠扩展'}
          aria-expanded={!extCollapsed}
        >
          <ChevronRight className={`sidebar-chevron ${extCollapsed ? 'collapsed' : ''}`} size={14} />
          <span className="sidebar-header">扩展</span>
        </button>
      </div>
      {!extCollapsed && panels.map((panel) => (
        <button
          key={panel.id}
          className="sidebar-item"
          onClick={() => {
            // P6: 点 panel 入口 = 触发同名命令 (panel.id == command id)
            // ext-host 收到命令后,读当前 pane 路径、统计、推 panelData 给 renderer
            const activePanePath = useFileStore.getState().panes[
              useLayoutStore.getState().activePaneId ?? ''
            ]?.currentPath ?? '';
            void window.tabula.extensions
              .invokeCommand(panel.id, { panePath: activePanePath })
              .catch((err) => {
                useFileStore.getState().showToast(
                  `打开面板失败: ${String(err)}`,
                  'error',
                  3000,
                );
              });
          }}
          title={`${panel.title} (${panel.extensionId})`}
        >
          <span className="sidebar-icon">{panel.icon ?? <Plug size={13} />}</span>
          <span className="sidebar-name">{panel.title}</span>
        </button>
      ))}
    </div>
  );
}
