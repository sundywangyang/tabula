import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { extname, join, toNamespacedPath } from 'node:path';
import type { FsEntry } from '@tabula/bridge';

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
// a one-shot reader once the cost of that array exceeds the process overhead.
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

// WindowsDirectoryFlags writes the name followed by 54 bytes. Using a map
// of offsets lets us decode directly into the final entry in readdir order.
const statBytes = 54;
type DirectoryMetadata = {
  flags: Map<string, Flags>;
  hasFile?: (name: string) => boolean;
  localFile?: (name: string, path: string) => FsEntry | undefined;
};

export function decodeListing(output: Buffer): DirectoryMetadata {
  const offsets = new Map<string, number>();
  let pos = 0;
  while (true) {
    const length = output.readUInt16LE(pos);
    pos += 2;
    if (!length) break;
    if (length % 2 || length > 510 || pos + length + statBytes > output.length) throw new Error('Invalid file metadata');
    const name = output.toString('utf16le', pos, pos + length);
    if (offsets.has(name)) throw new Error('Duplicate file metadata');
    pos += length;
    const mode = output.readUInt16LE(pos);
    if (mode !== 0o100666 && mode !== 0o100444) throw new Error('Invalid file mode');
    offsets.set(name, pos);
    pos += statBytes;
  }
  const flags = decodeDirectoryFlags(output.toString('ascii', pos));
  for (const name of flags.keys()) if (offsets.has(name)) throw new Error('Conflicting file metadata');
  return {
    flags,
    hasFile: name => offsets.has(name),
    localFile(name, path) {
      const offset = offsets.get(name);
      if (offset === undefined) return;
      const ctime = output.readDoubleLE(offset + 46);
      return {
        name, path, isDirectory: false, isFile: true, isSymlink: false,
        mode: output.readUInt16LE(offset), size: output.readDoubleLE(offset + 14),
        birthtime: output.readDoubleLE(offset + 22), atime: output.readDoubleLE(offset + 30),
        mtime: output.readDoubleLE(offset + 38), ctime, ext: extname(name).toLowerCase(),
        fileId: `${output.readUInt32LE(offset + 2)}:${output.readDoubleLE(offset + 6)}:${ctime}`,
      };
    },
  };
}

function windows(): typeof import('fswin') {
  return require('fswin');
}

export async function listingMetadata(path: string, count: number, signal?: AbortSignal, foldersOnly = false): Promise<DirectoryMetadata> {
  if (process.platform === 'win32' && count >= largeDirectory && existsSync(helper)) {
    const pattern = toNamespacedPath(join(path, '*'));
    try {
      const args = foldersOnly ? [pattern] : [pattern, '--metadata'];
      const { stdout } = await runReader(helper, args, {
        signal, windowsHide: true, timeout: 15000, maxBuffer: 32 * 1024 * 1024, encoding: 'buffer',
      });
      return foldersOnly ? { flags: decodeDirectoryFlags(stdout.toString('ascii')) } : decodeListing(stdout);
    } catch {
      // Never let a failed or truncated native query bypass cloud-file detection.
      signal?.throwIfAborted();
    }
  }
  return { flags: await directoryFlags(path) };
}

export async function directoryFlags(path: string) {
  const result = new Map<string, Flags>();
  if (process.platform === 'win32') {
    const pattern = toNamespacedPath(join(path, '*'));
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
