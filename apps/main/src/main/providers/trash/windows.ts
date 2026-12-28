/**
 * Windows 回收站按当前用户的索引、Shell 枚举、PowerShell 的顺序尝试读取。
 * 恢复和清空仍由原有 Shell 流程处理。
 */
import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import type { Result, TrashEntry, TrashListResult } from '@tabula/bridge';
import type { TrashProvider } from './types';
import { toFsErrorCode } from './types';
import { enumerateNativeTrash, enumerateShellTrash, enumerateRecycleBin } from './windows-list';

const execFileAsync = promisify(execFile);

/** 把多行 PowerShell 命令拼成单行 -Command 字符串 (转义内部双引号) */
function psInline(script: string): string {
  return script.replace(/"/g, '\\"');
}

function appendBatch(entries: TrashEntry[], line: string) {
  let batch: unknown;
  try {
    batch = JSON.parse(line);
  } catch {
    throw new Error('回收站返回的数据格式无效');
  }
  if (!Array.isArray(batch)) throw new Error('回收站返回的数据格式无效');
  for (const item of batch) {
    // The native reader already has the complete original path. Keep its
    // parsed object instead of splitting and rebuilding every path in JS.
    if (item && typeof item.itemPath === 'string' && item.itemPath &&
        (typeof item.originalPath === 'string' || item.originalPath === null) &&
        typeof item.name === 'string' && item.name && typeof item.isDirectory === 'boolean' &&
        Number.isFinite(item.deletedTime) && Number.isFinite(item.size)) {
      entries.push(item);
      continue;
    }
    // PowerShell and earlier bundled readers send a directory and a name.
    if (!item || typeof item.recyclePath !== 'string' || !item.recyclePath) {
      throw new Error('回收站返回的数据格式无效');
    }
    const name = item.name || win32.basename(item.recyclePath);
    entries.push({
      itemPath: item.recyclePath,
      originalPath: item.originalDir && item.name ? win32.join(item.originalDir, item.name) : null,
      name,
      deletedTime: Number(item.deletedTime ?? 0),
      size: Number(item.size ?? 0),
      isDirectory: Boolean(item.isDir),
    });
  }
}

type Reader = () => AsyncIterable<string> | Promise<string>;

async function readEntries(read: Reader): Promise<TrashEntry[]> {
  const batches = await read();
  const entries: TrashEntry[] = [];
  for await (const batch of typeof batches === 'string' ? [batches] : batches) {
    appendBatch(entries, batch);
  }
  return entries;
}

export class WindowsTrashProvider implements TrashProvider {
  private readonly readers: Reader[];

  constructor(...readers: Reader[]) {
    this.readers = readers.length ? readers : [enumerateNativeTrash, enumerateShellTrash, enumerateRecycleBin];
  }

  async list(): Promise<Result<TrashListResult>> {
    let failure: NodeJS.ErrnoException | undefined;
    for (const read of this.readers) {
      try {
        // A failed native read must never be combined with the fallback snapshot.
        const entries = await readEntries(read);
        return { ok: true, data: { entries, total: entries.length } };
      } catch (err) {
        failure = err as NodeJS.ErrnoException;
      }
    }
    return {
      ok: false,
      error: { code: toFsErrorCode(failure?.code), message: failure?.message || '回收站读取中断，请重试' },
    };
  }

  async restore(itemPath: string, _originalPath?: string): Promise<Result<void>> {
    try {
      const ps = [
        '$s=New-Object -Com Shell.Application',
        '$rb=$s.Namespace(0xa)',
        '$item=$rb.ParseName("' + itemPath.replace(/"/g, '') + '")',
        'if($item){$item.InvokeVerb($item.Verbs().Item(0).Name)}',
        'if(-not $item){exit 1}',
      ].join(';');
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psInline(ps)],
        { encoding: 'utf-8', timeout: 30_000, windowsHide: true },
      );
      return { ok: true, data: undefined };
    } catch (err) {
      const msg = String((err as Error).message ?? '');
      if (msg.includes('exit code 1') || (err as any).status === 1) {
        return {
          ok: false,
          error: { code: 'ENOENT', message: `Item not found in recycle bin: ${itemPath}` },
        };
      }
      return {
        ok: false,
        error: {
          code: toFsErrorCode((err as NodeJS.ErrnoException).code),
          message: (err as Error).message,
        },
      };
    }
  }

  async empty(): Promise<Result<void>> {
    try {
      const ps = 'Get-PSDrive -PSProvider FileSystem | ForEach-Object { if($_.Root){Clear-RecycleBin -DriveLetter $_.Name[0] -Force -ErrorAction SilentlyContinue} }';
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psInline(ps)],
        { encoding: 'utf-8', timeout: 60_000, windowsHide: true },
      );
      return { ok: true, data: undefined };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: toFsErrorCode((err as NodeJS.ErrnoException).code),
          message: (err as Error).message,
        },
      };
    }
  }
}
