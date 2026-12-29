import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { join, toNamespacedPath } from 'node:path';

type Flags = { isHidden?: true; isSystem?: true; cloudState?: 'local' | 'online'; size?: number; mtime?: number };
type Raw = { IS_HIDDEN: boolean; IS_SYSTEM: boolean; IS_RECALL_ON_OPEN?: boolean; IS_OFFLINE?: boolean;
  IS_RECALL_ON_DATA_ACCESS?: boolean; IS_PINNED?: boolean; IS_UNPINNED?: boolean; REPARSE_POINT_TAG?: string | number };
export function flags(raw: Raw | null): Flags {
  const result: Flags = {};
  if (raw?.IS_HIDDEN) result.isHidden = true;
  if (raw?.IS_SYSTEM) result.isSystem = true;
  if (raw?.IS_OFFLINE || raw?.IS_RECALL_ON_DATA_ACCESS || raw?.IS_RECALL_ON_OPEN) result.cloudState = 'online';
  else if (raw?.IS_PINNED || raw?.IS_UNPINNED || String(raw?.REPARSE_POINT_TAG).startsWith('CLOUD')) result.cloudState = 'local';
  return result;
}

// The native binding creates several date and metadata objects per file. Use
// sparse results once the cost of that array exceeds a one-shot reader.
const largeDirectory = 4096;
const helper = join(__dirname, 'TabulaAttributes.exe').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

export function decodeDirectoryFlags(output: string) {
  const rows = output.trimEnd().split(/\r?\n/);
  if (rows.pop() !== '.') throw new Error('Incomplete directory attributes');
  const result = new Map<string, Flags>();
  for (const row of rows) {
    const fields = row.split(':');
    const code = Number(fields[0]);
    const online = (code & 4) !== 0;
    if (!Number.isInteger(code) || code < 1 || code > 11 || fields.length !== (online ? 4 : 2))
      throw new Error('Invalid directory attributes');
    const name = Buffer.from(fields.at(-1)!, 'base64').toString('utf16le');
    if (!name || result.has(name)) throw new Error('Invalid attribute name');
    const state: Flags = {};
    if (code & 1) state.isHidden = true;
    if (code & 2) state.isSystem = true;
    if (online) {
      state.cloudState = 'online';
      state.size = Number(fields[1]);
      state.mtime = Number(fields[2]);
      if (!Number.isFinite(state.size) || !Number.isFinite(state.mtime)) throw new Error('Invalid cloud metadata');
    } else if (code & 8) state.cloudState = 'local';
    result.set(name, state);
  }
  return result;
}

const runReader = promisify(execFile);

function windows(): typeof import('fswin') {
  return require('fswin');
}
export async function directoryFlags(path: string, count = 0, signal?: AbortSignal) {
  const result = new Map<string, Flags>();
  if (process.platform === 'win32') {
    const pattern = toNamespacedPath(join(path, '*'));
    if (count >= largeDirectory && existsSync(helper)) {
      try {
        const { stdout } = await runReader(helper, [pattern], {
          signal, windowsHide: true, timeout: 15000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8',
        });
        return decodeDirectoryFlags(stdout);
      } catch {
        // Unsupported filesystems and incomplete responses use the original
        // enumeration. Never treat missing metadata as permission to hydrate.
        signal?.throwIfAborted();
      }
    }
    for (const item of await windows().findAsync(pattern)) {
      const state = flags(item);
      if (state.cloudState === 'online') {
        state.size = item.SIZE;
        state.mtime = item.LAST_WRITE_TIME.getTime();
      }
      if (state.isHidden || state.isSystem || state.cloudState) result.set(item.LONG_NAME, state);
    }
  }
  return result;
}

export async function fileFlags(path: string): Promise<Flags> {
  return process.platform === 'win32' ? flags(await windows().getAttributesAsync(toNamespacedPath(path))) : {};
}
