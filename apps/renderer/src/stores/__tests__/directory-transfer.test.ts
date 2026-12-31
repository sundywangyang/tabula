import { describe, expect, it, vi } from 'vitest';
import { packDirectory, unpackDirectory, type ListDirResult, type LocalFileTransfer } from '@tabula/bridge';
import { entry, listing, seedFiles } from './file-fixtures';
import { useFileStore } from '../file-store';
import { mergeWatchBatch } from '../file/live-directory';

function large(prefix: string): ListDirResult {
  const entries = Array.from({ length: 513 }, (_, i) => entry(prefix + '中文 🐣 ' + i + '.txt'));
  const first = entries[0];
  Object.assign(first, { isFile: false, isDirectory: true, isSymlink: true, isHidden: true,
    isSystem: false, mode: 0o555, ext: '', mtime: 1699428508229.375, size: 4294967300,
    fileId: '140:10:123.999', cloudState: 'local', customIcon: 'data:image/png;base64,dGVzdA==' });
  entries[1].cloudState = 'online';
  return { path: prefix, entries, total: entries.length, tagsByPath: { [first.path]: ['设计', '备份'] } };
}

function binary(names: string[], prefix = 'D:\\资料\\'): LocalFileTransfer {
  const records = new ArrayBuffer(54 * names.length);
  const view = new DataView(records);
  names.forEach((name, i) => {
    const start = i * 54;
    view.setUint16(start, 0o100666, true);
    view.setUint32(start + 2, 0xfffffff1, true);
    const id = name.codePointAt(0)!;
    [id, 4294967311, 900.5, 1001.75, 2002.375, 2050.125].forEach((n, j) => view.setFloat64(start + 6 + j * 8, n, true));
  });
  return { path: prefix, prefix, total: names.length, names: JSON.stringify(names), records };
}

