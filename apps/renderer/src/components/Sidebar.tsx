import { uiText } from '@tabula/core/locale';
import { type DragEvent as ReactDragEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check, CircleArrowDown, Ellipsis, FileText, Film, Folder, HardDrive, History, House, Images,
  Monitor, Music2, Network, Pencil, Plug, Plus, RefreshCw, Settings, Star, Trash2, Usb, UserRound, X,
} from 'lucide-react';
import type { DriveInfo, SidebarGroup, SidebarLocation, SidebarPreferences, TabulaAPI } from '@tabula/bridge';
import { makeFolderTab, useFileStore } from '../stores/file-store';
import { sameFilePath } from '../stores/file/paths';
import { virtualPage } from '../stores/file/locations';
import { useFavoritesStore } from '../stores/favorites-store';
import { useLayoutStore } from '../stores/layout-store';
import { useExtensions } from '../stores/extension-store';
import { HOME, openHome } from '../features/library/library';
import { Organizer } from '../features/organizer/Organizer';
import { SidebarSection, type SectionState } from './SidebarSection';
import { SidebarTree } from './SidebarTree';
import { dragOverDirectory, dropIntoDirectory, leaveDirectory } from '../features/file-list/file-drag';
import './Sidebar.css';

type Places = Awaited<ReturnType<TabulaAPI['platform']['specialPaths']>>;
const locations = [
  ['home', uiText('个人目录'), UserRound], ['desktop', uiText('桌面'), Monitor], ['downloads', uiText('下载'), CircleArrowDown],
  ['documents', uiText('文档'), FileText], ['pictures', uiText('图片'), Images], ['music', uiText('音乐'), Music2], ['videos', uiText('影片'), Film],
] as const;
const defaults: SidebarLocation[] = ['home', 'desktop', 'downloads', 'documents', 'pictures'];
const TRASH = 'trash:///';

