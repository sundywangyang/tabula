// @vitest-environment node
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UndoManager } from '../../undo/undo-manager';
import { FileOperations } from '../operations';
import { TransferJobs } from '../transfer-jobs';
import { search, type SearchIndex } from '../filesystem';
import { externalPath, OpenInbox, explorerMenu } from '../../window/explorer';
import { ImageRequests } from '../image-preview';

vi.mock('electron', () => ({ nativeImage: {} }));
let root: string;
let from: string;
let to: string;
let ops: FileOperations;
beforeEach(async () => {
  const dir = join(process.cwd(), 'out', 'test-fixtures');
  await fs.mkdir(dir, { recursive: true });
  root = await fs.mkdtemp(join(dir, 'p1-'));
  from = join(root, '源 文件'); to = join(root, '目标');
  await fs.mkdir(from); await fs.mkdir(to);
  ops = new FileOperations(join(root, 'backup'), async () => {}, new UndoManager());
});
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

it('07 searches independent roots, deduplicates overlapping paths and refreshes a window index', async () => {
  const roots = [from, to, root];
  for (const folder of [from, to]) await fs.writeFile(join(folder, 'result.txt'), 'abc');
  const request = { path: from, roots, indexed: true, allDepths: true, maxResults: 500, query: 'result', minSize: 2 };
  const index: SearchIndex = {};
  expect(await search({ ...request, indexed: false }, undefined, index)).toMatchObject({ data: { total: 2 } });
  expect(await search(request, undefined, index)).toMatchObject({ data: { total: 2, coverage: { indexedAt: expect.any(Number) } } });
  await fs.writeFile(join(to, 'result-2.txt'), 'abc');
  expect(await search(request, undefined, index)).toMatchObject({ data: { total: 2 } });
  expect(await search({ ...request, refreshIndex: true }, undefined, index)).toMatchObject({ data: { total: 3 } });
  expect(await search({ ...request, indexed: false, roots: [from] }, undefined, index)).toMatchObject({ data: { total: 1 } });
  expect(index.folders).toBeUndefined();
});

it('keeps ranking, traversal and fresh stats when reusing names in the index', async () => {
  const inner = join(from, 'folder');
  await fs.mkdir(inner);
  const target = join(inner, 'cat');
  for (const name of ['cat', 'CAtalog', 'bobCAT', 'coat', 'İ']) await fs.writeFile(join(inner, name), 'a');
  const index: SearchIndex = {};
  const req = { path: from, indexed: true, maxResults: 20, query: 'cat' };
  expect(await search(req, undefined, index)).toMatchObject({ data: { entries: [
    { name: 'cat', score: 1000 }, { name: 'CAtalog', score: 100 },
    { name: 'bobCAT', score: 50 }, { name: 'coat', score: 10 },
  ] } });
  await fs.writeFile(target, 'updated');
  expect(await search({ ...req, query: 'CAT', minSize: 2 }, undefined, index)).toMatchObject({
    data: { total: 1, entries: [{ path: target, score: 500, size: 7 }] },
  });
  expect(await search({ ...req, query: 'i\u0307' }, undefined, index)).toMatchObject({
    data: { total: 1, entries: [{ name: 'İ', score: 500 }] },
  });
  expect(await search({ ...req, query: 'no-match' }, undefined, index)).toMatchObject({
    data: { total: 0, coverage: { scanned: 6 } },
  });
});

it('rotates roots and continues a matching directory exactly once across hit pages', async () => {
  const child = join(from, 'result');
  await fs.mkdir(child);
  await fs.writeFile(join(child, 'result.txt'), 'a');
  await fs.writeFile(join(to, 'result.txt'), 'b');
  const index: SearchIndex = {};
  const req = { path: from, roots: [from, to, child], maxResults: 1, query: 'result', indexed: true };
  const first = await search(req, undefined, index);
  if (!first.ok || !first.data.continuation) throw Error('expected cursor');
  expect(first.data.entries.map(x => x.path)).toEqual([child]);
  const second = await search({ ...req, continuation: first.data.continuation }, undefined, index);
  if (!second.ok || !second.data.continuation) throw Error('expected cursor');
  expect(second.data.entries.map(x => x.path)).toEqual([join(to, 'result.txt')]);
  expect((await search({ ...req, continuation: first.data.continuation }, undefined, index)).ok).toBe(false);
  const third = await search({ ...req, continuation: second.data.continuation }, undefined, index);
  expect(third).toMatchObject({ ok: true, data: { entries: [{ path: join(child, 'result.txt') }],
    coverage: { scanned: 3 }, truncated: false } });
  expect(index.cursor).toBeUndefined();
});

