/**
 * 设置页 (P5 v1 + P7 v1)
 *
 * 全屏模态对话框,包含所有用户偏好设置项。
 * 由 TitleBar 设置按钮或快捷键 Ctrl+, 触发打开。
 *
 * 标签页(P7 v1):
 * - 外观
 * - 文件列表
 * - 操作
 * - 语言
 * - 快捷键
 */
import { uiText } from '@tabula/core/locale';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Palette, Files, MousePointer2, Globe2, Keyboard, Puzzle, Info, Check, X } from 'lucide-react';
import { appIcon } from '../../components/app-icon';
import { useModal } from '../../components/use-modal';
import { ACCENT_PRESETS, useThemeStore, type ThemeMode } from '../../stores/theme-store';
import { useSettingsStore, type SortField, type SortDir, type Language } from '../../stores/settings-store';
import { getCachedPlatform } from '../../platform-cache';
import { makeFolderTab, useFileStore } from '../../stores/file-store';
import { useLayoutStore } from '../../stores/layout-store';
import { Shortcuts } from './Shortcuts';
import { FolderDefault } from './FolderDefault';
import { UpdateSettings } from '../update/UpdateNotification';
import './Settings.css';

const THEME_OPTIONS: { value: ThemeMode; label: string; desc: string }[] = [
  { value: 'light', label: uiText('浅色'), desc: uiText('明亮的浅色主题') },
  { value: 'dark', label: uiText('深色'), desc: uiText('深色主题,适合夜间使用') },
  { value: 'system', label: uiText('跟随系统'), desc: uiText('自动跟随操作系统的外观设置') },
];

const SORT_OPTIONS: { value: SortField; label: string }[] = [
  { value: 'name', label: uiText('名称') },
  { value: 'size', label: uiText('大小') },
  { value: 'mtime', label: uiText('修改时间') },
  { value: 'type', label: uiText('类型') },
];

const SORT_DIR_OPTIONS: { value: SortDir; label: string }[] = [
  { value: 'asc', label: uiText('升序 ↑') },
  { value: 'desc', label: uiText('降序 ↓') },
];

const LANG_OPTIONS: { value: Language; label: string }[] = [
  { value: 'zh-CN', label: uiText('简体中文') },
  { value: 'en-US', label: 'English' },
];

type TabId = 'appearance' | 'filelist' | 'operations' | 'language' | 'shortcuts' | 'extensions' | 'about';

interface TabDef {
  id: TabId;
  label: string;
  icon: React.ReactNode;
}

const TABS: TabDef[] = [
  { id: 'appearance', label: uiText('外观'), icon: <Palette size={16} /> },
  { id: 'filelist', label: uiText('文件列表'), icon: <Files size={16} /> },
  { id: 'operations', label: uiText('操作'), icon: <MousePointer2 size={16} /> },
  { id: 'language', label: uiText('语言'), icon: <Globe2 size={16} /> },
  { id: 'shortcuts', label: uiText('快捷键'), icon: <Keyboard size={16} /> },
  { id: 'extensions', label: uiText('扩展'), icon: <Puzzle size={16} /> },
  { id: 'about', label: uiText('关于'), icon: <Info size={16} /> },
];

interface ToggleProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
}

function Toggle({ checked, onChange, label, description }: ToggleProps) {
  return (
    <label className="settings-toggle-row">
      <span className="settings-toggle-text">
        <span className="settings-toggle-label">{label}</span>
        {description && <span className="settings-toggle-desc">{description}</span>}
      </span>
      <button
        className={`settings-toggle ${checked ? 'on' : 'off'}`}
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        title={checked ? uiText('点击关闭') : uiText('点击开启')}
      >
        <span className="settings-toggle-thumb" />
      </button>
    </label>
  );
}

interface SelectProps {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  label: string;
}

