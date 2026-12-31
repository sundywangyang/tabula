import { uiText } from '@tabula/core/locale';
import type { Result } from '@tabula/bridge';

type Device = Pick<typeof import('fswin'), 'getLogicalDriveListAsync' | 'ejectDriveAsync'>;
const pending = new Set<string>();

/** Check the current volume type again at the privileged boundary. Never force dismount. */
export async function ejectDrive(mount: string, suspend: () => () => void, api?: Device): Promise<Result<void>> {
  const letter = typeof mount === 'string' && /^([a-z]):\\$/i.exec(mount)?.[1].toUpperCase();
  if (!letter || (!api && process.platform !== 'win32')) {
    return { ok: false, error: { code: 'UNKNOWN', message: uiText('不支持弹出此设备') } };
  }
  if (pending.has(letter)) return { ok: false, error: { code: 'EBUSY', message: letter + uiText(': 正在弹出') } };
  pending.add(letter);
  let resume: (() => void) | undefined;
  try {
    const native: Device = api ?? require('fswin');
    if ((await native.getLogicalDriveListAsync())[letter] !== 'REMOVABLE') {
      return { ok: false, error: { code: 'EACCES', message: letter + uiText(': 不是可移除设备或设备已断开') } };
    }
    resume = suspend();
    // fswin's CM_REQUEST_DEVICE_EJECT_W constant is type-only in v3.25.
    if (!await native.ejectDriveAsync(letter, 1)) {
      return { ok: false, error: { code: 'EBUSY', message: letter + uiText(': 设备正在使用或系统拒绝弹出，请关闭占用的文件后重试') } };
    }
    for (let i = 0; i < 15; i++) {
      if (!(letter in await native.getLogicalDriveListAsync())) {
        resume = undefined;
        return { ok: true, data: undefined };
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    return { ok: false, error: { code: 'EBUSY', message: letter + uiText(': 设备仍处于挂载状态，请稍后重试') } };
  } catch (error) {
    return { ok: false, error: { code: 'UNKNOWN', message: letter + uiText(': 弹出失败 · ') + (error as Error).message } };
  } finally {
    pending.delete(letter);
    resume?.();
  }
}
