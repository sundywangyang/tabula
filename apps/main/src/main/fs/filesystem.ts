/**
 * 文件系统服务
 *
 * 封装 Node fs/promises,统一返回 Result<T>。
 * 后续可加缓存、权限校验、跨盘移动优化等。
 *
 * 跨平台差异:
 *  - listDrives:走 DriveProvider(Win PowerShell / macOS df+mount / Linux df+findmnt)
 *  - 其他:全平台一致(Node fs API)
 */
import { uiText } from '@tabula/core/locale';
import { randomUUID } from 'node:crypto';
import nodeFs, { promises as fs, statfsSync, type Stats } from 'node:fs';
import { join, basename, extname, isAbsolute, sep } from 'node:path';
import type { DriveInfo, FsEntry, ListDirResult, LocalFileTransfer, Result, SearchRequest, SearchResult, SearchHit, SearchCoverage, FileTypeFilter } from '@tabula/bridge';
import { pathKey } from './path-safety';
import { folderShortcut } from './open-path';
import { fileFlags, listingMetadata, ordinaryWatchFile, refreshLocalFiles } from './attributes';
import { isVisible } from '@tabula/core/visibility';
import { getDriveProvider } from '../providers/drive';
export { move } from './move';
export { copy } from './copy';

function mapError(err: unknown, path?: string): { ok: false; error: { code: any; message: string; path?: string } } {
  const e = err as NodeJS.ErrnoException;
  return {
    ok: false,
    error: {
      code: e?.code ?? 'UNKNOWN',
      message: e?.message ?? String(err),
      path,
    },
  };
}

function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

// Keep the number of native stat requests bounded even in very large folders.
const DIRECTORY_STAT_CONCURRENCY = 32;

/** Address dialogs only need to verify that the directory can be opened. */
export async function checkDirectory(path: string, shell?: Pick<Electron.Shell, 'readShortcutLink'>): Promise<Result<string>> {
  try {
    const target = (shell && await folderShortcut(path, shell)) ?? path;
    const dir = await fs.opendir(target);
    await dir.close();
    return ok(target);
  } catch (err) {
    return mapError(err, path);
  }
}

// Only IPC pane listings can consume a lazy sequence. Keep the array contract
// for callers that sort, filter or otherwise retain the results.
type LocalFiles = LocalFileTransfer & { entries: Iterable<{ name: string; path: string }> };

function localListing(path: string, prefix: string, names: string[], records: ArrayBuffer): LocalFiles {
  // Tags and rename tracking only need paths. Build them on demand.
  const entries = {
    *[Symbol.iterator]() {
      for (const name of names) yield { name, path: prefix + name };
    },
  };
  return { path, prefix, total: names.length, entries, names: JSON.stringify(names), records };
}