async function pausedJob() {
  const file = join(from, 'first.dat');
  await fs.writeFile(file, Buffer.alloc(4 * 1024 * 1024, 7));
  let notify!: () => void;
  const ready = new Promise<void>(r => { notify = r; });
  const order: string[] = [];
  let pause = true;
  const jobs = new TransferJobs(ops, job => {
    if (pause && job.status === 'running' && job.completedBytes > 0) {
      pause = false;
      jobs.control(job.id, 'pause');
    }
    if (job.status === 'paused') notify();
    if (job.status === 'completed' && !order.includes(job.id)) order.push(job.id);
  });
  const task = jobs.start('copy', { sources: [file], destination: to });
  await ready;
  return { jobs, file, task, order };
}
describe('09 · pausable queue', () => {
  it('pauses in a stream and runs reordered jobs only after validated resume', async () => {
    const { jobs, file, task, order } = await pausedJob();
    const count = jobs.list()[0].completedBytes;
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(4194304);
    const b = join(from, 'second'), c = join(from, 'third');
    await fs.writeFile(b, 'b'); await fs.writeFile(c, 'c');
    const second = jobs.start('copy', { sources: [b], destination: to });
    const third = jobs.start('copy', { sources: [c], destination: to });
    expect(jobs.control(third.id, 'up')).toBe(true);
    expect(jobs.list().find(j => j.id === third.id)?.queuePosition).toBe(1);
    expect(jobs.list()[0]).toMatchObject({ status: 'paused', completedBytes: count });
    expect(jobs.control(task.id, 'resume')).toBe(true);
    await jobs.waitForIdle();
    expect(order).toEqual([task.id, third.id, second.id]);
    expect((await fs.readFile(join(to, 'first.dat'))).equals(await fs.readFile(file))).toBe(true);
  });
  it.each(['source','target'])('blocks a changed %s on resume and on retry', async kind => {
    const { jobs, file, task } = await pausedJob();
    const changed = kind === 'source' ? file : join(to, 'first.dat');
    await fs.writeFile(changed, 'external edit');
    jobs.control(task.id, 'resume');
    expect(await task.result).toMatchObject({ ok: false });
    expect(jobs.list()[0]).toMatchObject({ status: 'failed', rollback: 'complete' });
    expect(jobs.list()[0].failures?.length).toBeGreaterThan(0);
    const id = jobs.retry(task.id);
    await jobs.waitForIdle();
    expect(jobs.list().find(j => j.id === id)?.status).toBe('failed');
    expect(await fs.readFile(changed, 'utf8')).toBe('external edit');
    expect((await fs.readdir(to)).filter(name => name.startsWith('.tabula'))).toHaveLength(0);
  });
  it('cancels a paused job and cancels a queued job without waiting', async () => {
    const { jobs, task, file } = await pausedJob();
    const queued = jobs.start('copy', { sources: [file], destination: to });
    jobs.cancel(queued.id); expect(await queued.result).toMatchObject({ ok: false });
    jobs.cancel(task.id); await jobs.waitForIdle();
    expect(jobs.list()[0]).toMatchObject({ status: 'cancelled', rollback: 'complete' });
    expect(await fs.readdir(to)).toEqual([]);
  });
  it('reports every missing source before writing', async () => {
    const jobs = new TransferJobs(ops, () => {});
    const sources = ['a','b'].map(name => join(from,name));
    await jobs.start('copy',{ sources, destination: to }).result;
    expect(jobs.list()[0].failures?.map(f => f.path)).toEqual(sources);
    expect(jobs.list()[0].rollback).toBe('none');
  });
  it('does not claim cleanup if the drive disappears between staging and commit', async () => {
    const source = join(from, 'stage.txt');
    await fs.writeFile(source, 'sample');
    let signal!: () => void;
    const paused = new Promise<void>(resolve => { signal = resolve; });
    const jobs = new TransferJobs(ops, j => {
      if (j.status === 'running' && j.completedBytes === 6 && !j.completedItems) jobs.control(j.id, 'pause');
      if (j.status === 'paused') signal();
    });
    const task = jobs.start('copy', { sources: [source], destination: to });
    await paused;
    const offline = to + '-offline';
    await fs.rename(to, offline);
    jobs.control(task.id, 'resume');
    expect(await task.result).toMatchObject({ ok: false });
    expect(jobs.list()[0]).toMatchObject({ status: 'failed', rollback: 'incomplete' });
    expect(jobs.retry(task.id)).toBeNull();
    expect(await fs.readFile(source, 'utf8')).toBe('sample');
    expect((await fs.readdir(offline)).some(path => path.startsWith('.tabula-transfer-'))).toBe(true);
  });

  it('rolls back on a disconnected target, and rejects an unavailable destination', async () => {
    const first = join(from,'a'), second = join(from,'b');
    await fs.writeFile(first,'a'); await fs.writeFile(second,'b');
    let found!: () => void;
    const stopped = new Promise<void>(resolve => { found = resolve; });
    const jobs = new TransferJobs(ops, j => {
      if (j.status === 'running' && j.completedItems === 1) jobs.control(j.id,'pause');
      if (j.status === 'paused') found();
    });
    const job = jobs.start('copy', { sources: [first,second], destination: to });
    await stopped;
    const disconnected = to + '-disconnected';
    await fs.rename(to, disconnected);
    jobs.control(job.id,'resume');
    expect(await job.result).toMatchObject({ ok: false });
    expect(jobs.list()[0]).toMatchObject({ status:'failed', rollback:'incomplete' });
    expect(jobs.retry(job.id)).toBeNull();
    expect(await fs.readFile(join(disconnected,'a'),'utf8')).toBe('a');
    expect(await fs.readFile(second,'utf8')).toBe('b');
  });
});

