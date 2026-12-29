import type { FsEntry, ListDirResult } from './types';

/** Keep large object graphs out of the preload's isolated world. Only the pane
 * requests this format. Normal listDir callers always receive plain entries. */
export type DirectoryTransfer = ListDirResult | (Omit<ListDirResult, 'entries'> & {
  prefix: string;
  pages: string[];
});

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

/** Consume entries a page at a time, including lazy listings of regular files. */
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

/** A refresh still receives all pages. Share unchanged rows with the current
 * pane so two consecutive listings need not retain two full sets of objects. */
export function unpackDirectory(list: DirectoryTransfer, previous?: FsEntry[]): ListDirResult {
  if ('entries' in list) return list;
  const { prefix, pages, ...metadata } = list;
  const entries: FsEntry[] = [];
  let unchanged = !!previous;
  for (const page of pages) {
    const rows: Row[] = JSON.parse(page);
    for (const [name, ext, isDirectory, isFile, isSymlink, size, mtime, atime,
      ctime, birthtime, mode, fileId, hidden, system, cloud, icon] of rows) {
      const prior = previous?.[entries.length];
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
  return { ...metadata, entries: unchanged && previous?.length === entries.length ? previous : entries };
}
