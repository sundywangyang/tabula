/**
 * Linux WindowProvider — .png icon + hidden 标题栏 + autoHideMenuBar.
 */
import type { WindowProvider, TitleBarStyle } from './types';

export class LinuxWindowProvider implements WindowProvider {
  getIconPath(iconDir: string, isDev: boolean): string {
    return isDev ? `${iconDir}/png/512.png` : `${iconDir}/icon.png`;
  }

  getTitleBarStyle(): TitleBarStyle {
    return 'hidden';
  }

  getAutoHideMenuBar(): boolean {
    return true;
  }

  setDockIcon(_iconPath: string): void {
    // Linux 无 dock 概念, no-op
  }

  getQuitOnAllWindowsClosed(): boolean {
    return true;
  }

  getDefaultRootPath(): string {
    return '/';
  }
}
