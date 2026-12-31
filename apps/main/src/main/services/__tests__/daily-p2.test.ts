// @vitest-environment node
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileOperations } from '../../fs/operations';
import { UndoManager } from '../../undo/undo-manager';
import { getArchiveProvider } from '../../providers/archive';
import { collectionFiles } from '../collections';
import { editShelf, planShelf } from '../file-shelf';
import { compareFolders, incrementalCopy } from '../folder-compare';
import { FileScanner } from '../scanner';
import { recycleDuplicates } from '../duplicate-cleanup';
import { flags } from '../../fs/attributes';
import { findSyncRoots } from '../sync-roots';
import type { ArchiveProgress, CompareRequest } from '@tabula/bridge';

const parent = resolve('out/test-fixtures');
let root: string, left: string, right: string, operations: FileOperations, request: CompareRequest;
beforeEach(async () => {
  await fs.mkdir(parent, { recursive: true });
  root = await fs.mkdtemp(join(parent, 'p2-'));
  left = join(root, '项目 A');
  right = join(root, '项目 B');
  await fs.mkdir(left);
  await fs.mkdir(right);
  request = { left, right, exclude: ['Temp'], direction: 'left-to-right' };
  operations = new FileOperations(join(root,'backups'), async()=>{}, new UndoManager());
});
afterEach(async () => {
  if (dirname(root) !== parent) throw Error('unexpected fixture');
  await fs.rm(root,{recursive:true,force:true});
});

describe('12 · smart collections', () => {
  it('queries all tagged files, reports missing paths and leaves unrelated labels alone',async()=>{
    const a=join(left,'a.png'), b=join(right,'b.PNG');
    await fs.writeFile(a,'1'); await fs.writeFile(b,'2');
    const tags={ [a]:['待审核'], [b]:['待审核','other'], [join(right,'gone')]:['待审核'] };
    const result=await collectionFiles({id:'tag',kind:'tag',name:'待审核',tag:'待审核'},tags);
    expect(result.items.map(item=>item.path).sort()).toEqual([a,b].sort());
    expect(result.warnings).toHaveLength(1);
    expect(tags[b]).toEqual(['待审核','other']);
  });
  it('refreshes relative dates for each open and deduplicates overlapping roots',async()=>{
    const a=join(left,'a.png'), b=join(right,'b.PNG');
    await fs.writeFile(a,'old');await fs.writeFile(join(right,'else.txt'),'not a PNG');
    const rule={id:'recent',kind:'recent' as const,roots:[root,left],name:'最近',days:7,extension:'png'};
    const now=Date.now();
    expect((await collectionFiles(rule,{},now+1000)).items.map(e=>e.path)).toEqual([a]);
    await fs.writeFile(b,'new');
    await fs.utimes(b,new Date(now+86400000*6),new Date(now+86400000*6));
    expect((await collectionFiles(rule,{},now+86400000*8)).items.map(e=>e.path)).toEqual([b]);
  });
});

