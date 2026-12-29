import { createHash } from 'node:crypto';
import { createReadStream, promises as fs, type Stats } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { CompareRequest, Comparison, Difference } from '@tabula/bridge';
import type { FileOperations } from '../fs/operations';
import { directoryFlags } from '../fs/attributes';

export function fileIdentity(stat: Stats) {
  return [stat.dev,stat.ino,stat.size,stat.birthtimeMs,stat.mtimeMs,stat.ctimeMs].join(':');
}
export async function readDigest(path: string, before: Stats, signal?: AbortSignal) {
  if (!before.isFile() || before.isSymbolicLink()) throw new Error('不是普通文件：' + path);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  const after = await fs.lstat(path);
  if (fileIdentity(before) !== fileIdentity(after) || !after.isFile()) throw new Error('读取期间文件发生变化：' + path);
  return hash.digest('hex');
}

interface RecordInfo { path: string; folder: boolean; digest: string; version: string; size: number; time: number }
const key = (p: string) => process.platform === 'win32' ? p.toLowerCase() : p;
function inside(parent: string, child: string) {
  const rel = relative(parent, child);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

export async function compareFolders(req: CompareRequest): Promise<Comparison> {
  if (!isAbsolute(req.left) || !isAbsolute(req.right)) throw Error('请选择两个绝对路径');
  const [left, right] = await Promise.all([fs.realpath(req.left), fs.realpath(req.right)]);
  if (inside(left, right) || inside(right, left)) throw Error('不能比较相同目录或互相包含的目录');
  const skip = new Set(req.exclude.map(p => key(p.trim())).filter(Boolean));
  const blocked = new Set<string>();
  let ignored = 0;
  const scan = async (root: string) => {
    const index = new Map<string, RecordInfo>();
    const visit = async (sub: string) => {
      const folder = join(root,sub);
      const attrs = await directoryFlags(folder);
      const entries = await fs.readdir(folder,{ withFileTypes: true });
      for (const item of entries) {
        const path = join(sub,item.name);
        if (item.isDirectory() && (skip.has(key(item.name)) || skip.has(key(path)))) { ignored++; continue; }
        if (item.isSymbolicLink() || attrs.get(item.name)?.cloudState === 'online') {
          blocked.add(key(path)); ignored++; continue;
        }
        const full = join(root,path);
        const stat = await fs.lstat(full);
        if (!stat.isDirectory() && !stat.isFile()) { ignored++; blocked.add(key(path)); continue; }
        if (index.has(key(path))) throw Error('重名冲突：' + full);
        index.set(key(path), {
          path, folder: stat.isDirectory(), digest: stat.isDirectory() ? '' : await readDigest(full, stat),
          version: fileIdentity(stat), size: stat.size, time: stat.mtimeMs,
        });
        if (stat.isDirectory()) await visit(path);
      }
    };
    await visit('');
    return index;
  };
  const a = await scan(left), b = await scan(right);
  const items: Difference[] = [];
  const forward = req.direction === 'left-to-right';
  let equal = 0;
  const version = createHash('sha256').update(JSON.stringify([left, right, req.direction, req.exclude]));
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const l = a.get(path), r = b.get(path);
    version.update(JSON.stringify([path, l, r]));
    if (blocked.has(path) || path.split(sep).some((_,i,parts)=>blocked.has(parts.slice(0,i).join(sep)))) continue;
    if (l && r && l.folder === r.folder && l.digest === r.digest) { equal++; continue; }
    const status = !l ? 'right' : !r ? 'left' : l.folder !== r.folder ? 'conflict'
      : l.time > r.time ? 'left-newer' : l.time < r.time ? 'right-newer' : 'different';
    if (status === 'conflict') blocked.add(path);
    const source = forward ? l : r;
    const item = source ?? (l || r)!;
    const copy = status === 'different' || (forward
      ? status === 'left' || status === 'left-newer' : status === 'right' || status === 'right-newer');
    items.push({ relative: item.path, directory: item.folder, status, copy, bytes: item.folder ? 0 : item.size });
  }
  return { version: version.digest('hex'), items, ignored, equal };
}

/** Never mirror deletions. Recreate the displayed plan from disk before accepting it. */
export async function incrementalCopy(req: CompareRequest & { version: string; selected?: string[] }, operations: Pick<FileOperations, 'copy'>) {
  const plan = await compareFolders(req);
  if (req.version !== plan.version) throw Error('目录在预演后发生变化，请重新比较');
  const [source, target] = req.direction === 'left-to-right' ? [req.left,req.right] : [req.right,req.left];
  const selected = req.selected && new Set(req.selected);
  const add = plan.items.filter(row => row.copy && (!selected || selected.has(row.relative)));
  if (selected && selected.size !== add.length) throw Error('选中的路径不属于本次单向复制计划');
  const parents = new Set<string>();
  for (const row of add) {
    for (let dir = dirname(row.relative); dir !== '.'; dir = dirname(dir)) parents.add(dir);
  }
  const directories = plan.items.filter(row => row.copy && row.directory &&
    (!selected || selected.has(row.relative) || parents.has(row.relative)));
  const created: string[] = [];
  try {
    for (const row of directories) {
      const folder = join(target,row.relative);
      await fs.mkdir(folder);
      created.push(folder);
    }
    const files = add.filter(r=>!r.directory);
    if (files.length) {
      const targets = files.map(r=>join(target,r.relative));
      for (const folder of new Set(targets.map(dirname))) {
        if (!inside(await fs.realpath(target), await fs.realpath(folder))) throw Error('目标目录已改变');
      }
      const result = await operations.copy({ sources: files.map(r=>join(source,r.relative)), destination: target,
        destinations: targets, overwrites: files.map(r=>r.status !== 'left' && r.status !== 'right') });
      if (!result.ok) throw Error(result.error.message);
    }
    return add.length;
  } catch (error) {
    for (const folder of created.reverse()) await fs.rmdir(folder).catch(()=>{});
    throw error;
  }
}
