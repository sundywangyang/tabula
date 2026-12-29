import type { AppConfig } from '@tabula/bridge';
import { findPaneInLayout } from './file/paths';
import { virtualPage } from './file/locations';
import { ensureStartupDirectory } from './startup-directory';
import { useLayoutStore } from './layout-store';
import { useFileStore } from './file-store';
import { useFavoritesStore } from './favorites-store';
import { useSettingsStore } from './settings-store';

/** Reuse the configuration read for the theme. Window sessions are window-specific. */
export async function prepareWorkspace(snapshot?: AppConfig) {
  await Promise.all([
    useSettingsStore.getState().hydrate(snapshot),
    useFavoritesStore.getState().hydrate(snapshot),
    useFileStore.getState().hydrateFromConfig(snapshot),
    useLayoutStore.getState().hydrateFromConfig(snapshot),
  ]);
  const { ensurePane } = useFileStore.getState();
  const { rootLayout, activePaneId, getAllPaneIds } = useLayoutStore.getState();
  const ids = getAllPaneIds();
  await Promise.all(ids.map(id => ensurePane(id, snapshot?.defaultView ?? 'details')));

  const pane = findPaneInLayout(rootLayout, activePaneId);
  if (pane?.type !== 'pane') return;
  const tab = pane.tabs.find(item => item.id === pane.activeTabId);
  if (!tab?.path || virtualPage(tab.path) || tab.path === 'trash:///') return;

  // Let fast local listings join the first paint. For slow or remote paths, mount
  // the cancellable loading view after one frame and keep the same request alive.
  const listing = ensureStartupDirectory(activePaneId, tab.path);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([listing, new Promise<void>(resolve => { timer = setTimeout(resolve, 16); })]);
  } finally {
    clearTimeout(timer);
  }
}
