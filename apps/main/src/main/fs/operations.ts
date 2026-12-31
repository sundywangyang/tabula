import { uiText } from '@tabula/core/locale';
import { randomUUID } from 'node:crypto';
import { promises as fs, constants, type BigIntStats } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { SearchVersion, DeleteItem, DeleteResult, MoveOrCopyRequest, Result } from '@tabula/bridge';
import { UndoManager, undoManager } from '../undo/undo-manager';
import { batchRename, type RenameItem } from './batch-rename';
import { planMerge } from './folder-merge';
import { copy } from './copy';
import { move } from './move';
import { assertAbsent, containsPath, fileError, pathExists, pathKey, samePath } from './path-safety';
import { mapError, ok } from './result';
import { fileLocks, operationError } from './file-locks';
import { checkCancelled, copyControlled, type TransferControl } from './transfer-control';
async function matchesSearch(path: string, versions: SearchVersion[]) {
  const expected = versions.find(item => item.path === path);
  if (!expected) return false;
  const stat = await fs.lstat(path).catch(() => null);
  return stat && !stat.isSymbolicLink() && stat.isDirectory() === expected.isDirectory &&
    stat.size === expected.size && stat.mtimeMs === expected.mtime &&
    (!expected.fileId || expected.fileId === `${stat.dev}:${stat.ino}:${stat.ctimeMs}`);
}

export interface OperationHooks {
  shortcut?: (source:string, destination:string) => Promise<void>;
  migrate?: (mappings: Array<{ source: string; destination: string }>, copy?: boolean) => unknown;
  record?: (event: { operation: string; phase: 'do' | 'undo' | 'redo'; paths: string[]; destinations?: string[] }) => void;
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw Object.assign(new Error(result.error.message), result.error);
  return result.data;
}

/** Windows can return dev=0 for a path lookup. Verify through a handle before undoing. */
async function statForCreateUndo(path: string): Promise<BigIntStats> {
  const stat = await fs.lstat(path, { bigint: true });
  if (!stat.isFile() || stat.dev !== 0n) return stat;
  const handle = await fs.open(path, 'r');
  try {
    return await handle.stat({ bigint: true });
  } finally {
    await handle.close();
  }
}

/** Metadata of the complete tree, without following symlinks. Undo must not erase later edits. */
export async function fingerprint(path: string): Promise<string | null> {
  if (!await pathExists(path)) return null;
  const entries: unknown[] = [];
  const visit = async (current: string, relative: string): Promise<void> => {
    const stat = await fs.lstat(current);
    entries.push([relative, stat.mode, stat.size, stat.mtimeMs, stat.ino,
      stat.isSymbolicLink() ? await fs.readlink(current) : null]);
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(current)).sort()) await visit(join(current, name), `${relative}/${name}`);
    }
  };
  await visit(path, '');
  return JSON.stringify(entries);
}

async function assertUnchanged(path: string, expected: string | null): Promise<void> {
  if (await fingerprint(path) !== expected) throw fileError('EBUSY', uiText`文件已发生变化，操作已停止: ${path}`);
}

async function relocate(source: string, destination: string): Promise<void> {
  await fs.mkdir(dirname(destination), { recursive: true });
  unwrap(await move({ sources: [source], destination: dirname(destination), destinations: [destination], overwrite: false }));
}

/** The IPC mutation boundary. Every reversible operation and undo/redo uses the same queue. */
export class FileOperations {
  constructor(
    private readonly backupRoot: string,
    private readonly trashItem: (path: string) => Promise<void>,
    readonly history: UndoManager = undoManager,
    private readonly hooks: OperationHooks = {},
  ) {}

  private async execute(label: string, action: () => Promise<void>, undo: () => Promise<void>, backup?: string, paths: string[] = [], destinations?: string[]): Promise<Result<void>> {
    try {
      let first = true;
      const record = (phase: 'do' | 'undo' | 'redo') => {
        try { this.hooks.record?.({ operation: label, phase, paths, destinations }); } catch (error) { console.warn(uiText('操作历史写入失败'), error); }
      };
      await this.history.execute({
        id: randomUUID(), label, timestamp: Date.now(),
        do: async () => { await action(); record(first ? 'do' : 'redo'); first = false; },
        undo: async () => { await undo(); record('undo'); },
        dispose: backup ? () => fs.rm(backup, { recursive: true, force: true }) : undefined,
      });
      return ok(undefined);
    } catch (error) {
      return operationError(error);
    }
  }

