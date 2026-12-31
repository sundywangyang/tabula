import { uiText } from '@tabula/core/locale';
import { promisify } from 'node:util';
import { execFile, spawn } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ArchiveError, ArchiveInfo, ArchiveProgress, CompressRequest, ExtractRequest, Result } from '@tabula/bridge';
import { readSeven } from './seven';
import type { ArchiveJobInternal as Job, ArchiveProvider } from './types';

const execute = promisify(execFile);

function decode(value: Buffer) {
  try { return new TextDecoder('utf-8', { fatal:true }).decode(value); }
  catch {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    const charset = locale.startsWith('zh') ? (/TW|HK/.test(locale) ? 'big5' : 'gb18030')
      : locale.startsWith('ja') ? 'shift_jis' : locale.startsWith('ko') ? 'euc-kr' : 'windows-1252';
    return new TextDecoder(charset).decode(value);
  }
}
function validMember(name: string) {
  return name && !name.startsWith('-') && !/[\\*?\[\]:\x00-\x1f]/.test(name)
    && name.split('/').every(part => part && !/[. ]$/.test(part) && part !== '..' && part !== '.');
}
const unsupported = (message: string): ArchiveError => ({ code: 'ARCHIVE_UNSUPPORTED', message });
const errorFor = (error: unknown): ArchiveError => {
  const e = error as NodeJS.ErrnoException;
  const raw = (error as { stderr?: Buffer }).stderr;
  const message = raw?.length ? decode(raw).trim() : e.message ?? String(error);
  if (/encrypt|passphrase|password|加密|密码/i.test(message)) return {
    code: 'ARCHIVE_ENCRYPTED', message: uiText('RAR 需要密码，系统解压组件不支持解密。请使用支持密码的解压工具。') };
  if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return unsupported(uiText('RAR 目录太大，无法完整列出'));
  if (!e.code || typeof e.code === 'number') return { code: 'ARCHIVE_INVALID', message: uiText('RAR 损坏或格式不受支持 · ') + message };
  return { code: e.code === 'ENOENT' ? 'ARCHIVE_NOT_FOUND' : e.code === 'EEXIST' ? 'DESTINATION_EXISTS' : 'ARCHIVE_INVALID', message: e.message ?? String(error) };
};

// Windows bsdtar can fail to convert member names to the active code page.
// Only retry Unicode RARs that the bounded worker can decode and validate.
async function unicodeRar(archive: string, selected?: string[], job?: Job) {
  if (!/\.rar$/i.test(archive)) return;
  const result = await readSeven(archive, undefined, selected, job);
  if (!result.ok) return;
  const { entries } = result.data.info;
  if (!entries.some(entry => /[^\x00-\x7f]/.test(entry.path)) ||
      entries.some(entry => entry.encrypted || !validMember(entry.path))) return;
  return result.data;
}

