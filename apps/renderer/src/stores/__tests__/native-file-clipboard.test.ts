import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileStore } from '../file-store';
import { seedFiles } from './file-fixtures';

vi.mock('../../platform-cache', async (load) => ({ ...(await load<typeof import('../../platform-cache')>()), getCachedPlatform: () => 'windows' }));
let mock: Awaited<ReturnType<typeof seedFiles>>;
let originalPerform: ReturnType<typeof useFileStore.getState>['performBulk'];
beforeEach(async () => {
  mock = await seedFiles();
  originalPerform = useFileStore.getState().performBulk;
  Object.assign(mock.fs, {
    readFileClipboard: vi.fn(), writeFileClipboard: vi.fn(), clearFileClipboard: vi.fn(),
  });
  await useFileStore.getState().loadDir('p', 'C:\\initial');
});
afterEach(() => { useFileStore.setState({ performBulk: originalPerform }); vi.restoreAllMocks(); });

describe('Windows file clipboard integration', () => {
  it('pastes the current external file clipboard instead of stale internal paths', async () => {
    const performBulk = vi.fn(async () => ({ ok: true, moved: 1 }));
    useFileStore.setState({ clipboard: { mode: 'copy', paths: ['C:\\old.txt'], sourcePaneId: 'p' }, performBulk });
    (mock.fs as any).readFileClipboard.mockResolvedValue({ ok: true, data: { paths: ['C:\\外部.txt'], mode: 'cut', sequence: 10 } });
    await useFileStore.getState().pasteToPane('p');
    expect(performBulk).toHaveBeenCalledWith(['C:\\外部.txt'], 'C:\\initial', 'move', 'p');
  });

  it('does not paste stale files when the system clipboard contains text or cannot be read', async () => {
    const performBulk = vi.fn(async () => ({ ok: true, moved: 1 }));
    useFileStore.setState({ clipboard: { mode: 'copy', paths: ['C:\\old.txt'], sourcePaneId: 'p' }, performBulk });
    (mock.fs as any).readFileClipboard.mockResolvedValue({ ok: true, data: { paths: [], mode: 'copy', sequence: 11 } });
    await useFileStore.getState().pasteToPane('p');
    expect(performBulk).not.toHaveBeenCalled();
    expect(useFileStore.getState().clipboard).toBeNull();
    useFileStore.setState({ clipboard: { mode: 'copy', paths: ['C:\\old.txt'], sourcePaneId: 'p' } });
    (mock.fs as any).readFileClipboard.mockResolvedValue({ ok: false, error: { code: 'UNKNOWN', message: 'locked' } });
    await useFileStore.getState().pasteToPane('p');
    expect(performBulk).not.toHaveBeenCalled();
    expect(useFileStore.getState().clipboard).toBeNull();
  });
});

it('03 · carries search versions through clipboard sync, protects later changes and numbers same names',async()=>{
  const rows = ['A','B','C'].map(folder=>({
    path:'C:\\'+folder+'\\same.txt', name:'same.txt', isDirectory:false, size:3, mtime:100,
    fileId:folder, driveRoot:'C:\\',
  }));
  const clipboard = { paths:rows.map(r=>r.path),mode:'cut',sequence:29 };
  Object.assign(mock.fs,{
    writeFileClipboard:vi.fn(async()=>({ok:true,data:clipboard})),
    readFileClipboard:vi.fn(async()=>({ok:true,data:clipboard})),
    clearFileClipboard:vi.fn(async()=>({ok:true,data:true})),
    stat:vi.fn(async (path:string)=>({ok:true,data:{...rows.find(r=>r.path===path),...(path===rows[2].path?{fileId:'replaced'}:{})}})),
    exists:vi.fn(async (path:string)=>path==='C:\\initial\\same.txt'),
  });
  const files = useFileStore.getState();
  files.cutResults('p',rows);
  await files.pasteToPane('p');
  expect(mock.fs.move).toHaveBeenCalledWith({
    sources:clipboard.paths.slice(0,2), expectedSources:rows.slice(0,2), destination:'C:\\initial',
    destinations:['C:\\initial\\same (2).txt','C:\\initial\\same (3).txt'],
  });
  expect(useFileStore.getState().clipboard).toBeNull();
});
