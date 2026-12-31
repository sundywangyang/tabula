import { execFile } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type { FileLockInfo, FsError } from '@tabula/bridge';
import { mapError } from './result';

const helper = join(__dirname, 'TabulaFileLocks.exe').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
const run = promisify(execFile);

export function decodeOwners(output: string): FileLockInfo['owners'] {
  const owners = new Map<number, string>();
  for (const line of output.trim().split(/\r?\n/)) {
    const match = /^(\d+):([A-Za-z0-9+/]*={0,2})$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid < 1 || pid > 0xffffffff || owners.has(pid)) continue;
    const name = Buffer.from(match[2], 'base64').toString('utf16le').replace(/[\r\n\t]/g, ' ').trim();
    owners.set(pid, name);
  }
  return Array.from(owners, ([pid, name]) => ({ pid, name }));
}

// Best effort only. Never replace the filesystem error, elevate privileges,
// close handles or launch a shell. The path is a single argument.
export async function fileLocks(path: string): Promise<FileLockInfo | undefined> {
  if (process.platform !== 'win32' || typeof path !== 'string' || !isAbsolute(path)) return;
  try {
    const { stdout } = await run(helper, [path], { windowsHide: true, timeout: 3000, maxBuffer: 1024 * 1024, encoding: 'utf8' });
    const owners = decodeOwners(stdout);
    if (owners.length) return { path, owners };
  } catch { /* Helper missing, timed out, or Restart Manager unavailable. */ }
}

export async function operationError(cause: unknown): Promise<{ ok: false; error: FsError }> {
  const path = (cause as NodeJS.ErrnoException)?.path;
  const result = mapError(cause, path);
  // Internal EBUSY guards (e.g. a stale merge preview) have no OS path.
  if (path && ['EBUSY', 'EPERM', 'EACCES'].includes(result.error.code)) {
    const lock = await fileLocks(path);
    if (lock) result.error.lock = lock;
  }
  return result;
}
