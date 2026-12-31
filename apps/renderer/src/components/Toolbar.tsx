/** Finder 风格窗格工具栏：常用操作直达，其余操作通过菜单访问。 */
import { uiText } from '@tabula/core/locale';
import { useState, type ReactNode } from 'react';
import type { FileTypeCategory, LayoutNode } from '@tabula/bridge';
import {
  Columns3, GalleryHorizontalEnd, Info, ArrowDownUp, ChevronLeft, ChevronRight, ChevronUp, CircleEllipsis, Clipboard, Columns2, Copy, Eye,
  FilePlus2, Filter, FolderOpen, FolderPlus, LayoutGrid, LayoutList, Link2, List,
  MapPin, PanelTop, Pencil, Plus, RotateCw, Scissors, Search,
  Star, Terminal, Trash2, Shredder, Type, Wrench,
} from 'lucide-react';
import { useFileStore, type GroupByMode, type SortField, type ViewMode } from '../stores/file-store';
import { sendAcross } from './AcrossPanes';
import { requestGroupFolder } from '../stores/file/group-folder';
import { requestMenuDelete } from '../stores/file/deletion';
import { useUiDialogsStore } from '../stores/ui-dialogs-store';
import { useFavoritesStore } from '../stores/favorites-store';
import { useLayoutStore } from '../stores/layout-store';
import { useKeymapStore } from '../stores/keymap-store';
import { getCachedPlatform } from '../platform-cache';
import { shortcutLabel } from '../shortcut-label';
import { parentPath } from '../stores/file/paths';
import { Tooltip } from './Tooltip';
import { ToolbarMenu, type ToolbarMenuEntry } from './ToolbarMenu';
import { SearchBar } from '../features/file-list/SearchBar';
import { HOME } from '../features/library/library';
import './Toolbar.css';

const EMPTY_SET = new Set<string>();
const VIEW_MODES: { mode: ViewMode; icon: ReactNode; label: string }[] = [
  { mode: 'details', icon: <LayoutList size={16} />, label: uiText('详情') },
  { mode: 'list', icon: <List size={16} />, label: uiText('列表') },
  { mode: 'columns', icon: <Columns3 size={16} />, label: uiText('分栏') },
  { mode: 'gallery', icon: <GalleryHorizontalEnd size={16} />, label: uiText('画廊') },
  { mode: 'grid', icon: <LayoutGrid size={16} />, label: uiText('网格') },
];
const SORT_FIELDS: { field: SortField; label: string }[] = [
  { field: 'name', label: uiText('名称') }, { field: 'size', label: uiText('大小') },
  { field: 'mtime', label: uiText('修改时间') }, { field: 'type', label: uiText('类型') },
];
const GROUPS: { mode: GroupByMode; label: string }[] = [
  { mode: 'none', label: uiText('不分组') }, { mode: 'type', label: uiText('按类型分组') },
  { mode: 'date', label: uiText('按日期分组') }, { mode: 'size', label: uiText('按大小分组') },
];
const FILE_TYPES: { value: FileTypeCategory; label: string }[] = [
  { value: 'all', label: uiText('全部类型') }, { value: 'folder', label: uiText('文件夹') },
  { value: 'image', label: uiText('图片') }, { value: 'document', label: uiText('文档') },
  { value: 'code', label: uiText('代码') }, { value: 'archive', label: uiText('压缩包') },
  { value: 'audio', label: uiText('音频') }, { value: 'video', label: uiText('视频') },
];
type ToolMode = NonNullable<ReturnType<typeof useUiDialogsStore.getState>['toolsDialog']>['mode'];
const FILE_TOOLS: { mode: ToolMode; label: string }[] = [
  { mode: 'content', label: uiText('全文内容搜索') }, { mode: 'duplicates', label: uiText('查找重复文件') },
  { mode: 'history', label: uiText('文件历史时间线') }, { mode: 'network', label: uiText('连接服务器') },
  { mode: 'links', label: uiText('链接管理') }, { mode: 'icons', label: uiText('文件夹图标') },
  { mode: 'associations', label: uiText('默认应用') },
];
type MenuKind = 'new' | 'arrange' | 'more' | 'back' | 'forward';

