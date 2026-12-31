import { uiText } from '@tabula/core/locale';
import { createHash } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import { join } from 'node:path';
import type { FolderPreview, Result } from '@tabula/bridge';
import { containsPath, fileError, pathKey, samePath } from './path-safety';
import { mapError, ok } from './result';

// Never descend through a junction or a symbolic link. The preview includes hidden
// children because copying or replacing a directory acts on its full contents.
export async function planMerge(source: string, destination: string): Promise<FolderPreview> {
  const [from, to] = await Promise.all([fs.realpath(source), fs.realpath(destination)]);
  if (samePath(from, to) || containsPath(from, to) || containsPath(to, from)) {
    throw fileError('EINVAL', uiText('不能合并相同或互相包含的文件夹'));
  }
  const plan: FolderPreview = {
    mergeRemoved: 0, added: 0, replaced: 0, removed: 0, additions: [], conflicts: [], directories: [], version: '',
  };
  const version = createHash('sha256');
  const inspect = async (path: string) => {
    const stat = await fs.lstat(path);
    version.update(JSON.stringify([path, stat.ino, stat.mode, stat.mtimeMs, stat.size]));
    return stat;
  };
  const directory = (stat: Stats) => stat.isDirectory() && !stat.isSymbolicLink();
  const count = async (path: string, stat: Stats): Promise<number> => {
    if (!directory(stat)) return 1;
    let total = 0;
    for (const name of (await fs.readdir(path)).sort()) {
      const child = join(path, name);
      total += await count(child, await inspect(child));
    }
    return total || 1;
  };
  const walk = async (src: string, dst: string): Promise<void> => {
    plan.directories.push(src);
    const names = new Map((await fs.readdir(dst)).sort().map(name => [pathKey(join(dst, name)), name]));
    for (const sourceName of (await fs.readdir(src)).sort()) {
      const sourcePath = join(src, sourceName);
      const key = pathKey(join(dst, sourceName));
      const destName = names.get(key);
      const a = await inspect(sourcePath);
      if (destName === undefined) {
        plan.added += await count(sourcePath, a);
        plan.additions.push({ source: sourcePath, dest: join(dst, sourceName), overwrite: false });
        continue;
      }
      names.delete(key);
      const destPath = join(dst, destName);
      const b = await inspect(destPath);
      if (directory(a) && directory(b)) {
        await walk(sourcePath, destPath);
        continue;
      }
      plan.replaced++;
      plan.added += (await count(sourcePath, a)) - 1;
      const lost = (await count(destPath, b)) - 1;
      plan.mergeRemoved += lost;
      plan.removed += lost;
      plan.conflicts.push({
        sourcePath, sourceName, destPath, destName, destDir: dst,
        isDirectory: directory(b), sourceIsDirectory: directory(a),
        sourceSize: a.size, sourceMtime: a.mtimeMs, destSize: b.size, destMtime: b.mtimeMs,
        special: a.isSymbolicLink() || b.isSymbolicLink(),
      });
    }
    for (const name of names.values()) {
      const path = join(dst, name);
      plan.removed += await count(path, await inspect(path));
    }
  };
  if (!directory(await inspect(source)) || !directory(await inspect(destination))) {
    throw fileError('EINVAL', uiText('只能合并真实文件夹'));
  }
  await walk(source, destination);
  plan.version = version.digest('hex');
  return plan;
}

export async function previewMerge(source: string, destination: string): Promise<Result<FolderPreview>> {
  try { return ok(await planMerge(source, destination)); }
  catch (error) { return mapError(error, destination); }
}
