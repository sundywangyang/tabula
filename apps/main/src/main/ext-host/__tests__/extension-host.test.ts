// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtensionHost } from '../extension-host';
import { commandSpecs, validateContributions } from '../contributions';

const rpc = vi.hoisted(() => ({
  start: vi.fn(), notify: vi.fn(), stop: vi.fn(), onNotification: vi.fn(), request: vi.fn().mockResolvedValue(undefined),
}));
const discovery = vi.hoisted(() => ({ discoverExtensions: vi.fn() }));
vi.mock('../../store/config', () => ({ getConfig: vi.fn(), setConfig: vi.fn() }));
vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('../plugin-discovery', () => discovery);
vi.mock('../json-rpc-channel', () => ({ JsonRpcChannel: class { constructor() { Object.assign(this, rpc); } } }));

const example = { id: 'example', version: '1', path: '/example', main: 'main.js', enabled: true, activationEvents: ['onStartup'] };

describe('extension host lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    discovery.discoverExtensions.mockResolvedValue([]);
  });

  it('activates on file events, exposes commands, routes providers and disposes registrations individually', async () => {
    const contributes = {
      commands:[{ command:'example.action',title:'Test' }],
      keybindings:[{ command:'example.action',key:'Ctrl+Alt+F9' }],
      configuration:{ properties:{ amount:{ type:'number',minimum:1,maximum:10,default:2 } } },
    };
    discovery.discoverExtensions.mockResolvedValueOnce([{...example,activationEvents:['onFileSystem:file'],contributes}]);
    const host = new ExtensionHost();
    await host.init('/extensions');
    await host.activateOnStartup();
    expect(rpc.start).not.toHaveBeenCalled();
    expect(commandSpecs(host.list())[0]).toMatchObject({id:'example.action',extensionId:'example',defaultCombo:{ctrl:true,alt:true,key:'f9'}});
    await host.fileSystem('/dir','open');
    await host.fileSystem('/dir','change');
    expect(rpc.start).toHaveBeenCalledOnce();
    expect(rpc.notify).toHaveBeenCalledWith('extHost.fileSystem',{path:'/dir',type:'change'});
    expect(host.list()[0].configurationValues).toEqual({amount:2});
    expect(()=>host.configure('example','amount',0)).toThrow();
    host.configure('example','amount',3);
    expect(rpc.notify).toHaveBeenCalledWith('extHost.configuration',expect.objectContaining({key:'amount'}));
    const notify = rpc.onNotification.mock.calls[0][0];
    notify('mainHost.registerPanel',{id:'right',title:'Right',location:'right'});
    notify('mainHost.registerPanel',{id:'bottom',title:'Bottom',location:'bottom'});
    notify('mainHost.provider',{kind:'views',descriptor:{id:'view',name:'View'}});
    notify('mainHost.provider',{kind:'previewers',descriptor:{id:'text',extension:'.txt'}});
    expect(host.getRegisteredPanels().map(p=>p.location)).toEqual(['right','bottom']);
    await host.render('example','previewers','text','/dir/a.txt',12);
    expect(rpc.request).toHaveBeenLastCalledWith('extHost.render',{kind:'previewers',id:'text',path:'/dir/a.txt',windowId:12});
    notify('mainHost.unregister',{kind:'panels',id:'right'});
    notify('mainHost.unregister',{kind:'previewers',id:'text'});
    notify('mainHost.unregister',{kind:'commands',id:'example.action'});
    expect(host.getRegisteredPanels().map(p=>p.location)).toEqual(['bottom']);
    expect(commandSpecs(host.list())).toEqual([]);
    await expect(host.render('example','previewers','text','/dir/a.txt',12)).rejects.toThrow();
    await host.render('example','views','view','/dir',12);
    await host.disable('example');
    await host.fileSystem('/dir','open');
    expect(rpc.start).toHaveBeenCalledOnce();
    host.dispose();
  });

  it('rejects invalid field defaults, theme color values and empty preview selectors', () => {
    expect(()=>validateContributions({configuration:{properties:{limit:{type:'number',minimum:0,default:-1}}}})).toThrow();
    expect(()=>validateContributions({themes:[{id:'color',label:'Color',type:'light',colors:{accent:'url(x)'}}]})).toThrow();
    expect(()=>validateContributions({previewers:[{id:'all'}]})).toThrow();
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

  it('starts one process for concurrent uses of a lazy panel and stops it on disable', async () => {
    discovery.discoverExtensions.mockResolvedValueOnce([{...example, activationEvents:['onCommand:test'],
      contributes: {panels:[{id:'test', title:'Test'}]}}]);
    const host = new ExtensionHost();
    await host.init('/extensions');
    await host.activateOnStartup();
    expect(rpc.start).not.toHaveBeenCalled();
    expect(host.getRegisteredPanels()).toHaveLength(1);
    await Promise.all([host.invokeCommand('test'), host.invokeCommand('test')]);
    expect(rpc.start).toHaveBeenCalledTimes(1);
    expect(rpc.request).toHaveBeenCalledTimes(4);
    expect(rpc.request).toHaveBeenLastCalledWith(expect.any(String), { command: 'test', args: [] });
    await host.disable('example');
    expect(host.getRegisteredPanels()).toEqual([]);
    await expect(host.invokeCommand('test')).rejects.toThrow('Command not found');
    host.dispose();
    expect(rpc.stop).toHaveBeenCalledOnce();
  });

  it('14 · binds layout requests to an enabled manifest and revokes its token when disabled',async()=>{
    discovery.discoverExtensions.mockResolvedValueOnce([{...example,permissions:['layout']}]);
    const host = new ExtensionHost();
    await host.init('/extensions');
    await host.activateOnStartup();
    const {layoutToken} = rpc.request.mock.calls.at(-1)![1];
    const request = (token:string) => rpc.onNotification.mock.calls.at(-1)![0]('mainHost.layout',{
      id:'example',token,requestId:1,method:'panes.getLayout',args:[],
    });
    host.layoutHandler = vi.fn(async()=>({type:'pane',id:'p'}));
    await host.setLayoutAccess('example','allow');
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
    expect(host.get('example').layoutAccess).toBe('ask');
    await host.setLayoutAccess('example','allow');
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
      extensions: [expect.objectContaining(example)], userExtensionsDir: '/extensions',
    });
    expect(rpc.request).toHaveBeenNthCalledWith(2, '$activateExtension', { id: 'example', mainPath: 'main.js', rootPath: '/example' });
  });

  it('routes a shared panel ID to the selected extension and the caller window only', async () => {
    discovery.discoverExtensions.mockResolvedValueOnce(['one','two'].map(id => ({
      ...example, id, activationEvents:['onCommand:panel'], contributes:{panels:[{id:'panel', title:id}]},
    })));
    const send = vi.fn();
    const host = new ExtensionHost(undefined, send);
    await host.init('/extensions');
    await host.invokePanel('two','panel','current',123);
    expect(rpc.request.mock.calls[1][1].id).toBe('two');
    expect(rpc.request.mock.calls[2][1]).toEqual({command:'panel',args:[{panePath:'current'}],windowId:123});
    const notify = rpc.onNotification.mock.calls[0][0];
    notify('mainHost.registerPanel', {id:'panel', title:'two'});
    notify('mainHost.panelData', {panelId:'panel', extensionId:'one', windowId:123, payload:'ok'});
    expect(send).toHaveBeenLastCalledWith('ext:panel-data',expect.objectContaining({extensionId:'two'}),123);
    await host.disable('two');
    await expect(host.invokePanel('two','panel','current',123)).rejects.toThrow('停用');
  });

  it('ignores a late grant after the user has revoked access', async () => {
    discovery.discoverExtensions.mockResolvedValueOnce([{...example, permissions:['layout']}]);
    const host = new ExtensionHost();
    await host.init('/extensions');
    await host.activateOnStartup();
    let grant!: (value: boolean) => void;
    host.promptLayout = () => new Promise(resolve => { grant = resolve; });
    host.layoutHandler = vi.fn();
    rpc.onNotification.mock.calls[0][0]('mainHost.layout', {
      id:example.id,token:rpc.request.mock.calls[1][1].layoutToken,requestId:1,method:'tabs.list',args:[],
    });
    await host.setLayoutAccess(example.id, 'deny');
    grant(true);
    await Promise.resolve();
    expect(host.get(example.id).layoutAccess).toBe('deny');
    expect(host.layoutHandler).not.toHaveBeenCalled();
  });
});