function findPane(node: LayoutNode, paneId: string): Extract<LayoutNode, { type: 'pane' }> | null {
  if (node.type === 'pane') return node.id === paneId ? node : null;
  for (const child of node.children) {
    const pane = findPane(child, paneId);
    if (pane) return pane;
  }
  return null;
}

export function Toolbar({ paneId, home }: { paneId: string; home?: { openFolder: () => void } }) {
  const bindings = useKeymapStore((s) => s.bindings);
  const info = useFileStore(s => s.infoPane === paneId);
  const preview = useFileStore(s => s.sidePreviewPane === paneId);
  const viewMode = useFileStore((s) => s.panes[paneId]?.viewMode ?? 'details');
  const groupBy = useFileStore((s) => s.panes[paneId]?.groupBy ?? 'none');
  const fileType = useFileStore((s) => s.panes[paneId]?.fileType ?? 'all');
  const showHidden = useFileStore((s) => s.showHidden);
  const showExtensions = useFileStore((s) => s.showExtensions);
  const searchOpen = useFileStore((s) => !home && !!s.panes[paneId]?.searchOpen);
  const currentPath = useFileStore((s) => home ? '' : s.panes[paneId]?.currentPath ?? '');
  const hasSelection = useFileStore(s => !!s.panes[paneId]?.selectedPaths.size);
  const hasCursor = useFileStore(s => !!s.panes[paneId]?.cursorPath);
  // Menu availability changes less frequently than the actual selection.
  const selection = () => useFileStore.getState().panes[paneId]?.selectedPaths ?? EMPTY_SET;
  const clipboard = useFileStore((s) => s.clipboard);
  const sortBy = useFileStore((s) => s.panes[paneId]?.sortBy ?? s.sortBy);
  const sortDir = useFileStore((s) => s.panes[paneId]?.sortDir !== undefined ? s.panes[paneId].sortDir : s.sortDir);
  const rootLayout = useLayoutStore((s) => s.rootLayout);
  const favorites = useFavoritesStore((s) => s.favorites);
  const pane = findPane(rootLayout, paneId);
  const activeTab = pane?.tabs.find((tab) => tab.id === pane.activeTabId);
  const history = (activeTab?.history ?? []).filter(Boolean);
  const historyIndex = activeTab?.historyIndex ?? -1;
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex >= 0 && historyIndex < history.length - 1;
  const parent = /^\\\\[^\\/]+[\\/][^\\/]+[\\/]?$/.test(currentPath) ? '' : parentPath(currentPath);
  const isFavorite = favorites.some((favorite) => favorite.path === currentPath);
  const folderName = currentPath.split(/[\\/]/).filter(Boolean).pop() || currentPath || uiText('文件夹');
  const hasClipboard = getCachedPlatform()==='macos' || Boolean(clipboard?.paths.length);
  const [openMenu, setOpenMenu] = useState<{ kind: MenuKind; anchor: HTMLButtonElement } | null>(null);
  const shortcut = (...ids: string[]) => ids.map((id) => shortcutLabel(bindings.get(id), getCachedPlatform())).filter(Boolean).join(' / ') || uiText('无快捷键');
  const file = useFileStore.getState();
  const closeMenu = (restoreFocus = true) => {
    if (restoreFocus && openMenu?.anchor.isConnected) openMenu.anchor.focus({ preventScroll: true });
    setOpenMenu(null);
  };
  const toggleMenu = (kind: MenuKind, anchor: HTMLButtonElement) => {
    useLayoutStore.getState().pane.focusPane(paneId);
    setOpenMenu((previous) => previous?.kind === kind ? null : { kind, anchor });
  };
  const newFolder = () => window.dispatchEvent(new CustomEvent('tabula:new-folder', { detail: { paneId } }));
  const newFile = () => window.dispatchEvent(new CustomEvent('tabula:new-file', { detail: { paneId } }));
  const goBack = () => useLayoutStore.getState().pane.goBack(paneId);
  const goForward = () => useLayoutStore.getState().pane.goForward(paneId);
  const openPath = () => file.openPathBar(paneId, home ? '' : undefined);
  const searchLabel = home ? uiText('搜索文件') : uiText('搜索当前目录');
  const searchShortcut = home ? shortcut('search.global', 'search.global-recursive') : shortcut('search.focus');
  const openSearch = () => {
    if (!home) return file.openSearch(paneId);
    useLayoutStore.getState().pane.focusPane(paneId);
    void file.openGlobalSearch();
  };
  const openTools = (mode: ToolMode) => {
    const selectedPaths = selection();
    const path = ['content', 'duplicates', 'history', 'network'].includes(mode)
      ? currentPath : selectedPaths.size === 1 ? [...selectedPaths][0] : currentPath;
    useUiDialogsStore.getState().openTools(mode, paneId, path);
  };
  const toggleFavorite = () => {
    const added = useFavoritesStore.getState().toggleFavorite(currentPath);
    file.showToast(added ? uiText`已收藏: ${currentPath}` : uiText('已从收藏移除'), 'success', 1500);
  };
  const openTerminal = async () => {
    try {
      const result = await window.tabula.shell.openTerminal(currentPath);
      if (!result.ok) file.showToast(uiText`打开终端失败: ${result.error.message}`, 'error', 2500);
    } catch (error) {
      file.showToast(uiText`打开终端失败: ${String(error)}`, 'error', 2500);
    }
  };
  const copyPath = async () => {
    const selectedPaths = selection();
    const cursorPath = useFileStore.getState().panes[paneId]?.cursorPath;
    const paths = selectedPaths.size ? [...selectedPaths] : cursorPath ? [cursorPath] : [];
    try {
      await window.tabula.fs.writeClipboard(paths.join('\n'));
      file.showToast(uiText('路径已复制'), 'success', 1500);
    } catch (error) {
      file.showToast(uiText`复制路径失败: ${String(error)}`, 'error', 2500);
    }
  };
  const rename = () => {
    const selectedPaths = selection();
    const cursorPath = useFileStore.getState().panes[paneId]?.cursorPath;
    if (selectedPaths.size > 1) {
      file.showToast(uiText('重命名仅支持单选'), 'warn', 1500);
      return;
    }
    const target = cursorPath ?? [...selectedPaths][0];
    if (target) file.beginRename(paneId, target);
  };

  const newItems: ToolbarMenuEntry[] = [
    { id: 'new-folder', label: uiText('新建文件夹'), icon: <FolderPlus size={16} />, shortcut: shortcut('file.new-folder', 'file.new-folder-quick'), disabled: !currentPath, action: newFolder },
    { id: 'group-folder', label: uiText('用所选项目新建文件夹'), icon: <FolderPlus size={16}/>, shortcut: shortcut('file.group-folder'), disabled: !hasSelection, action: () => {requestGroupFolder(paneId);} },
    { id: 'new-file', label: uiText('新建文件'), icon: <FilePlus2 size={16} />, disabled: !currentPath, action: newFile },
  ];
  const viewItems: ToolbarMenuEntry[] = VIEW_MODES.map(({ mode, label, icon }) => ({
    id: `view-${mode}`, label: uiText`${label}视图`, icon, checked: viewMode === mode, action: () => file.setViewMode(paneId, mode),
  }));
  viewItems.push(
    { id: 'preview', label: uiText('预览窗格'), icon: <Eye size={16}/>, checked: preview, shortcut: shortcut('preview.side'), action:()=>file.toggleInspector(paneId,'preview') },
    { id: 'info', label: uiText('详细信息窗格'), icon: <Info size={16}/>, checked: info, shortcut: shortcut('view.info'), action:()=>file.toggleInspector(paneId,'info') },
  );
  const arrangeItems: ToolbarMenuEntry[] = [
    { type: 'heading', id: 'sort-heading', label: uiText('排序方式 · 再次选择切换方向') },
    ...SORT_FIELDS.map(({ field, label }) => ({
      id: `sort-${field}`, label: `${label}${sortBy === field && sortDir ? sortDir === 'asc' ? ' ↑' : ' ↓' : ''}`,
      checked: sortBy === field && sortDir !== null, action: () => file.cycleSort(field, paneId),
    })),
    { type: 'separator', id: 'group-separator' },
    ...GROUPS.map(({ mode, label }) => ({ id: `group-${mode}`, label, checked: groupBy === mode, action: () => file.setGroupBy(paneId, mode) })),
  ];
  const splitDirections: ToolbarMenuEntry[] = [
    { id: 'split-horizontal', label: uiText('左右分屏'), icon: <Columns2 size={16} />, shortcut: shortcut('pane.split-horizontal'), action: () => useLayoutStore.getState().pane.splitPane(paneId, 'horizontal') },
    { id: 'split-vertical', label: uiText('上下分屏'), icon: <PanelTop size={16} />, shortcut: shortcut('pane.split-vertical'), action: () => useLayoutStore.getState().pane.splitPane(paneId, 'vertical') },
  ];
  const splitItems: ToolbarMenuEntry[] = [
    { id: 'to-other-copy', label: uiText('复制到另一栏'), disabled: !hasSelection, action: () => sendAcross(paneId, [...selection()], 'copy') },
    { id: 'to-other-move', label: uiText('移动到另一栏'), disabled: !hasSelection, action: () => sendAcross(paneId, [...selection()], 'move') },
    ...splitDirections,
  ];
  const pathItem: ToolbarMenuEntry = { id: 'path', label: uiText('转到路径'), icon: <MapPin size={16} />, shortcut: shortcut('file.path-bar','navigation.address'), action: openPath };
  const searchItem: ToolbarMenuEntry = { id: 'search', label: searchLabel, icon: <Search size={16} />, shortcut: searchShortcut, action: openSearch };
  const moreItems: ToolbarMenuEntry[] = home ? [
    { id: 'open-folder', label: uiText('打开文件夹…'), icon: <FolderOpen size={16} />, action: home.openFolder },
    pathItem,
    searchItem,
    { type: 'separator', id: 'split-separator' },
    ...splitDirections,
  ] : [
    { id: 'back', label: uiText('后退'), icon: <ChevronLeft size={16} />, disabled: !canGoBack, action: goBack },
    { id: 'forward', label: uiText('前进'), icon: <ChevronRight size={16} />, disabled: !canGoForward, action: goForward },
    { type: 'separator', id: 'edit-separator' },
    { id: 'copy', label: uiText('复制'), icon: <Copy size={16} />, shortcut: shortcut('file.copy'), disabled: !hasSelection, action: () => file.copySelected(paneId) },
    { id: 'cut', label: uiText('剪切'), icon: <Scissors size={16} />, shortcut: shortcut('file.cut'), disabled: !hasSelection, action: () => file.cutSelected(paneId) },
    { id: 'paste', label: uiText('粘贴'), icon: <Clipboard size={16} />, shortcut: shortcut('file.paste'), disabled: !hasClipboard, action: () => { void file.pasteToPane(paneId); } },
    { id: 'paste-move', label:uiText('移到这里'), icon:<Clipboard size={16}/>, disabled:!hasClipboard, shortcut:shortcut('file.paste-move'), action:()=>{ void file.pasteToPane(paneId,true); } },
    { id: 'rename', label: uiText('重命名'), icon: <Pencil size={16} />, shortcut: shortcut('file.rename'), disabled: !hasSelection && !hasCursor, action: rename },
    { id: 'copy-path', label: uiText('复制路径'), shortcut:shortcut('file.copy-path'), icon: <Link2 size={16} />, disabled: !hasSelection && !hasCursor, action: () => { void copyPath(); } },
    { id: 'delete', label: uiText('移到回收站'), icon: <Trash2 size={16} />, shortcut: shortcut('file.delete'), disabled: !hasSelection, danger: true, action: () => requestMenuDelete(paneId, selection()) },
    { id: 'delete-permanent', label: uiText('永久删除'), icon: <Shredder size={16} />, shortcut: shortcut('file.delete-permanent'), disabled: !hasSelection, danger: true, action: () => requestMenuDelete(paneId, selection(), true) },
    { type: 'separator', id: 'folder-separator' },
    { id: 'new', label: uiText('新建'), icon: <Plus size={16} />, children: newItems },
    pathItem,
    { id: 'refresh', label: uiText('刷新'), icon: <RotateCw size={16} />, shortcut: shortcut('file.refresh'), disabled: !currentPath, action: () => { file.requestRefresh(paneId); } },
    { id: 'favorite', label: isFavorite ? uiText('从收藏移除') : uiText('收藏当前目录'), icon: <Star size={16} />, checked: isFavorite, disabled: !currentPath, action: toggleFavorite },
    { id: 'terminal', label: uiText('在当前目录打开终端'), icon: <Terminal size={16} />, disabled: !currentPath, action: () => { void openTerminal(); } },
    { type: 'separator', id: 'display-separator' },
    { id: 'view', label: uiText('视图'), icon: <LayoutList size={16} />, children: viewItems },
    { id: 'arrange', label: uiText('排序与分组'), icon: <ArrowDownUp size={16} />, children: arrangeItems },
    { id: 'filter', label: uiText`文件类型：${FILE_TYPES.find((item) => item.value === fileType)?.label ?? uiText('全部类型')}`, icon: <Filter size={16} />, children: FILE_TYPES.map(({ value, label }) => ({ id: `filter-${value}`, label, checked: fileType === value, action: () => file.setFileType(paneId, value) })) },
    { id: 'hidden', label: uiText('显示隐藏文件'), icon: <Eye size={16} />, checked: showHidden, action: file.toggleShowHidden },
    { id: 'extensions', label: uiText('显示扩展名'), icon: <Type size={16} />, checked: showExtensions, action: file.toggleShowExtensions },
    searchItem,
    { id: 'split', label: uiText('分屏'), icon: <Columns2 size={16} />, children: splitItems },
    { id: 'tools', label: uiText('文件工具'), icon: <Wrench size={16} />, children: FILE_TOOLS.map(({ mode, label }) => ({ id: `tool-${mode}`, label, disabled: mode !== 'network' && !currentPath, action: () => openTools(mode) })) },
  ];
  const historyItems: ToolbarMenuEntry[] = (openMenu?.kind === 'back'
    ? history.slice(0, historyIndex).reverse()
    : history.slice(historyIndex + 1)).slice(0, 20).map((path, index) => ({
    id: `history-${index}`, label: path === HOME ? uiText('首页') : path, action: () => useLayoutStore.getState().pane.navigate(paneId, path),
  }));
  const menuItems = openMenu?.kind === 'new' ? newItems : openMenu?.kind === 'arrange' ? arrangeItems
    : openMenu?.kind === 'more' ? moreItems : historyItems;
  const menuLabel = openMenu?.kind === 'new' ? uiText('新建') : openMenu?.kind === 'arrange' ? uiText('排序与分组')
    : openMenu?.kind === 'more' ? uiText('更多操作') : uiText('浏览历史');

  return (
    <div className={`toolbar${searchOpen ? ' searching' : ''}`} role="toolbar" aria-label={home ? uiText('首页工具栏') : uiText('文件夹工具栏')} data-no-context-menu onContextMenu={(event) => event.preventDefault()}>
      <div className="toolbar-navigation toolbar-group">
        {([{ direction: 'back', label: uiText('后退'), icon: <ChevronLeft size={21} />, enabled: canGoBack, action: goBack },
          { direction: 'forward', label: uiText('前进'), icon: <ChevronRight size={21} />, enabled: canGoForward, action: goForward }] as const).map(({ direction, label, icon, enabled, action }) => (
          <Tooltip key={direction} label={uiText`${label}（右键查看历史）`} shortcut={shortcut('navigation.' + direction)}>
            <button className="toolbar-btn" aria-label={label} disabled={!enabled} onClick={action} onContextMenu={(event) => { event.preventDefault(); if (enabled) toggleMenu(direction, event.currentTarget); }}>{icon}</button>
          </Tooltip>
        ))}
        <Tooltip label={uiText("向上一级")} shortcut={shortcut('navigation.parent')}>
          <button className="toolbar-btn" aria-label={uiText("向上一级")} disabled={!parent}
            onClick={() => { if (parent) void useLayoutStore.getState().pane.navigate(paneId, parent); }}>
            <ChevronUp size={18} />
          </button>
        </Tooltip>
      </div>
      <button className="toolbar-location" title={currentPath || uiText('转到路径')} aria-label={home ? uiText('首页，转到路径') : uiText`当前目录：${folderName}，转到路径`} onClick={openPath}>
        <span>{home ? uiText('首页') : folderName}</span>
      </button>
      <div className="toolbar-actions toolbar-group">
        {home ? (
          <span className="toolbar-create">
            <Tooltip label={uiText("打开文件夹…")}>
              <button className="toolbar-btn" aria-label={uiText("打开文件夹")} onClick={home.openFolder}><FolderOpen size={18} /></button>
            </Tooltip>
          </span>
        ) : (
          <>
            <span className="toolbar-create">
              <Tooltip label={uiText("新建文件夹或文件（右键新建文件）")} shortcut={shortcut('file.new-folder', 'file.new-folder-quick')}>
                <button className="toolbar-btn" aria-label={uiText("新建")} aria-haspopup="menu" aria-expanded={openMenu?.kind === 'new'} onClick={(event) => toggleMenu('new', event.currentTarget)} onContextMenu={(event) => { event.preventDefault(); if (currentPath) newFile(); }}><Plus size={18} /></button>
              </Tooltip>
            </span>
            <div className="toolbar-view-switch" role="group" aria-label={uiText("视图模式")}>
              {VIEW_MODES.map(({ mode, icon, label }) => <Tooltip key={mode} label={uiText`${label}视图`}>
                <button className={`toolbar-btn ${viewMode === mode ? 'active' : ''}`} aria-label={uiText`${label}视图`} aria-pressed={viewMode === mode} onClick={() => file.setViewMode(paneId, mode)}>{icon}</button>
              </Tooltip>)}
            </div>
            <span className="toolbar-arrange"><Tooltip label={uiText("排序与分组")}>
              <button className="toolbar-btn" aria-label={uiText("排序与分组")} aria-haspopup="menu" aria-expanded={openMenu?.kind === 'arrange'} onClick={(event) => toggleMenu('arrange', event.currentTarget)}><ArrowDownUp size={17} /></button>
            </Tooltip></span>
          </>
        )}
        <span className="toolbar-split"><Tooltip label={uiText("左右分屏")} shortcut={shortcut('pane.split-horizontal')}>
          <button className="toolbar-btn" aria-label={uiText("左右分屏")} onClick={() => useLayoutStore.getState().pane.splitPane(paneId, 'horizontal')}><Columns2 size={17} /></button>
        </Tooltip></span>
        <Tooltip label={uiText("更多操作")}>
          <button className={`toolbar-btn toolbar-more ${openMenu?.kind === 'more' ? 'active' : ''}`} aria-label={uiText("更多操作")} aria-haspopup="menu" aria-expanded={openMenu?.kind === 'more'} onClick={(event) => toggleMenu('more', event.currentTarget)}><CircleEllipsis size={19} /></button>
        </Tooltip>
      </div>
      {searchOpen ? <SearchBar paneId={paneId} /> : (
        <span className="toolbar-search">
          <Tooltip label={searchLabel} shortcut={searchShortcut}>
            <button className="toolbar-btn" aria-label={searchLabel} onClick={openSearch}>
              <Search size={16} /><span>{uiText("搜索")}</span>
            </button>
          </Tooltip>
        </span>
      )}
      {openMenu && <ToolbarMenu key={openMenu.kind} anchor={openMenu.anchor} label={menuLabel} items={menuItems} paneId={paneId} onClose={closeMenu} />}
    </div>
  );
}
