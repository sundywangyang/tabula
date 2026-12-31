import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, type Dirent } from 'node:fs';
import { promisify } from 'node:util';
import { join, toNamespacedPath } from 'node:path';
import { fileRecordSize, readLocalFile, type FsEntry } from '@tabula/bridge';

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
const maxOutput = 32 * 1024 * 1024;
type NameOrder = readonly { name: string }[];

// Bound the allocation for both layouts and tolerate a burst of new files.
// The size is only a hint. Always read through the terminator and process exit.
async function readRecords(pattern: string, format: '--metadata' | '--files', estimate: number, signal?: AbortSignal) {
  const expected = estimate + 64 * 1024;
  const reader = spawn(helper, [pattern, format], {
    windowsHide: true, signal, timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'],
  });
  let size = 0;
  let buffer: Buffer | undefined;
  let failed = false;
  const fail = () => { failed = true; reader.kill(); };
  reader.stdout.on('error', fail);
  reader.stdout.on('data', (chunk: Buffer) => {
    if (failed) return;
    const end = size + chunk.length;
    if (end > maxOutput) return fail();
    // A race or special file can change the length. The decoder still
    // checks every name, mode and flag independently of the estimate.
    if (!buffer || end > buffer.length) {
      const capacity = buffer ? 2 * buffer.length : expected;
      const next = Buffer.allocUnsafe(Math.min(maxOutput, Math.max(end, capacity)));
      buffer?.copy(next, 0, 0, size);
      buffer = next;
    }
    chunk.copy(buffer, size);
    size = end;
  });
  const [code] = await once(reader, 'close');
  if (code !== 0 || failed || !buffer) throw new Error('Incomplete file metadata');
  return buffer.subarray(0, size);
}

// Keep only a byte estimate for recently confirmed large local listings.
// No inventory or file metadata is reused, even on a watcher refresh.
const recentListings = new Map<string, number>();
function rememberListing(path: string, size: number) {
  recentListings.delete(path);
  if (recentListings.size >= 32) recentListings.delete(recentListings.keys().next().value!);
  recentListings.set(path, size);
}

async function readFileRecords(path: string, pattern: string, order: NameOrder, signal?: AbortSignal) {
  let expected = 5;
  for (const item of order) expected += 2 + item.name.length * 2 + fileRecordSize;
  const buffer = await readRecords(pattern, '--metadata', expected, signal);
  const listing = decodeListing(buffer, order);
  if (listing.records && listing.aligned) rememberListing(path, buffer.length);
  return listing;
}

// --files: contiguous stats, NUL-terminated UTF-16 names, count and "TFL1".
// The helper emits the footer only after a complete enumeration and stat pass.
export function decodeFileRefresh(output: Buffer) {
  const end = output.length - 8;
  if (end < 2 || end % 2 || output.toString('latin1', end + 4) !== 'TFL1') throw new Error('Incomplete file listing');
  const count = output.readUInt32LE(end);
  const size = count * fileRecordSize;
  if (!count || size + 4 * count > end || output.readUInt16LE(end - 2)) throw new Error('Invalid file count');
  const names = output.toString('utf16le', size, end - 2).split('\0');
  if (names.length !== count) throw new Error('Invalid file names');
  // Strictly increasing names are unique. Windows collation can differ from
  // JS ordering, so use an exact set whenever the ordering cannot prove it.
  let increasing = true;
  for (let i = 0; i < count; i++) {
    const name = names[i];
    if (increasing && i && name <= names[i - 1]) increasing = false;
    const mode = output.readUInt16LE(i * fileRecordSize);
    if (!name || name.length > 255 || name === '.' || name === '..' || /[\\/:]/.test(name) ||
        (mode !== 0o100666 && mode !== 0o100444)) throw new Error('Invalid file metadata');
  }
  if (!increasing && new Set(names).size !== count) throw new Error('Duplicate file name');
  const records = new ArrayBuffer(size);
  output.copy(Buffer.from(records), 0, 0, size);
  return { names, records };
}

export async function refreshLocalFiles(path: string, signal?: AbortSignal) {
  const estimate = recentListings.get(path);
  if (!estimate) return;
  try {
    const buffer = await readRecords(toNamespacedPath(join(path, '*')), '--files', estimate, signal);
    const files = decodeFileRefresh(buffer);
    if (files.names.length >= largeDirectory) {
      rememberListing(path, buffer.length);
      return files;
    }
  } catch {
    // A new folder, cloud file, missing stat or partial response needs readdir.
    signal?.throwIfAborted();
  }
  recentListings.delete(path);
}

