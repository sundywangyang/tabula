import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LayoutNode } from '@tabula/bridge';
import { destinations, sameDestination } from '../../components/AcrossPanes';
import { matchPrefix } from '../../features/file-list/use-typeahead';
import { getResults, keepResults, togglePin } from '../../features/library/library';
import { locationKey, priorOffset, priorPlace, rememberOffset, savePlace } from '../file/locations';
import { makeFolderTab, useFileStore } from '../file-store';
import { useLayoutStore } from '../layout-store';
import { parentPath, pathToBreadcrumb } from '../file/paths';
import { entry, seedFiles } from './file-fixtures';

beforeEach(async () => {
  vi.useFakeTimers();
  await seedFiles();
  useLayoutStore.setState({ closedTabs: [] });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('05 keeps separate selections, filters and positions for two tabs at one path', () => {
  const path = 'C:\\shared';
  const one = locationKey('one', path);
  const two = locationKey('two', path);
  const data = useFileStore.getState().panes.p;
  savePlace({ ...data, currentPath: path, location: one, selectedPaths: new Set(['x']), cursorPath: 'x', searchQuery: 'foo' });
  savePlace({ ...data, currentPath: path, location: two, selectedPaths: new Set(['y']), cursorPath: 'y', searchQuery: 'bar' });
  rememberOffset(one, 25440);
  rememberOffset(two, 123);
  expect(priorOffset(one)).toBe(25440);
  expect(priorOffset(two)).toBe(123);
  expect(priorPlace(one)).toMatchObject({ paths: ['x'], cursorPath: 'x', searchQuery: 'foo' });
  expect(priorPlace(two)).toMatchObject({ paths: ['y'], cursorPath: 'y', searchQuery: 'bar' });
});

it('05 prefers literal names over opt-in pinyin initials and accepts committed Chinese', async () => {
  const zh = entry('C:\\中文目录');
  const literal = entry('C:\\Zw.txt');
  expect(await matchPrefix([zh], '中文', false)).toBe(zh);
  expect(await matchPrefix([zh], 'zw', false)).toBeUndefined();
  expect(await matchPrefix([zh, literal], 'zw', true)).toBe(literal);
  expect(await matchPrefix([zh], 'zwml', true)).toBe(zh);
});

it('06 pins a file only once and removes just its record even for variants in path casing', async () => {
  const file = 'C:\\目录\\Note.txt';
  window.tabula.config.get = vi.fn().mockResolvedValue([file, 'D:\\two.txt']);
  await togglePin('c:/目录/note.txt', true);
  expect(window.tabula.config.set).toHaveBeenCalledWith('pinnedFiles', ['c:/目录/note.txt', 'D:\\two.txt']);
  await togglePin('C:\\目录\\NOTE.TXT', false);
  expect(window.tabula.config.set).toHaveBeenLastCalledWith('pinnedFiles', ['D:\\two.txt']);
});

it('07 retains snapshots for navigation and reopening, then discards unreachable results', () => {
  const save = (query: string) => keepResults('p', { ...useFileStore.getState().globalSearch, query });
  save('first');
  const { rootLayout, pane } = useLayoutStore.getState();
  if (rootLayout.type !== 'pane') throw Error('Expected initial pane');
  const results = rootLayout.tabs.at(-1)!;
  if (!results.path) throw Error('Missing results path');
  pane.closeTab('p', results.id);
  save('second');
  expect(getResults(results.path)?.search.query).toBe('first');
  useLayoutStore.setState({ closedTabs: [] });
  save('third');
  expect(getResults(results.path)).toBeUndefined();
});

it('10 keeps the server and share together when locating a file over UNC', () => {
  const root = '\\\\server\\共享 目录';
  const directory = root + '\\中文 项目';
  expect(parentPath(directory + '\\1.txt')).toBe(directory);
  expect(parentPath(directory)).toBe(root);
  expect(parentPath(root + '\\')).toBe('');
  expect(pathToBreadcrumb(directory).map(s => s.path)).toEqual([root + '\\', directory]);
});

it('08 lists the other active tabs in nested splits and rejects same or virtual directories', () => {
  function leaf(id: string): LayoutNode {
    const tab = makeFolderTab('C:\\' + id);
    return { type: 'pane', id, tabs: [makeFolderTab('C:\\hidden'), tab], activeTabId: tab.id };
  }
  const tree: LayoutNode = { type: 'split', dir: 'horizontal', sizes: [50, 50], children: [
    leaf('left'), { type: 'split', dir: 'vertical', sizes: [50, 50], children: [leaf('top'), leaf('bottom')] },
  ] };
  expect(destinations(tree, 'top')).toEqual([{ id: 'left', path: 'C:\\left' }, { id: 'bottom', path: 'C:\\bottom' }]);
  const paths = ['C:\\top\\a.txt'];
  expect(sameDestination(paths, 'c:/TOP/')).toBe(true);
  expect(sameDestination(paths, 'tabula://home')).toBe(true);
  expect(sameDestination(paths, 'trash:///')).toBe(true);
  expect(sameDestination(paths, 'C:\\left')).toBe(false);
});
