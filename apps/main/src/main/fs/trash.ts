/**
/**
 * 回收站服务 (P7: 委托给 TrashProvider)
 *
 * 平台特定实现见 providers/trash/{macos,windows,linux}.ts
 * 工厂 getTrashProvider() 按 process.platform 选实现.
 */
import { uiText } from '@tabula/core/locale';
import { basename, isAbsolute, join, parse } from 'node:path';
import { pathExists } from './path-safety';
import type { Result, TrashEmptyResult, TrashListResult, TrashRestoreResult } from '@tabula/bridge';
import { getTrashProvider } from '../providers/trash';

/** 列出回收站内容 (跨平台) */
export async function trashList(): Promise<Result<TrashListResult>> {
  return getTrashProvider().list();
}

/** 从回收站恢复文件 (跨平台) */
export async function trashRestore(
  itemPath: string,
  originalPath?: string,
  directory?: string,
): Promise<TrashRestoreResult> {
  const provider = getTrashProvider();
  if (directory === undefined) return provider.restore(itemPath, originalPath);
  if (!directory || !isAbsolute(directory)) return { ok: false, error: { code: 'UNKNOWN', message: uiText('请选择绝对目录') } };
  if (provider.restoreTo) return provider.restoreTo(itemPath, originalPath, directory);
  const name = basename(originalPath || itemPath);
  const parts = parse(name);
  let destination = join(directory, name);
  try {
    for (let i = 2; await pathExists(destination); i++) destination = join(directory, parts.name + ' (' + i + ')' + parts.ext);
    const result = await provider.restore(itemPath, destination);
    return result.ok ? { ok: true, data: { restoredPath: destination } } : result;
  } catch (error) {
    return { ok: false, error: { code: 'UNKNOWN', message: String(error) } };
  }
}

/** 清空回收站 (跨平台) */
export async function trashEmpty(): Promise<TrashEmptyResult> {
  return getTrashProvider().empty();
}
