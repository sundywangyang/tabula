// @vitest-environment node
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClipboardReader } from '../clipboard-reader';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));

function processStub() {
  const stdin = Object.assign(new EventEmitter(), { write: vi.fn(), end: vi.fn() });
  return Object.assign(new EventEmitter(), {
    stdin, stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  spawn.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

it('serializes simultaneous windows, rereads native data and closes an idle pipe', async () => {
  const child = processStub(), next = processStub();
  spawn.mockReturnValueOnce(child).mockReturnValueOnce(next);
  const read = createClipboardReader('reader.exe');
  const a = read(), b = read();
  await vi.advanceTimersByTimeAsync(0);
  expect(spawn).toHaveBeenCalledWith('reader.exe', [], { windowsHide: true });
  expect(child.stdin.write).toHaveBeenCalledExactlyOnceWith('read-next\n');
  const name = Buffer.from('D:/文档 🐣.txt', 'utf16le').toString('base64');
  child.stdout.write('1\r\ncut\r\n' + name.slice(0, 4));
  child.stdout.write(name.slice(4) + '\r\n.\r');
  expect(child.stdin.write).toHaveBeenCalledTimes(1);
  child.stdout.write('\n');
  expect(await a).toEqual(['1', 'cut', name]);
  await vi.advanceTimersByTimeAsync(0);
  expect(child.stdin.write).toHaveBeenCalledTimes(2);
  child.stdout.write('2\ncopy\n.\n');
  expect(await b).toEqual(['2', 'copy']);
  await vi.advanceTimersByTimeAsync(180);
  const c = read();
  await vi.advanceTimersByTimeAsync(0);
  expect(child.stdin.write).toHaveBeenCalledTimes(3);
  child.stdout.write('3\ncopy\n' + name + '\n.\n');
  expect(await c).toEqual(['3', 'copy', name]);
  expect(spawn).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(299);
  expect(child.stdin.end).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(child.stdin.end).toHaveBeenCalledOnce();
  const d = read();
  await vi.advanceTimersByTimeAsync(0);
  child.emit('close', 0);
  next.stdout.write('4\ncopy\n.\n');
  expect(await d).toEqual(['4', 'copy']);
  expect(spawn).toHaveBeenCalledTimes(2);
  await vi.runAllTimersAsync();
  expect(next.stdin.end).toHaveBeenCalledOnce();
});

it('reports incomplete replies and timeouts, then recovers without reusing stale output', async () => {
  const first = processStub(), stalled = processStub(), fresh = processStub();
  spawn.mockReturnValueOnce(first).mockReturnValueOnce(stalled).mockReturnValueOnce(fresh);
  const read = createClipboardReader('reader.exe');
  const failure = expect(read()).rejects.toThrow('changed');
  await vi.advanceTimersByTimeAsync(0);
  first.stdout.write('14\ncut\n');
  first.stderr.write('changed\n');
  first.emit('close', 1);
  await failure;
  const timeout = expect(read()).rejects.toThrow('超时');
  const result = read();
  await vi.advanceTimersByTimeAsync(15000);
  await timeout;
  expect(stalled.kill).toHaveBeenCalledOnce();
  stalled.emit('close', 1);
  fresh.stdout.write('15\ncopy\n.\n');
  expect(await result).toEqual(['15', 'copy']);
  await vi.runAllTimersAsync();
  expect(fresh.stdin.end).toHaveBeenCalledOnce();
});