export function listDir(path: string, signal?: AbortSignal, scope?: 'folders'): Promise<Result<ListDirResult>>;
export function listDir(path: string, signal: AbortSignal, scope: 'folders' | undefined, streamFiles: boolean): Promise<Result<ListDirResult | LocalFiles>>;
export async function listDir(path: string, signal?: AbortSignal, scope?: 'folders', streamFiles = false): Promise<Result<ListDirResult | LocalFiles>> {
  try {
    signal?.throwIfAborted();
    const prefix = isAbsolute(path) ? join(path, sep) : null;
    const compact = streamFiles && !scope && !!prefix;
    if (compact) {
      const files = await refreshLocalFiles(path, signal);
      signal?.throwIfAborted();
      if (files) return ok(localListing(path, prefix, files.names, files.records));
    }
    const raw = await fs.readdir(path, { withFileTypes: true });
    signal?.throwIfAborted();
    // Follow links only when needed to decide whether the target is a directory.
    const entries = scope === 'folders' ? raw.filter(item => item.isDirectory() || item.isSymbolicLink()) : raw;
    if (!entries.length) return ok({ path, entries: [], total: 0 });
    const metadata = await listingMetadata(path, raw, signal, scope === 'folders', compact);
    const attributes = metadata.flags;
    signal?.throwIfAborted();
    // No folder-icon enrichment or link resolution is needed in this case.
    // Avoid retaining an entire second array of metadata during IPC packing.
    if (compact && metadata.records) {
      return ok(localListing(path, prefix, entries.map(item => item.name), metadata.records));
    }
    const items = new Array<FsEntry>(entries.length);
    let next = 0;
    const save = (index: number, full: string, stats?: Stats) => {
      const dirent = entries[index];
      const attrs = attributes.get(dirent.name);
      const directory = stats ? stats.isDirectory() : dirent.isDirectory();
      const item: FsEntry = {
        name: dirent.name,
        path: full,
        isDirectory: directory,
        isFile: stats ? stats.isFile() : dirent.isFile(),
        isSymlink: dirent.isSymbolicLink(),
        size: stats?.size ?? attrs?.size ?? 0,
        mtime: stats?.mtimeMs ?? attrs?.mtime ?? 0,
        atime: stats?.atimeMs ?? 0,
        ctime: stats?.ctimeMs ?? 0,
        birthtime: stats?.birthtimeMs ?? 0,
        ext: directory || dirent.isDirectory() ? '' : extname(dirent.name).toLowerCase(),
        mode: stats?.mode ?? 0,
      };
      if (stats) item.fileId = `${stats.dev}:${stats.ino}:${stats.ctimeMs}`;
      if (attrs) Object.assign(item, attrs);
      items[index] = item;
    };

    // One promise and one callback per worker, independent of directory size.
    // Each dispatched stat owns a single slot until its callback returns.
    const readEntries = () => new Promise<void>((resolve, reject) => {
      let index = -1;
      let full = '';
      function advance(error?: NodeJS.ErrnoException | null, stats?: Stats) {
        try {
          signal?.throwIfAborted();
          // An inaccessible or disappearing file still has a directory entry.
          if (index >= 0) save(index, full, error ? undefined : stats);
          while (next < entries.length) {
            index = next++;
            const name = entries[index].name;
            full = prefix === null ? join(path, name) : prefix + name;
            const local = entries[index].isFile() && metadata.localFile?.(name, full);
            if (local) {
              items[index] = local;
              continue;
            }
            if (attributes.get(name)?.cloudState !== 'online') {
              nodeFs.stat(full, advance);
              return;
            }
            save(index, full);
          }
          resolve();
        } catch (e) { reject(e); }
      }
      advance();
    });
    await Promise.all(Array.from({ length: Math.min(DIRECTORY_STAT_CONCURRENCY, entries.length) }, readEntries));
    signal?.throwIfAborted();
    const listed = scope === 'folders' ? items.filter(item => item.isDirectory) : items;
    return ok({ path, entries: listed, total: listed.length });
  } catch (err) {
    return mapError(err, path) as Result<ListDirResult>;
  }
}

export async function readFile(
  path: string,
  encoding: 'utf-8' | 'binary' = 'utf-8',
): Promise<Result<string | ArrayBuffer>> {
  try {
    if (encoding === 'binary') {
      const buf = await fs.readFile(path);
      // 转成 ArrayBuffer
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      return ok(ab);
    }
    const data = await fs.readFile(path, 'utf-8');
    return ok(data);
  } catch (err) {
    return mapError(err, path);
  }
}

export async function writeFile(path: string, data: string | ArrayBuffer): Promise<Result<void>> {
  try {
    if (typeof data === 'string') {
      await fs.writeFile(path, data, 'utf-8');
    } else {
      await fs.writeFile(path, Buffer.from(data));
    }
    return ok(undefined);
  } catch (err) {
    return mapError(err, path);
  }
}

export async function deletePaths(paths: string[], useTrash = true): Promise<Result<void>> {
  if (useTrash) {
    // Electron shell.trashItem() 跨平台支持 (Win/macOS/Linux)
    const { shell } = await import('electron');
    for (const p of paths) {
      try {
        await shell.trashItem(p);
      } catch (err) {
        return mapError(err, p);
      }
    }
    return ok(undefined);
  }
  for (const p of paths) {
    try {
      const stat = await fs.lstat(p);
      if (stat.isDirectory()) {
        await fs.rm(p, { recursive: true, force: true });
      } else {
        await fs.unlink(p);
      }
    } catch (err) {
      return mapError(err, p);
    }
  }
  return ok(undefined);
}

