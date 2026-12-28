// @vitest-environment node
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { listDir } from '../filesystem';

it('bounds pending stats, preserves readdir order and tolerates a disappearing file', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tabula-stat-'));
  try {
    const empty = await listDir(root);
    expect(empty).toMatchObject({ ok: true, data: { total: 0, entries: [] } });
    await Promise.all(Array.from({ length: 90 }, (_, i) => fs.writeFile(join(root, i + '.txt'), 'data')));
    await fs.mkdir(join(root, 'folder'));
    const names = await fs.readdir(root);
    const stat = fs.stat.bind(fs);
    let active = 0;
    let peak = 0;
    vi.spyOn(fs, 'stat').mockImplementation(async (file) => {
      active++;
      peak = Math.max(peak, active);
      try {
        if (file === join(root, names[0])) await new Promise(resolve => setTimeout(resolve, 10));
        if (file === join(root, '2.txt')) throw new Error('gone');
        return await stat(file);
      } finally { active--; }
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
