import { expect, it, vi } from 'vitest';
import { listenExternal } from '../../external-open';
import { useFileStore } from '../file-store';
import { useLayoutStore } from '../layout-store';
import { deferred, seedFiles } from './file-fixtures';

it('drains in order after both thrown and returned errors, including another batch arriving mid-open', async () => {
  const mock = await seedFiles();
  const paths = ['alpha', 'throws', 'missing', 'gamma', 'delta'].map(name => 'C:\\' + name);
  const gate = deferred<void>();
  let notify!: () => void;
  const stop = vi.fn();
  const take = vi.fn().mockResolvedValueOnce(paths.slice(0, 4)).mockResolvedValueOnce(paths.slice(4));
  Object.assign(window.tabula, { windows: {
    takeExternal: take,
    onExternalReady(listener: () => void) { notify = listener; return stop; },
  } });
  mock.fs.stat.mockImplementation(async path => {
    if (path === paths[0]) await gate.promise;
    if (path === paths[1]) throw Error('rejected');
    if (path === paths[2]) return { ok: false, error: { message: 'gone' } };
    return { ok: true, data: { isDirectory: true } };
  });
  const off = listenExternal();
  await vi.waitFor(() => expect(mock.fs.stat).toHaveBeenCalledTimes(1));
  notify();
  expect(take).toHaveBeenCalledTimes(1);
  gate.resolve();
  await vi.waitFor(() => expect(useFileStore.getState().panes.p.currentPath).toBe(paths[4]));
  expect(mock.fs.stat.mock.calls.map(([path]) => path)).toEqual(paths);
  const pane = useLayoutStore.getState().rootLayout;
  expect(pane.type === 'pane' && pane.tabs.slice(1).map(t => t.path)).toEqual([paths[0], paths[3], paths[4]]);
  expect(useFileStore.getState().toasts.map(t => t.message)).toEqual([
    expect.stringContaining(paths[1] + ' · rejected'), expect.stringContaining(paths[2] + ' · gone'),
  ]);
  off?.();
  expect(stop).toHaveBeenCalledOnce();
});
