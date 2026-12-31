// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync } from 'fflate';
import { ExtensionHost } from '../extension-host';
import { ExtensionCatalog } from '../extension-catalog';
import { isNewer, parseManifest, readExtensionZip, readManifest } from '../plugin-discovery';
import type { ExtensionPreference } from '@tabula/bridge';

vi.mock('electron', () => ({ app: {isPackaged: false, getAppPath: () => process.cwd()}, net: {} }));
vi.mock('../../store/config', () => ({ getConfig: vi.fn(), setConfig: vi.fn() }));
const rpc = vi.hoisted(() => ({ request: vi.fn(), stop: vi.fn() }));
vi.mock('../json-rpc-channel', () => ({ JsonRpcChannel: class {
  request = rpc.request; stop = rpc.stop; start() {} onNotification() {}
} }));

let root: string, dir: string;
let prefs: ExtensionPreference[];
const yes = async () => true;
const make = (version = '1.0.0', id = 'demo') => new Map([
  ['package.json', Buffer.from(JSON.stringify({name: id, version, main: './extension.js',
    permissions: ['layout'], activationEvents: ['onStartup']}))],
  ['extension.js', Buffer.from('exports.activate = () => {}; // ' + version)],
]);
async function createHost() {
  const host = new ExtensionHost(p => { prefs = p; });
  await host.init(dir, prefs);
  return host;
}
beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'tabula-extension-'));
  dir = join(root, 'extensions');
  prefs = [];
  vi.resetAllMocks();
  rpc.request.mockResolvedValue(undefined);
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

it.each(['', '示例/'])('installs a confirmed ZIP with root %s and removes it safely', async prefix => {
  const path = join(root, 'ext.zip');
  await fs.writeFile(path, zipSync(Object.fromEntries([...make()].map(([name, bytes]) => [prefix + name, bytes]))));
  const host = await createHost();
  const files = await readExtensionZip(path);
  expect(await host.install(files, false, async () => false)).toBeNull();
  expect(await fs.readdir(dir)).toEqual([]);
  expect(rpc.request).not.toHaveBeenCalled();
  expect(await host.install(files, false, yes)).toMatchObject({ id: 'demo', enabled: true, builtin: false });
  expect(rpc.request).toHaveBeenCalledTimes(2);
  const remove = vi.fn(async (path: string) => { await fs.rename(path, join(root, 'trash')); });
  await host.uninstall('demo', remove);
  expect(remove).toHaveBeenCalledWith(join(dir, 'demo'));
  expect(host.list().some(e => e.id === 'demo')).toBe(false);
  await expect(host.uninstall('..', remove)).rejects.toThrow();
  await expect(host.uninstall('sample-file-stats', remove)).rejects.toThrow();
  expect(remove).toHaveBeenCalledOnce();
});

it.each(['../other', 'C:/file', '/file', 'invalid\\file', 'con.txt', 'demo/file:stream', 'name.'])(
  'rejects unsafe ZIP entry %s', async name => {
    const path = join(root, 'ext.zip');
    await fs.writeFile(path, zipSync({ [name]: Buffer.from('X'), ...Object.fromEntries(make()) }));
    await expect(readExtensionZip(path)).rejects.toThrow();
  });

it('checks the ZIP checksum, entry count, duplicate paths and symlink mode before staging', async () => {
  const path = join(root, 'ext.zip');
  const files = Object.fromEntries(make());
  const corrupt = zipSync(files, { level: 0 });
  corrupt[Buffer.from(corrupt).indexOf('exports.activate')] ^= 1;
  for (const zip of [corrupt, zipSync({...files, 'EXTENSION.js':Buffer.from('X')}),
    zipSync({ ...files, 'link': [Buffer.from('out'), { os: 3, attrs: 0xa1ff0000 }] }),
    zipSync(Object.fromEntries(Array.from({length:1025}, (_,i) => [String(i),Buffer.alloc(0)])))]) {
    await fs.writeFile(path, zip);
    await expect(readExtensionZip(path)).rejects.toThrow();
  }
});

it('rejects invalid manifests, missing entrypoints and attempts to replace a built-in', async () => {
  const host = await createHost();
  for (const patch of [{name:'../demo'}, {main:'../main.js'}, {permissions:['unknown']}, {version:'latest'}]) {
    expect(() => parseManifest({name:'demo', version:'1.0.0', ...patch}, dir)).toThrow();
  }
  const missing = make();
  missing.delete('extension.js');
  await expect(host.install(missing, false, yes)).rejects.toThrow();
  await expect(host.install(make('99.0.0','sample-file-stats'), false, yes)).rejects.toThrow('内置');
  expect(await fs.readdir(dir)).toEqual([]);
  expect(rpc.request).not.toHaveBeenCalled();
});

