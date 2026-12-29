// @vitest-environment node
import nodeFs, { promises as fs, type Stats } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { checkDirectory, listDir } from '../filesystem';

const metadata: { stat(path: string, done: (error: NodeJS.ErrnoException | null, stats: Stats) => void): void } = nodeFs;

it('bounds pending stats, preserves readdir order and tolerates a disappearing file', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tabula-stat-'));
  try {
    const empty = await listDir(root);
    expect(empty).toMatchObject({ ok: true, data: { total: 0, entries: [] } });
    await Promise.all(Array.from({ length: 90 }, (_, i) => fs.writeFile(join(root, i + '.txt'), 'data')));
    await fs.mkdir(join(root, 'folder'));
    const names = await fs.readdir(root);
    const stat = nodeFs.stat;
    let active = 0;
    let peak = 0;
    vi.spyOn(metadata, 'stat').mockImplementation((file, done) => {
      active++;
      peak = Math.max(peak, active);
      const request = () => stat(file === join(root, '2.txt') ? join(root, 'gone') : file, (err, info) => {
        active--;
        done(err, info);
      });
      if (file === join(root, names[0])) setTimeout(request, 10);
      else request();
    });
    const result = await listDir(root);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(peak).toBeLessThanOrEqual(32);
    expect(peak).toBeGreaterThan(1);
    expect(result.data.entries.map(x => x.name)).toEqual(names);
    expect(result.data.entries.find(x => x.name === '2.txt')).toMatchObject({ size: 0, ext: '.txt' });
    expect(result.data.entries.find(x => x.name === '1.txt')?.size).toBe(4);
    expect(result.data.entries.find(x => x.name === 'folder')?.isDirectory).toBe(true);
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('probes a readable directory without enumerating files and stats only folder candidates for completion', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tabula-folders-'));
  try {
    const folder = join(root, '目录');
    const file = join(root, 'sample.txt');
    await fs.mkdir(folder);
    await fs.writeFile(file, 'hello');
    const read = vi.spyOn(fs, 'readdir');
    const stat = vi.spyOn(metadata, 'stat');
    expect(await checkDirectory(root)).toMatchObject({ ok: true });
    expect(await checkDirectory(file)).toMatchObject({ ok: false });
    expect(await checkDirectory(join(root, 'missing'))).toMatchObject({ ok: false });
    expect(read).not.toHaveBeenCalled();
    expect(stat).not.toHaveBeenCalled();
    const result = await listDir(root, undefined, 'folders');
    expect(result).toMatchObject({ ok: true, data: { entries: [{ path: folder, isDirectory: true }], total: 1 } });
    expect(stat).toHaveBeenCalledTimes(1);
    expect(stat).toHaveBeenCalledWith(folder, expect.any(Function));
    read.mockClear();
    expect(await listDir(root, AbortSignal.abort())).toMatchObject({ ok: false });
    expect(read).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('stops dispatching metadata requests on abort, even in the middle of a batch', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tabula-cancel-stat-'));
  try {
    await Promise.all(Array.from({ length: 70 }, (_, i) => fs.writeFile(join(root, i + '.txt'), 'data')));
    const controller = new AbortController();
    const stat = nodeFs.stat;
    const calls = vi.spyOn(metadata, 'stat').mockImplementation((file, done) => {
      stat(file, (error, info) => {
        controller.abort();
        done(error, info);
      });
    });
    expect(await listDir(root, controller.signal)).toMatchObject({ ok: false });
    expect(calls.mock.calls.length).toBeGreaterThan(0);
    expect(calls.mock.calls.length).toBeLessThanOrEqual(32);
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});
