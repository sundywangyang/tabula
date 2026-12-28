// @vitest-environment node
import { promises as fs } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isVisible } from '@tabula/core/visibility';
import { UndoManager } from '../../undo/undo-manager';
import { FileOperations } from '../operations';
import { listDir, search } from '../filesystem';
import { planMerge, previewMerge } from '../folder-merge';
import { TransferJobs } from '../transfer-jobs';

let root: string;
let ops: FileOperations;
let history: UndoManager;
const record = vi.fn();
const trash = vi.fn(async (path: string) => fs.rm(path, { recursive: true }));
beforeEach(async () => {
  const base = join(process.cwd(), 'out', 'test-fixtures');
  await fs.mkdir(base, { recursive: true });
  root = await fs.mkdtemp(join(base, 'daily-'));
  history = new UndoManager();
  record.mockClear();
  ops = new FileOperations(join(root, 'backup'), trash, history, { record });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

async function fixture() {
  const source = join(root, 'from', 'Project');
  const destination = join(root, 'to', 'Project');
  for (const d of [source, destination]) await fs.mkdir(d, { recursive: true });
  await fs.writeFile(join(source, 'new.txt'), 'source');
  await fs.writeFile(join(source, 'common.txt'), 'new');
  await fs.writeFile(join(destination, 'keep.txt'), 'keep');
  await fs.writeFile(join(destination, 'common.txt'), 'old');
  const plan = await planMerge(source, destination);
  const changes = [...plan.additions, ...plan.conflicts.map(c => ({ source: c.sourcePath, dest: c.destPath, overwrite: true }))];
  const request = {
    sources: changes.map(c => c.source), destinations: changes.map(c => c.dest), destination: join(root, 'to'),
    overwrites: changes.map(c => c.overwrite), folderReviews: [{ source, destination, version: plan.version, merge: true }],
  };
  return { source, destination, plan, request };
}

describe('01 · reviewed merges', () => {
  it.each(['copy', 'move'] as const)('%s through the real queue, undo and redo keep the unique sibling', async mode => {
    const { source, destination, plan, request } = await fixture();
    expect(plan).toMatchObject({ added: 1, replaced: 1, removed: 1 });
    expect(plan.conflicts.map(c => c.sourceName)).toEqual(['common.txt']);
    const jobs = new TransferJobs(ops, () => {});
    expect(await jobs.start(mode, request).result).toMatchObject({ ok: true });
    expect((await fs.readdir(destination)).sort()).toEqual(['common.txt', 'keep.txt', 'new.txt']);
    expect(await fs.readFile(join(destination, 'common.txt'), 'utf8')).toBe('new');
    if (mode === 'move') await expect(fs.stat(source)).rejects.toMatchObject({ code: 'ENOENT' });
    await fs.writeFile(join(destination, 'keep.txt'), 'unrelated edit');
    await history.undo();
    expect((await fs.readdir(destination)).sort()).toEqual(['common.txt', 'keep.txt']);
    expect(await fs.readFile(join(destination, 'keep.txt'), 'utf8')).toBe('unrelated edit');
    expect(await fs.readFile(join(destination, 'common.txt'), 'utf8')).toBe('old');
    expect(await fs.readFile(join(source, 'common.txt'), 'utf8')).toBe('new');
    await history.redo();
    expect(await fs.readFile(join(destination, 'new.txt'), 'utf8')).toBe('source');
  });
  it('ignores no new files during a reviewed replacement and refuses overlaps', async () => {
    const { source, destination, request } = await fixture();
    await fs.writeFile(join(destination, 'late.txt'), 'late');
    const result = await ops.copy({ ...request, sources: [source], destinations: [destination], overwrites: [true],
      folderReviews: [{ ...request.folderReviews[0], merge: false }] });
    expect(result).toMatchObject({ ok: false, error: { code: 'EBUSY' } });
    expect(await fs.readFile(join(destination, 'late.txt'), 'utf8')).toBe('late');
    expect(await previewMerge(root, destination)).toMatchObject({ ok: false });
  });
  it('only proposes nested collisions and never flattens a type change into an automatic write', async () => {
    const { source, destination } = await fixture();
    for (const d of [source, destination]) await fs.mkdir(join(d, 'shared'));
    await fs.mkdir(join(source, 'shared', 'a'));
    await fs.writeFile(join(destination, 'shared', 'a'), 'keep');
    const plan = await planMerge(source, destination);
    expect(plan.conflicts[1]).toMatchObject({ sourceIsDirectory: true, isDirectory: false, sourceName: 'a' });
    expect(plan.additions).toHaveLength(1);
  });
});

describe('02 · search coverage', () => {
  it('returns one hit at depth 5, all three recursively, and accurately reports unreadable paths and cancellation', async () => {
    let dir = root;
    for (let i = 1; i <= 7; i++) {
      dir = join(dir, 'level');
      await fs.mkdir(dir);
      if (i >= 5) await fs.writeFile(join(dir, 'lookup-' + i), '');
    }
    const req = { path: root, query: 'lookup-', maxDepth: 5, maxResults: 500 };
    expect(await search(req)).toMatchObject({ data: { total: 1, truncated: true, coverage: { depthLimited: 1 } } });
    expect(await search({ ...req, query: 'lookup-7' })).toMatchObject({ data: { total: 0, truncated: true } });
    expect(await search({ ...req, allDepths: true })).toMatchObject({ data: { total: 3, truncated: false } });
    const controller = new AbortController();
    controller.abort();
    expect(await search(req, controller.signal)).toMatchObject({ data: { truncated: true, coverage: { cancelled: true, scanned: 0 } } });
    const original = fs.readdir;
    vi.spyOn(fs, 'readdir').mockImplementation((async (path: string, options: any) => {
      if (path === dir) throw new Error('denied');
      return original(path, options);
    }) as typeof fs.readdir);
    expect(await search({ ...req, allDepths: true })).toMatchObject({ data: { total: 2, truncated: true, coverage: { unreadable: 1, skippedPaths: [dir] } } });
  });
  it('explains the 500 cap and retrieves remaining hits on request', async () => {
    for (let i = 0; i < 501; i++) await fs.writeFile(join(root, 'match' + i), '');
    const req = { path: root, query: 'match', maxResults: 500 };
    expect(await search(req)).toMatchObject({ data: { total: 500, truncated: true, coverage: { hitLimit: true } } });
    expect(await search({ ...req, maxResults: 10000 })).toMatchObject({ data: { total: 501, truncated: false } });
  });
});

describe('03 · deletion outcomes', () => {
  it('records the first path on partial failure and does not process the tail', async () => {
    const paths = ['first', 'missing', 'tail'].map(name => join(root, name));
    await fs.writeFile(paths[0], 'data');
    await fs.writeFile(paths[2], 'data');
    const result = await ops.delete([paths[0], paths[0], paths[1], paths[2]], false);
    expect(result.items?.map(item => item.status)).toEqual(['success', 'skipped', 'failed', 'notRun']);
    expect(result).toMatchObject({ ok: false, error: { code: 'ENOENT' } });
    expect(record).toHaveBeenCalledWith({ operation: '永久删除', phase: 'do', paths: [paths[0]] });
    expect(await fs.readFile(paths[2], 'utf8')).toBe('data');
  });
  it('suppresses descendants, and reports rollback separately from failure', async () => {
    const { source, destination } = await fixture();
    trash.mockImplementationOnce(path => fs.rm(path, { recursive: true })).mockRejectedValueOnce(new Error('denied'));
    const result = await ops.delete([source, join(source, 'common.txt'), destination]);
    expect(result.items?.map(i => i.status)).toEqual(['skipped', 'skipped', 'failed']);
    expect(await fs.readFile(join(source, 'common.txt'), 'utf8')).toBe('new');
    expect(record).not.toHaveBeenCalled();
  });
});

it.skipIf(process.platform !== 'win32')('04 · Windows Hidden and System, dot names and directory pruning agree with search', async () => {
  const files = ['normal-file', '.dot-file', 'secret-file', 'system-file', 'both-file'];
  for (const name of files) await fs.writeFile(join(root, name), 'x');
  const dir = join(root, 'hidden-folder');
  await fs.mkdir(dir);
  await fs.writeFile(join(dir, 'nested-file'), 'x');
  for (const name of [files[2], 'hidden-folder']) execFileSync('attrib.exe', ['+H', join(root, name)], { windowsHide: true });
  execFileSync('attrib.exe', ['+S', join(root, files[3])], { windowsHide: true });
  execFileSync('attrib.exe', ['+S', '+H', join(root, files[4])], { windowsHide: true });
  const attrs = execFileSync('attrib.exe', [join(root, files[4])], { windowsHide: true }).toString().split(root)[0];
  expect(attrs).toContain('S');
  expect(attrs).toContain('H');
  const list = await listDir(root);
  if (!list.ok) throw Error(list.error.message);
  const variants: [boolean, boolean, boolean, string[]][] = [
    [false, false, false, [files[0]]], [false, true, false, [files[0], files[1]]],
    [true, false, false, [files[0], files[2], 'hidden-folder']],
    [false, false, true, [files[0], files[3]]], [true, true, true, [...files, 'hidden-folder']],
  ];
  for (const [showHidden, showDotFiles, showSystem, names] of variants) {
    const visibility = { showHidden, showDotFiles, showSystem };
    expect(list.data.entries.filter(e => isVisible(e, visibility)).map(e => e.name).sort()).toEqual(names.sort());
    const found = await search({ path: root, query: 'file', maxResults: 500, visibility });
    if (!found.ok) throw Error(found.error.message);
    expect(found.data.entries.map(e => e.name).sort()).toEqual([...names.filter(n => n !== 'hidden-folder'), ...(showHidden ? ['nested-file'] : [])].sort());
  }
});
