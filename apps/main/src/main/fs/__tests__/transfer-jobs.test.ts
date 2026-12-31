// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileOperations } from '../operations';
import { TransferJournal } from '../transfer-journal';
import { transferSnapshot } from '../transfer-guard';
import { randomUUID } from 'node:crypto';
import { TransferJobs } from '../transfer-jobs';
import { UndoManager } from '../../undo/undo-manager';
import type { FileTransferJob } from '@tabula/bridge';

let dir: string;
let source: string;
let destination: string;
beforeEach(async () => {
  const root = join(process.cwd(), 'out', 'test-fixtures');
  await mkdir(root, { recursive: true });
  dir = await mkdtemp(join(root, 'tabula-transfer-'));
  source = join(dir, '源'); destination = join(dir, '目标');
  await mkdir(source); await mkdir(destination);
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('file transfer jobs', () => {
  it('limits progress across files, publishes exact counts and only one final state', async () => {
    const path = join(source, 'sample');
    await writeFile(path, Buffer.alloc(8000));
    const operations = new FileOperations(join(dir, 'backups'), async () => {}, new UndoManager());
    const events: FileTransferJob[] = [];
    const jobs = new TransferJobs(operations, job => events.push(job));
    let time = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => time);
    try {
      vi.spyOn(operations, 'copy').mockImplementation(async (_, control) => {
        for (let i = 0; i < 8000; i++) {
          time = Math.floor(i / 1000) * 50;
          control!.onFile('child-' + i);
          control!.onBytes(1);
        }
        await control!.onItem(path);
        expect(jobs.list()[0]).toMatchObject({ completedItems: 1, completedBytes: 8000, currentPath: 'child-7999' });
        return { ok: true, data: undefined };
      });
      await jobs.start('copy', { sources: [path], destination }).result;
    } finally { clock.mockRestore(); }
    const progress = events.filter(e => e.status === 'running' && e.completedBytes > 0);
    expect(progress.map(e => e.completedBytes)).toEqual([1, 3000, 6000]);
    expect(events.filter(e => e.status === 'completed')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ status: 'completed', completedBytes: 8000, completedItems: 1, currentPath: null });
  });

  it('copies real files and supports undo and redo', async () => {
    const path = join(source, '测试.txt'); await writeFile(path, 'hello');
    const history = new UndoManager();
    const operations = new FileOperations(join(dir, 'backups'), async () => {}, history);
    const events: FileTransferJob[] = [];
    const jobs = new TransferJobs(operations, (event) => events.push(event));
    const job = jobs.start('copy', { sources: [path], destination });
    expect(await job.result).toEqual({ ok: true, data: undefined });
    expect(await readFile(join(destination, '测试.txt'), 'utf8')).toBe('hello');
    expect(events.at(-1)).toMatchObject({ status: 'completed', completedItems: 1, totalItems: 1 });
    await history.undo(); expect(await readdir(destination)).toEqual([]);
    await history.redo(); expect(await readFile(join(destination, '测试.txt'), 'utf8')).toBe('hello');
  });

  it('cancels a large copy, rolls back the whole batch and permits retry', async () => {
    const first = join(source, 'a.txt'), second = join(source, 'big.bin');
    await writeFile(first, 'first'); await writeFile(second, Buffer.alloc(8 * 1024 * 1024, 7));
    const history = new UndoManager();
    let cancel = true;
    let jobs!: TransferJobs;
    jobs = new TransferJobs(new FileOperations(join(dir, 'backups'), async () => {}, history), (job) => {
      if (cancel && job.completedItems === 1 && job.completedBytes > 5) { cancel = false; jobs.cancel(job.id); }
    });
    const job = jobs.start('copy', { sources: [first, second], destination });
    expect((await job.result).ok).toBe(false);
    expect(jobs.list()[0]).toMatchObject({ status: 'cancelled', error: null });
    expect(await readdir(destination)).toEqual([]);
    expect(await readFile(first, 'utf8')).toBe('first');
    expect(history.getUndoSize()).toBe(0);
    const retry = jobs.retry(job.id)!;
    expect(jobs.retry(job.id)).toBeNull();
    expect(jobs.list().find(item => item.id === job.id)?.retriedAs).toBe(retry);
    expect(jobs.list().find(item => item.id === retry)?.retryOf).toBe(job.id);
    await jobs.waitForIdle();
    expect(jobs.list().find((item) => item.id === retry)?.status).toBe('completed');
    expect((await readdir(destination)).sort()).toEqual(['a.txt', 'big.bin']);
  });

  it('links repeated failures and only resubmits the last attempt once', async () => {
    const path = join(source, 'missing.txt');
    const jobs = new TransferJobs(new FileOperations(join(dir,'backups'), async () => {}, new UndoManager()), () => {});
    const first = jobs.start('copy', { sources: [path], destination });
    expect((await first.result).ok).toBe(false);
    const second = jobs.retry(first.id)!;
    await jobs.waitForIdle();
    expect(jobs.list().find(item => item.id === second)).toMatchObject({ status: 'failed', retryOf: first.id });
    expect(jobs.retry(first.id)).toBeNull();
    await writeFile(path, 'available');
    const third = jobs.retry(second)!;
    expect(jobs.retry(second)).toBeNull();
    await jobs.waitForIdle();
    expect(jobs.list().filter(item => !item.retriedAs)).toMatchObject([{ id: third, retryOf: second, status: 'completed' }]);
    expect(await readFile(join(destination, 'missing.txt'), 'utf8')).toBe('available');
  });

  it('restores both the source and an overwritten target when a move is cancelled', async () => {
    const first = join(source, 'a.txt'), second = join(source, 'b.txt');
    const existing = join(destination, 'a.txt');
    await writeFile(first, 'new'); await writeFile(second, 'second'); await writeFile(existing, 'old');
    const history = new UndoManager();
    let jobs!: TransferJobs;
    jobs = new TransferJobs(new FileOperations(join(dir, 'backups'), async () => {}, history), (job) => {
      if (job.status === 'running' && job.completedItems === 1) jobs.cancel(job.id);
    });
    const job = jobs.start('move', { sources: [first, second], destination, overwrites: [true, false] });
    expect((await job.result).ok).toBe(false);
    expect(jobs.list()[0].status).toBe('cancelled');
    expect(await readFile(first, 'utf8')).toBe('new');
    expect(await readFile(second, 'utf8')).toBe('second');
    expect(await readFile(existing, 'utf8')).toBe('old');
    expect(await readdir(destination)).toEqual(['a.txt']);
    expect(history.getUndoSize()).toBe(0);
  });

  it('preserves an externally edited target if cancellation cannot safely roll it back', async () => {
    const first = join(source, 'a.txt'), second = join(source, 'b.txt');
    await writeFile(first, 'original'); await writeFile(second, 'second');
    let jobs!: TransferJobs;
    jobs = new TransferJobs(new FileOperations(join(dir, 'backups'), async () => {}, new UndoManager()), (job) => {
      if (job.status === 'running' && job.completedItems === 1) {
        writeFileSync(join(destination, 'a.txt'), 'external edit');
        jobs.cancel(job.id);
      }
    });
    const job = jobs.start('copy', { sources: [first, second], destination });
    expect((await job.result).ok).toBe(false);
    expect(jobs.list()[0].error).toContain('回滚未完成');
    expect(await readFile(join(destination, 'a.txt'), 'utf8')).toBe('external edit');
    expect(jobs.retry(job.id)).toBeNull();
  });

  it.skipIf(!process.env.TABULA_CROSS_VOLUME_TEST_ROOT)('moves a folder across volumes and supports undo and redo', async () => {
    const other = await mkdtemp(join(process.env.TABULA_CROSS_VOLUME_TEST_ROOT!, 'tabula-cross-volume-'));
    try {
      const folder = join(source, '中文目录'); await mkdir(folder);
      await writeFile(join(folder, '资料.txt'), 'cross-volume');
      const history = new UndoManager();
      const jobs = new TransferJobs(new FileOperations(join(dir, 'backups'), async () => {}, history), () => {});
      const job = jobs.start('move', { sources: [folder], destination: other });
      expect(await job.result).toEqual({ ok: true, data: undefined });
      expect(await readFile(join(other, '中文目录', '资料.txt'), 'utf8')).toBe('cross-volume');
      expect(await readdir(source)).toEqual([]);
      await history.undo();
      expect(await readFile(join(folder, '资料.txt'), 'utf8')).toBe('cross-volume');
      await history.redo();
      expect(await readFile(join(other, '中文目录', '资料.txt'), 'utf8')).toBe('cross-volume');
    } finally { await rm(other, { recursive: true, force: true }); }
  });
});

