import { uiText } from '@tabula/core/locale';
import { execFile } from 'node:child_process';
import { lstat, stat } from 'node:fs/promises';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import type { Result, FsErrorCode } from '@tabula/bridge';
import { fileError, pathExists } from '../../fs/path-safety';
import { toFsErrorCode } from './types';
import { trashHelper } from './windows-list';

const run = promisify(execFile);

export const clearScript = [
  '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
  '$drive=$env:TABULA_TRASH_DRIVE',
  'if ($drive -cnotmatch "^[A-Z]$") { throw "Invalid drive" }',
  'try { Clear-RecycleBin -DriveLetter $drive -Force -ErrorAction Stop; [Console]::WriteLine("OK") }',
  'catch { [Console]::WriteLine("ERROR " + $_.Exception.Message) }',
].join('\n');

export async function clearWindowsDrive(drive: string): Promise<void> {
  if (!/^[A-Z]$/.test(drive)) throw new Error(uiText('无法识别盘符'));
  let stdout: string;
  try {
    ({ stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', clearScript], {
      encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...process.env, TABULA_TRASH_DRIVE: drive },
    }));
  } catch (err) {
    throw new Error((err as { killed?: boolean }).killed ? uiText('清空超时，请刷新后核对') : uiText('系统清空命令执行失败'));
  }
  const reply = stdout.trim();
  if (reply !== 'OK') throw new Error(reply.startsWith('ERROR ') ? reply.slice(6) : uiText('无法确认系统清空结果'));
}

function shellFailure(hr: number): never {
  // Win32 and Shell copy-engine HRESULTs, returned as unsigned hexadecimal.
  const failures: Record<number, [FsErrorCode, string]> = {
    0x80070002: ['ENOENT', uiText('回收站项目已不存在，请刷新')],
    0x80070003: ['ENOENT', uiText('原目录不存在，请先创建目录后重试')],
    0x80070005: ['EACCES', uiText('访问被拒绝，请检查原目录和回收站项目的权限')],
    0x80070020: ['EBUSY', uiText('文件正被占用，请关闭相关程序后重试')],
    0x80070050: ['EEXIST', uiText('原路径已被占用，未覆盖已有文件')],
    0x800700b7: ['EEXIST', uiText('原路径已被占用，未覆盖已有文件')],
    0x800704c7: ['ABORT_ERR', uiText('已取消恢复')],
    0x80270000: ['ABORT_ERR', uiText('已取消恢复')],
    0x80004004: ['ABORT_ERR', uiText('已取消恢复')],
    0x8007000d: ['UNKNOWN', uiText('回收站记录与原路径不匹配，请刷新后重试')],
  };
  const [code, message] = failures[hr] ?? ['UNKNOWN', uiText('系统未完成恢复（0x') + hr.toString(16) + '）'];
  throw fileError(code, message);
}

export async function moveFromBin(itemPath: string, originalPath: string, directory?: string): Promise<string> {
  // Separate argv entries preserve literal $, quotes, spaces and Unicode. No shell expansion.
  const { stdout } = await run(trashHelper, ['--restore', itemPath, originalPath, ...(directory ? [directory] : [])], {
    encoding: 'utf8', windowsHide: true, timeout: 60_000,
  }).catch((err: NodeJS.ErrnoException) => {
    throw new Error(err.code === 'ENOENT' ? uiText('缺少 Windows 恢复组件，请使用系统回收站恢复') : uiText('恢复进程中断，请核对原路径后重试'));
  });
  return decodeShellRestore(stdout);
}

export function decodeShellRestore(stdout: string): string {
  const status = JSON.parse(stdout);
  if (typeof status?.error === 'string' && /^[0-9a-f]{8}$/i.test(status.error)) shellFailure(parseInt(status.error, 16));
  if (typeof status?.restoredPath !== 'string' || !status.restoredPath) throw new Error(uiText('系统未返回恢复位置'));
  return status.restoredPath;
}

export async function restoreWindowsItem(
  itemPath: string, originalPath?: string, move = moveFromBin, destination?: string,
): Promise<Result<{ restoredPath: string }>> {
  try {
    if (!originalPath || !/^[a-z]:\\/i.test(originalPath) || win32.normalize(originalPath) !== originalPath ||
        win32.parse(itemPath).root.toLowerCase() !== win32.parse(originalPath).root.toLowerCase()) {
      throw new Error(uiText('无法核实原路径，请刷新或使用系统回收站恢复'));
    }
    if (destination && (!win32.isAbsolute(destination) || !/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+)/i.test(destination) ||
        /(?:^|[\\/])\$recycle\.bin(?:[\\/]|$)/i.test(destination))) throw new Error(uiText('请选择回收站以外的目录'));
    const parent = destination ? win32.resolve(destination) : win32.dirname(originalPath);
    const directory = await stat(parent).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') throw fileError('ENOENT', uiText('原目录不存在，请先创建目录后重试'));
      throw err;
    });
    if (!directory.isDirectory()) throw fileError('ENOTDIR', uiText('原目录已被文件占用'));
    if (!destination && await pathExists(originalPath)) throw fileError('EEXIST', uiText('原路径已被占用，未覆盖已有文件'));
    const source = await lstat(itemPath, { bigint: true });
    if (!source.ino) throw new Error(uiText('无法核实该项目的文件标识，请使用系统回收站恢复'));

    const restoredPath = await move(itemPath, originalPath, destination ? parent : undefined);
    // A racing conflict can produce a Shell-generated sibling. Never infer a
    // successful restore from destination existence alone, even for directories.
    if (win32.dirname(restoredPath).toLowerCase() !== parent.toLowerCase() || await pathExists(itemPath)) {
      throw new Error(uiText('未能确认恢复位置，请刷新回收站并检查原目录'));
    }
    const actual = await lstat(restoredPath, { bigint: true });
    const sameVolume = actual.dev === source.dev;
    if (sameVolume ? actual.ino !== source.ino : !destination || actual.isDirectory() !== source.isDirectory() ||
        (source.isFile() && actual.size !== source.size)) {
      throw new Error(uiText('恢复后的文件标识不匹配，请核对原目录'));
    }
    return { ok: true, data: { restoredPath } };
  } catch (err) {
    const error = err as NodeJS.ErrnoException;
    const code = toFsErrorCode(error.code);
    const message = code === 'EACCES' ? uiText('访问被拒绝，请检查原目录和回收站项目的权限') : error.message;
    return { ok: false, error: { code, message, path: originalPath } };
  }
}
