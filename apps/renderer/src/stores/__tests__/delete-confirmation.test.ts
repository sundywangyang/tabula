import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { runCommandById } from '../../command-dispatcher';
import { useFileStore } from '../file-store';
import { useLayoutStore } from '../layout-store';
import { useUiDialogsStore } from '../ui-dialogs-store';
import { confirmDeletion, deletionMessage, requestDeletion } from '../file/deletion';
import { makeFolderTab } from '../folder-tab';
import { seedFiles } from './file-fixtures';

const files = useFileStore.getState;
const dialogs = useUiDialogsStore.getState;
const entry = {
  itemPath: 'C:\\bin\\$R123.txt', originalPath: 'C:\\docs\\article.txt',
  name: 'article.txt', deletedTime: 1, size: 8, isDirectory: false,
};
const request = vi.fn(async () => ({ ok: true as const, data: undefined }));

beforeEach(async () => {
  await seedFiles();
  request.mockClear();
  window.tabula.fs.delete = request;
  window.tabula.fs.trashRestore = vi.fn();
  useUiDialogsStore.setState(useUiDialogsStore.getInitialState(), true);
  await files().loadDir('p', 'C:\\initial');
  files().selectOne('p', 'C:\\initial\\a.txt');
  useLayoutStore.getState().pane.openTab('p', makeFolderTab('trash:///', '回收站'));
  useFileStore.setState({ trashLoading: false, trashError: null, trashItems: [entry], trashSelectedPaths: new Set([entry.itemPath]) });
});
afterEach(() => {
  useUiDialogsStore.setState(useUiDialogsStore.getInitialState(), true);
  useFileStore.setState({ trashItems: [], trashSelectedPaths: new Set(), trashLoading: false });
  vi.restoreAllMocks();
});

it.each(['file.delete', 'file.delete-permanent'])('confirms %s in the bin without restoring or using the old folder selection', async command => {
  expect(runCommandById(command)).toBe(true);
  const data = dialogs().confirmPermanentDeleteData!;
  expect(data.paths).toEqual([entry.itemPath]);
  expect(deletionMessage(data, true)).toContain(entry.name);
  expect(dialogs().confirmDeleteOpen).toBe(false);
  expect(request).not.toHaveBeenCalled();
  await confirmDeletion(data, true);
  expect(request).toHaveBeenCalledExactlyOnceWith([entry.itemPath], false);
  expect(window.tabula.fs.trashRestore).not.toHaveBeenCalled();
});

it.each(['selection', 'refresh', 'tab', 'snapshot'])('rejects a changed bin %s at confirmation', async change => {
  expect(runCommandById('file.delete-permanent')).toBe(true);
  const data = dialogs().confirmPermanentDeleteData!;
  if (change === 'selection') files().trashClearSelection();
  if (change === 'refresh') useFileStore.setState({ trashLoading: true });
  if (change === 'tab') useLayoutStore.getState().pane.openTab('p', makeFolderTab('C:\\other'));
  if (change === 'snapshot') useFileStore.setState({ trashItems: [{ ...entry, deletedTime: 25 }] });
  await confirmDeletion(data, true);
  expect(request).not.toHaveBeenCalled();
});

it('selects only the visible range from its anchor, in either direction after sorting', () => {
  const visible = ['1', '2', '3', '4', '5'].map(itemPath => ({ ...entry, itemPath, name: itemPath + '.txt' }));
  useFileStore.setState({ trashItems: [visible[0], visible[3], visible[2], visible[1], visible[4]] });
  files().trashSelectOne('2');
  files().trashRangeSelect('4', visible, '2', false);
  expect([...files().trashSelectedPaths]).toEqual(['2', '3', '4']);
  expect(requestDeletion('p', true)).toBe(true);
  const message = deletionMessage(dialogs().confirmPermanentDeleteData!, true);
  expect(message).toContain('“2.txt”、“3.txt”、“4.txt”');
  expect(message).not.toContain('1.txt');
  files().trashRangeSelect('1', visible, '2', false);
  expect([...files().trashSelectedPaths]).toEqual(['1', '2']);
  files().trashRangeSelect('3', visible, '2', true);
  expect([...files().trashSelectedPaths]).toEqual(['1', '2', '3']);
});

it('never targets a hidden folder from the bin or a virtual page', () => {
  files().trashClearSelection();
  expect(requestDeletion('p', true)).toBe(false);
  expect(requestDeletion('p', true, ['C:\\initial\\a.txt'])).toBe(false);
  useLayoutStore.getState().pane.openTab('p', makeFolderTab('tabula://home'));
  expect(requestDeletion('p', true)).toBe(false);
  expect(dialogs().confirmPermanentDeleteOpen).toBe(false);
  expect(request).not.toHaveBeenCalled();
});
