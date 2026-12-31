import { uiText,language } from '@tabula/core/locale';
import { useSettingsStore } from '../settings-store';
import { useFileStore } from '../file-store';
import { useLayoutStore } from '../layout-store';
import { useUiDialogsStore, type DeleteConfirmation } from '../ui-dialogs-store';
import { basename, findPaneInLayout } from './paths';
import { virtualPage } from './locations';

export interface DeleteRequest {
  paneId: string;
  paths: string[];
  permanent?: boolean;
}

// A split-pane menu belongs to the pane that opened it, even if focus changed.
export function requestMenuDelete(paneId: string, selected: ReadonlySet<string>, permanent = false) {
  if (!selected.size) return;
  const detail: DeleteRequest = { paneId, paths: [...selected] };
  if (permanent) detail.permanent = true;
  window.dispatchEvent(new CustomEvent('tabula:confirm-delete', { detail }));
}

function activeTab(paneId: string) {
  const pane = findPaneInLayout(useLayoutStore.getState().rootLayout, paneId);
  return pane?.type === 'pane' ? pane.tabs.find(tab => tab.id === pane.activeTabId) : undefined;
}

export function inRecycleBin(paneId: string) {
  return activeTab(paneId)?.path === 'trash:///';
}

export function requestDeletion(paneId: string, permanent: boolean, menuPaths?: string[]): boolean {
  const files = useFileStore.getState();
  const dialogs = useUiDialogsStore.getState();
  if (dialogs.confirmDeleteOpen || dialogs.confirmPermanentDeleteOpen) return false;
  const tab = activeTab(paneId);
  if (!tab || virtualPage(tab.path)) return false;
  const bin = tab.path === 'trash:///';
  // Never reuse a previous folder's selection in a virtual tab.
  if (bin && (menuPaths || files.trashLoading || files.trashError)) return false;
  const selected = bin ? files.trashSelectedPaths : files.panes[paneId]?.selectedPaths;
  const paths = menuPaths ? [...menuPaths] : Array.from(selected ?? []);
  if (!paths.length) {
    files.showToast(uiText('未选中任何项'), 'warn');
    return false;
  }
  const data: DeleteConfirmation = { paneId, paths };
  if (bin) data.bin = { tabId: tab.id, items: files.trashItems };
  if (bin || permanent) dialogs.setConfirmPermanentDelete(data);
  else if (useSettingsStore.getState().confirmDelete) dialogs.setConfirmDelete(data);
  else void confirmDeletion(data, false).catch(error => files.showToast(String(error), 'error'));
  return true;
}

export function deletionMessage(data: DeleteConfirmation, permanent: boolean) {
  const { paths, bin } = data;
  const names = paths.slice(0, 3).map(path => {
    const name = bin?.items.find(item => item.itemPath === path)?.name ?? basename(path);
    return '“' + name + '”';
  }).join('、');
  const label = paths.length === 1 ? names : uiText('以下 ') + paths.length + uiText(' 项');
  const list = paths.length > 1 ? '\n' + names + (paths.length > 3 ? '…' : '') : '';
  if (language()==='en-US') return permanent
    ? 'Permanently delete ' + label + (bin?' from the Recycle Bin':'') + '?' + list
    : 'Move ' + label + ' to the Recycle Bin?' + list + '\nYou can restore these items from the Recycle Bin.';
  if (permanent) return uiText('要永久删除') + (bin ? uiText('回收站中的') : '') + label + uiText('吗？') + list;
  return uiText('要将') + label + uiText('移到回收站吗？') + list + uiText('\n你可以从回收站恢复这些项目。');
}

export async function confirmDeletion(data: DeleteConfirmation, permanent: boolean) {
  const { paneId, paths, bin } = data;
  const files = useFileStore.getState();
  if (!bin) {
    // These actions also check the current folder, listing and exact selection.
    return permanent ? files.permanentDelete(paneId, paths) : files.deleteSelected(paneId, paths);
  }
  const tab = activeTab(paneId);
  const selected = files.trashSelectedPaths;
  const remaining = new Set(paths);
  for (const item of bin.items) {
    remaining.delete(item.itemPath);
    if (!remaining.size) break;
  }
  if (!permanent || tab?.id !== bin.tabId || tab.path !== 'trash:///' ||
      files.trashLoading || files.trashError || files.trashItems !== bin.items ||
      selected.size !== paths.length || paths.some(path => !selected.has(path)) ||
      remaining.size > 0) {
    files.showToast(uiText('回收站内容或选中项已变化，请重新选择并确认'), 'warn');
    return;
  }
  return files.permanentDeleteItems(paths);
}
