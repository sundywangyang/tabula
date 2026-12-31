import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TabulaAPI } from '@tabula/bridge';
import { ExtensionManager } from '../ExtensionManager';

const mock = vi.hoisted(() => ({ openTab: vi.fn(), close: vi.fn() }));
vi.mock('../../../stores/layout-store', () => ({
  useLayoutStore: { getState: () => ({ activePaneId: 'here', pane: { openTab: mock.openTab } }) },
}));
vi.mock('../../../stores/file-store', () => ({ makeFolderTab: (path: string) => ({ type: 'folder', path }) }));

let host: HTMLDivElement;
let root: Root;
const builtin = {id:'sample-file-stats',displayName:'文件统计',version:'1.1.0',enabled:true,builtin:true};
const plugin = {id:'example',displayName:'自定义扩展',version:'1.0.0',enabled:true,permissions:['layout']};
const api = {
  list: vi.fn(), catalog: vi.fn(), onChanged: vi.fn(), directory: vi.fn(), install: vi.fn(),
  enable: vi.fn(), disable: vi.fn(), setLayoutAccess: vi.fn(), uninstall: vi.fn(),
};
const pickFile = vi.fn();
const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
const ok = { ok:true, data:undefined };
const cancel = { ok:false, error:{ code:'ABORT_ERR', message:'cancel' } };
const example = '[data-extension=example] ';

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  api.list.mockResolvedValue([builtin,plugin]);
  api.catalog.mockResolvedValue([{...plugin, version:'2.0.0', update:true}, {id:'other',displayName:'Other',version:'1.0.0'}]);
  api.onChanged.mockReturnValue(vi.fn());
  window.tabula = { extensions:api, fs:{pickFile} } as unknown as TabulaAPI;
  await act(async () => root.render(<StrictMode><ExtensionManager onClose={mock.close}/></StrictMode>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('opens the extension directory as a Tabula tab, with no network on mount', async () => {
  expect(api.catalog.mock.calls.every(args => args.length === 0)).toBe(true);
  api.directory.mockResolvedValue('C:/profile/extensions');
  await click('.em-heading button');
  expect(mock.openTab).toHaveBeenCalledWith('here', { type:'folder',path:'C:/profile/extensions' });
  expect(mock.close).toHaveBeenCalledOnce();
});

it('distinguishes store installs and updates, and keeps the catalog on network failure', async () => {
  expect(host.querySelector('[data-extension=sample-file-stats] .em-remove')).toBeNull();
  expect(host.textContent).toContain('更新至 2.0.0');
  api.install.mockResolvedValue(cancel);
  await click(example + '.primary');
  expect(api.install).toHaveBeenCalledWith('example','store');
  await click('.em-segment button:last-child');
  api.catalog.mockRejectedValueOnce(Error('offline'));
  await click('.em-nav .em-text');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('仍可安装');
  await click('[data-extension=other] .primary');
  expect(api.install).toHaveBeenLastCalledWith('other','store');
});

it('handles cancel, rejected ZIP, and accepted ZIP with a reloaded list', async () => {
  pickFile.mockResolvedValueOnce(null).mockResolvedValue('file.zip');
  const zip = '.em-heading button:last-child';
  await click(zip);
  expect(api.install).not.toHaveBeenCalled();
  api.install.mockResolvedValueOnce({ok:false,error:{code:'UNKNOWN',message:'扩展清单无效'}});
  await click(zip);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('清单无效');
  api.install.mockResolvedValue({ok:true, data:plugin});
  await click(zip);
  expect(api.install).toHaveBeenCalledWith('file.zip','zip');
  expect(host.textContent).toContain('已启用');
});

it('updates permission controls, switches and uninstall state only from the host', async () => {
  await click(example+'.em-tools button');
  const select = host.querySelector<HTMLSelectElement>(example+'select')!;
  api.setLayoutAccess.mockResolvedValue(ok);
  await act(async () => { select.value='deny'; select.dispatchEvent(new Event('change',{bubbles:true})); });
  expect(api.setLayoutAccess).toHaveBeenCalledWith(plugin.id,'deny');
  api.disable.mockResolvedValue(ok);
  api.list.mockResolvedValue([builtin,{...plugin,enabled:false}]);
  await click(example+'[role=switch]');
  expect(api.disable).toHaveBeenCalledWith(plugin.id);
  expect(host.querySelector(example+'[role=switch]')?.getAttribute('aria-checked')).toBe('false');
  api.uninstall.mockResolvedValueOnce(cancel).mockResolvedValueOnce(ok);
  await click(example+'.em-remove');
  expect(host.querySelector(example+'.em-name')?.textContent).toContain('自定义扩展');
  api.list.mockResolvedValue([builtin]);
  await click(example+'.em-remove');
  expect(host.querySelector('[data-extension=example]')).toBeNull();
  expect(host.querySelector('[role=status]')?.textContent).toContain('已卸载「自定义扩展」');
});