  copy(request: MoveOrCopyRequest, control?: TransferControl): Promise<Result<void>> { return this.transfer(request, 'copy', control); }
  move(request: MoveOrCopyRequest, control?: TransferControl): Promise<Result<void>> { return this.transfer(request, 'move', control); }

  private async transfer(request: MoveOrCopyRequest, mode: 'copy' | 'move', control?: TransferControl): Promise<Result<void>> {
    let firstExecution = true;
    let restoreMetadata: unknown;
    const backup = join(this.backupRoot, randomUUID());
    const plans = request.sources.map((source, index) => ({
      source, destination: request.destinations?.[index] ?? join(request.destination, basename(source)),
      backup: join(backup, String(index)), saved: false, done: false,
      staging: join(dirname(request.destinations?.[index] ?? join(request.destination, basename(source))), `.tabula-transfer-${randomUUID()}`),
      overwrite: request.overwrites?.[index] ?? request.overwrite ?? false,
      before: undefined as string | null | undefined, after: null as string | null,
      sourceBefore: undefined as string | null | undefined,
      copiedStage: false,
      removalStarted: false,
      stagingStarted: false,
      staged: false,
    })).filter((plan) => !samePath(plan.source, plan.destination));
    const reviews = request.folderReviews ?? [];
    const directories: string[] = [];
    const removed: string[] = [];
    const restoreDirectories = async () => {
      for (const path of removed) await assertAbsent(path);
      while (removed.length) {
        await fs.mkdir(removed[removed.length - 1]);
        removed.pop();
      }
    };
    if (!plans.length && !(mode === 'move' && reviews.some(review => review.merge))) return ok(undefined);

    const undoPlan = async (plan: typeof plans[number]) => {
      if (plan.done) {
        if (plan.after === null) throw new Error(uiText`无法确认目标文件状态，请检查: ${plan.destination}`);
        await assertUnchanged(plan.destination, plan.after);
        if (mode === 'move') await assertAbsent(plan.source);
        if (mode === 'move') await relocate(plan.destination, plan.source);
        else await fs.rm(plan.destination, { recursive: true });
        plan.done = false;
      }
      if (await pathExists(plan.staging)) {
        if (mode === 'move') {
          if (plan.copiedStage && !plan.removalStarted && await pathExists(plan.source)) {
            await fs.rm(plan.staging, { recursive: true });
          } else {
          // A failed cross-volume deletion can leave both paths. Preserve the recovery copy.
          if (await pathExists(plan.source)) throw new Error(uiText`源文件和临时副本均保留，请检查: ${plan.staging}`);
          await relocate(plan.staging, plan.source);
          }
        } else await fs.rm(plan.staging, { recursive: true });
      }
      if (plan.saved) {
        await relocate(plan.backup, plan.destination);
        plan.saved = false;
      }
      plan.before = await fingerprint(plan.destination);
      plan.sourceBefore = mode === 'move' ? await fingerprint(plan.source) : undefined;
    };

    return this.execute(uiText`${mode === 'copy' ? uiText('复制') : uiText('移动')} ${plans.length} 项`, async () => {
      const activeControl = firstExecution ? control : undefined;
      const expected = firstExecution ? request.expectedSources : undefined;
      if (firstExecution) {
        await activeControl?.verify?.();
        for (const review of reviews) {
          if (activeControl) checkCancelled(activeControl.signal);
          const plan = await planMerge(review.source, review.destination);
          if (plan.version !== review.version) throw fileError('EBUSY', uiText('文件夹在预览后发生变化，请重新确认'));
          if (mode === 'move' && review.merge) directories.push(...plan.directories);
        }
      }
      firstExecution = false;
      if (activeControl) checkCancelled(activeControl.signal);
      const targets = new Set(plans.map((plan) => pathKey(plan.destination)));
      if (targets.size !== plans.length) throw fileError('EEXIST', uiText('多个源文件不能写入同一个目标'));
      for (const plan of plans) {
        if (activeControl) checkCancelled(activeControl.signal);
        if (plans.some((other) => samePath(other.source, plan.destination) || containsPath(other.source, plan.destination)
          || containsPath(plan.destination, other.source))) throw fileError('EINVAL', uiText('源目录和目标目录不能互相包含'));
        await fs.lstat(plan.source);
        if (plan.sourceBefore !== undefined) await assertUnchanged(plan.source, plan.sourceBefore);
        if (plan.before !== undefined) await assertUnchanged(plan.destination, plan.before);
        else plan.before = await fingerprint(plan.destination);
        if (plan.before !== null && !plan.overwrite) throw fileError('EEXIST', uiText`目标已存在: ${plan.destination}`);
      }
      try {
        for (const plan of plans) {
          if (activeControl) checkCancelled(activeControl.signal);
          activeControl?.onFile(plan.source);
          await activeControl?.checkpoint?.();
          if (expected && !await matchesSearch(plan.source, expected)) throw fileError('EBUSY',
            mode === 'copy' ? uiText('源文件在预演后已变化，请重新确认') : uiText`搜索后已变化，已停止移动 ${plan.source}`);
          plan.copiedStage = false;
          plan.removalStarted = false;
          // Write to a private name first. A failed copy must not remove a racing destination.
          await assertAbsent(plan.staging);
          activeControl?.onStage?.(plan.source, plan.staging, plan.backup);
          plan.stagingStarted = true;
          plan.staged = false;
          if (!activeControl) {
            unwrap(await (mode === 'copy' ? copy : move)({
              sources: [plan.source], destination: dirname(plan.staging), destinations: [plan.staging], overwrite: false,
            }));
          } else if (mode === 'copy') {
            await copyControlled(plan.source, plan.staging, activeControl);
          } else {
            try { await fs.rename(plan.source, plan.staging); }
            catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
              plan.copiedStage = true;
              const sourceBeforeCopy = await fingerprint(plan.source);
              await copyControlled(plan.source, plan.staging, activeControl);
              checkCancelled(activeControl.signal);
              await assertUnchanged(plan.source, sourceBeforeCopy);
              plan.removalStarted = true;
              await fs.rm(plan.source, { recursive: true });
            }
          }
          plan.staged = true;
          if (activeControl) checkCancelled(activeControl.signal);
          await activeControl?.checkpoint?.();
          await assertUnchanged(plan.destination, plan.before!);
          if (plan.before !== null) {
            await relocate(plan.destination, plan.backup);
            plan.saved = true;
          }
          await relocate(plan.staging, plan.destination);
          plan.done = true;
          plan.stagingStarted = false;
          plan.after = await fingerprint(plan.destination);
          await activeControl?.onItem(plan.source);
          await activeControl?.checkpoint?.();
        }
        if (activeControl) checkCancelled(activeControl.signal);
        // Only remove empty shared source directories. A skipped or newly added
        // item keeps its original folder. Recreate removed parents before undo.
        for (const path of [...directories].reverse()) {
          try {
            await fs.rmdir(path);
            removed.push(path);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
          }
        }
        restoreMetadata = this.hooks.migrate?.(plans.map(p => ({ source: p.source, destination: p.destination })), mode === 'copy');
      } catch (error) {
        const rollbackErrors: string[] = [];
        try { await restoreDirectories(); } catch (error) { rollbackErrors.push(String(error)); }
        for (const plan of [...plans].reverse()) {
          try {
            // A disconnected volume can make both the staging path and its
            // parent look missing. Absence alone does not prove cleanup.
            if (plan.stagingStarted && !await pathExists(plan.staging)) {
              await fs.stat(dirname(plan.staging));
              if (plan.staged) throw new Error(uiText`无法确认临时文件状态，请检查: ${plan.staging}`);
            }
            if (plan.done || plan.saved || plan.stagingStarted) await undoPlan(plan);
          } catch (rollbackError) { rollbackErrors.push(String(rollbackError)); }
        }
        if (rollbackErrors.length) throw new Error(uiText`${String(error)}; 回滚未完成，可恢复备份: ${backup}; ${rollbackErrors.join('; ')}`);
        await fs.rm(backup, { recursive: true, force: true });
        throw error;
      }
    }, async () => {
      for (const plan of plans) {
        if (!plan.done) continue;
        await assertUnchanged(plan.destination, plan.after);
        if (mode === 'move') await assertAbsent(plan.source);
      }
      await restoreDirectories();
      for (const plan of [...plans].reverse()) await undoPlan(plan);
      if (mode === 'move') this.hooks.migrate?.(plans.map(p => ({ source: p.destination, destination: p.source })));
      if (typeof restoreMetadata === 'function') restoreMetadata();
    }, backup, plans.map(p => p.source), plans.map(p => p.destination));
  }

  rename(oldPath: string, newPath: string): Promise<Result<void>> {
    return this.batchRename([{ oldPath, newPath }]);
  }

  async batchRename(items: RenameItem[]): Promise<Result<void>> {
    const changes = items.filter((item) => item.oldPath !== item.newPath);
    if (!changes.length) return ok(undefined);
    let signatures: Array<string | null> = [];
    return this.execute(uiText`重命名 ${changes.length} 项`, async () => {
      unwrap(await batchRename(changes));
      try { this.hooks.migrate?.(changes.map(p => ({ source: p.oldPath, destination: p.newPath }))); }
      catch (error) { unwrap(await batchRename(changes.map(p => ({ oldPath: p.newPath, newPath: p.oldPath })))); throw error; }
      signatures = await Promise.all(changes.map((item) => fingerprint(item.newPath)));
    }, async () => {
      for (let index = 0; index < changes.length; index++) await assertUnchanged(changes[index].newPath, signatures[index]);
      unwrap(await batchRename(changes.map((item) => ({ oldPath: item.newPath, newPath: item.oldPath }))));
      this.hooks.migrate?.(changes.map(p => ({ source: p.newPath, destination: p.oldPath })));
    }, undefined, changes.map(p => p.oldPath), changes.map(p => p.newPath));
  }

  async createShortcut(source:string, directory:string):Promise<Result<string>> {
    const write=this.hooks.shortcut;
    if (!write || typeof source!=='string' || typeof directory!=='string' || !isAbsolute(source) || !isAbsolute(directory)) {
      return mapError(fileError('EINVAL',uiText('无效的快捷方式来源或目标')));
    }
    const win=process.platform==='win32';
    const suffix=win?'.lnk':'';
    const stem=(basename(resolve(source)) || uiText('磁盘'))+(win?uiText(' - 快捷方式'):uiText(' 替身'));
    let target='';
    let signature:string|null=null;
    const destinations:string[]=[];
    const result=await this.execute(win?uiText('创建快捷方式'):uiText('创建替身'),async()=>{
      await fs.lstat(source);
      if (!target) {
        target=join(directory,stem+suffix);
        for (let i=2;await pathExists(target);i++) target=join(directory,stem+' ('+i+')'+suffix);
        destinations.push(target);
      }
      await assertAbsent(target);
      // OS writers can replace an existing path. Stage privately and publish without overwrite.
      const dir=await fs.mkdtemp(join(directory,'.tabula-link-'));
      const temporary=join(dir,'link'+suffix);
      try {
        await write(resolve(source),temporary);
        if (win) await fs.copyFile(temporary,target,constants.COPYFILE_EXCL);
        else await fs.link(temporary,target);
        signature=await fingerprint(target);
      } finally {
        await fs.unlink(temporary).catch(()=>{});
        await fs.rmdir(dir).catch(()=>{});
      }
    },async()=>{
      await assertUnchanged(target,signature);
      await fs.unlink(target);
    },undefined,[source],destinations);
    return result.ok?ok(target):result;
  }

  /** A single history entry for creating a directory and moving its direct siblings into it. */
  async groupFolder(parent:string, name:string, entries:SearchVersion[]):Promise<Result<string>> {
    if (typeof parent !== 'string' || !isAbsolute(parent) || typeof name !== 'string' || !name.trim() ||
        name === '.' || name === '..' || /[\\/\0]/.test(name) ||
        (process.platform==='win32' && (/[<>:"|?*\x01-\x1f]|[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))) ||
        !Array.isArray(entries) || !entries.length ||
        entries.some(item=>typeof item?.path!=='string' || !isAbsolute(item.path)
          || !samePath(dirname(resolve(item.path)),parent) || samePath(item.path,parent) || !basename(item.path) || ['.','..'].includes(basename(item.path))) ||
        new Set(entries.map(item=>pathKey(item.path))).size!==entries.length) {
      return mapError(fileError('EINVAL',uiText('请输入有效的文件夹名称，并选择同一目录中的项目')));
    }
    const folder=join(parent,name);
    const plans=entries.map(item=>({source:item.path,destination:join(folder,basename(item.path))}));
    const reverse=plans.map(({source,destination})=>({source:destination,destination:source}));
    let grouped:string|null=null;
    let originals:(string|null)[]|undefined;
    const apply = async (undo:boolean) => {
      const changes=undo ? reverse : plans;
      if (undo) {
        await assertUnchanged(folder,grouped);
        for (const {destination} of changes) await assertAbsent(destination);
      } else {
        for (const [i,entry] of entries.entries()) {
          if (originals) await assertUnchanged(entry.path,originals[i]);
          else if (!await matchesSearch(entry.path,[entry])) throw fileError('EBUSY',uiText('项目已变化、不可用或为链接，请重新选择 · ')+entry.path);
        }
        await fs.mkdir(folder);
      }
      const done:typeof plans=[];
      let removed=false;
      try {
        for (const change of changes) {
          await assertAbsent(change.destination);
          // Both locations share the same parent volume. Never fall back to copy/delete.
          await fs.rename(change.source,change.destination);
          done.push(change);
        }
        if (undo) {
          await fs.rmdir(folder);
          removed=true;
          originals=[];
          for (const {source} of plans) originals.push(await fingerprint(source));
        } else {
          grouped=await fingerprint(folder);
          if (!grouped || (await fs.readdir(folder)).length!==entries.length) throw fileError('EBUSY',uiText('新文件夹内容已变化'));
        }
        this.hooks.migrate?.(changes);
      } catch (error) {
        try {
          if (removed) await fs.mkdir(folder);
          for (const item of done.reverse()) {
            await assertAbsent(item.source);
            await fs.rename(item.destination,item.source);
          }
          if (!undo) await fs.rmdir(folder);
          else grouped=await fingerprint(folder);
        } catch (rollback) {
          throw fileError('EIO',uiText('整理失败，部分项目需手动检查 ')+folder+' · '+String(error)+' · '+String(rollback));
        }
        throw error;
      }
    };
    const result=await this.execute(uiText`用 ${plans.length} 项新建文件夹`,()=>apply(false),()=>apply(true),undefined,
      plans.map(p=>p.source),plans.map(p=>p.destination));
    return result.ok ? ok(folder) : result;
  }

  async mkdir(path: string, name?: string): Promise<Result<string>> {
    const target = name ? join(path, name) : path;
    const result = await this.execute(uiText('新建文件夹'), async () => { await fs.mkdir(target); }, async () => { await fs.rmdir(target); }, undefined, [target]);
    return result.ok ? ok(target) : result;
  }

  createFile(path: string): Promise<Result<void>> {
    let created: BigIntStats;
    return this.execute(uiText('新建文件'), async () => {
      // Exclusive open is the commit point on both create and redo. A failed open
      // never owns the destination, so it must not move or remove anything.
      const handle = await fs.open(path, 'wx');
      try {
        created = await handle.stat({ bigint: true });
      } finally {
        await handle.close();
      }
    }, async () => {
      const stat = await statForCreateUndo(path);
      if (!stat.isFile() || stat.size !== 0n || stat.dev !== created.dev || stat.ino !== created.ino ||
        stat.mode !== created.mode || stat.mtimeNs !== created.mtimeNs || stat.birthtimeNs !== created.birthtimeNs) {
        throw fileError('EBUSY', uiText`文件已发生变化，操作已停止: ${path}`);
      }
      await fs.unlink(path);
    }, undefined, [path]);
  }

  async writeFile(path: string, data: string | ArrayBuffer): Promise<Result<void>> {
    const backup = join(this.backupRoot, randomUUID());
    const savedPath = join(backup, 'original');
    let before: string | null | undefined;
    let after: string | null;
    let saved = false;
    return this.execute(uiText('写入文件'), async () => {
      if (before !== undefined) await assertUnchanged(path, before);
      else before = await fingerprint(path);
      if (before !== null) { await relocate(path, savedPath); saved = true; }
      try {
        await fs.writeFile(path, typeof data === 'string' ? data : Buffer.from(data), { flag: 'wx' });
        after = await fingerprint(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await fs.rm(path, { force: true });
        if (saved) { await relocate(savedPath, path); saved = false; }
        throw error;
      }
    }, async () => {
      await assertUnchanged(path, after);
      await fs.unlink(path);
      if (saved) { await relocate(savedPath, path); saved = false; }
      before = await fingerprint(path);
    }, backup, [path]);
  }

  async delete(paths: string[], useTrash = true, expected?: SearchVersion[]): Promise<DeleteResult> {
    const selected = new Set(paths.map(pathKey));
    const seen = new Set<string>();
    const items: DeleteItem[] = paths.map(path => {
      const key = pathKey(path);
      if (seen.has(key)) return { path, status: 'skipped', reason: uiText('重复路径') };
      seen.add(key);
      for (let child = key, parent = dirname(child); parent !== child; child = parent, parent = dirname(child)) {
        if (selected.has(parent)) return { path, status: 'skipped', reason: uiText('已包含在父目录中') };
      }
      return { path, status: 'notRun' };
    });
    const changed = async (item: DeleteItem) => {
      if (!expected || await matchesSearch(item.path, expected)) return false;
      item.status = 'skipped';
      item.reason = uiText('搜索后已变化或不可用');
      return true;
    };
    if (expected && useTrash) for (const item of items) if (item.status === 'notRun') await changed(item);
    const pending = items.filter(item => item.status === 'notRun');
    const failed = (item: DeleteItem, error: unknown) => {
      item.status = 'failed';
      item.reason = String(error);
    };
    if (!pending.length) return { ...ok(undefined), items };
    if (!useTrash) {
      try {
        await this.history.enqueue(async () => {
          const removed: string[] = [];
          try {
            for (const item of pending) {
              try {
                if (expected && await changed(item)) continue;
                await fs.rm(item.path, { recursive: true });
                item.status = 'success';
                removed.push(item.path);
              } catch (error) {
                failed(item, error);
                throw error;
              }
            }
          } finally {
            if (removed.length) {
              try { this.hooks.record?.({ operation: uiText('永久删除'), phase: 'do', paths: removed }); }
              catch (error) { console.warn(uiText('操作历史写入失败'), error); }
            }
          }
        });
        return { ...ok(undefined), items };
      } catch (error) {
        const result = await operationError(error);
        const item = pending.find(item => item.status === 'failed');
        if (item && result.error.lock) item.lock = result.error.lock;
        return { ...result, items };
      }
    }

    const backup = join(this.backupRoot, randomUUID());
    const plans = pending.map((item, index) => ({
      path: item.path, item, backup: join(backup, String(index)),
      signature: undefined as string | null | undefined, restored: false,
    }));
    let backedUp = false;
    let active = pending[0];
    let trashFailure: string | undefined;
    const result = await this.execute(uiText`删除 ${plans.length} 项`, async () => {
      for (const plan of plans) {
        active = plan.item;
        if (plan.signature !== undefined) await assertUnchanged(plan.path, plan.signature);
        else {
          if (expected && !await matchesSearch(plan.path, expected)) throw fileError('EBUSY', uiText`搜索后已变化 ${plan.path}`);
          await fs.lstat(plan.path);
          plan.signature = await fingerprint(plan.path);
        }
      }
      if (!backedUp) {
        active = pending[0];
        await fs.mkdir(backup, { recursive: true });
        for (const plan of plans) {
          active = plan.item;
          await fs.cp(plan.path, plan.backup, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
        }
        backedUp = true;
      }
      const deleted: typeof plans = [];
      try {
        for (const plan of plans) {
          active = plan.item;
          await assertUnchanged(plan.path, plan.signature!);
          try { await this.trashItem(plan.path); }
          catch (error) { trashFailure = plan.path; throw error; }
          deleted.push(plan);
          plan.item.status = 'success';
          plan.restored = false;
        }
      } catch (error) {
        for (const plan of deleted) {
          try {
            await fs.cp(plan.backup, plan.path, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true });
            plan.item.status = 'skipped';
            plan.item.reason = uiText('已回滚，原路径已恢复');
          } catch (restoreError) {
            failed(plan.item, uiText`自动恢复失败，请保留备份 ${plan.backup} · ${restoreError}`);
          }
        }
        throw error;
      }
    }, async () => {
      for (const plan of plans) if (!plan.restored) await assertAbsent(plan.path);
      for (const plan of plans) {
        if (!plan.restored) {
          await fs.cp(plan.backup, plan.path, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true });
          plan.restored = true;
        }
        plan.signature = await fingerprint(plan.path);
      }
    }, backup, pending.map(item => item.path));
    if (!result.ok) {
      failed(active, result.error.message);
      // Electron's shell.trashItem may reject without a Node errno or path.
      if (trashFailure && !result.error.path) {
        const lock = await fileLocks(trashFailure);
        if (lock) result.error.lock = lock;
      }
      if (result.error.lock) active.lock = result.error.lock;
    }
    return { ...result, items };
  }
}
