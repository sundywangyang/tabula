import type { KeyCombo } from '@tabula/bridge';
import { runCommandById } from './command-dispatcher';
import { closeCommandPalette, isCommandPaletteOpen } from './features/command-palette/CommandPalette';
import { getCachedPlatform } from './platform-cache';
import { useFileStore } from './stores/file-store';
import { useKeymapStore } from './stores/keymap-store';
import { useLayoutStore } from './stores/layout-store';
import { inRecycleBin } from './stores/file/deletion';
import { useUiDialogsStore } from './stores/ui-dialogs-store';
import { usePerfStore } from './stores/perf-store';

import { normalizeKey, shortcutKey, type ShortcutEvent } from './shortcut-label';

export function findShortcutCommand(event:ShortcutEvent, bindings: ReadonlyMap<string, KeyCombo | null>, platform:string):string|null {
  const key=shortcutKey(event,platform);
  for (const [command, combo] of bindings) {
    if (!combo) continue;
    const macPrimary = platform === 'macos' && combo.ctrl && !combo.meta && event.metaKey && !event.ctrlKey;
    if (key === normalizeKey(combo.key)
      && event.ctrlKey === (macPrimary ? false : combo.ctrl)
      && event.metaKey === (macPrimary ? true : combo.meta)
      && event.altKey === combo.alt && event.shiftKey === combo.shift) return command;
  }
  return null;
}

function isShortcutModalOpen(): boolean {
  // Local alerts, including the empty-trash prompt, own Escape and destructive shortcuts.
  if (usePerfStore.getState().panelOpen || document.querySelector('[role="alertdialog"][aria-modal="true"]')) return true;
  const dialogs = useUiDialogsStore.getState();
  const file = useFileStore.getState();
  return Boolean(dialogs.newTabPaneId || dialogs.toolsDialog || dialogs.settingsOpen || dialogs.newFolderOpen || dialogs.newFileOpen || dialogs.confirmDeleteOpen
    || dialogs.confirmPermanentDeleteOpen || dialogs.batchRename.open || dialogs.propertiesPanel.open || file.deletionReport || file.pendingConflicts || file.globalSearch.open);
}

function isTextInput(target: EventTarget | null): boolean {
  return target instanceof Element && !target.hasAttribute('data-typeahead') && Boolean(target.closest('input:not(.library-result-check), textarea, select, [contenteditable="true"]'));
}

/** Native menu accelerators must respect the same editing and modal context as keydown. */
export function handleNativeCloseTabCommand(): void {
  const file = useFileStore.getState();
  if (isShortcutModalOpen() || isCommandPaletteOpen() || isTextInput(document.activeElement)
    || file.pathBarOpen || file.previewState) return;
  runCommandById('tab.close');
}

/** Capture before component handlers, so a key executes exactly one command. */
export function handleShortcutKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
  // Portal menus own navigation and Escape; never dispatch file commands behind them.
  if (event.target instanceof Element) {
    if (event.target.closest('[role="menu"], .sidebar-popup')) return;
    if (event.target.closest('.sidebar-row-button') && event.altKey && event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    // Sidebar buttons handle native activation and favorite renaming locally.
    if (event.target.closest('.sidebar button, .sidebar-footer button') &&
        ['enter', 'space', 'f2', 'delete', 'backspace'].includes(normalizeKey(event.key))) return;
  }
  // The open context menu owns Escape; let its handler close it without clearing selection.
  if (event.key === 'Escape' && document.querySelector('.context-menu, .trash-pane .sidebar-ctxmenu')) return;
  if (isShortcutModalOpen()) return;
  const file = useFileStore.getState();
  const command = findShortcutCommand(event, useKeymapStore.getState().bindings, getCachedPlatform());
  if (command === 'command-palette.toggle') {
    event.preventDefault(); event.stopPropagation();
    runCommandById(command);
    return;
  }
  if (isCommandPaletteOpen()) return;
  if (isTextInput(event.target) || file.pathBarOpen) return;
  if (event.key === 'Escape') {
    event.preventDefault(); event.stopPropagation();
    if (file.previewState) file.closePreview();
    else {
      const paneId = useLayoutStore.getState().activePaneId;
      if (file.panes[paneId]?.slideshow) {
        useFileStore.setState(s=>({panes:{...s.panes,[paneId]:{...s.panes[paneId],slideshow:false}}}));
        return;
      }
      if (inRecycleBin(paneId)) file.trashClearSelection();
      else {
        file.clearSelection(paneId);
        file.closeSearch(paneId);
      }
    }
    closeCommandPalette();
    return;
  }
  if (!command) return;
  if (event.target instanceof Element && event.target.closest('.browse-columns button,.gallery-controls button,.selection-info button,.browse-preview button') &&
    !event.ctrlKey && !event.altKey && !event.metaKey && ['enter','space'].includes(normalizeKey(event.key))) return;
  if (file.previewState && command !== 'preview.toggle' && command !== 'preview.quick') return;
  event.preventDefault(); event.stopPropagation();
  if ((command === 'file.delete' || command === 'file.trash-alternate' || command === 'file.delete-permanent') &&
      (event.repeat || document.querySelector('.trash-pane .sidebar-ctxmenu'))) return;
  runCommandById(command);
}
