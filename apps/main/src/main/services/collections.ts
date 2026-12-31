import { uiText } from '@tabula/core/locale';
import { promises as fs } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import type { SmartCollection, ScanResult, SearchHit } from '@tabula/bridge';
import { directoryFlags } from '../fs/attributes';

export async function collectionFiles(rule: SmartCollection, tags: Record<string,string[]> = {}, now = Date.now()) {
  const result: ScanResult<SearchHit> = { items: [], warnings: [], cancelled: false, truncated: false };
  const seen = new Set<string>();
  const key = (p: string) => process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p);
  async function add(path: string, since?: number) {
    if (seen.has(key(path))) return;
    seen.add(key(path));
    try {
      const stat = await fs.lstat(path);
      if (!stat.isFile() || (since !== undefined && (stat.mtimeMs < since || stat.mtimeMs > now))) return;
      result.items.push({ path, name: basename(path), size: stat.size, isDirectory: false,
        mtime: stat.mtimeMs, score: 1, matchType: 'exact' });
    } catch { result.warnings.push(uiText('无法访问：') + path); }
  }
  if (rule.kind === 'tag') {
    for (const [path, labels] of Object.entries(tags)) if (labels.includes(rule.tag)) await add(path);
  } else {
    const extension = '.' + rule.extension.replace(/^\./,'').toLowerCase();
    if (!Number.isInteger(rule.days) || rule.days < 1 || !rule.roots.length || extension === '.') throw Error(uiText('请检查日期、扩展名与范围'));
    const since = now - rule.days * 86400000;
    async function visit(dir: string) {
      if (seen.has(key(dir))) return;
      seen.add(key(dir));
      try {
        const flags = await directoryFlags(dir);
        for (const file of await fs.readdir(dir,{withFileTypes:true})) {
          if (file.isSymbolicLink()) continue;
          const path = join(dir,file.name);
          if (file.isDirectory()) {
            if (flags.get(file.name)?.cloudState !== 'online') await visit(path);
            else result.warnings.push(uiText('跳过仅在线目录：') + path);
          } else if (extname(file.name).toLowerCase() === extension) await add(path,since);
        }
      } catch { result.warnings.push(uiText('无法访问：') + dir); }
    }
    for (const root of rule.roots) await visit(root);
  }
  result.items.sort((a,b)=>b.mtime-a.mtime || a.path.localeCompare(b.path));
  return result;
}
