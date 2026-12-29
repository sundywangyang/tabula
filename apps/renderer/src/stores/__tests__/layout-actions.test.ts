import {afterEach, expect, it, vi} from 'vitest';
import { layoutAction } from '../../layout-automation';
import { keepResults } from '../../features/library/library';
import { useLayoutStore } from '../layout-store';
import { useFileStore } from '../file-store';
import { seedFiles } from './file-fixtures';

afterEach(async()=>{
  await useLayoutStore.getState().persistImmediate();
  vi.restoreAllMocks();
});

it('14 · automation targets the visible layout and reports rejected requests',async()=>{
  const mock = await seedFiles();
  mock.fs.stat.mockResolvedValue({ok:true,data:{isDirectory:true}});
  await layoutAction('panes.split',['p','horizontal']);
  const store = useLayoutStore.getState();
  const other = store.getAllPaneIds().find(id=>id!=='p')!;
  await layoutAction('panes.focus',['p']);
  const opened = await layoutAction('tabs.open',['C:\\test']) as {id:string};
  await layoutAction('tabs.move',[opened.id,other,0]);
  const current = useLayoutStore.getState().rootLayout;
  expect(await layoutAction('panes.getLayout',[])).toEqual(current);
  expect(current.type==='split' && current.children.find(child=>child.id===other)).toMatchObject({activeTabId:opened.id,tabs:[opened,expect.anything()]});
  await layoutAction('tabs.close',[opened.id]);
  expect(await layoutAction('tabs.list',[])).not.toContainEqual(opened);
  await expect(layoutAction('tabs.close',[opened.id])).rejects.toThrow('找不到标签');
  await expect(layoutAction('panes.setLayout',[current])).rejects.toThrow('UNSUPPORTED');
});

it('10 · persists exact search options and time without serializing result rows',async()=>{
  await seedFiles();
  const request = {path:'C:\\A',roots:['C:\\A','D:\\B'],query:'doc',indexed:true,allDepths:true,maxResults:50,minSize:13};
  const hit = {name:'doc',path:'D:\\B\\private.doc',size:16,isDirectory:false,driveRoot:'D:\\',mtime:1};
  keepResults('p',{...useFileStore.getState().globalSearch,query:'doc',request,queriedAt:200,results:[hit],entries:[hit]});
  const root = useLayoutStore.getState().rootLayout;
  expect(root.type==='pane' && root.tabs.at(-1)?.resultQuery).toMatchObject({request,queriedAt:200});
  expect(JSON.stringify(root)).not.toContain('private.doc');
});

it('07 · filters by original location, name and local calendar dates and prunes selection',async()=>{
  await seedFiles();
  const files = useFileStore.getState();
  const row = {name:'例子.txt',originalPath:'C:\\folder\\例子.txt',itemPath:'a',isDirectory:false,deletedTime:new Date(2026,0,1,23,59,59,999).getTime(),size:5};
  useFileStore.setState({trashItems:[row,{...row,itemPath:'b',name:'other.txt'},
    {...row,itemPath:'c',originalPath:'D:\\folder\\例子.txt'},{...row,itemPath:'d',deletedTime:row.deletedTime+1}],
    trashSelectedPaths:new Set(['d']),trashFilter:null});
  files.filterTrash({name:'例子',path:'c:/folder',from:'2026-01-01',to:'2026-01-01'});
  expect(useFileStore.getState().trashSelectedPaths.size).toBe(0);
  files.trashSelectAll();
  expect([...useFileStore.getState().trashSelectedPaths]).toEqual(['a']);
  files.filterTrash(null);
});