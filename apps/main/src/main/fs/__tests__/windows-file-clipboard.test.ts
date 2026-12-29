// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { readWindowsFileClipboard, writeWindowsFileClipboard, clearWindowsFileClipboard } from '../windows-file-clipboard';

const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile }));

const reply = vi.fn<(input: string) => string>();
beforeEach(() => {
  reply.mockReset();
  execFile.mockReset().mockImplementation((_exe, _args, _opts, callback: (err: null, out: string, stderr: string) => void) => ({
    stdin: {
      on() {},
      end(input: string) { callback(null, reply(input), ''); },
    },
  }));
});

it('keeps Unicode and special characters off the command line and round trips a cut selection', async () => {
  const paths = [resolve('目录 $[1] 🐣'), resolve("a 'b'.txt")];
  const encoded = paths.map(path => Buffer.from(path, 'utf16le').toString('base64'));
  reply.mockReturnValueOnce('4294967295\r\n').mockReturnValueOnce(['4294967295', 'cut', ...encoded, ''].join('\r\n'));
  const cut = await writeWindowsFileClipboard(paths, 'cut');
  expect(cut).toEqual({ paths, mode: 'cut', sequence: 4294967295 });
  expect(reply).toHaveBeenCalledWith(['cut', ...encoded, ''].join('\n'));
  const [exe, args] = execFile.mock.calls[0];
  for (const path of paths) expect([exe, ...args].join(' ')).not.toContain(path);
  expect(await readWindowsFileClipboard()).toEqual(cut);
  expect(reply).toHaveBeenLastCalledWith('read\n');
});

it('distinguishes empty, changed and cleared clipboards and rejects malformed replies', async () => {
  reply.mockReturnValueOnce('7\r\ncopy\r\n').mockReturnValueOnce('0\r\n')
    .mockReturnValueOnce('1\r\n').mockReturnValueOnce('invalid\ncopy\n');
  expect(await readWindowsFileClipboard()).toEqual({ sequence: 7, paths: [], mode: 'copy' });
  expect(await clearWindowsFileClipboard(6)).toBe(false);
  expect(reply).toHaveBeenLastCalledWith('clear\n6\n');
  expect(await clearWindowsFileClipboard(7)).toBe(true);
  await expect(readWindowsFileClipboard()).rejects.toThrow();
  await expect(clearWindowsFileClipboard(-1)).rejects.toThrow();
  await expect(writeWindowsFileClipboard(['relative.txt'], 'copy')).rejects.toThrow();
  expect(execFile).toHaveBeenCalledTimes(4);
});
