/**
 * 窗口管理器
 *
 * 负责:
 * - 主窗口的创建/恢复
 * - 多窗口支持(预留)
 * - 窗口状态持久化
 *
 * 平台差异(icon / titleBarStyle / autoHideMenuBar)统一从 WindowProvider 取。
 */
import { language } from '@tabula/core/locale';
import { BrowserWindow, shell, app, screen } from 'electron';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WindowBounds } from '@tabula/bridge';
import { getWindowProvider } from '../providers/window';
import { getConfig, setConfig } from '../store/config';
import { getWindowAppearance } from '../providers/window/appearance';
import { showOnFirstFrame } from './first-frame';

export interface CreateWindowOptions {
  initialPath?: string;
  bounds?: WindowBounds;
  sessionId?: string;
  allowLegacy?: boolean;
  onFirstShow?: () => void;
}

export class WindowManager {
  private mainWindow: BrowserWindow | null = null;
  private windows = new Map<string, BrowserWindow>();
  /** P2 v2: 通过 openWithTab 开窗时记下路径,渲染进程启动后取回 */
  private bootPathByWindow = new Map<string, string>();
  private isDev: boolean;
  private sessions = new Map<number, { id: string; allowLegacy: boolean }>();
  private quitting = false;

  constructor(opts: { isDev: boolean }) {
    this.isDev = opts.isDev;
  }

  createMainWindow(opts: CreateWindowOptions): BrowserWindow {
    const display = screen.getPrimaryDisplay();
    const defaultBounds: WindowBounds = {
      width: Math.min(1440, display.workAreaSize.width - 100),
      height: Math.min(900, display.workAreaSize.height - 100),
      x: undefined,
      y: undefined,
    };
    const bounds = { ...defaultBounds, ...opts.bounds };

    // 平台最优 icon: macOS .icns / Windows .ico / 其他 512.png
    // dev 模式从仓库 build-assets/icon/ 取, 打包后从 process.resourcesPath/resources/ 取
    // 用 app.getAppPath() (dev 指向仓库根, prod 指向 asar 根) 替代手算 __dirname/../..
    // (dev 模式 import.meta.url 指向源码而非编译产物, 手算层级容易错)
    const appRoot = app.getAppPath();
    const iconDir = this.isDev
      ? join(appRoot, 'build-assets', 'icon')
      : join(process.resourcesPath, 'resources');
    const winProvider = getWindowProvider();
    const platformIcon = winProvider.getIconPath(iconDir, this.isDev);

    const win = new BrowserWindow({
      ...bounds,
      minWidth: 800,
      minHeight: 500,
      show: false,            // 先隐藏,准备好再显示(避免白闪)
      frame: false,           // 自定义标题栏(现代化)
      titleBarStyle: winProvider.getTitleBarStyle(),
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 18, y: 21 } } : {}),
      backgroundColor: getWindowAppearance().background,
      autoHideMenuBar: winProvider.getAutoHideMenuBar(),
      icon: platformIcon,
      webPreferences: {
        preload: this.resolvePreload(),
        additionalArguments: ['--tabula-lang='+language()],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
      },
    });

    showOnFirstFrame(win, opts.onFirstShow);

    win.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });

    // 加载 URL
    if (this.isDev && process.env.ELECTRON_RENDERER_URL) {
      // eslint-disable-next-line no-console
      console.error('[wm] loading dev URL:', process.env.ELECTRON_RENDERER_URL);
      win.loadURL(process.env.ELECTRON_RENDERER_URL);
    } else {
      const htmlPath = join(__dirname, '../renderer/index.html');
      // eslint-disable-next-line no-console
      if (this.isDev) console.debug('[wm] loading file:', htmlPath);
      win.loadFile(htmlPath);
    }

    if (!this.mainWindow) this.mainWindow = win;
    this.windows.set(win.id.toString(), win);
    this.sessions.set(win.id, { id: opts.sessionId ?? randomUUID(), allowLegacy: opts.allowLegacy ?? false });

    // P2 v2: 记住 boot 路径
    if (opts.initialPath) {
      this.bootPathByWindow.set(win.id.toString(), opts.initialPath);
    }

    win.on('closed', () => {
      const session = this.sessions.get(win.id);
      if (session && !this.quitting && this.windows.size > 1) {
        const saved = getConfig('windowSessionsV1') ?? [];
        setConfig('windowSessionsV1', saved.filter(item => item.id !== session.id));
      }
      this.sessions.delete(win.id);
      this.windows.delete(win.id.toString());
      this.bootPathByWindow.delete(win.id.toString());
      if (this.mainWindow === win) this.mainWindow = this.windows.values().next().value ?? null;
    });

    return win;
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow;
  }

  getWindow(id: string): BrowserWindow | null {
    return this.windows.get(id) ?? null;
  }

  getAllWindows(): BrowserWindow[] {
    return Array.from(this.windows.values());
  }

  prepareForQuit(): void { this.quitting = true; }

  getSession(windowId: number): { id: string; allowLegacy: boolean } | undefined { return this.sessions.get(windowId); }

  /** P2 v2: 取回 openWithTab 传入的初始路径;取完即删 */
  getInitialPath(windowId: string): string | null {
    const p = this.bootPathByWindow.get(windowId) ?? null;
    if (p) this.bootPathByWindow.delete(windowId);
    return p;
  }

  private resolvePreload(): string {
    // dev: __dirname 解析到 out/main,preload 在 out/preload
    return join(__dirname, '../preload/index.js');
  }
}
