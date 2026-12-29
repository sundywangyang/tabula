// @vitest-environment node
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SevenZip from '7z-wasm';
import { FileOperations } from '../../fs/operations';
import { UndoManager } from '../../undo/undo-manager';
import { getArchiveProvider } from '../../providers/archive';
import { collectionFiles } from '../collections';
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
  async function pack(encrypted=false) {
    const engine=await SevenZip({ print:()=>{}, printErr:()=>{} });
    engine.FS.mkdir('中文 目录');
    engine.FS.writeFile('中文 目录/第一项.txt','内容');
    engine.FS.writeFile('中文 目录/第二项.txt','second');
    engine.FS.writeFile('other.txt','other');
    const archive=join(left,'压缩 包.7z');
    expect(engine.callMain(['a','-mx=1',...(encrypted?['-ptest-pass','-mhe=on']:[]),'test.7z','中文 目录','other.txt'])).toBe(0);
    await fs.writeFile(archive,engine.FS.readFile('test.7z'));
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
    const archive=await pack(true);
    expect(await provider.list(archive,'bad')).toMatchObject({ok:false,error:{code:'ARCHIVE_ENCRYPTED'}});
    expect(await provider.list(archive,'test-pass')).toMatchObject({ok:true,data:{format:'7z',totalEntries:4}});
    const chosen='中文 目录/第一项.txt';
    expect(await extract(archive,[chosen],false,'test-pass')).toMatchObject({phase:'done',processed:1});
    expect(await fs.readFile(join(right,chosen),'utf8')).toBe('内容');
    expect(await fs.readdir(join(right,'中文 目录'))).toEqual(['第一项.txt']);
    expect(await fs.readdir(right)).toEqual(['中文 目录']);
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
