import type { FsEntry, ListDirResult } from './types';

/** Keep large object graphs out of the preload's isolated world. Only the pane
 * requests this format. Normal listDir callers always receive plain entries. */
type Header = Omit<ListDirResult, 'entries'> & { prefix: string };
export type LocalFileTransfer = Header & { names: string; records: ArrayBuffer };
export type DirectoryTransfer = ListDirResult | LocalFileTransfer | (Header & { pages: string[] });

// WindowsDirectoryFlags.WriteStat, little-endian. Only ordinary local files
// qualify. Keep the same decoder for the main process and the pane.
export const fileRecordSize = 54;

// The store replaces listing arrays on changes. Keep the original bytes only
// while that array is live. Comparing all 27 words avoids reconstructing
// paths, extensions and file IDs on every refresh, including after a shift.
interface LocalSnapshot {
  prefix: string;
  words: Uint16Array;
  edited?: ReadonlySet<number>;
}
const localSnapshots = new WeakMap<FsEntry[], LocalSnapshot>();
export const isLocalListing = (entries: FsEntry[]) => localSnapshots.has(entries);
const wordsPerFile = fileRecordSize / Uint16Array.BYTES_PER_ELEMENT;
/** Watch batches replace rows in place by index and append new names. No
 * previous array is retained. Edited slots must go through readLocalFile,
 * even if the next on-disk record happens to match the original bytes. */
export function inheritLocalSnapshot(previous: FsEntry[], next: FsEntry[], edited: Iterable<number>) {
  const snapshot = localSnapshots.get(previous);
  if (!snapshot) return;
  const dirty = new Set(snapshot.edited);
  const baseLength = snapshot.words.length / wordsPerFile;
  for (const index of edited) if (index < baseLength) dirty.add(index);
  localSnapshots.set(next, dirty.size ? { ...snapshot, edited: dirty } : snapshot);
}

function sameRecord(a: Uint16Array, i: number, b: Uint16Array, j: number): boolean {
  const start = i * wordsPerFile;
  const other = j * wordsPerFile;
  for (let k = 0; k < wordsPerFile; k++) if (a[start + k] !== b[other + k]) return false;
  return true;
}

export function readLocalFile(view: DataView, offset: number, name: string, path: string, prior?: FsEntry): FsEntry {
  const mode = view.getUint16(offset, true);
  const size = view.getFloat64(offset + 14, true);
  const birthtime = view.getFloat64(offset + 22, true);
  const atime = view.getFloat64(offset + 30, true);
  const mtime = view.getFloat64(offset + 38, true);
  const ctime = view.getFloat64(offset + 46, true);
  // Keep a flat ID instead of retaining a chain of intermediate number strings per row.
  const fileId = [view.getUint32(offset + 2, true), view.getFloat64(offset + 6, true), ctime].join(':');
  // Input is a single Windows filename, never a directory, "." or "..".
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  if (prior && prior.path === path && prior.name === name && prior.ext === ext &&
      prior.isFile && !prior.isDirectory && !prior.isSymlink && prior.fileId === fileId &&
      prior.size === size && prior.mode === mode && prior.birthtime === birthtime &&
      prior.atime === atime && prior.mtime === mtime && prior.ctime === ctime &&
      prior.isHidden === undefined && prior.isSystem === undefined &&
      prior.cloudState === undefined && prior.customIcon === undefined) return prior;
  return { name, path, ext, isDirectory: false, isFile: true, isSymlink: false,
    size, mtime, atime, ctime, birthtime, mode, fileId };
}

const pageSize = 256;

type Row = [
  string, string, boolean, boolean, boolean, number, number, number, number, number, number,
  string | null, boolean | null, boolean | null, FsEntry['cloudState'] | null, string | null,
];

export function packDirectory(list: ListDirResult): DirectoryTransfer {
  const { entries, ...metadata } = list;
  if (entries.length < 2 * pageSize) return list;
  const first = entries[0];
  const prefix = first.path.slice(0, first.path.length - first.name.length);
  // Keep the fallback for paths that cannot share a single prefix.
  for (const e of entries) {
    if (e.path.length !== prefix.length + e.name.length || !e.path.startsWith(prefix) || !e.path.endsWith(e.name)) return list;
  }
  return { ...metadata, prefix, pages: packFilePages(entries) };
}

/** Consume entries a page at a time for mixed or non-Windows listings. */
export function packFilePages(entries: Iterable<FsEntry>): string[] {
  const pages: string[] = [];
  const rows: Row[] = [];
  for (const e of entries) {
    rows.push([e.name, e.ext, e.isDirectory, e.isFile, e.isSymlink, e.size, e.mtime, e.atime,
      e.ctime, e.birthtime, e.mode, e.fileId ?? null, e.isHidden ?? null, e.isSystem ?? null,
      e.cloudState ?? null, e.customIcon ?? null]);
    if (rows.length === pageSize) {
      pages.push(JSON.stringify(rows));
      rows.length = 0;
    }
  }
  if (rows.length) pages.push(JSON.stringify(rows));
  return pages;
}