/** Windows includes libarchive's bsdtar, which can read RAR archives. */
export class RarArchiveProvider implements ArchiveProvider {
  private jobs = new Map<string, Job>();
  private listeners = new Set<(progress: ArchiveProgress) => void>();
  constructor(private executable = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '') {}
  private emit(job: Job, patch: Partial<ArchiveProgress>) {
    Object.assign(job, patch);
    const { terminator, cancelled, ...progress } = job;
    for (const listener of this.listeners) listener(progress);
  }
  onJobUpdate(listener: (progress: ArchiveProgress) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  async getJob(id: string): Promise<Result<ArchiveProgress, ArchiveError>> {
    const job = this.jobs.get(id);
    if (!job) return { ok: false, error: { code: 'JOB_NOT_FOUND', message: uiText('找不到任务') } };
    const { terminator, cancelled, ...progress } = job; return { ok: true, data: progress };
  }
  async cancelJob(id: string): Promise<Result<void, ArchiveError>> {
    const job = this.jobs.get(id);
    if (!job) return { ok: false, error: { code: 'JOB_NOT_FOUND', message: uiText('找不到任务') } };
    if (!['done', 'error', 'cancelled'].includes(job.phase)) { job.cancelled = true; job.terminator?.(); if (job.phase === 'pending') this.emit(job, { phase: 'cancelled' }); }
    return { ok: true, data: undefined };
  }
  async list(path: string): Promise<Result<ArchiveInfo, ArchiveError>> {
    if (!this.executable || !await fs.access(this.executable).then(()=>true,()=>false))
      return { ok:false, error:unsupported(uiText('未找到 Windows 解压组件 tar.exe，请使用其他应用打开 RAR')) };
    if (!isAbsolute(path)) return { ok:false, error:{code:'ARCHIVE_INVALID', message:uiText('请选择有效的归档路径')} };
    try {
      const stat = await fs.stat(path);
      const { stdout } = await execute(this.executable, ['-tvf',path,'--numeric-owner'], {
        encoding:'buffer', windowsHide:true, maxBuffer:16*1024*1024, timeout:30000,
      });
      const entries: ArchiveInfo['entries'] = [];
      for (const line of decode(stdout).split(/\r?\n/)) {
        if (!line) continue;
        // Numeric uid/gid, size, then the locale-specific month, day and year/time.
        const row = /^([d-])\S+\s+\d+\s+\d+\s+\d+\s+(\d+)\s+\S+\s+\S+\s+\S+ (.+)$/.exec(line);
        if (!row) throw new Error(uiText('无法识别目录或包含不支持的链接'));
        const name = row[3].replace(/\/$/, '');
        if (!validMember(name)) throw new Error(uiText('归档条目路径无效 · ') + name);
        entries.push({ path:name, isDirectory:row[1] === 'd', size:Number(row[2]), compressedSize:0 });
      }
      return { ok:true, data:{format:'rar', entries, totalEntries:entries.length,
        totalCompressedSize:stat.size, totalSize:entries.reduce((sum,row)=>sum+row.size,0)} };
    } catch (error) {
      const failure = errorFor(error);
      if (failure.code === 'ARCHIVE_INVALID') {
        const decoded = await unicodeRar(path);
        if (decoded) return { ok:true, data:decoded.info };
      }
      return { ok:false, error:failure };
    }
  }
  async compress(_request: CompressRequest): Promise<Result<{ jobId: string }, ArchiveError>> {
    return { ok: false, error: unsupported(uiText('暂不支持创建 RAR 文件')) };
  }
  async extract(request: ExtractRequest): Promise<Result<{ jobId: string }, ArchiveError>> {
    if (!this.executable) return { ok: false, error: unsupported(uiText('当前系统不支持内置 RAR 解压，请使用其他应用打开')) };
    if (!request.archive || !request.destination || !isAbsolute(request.archive) || !isAbsolute(request.destination)) return { ok: false, error: { code: 'IO_ERROR', message: uiText('请选择有效的归档和解压目录') } };
    try { await fs.access(this.executable); }
    catch { return { ok: false, error: unsupported(uiText('未找到 Windows 解压组件，请使用其他应用打开 RAR')) }; }
    try { await fs.access(request.archive); }
    catch (error) { return { ok: false, error: errorFor(error) }; }
    if (request.selectedEntries && (!request.selectedEntries.length || request.selectedEntries.some(name => !validMember(name)))) {
      return { ok: false, error: { code: 'ARCHIVE_INVALID', message: uiText('归档条目路径无效') } };
    }
    const job: Job = { jobId: randomUUID(), phase: 'pending', total: -1, processed: 0, cancelled: false };
    this.jobs.set(job.jobId, job);
    setImmediate(() => void this.run(job, request));
    return { ok: true, data: { jobId: job.jobId } };
  }
  private async run(job: Job, request: ExtractRequest) {
    let temp: string | undefined;
    const written: { target:string; backup?:string; created:boolean }[] = [];
    const directories = new Set<string>();
    const ensure = async (dir: string) => {
      const first = await fs.mkdir(dir, {recursive:true});
      if (!first) return;
      for (let path = dir; ; path = dirname(path)) {
        directories.add(path);
        if (path === first || path === dirname(path)) break;
      }
    };
    const checkCancelled = () => { if (job.cancelled) throw new Error(uiText('已取消')); };
    try {
      if (job.cancelled) return;
      temp = await fs.mkdtemp(join(tmpdir(), 'tabula-rar-'));
      let staging = join(temp, 'native');
      await fs.mkdir(staging);
      checkCancelled();
      this.emit(job, { phase: 'reading' });
      const nativeError = await new Promise<Error | undefined>((resolveDone, reject) => {
        const args = ['-xf', request.archive, '-C', staging, '--no-same-owner', '--no-same-permissions', '--', ...(request.selectedEntries ?? [])];
        const child = spawn(this.executable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        job.terminator = () => { child.kill(); };
        let stderr = '';
        child.stderr?.on('data', chunk => { if (stderr.length < 8192) stderr += chunk.toString(); });
        child.once('error', reject);
        child.once('close', code => resolveDone(code === 0 ? undefined : new Error(stderr.trim() || uiText`RAR 解压程序退出 (${code})`)));
        if (job.cancelled) child.kill();
      });
      job.terminator = undefined;
      if (job.cancelled) return;
      if (nativeError) {
        const decoded = await unicodeRar(request.archive, request.selectedEntries ?? [], job);
        checkCancelled();
        if (!decoded) throw nativeError;
        // Never mix partial native output with a successful retry.
        staging = join(temp, 'unicode');
        await fs.mkdir(staging);
        for (const entry of decoded.info.entries) {
          checkCancelled();
          const path = join(staging, entry.path);
          await fs.mkdir(entry.isDirectory ? path : dirname(path), { recursive:true });
        }
        for (const [name, data] of decoded.data ?? []) {
          checkCancelled();
          await fs.writeFile(join(staging, name), data, { flag:'wx' });
        }
      }
      const root = resolve(request.destination);
      const files: { source: string; target: string; directory: boolean }[] = [];
      const visit = async (directory: string): Promise<void> => {
        for (const item of await fs.readdir(directory, { withFileTypes: true })) {
          const source = join(directory, item.name); const stat = await fs.lstat(source);
          if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new Error(uiText`归档包含不支持的链接或特殊文件: ${item.name}`);
          const target = resolve(root, relative(staging, source));
          if (!target.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error(uiText('归档路径超出目标目录'));
          const name = relative(root, target).split(sep).join('/');
          if (request.selectedEntries && !request.selectedEntries.some(entry =>
            name === entry || name.startsWith(entry + '/') || (stat.isDirectory() && entry.startsWith(name + '/'))))
            throw new Error(uiText('解压工具返回了未勾选的路径 · ') + name);
          files.push({ source, target, directory: stat.isDirectory() });
          if (stat.isDirectory()) await visit(source);
        }
      };
      await visit(staging);
      if (request.selectedEntries?.some(entry => !files.some(file => file.target === resolve(root, entry))))
        throw new Error(uiText('所选成员不存在，请重新读取目录'));
      const checkPath = async (path: string) => {
        let current = path;
        while (true) {
          const stat = await fs.lstat(current).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
          if (stat?.isSymbolicLink()) throw new Error(uiText`解压路径不能经过链接: ${current}`);
          const parent = dirname(current); if (parent === current) break; current = parent;
        }
      };
      await checkPath(root);
      for (const file of files) {
        await checkPath(file.target);
        const stat = await fs.lstat(file.target).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
        if (stat && (file.directory ? !stat.isDirectory() : !request.overwrite || !stat.isFile())) throw Object.assign(new Error(uiText`目标已存在: ${file.target}`), { code: 'EEXIST' });
      }
      this.emit(job, { phase: 'extracting', processed: 0, total: files.length });
      checkCancelled();
      await ensure(root);
      for (const file of files) {
        checkCancelled();
        await checkPath(file.target);
        if (file.directory) await ensure(file.target);
        else {
          await ensure(dirname(file.target));
          const record: typeof written[number] = {target:file.target, created:false};
          written.push(record);
          if (request.overwrite && (await fs.lstat(file.target).catch(()=>null))?.isFile()) {
            const backup = file.target + '.tabula-rar-' + randomUUID();
            await fs.rename(file.target, backup);
            record.backup = backup;
          }
          await fs.copyFile(file.source, file.target, constants.COPYFILE_EXCL);
          record.created = true;
        }
        this.emit(job, { processed: job.processed + 1, currentEntry: relative(root, file.target), percent: Math.round((job.processed + 1) * 100 / files.length) });
      }
      checkCancelled();
      this.emit(job, {phase:'done'});
      for (const file of written) if (file.backup) await fs.unlink(file.backup).catch(console.warn);
    } catch (error) {
      const pending: string[] = [];
      for (const {target,backup,created} of written.reverse()) {
        try {
          if (created) await fs.unlink(target);
          if (backup) {
            await fs.copyFile(backup,target,constants.COPYFILE_EXCL);
            await fs.unlink(backup);
          }
        } catch { pending.push(backup ?? target); }
      }
      for (const dir of [...directories].sort((a,b)=>b.length-a.length)) await fs.rmdir(dir).catch(()=>{});
      if (pending.length) this.emit(job,{phase:'error',error:{code:'IO_ERROR',message:uiText('回滚未完成，请检查 ') + pending.join('、')}});
      else if (!job.cancelled) this.emit(job, { phase: 'error', error: errorFor(error) });
    } finally {
      if (temp) await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
      if (job.cancelled && job.phase !== 'error' && job.phase !== 'cancelled') this.emit(job,{phase:'cancelled'});
      setTimeout(() => this.jobs.delete(job.jobId), 60000).unref();
    }
  }
}
