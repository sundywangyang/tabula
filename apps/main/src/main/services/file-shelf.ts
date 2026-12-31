import { promises as fs } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { uiText } from '@tabula/core/locale';
import type { ShelfReference, ShelfRow, ToolMethods } from '@tabula/bridge';
import { containsPath, pathKey, samePath } from '../fs/path-safety';
import { fileFlags } from '../fs/attributes';

// A shelf edit only changes references. Re-adding a path explicitly accepts
// its new identity, while equal basenames in different folders stay distinct.
export function editShelf(saved: ShelfReference[], edit: ToolMethods['shelfEdit']['input']) {
  const entries = new Map(saved.map(item => [pathKey(item.path), item]));
  for (const path of edit.remove ?? []) entries.delete(pathKey(path));
  for (const { path, fileId, isDirectory, birthtime } of edit.add ?? []) {
    if (!isAbsolute(path) || !basename(path)) throw Error(uiText('请选择普通文件或文件夹'));
    entries.set(pathKey(path), { path, fileId, isDirectory, birthtime });
  }
  return [...entries.values()];
}

async function inspect(source: ShelfReference, target?: string): Promise<ShelfRow> {
  const path = source.path;
  try {
    const stat = await fs.lstat(path);
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) return { source, state: 'unsupported' };
    if ((await fileFlags(path)).cloudState === 'online') return { source, state: 'offline' };
    const identity = String(stat.dev) + ':' + stat.ino;
    if (stat.isDirectory() !== source.isDirectory ||
        (source.fileId && source.fileId.split(':', 2).join(':') !== identity) ||
        (source.birthtime && Math.abs(stat.birthtimeMs - source.birthtime) > 1)) return { source, state: 'replaced' };
    if (target && stat.isDirectory()) {
      const folder = await fs.realpath(path);
      if (samePath(folder, target) || containsPath(folder, target)) return { source, state: 'recursive' };
    }
    return { source, state: 'ready', version: { path, size: stat.size, mtime: stat.mtimeMs,
      isDirectory: stat.isDirectory(), fileId: identity + ':' + stat.ctimeMs } };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      // An inaccessible parent can also report ENOENT, e.g. a detached disk.
      try {
        if ((await fs.stat(dirname(path))).isDirectory()) return { source, state: 'missing' };
      } catch { /* leave it available for a later retry */ }
    }
    return { source, state: 'offline' };
  }
}

export async function planShelf(sources: ShelfReference[], destination?: string) {
  if (destination !== undefined && !isAbsolute(destination)) throw Error(uiText('请选择目标目录'));
  const target = destination && await fs.realpath(destination);
  const rows: ShelfRow[] = [];
  for (let i = 0; i < sources.length; i += 8) {
    rows.push(...await Promise.all(sources.slice(i, i + 8).map(source => inspect(source, target))));
  }
  if (!target) return rows;
  const key = (name: string) => process.platform === 'win32' ? name.toLowerCase() : name;
  const used = new Set((await fs.readdir(target)).map(key));
  // Reserve unchanged names first, including a literal "image (2).png" later in the selection.
  for (const row of rows) {
    if (row.state !== 'ready') continue;
    const name = basename(row.source.path);
    if (used.has(key(name))) { row.conflict = true; continue; }
    row.destination = join(target, name);
    used.add(key(name));
  }
  const nextNumber = new Map<string, number>();
  for (const row of rows) {
    if (!row.conflict) continue;
    const name = basename(row.source.path);
    const ext = row.source.isDirectory ? '' : extname(name);
    let n = nextNumber.get(key(name)) ?? 2;
    let proposed: string;
    do {
      proposed = name.slice(0, name.length - ext.length) + ' (' + n++ + ')' + ext;
    } while (used.has(key(proposed)));
    nextNumber.set(key(name), n);
    used.add(key(proposed));
    row.destination = join(target, proposed);
  }
  return rows;
}