describe('10 · Windows launch and shell integration', () => {
  it.each(['C:\\我的 文件\\项目 A.txt','\\\\server\\共享 目录\\资料 1.txt','\\\\server\\共享 目录'])('preserves %s across both entry paths', path => {
    const inbox = new OpenInbox();
    inbox.push(externalPath(['app.exe',path],true));
    inbox.push(externalPath(['electron.exe','app','--tabula-open',path],false));
    const normalized = path === '\\\\server\\共享 目录' ? path + '\\' : path;
    expect(inbox.take()).toEqual([normalized,normalized]);
    expect(inbox.take()).toEqual([]);
  });
  it('registers only per-user folder keys and removes both on disable and uninstall', async () => {
    const keys = new Map<string,string>();
    const run = async (args:string[]) => {
      const [action,key] = args;
      expect(key.startsWith('HKCU\\Software\\Classes\\Directory')).toBe(true);
      if (action === 'add') keys.set(key,args[args.indexOf('/d')+1]);
      if (action === 'query' && !keys.has(key)) throw Object.assign(new Error('not found'), {code:1});
      if (action === 'delete') for (const path of keys.keys()) if (path.startsWith(key)) keys.delete(path);
      return '';
    };
    const exe = 'C:\\软件 工具\\Tabula.exe';
    expect(await explorerMenu(exe,true,run)).toMatchObject({ data:true });
    expect([...keys.values()]).toContain('"'+exe+'" --tabula-open "%1"');
    const hooks = await fs.readFile(join(process.cwd(),'build-assets','tabula-menu.nsh'),'utf8');
    for (const k of keys.keys()) if (k.endsWith('Tabula')) expect(hooks).toContain(k.slice(5));
    expect(await explorerMenu(exe,false,run)).toMatchObject({data:false});
    expect(keys.size).toBe(0);
    await explorerMenu(exe, true, run);
    expect(hooks).toContain('${IfNot} ${isUpdated}');
    const removals = [...hooks.matchAll(/DeleteRegKey HKCU "(Software\\Classes\\Directory\\[^"]+)"/g)];
    expect(removals).toHaveLength(2);
    for (const [, key] of removals) await run(['delete', 'HKCU\\' + key, '/f']);
    expect(keys.size).toBe(0);
  });
});

it('11 supersedes in-flight native previews without decoding queued obsolete images', async () => {
  let unlock!: () => void;
  const gate = new Promise<void>(r => { unlock = r; });
  const calls:string[] = [];
  const previews = new ImageRequests(async (path, _original, signal) => {
    calls.push(path);
    if (path === 'first') { await gate; expect(signal.aborted).toBe(true); }
    return { bytes: new Uint8Array(), scaled:true };
  });
  const first = previews.request('first',false);
  await Promise.resolve();
  const second = previews.request('second',false), last = previews.request('last',false);
  unlock();
  expect(await first).toMatchObject({ok:false});
  expect(await second).toMatchObject({ok:false});
  expect(await last).toMatchObject({ok:true});
  expect(calls).toEqual(['first','last']);
});