function formatBytes(n: number): string {
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${Number(n.toFixed(n < 10 ? 1 : 0))} ${units[i]}`;
}

type Menu = { x: number; y: number } & (
  | { kind: 'locations' }
  | { kind: 'favorite'; path: string }
  | { kind: 'history'; path: string }
);

function SidebarMenu({ menu, onClose, children }: { menu: Menu; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.left = Math.max(6, Math.min(menu.x, window.innerWidth - el.offsetWidth - 6)) + 'px';
    el.style.top = Math.max(6, Math.min(menu.y, window.innerHeight - el.offsetHeight - 6)) + 'px';
    const previous = document.activeElement;
    el.querySelector('button')?.focus();
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || el.contains(event.target) || event.target.closest('.sidebar-edit')) return;
      onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [menu, onClose]);

  return createPortal(
    <div className="sidebar-ctxmenu sidebar-popup" ref={ref} data-no-context-menu
      role="group" aria-label={menu.kind === 'locations' ? uiText('自定常用位置') : uiText('侧栏操作')}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) &&
        !(event.relatedTarget as Element).closest?.('.sidebar-edit')) onClose(); }}>
      {children}
    </div>, document.body,
  );
}

function FavoriteNameInput({ path, label, onFinish }: { path: string; label: string; onFinish: () => void }) {
  const finished = useRef(false);
  function finish(value: string) {
    if (finished.current) return;
    finished.current = true;
    const name = value.trim();
    if (name && name !== label) useFavoritesStore.getState().renameFavorite(path, name);
    onFinish();
  }
  return (
    <input className="sidebar-rename-input" autoFocus defaultValue={label}
      aria-label={uiText("重命名快速访问项")} onFocus={e => e.target.select()}
      onBlur={e => finish(e.currentTarget.value)}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        finish(e.key === 'Enter' ? e.currentTarget.value : label);
      }} />
  );
}

function DriveLabel({ drive }: { drive: DriveInfo }) {
  const { mount, label, totalBytes, freeBytes, type } = drive;
  const root = mount.replace(/[\\/]+$/, '') || mount;
  const name = label && !sameFilePath(label, mount) && label.toLowerCase() !== root.toLowerCase() ? label : '';
  const Icon = type === 'network' ? Network : type === 'removable' ? Usb : HardDrive;
  const used = totalBytes > 0 ? Math.max(0, Math.min(100, (1 - freeBytes / totalBytes) * 100)) : 0;
  return <>
    <span className="sidebar-icon"><Icon size={16} /></span>
    <span className="sidebar-drive-info">
      <span className="drive-line">
        <span className="sidebar-name">{name || root}</span>
        {name && <span className="drive-root">{root}</span>}
        {totalBytes > 0 && <span className="sidebar-meta">{formatBytes(freeBytes)} {uiText("可用")}</span>}
      </span>
      {totalBytes > 0 && <span className={`drive-meter${used >= 90 ? ' low' : ''}`} aria-hidden="true">
        <span style={{ width: used + '%' }} />
      </span>}
    </span>
  </>;
}

export function Sidebar({ currentPath, onOpenPath, onSettingsOpen }: {
  currentPath: string;
  onOpenPath: (path: string) => void;
  onSettingsOpen?: () => void;
}) {
  const dragState = useFileStore(s => s.dragState);
  const favorites = useFavoritesStore(s => s.favorites);
  const history = useFavoritesStore(s => s.history);
  const draggingFavorite = useRef<string | null>(null);
  const [overFavorite, setOverFavorite] = useState<string | null>(null);
  const [ejecting, setEjecting] = useState<string>();
  const [drives, setDrives] = useState<DriveInfo[]>();
  const [menu, setMenu] = useState<Menu | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [places, setPlaces] = useState<Places>();
  const [prefs, setPrefs] = useState<SidebarPreferences>({});
  const [moreHistory, setMoreHistory] = useState(false);
  const edited = useRef(false);
  const selected = Array.isArray(prefs.locations) ? prefs.locations : defaults;
  const realFolder = !!currentPath && currentPath !== TRASH && !virtualPage(currentPath);
  const favorite = realFolder && favorites.find(f => sameFilePath(f.path, currentPath));
  const dropTarget = dragState?.targetKind === 'sidebar' ? dragState.targetPath : undefined;

  useEffect(() => {
    let active = true;
    void window.tabula.config.get?.('sidebarPreferences').then(value => {
      if (active && value && !edited.current) setPrefs(value);
    }).catch(console.warn);
    void window.tabula.platform?.specialPaths?.().then(value => {
      if (active) setPlaces(value);
    }).catch(console.warn);
    let request = 0;
    const load = async () => {
      const id = ++request;
      try {
        const list = await window.tabula.fs.listDrives();
        if (active && id === request) setDrives(Array.isArray(list) ? list : []);
      } catch {
        if (!active || id !== request) return;
        setDrives(prev => prev ?? []);
        useFileStore.getState().showToast(uiText('无法读取驱动器列表'), 'warn');
      }
    };
    const off = window.tabula.fs.onDriveEjected?.(releaseDrive);
    void load();
    window.addEventListener('tabula:refresh-drives', load);
    return () => { active = false; off?.(); window.removeEventListener('tabula:refresh-drives', load); };
  }, []);

  function releaseDrive(mount: string) {
    useLayoutStore.getState().pane.releaseDrive(mount);
    setDrives(list => list?.filter(d => d.mount !== mount));
    window.dispatchEvent(new Event('tabula:refresh-drives'));
  }

  async function eject(mount: string) {
    if (ejecting) return;
    setEjecting(mount);
    try {
      const result = await window.tabula.fs.ejectDrive(mount);
      if (!result.ok) throw new Error(result.error.message);
      releaseDrive(mount);
      useFileStore.getState().showToast(mount + uiText(' 已安全弹出'), 'success');
    } catch (error) {
      useFileStore.getState().showToast((error as Error).message, 'error', 5500);
    } finally { setEjecting(undefined); }
  }

  function reorder(id: string, to: number) {
    const store = useFavoritesStore.getState();
    const from = store.favorites.findIndex(item => item.id === id);
    store.reorderFavorites(from, to);
  }
  function endReorder() {
    draggingFavorite.current = null;
    setOverFavorite(null);
  }

  function update(patch: SidebarPreferences) {
    edited.current = true;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    void window.tabula.config.set('sidebarPreferences', next).catch(() =>
      useFileStore.getState().showToast(uiText('侧栏偏好未能保存'), 'warn'));
  }

  function expand(id: SidebarGroup, value: boolean) {
    update({ expanded: { ...prefs.expanded, [id]: value } });
  }
  function group(id: SidebarGroup, initial = true): SectionState {
    const expanded = prefs.expanded?.[id] ?? initial;
    return { expanded, onToggle: () => expand(id, !expanded) };
  }

  const handleDragOver = (event: ReactDragEvent<HTMLElement>, path: string) =>
    dragOverDirectory(event, path, 'sidebar');
  const target = (path: string) => ({
    onDragOver: (e: ReactDragEvent<HTMLElement>) => handleDragOver(e, path),
    onDragLeave: leaveDirectory,
    onDrop: (e: ReactDragEvent<HTMLElement>) => void dropIntoDirectory(e, path),
  });
  const row = (active: boolean, path?: string) => ({
    className: `sidebar-item${active ? ' active' : ''}${path && path === dropTarget ? ' drag-over' : ''}`,
    'aria-current': active ? 'location' as const : undefined,
  });

  function context(e: React.MouseEvent, kind: 'favorite' | 'history', path: string) {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ kind, path, x: e.clientX, y: e.clientY });
  }
  function addCurrent() {
    if (!realFolder || favorite) return;
    useFavoritesStore.getState().addFavorite(currentPath);
    useFileStore.getState().showToast(uiText('已添加到快速访问'), 'success', 1500);
  }
  function remove(path: string) {
    useFavoritesStore.getState().removeFavorite(path);
    useFileStore.getState().showToast(uiText('已从快速访问移除'), 'info', 1500);
  }

  const locationsGroup = group('locations');
  const favoritesGroup = group('favorites');
  const isFavoriteActive = favoritesGroup.expanded && !!favorite;
  const historyGroup = group('history', false);
  const recent = historyGroup.expanded
    ? history.filter(h => h.path && !virtualPage(h.path) && h.path !== TRASH && !sameFilePath(h.path, currentPath))
    : [];
  const addTitle = !realFolder ? uiText('请先打开文件夹') : favorite ? uiText('已在快速访问中') : uiText('收藏当前目录');

  return <>
    <aside className="sidebar" aria-label={uiText("侧边栏")} data-no-context-menu onScroll={closeMenu}>
      <SidebarSection title={uiText("常用位置")} {...locationsGroup} action={
        <button className="sidebar-header-btn sidebar-edit" title={uiText("自定常用位置")} aria-label={uiText("自定常用位置")}
          aria-expanded={menu?.kind === 'locations'} onClick={event => {
            const box = event.currentTarget.getBoundingClientRect();
            setMenu(menu?.kind === 'locations' ? null : { kind: 'locations', x: box.left, y: box.bottom + 4 });
          }}>
          <Ellipsis size={16} />
        </button>
      }>
        <button {...row(currentPath === HOME)} onClick={() => openHome(useLayoutStore.getState().activePaneId)}>
          <span className="sidebar-icon"><House size={16} /></span>
          <span className="sidebar-name">{uiText("首页")}</span>
        </button>
        {locations.map(([id, label, Icon]) => {
          const path = places?.[id];
          if (!path || !selected.includes(id)) return null;
          return (
            <button key={id} {...row(!isFavoriteActive && sameFilePath(currentPath, path), path)}
              {...target(path)} title={path} onClick={() => onOpenPath(path)}>
              <span className="sidebar-icon"><Icon size={16} /></span>
              <span className="sidebar-name">{label}</span>
            </button>
          );
        })}
      </SidebarSection>

      <SidebarSection title={uiText("快速访问")} {...favoritesGroup} action={favorites.length > 0 && (
        <button className="sidebar-header-btn" onClick={addCurrent} disabled={!realFolder || !!favorite}
          title={addTitle} aria-label={addTitle}><Plus size={15} /></button>
      )}>
        {!favorites.length && (
          <button className="sidebar-item sidebar-add" onClick={addCurrent} disabled={!realFolder} title={addTitle}>
            <span className="sidebar-icon"><Star size={16} /></span>
            <span className="sidebar-name">{uiText("收藏当前目录")}</span>
          </button>
        )}
        {favorites.map((f, index) => (
          <SidebarTree key={f.id} path={f.path} currentPath={currentPath} onOpenPath={onOpenPath}
            onDragOver={handleDragOver} onDrop={dropIntoDirectory} onDragLeave={leaveDirectory} dropTarget={dropTarget}
            renderRow={toggle => (
              <div {...row(!!favorite && favorite.id === f.id, f.path)} title={f.path} data-reorder={overFavorite === f.id || undefined}
                onDragOver={e => {
                  if (!draggingFavorite.current) return handleDragOver(e, f.path);
                  e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; setOverFavorite(f.id);
                }}
                onDragLeave={e => { if (draggingFavorite.current) setOverFavorite(null); else leaveDirectory(e); }}
                onDrop={e => {
                  if (!draggingFavorite.current) { void dropIntoDirectory(e, f.path); return; }
                  e.preventDefault(); e.stopPropagation();
                  reorder(draggingFavorite.current, index);
                  endReorder();
                }}
                onContextMenu={e => context(e, 'favorite', f.path)}>
                {toggle}
                {renaming === f.path ? (
                  <FavoriteNameInput path={f.path} label={f.label} onFinish={() => setRenaming(null)} />
                ) : <>
                  <button className="sidebar-row-button" draggable title={uiText`${f.label} · ${f.path} · 拖动排序或 Alt+Shift+↑/↓`}
                    aria-keyshortcuts="Alt+Shift+ArrowUp Alt+Shift+ArrowDown"
                    onDragStart={e => {
                      e.stopPropagation();
                      draggingFavorite.current = f.id;
                      e.dataTransfer.setData('application/x-tabula-favorite', f.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragEnd={endReorder} onClick={() => onOpenPath(f.path)}
                    onKeyDown={e => {
                      if (e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                        e.preventDefault(); e.stopPropagation();
                        reorder(f.id, index + (e.key === 'ArrowUp' ? -1 : 1));
                        const button = e.currentTarget;
                        requestAnimationFrame(() => button.focus());
                      }
                      if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); setRenaming(f.path); }
                    }}>
                    <span className="sidebar-icon"><Folder size={16} /></span>
                    <span className="sidebar-name">{f.label}</span>
                  </button>
                  <button className="sidebar-remove-btn" title={uiText`从快速访问移除“${f.label}”`} aria-label={uiText`移除${f.label}`}
                    onClick={() => remove(f.path)}><X size={12} /></button>
                </>}
              </div>
            )} />
        ))}
      </SidebarSection>

      <SidebarSection title={uiText("此电脑")} {...group('drives')} action={
        <button className="sidebar-header-btn" title={uiText("刷新驱动器列表")} aria-label={uiText("刷新驱动器列表")}
          onClick={() => window.dispatchEvent(new Event('tabula:refresh-drives'))}><RefreshCw size={13} /></button>
      }>
        {drives?.length === 0 && <div className="sidebar-empty">{uiText("未检测到驱动器")}</div>}
        {drives?.map(d => {
          const attrs = row(!isFavoriteActive && sameFilePath(currentPath, d.mount), d.mount);
          const capacity = d.totalBytes > 0 ? uiText` · ${formatBytes(d.freeBytes)} 可用，共 ${formatBytes(d.totalBytes)}` : '';
          const title = `${d.label && !sameFilePath(d.label, d.mount) ? d.label + ' ' : ''}${d.mount}${capacity}`;
          const removable = d.type === 'removable' && /^[a-z]:[\\/]$/i.test(d.mount);
          const button = <button key={d.mount} {...attrs} className={attrs.className + ' sidebar-drive'} {...target(d.mount)}
            title={title} aria-label={title} onClick={() => onOpenPath(d.mount)}>
            <DriveLabel drive={d} />
          </button>;
          return removable ? <div className="sidebar-removable" key={d.mount}>
            {button}
            <button className="sidebar-header-btn" aria-label={uiText('弹出 ') + d.mount} title={uiText('安全弹出 ') + d.mount}
              disabled={!!ejecting} onClick={() => void eject(d.mount)}><svg aria-hidden width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round"><path d="M2 10h12L8 3zM2 13h12" /></svg></button>
          </div> : button;
        })}
      </SidebarSection>

      <Organizer currentPath={currentPath} onOpen={onOpenPath}
        expanded={prefs.expanded?.organizer} onExpandedChange={value => expand('organizer', value)} />
      <ExtensionPanels {...group('extensions', false)} />
      <SidebarSection title={uiText("最近访问")} {...historyGroup} action={history.length > 0 && (
        <button className="sidebar-header-btn" onClick={() => useFavoritesStore.getState().clearHistory()}
          title={uiText("清空历史")} aria-label={uiText("清空历史")}><X size={14} /></button>
      )}>
        {!recent.length && <div className="sidebar-empty">{uiText("暂无其他访问记录")}</div>}
        {recent.slice(0, moreHistory ? 20 : 5).map(h => (
          <button key={h.path} {...row(false, h.path)} {...target(h.path)} title={h.path}
            onClick={() => onOpenPath(h.path)} onContextMenu={e => context(e, 'history', h.path)}>
            <span className="sidebar-icon"><History size={16} /></span>
            <span className="sidebar-name">{h.path.split(/[\\/]/).filter(Boolean).pop() || h.path}</span>
          </button>
        ))}
        {recent.length > 5 && <button className="sidebar-item sidebar-more" aria-expanded={moreHistory}
          onClick={() => setMoreHistory(v => !v)}>
          <span className="sidebar-icon"><Ellipsis size={16} /></span>{moreHistory ? uiText('收起记录') : uiText('显示更多')}
        </button>}
      </SidebarSection>
    </aside>

    <div className="sidebar-footer" data-no-context-menu>
      <button {...row(currentPath === TRASH)} onClick={() => {
        const layout = useLayoutStore.getState();
        layout.pane.openTab(layout.activePaneId, makeFolderTab(TRASH, uiText('回收站')));
      }}>
        <span className="sidebar-icon"><Trash2 size={16} /></span>
        <span className="sidebar-name">{uiText("回收站")}</span>
      </button>
      {onSettingsOpen && <button className="sidebar-settings" title={uiText("设置")} aria-label={uiText("设置")} onClick={onSettingsOpen}>
        <Settings size={17} />
      </button>}
    </div>

    {menu && <SidebarMenu menu={menu} onClose={closeMenu}>
      {menu.kind === 'locations' && <>
        <div className="sidebar-popup-title">{uiText("显示在常用位置")}</div>
        {locations.map(([id, label, Icon]) => {
          const enabled = selected.includes(id);
          return <button key={id} className="sidebar-ctxmenu-item" role="checkbox" aria-checked={enabled}
            disabled={!places?.[id]} onClick={() => update({
              locations: enabled ? selected.filter(item => item !== id) : [...selected, id],
            })}>
            <span className="sidebar-check">{enabled && <Check size={14} />}</span>
            <Icon size={15} />{label}
          </button>;
        })}
        <div className="sidebar-popup-divider" />
        <button className="sidebar-ctxmenu-item" onClick={() => { update({ locations: defaults }); closeMenu(); }}>{uiText("恢复默认位置")}</button>
      </>}
      {menu.kind === 'favorite' && <>
        <button className="sidebar-ctxmenu-item" onClick={() => { setRenaming(menu.path); closeMenu(); }}>
          <Pencil size={14} />{uiText("重命名")}
        </button>
        <button className="sidebar-ctxmenu-item" onClick={() => { remove(menu.path); closeMenu(); }}>
          <X size={14} />{uiText("从快速访问移除")}
        </button>
      </>}
      {menu.kind === 'history' && <button className="sidebar-ctxmenu-item" onClick={() => { onOpenPath(menu.path); closeMenu(); }}>
        {uiText("打开")}
      </button>}
    </SidebarMenu>}
  </>;
}

function ExtensionPanels(props: SectionState) {
  const [panels, setPanels] = useState<
    Array<{ id: string; extensionId: string; title: string; icon?: string; location: string }>
  >([]);

  useEffect(() => {
    let serial = 0;
    const load = async () => {
      const request = ++serial;
      try {
        const list = await window.tabula.extensions.getPanels();
        if (request === serial) setPanels(list);
      } catch (e) {
        console.warn('[ExtensionPanels] getPanels failed', e);
      }
    };
    const off = window.tabula.extensions.onChanged?.(load);
    void load();
    return () => { serial++; off?.(); };
  }, []);

  const enabled = useExtensions(s=>s.enabled);
  const views=enabled.flatMap(ext=>(ext.contributes?.views ?? []).map(view=>({...view,owner:ext.id})));
  if (panels.length === 0 && views.length===0) return null;
  return (
    <SidebarSection title={uiText("扩展")} {...props}>
      {views.map(view=><button className="sidebar-item" key={view.owner+'/'+view.id} title={view.name}
        onClick={()=>window.dispatchEvent(new CustomEvent('tabula-view',{detail:view}))}>
        <span className="sidebar-name">{view.name}</span>
      </button>)}
      {panels.map(panel => (
        <button key={panel.extensionId + '/' + panel.id} className="sidebar-item" title={`${panel.title} (${panel.extensionId})`}
          onClick={() => {
            const id = useLayoutStore.getState().activePaneId;
            const panePath = useFileStore.getState().panes[id]?.currentPath ?? '';
            void window.tabula.extensions.invokePanel(panel.extensionId, panel.id, panePath)
              .then(result => { if (!result.ok) useFileStore.getState().showToast(result.error.message, 'error', 4000); })
              .catch(err => useFileStore.getState().showToast(String(err), 'error'));
          }}>
          <span className="sidebar-icon">{panel.icon ?? <Plug size={16} />}</span>
          <span className="sidebar-name">{uiText(panel.title)}</span>
        </button>
      ))}
    </SidebarSection>
  );
}
