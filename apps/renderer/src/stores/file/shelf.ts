import { create } from 'zustand';
import { uiText } from '@tabula/core/locale';
import type { FsEntry, ShelfReference, ToolMethods } from '@tabula/bridge';
import { useFileStore } from '../file-store';

export const useShelf = create<{ paneId: string | null; count: number }>(() => ({ paneId: null, count: 0 }));

export async function shelfRefs(change?: ToolMethods['shelfEdit']['input']): Promise<ShelfReference[]> {
  let refs: ShelfReference[];
  if (change) {
    const result = await window.tabula.tools.run('shelfEdit', change);
    if (!result.ok) throw Error(result.error.message);
    refs = result.data;
  } else refs = await window.tabula.config.get('fileShelf') ?? [];
  useShelf.setState({ count: refs.length });
  return refs;
}

export function shelfSelection(paneId: string, target?: FsEntry | null): ShelfReference[] {
  const pane = useFileStore.getState().panes[paneId];
  if (!pane) return [];
  const entries = target && !pane.selectedPaths.has(target.path)
    ? [target] : pane.entries.filter(entry => pane.selectedPaths.has(entry.path));
  return entries.map(({ path, fileId, birthtime, isDirectory }) => ({ path, fileId, birthtime, isDirectory }));
}

export async function addToShelf(paneId: string, target?: FsEntry | null) {
  const files = useFileStore.getState();
  const add = shelfSelection(paneId, target);
  if (!add.length) return;
  try {
    const refs = await shelfRefs({ add });
    files.showToast(uiText('已加入暂存区，共 ') + refs.length + uiText(' 项'), 'success');
  } catch (error) { files.showToast(String(error), 'error'); }
}