function Select({ value, options, onChange, label }: SelectProps) {
  return (
    <div className="settings-select-row">
      <span className="settings-select-label">{label}</span>
      <select
        className="settings-select"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface SettingsSectionProps {
  title: string;
  children: React.ReactNode;
}

function SettingsSection({ title, children }: SettingsSectionProps) {
  return (
    <div className="settings-section">
      <div className="settings-section-title">{title}</div>
      <div className="settings-section-body">{children}</div>
    </div>
  );
}

interface SettingsProps {
  onClose: () => void;
}

export function Settings({ onClose }: SettingsProps) {
  async function openLogs() {
    try {
      const { dir } = await window.tabula.log.getPaths();
      const { pane, activePaneId } = useLayoutStore.getState();
      pane.openTab(activePaneId, makeFolderTab(dir));
      onClose();
    } catch (error) {
      useFileStore.getState().showToast(uiText`无法打开日志目录：${String(error)}`, 'error');
    }
  }

  const panelRef = useRef<HTMLDivElement>(null);
  useModal(panelRef, onClose);
  const thumbnailSize = useFileStore(s => s.thumbnailSize);
  // 标签页 (P7 v1)
  const [activeTab, setActiveTab] = useState<TabId>('appearance');
  const [explorer, setExplorer] = useState(false);
  const [message, setMessage] = useState('');
  const [changing, setChanging] = useState(false);
  const updateMenu = async (value?: boolean) => {
    setChanging(true);
    try {
      const result = await window.tabula.windows.explorerMenu(value);
      if (result.ok) { setExplorer(result.data); setMessage(''); }
      else setMessage(result.error.message);
    } catch (e) { setMessage(String(e)); }
    finally { setChanging(false); }
  };
  useEffect(() => {
    if (activeTab === 'operations' && getCachedPlatform() === 'windows') void updateMenu();
  }, [activeTab]);

  // P7: 取 app version(给"关于"tab 用)
  const [version, setVersion] = useState<string>('');
  useEffect(() => {
    void window.tabula.app.version().then(setVersion);
  }, []);

  // theme-store (theme + accent)
  const mode = useThemeStore((s) => s.mode);
  const accentColor = useThemeStore((s) => s.accentColor);
  const themeSetMode = useThemeStore((s) => s.setMode);
  const themeSetAccent = useThemeStore((s) => s.setAccent);

  // settings store
  const pinyinJump = useFileStore(s => s.pinyinJump);
  const showDotFiles = useFileStore(s => s.showDotFiles);
  const showSystem = useFileStore(s => s.showSystem);
  const showHidden = useFileStore((s) => s.showHidden);
  const showExtensions = useSettingsStore((s) => s.showExtensions);
  const sortBy = useSettingsStore((s) => s.sortBy);
  const sortDir = useSettingsStore((s) => s.sortDir);
  const confirmDelete = useSettingsStore((s) => s.confirmDelete);
  const language = useSettingsStore((s) => s.language);
  const setVisibility = useFileStore(s => s.setVisibility);
  const setShowExtensions = useSettingsStore((s) => s.setShowExtensions);
  const setSortBy = useSettingsStore((s) => s.setSortBy);
  const setSortDir = useSettingsStore((s) => s.setSortDir);
  const setConfirmDelete = useSettingsStore((s) => s.setConfirmDelete);
  const setLanguage = useSettingsStore((s) => s.setLanguage);
  const setTheme = useSettingsStore((s) => s.setTheme);

  // 同步 theme → themeStore + settingsStore
  const handleThemeChange = useCallback(
    (v: ThemeMode) => {
      themeSetMode(v);
      setTheme(v);
    },
    [themeSetMode, setTheme],
  );

  const handleAccentChange = useCallback(
    (v: string) => {
      themeSetAccent(v);
      useSettingsStore.getState().setAccent(v);
    },
    [themeSetAccent],
  );

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  // Esc 关闭设置
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="ui-overlay settings-overlay" onMouseDown={handleBackdropClick}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={uiText("设置")} className="ui-surface settings-panel settings-panel-wide" onMouseDown={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="settings-header">
          <span className="settings-title">{uiText("设置")}</span>
          <button className="settings-close" aria-label={uiText("关闭设置")} onClick={onClose} title={uiText("关闭 (Esc)")}>
            <X size={15} />
          </button>
        </div>

        {/* Body: 左侧 tab 栏 + 右侧内容 */}
        <div className="settings-layout">
          <nav className="settings-tabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={activeTab === t.id}
                className={`settings-tab ${activeTab === t.id ? 'active' : ''}`}
                onClick={() => setActiveTab(t.id)}
              >
                <span className="settings-tab-icon" data-kind={t.id}>{t.icon}</span>
                <span className="settings-tab-label">{t.label}</span>
              </button>
            ))}
          </nav>

          <div className="settings-content">
            {activeTab === 'appearance' && (
              <SettingsSection title={uiText("外观")}>
                <div className="settings-group">
                  <div className="settings-group-label">{uiText("主题")}</div>
                  <div className="settings-radio-group">
                    {THEME_OPTIONS.map((opt) => (
                      <label
                        key={opt.value}
                        title={opt.desc}
                        className={`settings-radio ${mode === opt.value ? 'active' : ''}`}
                      >
                        <input
                          type="radio"
                          name="theme"
                          value={opt.value}
                          checked={mode === opt.value}
                          onChange={() => handleThemeChange(opt.value)}
                        />
                        <span className={`appearance-preview preview-${opt.value}`} aria-hidden="true">
                          <span className="appearance-window" />
                        </span>
                        <span className="settings-radio-label">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="settings-group">
                  <div className="settings-group-label">{uiText("重点色")}</div>
                  <div className="settings-accent-row">
                    {ACCENT_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        className={`settings-accent-dot ${
                          accentColor.toLowerCase() === p.value.toLowerCase() ? 'active' : ''
                        }`}
                        style={{ background: p.value }}
                        onClick={() => handleAccentChange(p.value)}
                        title={p.name}
                        aria-label={p.name}
                        aria-pressed={accentColor.toLowerCase() === p.value.toLowerCase()}
                      >
                        <Check size={15} strokeWidth={3} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>
              </SettingsSection>
            )}

            {activeTab === 'filelist' && (
              <SettingsSection title={uiText("文件列表")}>
                <label className="settings-select-row">{uiText("缩略图尺寸：")}{thumbnailSize}px <input aria-label={uiText("缩略图尺寸")} type="range" min="40" max="160" step="8" value={thumbnailSize} onChange={event => useFileStore.getState().setThumbnailSize(Number(event.target.value))} /></label>
                <Toggle label={uiText("拼音首字母定位")} description={uiText("在文件列表键入名称前缀或拼音首字母，如输入 xm 定位“项目”。")}
                  checked={pinyinJump} onChange={v => useFileStore.getState().setPinyinJump(v)} />
                <Toggle
                  label={uiText("显示隐藏文件")}
                  description={uiText("显示带有隐藏属性的项目")}
                  checked={showHidden}
                  onChange={v => setVisibility('showHidden', v)}
                />
                <Toggle
                  label={uiText("显示系统文件")} description={uiText("系统保护项同时带有隐藏属性时，需开启两个选项")}
                  checked={showSystem} onChange={v => setVisibility('showSystem', v)}
                />
                <Toggle
                  label={uiText("显示点文件")} description={uiText("显示名称以 . 开头的文件和目录")}
                  checked={showDotFiles} onChange={v => setVisibility('showDotFiles', v)}
                />
                <Toggle
                  label={uiText("显示文件扩展名")}
                  description={uiText("在文件列表中显示扩展名")}
                  checked={showExtensions}
                  onChange={setShowExtensions}
                />
                <Select
                  label={uiText("排序方式")}
                  value={sortBy}
                  options={SORT_OPTIONS}
                  onChange={(v) => setSortBy(v as SortField)}
                />
                <Select
                  label="排序方向"
                  value={sortDir}
                  options={SORT_DIR_OPTIONS}
                  onChange={(v) => setSortDir(v as SortDir)}
                />
              </SettingsSection>
            )}

            {activeTab === 'operations' && (
              <SettingsSection title={uiText("操作")}>
                {getCachedPlatform() === 'windows' && <FolderDefault />}
                {getCachedPlatform() === 'windows' && <Toggle label={uiText("在 Tabula 中打开")}
                  description={message || (changing ? uiText('正在读取资源管理器设置…') : uiText('添加到当前用户的文件夹和目录空白处右键菜单，可在“显示更多选项”中找到。'))}
                  checked={explorer} onChange={value => { if (!changing) void updateMenu(value); }} />}
                <Toggle
                  label="确认删除"
                  description="删除文件前显示确认对话框"
                  checked={confirmDelete}
                  onChange={setConfirmDelete}
                />
              </SettingsSection>
            )}

            {activeTab === 'language' && (
              <SettingsSection title={uiText("语言")}>
                <Select
                  label={uiText("界面语言")}
                  value={language}
                  options={LANG_OPTIONS}
                  onChange={(v) => setLanguage(v as Language)}
                />
                <div className="settings-hint">{uiText("重启应用后生效")}</div>
              </SettingsSection>
            )}

            {activeTab === 'shortcuts' && <Shortcuts />}

            {activeTab === 'extensions' && (
              <SettingsSection title="扩展">
                <ExtensionManager />
              </SettingsSection>
            )}

            {activeTab === 'about' && (
              <SettingsSection title={uiText("关于与诊断")}>
                <div className="settings-row">
                  <img src={appIcon} className="settings-app-icon" alt="" width="52" height="52" />
                  <div className="settings-row-label">
                    <div className="settings-row-title">Tabula</div>
                    <div className="settings-row-desc">
                      {uiText("多标签文件管理器")}
                    </div>
                  </div>
                  <div className="settings-row-value">
                    <span className="settings-version-chip">v{version}</span>
                  </div>
                </div>
                <div className="settings-row">
                  <div className="settings-row-label">
                    <div className="settings-row-title">{uiText("日志目录")}</div>
                    <div className="settings-row-desc">
                      {uiText("查看主进程与渲染进程的运行日志")}
                    </div>
                  </div>
                  <div className="settings-row-value">
                    <button
                      className="settings-link-button"
                      onClick={() => void openLogs()}
                    >
                      {uiText("打开日志目录")}
                    </button>
                  </div>
                </div>
                <div className="settings-row">
                  <div className="settings-row-label">
                    <div className="settings-row-title">{uiText("开发者工具")}</div>
                  </div>
                  <button className="settings-link-button" onClick={() => void window.tabula.app.openDevTools()}>
                    {uiText("打开 DevTools")}
                  </button>
                </div>
                <UpdateSettings />
              </SettingsSection>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** P6 v1:扩展管理组件 */
function ExtensionManager() {
  const [extensions, setExtensions] = useState<
    Array<{ id: string; name: string; displayName: string; version: string; description?: string; builtin: boolean; enabled: boolean }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const list = await window.tabula.extensions.list();
        if (!cancelled) setExtensions(list);
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, []);

  const handleToggle = useCallback(async (id: string, enabled: boolean) => {
    const r = enabled
      ? await window.tabula.extensions.enable(id)
      : await window.tabula.extensions.disable(id);
    if (!r.ok) {
      useFileStore.getState().showToast(`操作失败: ${r.error.message}`, 'error', 2500);
      return;
    }
    setExtensions((prev) =>
      prev.map((ext) => (ext.id === id ? { ...ext, enabled } : ext)),
    );
  }, []);

  if (loading) return <div className="settings-loading">加载中…</div>;
  if (error) return <div className="settings-error">{error}</div>;
  if (extensions.length === 0) {
    return <div className="settings-empty">暂未安装任何扩展</div>;
  }

  return (
    <div className="settings-extension-list">
      {extensions.map((ext) => (
        <div key={ext.id} className="settings-extension-item">
          <div className="settings-extension-info">
            <div className="settings-extension-name">
              {ext.displayName || ext.name}
              {ext.builtin && <span className="settings-extensionBuiltin">内置</span>}
            </div>
            <div className="settings-extension-desc">{ext.description ?? ext.id}</div>
            <div className="settings-extension-meta">v{ext.version}</div>
          </div>
          <div className="settings-extension-actions">
            <button
              className={`settings-toggle ${ext.enabled ? 'on' : 'off'}`}
              role="switch"
              aria-checked={ext.enabled}
              onClick={() => handleToggle(ext.id, !ext.enabled)}
              title={ext.enabled ? '禁用' : '启用'}
            >
              <span className="settings-toggle-thumb" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
