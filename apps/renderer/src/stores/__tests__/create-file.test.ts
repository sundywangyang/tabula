import { beforeEach, expect, it, vi } from 'vitest';
import { useFileStore } from '../file-store';
import { seedFiles } from './file-fixtures';

beforeEach(async () => {
  await seedFiles();
  await useFileStore.getState().loadDir('p', 'C:\\initial');
});

it('reports a late create conflict and never requests replacement', async () => {
  const create = vi.fn(async () => ({ ok: false, error: { code: 'EEXIST', message: 'already exists' } }));
  const write = vi.fn();
  Object.assign(window.tabula.fs, { createFile: create, writeFile: write });
  const result = await useFileStore.getState().createFile('p', 'new.txt');
  expect(create).toHaveBeenCalledWith('C:\\initial\\new.txt');
  expect(write).not.toHaveBeenCalled();
  expect(result).toEqual({ ok: false, error: '已存在同名项: new.txt' });
  expect(useFileStore.getState().toasts.at(-1)).toMatchObject({ kind: 'error', message: expect.stringContaining('同名') });
});

it.each(['stat', 'createFile'])('preserves the permission error from %s', async stage => {
  const denied = { ok: false as const, error: { code: 'EACCES' as const, message: '拒绝访问该目录' } };
  if (stage === 'stat') vi.mocked(window.tabula.fs.stat).mockResolvedValueOnce(denied);
  const create = vi.fn(async () => denied);
  window.tabula.fs.createFile = create;
  expect(await useFileStore.getState().createFile('p', 'new.txt')).toEqual({ ok: false, error: denied.error.message });
  expect(create).toHaveBeenCalledTimes(stage === 'stat' ? 0 : 1);
  expect(useFileStore.getState().toasts.at(-1)?.message).toContain(denied.error.message);
});
