// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';
import { UndoManager } from '../../undo/undo-manager';
import { FileOperations } from '../operations';
import { TransferJobs } from '../transfer-jobs';
import { decodeOwners, operationError } from '../file-locks';

const run = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: run }));
const encoded = (name: string) => Buffer.from(name, 'utf16le').toString('base64');
const path = resolve('测试 & sample.txt');
const cause = { code: 'EBUSY', path, message: 'locked' };

afterEach(() => { run.mockReset(); });

it('keeps Unicode names, removes duplicate process IDs and ignores invalid records', () => {
  const rows = ['0:', '1:' + encoded('文档 编辑器'), '1:', 'bad', '4294967296:', '22:', 'xyz:AAAA'];
  expect(decodeOwners(rows.join('\r\n'))).toEqual([{ pid: 1, name: '文档 编辑器' }, { pid: 22, name: '' }]);
});

it('never diagnoses a stale preview, unrelated error or relative path as a file lock', async () => {
  await operationError({ code: 'EBUSY', message: 'changed' });
  await operationError({ ...cause, code: 'ENOENT' });
  await operationError({ ...cause, path: 'relative.txt' });
  expect(run).not.toHaveBeenCalled();
});

it.runIf(process.platform === 'win32')('uses one path argument and preserves the original failure if the query fails', async () => {
  run.mockImplementationOnce((_exe, _paths, _opts, done) => done(null, { stdout: '45:' + encoded('Office') }));
  const res = await operationError(cause);
  expect(run).toHaveBeenCalledWith(expect.stringMatching(/TabulaFileLocks\.exe$/), [path],
    expect.objectContaining({ windowsHide: true, timeout: 3000 }), expect.any(Function));
  expect(res.error).toEqual({ ...cause, lock: { path, owners: [{ pid: 45, name: 'Office' }] } });
  run.mockImplementationOnce((_exe, _paths, _opts, done) => done(Error('timeout')));
  expect((await operationError(cause)).error).toEqual(cause);
  run.mockImplementationOnce((_exe, _paths, _opts, done) => done(null, { stdout: '' }));
  expect((await operationError(cause)).error).toEqual(cause);
});

it.runIf(process.platform === 'win32')('diagnoses shell failures and the actual overwrite target without saving PIDs to the journal', async () => {
  const base = resolve('out', 'test-fixtures');
  await fs.mkdir(base, { recursive: true });
  const root = await fs.mkdtemp(join(base, 'file-locks-'));
  const source = join(root, 'test.txt');
  const destination = join(root, 'to');
  const target = join(destination, 'test.txt');
  const journal = join(root, 'journal');
  const ops = new FileOperations(join(root, 'backups'), async () => { throw Error('shell failed'); }, new UndoManager());
  const owners = [{ pid: 45, name: 'Office' }];
  run.mockImplementation((_exe, _paths, _opts, done) => done(null, { stdout: '45:' + encoded('Office') }));
  try {
    await fs.mkdir(destination);
    await fs.writeFile(source, 'replacement');
    await fs.writeFile(target, 'original');
    expect(await ops.delete([source], true)).toMatchObject({
      ok: false, items: [{ status: 'failed', lock: { path: source, owners }, reason: 'shell failed' }],
    });
    const rename = fs.rename;
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (from === target) throw Object.assign(Error('busy'), { code: 'EBUSY', path: target });
      return rename(from, to);
    });
    const jobs = new TransferJobs(ops, () => {}, undefined, journal);
    const job = jobs.start('copy', { sources: [source], destination, overwrite: true });
    expect(await job.result).toMatchObject({ ok: false, error: { lock: { path: target, owners } } });
    expect(jobs.list()[0]).toMatchObject({ status: 'failed', failures: [{ path: target }], lock: { path: target, owners } });
    expect(await fs.readFile(join(journal, job.id + '.jsonl'), 'utf8')).not.toContain('Office');
    expect(await fs.readFile(target, 'utf8')).toBe('original');
    spy.mockRestore();
    const retry = jobs.retry(job.id);
    await jobs.waitForIdle();
    const completed = jobs.list().find(j => j.id === retry);
    expect(completed?.status).toBe('completed');
    expect(completed?.lock).toBeUndefined();
    expect(await fs.readFile(target, 'utf8')).toBe('replacement');
  } finally {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
});
