import { uiText } from '@tabula/core/locale';
import { useEffect, useState } from 'react';
import { Minus, PanelLeft, Settings, X } from 'lucide-react';
import { getCachedPlatform } from '../platform-cache';
import { appIcon } from './app-icon';
import './TitleBar.css';

export function AppSettings({ onOpen }: { onOpen: () => void }) {
  return (
    <button className="app-settings" onClick={onOpen} aria-label={uiText("设置")} title={uiText("设置")}>
      <img src={appIcon} alt="" draggable={false} />
      <span>Tabula</span>
      <Settings size={17} strokeWidth={1.7} />
    </button>
  );
}

function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const sync = () => void window.tabula.windows.isMaximized().then(setMaximized);
    let timer: number | undefined;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, 100);
    };
    sync();
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  const zoomLabel = maximized ? uiText('还原') : uiText('最大化');
  return (
    <div className="title-bar-window-controls" role="group" aria-label={uiText("窗口控制")}>
      <button className="win-ctrl-btn win-ctrl-close" title={uiText("关闭")} aria-label={uiText("关闭")}
        onClick={() => window.tabula.windows.closeCurrent()}><X /></button>
      <button className="win-ctrl-btn win-ctrl-minimize" title={uiText("最小化")} aria-label={uiText("最小化")}
        onClick={() => window.tabula.windows.minimize()}><Minus /></button>
      <button className="win-ctrl-btn win-ctrl-maximize" title={zoomLabel} aria-label={zoomLabel}
        onClick={async () => {
          await window.tabula.windows.maximize();
          setMaximized(await window.tabula.windows.isMaximized());
        }}>
        <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
          <path d={maximized ? 'M1 6h5V1ZM11 6H6v5Z' : 'M1 8V1h7ZM11 4v7H4Z'} />
        </svg>
      </button>
    </div>
  );
}

export function TitleBar({ sidebarVisible, onToggleSidebar, onSettingsOpen }: {
  sidebarVisible: boolean;
  onToggleSidebar: () => void;
  onSettingsOpen: () => void;
}) {
  const nativeButtons = getCachedPlatform() === 'macos';
  const label = sidebarVisible ? uiText('隐藏侧边栏') : uiText('显示侧边栏');
  return (
    <header className={`title-bar ${nativeButtons ? 'is-mac' : ''} ${sidebarVisible ? '' : 'is-wide'}`} data-no-context-menu>
      {!nativeButtons && <WindowButtons />}
      <button className="title-bar-action" onClick={onToggleSidebar}
        title={label} aria-label={label} aria-pressed={sidebarVisible}>
        <PanelLeft size={19} strokeWidth={1.65} />
      </button>
      {!sidebarVisible && <AppSettings onOpen={onSettingsOpen} />}
    </header>
  );
}