it('keeps a working version on failed activation and rejects duplicate or older versions', async () => {
  const host = await createHost();
  await host.install(make(), false, yes);
  const original = await fs.readFile(join(dir, 'demo', 'extension.js'), 'utf8');
  rpc.request.mockImplementationOnce(async () => undefined).mockImplementationOnce(async () => undefined)
    .mockRejectedValueOnce(Error('bad activation'));
  await expect(host.install(make('1.1.0'), false, yes)).rejects.toThrow('bad activation');
  expect(await fs.readFile(join(dir, 'demo', 'extension.js'), 'utf8')).toBe(original);
  expect(host.get('demo')).toMatchObject({version:'1.0.0',enabled:true});
  expect(await fs.readdir(dir)).toEqual(['demo']);
  for (const v of ['1.0.0', '0.9.1']) await expect(host.install(make(v), false, yes)).rejects.toThrow('相同或更高');
  await host.install(make('1.1.0'), false, yes);
  expect((await readManifest(join(dir, 'demo'))).version).toBe('1.1.0');
  expect(host.list().filter(item => item.id === 'demo')).toHaveLength(1);
});

it('persists disabled and denied states but never grants layout on restart or after upgrade', async () => {
  const host = await createHost();
  await host.install(make(), false, yes);
  await host.setLayoutAccess('demo','allow');
  expect((await createHost()).get('demo').layoutAccess).toBe('ask');
  await host.install(make('1.1.0'), false, yes);
  expect(host.get('demo').layoutAccess).toBe('ask');
  await host.setLayoutAccess('demo','deny');
  await host.disable('demo');
  rpc.request.mockClear();
  await host.install(make('1.2.0'), false, yes);
  const second = await createHost();
  await second.activateOnStartup();
  expect(second.get('demo')).toMatchObject({ enabled:false, layoutAccess:'deny', version:'1.2.0' });
  expect(rpc.request).not.toHaveBeenCalled();
  await expect(second.setLayoutAccess('recent-files','allow')).rejects.toThrow();
});

it('does not auto-run a newly copied user extension on discovery', async () => {
  const path = join(dir,'demo');
  await fs.mkdir(path,{recursive:true});
  for (const [name, data] of make()) await fs.writeFile(join(path,name),data);
  const host = await createHost();
  await host.activateOnStartup();
  expect(host.get('demo').enabled).toBe(false);
  expect(rpc.request).not.toHaveBeenCalled();
  await host.enable('demo');
  expect(rpc.request).toHaveBeenCalledTimes(2);
});

it('compares numeric versions and the release order of prereleases', () => {
  expect(isNewer('1.10.0','1.9.1')).toBe(true);
  expect(isNewer('1.0.0-preview.10','1.0.0-preview.9')).toBe(true);
  expect(isNewer('1.0.0','1.0.0-preview.10')).toBe(true);
  expect(isNewer('1.0.0+2','1.0.0+1')).toBe(false);
});

it('verifies every bundled store file, offers online updates only after refresh and survives bad downloads', async () => {
  const base = resolve('extension-store');
  const remote = vi.fn();
  const catalog = new ExtensionCatalog(base, remote);
  const host = await createHost();
  const items = await catalog.list(host.list());
  expect(items.map(m => m.id)).toEqual(['large-files','empty-folders','tab-overview']);
  expect(items.filter(item => item.permissions?.includes('layout')).map(item => item.id)).toEqual(['tab-overview']);
  for (const item of items) await host.install(await catalog.files(item.id),true,yes);
  expect(remote).not.toHaveBeenCalled();
  const [item] = JSON.parse(await fs.readFile(join(base,'catalog.json'),'utf8'));
  const bytes = Buffer.from('exports.activate = () => {}');
  item.version = '2.0.0';
  item.sha256 = createHash('sha256').update(bytes).digest('hex');
  remote.mockResolvedValueOnce(Buffer.from(JSON.stringify([item])))
    .mockResolvedValueOnce(Buffer.from('wrong')).mockResolvedValueOnce(bytes);
  expect((await catalog.list(host.list(),true))[0]).toMatchObject({remote:true,update:true});
  await expect(catalog.files(item.name)).rejects.toThrow('不匹配');
  await host.install(await catalog.files(item.name),true,yes);
  expect(host.get(item.name)).toMatchObject({version:'2.0.0',fromStore:true});
  expect((await catalog.list(host.list()))[0].update).toBe(false);
  remote.mockRejectedValueOnce(Error('offline'));
  await expect(catalog.list(host.list(),true)).rejects.toThrow('offline');
  expect(await catalog.list(host.list())).toHaveLength(3);
  await expect(catalog.files('../other')).rejects.toThrow();
});
