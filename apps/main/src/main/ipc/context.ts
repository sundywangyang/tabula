import type { WindowManager } from '../window/window-manager';

export interface IpcContext {
  windowManager: WindowManager;
  isExternalLaunch?: boolean;
}
