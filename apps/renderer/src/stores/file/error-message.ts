import type { FsError } from '@tabula/bridge';
import { uiText } from '@tabula/core/locale';
import { basename } from './paths';

export function fileErrorMessage(error: FsError): string {
  const lock = error.lock;
  if (!lock?.owners.length) return error.message;
  const { name, pid } = lock.owners[0];
  const owner = [name, 'PID ' + pid].filter(Boolean).join(' · ');
  return uiText`“${basename(lock.path)}”正被 ${owner} 使用。请保存并关闭文件后重试。`;
}
