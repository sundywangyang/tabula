import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

const workspaceRoot = fileURLToPath(new URL('.', import.meta.url));

// Vite clears out/main on every build. Prepare all runtime helpers after writing the bundle.
function buildRuntimeHelpers(): Plugin {
  return {
    name: 'tabula:runtime-helpers',
    closeBundle() {
      for (const script of ['build-ext-host.cjs', 'build-archive.cjs', 'windows-helpers.cjs']) {
        const result = spawnSync(process.execPath, [resolve(workspaceRoot, 'scripts', script)], {
          stdio: 'inherit', cwd: workspaceRoot, windowsHide: true,
        });
        if (result.status !== 0) throw result.error ?? new Error(script + ' failed');
      }
    },
  };
}

export default defineConfig({
  main: {
    plugins: [
      buildRuntimeHelpers(),
      externalizeDepsPlugin({ exclude: ['@tabula/bridge', '@tabula/core', '@tabula/ext-api'] }),
    ],
    resolve: {
      alias: {
        '@tabula/bridge': resolve(workspaceRoot, 'apps/bridge/src'),
        '@tabula/core': resolve(workspaceRoot, 'packages/core/src'),
        '@tabula/ext-api': resolve(workspaceRoot, 'packages/ext-api/src'),
      },
    },
    // PDF.js (pdfjs-dist) 用了顶层 await, electron-vite 当前的 target
    // (chrome87/es2020) 不支持顶层 await, 报错 "Top-level await is not available".
    // PDF.js 保持外部 ESM，由内容搜索动态导入；避免可选 canvas 依赖进入主进程包。
    ssr: {
      noExternal: [],
      external: ['pdfjs-dist'],
    },
    optimizeDeps: {
      exclude: ['pdfjs-dist'],
    },
    build: {
      outDir: 'out/main',
      minify: 'esbuild',
      lib: {
        entry: resolve(workspaceRoot, 'apps/main/src/main/index.ts'),
      },
      rollupOptions: {
        // Prevent @tabula/* workspace packages from being externalized —
        // they are TypeScript source and must be bundled so esbuild processes them
        external: [/^pdfjs-dist(?:\/|$)/],
        // Keep the CommonJS interop runtime separate. A lazy reader importing
        // helpers from the app entry could re-run Electron startup after conf
        // clears the main module cache.
        output: {
          manualChunks(id) {
            if (id === '\0commonjsHelpers.js') return 'commonjs-helpers';
          },
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@tabula/bridge'] })],
    resolve: {
      alias: {
        '@tabula/bridge': resolve(workspaceRoot, 'apps/bridge/src'),
      },
    },
    build: {
      outDir: 'out/preload',
      minify: 'esbuild',
      lib: {
        // P7: 多 entry,主入口 + splash preload
        entry: {
          index: resolve(workspaceRoot, 'apps/main/src/preload/index.ts'),
          'splash-preload': resolve(workspaceRoot, 'apps/main/src/main/infra/splash-preload.ts'),
        },
      },
    },
  },
  renderer: {
    root: resolve(workspaceRoot, 'apps/renderer'),
    resolve: {
      alias: {
        '@tabula/bridge': resolve(workspaceRoot, 'apps/bridge/src'),
        '@tabula/core': resolve(workspaceRoot, 'packages/core/src'),
        '@tabula/ui': resolve(workspaceRoot, 'packages/ui/src'),
        '@tabula/ext-api': resolve(workspaceRoot, 'packages/ext-api/src'),
      },
    },
    plugins: [react()],
    // PDF.js (pdfjs-dist) 用了顶层 await, electron-vite 当前的 target
    // (chrome87/es2020) 不支持顶层 await, 报错 "Top-level await is not available".
    // exclude PDF.js 不进 renderer 预构建, dynamic import 时浏览器原生 ESM 直接加载.
    optimizeDeps: {
      exclude: ['pdfjs-dist'],
    },
    build: {
      outDir: resolve(workspaceRoot, 'out/renderer'),
      minify: 'esbuild',
      rollupOptions: {
        input: resolve(workspaceRoot, 'apps/renderer/index.html'),
      },
    },
  },
});