describe('file shelf', () => {
  async function reference(path: string) {
    const stat = await fs.stat(path);
    return { path, birthtime: stat.birthtimeMs, isDirectory: stat.isDirectory(),
      fileId: [stat.dev, stat.ino, stat.ctimeMs].join(':') };
  }
  it('deduplicates paths, reserves originals and clears references without touching either source', async () => {
    const other = join(root, 'C');
    await fs.mkdir(other);
    const files = [join(left,'icon.png'),join(other,'icon.png'),join(other,'icon (2).png')];
    for (const [i, file] of files.entries()) await fs.writeFile(file, String(i));
    const refs = await Promise.all(files.map(reference));
    const saved = editShelf([], { add: [...refs, refs[0]] });
    const plan = await planShelf(saved, right);
    expect(plan.map(row => row.destination)).toEqual(['icon.png', 'icon (3).png', 'icon (2).png'].map(x => join(right,x)));
    expect(plan[1].conflict).toBe(true);
    expect(editShelf(saved, { remove: files })).toEqual([]);
    expect(await Promise.all(files.map(path => fs.readFile(path,'utf8')))).toEqual(['0','1','2']);
    expect(await fs.readdir(right)).toEqual([]);
  });
  it('distinguishes edits, replacement, lost files, unavailable parents and recursive copies', async () => {
    const path = join(left, 'source');
    await fs.writeFile(path, 'a');
    const ref = await reference(path);
    await fs.appendFile(path, 'b');
    const [plan] = await planShelf([ref], right);
    expect(plan.state).toBe('ready');
    await fs.rename(path, path + '.old');
    await fs.writeFile(path, 'xy');
    expect((await planShelf([ref]))[0].state).toBe('replaced');
    const blocked = await operations.copy({ sources: [path], destination: right, expectedSources: [plan.version!] });
    expect(blocked.ok).toBe(false);
    expect(await fs.readdir(right)).toEqual([]);
    await fs.unlink(path);
    expect((await planShelf([ref]))[0].state).toBe('missing');
    expect((await planShelf([await reference(left)], left))[0].state).toBe('recursive');
    await fs.rename(left, left + '.offline');
    expect((await planShelf([ref]))[0].state).toBe('offline');
  });
});

describe('14 · directory comparison',()=>{
  it('compares content, skips excluded directories, preserves destination and copies nested additions',async()=>{
    await fs.mkdir(join(left,'Temp'));await fs.writeFile(join(left,'Temp','omit'),'ignored');
    await fs.mkdir(join(left,'dir'));await fs.writeFile(join(left,'dir','new'),'yes');
    await fs.writeFile(join(right,'keep'),'target');
    for(const [dir,body] of [[left,'left'],[right,'also']]) {
      await fs.writeFile(join(dir,'same-time'),body);
      await fs.utimes(join(dir,'same-time'),90000,90000);
    }
    const plan=await compareFolders(request);
    expect(plan.items.find(r=>r.relative==='same-time')).toMatchObject({status:'different',copy:true});
    expect(plan.items.find(r=>r.relative==='keep')).toMatchObject({status:'right',copy:false});
    expect(await fs.readdir(right)).not.toContain('dir');
    expect(await incrementalCopy({...request,version:plan.version},operations)).toBe(3);
    expect(await fs.readFile(join(right,'same-time'),'utf8')).toBe('left');
    expect(await fs.readFile(join(right,'keep'),'utf8')).toBe('target');
    expect(await fs.readFile(join(right,'dir','new'),'utf8')).toBe('yes');
    expect(await fs.readdir(right)).not.toContain('Temp');
    expect((await compareFolders(request)).items.filter(i=>i.copy)).toHaveLength(0);
  });
  it('publishes classified differences without authority to execute, then checks even unselected bytes', async () => {
    const target = join(right, 'unselected');
    await fs.writeFile(target, 'old');
    await fs.writeFile(join(left, 'new'), 'source');
    await fs.writeFile(join(left, 'same'), 'hi');
    await fs.writeFile(join(right, 'same'), 'hi');
    let token: string | undefined;
    const plan = await compareFolders(request, partial => {
      token = partial.version;
      expect(partial.equal).toBe(1);
      expect(partial.items.map(row => row.status)).toEqual(['left', 'right']);
    });
    expect(token).toBe('');
    await expect(incrementalCopy({ ...request, version: token! }, operations)).rejects.toThrow('尚未核对');
    const time = (await fs.stat(target)).mtime;
    await fs.writeFile(target, 'NEW');
    await fs.utimes(target, time, time);
    await expect(incrementalCopy({ ...request, version: plan.version, selected: ['new'] }, operations)).rejects.toThrow('重新比较');
    expect(await fs.readdir(right)).not.toContain('new');
  });
  it('reverses direction and refuses stale plans, including same-size edits',async()=>{
    const a=join(left,'file'),b=join(right,'file');
    await fs.writeFile(a,'abc');await fs.writeFile(b,'def');await fs.utimes(a,90000,90000);
    const first=await compareFolders(request);
    expect(first.items[0]).toMatchObject({status:'right-newer',copy:false});
    request.direction='right-to-left';
    const plan=await compareFolders(request);
    expect(plan.items[0].copy).toBe(true);
    await fs.writeFile(b,'xyz');
    await expect(incrementalCopy({...request,version:plan.version},operations)).rejects.toThrow('发生变化');
    expect(await fs.readFile(a,'utf8')).toBe('abc');
    await incrementalCopy({...request,version:(await compareFolders(request)).version},operations);
    expect(await fs.readFile(a,'utf8')).toBe('xyz');
  });
  it('rejects nested roots and never replaces file/folder conflicts',async()=>{
    await expect(compareFolders({...request,left:root})).rejects.toThrow('互相包含');
    await fs.mkdir(join(left,'folder'));await fs.writeFile(join(left,'folder','file'),'src');
    await fs.writeFile(join(right,'folder'),'target');
    const plan=await compareFolders(request);
    expect(plan.items).toMatchObject([{status:'conflict',copy:false}]);
  });
});

