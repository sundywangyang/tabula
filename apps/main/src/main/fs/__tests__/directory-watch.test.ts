import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DirectoryWatchManager } from '../directory-watch';
import { watch } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

afterEach(() => { vi.useRealTimers(); });

describe('directory watch subscriptions', () => {
  it('observes an actual external file change', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'tabula-watch-'));
    let manager: DirectoryWatchManager | undefined;
    try {
      const changed = new Promise<unknown>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('目录变化事件超时')), 5000);
        manager = new DirectoryWatchManager((_owner, event) => { clearTimeout(timeout); resolve(event); });
        manager.start(1, 'p', folder, 'live');
      });
      await writeFile(join(folder, '测试.txt'), 'test');
      await expect(changed).resolves.toMatchObject({ paneId: 'p', path: folder, token: 'live' });
    } finally {
      manager?.stopOwner(1);
      await rm(folder, { recursive: true, force: true });
    }
  });
  it('debounces changes and ignores old cleanup when a pane changes directories', () => {
    vi.useFakeTimers();
    const listeners: Array<() => void> = [];
    const watchers: Array<EventEmitter & { close: ReturnType<typeof vi.fn> }> = [];
    const create = vi.fn((_path, _options, callback) => {
      listeners.push(callback);
      const watcher = Object.assign(new EventEmitter(), { close: vi.fn() });
      watchers.push(watcher);
      return watcher;
    }) as unknown as typeof watch;
    const notify = vi.fn();
    const manager = new DirectoryWatchManager(notify, create);
    manager.start(1, 'p', 'A', 'old');
    listeners[0](); listeners[0]();
    manager.start(1, 'p', 'B', 'new');
    manager.stop(1, 'p', 'old');
    listeners[0](); listeners[1](); listeners[1]();
    vi.advanceTimersByTime(200);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(1, { paneId: 'p', path: 'B', token: 'new' });
    expect(watchers[0].close).toHaveBeenCalledOnce();
    manager.stopOwner(1);
    expect(watchers[1].close).toHaveBeenCalledOnce();
  });

  it('batches continuous names with a fixed deadline and always reconciles at idle', () => {
    vi.useFakeTimers();
    const notify = vi.fn();
    let change!: (event: string, name: string | null) => void;
    const manager = new DirectoryWatchManager(notify, ((_path: string, _opts: object, handler: typeof change) => {
      change = handler;
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    }) as unknown as typeof watch);
    manager.start(5, 'p', 'C', 'live', true);
    expect(manager.accepts(6, 'p', 'C', 'live')).toBeFalsy();
    for (let i = 0; i < 5; i++) {
      change('change', i < 3 ? 'x' : 'y');
      vi.advanceTimersByTime(100);
    }
    expect(notify.mock.calls[0][1].names).toEqual(['x', 'y']);
    change('change', 'z');
    vi.advanceTimersByTime(130);
    expect(notify.mock.calls[1][1].names).toEqual(['z']);
    vi.advanceTimersByTime(69);
    expect(notify).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify.mock.calls[2][1].names).toBeUndefined();
    for (let i = 0; i < 5; i++) {
      change('rename', '../escape');
      vi.advanceTimersByTime(100);
    }
    expect(notify.mock.calls[3][1].names).toBeUndefined();
    change('change', null);
    manager.stopOwner(5);
    vi.runAllTimers();
    expect(notify).toHaveBeenCalledTimes(4);
  });

  it('reports watcher failures and releases the subscription', () => {
    const watcher = Object.assign(new EventEmitter(), { close: vi.fn() });
    const notify = vi.fn();
    const manager = new DirectoryWatchManager(notify, (() => watcher) as unknown as typeof watch);
    manager.start(1, 'p', 'A', 'token');
    watcher.emit('error', new Error('unavailable'));
    expect(watcher.close).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(1, { paneId: 'p', path: 'A', token: 'token', error: 'unavailable' });
  });
});
