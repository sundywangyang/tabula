import { uiText } from '@tabula/core/locale';
import { checkParents, readSeven } from './seven';
/**
 * ZipArchiveProvider — 基于 fflate 的 ZIP 归档实现。
 *
 * 设计要点:
 * - 三个公开方法都立即返回 jobId(同步),实际工作在下一 microtask 跑
 * - 进度通过 `listeners` 集合推送;UI 端订阅 onJobUpdate
 * - 取消通过 fflate 返回的 terminator + 内部 cancelled flag 双保险
 * - 路径安全: 解压时校验 entry 路径不脱出 destination(Zip Slip)
 * - 跨平台: 压缩前 `split(sep).join('/')` 把 Win 路径转 POSIX
 * - 读档时与预览共用 ZIP 文件名解码，写档仍由 fflate 标记 UTF-8
 *
 * 内存压力: 单文件全量加载 Uint8Array → 适合 GB 级以下;
 *           TB 级暂未支持(留给 v2 流式 streaming)。
 */
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { zip, unzip, unzipSync, type Unzipped, type FlateError } from 'fflate';
import { createZipNameReader } from '@tabula/core/zip-names';
import { containsPath, pathKey, samePath } from '../../fs/path-safety';
import type {
  ArchiveError,
  ArchiveErrorCode,
  ArchiveInfo,
  ArchiveProgress,
  CompressRequest,
  ExtractRequest,
  Result,
} from '@tabula/bridge';
import type { ArchiveJobInternal, ArchiveProvider } from './types';

/** 当前支持的格式(只 zip) */
const SUPPORTED_EXT = new Set(['.zip', '.zipx']);

/** 检查文件扩展名是否为支持的归档格式 */
export function isArchivePath(p: string): boolean {
  const ext = p.slice(p.lastIndexOf('.')).toLowerCase();
  return SUPPORTED_EXT.has(ext);
}
/** 错误构造助手: 让所有 error 路径走同一条出口 */
function err(code: ArchiveErrorCode, message: string, path?: string): ArchiveError {
  return { code, message, ...(path ? { path } : {}) };
}

/** fflate FlateError → ArchiveError 映射 */
function mapFlateError(e: unknown): ArchiveError {
  const errObj = e as { code?: number; message?: string };
  if (errObj?.code === 8 /* InvalidUTF8 */) {
    return err('ARCHIVE_UNSUPPORTED', uiText('归档包含非 UTF-8 文件名,暂不支持'), undefined);
  }
  // fflate code 13 = InvalidZipData
  if (errObj?.code === 13) {
    return err('ARCHIVE_INVALID', uiText('ZIP 数据损坏或不是有效的 ZIP 格式'), undefined);
  }
  return err('ARCHIVE_INVALID', errObj?.message ?? uiText('ZIP 解析失败'), undefined);
}

/** 把 NodeJS.ErrnoException → ArchiveError */
function mapIoError(e: unknown, path?: string): ArchiveError {
  const eObj = e as NodeJS.ErrnoException;
  if (eObj?.code === 'ENOENT') return err('ARCHIVE_NOT_FOUND', eObj.message, path);
  return err('IO_ERROR', eObj?.message ?? String(e), path);
}

function conflict(target: string): ArchiveError {
  return err('DESTINATION_EXISTS', uiText`目标已存在，已停止解压。冲突路径为 ${target}`, target);
}

function duplicate(name: string): ArchiveError {
  return err('ARCHIVE_INVALID', uiText`归档中有重名条目，无法继续。${name}`, name);
}

/** fflate 被终止后不会再回调，此时也要唤醒等待中的任务。 */
async function runCodec<T>(
  job: ArchiveJobInternal,
  start: (callback: (error: FlateError | null, data: T) => void) => () => void,
): Promise<T | null> {
  if (job.cancelled) return null;
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const terminate = start((error, data) => error ? reject(error) : resolve(data));
      job.terminator = () => {
        resolve(null);
        terminate();
      };
    });
  } finally {
    job.terminator = undefined;
  }
}

