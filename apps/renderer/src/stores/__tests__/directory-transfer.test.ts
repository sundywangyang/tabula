import { describe, expect, it, vi } from 'vitest';
import { packDirectory, unpackDirectory, type ListDirResult } from '@tabula/bridge';
import { entry, listing, seedFiles } from './file-fixtures';
import { useFileStore } from '../file-store';

function large(prefix: string): ListDirResult {
  const entries = Array.from({ length: 513 }, (_, i) => entry(prefix + '中文 🐣 ' + i + '.txt'));
  const first = entries[0];
  Object.assign(first, { isFile: false, isDirectory: true, isSymlink: true, isHidden: true,
    isSystem: false, mode: 0o555, ext: '', mtime: 1699428508229.375, size: 4294967300,
    fileId: '140:10:123.999', cloudState: 'local', customIcon: 'data:image/png;base64,dGVzdA==' });
  entries[1].cloudState = 'online';
  return { path: prefix, entries, total: entries.length, tagsByPath: { [first.path]: ['设计', '备份'] } };
}

describe('large directory transport', () => {
  it.each(['C:\\', '\\\\server\\share\\folder\\', '/home/测试/'])('round-trips all fields, order and the last page for %s', prefix => {
    const list = large(prefix);
    const wire = packDirectory(list);
    expect('pages' in wire && wire.pages.length).toBe(3);
    expect(unpackDirectory(wire)).toStrictEqual(list);
  });

  it('keeps small and heterogeneous results intact', () => {
    const small = listing('C:\\small').data;
    expect(unpackDirectory(packDirectory(small))).toBe(small);
    const mixed = large('/one/');
    mixed.entries[512] = entry('/two/name.txt');
    expect(packDirectory(mixed)).toBe(mixed);
  });

  it('reuses unchanged rows without hiding file or metadata changes', () => {
    const list = large('/data/');
    const initial = unpackDirectory(packDirectory(list)).entries;
    expect(unpackDirectory(packDirectory(list), initial).entries).toBe(initial);
    const other = large('/other/');
    expect(unpackDirectory(packDirectory(other), initial)).toStrictEqual(other);
    Object.assign(list.entries[0], { customIcon: 'updated' });
    delete list.entries[1].cloudState;
    list.entries[2].isHidden = false;
    list.entries[3].atime++;
    list.entries[4].fileId = 'replacement';
    list.entries[5].mode++;
    list.entries[6].isSymlink = true;
    list.entries[7].size++;
    list.tagsByPath = { [list.entries[8].path]: ['new'] };
    const updated = unpackDirectory(packDirectory(list), initial);
    expect(updated).toStrictEqual(list);
    expect(updated.entries[8]).toBe(initial[8]);
    expect(updated.entries[512]).toBe(initial[512]);
    list.entries.pop();
    list.total--;
    expect(unpackDirectory(packDirectory(list), updated.entries)).toStrictEqual(list);
  });

  it('uses the pane transport for navigation and refresh, including removal and metadata changes', async () => {
    const mock = await seedFiles();
    const list = large('C:\\large\\');
    const fetch = vi.fn(async () => ({ ok: true as const, data: packDirectory(list) }));
    Object.assign(mock.fs, { listPaneDirectory: fetch });
    const store = useFileStore.getState;
    await store().loadDir('p', list.path);
    expect(store().panes.p.entries).toStrictEqual(list.entries);
    const first = store().panes.p.entries;
    await store().refresh('p');
    expect(store().panes.p.entries).toBe(first);
    store().setViewMode('p', 'columns');
    await store().refresh('p');
    expect(store().panes.p.entries).not.toBe(first);
    expect(store().panes.p.entries[0]).toBe(first[0]);
    list.entries.splice(10, 1);
    list.total--;
    list.entries[5].mtime++;
    await store().refresh('p');
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(store().panes.p.entries).toStrictEqual(list.entries);
  });
});
