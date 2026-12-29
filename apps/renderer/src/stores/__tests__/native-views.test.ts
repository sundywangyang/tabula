import {describe,expect,it,vi} from 'vitest';
import {addressPath,parentPath} from '../file/paths';
import {buildViewRows,keyboardTarget} from '../../features/file-list/view-layout';
import {entry,seedFiles} from './file-fixtures';
import {useFileStore} from '../file-store';

describe('native folder navigation',()=>{
  it.each([
    ['~/Documents','/Users/test','/Users/test/Documents'],
    ['..','/Users','/'],
    ['../work','/Users/test','/Users/work'],
    ['../..','/','/'],
    ['.\\child','C:\\data','C:\\data\\child'],
    ['..\\other','D:\\work','D:\\other'],
    ['%UserProfile%\\docs','C:\\data','C:\\Users\\test\\docs'],
    ['%Temp%','C:\\data','C:\\tmp'],
    ['..\\..','\\\\nas\\share\\folder','\\\\nas\\share\\'],
    ['"C:\\my dir"','D:\\work','C:\\my dir'],
    ['C:/dir/sub','C:\\data','C:\\dir\\sub'],
  ])('expands %s relative to %s', (path,current,expected)=>{
    expect(addressPath(path,current,{home:current.startsWith('/')?'/Users/test':'C:\\Users\\test',temp:'C:\\tmp'})).toBe(expected);
  });
  it('does not go above the volume or network share',()=>{
    expect(parentPath('/')).toBe('');
    expect(parentPath('/Users')).toBe('/');
    expect(parentPath('C:\\')).toBe('');
    expect(parentPath('\\\\server\\share\\')).toBe('');
  });
  it('rejects relative paths on virtual pages',()=>{
    expect(()=>addressPath('data','tabula://home')).toThrow();
  });
  it('moves vertically through group headers and clamps a partial last row',()=>{
    const entries=Array.from({length:7},(_,i)=>entry('/'+i));
    const rows=buildViewRows(entries,'none',3,112);
    rows.splice(1,0,{header:'header',entries:[],top:112,height:28});
    const target=(path:string,key:string)=>keyboardTarget(rows,path,key,5)?.entry.path;
    expect(target('/1','ArrowDown')).toBe('/4');
    expect(target('/4','ArrowDown')).toBe('/6');
    expect(target('/4','PageUp')).toBe('/1');
    expect(target('/3','ArrowLeft')).toBe('/2');
    expect(target('/1','End')).toBe('/6');
    expect(target('/6','Home')).toBe('/0');
  });
  it('clamps and persists folder zoom and restores the correct view on navigation',async()=>{
    const mock=await seedFiles();
    const setFolderView=vi.fn(async()=>undefined);
    Object.assign(mock.config,{getFolderView:vi.fn(async(path:string)=>path.endsWith('second')?{viewMode:'columns'}:{iconSize:116,viewMode:'grid'}),setFolderView});
    const store=useFileStore.getState;
    await store().loadDir('p','C:\\first');
    expect(store().panes.p.iconSize).toBe(116);
    store().setIconSize('p',9999);
    expect(setFolderView).toHaveBeenCalledWith('C:\\first',{iconSize:160,viewMode:'grid'});
    store().setIconSize('p',0);
    expect(store().panes.p.iconSize).toBe(40);
    await store().loadDir('p','C:\\second');
    expect(store().panes.p.viewMode).toBe('columns');
    expect(store().panes.p.iconSize).toBeUndefined();
    vi.mocked(mock.config.set).mockClear();
    store().setViewMode('p','details');
    expect(setFolderView).toHaveBeenLastCalledWith('C:\\second',{ viewMode: 'details' },true);
    expect(mock.config.set).not.toHaveBeenCalled();
  });
});