export async function rename(oldPath: string, newPath: string): Promise<Result<void>> {
  try {
    await fs.rename(oldPath, newPath);
    return ok(undefined);
  } catch (err) {
    return mapError(err, oldPath);
  }
}

export async function mkdir(path: string, name?: string): Promise<Result<string>> {
  try {
    const target = name ? join(path, name) : path;
    await fs.mkdir(target, { recursive: true });
    return ok(target);
  } catch (err) {
    return mapError(err, path);
  }
}

export async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path);
    return true;
  } catch {
    return false;
  }
}

export async function readWatchBatch(folder: string, names: string[]): Promise<FsEntry[] | null> {
  const entries: FsEntry[] = [];
  try {
    for (let i = 0; i < names.length; i += 8) {
      const chunk = await Promise.all(names.slice(i, i + 8).map(async name => {
        const path = join(folder, name);
        if (!await ordinaryWatchFile(path, name)) return null;
        const s = await fs.lstat(path);
        if (!s.isFile() || s.isSymbolicLink() || !s.ino) return null;
        return { path, name, ext: extname(name).toLowerCase(), isFile: true, isDirectory: false, isSymlink: false,
          mode: s.mode, size: s.size, fileId: `${s.dev}:${s.ino}:${s.ctimeMs}`, mtime: s.mtimeMs,
          ctime: s.ctimeMs, birthtime: s.birthtimeMs, atime: s.atimeMs };
      }));
      for (const entry of chunk) {
        if (!entry) return null;
        entries.push(entry);
      }
    }
    return entries;
  } catch { return null; }
}

export async function stat(path: string): Promise<Result<FsEntry>> {
  try {
    const s = await fs.stat(path);
    const ext = s.isDirectory() ? '' : extname(path).toLowerCase();
    return ok({
      ...await fileFlags(path),
      name: basename(path),
      path,
      isDirectory: s.isDirectory(),
      isFile: s.isFile(),
      isSymlink: (await fs.lstat(path)).isSymbolicLink(),
      size: s.size,
      mtime: s.mtimeMs,
      fileId: `${s.dev}:${s.ino}:${s.ctimeMs}`,
      atime: s.atimeMs,
      ctime: s.ctimeMs,
      birthtime: s.birthtimeMs,
      ext,
      // POSIX 模式位(Windows 下 fs.stat 不暴露 mode,Node 返回 0;0o400 测试需要时用 unix 平台)
      mode: s.mode,
    });
  } catch (err) {
    return mapError(err, path);
  }
}

// =================== P5: 驱动器列表 (P7: 委托给 DriveProvider) ===================

/** 列出所有挂载的卷/驱动器 — 实现见 providers/drive/{windows,macos,linux}.ts */
export async function listDrives(): Promise<DriveInfo[]> {
  return getDriveProvider().listDrives();
}

// =================== P4 v1: 递归搜索 ===================

