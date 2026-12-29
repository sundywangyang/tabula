// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtensionHost } from '../extension-host';

const rpc = vi.hoisted(() => ({
  start: vi.fn(), notify: vi.fn(), stop: vi.fn(), onNotification: vi.fn(), request: vi.fn().mockResolvedValue(undefined),
}));
const discovery = vi.hoisted(() => ({ discoverExtensions: vi.fn(), installExtension: vi.fn(), uninstallExtension: vi.fn() }));
vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('../plugin-discovery', () => discovery);
vi.mock('../json-rpc-channel', () => ({ JsonRpcChannel: class { constructor() { Object.assign(this, rpc); } } }));

const example = { id: 'example', version: '1', path: '/example', main: 'main.js', enabled: true, activationEvents: ['onStartup'] };

describe('extension host lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    discovery.discoverExtensions.mockResolvedValue([]);
    discovery.installExtension.mockResolvedValue(example);
  });

  it('keeps an empty profile usable without a child process', async () => {
    const host = new ExtensionHost();
    await host.init('/extensions');
    await host.activateOnStartup();
    expect(host.initialized).toBe(true);
    expect(host.list()).toEqual([]);
    expect(host.getRegisteredPanels()).toEqual([]);
    await expect(host.invokeCommand('missing')).rejects.toThrow('Command not found');
    expect(rpc.start).not.toHaveBeenCalled();
    expect(rpc.request).not.toHaveBeenCalled();
  });

  it('starts once when extensions are installed into an empty profile', async () => {
    const host = new ExtensionHost();
    await host.init('/extensions');
    discovery.installExtension.mockResolvedValueOnce(example).mockResolvedValueOnce({ ...example, id: 'other' });
    await Promise.all([host.install('a', '/extensions'), host.install('b', '/extensions')]);
    expect(rpc.start).toHaveBeenCalledTimes(1);
    expect(rpc.request).toHaveBeenCalledTimes(1);
    await host.invokeCommand('test');
    expect(rpc.request).toHaveBeenLastCalledWith(expect.any(String), { command: 'test', args: [] });
    host.dispose();
    expect(rpc.stop).toHaveBeenCalledOnce();
  });

  it('14 · binds layout requests to an enabled manifest and revokes its token when disabled',async()=>{
    discovery.discoverExtensions.mockResolvedValueOnce([{...example,permissions:['layout']}]);
    const host = new ExtensionHost();
    await host.init('/extensions');
    await host.activateOnStartup();
    const {layoutToken} = rpc.request.mock.calls.at(-1)![1];
    const request = (token:string) => rpc.onNotification.mock.calls[0][0]('mainHost.layout',{
      id:'example',token,requestId:1,method:'panes.getLayout',args:[],
    });
    host.layoutHandler = vi.fn(async()=>({type:'pane',id:'p'}));
    request('other');
    expect(host.layoutHandler).not.toHaveBeenCalled();
    expect(rpc.notify).toHaveBeenLastCalledWith('extHost.layoutResult',expect.objectContaining({error:expect.stringContaining('PERMISSION_DENIED')}));
    request(layoutToken);
    await Promise.resolve();
    expect(rpc.notify).toHaveBeenLastCalledWith('extHost.layoutResult',{requestId:1,value:{type:'pane',id:'p'}});
    await host.disable('example');
    request(layoutToken);
    await host.enable('example');
    request(layoutToken);
    expect(host.layoutHandler).toHaveBeenCalledOnce();
    const next = rpc.request.mock.calls.at(-1)![1].layoutToken;
    expect(next).not.toBe(layoutToken);
    request(next);
    expect(host.layoutHandler).toHaveBeenCalledTimes(2);
  });

  it('initializes the channel before activating discovered startup extensions', async () => {
    discovery.discoverExtensions.mockResolvedValueOnce([example]);
    const host = new ExtensionHost();
    await host.init('/extensions');
    await host.activateOnStartup();
    expect(rpc.start).toHaveBeenCalledOnce();
    expect(rpc.request).toHaveBeenNthCalledWith(1, 'extHost.initialize', {
      extensions: [example], userExtensionsDir: '/extensions',
    });
    expect(rpc.request).toHaveBeenNthCalledWith(2, '$activateExtension', { id: 'example', mainPath: 'main.js', rootPath: '/example' });
  });
});