/** A refresh still receives fresh metadata. Share unchanged rows with the current
 * pane so two consecutive listings need not retain two full sets of objects. */
export function unpackDirectory(list: DirectoryTransfer, previous?: FsEntry[], options?: { transferRecords: boolean }): ListDirResult {
  if ('entries' in list) return list;
  const entries: FsEntry[] = [];
  let unchanged = !!previous;
  let cursor = 0;
  let byName: Map<string, FsEntry> | undefined;
  function matchPrevious(name: string): FsEntry | undefined {
    let prior = previous?.[cursor];
    if (previous && prior?.name !== name) {
      // A single insertion leaves the cursor in place. A deletion moves
      // it to the next matching name. Scan once at most, then fall back to
      // an index for arbitrary reorderings, including across page breaks.
      if (unchanged) {
        const match = cursor < previous.length ? previous.findIndex(item => item.name === name) : -1;
        prior = previous[match];
        if (match >= 0) cursor = match;
      } else {
        if (!byName) {
          byName = new Map();
          for (const entry of previous) byName.set(entry.name, entry);
        }
        prior = byName.get(name);
      }
      unchanged = false;
    }
    if (prior) cursor++;
    return prior;
  }
  const result = () => unchanged && previous?.length === entries.length ? previous : entries;
  if ('records' in list) {
    const { names, records, prefix, ...metadata } = list;
    const filenames: string[] = JSON.parse(names);
    if (!Array.isArray(filenames) || filenames.length !== list.total || records.byteLength !== list.total * fileRecordSize)
      throw new Error('Incomplete file listing');
    const view = new DataView(records);
    const words = new Uint16Array(records);
    const snapshot = previous && localSnapshots.get(previous);
    const old = snapshot?.prefix === prefix ? snapshot.words : undefined;
    const baseLength = old ? old.length / wordsPerFile : 0;
    const edited = snapshot?.edited;
    // New files are provisionally appended, but on disk can interleave with
    // the original names. Index only this tail and keep the base cursor in sync.
    let appended: Map<string, FsEntry> | undefined;
    if (old && previous && previous.length > baseLength) {
      appended = new Map();
      for (let i = baseLength; i < previous.length; i++) appended.set(previous[i].name, previous[i]);
    }
    entries.length = filenames.length;
    for (let i = 0; i < filenames.length; i++) {
      const name = filenames[i];
      if (old && previous && cursor < baseLength && previous[cursor].name === name &&
          !edited?.has(cursor) && sameRecord(words, i, old, cursor)) {
        entries[i] = previous[cursor++];
        continue;
      }
      const extra = previous?.[cursor]?.name !== name ? appended?.get(name) : undefined;
      if (extra) unchanged = false;
      const prior = extra ?? matchPrevious(name);
      const entry = readLocalFile(view, i * fileRecordSize, name, prefix + name, prior);
      if (entry !== prior) unchanged = false;
      entries[i] = entry;
    }
    const files = result();
    // The pane consumes a private IPC response once. Move its buffer into
    // the snapshot. Other callers keep their buffer and get an isolated copy.
    if (files !== previous || !old || appended || edited) {
      const owned = options?.transferRecords ? structuredClone(words, { transfer: [records] }) : words.slice();
      localSnapshots.set(files, { prefix, words: owned });
    }
    return { ...metadata, entries: files };
  }
  const { prefix, pages, ...metadata } = list;
  for (const page of pages) {
    const rows: Row[] = JSON.parse(page);
    for (const [name, ext, isDirectory, isFile, isSymlink, size, mtime, atime,
      ctime, birthtime, mode, fileId, hidden, system, cloud, icon] of rows) {
      const prior = matchPrevious(name);
      if (prior && prior.name === name && prior.path === prefix + name &&
          prior.ext === ext && prior.isDirectory === isDirectory && prior.isFile === isFile &&
          prior.isSymlink === isSymlink && prior.size === size && prior.mtime === mtime &&
          prior.atime === atime && prior.ctime === ctime && prior.birthtime === birthtime &&
          prior.mode === mode && prior.fileId === (fileId ?? undefined) &&
          prior.isHidden === (hidden ?? undefined) && prior.isSystem === (system ?? undefined) &&
          prior.cloudState === (cloud ?? undefined) && prior.customIcon === (icon ?? undefined)) {
        entries.push(prior);
        continue;
      }
      unchanged = false;
      const entry: FsEntry = { name, path: prefix + name, ext, isDirectory, isFile,
        isSymlink, size, mtime, atime, ctime, birthtime, mode };
      if (fileId != null) entry.fileId = fileId;
      if (hidden != null) entry.isHidden = hidden;
      if (system != null) entry.isSystem = system;
      if (cloud != null) entry.cloudState = cloud;
      if (icon != null) entry.customIcon = icon;
      entries.push(entry);
    }
  }
  return { ...metadata, entries: result() };
}
