import { uiText } from '@tabula/core/locale';
import { promises as fs } from 'node:fs';
import { resolve } from 'node:path';
import type { CleanupChoice, DuplicateGroup } from '@tabula/bridge';
import { fileIdentity, readDigest } from './folder-compare';

export async function recycleDuplicates(choices: CleanupChoice[], trash: (path: string) => Promise<void>) {
  const batches: { group: DuplicateGroup; keep: string; remove: string[] }[] = [];
  const seen = new Set<string>();
  const verify = async (group: DuplicateGroup, path: string) => {
    const before = await fs.lstat(path);
    if (!before.isFile() || group.versions?.[path] !== fileIdentity(before) || before.size !== group.size ||
      await readDigest(path, before) !== group.hash) throw Error(uiText('文件已变化，请重新扫描：') + path);
  };
  for (const { group, remove } of choices) {
    if (!remove.length) continue;
    const keep = group.paths.find(p=>!remove.includes(p));
    if (!keep || remove.some(p=>!group.paths.includes(p)) || new Set(remove).size !== remove.length) {
      throw Error(uiText('每组至少保留一个文件'));
    }
    for (const path of group.paths) {
      const actual = await fs.realpath(path);
      const key = process.platform === 'win32' ? actual.toLowerCase() : actual;
      if (seen.has(key) || resolve(path) !== path) throw Error(uiText('清单包含重复路径或相对路径'));
      seen.add(key);
      await verify(group, path);
    }
    batches.push({ group, keep, remove });
  }
  const removed: string[] = [];
  for (const {group,keep,remove} of batches) {
    for (const path of remove) {
      try {
        await verify(group, path);
        await verify(group, keep);
        await trash(path);
        removed.push(path);
      } catch (error) { return { removed, failure: path + ' · ' + String(error) }; }
    }
  }
  return { removed };
}
