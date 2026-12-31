import { uiText } from '@tabula/core/locale';
import type { DragEvent } from 'react';
import { useFileStore, type DragState } from '../../stores/file-store';
import { getCachedPlatform } from '../../platform-cache';
import { createShortcuts } from '../../stores/file/shortcuts';
import { virtualPage } from '../../stores/file/locations';
import { parentPath, sameFilePath } from '../../stores/file/paths';

export function shortcutDrag(event: Pick<DragEvent,'altKey'|'metaKey'>) {
  const platform=getCachedPlatform();
  return event.altKey && (platform==='windows' || (platform==='macos' && event.metaKey));
}

function isDirectoryTarget(path?: string): path is string {
  return !!path && path !== 'trash:///' && !virtualPage(path);
}

export function copyBlockReason(paths: string[], target: string) {
  if (paths.some(source => sameFilePath(source, target))) return uiText('无法拖放到选中的文件夹自身');
  if (paths.every(source => sameFilePath(parentPath(source), target))) return uiText('同目录拖动无操作');
}

export function dragOverDirectory(
  event: DragEvent<HTMLElement>,
  path: string | undefined,
  kind: NonNullable<DragState['targetKind']>,
) {
  const { dragState, setDragTarget } = useFileStore.getState();
  if (!dragState || !isDirectoryTarget(path)) return;
  event.preventDefault();
  event.stopPropagation();
  const effect = shortcutDrag(event) ? 'link' : 'copy';
  event.dataTransfer.dropEffect = effect;
  if (dragState.targetPath !== path || dragState.targetKind !== kind || dragState.effect !== effect) {
    setDragTarget(path, kind, effect);
  }
}

export function leaveDirectory(event: DragEvent<HTMLElement>) {
  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
  useFileStore.getState().setDragTarget(null, null);
}

export function dropIntoDirectory(event: DragEvent<HTMLElement>, path?: string, paneId?: string) {
  event.preventDefault();
  event.stopPropagation();
  const { dragState, endDrag, performBulk, showToast } = useFileStore.getState();
  if (!dragState) return;
  endDrag();
  if (!isDirectoryTarget(path)) return;
  const { paths, sourcePaneId } = dragState;
  if (shortcutDrag(event)) return createShortcuts(paths,path);
  const reason = copyBlockReason(paths, path);
  if (reason) {
    showToast(reason, 'info', 1500);
    return;
  }
  return performBulk(paths, path, 'copy', paneId ?? sourcePaneId);
}
