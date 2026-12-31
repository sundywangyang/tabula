import { uiText } from '@tabula/core/locale';
import { spawn } from 'node:child_process';

// Keep a reader only across a short burst of focus/paste events. Every request
// performs a new native read, including the sequence check. No data is cached.
const idleMs = 300;
const timeoutMs = 15_000;
const maxResponse = 64 * 1024 * 1024;

type Pending = {
  resolve: (lines: string[]) => void;
  reject: (error: Error) => void;
  chunks: string[];
  size: number;
  tail: string;
};

function openReader(exe: string, closed: () => void) {
  const child = spawn(exe, [], { windowsHide: true });
  let pending: Pending | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  let errorText = '';

  function stop(error?: Error) {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    closed();
    if (error) child.kill();
    else child.stdin.end(); // EOF also terminates the reader if the parent exits.
    pending?.reject(error ?? new Error(errorText.trim() || uiText('系统剪贴板读取中断')));
    pending = undefined;
  }

  child.once('error', stop);
  child.stdin.once('error', stop);
  child.stdout.once('error', stop);
  child.stderr.once('error', stop);
  child.once('close', () => stop());
  child.stderr.setEncoding('utf8').on('data', (s: string) => { if (errorText.length < 4096) errorText += s; });
  child.stdout.setEncoding('utf8').on('data', (s: string) => {
    if (!pending) return;
    pending.size += s.length;
    if (pending.size > maxResponse) return stop(new Error(uiText('系统剪贴板数据过大')));
    // Only one request can be in flight. A dot cannot appear in any base64 path.
    pending.chunks.push(s);
    pending.tail = (pending.tail + s.slice(-4)).slice(-4);
    if (!pending.tail.endsWith('\n.\r\n') && !pending.tail.endsWith('\n.\n')) return;
    clearTimeout(timer);
    const lines = pending.chunks.join('').trimEnd().split(/\r?\n/);
    lines.pop();
    pending.resolve(lines);
    pending = undefined;
    timer = setTimeout(stop, idleMs);
  });

  return () => new Promise<string[]>((resolve, reject) => {
    clearTimeout(timer);
    pending = { resolve, reject, chunks: [], size: 0, tail: '' };
    timer = setTimeout(() => stop(new Error(uiText('访问系统剪贴板超时'))), timeoutMs);
    child.stdin.write('read-next\n');
  });
}

/** Serialize reads from all windows so each gets its own complete reply. */
export function createClipboardReader(exe: string) {
  let read: ReturnType<typeof openReader> | undefined;
  let ready = Promise.resolve();
  return () => {
    const result = ready.then(() => {
      read ??= openReader(exe, () => { read = undefined; });
      return read();
    });
    ready = result.then(() => {}, () => {});
    return result;
  };
}
