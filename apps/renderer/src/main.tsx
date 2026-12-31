import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { useThemeStore } from './stores/theme-store';
import { initPlatformCache } from './platform-cache';
import { prepareWorkspace } from './stores/startup-workspace';
import './styles/global.css';

// 把任何渲染端错误写到 stderr(打包后方便诊断黑屏)
window.addEventListener('error', (e) => {
  // eslint-disable-next-line no-console
  console.error('[renderer] uncaught:', e.error?.stack ?? e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  // eslint-disable-next-line no-console
  console.error('[renderer] unhandled rejection:', e.reason?.stack ?? String(e.reason));
});

async function mount(): Promise<void> {
  document.documentElement.lang = window.tabula?.locale ?? 'zh-CN';
  // 在任何 React 内容显示前应用保存的主题和重点色。
  const [config] = await Promise.all([useThemeStore.getState().hydrate(), initPlatformCache()]);
  await prepareWorkspace(config);
  const rootEl = document.getElementById('root');
  if (!rootEl) throw new Error('root element not found');
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App initialSidebarWidth={config?.sidebarWidth} />
    </React.StrictMode>,
  );
}

void mount().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[renderer] mount failed:', err);
  throw err;
});
