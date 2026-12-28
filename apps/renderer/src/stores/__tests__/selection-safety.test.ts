import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCommandById } from '../../command-dispatcher';
import { makeFolderTab, useFileStore } from '../file-store';
import { useLayoutStore } from '../layout-store';
import { useUiDialogsStore } from '../ui-dialogs-store';
import { deferred, listing, seedFiles } from './file-fixtures';

const files = useFileStore.getState;
const layout = useLayoutStore.getState;
const dialogs = useUiDialogsStore.getState;
const a = 'C:\\alpha', b = 'C:\\beta';
const hidden = a + '\\.stale.txt';
const capture = vi.fn(async (_paths: string[], _trash: boolean) => ({ ok: true as const, data: undefined }));

beforeEach(async () => {
  vi.useFakeTimers();
  await seedFiles();
  useFileStore.setState({ showHidden: false });
  useUiDialogsStore.setState(useUiDialogsStore.getInitialState(), true);
  window.tabula.fs.delete = capture.mockClear();
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

function delayReveal() {
  const pending = deferred<ReturnType<typeof listing>>();
  vi.mocked(window.tabula.fs.listDir).mockReturnValueOnce(pending.promise);
  const reveal = files().revealInPane('p', hidden);
  return async () => {
    pending.resolve(listing(a, ['.stale.txt']));
    await reveal;
  };
}

describe('reveal targets', () => {
  it.each([b, a])('keeps the newer selection, filter and delete target after A → B, ending at %s', async destination => {
    const finish = delayReveal();
    await layout().pane.navigate('p', b);
    if (destination === a) await layout().pane.navigate('p', a);
    const path = destination + '\\a.txt';
    files().setFileType('p', 'document');
    files().selectOne('p', path);
    files().setSearchQuery('p', 'a');
    await finish();
    expect(files().panes.p).toMatchObject({
      currentPath: destination, cursorPath: path, lastClickedPath: path,
      selectedPaths: new Set([path]), fileType: 'document', searchQuery: 'a',
    });
    expect(files().showHidden).toBe(false);
    await files().deleteSelected('p');
    expect(capture).toHaveBeenCalledWith([path], true);
  });

  it('does not steal focus or enable hidden items after switching panes', async () => {
    const second = layout().pane.splitPane('p', 'horizontal');
    layout().pane.focusPane('p');
    const finish = delayReveal();
    layout().pane.focusPane(second);
    await finish();
    expect(layout().activePaneId).toBe(second);
    expect(files().panes.p.selectedPaths.size).toBe(0);
    expect(files().showHidden).toBe(false);
  });

  it('does not select an item in another tab even at the same path', async () => {
    const prior = layout().rootLayout;
    if (prior.type !== 'pane') throw Error('Expected a single pane');
    const other = makeFolderTab(a);
    layout().pane.openTab('p', other);
    layout().pane.activateTab('p', prior.activeTabId!);
    const finish = delayReveal();
    layout().pane.activateTab('p', other.id);
    await finish();
    expect(files().panes.p.selectedPaths.size).toBe(0);
    expect(files().showHidden).toBe(false);
  });

  it('does not recreate a closed pane during or after a reveal', async () => {
    const second = layout().pane.splitPane('p', 'horizontal');
    const finish = delayReveal();
    layout().pane.mergePane('p');
    await finish();
    await files().revealInPane('p', hidden);
    expect(files().panes.p).toBeUndefined();
    expect(layout().activePaneId).toBe(second);
    expect(files().showHidden).toBe(false);
  });

  it.each(['missing', 'denied', 'rejected'])('does not select a %s target', async reason => {
    const list = vi.mocked(window.tabula.fs.listDir);
    if (reason === 'denied') list.mockResolvedValueOnce({ ok: false, error: { code: 'EACCES', message: 'denied' } });
    if (reason === 'rejected') list.mockRejectedValueOnce(new Error('unavailable'));
    await files().revealInPane('p', hidden);
    expect(files().panes.p.selectedPaths.size).toBe(0);
    expect(files().panes.p.cursorPath).toBeNull();
    expect(files().showHidden).toBe(false);
    await files().deleteSelected('p');
    expect(capture).not.toHaveBeenCalled();
  });

  it('can still reveal a hidden file after a successful lookup', async () => {
    const result = listing(a, ['.stale.txt']);
    Object.assign(result.data.entries[0], { isHidden: true });
    vi.mocked(window.tabula.fs.listDir).mockResolvedValueOnce(result);
    await files().revealInPane('p', hidden);
    expect(files().panes.p.selectedPaths).toEqual(new Set([hidden]));
    expect(files().showHidden).toBe(true);
    expect(files().showDotFiles).toBe(true);
    expect(files().toasts.at(-1)?.message).toContain('已定位');
  });
});

describe.each(['file.delete', 'file.delete-permanent'])('%s confirmation', command => {
  const useTrash = command === 'file.delete';
  const first = a + '\\first.txt', second = a + '\\second.txt';
  beforeEach(async () => {
    vi.mocked(window.tabula.fs.listDir).mockResolvedValueOnce(listing(a, ['first.txt', 'second.txt']));
    await layout().pane.navigate('p', a);
    files().selectOne('p', first);
    expect(runCommandById(command)).toBe(true);
  });
  const confirm = () => {
    const snapshot = useTrash ? dialogs().confirmDeleteData! : dialogs().confirmPermanentDeleteData!;
    expect(snapshot.paths).toEqual([first]);
    return useTrash ? files().deleteSelected(snapshot.paneId, snapshot.paths)
      : files().permanentDelete(snapshot.paneId, snapshot.paths);
  };
  it('rejects a changed selection of the same size', async () => {
    files().selectOne('p', second);
    expect(await confirm()).toMatchObject({ ok: false, count: 0 });
    expect(capture).not.toHaveBeenCalled();
    expect(files().toasts.at(-1)?.message).toContain('重新选择');
  });
  it('rejects a stale selection absent from the current listing', async () => {
    await files().refresh('p');
    files().selectOne('p', first);
    expect((await confirm()).ok).toBe(false);
    expect(capture).not.toHaveBeenCalled();
  });
  it('uses the confirmed path and correct mode exactly once', async () => {
    expect((await confirm()).ok).toBe(true);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith([first], useTrash);
    expect(files().panes.p.selectedPaths.size).toBe(0);
  });
});
