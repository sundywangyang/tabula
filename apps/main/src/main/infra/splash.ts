/**
 * 启动屏 (P7 Splash)
 *
 * 职责:
 * - 在主进程 bootstrap 阶段创建一个小窗口(无 frame,居中,固定大小)
 * - 加载一个内联 HTML(避免污染 renderer 产物)
 * - 提供 `setProgress(progress, message)` 实时把阶段信息推到 splash
 * - 提供 `closeSplash()` 给 bootstrap 在主窗口 ready 后调用
 * - 提供 `waitForRendererReady()` 由渲染端主动 `splash:ready` 通知(双保险)
 *
 * 主窗口能快速显示时不创建额外的窗口。慢启动时显示最新进度，
 * 主窗口就绪或关闭时取消等待，最迟 5 秒后关闭启动屏。
 */
import { BrowserWindow, app, nativeImage } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IpcChannels } from '@tabula/bridge';
import type { SplashStatus } from '@tabula/bridge';
import { getWindowAppearance, type WindowAppearance } from '../providers/window/appearance';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

const SPLASH_WIDTH = 480;
const SPLASH_HEIGHT = 280;

export function scheduleSplash() {
  let latest: SplashStatus = { progress: 15, message: '用户配置已就绪…' };
  let finished = false;
  let loaded = false;
  const showTimer = setTimeout(() => {
    const win = createSplash();
    win.webContents.once('did-finish-load', () => {
      if (finished) return;
      loaded = true;
      setProgress(latest.progress, latest.message);
    });
  }, 900);
  const timeout = setTimeout(finish, 5000);
  app.once('before-quit', finish);

  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(showTimer);
    clearTimeout(timeout);
    app.removeListener('before-quit', finish);
    if (!splashWindow) return;
    if (!splashWindow.isVisible()) {
      splashWindow.destroy();
      splashWindow = null;
      return;
    }
    setProgress(100, '准备就绪');
    closeSplash();
  }

  return {
    progress(progress: number, message: string) {
      latest = { progress, message };
      if (loaded && !finished) setProgress(progress, message);
    },
    finish,
  };
}

function createSplashHtml(appearance: WindowAppearance): string {
  const icon = nativeImage.createFromPath(app.isPackaged
    ? join(process.resourcesPath, 'resources', '128.png')
    : join(app.getAppPath(), 'build-assets', 'icon', 'png', '128.png')).toDataURL();
  return /* html */ `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';" />
    <title>Tabula</title>
    <style>
      :root {
        color-scheme: ${appearance.theme};
        --bg: ${appearance.background};
        --bg-elev: ${appearance.elevated};
        --fg: ${appearance.foreground};
        --fg-dim: ${appearance.secondary};
        --separator: ${appearance.separator};
        --accent: ${appearance.accent};
      }
      html, body { height: 100%; margin: 0; padding: 0; }
      body {
        background: radial-gradient(ellipse at 50% -30%, color-mix(in srgb, var(--accent) 13%, transparent), transparent 85%), var(--bg);
        color: var(--fg);
        font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        user-select: none;
      }
      .splash {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 13px;
        padding: 18px 78px;
        width: 100%;
        box-sizing: border-box;
      }
      .logo {
        display: flex;
        align-items: center;
        flex-direction: column;
        gap: 4px;
        font-size: 25px;
        line-height: 1.2;
        font-weight: 650;
        letter-spacing: -.7px;
      }
      .logo-mark { width: 94px; height: 94px; }

      .progress-track {
        width: 100%;
        height: 4px;
        background: var(--separator);
        border-radius: 2px;
        overflow: hidden;
        position: relative;
      }
      .progress-fill {
        height: 100%;
        width: 0%;
        background: var(--accent);
        border-radius: 2px;
        transition: width 0.25s ease;
      }
      .progress-track.indeterminate .progress-fill {
        width: 30%;
        position: absolute;
        animation: indeterminate 1.6s ease-in-out infinite;
      }
      @keyframes indeterminate {
        0% { transform: translateX(-100%); }
        100% { transform: translateX(400%); }
      }
      .message {
        font-size: 13px;
        color: var(--fg-dim);
        text-align: center;
        min-height: 18px;
        line-height: 1.4;
      }
      .tip {
        font-size: 11px;
        color: var(--fg-dim);
        margin-top: 6px;
      }
      body.fade-out { opacity: 0; transition: opacity 220ms ease; }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after { animation: none !important; transition: none !important; }
      }
    </style>
  </head>
  <body>
    <div class="splash">
      <div class="logo">
        <img class="logo-mark" src="${icon}" alt="" />
        <span>Tabula</span>
      </div>
      <div class="progress-track indeterminate" id="track">
        <div class="progress-fill" id="fill"></div>
      </div>
      <div class="message" id="msg">正在准备…</div>
      <div class="tip" id="version"></div>
    </div>
    <script>
      (function () {
        var fill = document.getElementById('fill');
        var track = document.getElementById('track');
        var msg = document.getElementById('msg');
        var versionEl = document.getElementById('version');
        var api = window.tabulaSplash;
        if (!api) {
          // 极端情况:preload 没装上
          return;
        }
        api.onProgress(function (status) {
          if (status && typeof status.progress === 'number') {
            track.classList.remove('indeterminate');
            fill.style.width = Math.max(0, Math.min(100, status.progress)) + '%';
          } else {
            track.classList.add('indeterminate');
          }
          if (status && status.message) {
            msg.textContent = status.message;
          }
        });
        api.onMessage(function (payload) {
          if (payload && payload.message) {
            msg.textContent = payload.message;
          }
        });
        // splash 自身绘制完成就告诉主进程
        window.addEventListener('load', function () {
          // 注入版本号(由 main 通过 executeJavaScript 注入;这里给个 fallback)
          setTimeout(function () {
            try { api.markReady(); } catch (e) {}
          }, 30);
        });
      })();
    </script>
  </body>
</html>`;
}

