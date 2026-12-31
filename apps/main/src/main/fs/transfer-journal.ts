import { uiText } from '@tabula/core/locale';
import { promises as fs, appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import type { FileTransferJob, MoveOrCopyRequest } from '@tabula/bridge';
import { transferSnapshot } from './transfer-guard';
import { pathExists } from './path-safety';

export interface Interrupted {
  info: FileTransferJob;
  request: MoveOrCopyRequest;
  versions: string[];
  done: Record<number, string>;
  stage?: { index:number; path:string; backup:string };
}

function subset(request: MoveOrCopyRequest, indexes: number[]): MoveOrCopyRequest {
  return {
    ...request, clipboardSequence: undefined,
    sources: indexes.map(i => request.sources[i]),
    destinations: indexes.map(i => request.destinations?.[i] ?? join(request.destination, basename(request.sources[i]))),
    overwrites: indexes.map(i => request.overwrites?.[i] ?? request.overwrite ?? false),
  };
}

// One atomic header per job, then a short checkpoint per committed source. A torn
// final record is never taken as evidence that an existing target can be replaced.
export class TransferJournal {
  constructor(private readonly dir: string) { mkdirSync(dir, { recursive: true }); }
  private path(id: string) { return join(this.dir, id + '.jsonl'); }
  save(record: Interrupted) {
    const file = this.path(record.info.id);
    writeFileSync(file + '.tmp', JSON.stringify({info:record.info,request:record.request,versions:record.versions,done:record.done,stage:record.stage}) + '\n', { mode: 0o600 });
    renameSync(file + '.tmp', file);
  }
  discard(id: string) { rmSync(this.path(id), { force: true }); }
  stage(record:Interrupted, source:string, path:string, backup:string) {
    record.stage = {index:record.request.sources.indexOf(source),path,backup};
    appendFileSync(this.path(record.info.id), JSON.stringify(record.stage) + '\n');
  }
  async commit(record: Interrupted, source: string) {
    const index = record.request.sources.indexOf(source);
    const versions: string[] = [];
    await transferSnapshot(subset(record.request, [index]), new AbortController().signal, [], false, versions);
    record.stage = undefined;
    record.done[index] = versions[0];
    appendFileSync(this.path(record.info.id), JSON.stringify([index, versions[0]]) + '\n');
  }
  load() {
    const records: Interrupted[] = [];
    for (const name of readdirSync(this.dir)) {
      if (!/^[\da-f-]{36}\.jsonl$/i.test(name)) continue;
      try {
        const [head, ...items] = readFileSync(join(this.dir,name), 'utf8').split('\n');
        const record: Interrupted = JSON.parse(head);
        if (record.info.id + '.jsonl' !== name || !['copy','move'].includes(record.info.mode) ||
          !Array.isArray(record.request.sources) || !Array.isArray(record.versions)) continue;
        for (const item of items.slice(0,-1)) {
          const entry = JSON.parse(item);
          if (!Array.isArray(entry)) { record.stage = entry; continue; }
          record.stage = undefined;
          const [i, stamp] = entry;
          record.done[i] = stamp;
        }
        Object.assign(record.info, { status:'interrupted', currentPath:null, verified:false, queuePosition:undefined,
          completedItems:Object.keys(record.done).length, remainingSeconds:null, bytesPerSecond:null });
        records.push(record);
      } catch (error) { console.warn(uiText('无法读取中断任务'), name, error); }
    }
    return records;
  }
}

// Only remove partial copies proven to be prefixes of intact sources. Never
// discard a missing source's only remaining copy, a link, or an unrelated file.
async function isPartialCopy(source:string, staged:string):Promise<boolean> {
  const a = await fs.lstat(source);
  const b = await fs.lstat(staged);
  if (a.isDirectory() && b.isDirectory()) {
    for (const name of await fs.readdir(staged))
      if (!await isPartialCopy(join(source,name),join(staged,name))) return false;
    return true;
  }
  if (!a.isFile() || !b.isFile() || b.size > a.size || b.nlink !== 1) return false;
  const first = await fs.open(source,'r');
  try {
    const second = await fs.open(staged,'r');
    try {
      const x = Buffer.alloc(65536), y = Buffer.alloc(65536);
      for (let pos=0; pos<b.size; pos+=x.length) {
        const len = Math.min(b.size-pos,x.length);
        if ((await first.read(x,0,len,pos)).bytesRead !== len || (await second.read(y,0,len,pos)).bytesRead !== len ||
          !x.subarray(0,len).equals(y.subarray(0,len))) return false;
      }
      const after = await second.stat();
      return b.ino === after.ino && b.ctimeMs === after.ctimeMs && b.size === after.size;
    } finally { await second.close(); }
  } finally { await first.close(); }
}

export async function reviewTransfer(record: Interrupted, signal: AbortSignal) {
  if (record.info.rollback === 'incomplete') throw new Error(uiText('回滚未完成，请先检查备份与目标'));
  const { request, versions, done } = record;
  const now: string[] = [];
  await transferSnapshot(request, signal, [], false, now);
  const pending: number[] = [];
  const hash = createHash('sha256');
  for (const [i, source] of request.sources.entries()) {
    if (done[i] && now[i] === done[i]) continue;
    const target = request.destinations?.[i] ?? join(request.destination, basename(source));
    // A queued job or an inaccessible source may have no initial snapshot.
    // In that case only a new, absent target can be approved.
    const stage = record.stage?.index === i ? record.stage : undefined;
    if ((versions[i] ? versions[i] !== now[i] : await pathExists(target)) || !await pathExists(source)) {
      const location = stage && await pathExists(stage.path) ? uiText(' · 保留临时文件 ') + stage.path : '';
      const backup = stage && await pathExists(stage.backup) ? uiText(' · 原目标备份 ') + stage.backup : '';
      throw new Error(uiText('源或目标已变化，不能继续 · ') + source + ' → ' + target + location + backup);
    }
    if (stage && await pathExists(stage.path)) {
      if (dirname(stage.path) !== dirname(target) || !/^\.tabula-transfer-[\da-f-]{36}$/i.test(basename(stage.path)) ||
        !await isPartialCopy(source,stage.path)) throw Error(uiText('临时文件无法安全清理，已保留 · ') + stage.path);
      signal.throwIfAborted();
      await fs.rm(stage.path, {recursive:true});
    }
    pending.push(i);
    hash.update(now[i]);
  }
  const remaining = subset(request, pending);
  if (pending.length !== request.sources.length && remaining.folderReviews?.length)
    throw new Error(uiText('文件夹合并范围已变化，请重新预览合并'));
  return { remaining, baseline: hash.digest('hex'), versions:pending.map(i=>now[i]) };
}