describe('large directory transport', () => {
  it('keeps binary file identities across shifts and reorders, including tags and Windows extensions', () => {
    const names = ['A.用户.TXT', '无扩展名', '.gitignore', '..LOG', '📂.'];
    const first = unpackDirectory(binary(names)).entries;
    expect(first.map(f => f.ext)).toEqual(['.txt', '', '', '.log', '.']);
    expect(first[0]).toMatchObject({ name: names[0], path: 'D:\\资料\\' + names[0], size: 4294967311,
      fileId: '4294967281:65:2050.125', mtime: 2002.375, atime: 1001.75, birthtime: 900.5, ctime: 2050.125 });
    const tagsByPath = { [first[0].path]: ['new'] };
    const unchanged = unpackDirectory({ ...binary(names), tagsByPath }, first);
    expect(unchanged.entries).toBe(first);
    expect(unchanged.tagsByPath).toEqual(tagsByPath);
    const inserted = unpackDirectory(binary(['000', ...names]), first).entries;
    expect(first.every((e, i) => inserted[i + 1] === e)).toBe(true);
    const removed = unpackDirectory(binary(names), inserted).entries;
    expect(first.every((e, i) => removed[i] === e)).toBe(true);
    const reversed = unpackDirectory(binary(names.slice().reverse()), removed).entries;
    expect(first.every((e, i) => reversed[names.length - 1 - i] === e)).toBe(true);
    const moved = unpackDirectory(binary(names, 'E:\\'), first);
    expect(moved.entries[0].path).toBe('E:\\' + names[0]);
    expect(moved.entries[0]).not.toBe(first[0]);
  });

  it('reconciles interleaved appends and provisional edits that revert to the original bytes', () => {
    const names = ['B.txt', 'D.txt', 'F.txt'];
    const base = unpackDirectory(binary(names)).entries;
    const [a, c, e] = unpackDirectory(binary(['A.txt', 'C.txt', 'E.txt'])).entries;
    const first = mergeWatchBatch(base, [c, { ...base[1], size: 12 }])!;
    const second = mergeWatchBatch(first, [e, a, { ...base[2], mtime: 13 }])!;
    const wire = binary(['A.txt', 'B.txt', 'C.txt', 'D.txt', 'E.txt', 'F.txt']);
    // The appends moved. Both interim edits reverted, and an unnoticed
    // on-disk change to an appended file must still be picked up.
    new DataView(wire.records).setFloat64(54 * 2 + 14, 55, true);
    const rows = unpackDirectory(wire, second).entries;
    expect(rows).toStrictEqual(unpackDirectory(wire).entries);
    expect(rows[0]).toBe(a);
    expect(rows[1]).toBe(base[0]);
    expect(rows[2]).not.toBe(c);
    expect(rows[3]).not.toBe(first[1]);
    expect(rows[5]).not.toBe(second[2]);
    expect(unpackDirectory(wire, rows).entries).toBe(rows);
    expect(unpackDirectory(binary(names), base).entries).toBe(base);
    expect(first[1].size).toBe(12);
  });

  it('can transfer a private pane buffer without sharing mutable metadata', () => {
    const wire = binary(['A', 'B']);
    const rows = unpackDirectory(wire, undefined, { transferRecords: true }).entries;
    expect(wire.records.byteLength).toBe(0);
    expect(unpackDirectory(binary(['A', 'B']), rows).entries).toBe(rows);
    const next = binary(['A', 'B']);
    new DataView(next.records).setFloat64(14, 10, true);
    const updated = unpackDirectory(next, rows, { transferRecords: true }).entries;
    expect(next.records.byteLength).toBe(0);
    expect(updated[0].size).toBe(10);
    expect(updated[1]).toBe(rows[1]);
  });

  it('renews the binary snapshot even when every provisional value is confirmed', () => {
    const base = unpackDirectory(binary(['B', 'C'])).entries;
    const added = unpackDirectory(binary(['D'])).entries[0];
    const next = mergeWatchBatch(base, [{ ...base[0], size: 21 }, added])!;
    const wire = binary(['B', 'C', 'D']);
    new DataView(wire.records).setFloat64(14, 21, true);
    expect(unpackDirectory(wire, next).entries).toBe(next);
    const reverted = binary(['B', 'C', 'D']);
    const rows = unpackDirectory(reverted, next).entries;
    expect(rows).toStrictEqual(unpackDirectory(reverted).entries);
    expect(rows[0]).not.toBe(next[0]);
    expect(rows[2]).toBe(added);
  });

  it('checks every field before reusing a binary row and rejects truncated transfers', () => {
    const names = ['a', 'b'];
    const old = unpackDirectory(binary(names)).entries;
    for (const offset of [0, 2, 6, 14, 22, 30, 38, 46]) {
      const wire = binary(names);
      const view = new DataView(wire.records);
      if (!offset) view.setUint16(0, 0o100444, true);
      else if (offset === 2) view.setUint32(2, 7, true);
      else view.setFloat64(offset, 79.125, true);
      const rows = unpackDirectory(wire, old).entries;
      expect(rows[0]).not.toBe(old[0]);
      expect(rows[1]).toBe(old[1]);
      expect(rows).toStrictEqual(unpackDirectory(wire).entries);
    }
    const cloud = [{ ...old[0], isHidden: true, cloudState: 'online' as const }, old[1]];
    expect(unpackDirectory(binary(names), cloud).entries[0]).toStrictEqual(old[0]);
    expect(() => unpackDirectory({ ...binary(names), records: new ArrayBuffer(107) })).toThrow();
    expect(() => unpackDirectory({ ...binary(names), names: '["a"]' })).toThrow();
    const reusedBuffer = binary(names);
    const initial = unpackDirectory(reusedBuffer).entries;
    new DataView(reusedBuffer.records).setFloat64(14, 10, true);
    expect(unpackDirectory(reusedBuffer, initial).entries[0].size).toBe(10);
  });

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

  it('keeps identity across page shifts and reordering without reusing changed metadata', () => {
    const list = large('/data/');
    const original = unpackDirectory(packDirectory(list)).entries;
    list.entries.unshift(entry('/data/first.txt'));
    list.total++;
    const inserted = unpackDirectory(packDirectory(list), original).entries;
    expect(inserted).toStrictEqual(list.entries);
    expect(original.every((item, index) => inserted[index + 1] === item)).toBe(true);
    list.entries.shift();
    list.total--;
    const removed = unpackDirectory(packDirectory(list), inserted).entries;
    expect(removed.every((item, index) => item === original[index])).toBe(true);

    list.entries.reverse();
    list.entries[1].fileId = 'other';
    list.entries[512].customIcon = 'updated';
    const reordered = unpackDirectory(packDirectory(list), removed).entries;
    expect(reordered).toStrictEqual(list.entries);
    expect(reordered[0]).toBe(original[512]);
    expect(reordered[1]).not.toBe(original[511]);
    expect(reordered[512]).not.toBe(original[0]);
    expect(unpackDirectory(packDirectory(list), reordered).entries).toBe(reordered);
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
