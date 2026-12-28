// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs, writeFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Zip, ZipPassThrough, zipSync, strToU8 } from 'fflate';
import type { ArchiveProgress, ArchiveError, Result } from '@tabula/bridge';
import { ZipArchiveProvider } from '../zip-provider';

const parent = resolve('out/test-fixtures');
let work: string;
let archive: string;
let destination: string;
let zip: ZipArchiveProvider;
let terminal: ArchiveProgress[];

beforeEach(async () => {
  await fs.mkdir(parent, { recursive: true });
  work = await fs.mkdtemp(join(parent, 'zip-conflict-'));
  archive = join(work, '测试.zip');
  destination = join(work, 'extracted');
  zip = new ZipArchiveProvider();
  terminal = [];
  zip.onJobUpdate(event => {
    if (['done', 'cancelled', 'error'].includes(event.phase)) terminal.push(event);
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  zip.__clearAllJobs();
  if (dirname(work) !== parent || !work.startsWith(join(parent, 'zip-conflict-'))) throw Error(work);
  await fs.rm(work, { recursive: true, force: true });
});

async function finish(result: Result<{ jobId: string }, ArchiveError>): Promise<ArchiveProgress> {
  if (!result.ok) throw Error(result.error.message);
  const { jobId } = result.data;
  for (let i = 0; i < 400; i++) {
    const event = terminal.find(item => item.jobId === jobId);
    if (event) {
      expect(terminal.filter(item => item.jobId === jobId)).toHaveLength(1);
      expect(await zip.getJob(jobId)).toEqual({ ok: true, data: event });
      return event;
    }
    await delay(10);
  }
  throw Error('ZIP 任务未结束');
}

describe('ZIP 写入冲突与部分完成', () => {
  it.each([
    ['preflight', '', 'in archive'],
    ['preflight', 'already here', ''],
    ['late', 'late writer', 'in archive'],
    ['late', 'late writer', ''],
    ['late', '', 'in archive'],
  ])('protects %s file "%s" from "%s"', async (when, other, content) => {
    await fs.writeFile(archive, zipSync({ 'a.txt': strToU8('first'), 'b.txt': strToU8(content) }));
    await fs.mkdir(destination);
    const a = join(destination, 'a.txt');
    const b = join(destination, 'b.txt');
    let before: ReturnType<typeof statSync> | undefined;
    const otherWriter = () => {
      writeFileSync(b, other, { flag: 'wx' });
      before = statSync(b);
    };
    if (when === 'preflight') otherWriter();
    else zip.onJobUpdate(p => {
      if (p.phase === 'extracting' && p.processed === 1) otherWriter();
    });

    const end = await finish(await zip.extract({ archive, destination, overwrite: false }));
    expect(end).toMatchObject({ phase: 'error', error: { code: 'DESTINATION_EXISTS', path: b } });
    expect(before).toBeDefined();
    expect(await fs.readFile(b, 'utf8')).toBe(other);
    expect(await fs.stat(b)).toMatchObject({ ino: before!.ino, mtimeMs: before!.mtimeMs, size: before!.size });
    if (when === 'preflight') {
      expect(await fs.readdir(destination)).toEqual(['b.txt']);
      expect(end.writtenPaths).toBeUndefined();
    } else {
      expect(end.writtenPaths).toEqual([a]);
      expect(await fs.readFile(a, 'utf8')).toBe('first');
    }
  });

  it('reports both completed and partially written files when a write fails', async () => {
    await fs.writeFile(archive, zipSync({
      'a.txt': strToU8('first'), 'b.txt': strToU8('second'), 'c.txt': strToU8('third'),
    }));
    const a = join(destination, 'a.txt'), b = join(destination, 'b.txt');
    const open = fs.open;
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args);
      if (args[0] === b) {
        const write = handle.writeFile.bind(handle);
        vi.spyOn(handle, 'writeFile').mockImplementationOnce(async () => {
          await write('sec');
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        });
      }
      return handle;
    });
    const end = await finish(await zip.extract({ archive, destination }));
    expect(end).toMatchObject({
      phase: 'error', processed: 1, writtenPaths: [a, b], error: { code: 'IO_ERROR', path: b },
    });
    expect(await fs.readFile(a, 'utf8')).toBe('first');
    expect(await fs.readFile(b, 'utf8')).toBe('sec');
    expect((await fs.readdir(destination)).sort()).toEqual(['a.txt', 'b.txt']);
  });

  it.each([1, 2])('reports every output and preserves external changes on cancellation after entry %i', async count => {
    await fs.writeFile(archive, zipSync({ '目录/': new Uint8Array(), '目录/a.txt': strToU8('zip') }));
    const folder = join(destination, '目录');
    const file = join(folder, 'a.txt');
    zip.onJobUpdate(p => {
      if (p.phase !== 'extracting' || p.processed !== count) return;
      writeFileSync(file, 'external change', { flag: count === 1 ? 'wx' : 'w' });
      void zip.cancelJob(p.jobId);
    });
    const end = await finish(await zip.extract({ archive, destination }));
    expect(end.phase).toBe('cancelled');
    expect(end.writtenPaths).toEqual([folder, file].slice(0, count));
    expect(await fs.readFile(file, 'utf8')).toBe('external change');
  });

  it('rejects two source files with the same basename without changing the saved archive', async () => {
    const sources = [join(work, 'one', 'same.txt'), join(work, 'two', 'same.txt')];
    for (const src of sources) {
      await fs.mkdir(dirname(src));
      await fs.writeFile(src, src);
    }
    await fs.writeFile(archive, 'previous');
    const end = await finish(await zip.compress({ sources, destination: archive }));
    expect(end).toMatchObject({ phase: 'error', error: { code: 'ARCHIVE_INVALID', path: 'same.txt' } });
    expect(end.error?.message).toContain('重名');
    expect(await fs.readFile(archive, 'utf8')).toBe('previous');
  });

  it.each([false, true])('rejects repeated ZIP members before writing, overwrite=%s', async overwrite => {
    const chunks: Uint8Array[] = [];
    const stream = new Zip((error, chunk) => {
      if (error) throw error;
      chunks.push(chunk);
    });
    for (const name of ['first.txt', 'same.txt', 'same.txt']) {
      const entry = new ZipPassThrough(name);
      stream.add(entry);
      entry.push(strToU8('entry'), true);
    }
    stream.end();
    await fs.writeFile(archive, Buffer.concat(chunks));
    const end = await finish(await zip.extract({ archive, destination, overwrite }));
    expect(end).toMatchObject({ phase: 'error', error: { code: 'ARCHIVE_INVALID', path: 'same.txt' } });
    expect(end.error?.message).toContain('重名');
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects aliased output names before writing and still supports a single selected entry', async () => {
    await fs.writeFile(archive, zipSync({ 'a.txt': strToU8('first'), './a.txt': strToU8('second') }));
    const end = await finish(await zip.extract({ archive, destination }));
    expect(end).toMatchObject({ phase: 'error', error: { code: 'ARCHIVE_INVALID' } });
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    const selected = await finish(await zip.extract({ archive, destination, selectedEntries: ['./a.txt'] }));
    expect(selected).toMatchObject({ phase: 'done', processed: 1, total: 1 });
    expect(await fs.readFile(join(destination, 'a.txt'), 'utf8')).toBe('second');
  });

  it('preserves Chinese names, empty files, empty folders and explicit overwrite on round trip', async () => {
    const sources = ['目录', '空.txt', '名称.txt'].map(name => join(work, name));
    await fs.mkdir(sources[0]);
    await fs.writeFile(sources[1], '');
    await fs.writeFile(sources[2], '新内容');
    expect((await finish(await zip.compress({ sources, destination: archive }))).phase).toBe('done');
    await fs.mkdir(destination);
    await fs.writeFile(join(destination, '空.txt'), 'old');
    await fs.writeFile(join(destination, '名称.txt'), 'old');
    const end = await finish(await zip.extract({ archive, destination, overwrite: true }));
    expect(end).toMatchObject({ phase: 'done', processed: 3, total: 3 });
    expect(await fs.readdir(join(destination, '目录'))).toEqual([]);
    expect(await fs.readFile(join(destination, '空.txt'), 'utf8')).toBe('');
    expect(await fs.readFile(join(destination, '名称.txt'), 'utf8')).toBe('新内容');
  });

  it('settles when cancelled during compression, before writing any output', async () => {
    const src = join(work, 'example.txt');
    await fs.writeFile(src, Buffer.alloc(1024 * 1024));
    zip.onJobUpdate(p => {
      if (p.phase === 'compressing') queueMicrotask(() => void zip.cancelJob(p.jobId));
    });
    const end = await finish(await zip.compress({ sources: [src], destination: archive }));
    expect(end.phase).toBe('cancelled');
    await expect(fs.stat(archive)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
