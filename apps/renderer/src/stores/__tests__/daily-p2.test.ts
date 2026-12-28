import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../layout-store';
import { useFileStore } from '../file-store';
import { deferred, listing, seedFiles } from './file-fixtures';
import { suggestedRemovals } from '../../features/tools/DuplicateReview';

let bridge: Awaited<ReturnType<typeof seedFiles>>;
beforeEach(async()=>{ vi.useFakeTimers(); bridge = await seedFiles(); });
afterEach(()=>{ vi.clearAllTimers();vi.useRealTimers();vi.restoreAllMocks(); });

it('13 switches copies of two named layouts without mutating the saved tabs',async()=>{
  const layout=useLayoutStore.getState();
  const dev=structuredClone(layout.snapshot());
  const second=layout.pane.splitPane('p','horizontal');
  await layout.pane.navigate(second,'C:\\art');
  const art=structuredClone(layout.snapshot());
  layout.restoreWorkspace(dev);
  expect(useLayoutStore.getState().rootLayout.type).toBe('pane');
  expect(useFileStore.getState().panes[second]).toBeUndefined();
  layout.restoreWorkspace(art);
  expect(useLayoutStore.getState().rootLayout.type).toBe('split');
  await layout.pane.navigate(second,'C:\\other');
  layout.restoreWorkspace(art);
  expect(useLayoutStore.getState().rootLayout).toEqual(art.rootLayout);
  expect(JSON.stringify(art)).not.toContain('other');
  expect(JSON.stringify(dev)).not.toContain('art');
});

it('16 prefers a whole directory, keeps at least one copy and defaults to retaining hard links',()=>{
  const paths = ['C:\\artwork\\a.png','C:\\ART\\b.png','C:\\misc\\linked.png'];
  const choices=suggestedRemovals([{hash:'hash',size:9,paths,linked:[paths[2]]}],'c:/art/');
  expect([...choices]).toEqual([paths[0]]);
});

it('17 cancelling a stalled pane cannot cancel another pane or override a reconnected directory',async()=>{
  const files=useFileStore.getState();
  const remote='\\\\server\\shared';
  const first=deferred<ReturnType<typeof listing>>();
  const cancelList=vi.fn().mockResolvedValue(undefined);
  Object.assign(bridge.fs,{ cancelList });
  bridge.fs.listDir.mockReturnValueOnce(first.promise);
  const request=files.loadDir('p',remote);
  await files.loadDir('second','C:\\local');
  files.cancelLoading('p');
  expect(cancelList).toHaveBeenCalledTimes(1);
  expect(useFileStore.getState().panes.p).toMatchObject({error:'已取消连接',loading:false});
  expect(useFileStore.getState().panes.second.entries[0].name).toBe('a.txt');
  await files.loadDir('p',remote);
  first.resolve(listing(remote,['old.txt']));
  expect(await request).toBeNull();
  expect(useFileStore.getState().panes.p.entries[0].name).toBe('a.txt');
});