function sameName(output: Buffer, start: number, bytes: number, name: string | undefined) {
  if (!name || bytes !== name.length * 2) return false;
  for (let i = 0; i < name.length; i++) {
    if (output.readUInt16LE(start + 2 * i) !== name.charCodeAt(i)) return false;
  }
  return true;
}

// WindowsDirectoryFlags writes a name and a fixed-size record for each
// ordinary file. Mixed listings need random access by name.
type DirectoryMetadata = {
  flags: Map<string, Flags>;
  records?: ArrayBuffer;
  aligned?: boolean;
  localFile?: (name: string, path: string) => FsEntry | undefined;
};

// Track offsets in readdir order until the first mismatched name. Only build
// a name index for different orders, incomplete batches or mixed listings.
export function decodeListing(output: Buffer, order?: NameOrder): DirectoryMetadata {
  const offsets = new Map<string, number>();
  let aligned = order && new Uint32Array(order.length);
  let count = 0;
  function indexByName() {
    if (!aligned || !order) return;
    for (let i = 0; i < count; i++) offsets.set(order[i].name, aligned[i]);
    aligned = undefined;
  }
  let pos = 0;
  while (true) {
    const length = output.readUInt16LE(pos);
    pos += 2;
    if (!length) break;
    if (length % 2 || length > 510 || pos + length + fileRecordSize > output.length) throw new Error('Invalid file metadata');
    const nameStart = pos;
    pos += length;
    const mode = output.readUInt16LE(pos);
    if (mode !== 0o100666 && mode !== 0o100444) throw new Error('Invalid file mode');
    if (aligned && sameName(output, nameStart, length, order?.[count]?.name)) aligned[count] = pos;
    else {
      indexByName();
      const name = output.toString('utf16le', nameStart, pos);
      if (offsets.has(name)) throw new Error('Duplicate file metadata');
      offsets.set(name, pos);
    }
    count++;
    pos += fileRecordSize;
  }
  const flags = decodeDirectoryFlags(output.toString('ascii', pos));
  // readdir defines the inventory for both transports. Files that appeared
  // during the native read do not invalidate the earlier rows. Require an
  // exact name match for every requested file, including when counts differ.
  if (order && !flags.size && count >= order.length) {
    const records = new ArrayBuffer(order.length * fileRecordSize);
    const target = Buffer.from(records);
    let i = 0;
    for (; i < order.length; i++) {
      const offset = aligned ? aligned[i] : offsets.get(order[i].name);
      if (offset === undefined) break;
      output.copy(target, i * fileRecordSize, offset, offset + fileRecordSize);
    }
    if (i === order.length) return { flags, records, aligned: !!aligned && count === order.length };
  }
  indexByName();
  for (const name of flags.keys()) if (offsets.has(name)) throw new Error('Conflicting file metadata');
  const view = new DataView(output.buffer, output.byteOffset, output.length);
  return {
    flags,
    localFile(name, path) {
      const offset = offsets.get(name);
      if (offset === undefined) return;
      return readLocalFile(view, offset, name, path);
    },
  };
}

function windows(): typeof import('fswin') {
  return require('fswin');
}

export async function listingMetadata(path: string, raw: Dirent[], signal?: AbortSignal, foldersOnly = false, compact = false): Promise<DirectoryMetadata> {
  if (process.platform === 'win32' && raw.length >= largeDirectory && existsSync(helper)) {
    const pattern = toNamespacedPath(join(path, '*'));
    try {
      if (!foldersOnly && compact && raw.every(item => item.isFile())) {
        return await readFileRecords(path, pattern, raw, signal);
      }
      const args = foldersOnly ? [pattern] : [pattern, '--metadata'];
      const { stdout } = await runReader(helper, args, {
        signal, windowsHide: true, timeout: 15000, maxBuffer: maxOutput, encoding: 'buffer',
      });
      if (foldersOnly) return { flags: decodeDirectoryFlags(stdout.toString('ascii')) };
      return decodeListing(stdout);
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

// Match WindowsDirectoryFlags.Ordinary and verify the canonical long name.
// Directory aliases, reparse points and incomplete metadata require a full read.
export async function ordinaryWatchFile(path: string, name: string) {
  if (process.platform !== 'win32') return false;
  const found = await windows().findAsync(toNamespacedPath(path));
  const ordinary = 0x80 | 0x20 | 0x01; // NORMAL | ARCHIVE | READONLY
  return found.length === 1 && found[0].LONG_NAME === name &&
    Number.isInteger(found[0].RAW_ATTRIBUTES) && !(found[0].RAW_ATTRIBUTES & ~ordinary);
}

export async function fileFlags(path: string): Promise<Flags> {
  return process.platform === 'win32' ? flags(await windows().getAttributesAsync(toNamespacedPath(path))) : {};
}