let splashWindow: BrowserWindow | null = null;
let readyResolver: (() => void) | null = null;
let readyPromise: Promise<void> | null = null;

function resolveSplashPreloadPath(): string {
  // dev / build 后,out 结构是:
  //   out/main/index.js
  //   out/preload/index.js
  //   out/preload/splash-preload.js  (multi-entry in electron.vite.config.ts)
  // 所以从 __dirname (out/main) 走 ../preload/splash-preload.js
  return join(__dirname, '../preload/splash-preload.js');
}

export function createSplash(): BrowserWindow {
  if (splashWindow && !splashWindow.isDestroyed()) {
    return splashWindow;
  }

  const appearance = getWindowAppearance();
  splashWindow = new BrowserWindow({
    width: SPLASH_WIDTH,
    height: SPLASH_HEIGHT,
    show: false,
    frame: false,
    transparent: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    backgroundColor: appearance.background,
    webPreferences: {
      preload: resolveSplashPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  splashWindow.setMenu(null);

  // ready promise
  readyPromise = new Promise<void>((resolve) => {
    readyResolver = resolve;
  });

  // 把 SPLASH_HTML 用 data: URL 加载,完全绕开文件系统
  // 不用 loadFile + 临时文件,因为某些环境(沙箱、daemon 改 TEMP)会失败
  const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(createSplashHtml(appearance));
  splashWindow.loadURL(dataUrl).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[splash] loadURL failed:', err);
  });

  // ready-to-show → 显示并注入版本号
  splashWindow.once('ready-to-show', () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    splashWindow.show();
    splashWindow.webContents
      .executeJavaScript(
        `(function(){
          try {
            var el = document.getElementById('version');
            if (el) el.textContent = 'v' + ${JSON.stringify(app.getVersion())};
          } catch(e) {}
        })();`,
        true,
      )
      .catch(() => {
        // 忽略
      });
  });

  return splashWindow;
}

export function getSplash(): BrowserWindow | null {
  return splashWindow;
}

/**
 * 更新 splash 上的进度/消息。
 * progress: 0-100 数字;若传 undefined,走 indeterminate spinner
 */
export function setProgress(progress: number | undefined, message: string): void {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  const status: SplashStatus = { progress, message };
  splashWindow.webContents.send(IpcChannels.SPLASH_PROGRESS, status);
}

export function setMessage(message: string): void {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  splashWindow.webContents.send(IpcChannels.SPLASH_MESSAGE, { message });
}

/** 由渲染端在 main window 真正"显示"后调用,主动通知 main 关闭 splash */
export function markRendererReady(): void {
  if (readyResolver) {
    readyResolver();
    readyResolver = null;
  }
}

export function waitForRendererReady(): Promise<void> {
  return readyPromise ?? Promise.resolve();
}

export function closeSplash(): void {
  if (!splashWindow || splashWindow.isDestroyed()) {
    splashWindow = null;
    return;
  }
  try {
    splashWindow.webContents
      .executeJavaScript(`document.body.classList.add('fade-out');`, true)
      .catch(() => {
        // 忽略
      });
    setTimeout(() => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
      }
      splashWindow = null;
    }, 240);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[splash] close failed:', err);
    try {
      splashWindow?.close();
    } catch {
      // ignore
    }
    splashWindow = null;
  }
}
