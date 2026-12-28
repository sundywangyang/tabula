// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { WindowsTrashProvider } from '../windows';
import { LinuxTrashProvider } from '../linux';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';

describe('03 · Windows Recycle Bin enumeration', () => {
  it.each(['timeout', 'nonzero', 'invalid JSON', 'invalid shape', 'empty output'])('reports %s and supports retry', async test => {
    const enumerate = vi.fn().mockResolvedValue('[]');
    if (test === 'timeout' || test === 'nonzero') {
      enumerate.mockRejectedValueOnce(Object.assign(new Error(test), { code: test === 'timeout' ? 'ETIMEDOUT' : 1 }));
    } else enumerate.mockResolvedValueOnce(test === 'invalid JSON' ? '{' : test === 'invalid shape' ? 'null' : '');
    const provider = new WindowsTrashProvider(enumerate);
    expect(await provider.list()).toMatchObject({ ok: false, error: { message: expect.any(String) } });
    expect(await provider.list()).toEqual({ ok: true, data: { entries: [], total: 0 } });
  });
  it('preserves a nonempty response', async () => {
    const provider = new WindowsTrashProvider(async () => JSON.stringify([{ recyclePath: 'C:\\trash\\sample', size: 8 }]));
    expect(await provider.list()).toMatchObject({ ok: true, data: { total: 1, entries: [{ size: 8 }] } });
  });
});
it.each([true, false])('R06 · refuses to overwrite an existing recovery path (directory=%s)', async directory => {
  const base = join(process.cwd(), 'out', 'test-fixtures');
  await fs.mkdir(base, { recursive: true });
  const root = await fs.mkdtemp(join(base, 'trash-guard-'));
  try {
    const from = join(root, 'sample');
    const to = join(root, 'original');
    await fs.writeFile(from, 'old');
    if (directory) await fs.mkdir(to);
    else await fs.writeFile(to, 'new');
    expect(await new LinuxTrashProvider().restore(from, to)).toMatchObject({ ok: false, error: { code: 'EEXIST' } });
    expect(await fs.readFile(from, 'utf8')).toBe('old');
    expect(directory ? await fs.readdir(to) : await fs.readFile(to, 'utf8')).toEqual(directory ? [] : 'new');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