describe('persistent recovery', () => {
  function reopen(publish: (job: FileTransferJob) => void = () => {}) {
    const ops = new FileOperations(join(dir,'backups'),async()=>{},new UndoManager());
    return new TransferJobs(ops,publish,undefined,join(dir,'queue'));
  }
  it.each(['copy','move'] as const)('checks and resumes %s without repeating a committed source', async mode => {
    const sources = [join(source,'a'),join(source,'b')];
    for (const path of sources) await writeFile(path,path);
    let paused!: () => void;
    const ready = new Promise<void>(resolve=>{paused=resolve;});
    const jobs = reopen(info=>{
      if (info.status === 'running' && info.completedItems===1) jobs.control(info.id,'pause');
      if (info.status === 'paused') paused();
    });
    const job = jobs.start(mode,{sources,destination});
    await ready;
    const recovered = reopen();
    expect(recovered.list()[0]).toMatchObject({id:job.id,status:'interrupted',completedItems:1});
    expect(recovered.retry(job.id)).toBeNull();
    expect(await recovered.verify(job.id)).toBe(true);
    const resumed = recovered.retry(job.id);
    expect(resumed).toBeTruthy();
    await recovered.waitForIdle();
    expect(recovered.list().find(j=>j.id===resumed)).toMatchObject({totalItems:1,status:'completed',source:sources[1]});
    expect(await readdir(destination)).toEqual(['a','b']);
    expect(reopen().list()).toHaveLength(0);
    jobs.cancel(job.id); await job.result;
  });
  it('preserves changed targets before and after checking, cancels without writing', async () => {
    const path = join(source,'a');
    const target = join(destination,'a');
    await writeFile(path,'first');
    const jobs = reopen();
    const job = jobs.start('copy',{sources:[path],destination,overwrite:true});
    jobs.cancelAll(true);
    await job.result;
    const next = reopen();
    expect(await next.verify(job.id)).toBe(true);
    await writeFile(target,'external');
    const id = next.retry(job.id);
    await next.waitForIdle();
    expect(next.list().find(j=>j.id===id)).toMatchObject({status:'failed'});
    const again = reopen();
    expect(await again.verify(id!)).toBe(false);
    expect(again.retry(id!)).toBeNull();
    expect(again.cancel(id!)).toBe(true);
    expect(reopen().list()).toEqual([]);
    expect(await readFile(target,'utf8')).toBe('external');
  });
  it('only removes a private interrupted stage matching an intact source',async()=>{
    const path = join(source,'input');
    const request = {sources:[path],destination};
    await writeFile(path,'content');
    const jobs = reopen();
    const job = jobs.start('copy',request);
    jobs.cancelAll(true);
    await job.result;
    const journal = new TransferJournal(join(dir,'queue'));
    const [record] = journal.load();
    record.versions = [];
    await transferSnapshot(request,new AbortController().signal,[],true,record.versions);
    journal.save(record);
    const stage = join(destination,'.tabula-transfer-'+randomUUID());
    journal.stage(record,path,stage,join(dir,'backup'));
    await writeFile(stage,'foreign');
    const recovered = reopen();
    expect(await recovered.verify(job.id)).toBe(false);
    expect(await readFile(stage,'utf8')).toBe('foreign');
    await writeFile(stage,'cont');
    expect(await recovered.verify(job.id)).toBe(true);
    expect(await readdir(destination)).toEqual([]);
    expect(await readFile(path,'utf8')).toBe('content');
    expect(recovered.cancel(job.id)).toBe(true);
    expect(reopen().list()).toEqual([]);
  });

  it('keeps a failed task through restart and retries after source becomes available',async()=>{
    const path = join(source,'later');
    const failed = reopen().start('copy',{sources:[path],destination});
    expect((await failed.result).ok).toBe(false);
    const later = reopen();
    expect(await later.verify(failed.id)).toBe(false);
    await writeFile(path,'available');
    expect(await later.verify(failed.id)).toBe(true);
    expect(later.retry(failed.id)).toBeTruthy();
    await later.waitForIdle();
    expect(await readFile(join(destination,'later'),'utf8')).toBe('available');
  });
});