/** 只有成功打开的路径才计入报告。写入中断也可能已产生空文件或部分内容。 */
async function writeOutput(
  job: ArchiveJobInternal, target: string, data: Uint8Array, overwrite: boolean,
): Promise<void> {
  const handle = await fs.open(target, overwrite ? 'w' : 'wx');
  try {
    (job.writtenPaths ??= []).push(target);
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

/** 把 Win / POSIX 路径分隔符统一为 / (ZIP 协议要求) */
function toZipPath(p: string): string {
  return p.split(sep).join('/');
}

/** 递归扫描目录,产出所有 entry 路径(相对于 baseDir) */
async function scanDir(
  baseDir: string,
  currentDir: string,
  out: Array<{ absPath: string; relPath: string; isDirectory: boolean }>,
): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch (e) {
    throw mapIoError(e, currentDir);
  }
  for (const entry of entries) {
    const abs = join(currentDir, entry.name);
    if (entry.isSymbolicLink()) {
      // 跳过符号链接(避免 Zip Slip 风险 + 递归炸弹)
      continue;
    }
    const rel = relative(baseDir, abs);
    if (entry.isDirectory()) {
      out.push({ absPath: abs, relPath: toZipPath(rel), isDirectory: true });
      await scanDir(baseDir, abs, out);
    } else if (entry.isFile()) {
      out.push({ absPath: abs, relPath: toZipPath(rel), isDirectory: false });
    }
  }
}

export class ZipArchiveProvider implements ArchiveProvider {
  private jobs = new Map<string, ArchiveJobInternal>();
  private listeners = new Set<(p: ArchiveProgress) => void>();

  // =============== 公共 API ===============

  async list(archivePath: string, password?: string): Promise<Result<ArchiveInfo, ArchiveError>> {
    if (/\.(?:7z|bz2)$/i.test(archivePath)) {
      const result = await readSeven(archivePath, password);
      return result.ok ? { ok: true, data: result.data.info } : result;
    }
    let buffer: Uint8Array;
    try {
      const buf = await fs.readFile(archivePath);
      buffer = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (e) {
      return { ok: false, error: mapIoError(e, archivePath) };
    }

    // 快速校验 ZIP magic: 局部文件头 0x504b0304 (PK\x03\x04) 或
    // 目录结束记录 0x504b0506 (PK\x05\x06)。任一出现即可视为有效 ZIP 起始。
    if (buffer.length < 4) {
      return { ok: false, error: err('ARCHIVE_INVALID', uiText('文件太小,不是有效的 ZIP')) };
    }
    const magic = (buffer[0] << 24) | (buffer[1] << 16) | (buffer[2] << 8) | buffer[3];
    // ZIP 起始 magic 可能是 LFH (0x504b0304) 或 EOCD (0x504b0506)
    // 注: 加密 ZIP 的 LFH general purpose flag bit 0 set, 不影响 magic
    const isZipStart =
      magic === 0x504b0304 ||
      magic === 0x504b0506 ||
      // 数据描述符 (用于 streaming 写入,无 LFH) 的 magic 也是 0x504b0708 — 同样算有效
      magic === 0x504b0708;
    if (!isZipStart) {
      return { ok: false, error: err('ARCHIVE_INVALID', uiText('不是有效的 ZIP 格式(签名不匹配)')) };
    }

    const entries: ArchiveInfo['entries'] = [];
    let totalSize = 0;
    let totalCompressedSize = 0;

    // Read the same central directory as extraction, without inflating data.
    // Local headers can omit the Unicode name and the final sizes.
    try {
      const readName = createZipNameReader(buffer);
      unzipSync(buffer, { filter(file) {
        const path = readName(file.name);
        entries.push({ path, size: file.originalSize, compressedSize: file.size, isDirectory: path.endsWith('/') });
        totalSize += file.originalSize;
        totalCompressedSize += file.size;
        return false;
      } });
    } catch (e) {
      return { ok: false, error: mapFlateError(e) };
    }

    // 排序: 目录先,文件按路径
    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.path.localeCompare(b.path);
    });

    return {
      ok: true,
      data: {
        format: 'zip',
        totalEntries: entries.length,
        totalSize,
        totalCompressedSize,
        entries,
      },
    };
  }

  async compress(req: CompressRequest): Promise<Result<{ jobId: string }, ArchiveError>> {
    // 1. 校验 sources 全部存在
    if (!req.sources?.length) {
      return { ok: false, error: err('IO_ERROR', uiText('sources 不能为空')) };
    }
    if (!req.destination) {
      return { ok: false, error: err('IO_ERROR', uiText('destination 不能为空')) };
    }
    for (const src of req.sources) {
      try {
        await fs.access(src);
      } catch (e) {
        return { ok: false, error: mapIoError(e, src) };
      }
    }

    const jobId = randomUUID();
    const job: ArchiveJobInternal = {
      jobId,
      phase: 'pending',
      processed: 0,
      total: -1,
      cancelled: false,
    };
    this.jobs.set(jobId, job);
    this.broadcast(job, 'pending');

    // 异步执行(下一 microtask,让调用方先收到 jobId)
    queueMicrotask(() => {
      void this.runCompress(job, req);
    });

    return { ok: true, data: { jobId } };
  }

  async extract(req: ExtractRequest): Promise<Result<{ jobId: string }, ArchiveError>> {
    if (!req.archive) {
      return { ok: false, error: err('IO_ERROR', uiText('archive 不能为空')) };
    }
    if (!req.destination) {
      return { ok: false, error: err('IO_ERROR', uiText('destination 不能为空')) };
    }
    // 检查归档是否存在
    try {
      await fs.access(req.archive);
    } catch (e) {
      return { ok: false, error: mapIoError(e, req.archive) };
    }

    const jobId = randomUUID();
    const job: ArchiveJobInternal = {
      jobId,
      phase: 'pending',
      processed: 0,
      total: -1,
      cancelled: false,
      destination: req.destination,
    };
    this.jobs.set(jobId, job);
    this.broadcast(job, 'pending');

    queueMicrotask(() => {
      void this.runExtract(job, req).catch(error => {
        this.broadcastError(job, err('UNKNOWN', error instanceof Error ? error.message : String(error)));
      });
    });

    return { ok: true, data: { jobId } };
  }

  async getJob(jobId: string): Promise<Result<ArchiveProgress, ArchiveError>> {
    const job = this.jobs.get(jobId);
    if (!job) {
      return { ok: false, error: err('JOB_NOT_FOUND', uiText`job ${jobId} 不存在`) };
    }
    return { ok: true, data: this.toProgress(job) };
  }

  async cancelJob(jobId: string): Promise<Result<void, ArchiveError>> {
    const job = this.jobs.get(jobId);
    if (!job) {
      return { ok: false, error: err('JOB_NOT_FOUND', uiText`job ${jobId} 不存在`) };
    }
    if (job.phase === 'done' || job.phase === 'error' || job.phase === 'cancelled' || job.cancelled) {
      return { ok: true, data: undefined };
    }
    job.cancelled = true;
    if (job.terminator) {
      try {
        job.terminator();
      } catch {
        // ignore
      }
    }
    return { ok: true, data: undefined };
  }

  onJobUpdate(listener: (p: ArchiveProgress) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // =============== 内部 ===============

  private toProgress(job: ArchiveJobInternal): ArchiveProgress {
    const p: ArchiveProgress = {
      jobId: job.jobId,
      phase: job.phase,
      processed: job.processed,
      total: job.total,
    };
    if (job.currentEntry !== undefined) p.currentEntry = job.currentEntry;
    if (job.phase === 'error' && job.lastError) {
      p.error = job.lastError;
    }
    if ((job.phase === 'error' || job.phase === 'cancelled') && job.writtenPaths?.length) {
      p.writtenPaths = [...job.writtenPaths];
    }
    if (job.phase !== 'done' && job.phase !== 'error' && job.phase !== 'cancelled') {
      if (job.total > 0) {
        p.percent = Math.floor((job.processed / job.total) * 100);
      }
    }
    return p;
  }

  private broadcast(job: ArchiveJobInternal, phase: ArchiveProgress['phase']): void {
    job.phase = phase;
    if (phase === 'done') job.writtenPaths = undefined;
    if (phase === 'done' || phase === 'cancelled' || phase === 'error') {
      setTimeout(() => this.jobs.delete(job.jobId), 5 * 60 * 1000).unref?.();
    }
    const progress = this.toProgress(job);
    for (const listener of this.listeners) {
      try {
        listener(progress);
      } catch {
        // 单个 listener 异常不影响其他
      }
    }
  }

  private broadcastError(job: ArchiveJobInternal, error: ArchiveError): void {
    job.lastError = error;
    this.broadcast(job, 'error');
  }

  private async runCompress(
    job: ArchiveJobInternal,
    req: CompressRequest,
  ): Promise<void> {
    try {
      // 阶段 1: 扫描 sources
      const entries: Array<{ absPath: string; relPath: string; isDirectory: boolean }> = [];

      // 每个 source 自己作为顶级 entry(目录或文件)
      for (const src of req.sources) {
        const stat = await fs.stat(src);
        if (stat.isDirectory()) {
          const baseName = basename(src);
          const subs: Array<{ absPath: string; relPath: string; isDirectory: boolean }> = [];
          await scanDir(src, src, subs);
          // 子项的 relPath 前面拼上 baseName
          for (const s of subs) {
            entries.push({
              absPath: s.absPath,
              relPath: s.isDirectory
                ? `${toZipPath(baseName)}/${s.relPath.replace(/\/$/, '')}`.replace(/\/+$/, '')
                : `${toZipPath(baseName)}/${s.relPath}`,
              isDirectory: s.isDirectory,
            });
          }
          // 顶级目录 entry
          entries.unshift({
            absPath: src,
            relPath: toZipPath(baseName),
            isDirectory: true,
          });
        } else {
          // 文件 — 顶层,文件名 = basename
          entries.push({
            absPath: src,
            relPath: toZipPath(basename(src)),
            isDirectory: false,
          });
        }
      }

      // fflate 使用名字作为对象键，必须在赋值前发现重名。
      const names = new Set<string>();
      for (const { relPath } of entries) {
        const key = pathKey(relPath);
        if (names.has(key)) return this.broadcastError(job, duplicate(relPath));
        names.add(key);
      }
      job.total = entries.length;
      this.broadcast(job, 'reading');

      // 阶段 2: 读文件到内存 + 构建 Zippable
      // 注意: fflate 的 AsyncZippable 支持 Uint8Array | [Uint8Array, AsyncZipOptions]
      // 单文件最大 GB 级;超此限制需要 streaming(v2)
      const zippable: Record<string, [Uint8Array, { level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 }]> = Object.create(null);
      const level = (req.level ?? 6) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

      let processed = 0;
      for (const entry of entries) {
        if (job.cancelled) {
          this.broadcast(job, 'cancelled');
          return;
        }
        job.currentEntry = entry.relPath;
        if (entry.isDirectory) {
          // 目录在 Zippable 里就用空 Uint8Array + 以 / 结尾的 key
          zippable[`${entry.relPath}/`] = [new Uint8Array(0), { level: 0 }];
        } else {
          try {
            const buf = await fs.readFile(entry.absPath);
            // 转 Uint8Array(fflate 接受)
            zippable[entry.relPath] = [new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), { level }];
          } catch (e) {
            this.broadcastError(job, mapIoError(e, entry.absPath));
            return;
          }
        }
        processed++;
        job.processed = processed;
        this.broadcast(job, 'reading');
      }

      if (job.cancelled) {
        this.broadcast(job, 'cancelled');
        return;
      }

      // 阶段 3: 压缩
      this.broadcast(job, 'compressing');

      const zipBuffer = await runCodec<Uint8Array>(job, cb => zip(zippable, { level }, cb));
      if (!zipBuffer || job.cancelled) {
        this.broadcast(job, 'cancelled');
        return;
      }

      // 阶段 4: 写入磁盘
      this.broadcast(job, 'writing');
      try {
        if (job.cancelled) return this.broadcast(job, 'cancelled');
        await fs.mkdir(dirname(req.destination), { recursive: true });
        if (job.cancelled) return this.broadcast(job, 'cancelled');
        await writeOutput(job, req.destination, zipBuffer, true);
      } catch (e) {
        this.broadcastError(job, mapIoError(e, req.destination));
        return;
      }

      // 完成
      job.processed = job.total;
      this.broadcast(job, job.cancelled ? 'cancelled' : 'done');
    } catch (e) {
      this.broadcastError(job, err('UNKNOWN', (e as Error)?.message ?? String(e)));
    }
  }

  private async runExtract(job: ArchiveJobInternal, req: ExtractRequest): Promise<void> {
    if (job.cancelled) return this.broadcast(job, 'cancelled');
    if (/\.(?:7z|bz2)$/i.test(req.archive)) {
      this.broadcast(job, 'reading');
      const decoded = await readSeven(req.archive, req.password, req.selectedEntries ?? [], job);
      if (job.cancelled) return this.broadcast(job, 'cancelled');
      if (!decoded.ok) return this.broadcastError(job, decoded.error);
      const dest = resolve(req.destination);
      const entries = decoded.data.info.entries.map(e => ({
        name: e.path, target: resolve(dest, e.path), isDirectory: e.isDirectory,
      }));
      for (const entry of entries) {
        if (!containsPath(dest, entry.target)) return this.broadcastError(job, err('ARCHIVE_INVALID', uiText('无效的解压路径')));
      }
      return this.writeExtracted(job, { ...req, overwrite: false }, entries, Object.fromEntries(decoded.data.data ?? []));
    }
    let buffer: Uint8Array;
    try {
      buffer = await fs.readFile(req.archive);
    } catch (e) {
      return this.broadcastError(job, mapIoError(e, req.archive));
    }

    if (job.cancelled) return this.broadcast(job, 'cancelled');
    this.broadcast(job, 'reading');
    const dest = resolve(req.destination);
    const selected = new Set(req.selectedEntries);
    const entries: Array<{ name: string; key: string; target: string; isDirectory: boolean }> = [];
    const targets = new Set<string>();
    const keys = new Set<string>();
    let invalid: ArchiveError | undefined;

    // unzip 的返回值按文件名合并。filter 会先逐一访问原始目录项，能发现完全同名的条目。
    let readName: ReturnType<typeof createZipNameReader>;
    const filter = ({ name: key }: { name: string }): boolean => {
      if (invalid) return false;
      const name = readName(key);
      const target = resolve(dest, name);
      const isDirectory = name.endsWith('/');
      if (/^[\\/]|[\x00:]/.test(name) || name.split(/[\\/]/).includes('..') ||
          (!containsPath(dest, target) && !(isDirectory && samePath(dest, target)))) {
        invalid = err('ARCHIVE_INVALID', uiText`归档路径超出目标目录。${name}`, name);
        return false;
      }
      if (selected.size && !selected.has(name)) return false;
      const targetKey = pathKey(target);
      if (targets.has(targetKey) || keys.has(key)) {
        invalid = duplicate(name);
        return false;
      }
      targets.add(targetKey);
      keys.add(key);
      entries.push({ name, key, target, isDirectory });
      return true;
    };

    let unzipped: Unzipped | null;
    try {
      readName = createZipNameReader(buffer);
      unzipped = await runCodec<Unzipped>(job, cb => unzip(buffer, { filter }, cb));
    } catch (e) {
      return this.broadcastError(job, mapFlateError(e));
    }
    if (job.cancelled || !unzipped) return this.broadcast(job, 'cancelled');
    if (invalid) return this.broadcastError(job, invalid);
    return this.writeExtracted(job, req, entries, unzipped);
  }

  private async writeExtracted(job: ArchiveJobInternal, req: ExtractRequest,
    entries: Array<{ name: string; key?: string; target: string; isDirectory: boolean }>, unzipped: Record<string, Uint8Array>) {
    const dest = resolve(req.destination);
    job.total = entries.length;
    this.broadcast(job, 'extracting');
    const overwrite = req.overwrite ?? false;
    // 预检避免已知冲突留下半批输出。预检通过后仍要独占创建。
    const checked = new Set<string>();
    for (const { target, isDirectory } of entries) {
      if (job.cancelled) return this.broadcast(job, 'cancelled');
      const parent = dirname(target);
      if (!checked.has(parent)) {
        try { await checkParents(target); }
        catch (e) { return this.broadcastError(job, mapIoError(e, target)); }
        checked.add(parent);
      }
      try {
        const existing = await fs.lstat(target);
        const allowed = isDirectory ? existing.isDirectory() : overwrite && existing.isFile();
        if (!allowed) return this.broadcastError(job, conflict(target));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
          return this.broadcastError(job, mapIoError(e, target));
        }
      }
    }

    if (job.cancelled) return this.broadcast(job, 'cancelled');
    try {
      await fs.mkdir(dest, { recursive: true });
    } catch (e) {
      return this.broadcastError(job, mapIoError(e, dest));
    }

    for (const { name, key, target, isDirectory } of entries) {
      if (job.cancelled) return this.broadcast(job, 'cancelled');
      job.currentEntry = name;
      try {
        if (isDirectory) {
          const created = await fs.mkdir(target, { recursive: true });
          if (created) (job.writtenPaths ??= []).push(target);
        } else {
          await fs.mkdir(dirname(target), { recursive: true });
          if (job.cancelled) return this.broadcast(job, 'cancelled');
          await writeOutput(job, target, unzipped[key ?? name], overwrite);
        }
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        const error = code === 'EEXIST' || code === 'EISDIR' ? conflict(target) : mapIoError(e, target);
        return this.broadcastError(job, error);
      }
      job.processed++;
      this.broadcast(job, 'extracting');
    }

    this.broadcast(job, job.cancelled ? 'cancelled' : 'done');
  }

  // =============== 仅供测试 ===============

  /** 测试辅助: 获取 job 数 */
  __getJobCount(): number {
    return this.jobs.size;
  }

  /** 测试辅助: 强制清理所有 job */
  __clearAllJobs(): void {
    for (const job of this.jobs.values()) {
      if (job.terminator) {
        try {
          job.terminator();
        } catch {
          // ignore
        }
      }
    }
    this.jobs.clear();
  }
}
