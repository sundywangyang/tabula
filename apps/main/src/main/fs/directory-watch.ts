import { uiText } from '@tabula/core/locale';
import { watch, type FSWatcher } from 'node:fs';

import type { DirectoryWatchEvent } from '@tabula/bridge';

export const MAX_WATCH_NAMES = 64;
const IDLE_MS = 200;
const DRAIN_MS = 130;
export const validWatchName = (name: unknown): name is string =>
  typeof name === 'string' && name.length > 0 && name.length <= 255 && !/[\\/:*?"<>|\x00-\x1f\ufffd]|[. ]$/.test(name);

type WatchEntry = {
  owner: number; paneId: string; path: string; token: string; watcher: FSWatcher;
  incremental: boolean; names: Set<string>; uncertain?: boolean; streaming?: boolean;
  timer?: ReturnType<typeof setTimeout>; batch?: ReturnType<typeof setTimeout>;
};

/** One watcher per window and pane. Tokens prevent stale cleanup removing a newer watcher. */
export class DirectoryWatchManager {
  private entries = new Map<string, WatchEntry>();
  constructor(private readonly notify: (owner: number, event: DirectoryWatchEvent) => void, private readonly createWatcher = watch, private readonly onName?: (path:string, name:string) => void) {}

  start(owner: number, paneId: string, path: string, token: string, incremental = false): void {
    if (!paneId || !path || !token) throw new Error(uiText('目录监听参数无效'));
    const key = `${owner}:${paneId}`;
    this.close(key);
    const event = { paneId, path, token };
    const watcher = this.createWatcher(path, { persistent: false }, (kind, name) => {
      const entry = this.entries.get(key);
      if (!entry || entry.watcher !== watcher) return;
      if (kind === 'rename' && name) this.onName?.(path, String(name));
      if (incremental && !entry.uncertain) {
        if (validWatchName(name)) entry.names.add(name);
        else entry.uncertain = true;
        if (entry.names.size > MAX_WATCH_NAMES) entry.uncertain = true;
      }

      // The deadline never moves. A trailing full read reconciles lost and
      // coalesced notifications even when all provisional updates succeeded.
      const flush = () => {
        if (this.entries.get(key) !== entry) return;
        clearTimeout(entry.batch);
        entry.batch = undefined;
        entry.streaming = true;
        const names = incremental && !entry.uncertain ? [...entry.names] : undefined;
        entry.names.clear();
        entry.uncertain = false;
        this.notify(owner, names ? { ...event, names } : event);
      };
      if (!entry.batch) entry.batch = setTimeout(flush, incremental ? 500 : 1500);
      const reconcile = () => {
        if (this.entries.get(key) !== entry) return;
        clearTimeout(entry.batch);
        entry.batch = entry.timer = undefined;
        entry.streaming = entry.uncertain = false;
        entry.names.clear();
        this.notify(owner, event);
      };
      clearTimeout(entry.timer);
      if (entry.streaming && incremental) {
        // Give the last partial batch a head start within the normal quiet
        // interval. The queue serializes a slow batch with the full read.
        entry.timer = setTimeout(() => {
          if (this.entries.get(key) !== entry) return;
          if (entry.batch && !entry.uncertain && entry.names.size) flush();
          entry.timer = setTimeout(reconcile, IDLE_MS - DRAIN_MS);
        }, DRAIN_MS);
      } else entry.timer = setTimeout(reconcile, IDLE_MS);
    });
    this.entries.set(key, { owner, paneId, path, token, watcher, incremental, names: new Set() });
    watcher.on('error', (error) => {
      if (this.entries.get(key)?.watcher !== watcher) return;
      this.close(key);
      this.notify(owner, { ...event, error: error.message });
    });
  }

  accepts(owner: number, paneId: string, path: string, token: string) {
    const entry = this.entries.get(`${owner}:${paneId}`);
    return entry?.incremental && entry.path === path && entry.token === token;
  }

  suspendDrive(mount: string) {
    const stopped = [...this.entries].filter(([, entry]) => entry.path.toLowerCase().startsWith(mount.toLowerCase()));
    for (const [key] of stopped) this.close(key);
    return () => {
      for (const [key, { owner, paneId, path, token, incremental }] of stopped) {
        if (this.entries.has(key)) continue;
        try { this.start(owner, paneId, path, token, incremental); }
        catch (error) { this.notify(owner, { paneId, path, token, error: String(error) }); }
      }
    };
  }

  stop(owner: number, paneId: string, token: string): void {
    const key = `${owner}:${paneId}`;
    if (this.entries.get(key)?.token === token) this.close(key);
  }

  stopOwner(owner: number): void {
    for (const key of this.entries.keys()) if (key.startsWith(`${owner}:`)) this.close(key);
  }

  private close(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (entry.timer) clearTimeout(entry.timer);
    clearTimeout(entry.batch);
    entry.watcher.close();
  }
}
