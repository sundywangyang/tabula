/** Windows uses a fresh, complete snapshot for each read and after every clear. */
import { uiText } from '@tabula/core/locale';
import { win32 } from 'node:path';
import type { Result, TrashEntry, TrashListResult, TrashEmptyResult } from '@tabula/bridge';
import type { TrashProvider } from './types';
import { toFsErrorCode } from './types';
import { enumerateNativeTrash, enumerateShellTrash, enumerateRecycleBin } from './windows-list';
import { clearWindowsDrive, restoreWindowsItem } from './windows-operations';

function appendBatch(entries: TrashEntry[], line: string) {
  let batch: unknown;
  try {
    batch = JSON.parse(line);
  } catch {
    throw new Error(uiText('回收站返回的数据格式无效'));
  }
  if (!Array.isArray(batch)) throw new Error(uiText('回收站返回的数据格式无效'));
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
      throw new Error(uiText('回收站返回的数据格式无效'));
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

function driveOf(item: TrashEntry) {
  return /^([a-z]):\\/i.exec(item.itemPath)?.[1].toUpperCase();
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
      error: { code: toFsErrorCode(failure?.code), message: failure?.message || uiText('回收站读取中断，请重试') },
    };
  }

  restore(itemPath: string, originalPath?: string) {
    return restoreWindowsItem(itemPath, originalPath);
  }

  restoreTo(itemPath: string, originalPath: string | undefined, directory: string) {
    return restoreWindowsItem(itemPath, originalPath, undefined, directory);
  }

  async empty(): Promise<TrashEmptyResult> {
    // Only target volumes with enumerated entries, never every mapped PSDrive.
    const before = await this.list();
    if (!before.ok) return before;
    const drives = new Set(before.data.entries.map(driveOf));
    const errors = new Map<string, string>();
    for (const drive of drives) {
      if (!drive) {
        errors.set(uiText('未知磁盘'), uiText('无法识别回收站位置，未执行清空'));
        continue;
      }
      try {
        await clearWindowsDrive(drive);
      } catch (err) {
        errors.set(drive + ':', (err as Error).message || uiText('清空失败'));
      }
    }

    // A successful Shell call alone does not prove that all entries are gone.
    const after = await this.list();
    if (after.ok) {
      const remaining = new Map<string, number>();
      for (const item of after.data.entries) {
        const drive = driveOf(item);
        const label = drive ? drive + ':' : uiText('未知磁盘');
        remaining.set(label, (remaining.get(label) ?? 0) + 1);
      }
      for (const [label, count] of remaining) {
        if (!errors.has(label)) errors.set(label, uiText('仍有 ') + count + uiText(' 项，请刷新后重试'));
      }
    } else {
      errors.set(uiText('无法核对清空结果'), after.error.message);
    }
    const snapshot = after.ok ? after.data : undefined;
    if (errors.size) {
      const message = Array.from(errors, ([drive, reason]) => drive + ' ' + reason).join('；');
      return { ok: false, error: { code: 'UNKNOWN', message }, snapshot };
    }
    return { ok: true, data: undefined, snapshot };
  }
}