describe('15 · native 7z workflow',()=>{
  const provider=getArchiveProvider();
  // Independent 7-Zip 24.09 fixtures. Same tree in each, -ptest-pass with/without -mhe=on.
  async function pack(type: 'plain' | 'encrypted' | 'dataEncrypted' = 'plain') {
    const samples = {
      plain: 'N3q8ryccAASDIz3PnQAAAAAAAAAiAAAAAAAAAGnvK8ABABBvdGhlcuWGheWuuXNlY29uZAAAAIEzB64Pz0tvjAfIQ39Bsfr95GF56XUf+IdIAHOig9JH5y4Sl5ZRdLkeFLoUi7Y8K9Bz4HYj2G9QBlFkDd8dhDeFoOBJzPUE76aNA4YM1klRpwK4UmqpC0nDUvfMd+O3adc24WouLbNrW9TlJ8xKYXgSgilHK7VWnt/2GhQ6q4FFACZwBwAAFwYVAQmAiAAHCwEAASMDAQEFXQAQAAAMgNYKAWff/28AAA==',
      encrypted: 'N3q8ryccAASj/tgpwAAAAAAAAAA+AAAAAAAAAPBCCDclwDCivVA5fxE3xuSZwARutQPiYSR11Y2NF46gKmDs2vEjKDPAmDGg7lVAxYEQK+M0FLTvS4XW82yrozj5Y/Sy4He3bXGgXrEzQHKcz4JQyllAUKsQAtrdshC1wK9LkoAdU9oE9UPnnqkzfy01KNtBMeFGdQstdbxL95hreUcucOqMha+oDfwbBX1nTQ42YvWrmsXDmnIBCQMlUf3DEEwjop5m9sTAhVTOFHgv4NWJ8Lr43K7ruRU9vghB61Tn1y8XBiABCYCgAAcLAQACJAbxBwESUw9tv8YRIcJYNHwH4JH7oi1YIwMBAQVdABAAAAEADICfgOYKAemyIgcAAA==',
      dataEncrypted: 'N3q8ryccAASBPwZ3vwAAAAAAAAAiAAAAAAAAAKFB4SNJWxeAGczuoK6vGrhUO0SLZTvV71yZFuAzniRFJxOQBAAAgTMHrg/QDrA8nzkQnJ+m1TPasi6w6XRpRgvJKwp2DDt+uS8iPdEW2kV6xiY3cwwC17q9wGYfhX02S/bw4sVNMPVv4cr5kxwPC55SycHAlUBcHIZvZ7WjK39lhNk3u2MIlKXz0iXWy4onKlL5xb77KDBh1YU3ohSPnQeLBkzV90YP7KdxvGfMFv2cNFi75CFTT79rmmxrPGpiEZEAABcGIAEJgJ8ABwsBAAEjAwEBBV0AEAAADIDmCgHaqJcxAAA=',
    };
    const archive=join(left,'压缩 包.7z');
    await fs.writeFile(archive, Buffer.from(samples[type], 'base64'));
    return archive;
  }
  async function extract(archive:string,selectedEntries:string[],cancel=false,password?:string) {
    const result=await provider.extract({archive,destination:right,selectedEntries,password});
    if(!result.ok)throw Error(result.error.message);
    const id=result.data.jobId;
    if(cancel)await provider.cancelJob(id);
    let final:ArchiveProgress|undefined;
    await vi.waitFor(async()=>{
      const state=await provider.getJob(id);
      if(!state.ok||!['error','done','cancelled'].includes(state.data.phase))throw Error('pending');
      final=state.data;
    },{timeout:6500,interval:15});
    return final!;
  }
  it('asks for the header password and extracts only the exact Unicode file',async()=>{
    const archive=await pack('encrypted');
    expect(await provider.list(archive,'bad')).toMatchObject({ok:false,error:{code:'ARCHIVE_ENCRYPTED'}});
    expect(await provider.list(archive,'test-pass')).toMatchObject({ok:true,data:{format:'7z',totalEntries:4}});
    const chosen='中文 目录/第一项.txt';
    expect(await extract(archive,[chosen],false,'test-pass')).toMatchObject({phase:'done',processed:1});
    expect(await fs.readFile(join(right,chosen),'utf8')).toBe('内容');
    expect(await fs.readdir(join(right,'中文 目录'))).toEqual(['第一项.txt']);
    expect(await fs.readdir(right)).toEqual(['中文 目录']);
  });
  it('requires the password for encrypted data even when the listing is public',async()=>{
    const archive=await pack('dataEncrypted');
    expect(await provider.list(archive)).toMatchObject({ok:true,data:{totalEntries:4}});
    for(const password of [undefined,'bad']) {
      expect(await extract(archive,[],false,password)).toMatchObject({phase:'error',error:{code:'ARCHIVE_ENCRYPTED'}});
      expect(await fs.readdir(right)).toEqual([]);
    }
    expect(await extract(archive,[],false,'test-pass')).toMatchObject({phase:'done'});
    expect(await fs.readFile(join(right,'中文 目录/第二项.txt'),'utf8')).toBe('second');
  });
  it('discards the entire 7z job if a member fails its checksum',async()=>{
    const archive=await pack();
    const bytes=await fs.readFile(archive);
    const offset=bytes.indexOf(Buffer.from('内容'));
    expect(offset).toBeGreaterThan(0);
    bytes[offset]^=1;
    await fs.writeFile(archive,bytes);
    expect(await extract(archive,[])).toMatchObject({phase:'error',error:{code:'ARCHIVE_INVALID'}});
    expect(await fs.readdir(right)).toEqual([]);
  });
  it('cancels in-flight decode, rejects missing members and preflights all conflicts',async()=>{
    const archive=await pack();
    expect((await extract(archive,['中文 目录'],true)).phase).toBe('cancelled');
    expect((await extract(archive,['not-there'])).phase).toBe('error');
    expect(await fs.readdir(right)).toEqual([]);
    await fs.writeFile(join(right,'other.txt'),'existing');
    expect(await extract(archive,[])).toMatchObject({phase:'error',error:{code:'DESTINATION_EXISTS'}});
    expect(await fs.readFile(join(right,'other.txt'),'utf8')).toBe('existing');
    expect(await fs.readdir(right)).toEqual(['other.txt']);
    expect(await extract(archive,['中文 目录'])).toMatchObject({phase:'done',processed:3});
  });
});

