import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { WindowsTrashProvider } from '../windows';
import { readTrashBatches } from '../windows-list';

// A real pipe exercises UTF-8 decoding, process exit and stdout beyond execFile's
// 1 MiB default without depending on Windows or reading the user's Recycle Bin.
function run(source: string, idleMs?: number) {
  const child = spawn(process.execPath, ['-e', source], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  return readTrashBatches(child, idleMs);
}

describe('Windows Recycle Bin stream', () => {
  it('reads every item across large batches, split UTF-8 characters and a single-item tail', async () => {
    const provider = new WindowsTrashProvider(() => run(`
      const name = '项目😀.txt';
      let bytes = 0;
      for (let i = 0; i <= 8192; i += 128) {
        const items = Array.from({ length: i === 8192 ? 1 : 128 }, (_, j) => ({
          recyclePath: 'D:\\\\$Recycle.Bin\\\\$R' + (i + j),
          name, originalDir: 'D:\\\\含 空格\\\\' + '备份'.repeat(10),
          size: i + j, deletedTime: 1712345678000, isDir: false,
        }));
        const data = Buffer.from(JSON.stringify(items) + '\\r\\n');
        bytes += data.length;
        const cut = data.indexOf('😀') + 1;
        process.stdout.write(data.subarray(0, cut));
        process.stdout.write(data.subarray(cut));
      }
      if (bytes <= 1024 * 1024) process.exitCode = 1;
      console.log('END');
    `));
    const result = await provider.list();
    if (!result.ok) throw new Error(result.error.message);
    expect(result.data.total).toBe(8193);
    expect(new Set(result.data.entries.map(x => x.itemPath)).size).toBe(8193);
    expect(result.data.entries[8192]).toEqual({
      name: '项目😀.txt', originalPath: 'D:\\含 空格\\' + '备份'.repeat(10) + '\\项目😀.txt',
      itemPath: 'D:\\$Recycle.Bin\\$R8192', deletedTime: 1712345678000, size: 8192, isDirectory: false,
    });
  });

  it.each([
    ['missing end marker', ''],
    ['corrupt second batch', "console.log('[{'); console.log('END')"],
    ['failed process after completion', "console.log('END');process.exitCode=1"],
    ['unexpected trailing data', "console.log('END');console.log('[]')"],
  ])('discards partial output on %s and allows an empty successful retry', async (_, tail) => {
    let attempt = 0;
    const provider = new WindowsTrashProvider(() => run(attempt++ === 0
      ? "console.log(JSON.stringify([{recyclePath:'sample'}]));" + tail
      : "console.log('END')"));
    expect(await provider.list()).toMatchObject({ ok: false });
    expect(await provider.list()).toEqual({ ok: true, data: { entries: [], total: 0 } });
  });

  it('reads the Shell again on refresh without keeping a cached snapshot', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce(JSON.stringify([{ recyclePath: 'old', name: 'before' }]))
      .mockResolvedValueOnce(JSON.stringify([{ recyclePath: 'new', name: 'after' }]));
    const fallback = vi.fn().mockResolvedValue('[]');
    const bin = new WindowsTrashProvider(read, fallback);
    expect(await bin.list()).toMatchObject({ ok: true, data: { entries: [{ itemPath: 'old' }] } });
    expect(await bin.list()).toMatchObject({ ok: true, data: { entries: [{ itemPath: 'new' }] } });
    expect(read).toHaveBeenCalledTimes(2);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('accepts an empty completed native scan without a second process', async () => {
    const fallback = vi.fn().mockResolvedValue('[]');
    const bin = new WindowsTrashProvider(() => run("console.log('END')"), fallback);
    expect(await bin.list()).toEqual({ ok: true, data: { entries: [], total: 0 } });
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each(['missing', 'truncated', 'bad JSON'])('starts an independent fallback after %s native output', async mode => {
    const native = async function* () {
      if (mode === 'missing') throw Object.assign(new Error('unavailable'), { code: 'ENOENT' });
      yield JSON.stringify([{ recyclePath: 'discard me' }]);
      if (mode === 'bad JSON') yield '{';
      else throw new Error('interrupted');
    };
    const fallback = vi.fn().mockResolvedValue(JSON.stringify([{ recyclePath: 'complete' }]));
    const bin = new WindowsTrashProvider(native, fallback);
    expect(await bin.list()).toMatchObject({ ok: true, data: { total: 1, entries: [{ itemPath: 'complete' }] } });
    expect(fallback).toHaveBeenCalledOnce();
  });

  it('reports a failure if both readers fail and starts with the primary reader on retry', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce('[]');
    const fallback = vi.fn().mockRejectedValue(new Error('second failure'));
    const bin = new WindowsTrashProvider(read, fallback);
    expect(await bin.list()).toMatchObject({ ok: false, error: { message: 'second failure' } });
    expect(await bin.list()).toMatchObject({ ok: true, data: { total: 0 } });
    expect(fallback).toHaveBeenCalledOnce();
  });

  it('terminates a stalled reader without reporting an empty bin', async () => {
    const provider = new WindowsTrashProvider(() => run('setInterval(() => {}, 1000)', 120));
    expect(await provider.list()).toMatchObject({ ok: false, error: { message: expect.stringContaining('超时') } });
  });

  it('handles a missing process without an unhandled rejection', async () => {
    const provider = new WindowsTrashProvider(() => readTrashBatches(
      spawn('tabula-nonexistent-test-command', [], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }),
    ));
    expect(await provider.list()).toMatchObject({ ok: false, error: { code: 'ENOENT' } });
  });
});
