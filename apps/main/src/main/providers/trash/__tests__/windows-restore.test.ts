// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { decodeShellRestore, restoreWindowsItem } from '../windows-operations';

describe('02 · Windows Shell completion protocol', () => {
  it('returns the actual destination with the exact literal name', () => {
    const path = "C:\\原 目录\\$R资料 一'二.txt";
    expect(decodeShellRestore(JSON.stringify({ restoredPath: path }))).toBe(path);
  });

  it.each(['{}', 'null', '{"restoredPath":""}', 'incomplete'])('rejects missing or malformed results %s', stdout => {
    expect(() => decodeShellRestore(stdout)).toThrow();
  });

  it.each([
    ['800704C7', 'ABORT_ERR'], ['80004004', 'ABORT_ERR'], ['80270000', 'ABORT_ERR'],
    ['80070005', 'EACCES'], ['800700B7', 'EEXIST'], ['8007000D', 'UNKNOWN'],
  ])('maps HRESULT %s to %s', (error, code) => {
    expect(() => decodeShellRestore(JSON.stringify({ error }))).toThrow(expect.objectContaining({ code }));
  });
});

describe.runIf(process.platform === 'win32')('02 · Windows restore on a private directory', () => {
  let dir: string;
  let source: string;
  let original: string;
  const move = vi.fn(async (from: string, to: string) => {
    await rename(from, to);
    return to;
  });
  beforeEach(async () => {
    move.mockClear();
    const base = resolve('out/test-fixtures');
    await mkdir(base, { recursive: true });
    dir = await mkdtemp(join(base, 'restore-'));
    source = join(dir, '$Rsample.txt');
    original = join(dir, '报告.txt');
    await writeFile(source, 'trashed');
  });
  afterEach(async () => { await rm(dir, { force: true, recursive: true }); });

  it.each([false, true])('keeps both items when a file or directory occupies the original path (folder=%s)', async folder => {
    if (folder) await mkdir(original);
    else await writeFile(original, 'existing');
    const current = folder ? join(original, 'note.txt') : original;
    if (folder) await writeFile(current, 'existing');
    expect(await restoreWindowsItem(source, original, move)).toMatchObject({ ok: false, error: { code: 'EEXIST' } });
    expect(move).not.toHaveBeenCalled();
    expect(await readFile(current, 'utf8')).toBe('existing');
    expect(await readFile(source, 'utf8')).toBe('trashed');
    await rename(original, original + '.kept');
    expect(await restoreWindowsItem(source, original, move)).toEqual({ ok: true, data: { restoredPath: original } });
    expect(await readFile(original, 'utf8')).toBe('trashed');
  });

  it('never creates a missing parent and can retry after it is recreated', async () => {
    const target = join(dir, 'missing', '测试.txt');
    expect(await restoreWindowsItem(source, target, move)).toMatchObject({ ok: false, error: { code: 'ENOENT' } });
    expect(move).not.toHaveBeenCalled();
    expect(await readFile(source, 'utf8')).toBe('trashed');
    await mkdir(join(dir, 'missing'));
    expect(await restoreWindowsItem(source, target, move)).toMatchObject({ ok: true, data: { restoredPath: target } });
  });

  it.each([undefined, 'relative.txt'])('refuses unverified original paths (%s)', async target => {
    expect(await restoreWindowsItem(source, target, move)).toMatchObject({ ok: false });
    expect(move).not.toHaveBeenCalled();
    expect(await readFile(source, 'utf8')).toBe('trashed');
  });

  it.each([['800704C7', 'ABORT_ERR'], ['80070005', 'EACCES'], ['8007000D', 'UNKNOWN']])(
    'leaves the item intact on cancellation, denial or a stale Shell target (%s)', async (error, code) => {
      const abort = async () => decodeShellRestore(JSON.stringify({ error }));
      expect(await restoreWindowsItem(source, original, abort)).toMatchObject({ ok: false, error: { code } });
      expect(await readFile(source, 'utf8')).toBe('trashed');
      await expect(readFile(original)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await restoreWindowsItem(source, original, move)).toMatchObject({ ok: true });
    });

  it('rejects an acknowledged command if the source remains', async () => {
    expect(await restoreWindowsItem(source, original, async () => original)).toMatchObject({ ok: false });
    expect(await readFile(source, 'utf8')).toBe('trashed');
  });

  it('does not accept an unrelated replacement at the reported destination', async () => {
    const result = await restoreWindowsItem(source, original, async () => {
      await rename(source, join(dir, 'elsewhere'));
      await writeFile(original, 'other');
      return original;
    });
    expect(result).toMatchObject({ ok: false, error: { message: expect.stringContaining('文件标识') } });
    expect(await readFile(original, 'utf8')).toBe('other');
  });

  it('verifies the actual sibling returned by the Shell in a naming race', async () => {
    const sibling = join(dir, '报告 (2).txt');
    const result = await restoreWindowsItem(source, original, async () => {
      await writeFile(original, 'racing owner');
      await rename(source, sibling);
      return sibling;
    });
    expect(result).toEqual({ ok: true, data: { restoredPath: sibling } });
    expect(await readFile(original, 'utf8')).toBe('racing owner');
    expect(await readFile(sibling, 'utf8')).toBe('trashed');
  });
});
