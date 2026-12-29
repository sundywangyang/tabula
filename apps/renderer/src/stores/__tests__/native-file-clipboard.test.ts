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
  it('still checks each focus but does not republish an empty clipboard', async () => {
    useFileStore.setState({ clipboard: null });
    const read = (mock.fs as any).readFileClipboard;
    read.mockResolvedValue({ ok: true, data: { paths: [], mode: 'copy', sequence: 9 } });
    const listener = vi.fn();
    const unsubscribe = useFileStore.subscribe(listener);
    try {
      for (let i = 0; i < 3; i++) await useFileStore.getState().syncFileClipboard();
      expect(read).toHaveBeenCalledTimes(3);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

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

it('moves a copied item only for explicit move-here, without changing the external copy mode',async()=>{
  const performBulk=vi.fn(async()=>({ok:true,moved:1}));
  useFileStore.setState({performBulk});
  const data={paths:['C:\\other\\a.txt'],mode:'copy',sequence:9};
  vi.mocked(window.tabula.fs.readFileClipboard).mockResolvedValue({ok:true,data:{...data,mode:'copy'}});
  await useFileStore.getState().pasteToPane('p',true);
  await useFileStore.getState().pasteToPane('p');
  expect(performBulk).toHaveBeenNthCalledWith(1,data.paths,'C:\\initial','move','p');
  expect(performBulk).toHaveBeenNthCalledWith(2,data.paths,'C:\\initial','copy','p');
  expect(window.tabula.fs.clearFileClipboard).not.toHaveBeenCalled();
});

it('cancels move-here if the directory changes during a clipboard read',async()=>{
  const performBulk=vi.fn(async()=>({ok:true,moved:1}));
  useFileStore.setState({performBulk});
  vi.mocked(window.tabula.fs.readFileClipboard).mockImplementation(async()=>{
    useFileStore.setState(s=>({panes:{p:{...s.panes.p,currentPath:'C:\\changed'}}}));
    return {ok:true,data:{mode:'copy',paths:['C:\\other\\a.txt'],sequence:10}};
  });
  await useFileStore.getState().pasteToPane('p',true);
  expect(performBulk).not.toHaveBeenCalled();
});