/** 文件类型过滤扩展名映射 */
const FILE_TYPE_EXTENSIONS: Record<Exclude<FileTypeFilter, 'all'>, string[]> = {
  image: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.ico', '.tiff', '.raw', '.heic', '.avif'],
  document: ['.doc', '.docx', '.pdf', '.txt', '.rtf', '.odt', '.xls', '.xlsx', '.ppt', '.pptx', '.md', '.markdown'],
  code: ['.js', '.ts', '.tsx', '.jsx', '.json', '.py', '.rs', '.go', '.java', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.swift', '.kt', '.sql', '.sh', '.bash', '.ps1', '.html', '.css', '.scss', '.less', '.xml', '.yaml', '.yml', '.toml', '.ini', '.cfg'],
  archive: ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.tar.gz', '.tar.bz2'],
};

/**
 * 判断文件是否匹配类型过滤
 */
function matchesFileType(name: string, fileType?: FileTypeFilter): boolean {
  if (!fileType || fileType === 'all') return true;
  const ext = name.substring(name.lastIndexOf('.')).toLowerCase();
  return FILE_TYPE_EXTENSIONS[fileType]?.includes(ext) ?? false;
}

/**
 * 计算匹配分数
 * - 精确匹配(大小写): 1000
 * - 精确匹配(忽略大小写): 500
 * - 前缀匹配: 100
 * - 子串匹配: 50
 * - 模糊匹配(字符顺序): 10
 */
function computeMatchScore(name: string, query: string, lowerQuery: string): { score: number; matchType: SearchHit['matchType'] } | undefined {
  if (name === query) return { score: 1000, matchType: 'exact' };
  const lowerName = name.toLowerCase();
  if (lowerName.length < lowerQuery.length) return;
  if (lowerName === lowerQuery) return { score: 500, matchType: 'exact' };
  if (lowerName.startsWith(lowerQuery)) return { score: 100, matchType: 'prefix' };
  if (lowerName.includes(lowerQuery)) return { score: 50, matchType: 'substring' };

  // 模糊匹配:query 中的字符是否按顺序出现在 name 中
  let qi = 0;
  for (let ni = 0; ni < lowerName.length && qi < lowerQuery.length; ni++) {
    if (lowerName[ni] === lowerQuery[qi]) qi++;
  }
  if (qi === lowerQuery.length) {
    return { score: 10, matchType: 'fuzzy' };
  }

  return undefined;
}

/**
 * 递归搜索目录
 */
interface IndexedName { name: string; directory: boolean; link: boolean; isHidden?: boolean; isSystem?: boolean }
interface SearchFrame { path: string; depth: number; offset: number; entries?: IndexedName[] }
interface SearchCursor {
  key: string; token: string; stacks: SearchFrame[][]; next: number;
  visited: Set<string>; coverage: SearchCoverage;
}
export interface SearchIndex {
  key?: string; created?: number; folders?: Map<string, IndexedName[]>;
  cursor?: SearchCursor;
}

export async function search(req: SearchRequest, signal?: AbortSignal, index?: SearchIndex): Promise<Result<SearchResult>> {
  const startTime = Date.now();
  const { path, query, maxResults, fileType, maxDepth = 3 } = req;

  const invalidNumber = (n: number | undefined) => n !== undefined && (typeof n !== 'number' || !Number.isFinite(n) || n < 0);
  if (typeof path !== 'string' || typeof query !== 'string' || !Number.isInteger(maxResults) || maxResults < 1 || maxResults > 10000 ||
    !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 20 ||
    invalidNumber(req.minSize) || invalidNumber(req.maxSize) || invalidNumber(req.modifiedAfter) || invalidNumber(req.modifiedBefore) ||
    (req.minSize !== undefined && req.maxSize !== undefined && req.minSize > req.maxSize) ||
    (req.modifiedAfter !== undefined && req.modifiedBefore !== undefined && req.modifiedAfter >= req.modifiedBefore)) {
    return mapError(Object.assign(new Error(uiText('搜索条件无效')), { code: 'INVALID_ARGUMENT' }), path);
  }
  if (!query.trim() && (!fileType || fileType === 'all') && req.minSize === undefined && req.maxSize === undefined && req.modifiedAfter === undefined && req.modifiedBefore === undefined) {
    return ok({ entries: [], total: 0, elapsedMs: 0, truncated: false });
  }

  const roots = req.roots?.length ? req.roots : [path];
  if (!Array.isArray(roots) || roots.some(root => typeof root !== 'string' || !root.trim()) || roots.length > 32) {
    return mapError(new Error(uiText('搜索范围无效，最多支持 32 个根目录')), path);
  }
  const indexKey = JSON.stringify([roots, req.visibility]);
  const key = JSON.stringify([indexKey, path, query, maxDepth, req.allDepths, maxResults, fileType,
    req.indexed, req.minSize, req.maxSize, req.modifiedAfter, req.modifiedBefore]);
  const prior = req.continuation ? index?.cursor : undefined;
  if (req.continuation && (!prior || prior.key !== key || prior.token !== req.continuation || req.refreshIndex)) {
    return mapError(new Error(uiText('搜索进度已失效，请重新搜索')), path);
  }
  if (index) index.cursor = undefined;
  if (index && !prior && (!req.indexed || !index.folders || req.refreshIndex || index.key !== indexKey)) {
    index.key = indexKey;
    index.created = Date.now();
    index.folders = req.indexed ? new Map() : undefined;
  }
  const cache = req.indexed ? index?.folders : undefined;
  const results: SearchHit[] = [];
  // Reserve explicit roots before traversal, so a nested root always has its
  // own depth budget, independent of which parent gets the first turn.
  const visited = prior?.visited ?? new Set<string>();
  const stacks: SearchFrame[][] = prior?.stacks ?? roots.map(root => {
    const id = pathKey(root);
    if (visited.has(id)) return [];
    visited.add(id);
    return [{ path: root, depth: 0, offset: 0 }];
  });
  const coverage: SearchCoverage = prior ? structuredClone(prior.coverage) : {
    ...(cache && { indexedAt: index?.created }),
    roots: roots.map((path, i) => ({ path, scanned: 0, state: stacks[i].length ? 'pending' : 'complete' })),
    depthLimited: 0, unreadable: 0, hidden: 0, links: 0, skippedPaths: [],
    hitLimit: false, scanLimit: false, cancelled: false, scanned: 0,
  };
  coverage.hitLimit = coverage.scanLimit = false;
  const rootStats = coverage.roots!;
  const scanEnd = coverage.scanned + 100000;
  let next = prior?.next ?? 0;
  let yieldAt = coverage.scanned + 4096;
  const skip = (reason: 'depthLimited' | 'unreadable' | 'hidden' | 'links', path: string) => {
    coverage[reason]++;
    if (coverage.skippedPaths.length < 20) coverage.skippedPaths.push(path);
  };
  const criteria = req;
  const needle = query.trim();
  const lowerNeedle = needle.toLowerCase();
  const visibility = req.visibility ?? { showHidden: false, showDotFiles: false, showSystem: false };

  async function scanTurn(i: number) {
    const stack = stacks[i];
    const progress = rootStats[i];
    const currentRoot = roots[i];
    progress.state = 'partial';
    let remaining = Math.min(512, Math.max(1, Math.floor(maxResults / roots.length)));
    while (stack.length && !signal?.aborted) {
      const frame = stack[stack.length - 1];
      const dirPath = frame.path;
      if (frame.entries && frame.offset >= frame.entries.length) { stack.pop(); continue; }
      if (remaining <= 0 || coverage.scanned >= scanEnd || results.length >= maxResults) break;
      if (!frame.entries) {
        try {
          let entries = cache?.get(dirPath);
          if (!entries) {
            const raw = await fs.readdir(dirPath, { withFileTypes: true });
            if (signal?.aborted) return;
            const { flags } = await listingMetadata(dirPath, raw, signal, true);
            if (signal?.aborted) return;
            // An index never caches a prefix cut off by this page's quota.
            entries = raw.map(e => ({
              name: e.name, directory: e.isDirectory(), link: e.isSymbolicLink(), ...flags.get(e.name),
            }));
            cache?.set(dirPath, entries);
          }
          frame.entries = entries;
          continue;
        } catch (error) {
          if (frame.depth === 0 && roots.length === 1) throw error;
          if (frame.depth === 0) progress.state = 'unreadable';
          skip('unreadable', dirPath);
          stack.pop();
          continue;
        }
      }
      const entry = frame.entries[frame.offset++];
      remaining--;
      progress.scanned++;
      coverage.scanned++;
      if (!isVisible(entry, visibility)) {
        skip('hidden', join(dirPath, entry.name));
        continue;
      }
      // Most indexed names miss. Only hits, links and traversed directories
      // need a full path. Keep reading metadata from disk for every hit.
      const matchResult = computeMatchScore(entry.name, needle, lowerNeedle);
      const hit = matchResult && matchesFileType(entry.name, fileType);
      if (!hit && !entry.directory && !entry.link) continue;
      const fullPath = join(dirPath, entry.name);
      if (hit) {
        let isDirectory = entry.directory;
        let stats: { size: number; mtime: number; fileId: string } | null = null;
        try {
          const s = await fs.stat(fullPath);
          // Show a matching junction as a folder without following it during traversal.
          isDirectory = s.isDirectory();
          stats = { size: s.size, mtime: s.mtimeMs, fileId: `${s.dev}:${s.ino}:${s.ctimeMs}` };
        } catch {
          skip('unreadable', fullPath);
        }

        const sizeFilter = criteria.minSize !== undefined || criteria.maxSize !== undefined;
        const matchesMetadata = (!sizeFilter || !isDirectory)
          && (stats !== null || (!sizeFilter && criteria.modifiedAfter === undefined && criteria.modifiedBefore === undefined))
          && (criteria.minSize === undefined || (stats !== null && stats.size >= criteria.minSize))
          && (criteria.maxSize === undefined || (stats !== null && stats.size <= criteria.maxSize))
          && (criteria.modifiedAfter === undefined || (stats !== null && stats.mtime >= criteria.modifiedAfter))
          && (criteria.modifiedBefore === undefined || (stats !== null && stats.mtime < criteria.modifiedBefore));
        if (matchesMetadata) results.push({
          name: entry.name,
          path: fullPath,
          isDirectory,
          size: stats?.size ?? 0,
          mtime: stats?.mtime ?? 0,
          fileId: stats?.fileId,
          ...(roots.length > 1 && { root: currentRoot }),
          score: matchResult.score,
          matchType: matchResult.matchType,
        });
      }
      // Save pending descent even if this directory itself filled the hit page.
      if (entry.link) skip('links', fullPath);
      else if (entry.directory) {
        const id = pathKey(fullPath);
        if (visited.has(id)) continue;
        if (!req.allDepths && frame.depth >= maxDepth) skip('depthLimited', fullPath);
        else {
          visited.add(id);
          stack.push({ path: fullPath, depth: frame.depth + 1, offset: 0 });
        }
      }
    }
    if (!stack.length && progress.state !== 'unreadable') progress.state = 'complete';
  }
  try {
    while (!signal?.aborted && stacks.some(stack => stack.length)) {
      if (results.length >= maxResults) { coverage.hitLimit = true; break; }
      if (coverage.scanned >= scanEnd) { coverage.scanLimit = true; break; }
      const i = next;
      next = (next + 1) % stacks.length;
      if (stacks[i].length) await scanTurn(i);
      // Indexed no-match scans would otherwise monopolize the event loop.
      if (coverage.scanned >= yieldAt) {
        yieldAt = coverage.scanned + 4096;
        await new Promise<void>(resolve => setImmediate(resolve));
      }
    }
  } catch (error) { return mapError(error, path); }

  coverage.cancelled = !!signal?.aborted;
  let continuation: string | undefined;
  if (index && !coverage.cancelled && (coverage.scanLimit || coverage.hitLimit)) {
    continuation = randomUUID();
    index.cursor = { key, token: continuation, stacks, next, visited, coverage };
  }
  // 按分数降序排序
  results.sort((a, b) => b.score - a.score);

  return ok({
    entries: results,
    ...(continuation && { continuation }),
    total: results.length,
    elapsedMs: Date.now() - startTime,
    coverage,
    truncated: coverage.hitLimit || coverage.scanLimit || coverage.cancelled ||
      !!(coverage.unreadable || coverage.depthLimited || coverage.links || coverage.hidden),
  });
}

// =================== 目录大小计算 ===================
// G016: 已迁移到 apps/main/src/main/fs/dir-size.ts(后台异步 + 取消支持)
// 老版本阻塞式 getDirSize 移除,改由 dir-size.ts 的 startDirSize / cancelDirSize 提供。