describe('16 · duplicate file review',()=>{
  const group=async()=>{
    await fs.writeFile(join(left,'keep'),'first');
    await fs.writeFile(join(right,'copy'),'first');
    return (await new FileScanner().duplicates({root,jobId:'test'})).items[0];
  };
  it('refuses an empty survivor set, duplicate requests, and changes to the survivor',async()=>{
    const g=await group(), trash=vi.fn();
    await expect(recycleDuplicates([{group:g,remove:g.paths}],trash)).rejects.toThrow('至少保留');
    const pick={group:g,remove:[join(right,'copy')]};
    await expect(recycleDuplicates([pick,pick],trash)).rejects.toThrow('重复路径');
    await fs.writeFile(join(left,'keep'),'other');
    await expect(recycleDuplicates([pick],trash)).rejects.toThrow('变化');
    expect(trash).not.toHaveBeenCalled();
  });
  it('rechecks the target, then transfers only the chosen copy using the trash provider',async()=>{
    const g=await group(), path=join(right,'copy');
    const trash=vi.fn(async (p:string)=>fs.rename(p,join(root,'recycled')));
    await fs.writeFile(path,'other');
    await expect(recycleDuplicates([{group:g,remove:[path]}],trash)).rejects.toThrow('变化');
    expect(trash).not.toHaveBeenCalled();
    const next=await group();
    expect(await recycleDuplicates([{group:next,remove:[path]}],trash)).toEqual({removed:[path]});
    expect(await fs.readFile(join(left,'keep'),'utf8')).toBe('first');
    expect(await fs.readFile(join(root,'recycled'),'utf8')).toBe('first');
  });
});

describe('17 · online files',()=>{
  it('distinguishes recall-only, hydrated and ordinary entries',()=>{
    const common={IS_HIDDEN:false,IS_SYSTEM:false};
    expect(flags({...common,IS_OFFLINE:true}).cloudState).toBe('online');
    expect(flags({...common,IS_RECALL_ON_OPEN:true}).cloudState).toBe('online');
    expect(flags({...common,IS_RECALL_ON_DATA_ACCESS:true,IS_PINNED:true}).cloudState).toBe('online');
    expect(flags({...common,REPARSE_POINT_TAG:'CLOUD_1'}).cloudState).toBe('local');
    expect(flags(common)).toEqual({});
  });
  it('discovers environment, registered sync roots and Dropbox without accessing their contents',async()=>{
    await fs.mkdir(join(root,'Dropbox'));
    await fs.writeFile(join(root,'Dropbox','info.json'),JSON.stringify({personal:{path:left}}));
    const extra=join(root,'not-mounted');
    const roots=await findSyncRoots({ OneDrive:right,LOCALAPPDATA:root },async()=>[{name:'another',path:right},{name:'offline',path:extra}]);
    expect(roots.map(r=>r.path)).toEqual([right,left,extra]);
  });
});

it('copies only reviewed items, creates needed parents, and rejects stale or ineligible selections', async () => {
  await fs.mkdir(join(left,'sub'));
  const file = join('sub','a');
  await fs.writeFile(join(left,file),'yes');
  await fs.writeFile(join(left,'skip'),'updated');
  await fs.writeFile(join(right,'skip'),'original');
  await fs.utimes(join(right,'skip'),100,100);
  await fs.writeFile(join(right,'target'),'right');
  const plan = await compareFolders(request);
  expect(plan.items.find(r=>r.relative===file)?.bytes).toBe(3);
  const args = {...request,version:plan.version,selected:[file]};
  await expect(incrementalCopy({...args,selected:['target']},operations)).rejects.toThrow('单向复制计划');
  expect(await incrementalCopy(args,operations)).toBe(1);
  expect(await fs.readFile(join(right,file),'utf8')).toBe('yes');
  expect(await fs.readFile(join(right,'skip'),'utf8')).toBe('original');
  const later = await compareFolders(request);
  await fs.writeFile(join(right,'skip'),'external');
  await expect(incrementalCopy({...args,selected:['skip'],version:later.version},operations)).rejects.toThrow('重新比较');
  expect(await fs.readFile(join(right,'skip'),'utf8')).toBe('external');
});
