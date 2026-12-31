// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
const { stores } = vi.hoisted(() => ({ stores: new Map<string, Record<string, unknown>>() }));
vi.mock('electron-store', () => ({ default: class {
  state: Record<string, unknown>;
  constructor(options: { name: string; defaults?: Record<string, unknown> }) { if (!stores.has(options.name)) stores.set(options.name, structuredClone(options.defaults ?? {})); this.state = stores.get(options.name)!; }
  get(key: string, fallback?: unknown) { return this.state[key] ?? fallback; }
  set(key: string, value: unknown) { this.state[key] = value; }
} }));
const cfg = vi.hoisted(() => ({pinnedFiles:[] as string[],recentFiles:[] as string[]}));
vi.mock('../config',()=>({
  getAllConfig:()=>({...cfg}),
  setConfig:(key:keyof typeof cfg, value:string[])=>{ cfg[key]=value; },
}));
import { FileMetadata } from '../file-metadata';
import { includesPath } from '../path-metadata';
import { FileOperations } from '../../fs/operations';
import { UndoManager } from '../../undo/undo-manager';
import { getTags, setTags, migrateTags } from '../tags-store';
import { recordActivity, listActivity } from '../activity-store';
let root: string;
const parent = resolve('out/test-fixtures');
beforeEach(async () => { await fs.mkdir(parent, { recursive: true }); root = await fs.mkdtemp(join(parent, 'metadata-')); });
afterEach(async () => { if (dirname(root) !== parent) throw new Error('Invalid fixture'); await fs.rm(root, { recursive: true, force: true }); });
describe('file operation metadata', () => {
  beforeEach(()=>{ cfg.pinnedFiles=[]; cfg.recentFiles=[]; });
  it.each(['copy','move'] as const)('undo and redo restore both subtrees after %s overwrite', async op => {
    const meta = new FileMetadata(vi.fn());
    const history = new UndoManager();
    const operations = new FileOperations(join(root,'backups'), async () => {}, history, {migrate:meta.migrate.bind(meta)});
    const source = join(root,'folder'), destination = join(root,'dest','folder');
    for (const path of [source,destination]) {
      await fs.mkdir(path,{recursive:true});
      await fs.writeFile(join(path,'shared'),path);
      await fs.writeFile(join(path,'empty'),'x');
      setTags(join(path,'shared'),[path]);
    }
    setTags(join(destination,'empty'),['original']);
    setTags(source,['new folder']);
    setTags(destination,['old folder']);
    Object.assign(cfg, {pinnedFiles:[join(destination,'shared'),join(source,'shared')],recentFiles:[join(source,'shared')]});
    await meta.track(cfg.pinnedFiles);
    const result = await operations[op]({sources:[source],destination:dirname(destination),overwrite:true});
    expect(result.ok).toBe(true);
    for (let pass=0;pass<2;pass++) {
      expect(getTags(join(destination,'shared'))).toEqual([source]);
      expect(getTags(join(destination,'empty'))).toEqual([]);
      expect(getTags(destination)).toEqual(['new folder']);
      expect(cfg.recentFiles).toEqual([join(op==='move'?destination:source,'shared')]);
      expect((await history.undo())).toBeTruthy();
      expect(getTags(join(destination,'shared'))).toEqual([destination]);
      expect(getTags(join(destination,'empty'))).toEqual(['original']);
      expect(getTags(join(source,'shared'))).toEqual([source]);
      expect(getTags(destination)).toEqual(['old folder']);
      expect(cfg.pinnedFiles).toEqual([join(destination,'shared'),join(source,'shared')]);
      if (!pass) await history.redo();
    }
  });

  it('follows an external rename over a tagged target and does not tag a new file at the original name', async () => {
    const a = join(root,'source.txt'), b = join(root,'target.txt');
    await fs.writeFile(a,'a');
    await fs.writeFile(b,'b');
    setTags(a,['red']); setTags(b,['blue']);
    Object.assign(cfg,{pinnedFiles:[a],recentFiles:[a]});
    const meta = new FileMetadata(vi.fn());
    await meta.track([a,b]);
    await fs.rename(a,b);
    await fs.writeFile(a,'other');
    const next = new FileMetadata(vi.fn()); // persisted identity, no watcher hints
    await next.reconcile(root,[{path:a},{path:b}],()=>false);
    expect(getTags(a)).toEqual([]);
    expect(getTags(b)).toEqual(['red']);
    expect(cfg.pinnedFiles).toEqual([b]);
    expect(cfg.recentFiles).toEqual([b]);
    await fs.writeFile(join(root,'temp'),'other');
    await fs.rename(join(root,'temp'),b);
    await next.reconcile(root,[{path:b}],()=>false);
    expect(getTags(b)).toEqual([]);
    expect(cfg.pinnedFiles).toEqual([]);
  });

  it('preserves directory boundaries including drive roots and case-only renames', async () => {
    expect(includesPath('C:/','C:/folder')).toBe(true);
    expect(includesPath('C:/one','C:/one-more')).toBe(false);
    const source = join(root,'lower.txt'), target = join(root,'Lower.txt');
    await fs.writeFile(source,'text');
    setTags(source,['home']);
    const meta = new FileMetadata(vi.fn());
    cfg.pinnedFiles = [source];
    const history = new UndoManager();
    const ops = new FileOperations(join(root,'backups'), async () => {}, history, {migrate:meta.migrate.bind(meta)});
    expect((await ops.rename(source,target)).ok).toBe(true);
    expect(await fs.readdir(root)).toContain('Lower.txt');
    expect(getTags(target)).toEqual(['home']);
    expect(cfg.pinnedFiles).toEqual([target]);
    await history.undo();
    expect(getTags(source)).toEqual(['home']);
    expect(cfg.pinnedFiles).toEqual([source]);
  });

  it('migrates file and directory-descendant tags through rename, move, undo and redo, and journals phases', async () => {
    const history = new UndoManager(); const operations = new FileOperations(join(root, 'backups'), async () => {}, history, { migrate: migrateTags, record: recordActivity });
    const source = join(root, 'old'); const renamed = join(root, 'renamed'); await fs.mkdir(source); await fs.writeFile(join(source, 'file.txt'), 'content');
    setTags(join(source, 'file.txt'), ['work']); expect((await operations.rename(source, renamed)).ok).toBe(true);
    expect(getTags(join(renamed, 'file.txt'))).toEqual(['work']); expect(getTags(join(source, 'file.txt'))).toEqual([]);
    await history.undo(); expect(getTags(join(source, 'file.txt'))).toEqual(['work']);
    await history.redo(); expect(getTags(join(renamed, 'file.txt'))).toEqual(['work']);
    const target = join(root, 'target'); await fs.mkdir(target);
    expect((await operations.move({ sources: [renamed], destination: target })).ok).toBe(true);
    expect(getTags(join(target, 'renamed', 'file.txt'))).toEqual(['work']);
    await history.undo(); expect(getTags(join(renamed, 'file.txt'))).toEqual(['work']);
    expect(listActivity(root).map(e => e.phase)).toEqual(['undo', 'do', 'redo', 'undo', 'do']);
  });
  it('does not confuse dotted paths or chained simultaneous renames', () => {
    const a = join(root, 'foo'); const b = join(root, 'foo.txt'); const c = join(root, 'third.txt');
    setTags(a, ['one']); setTags(b, ['two']); expect(getTags(a)).toEqual(['one']); expect(getTags(b)).toEqual(['two']);
    migrateTags([{ source: a, destination: b }, { source: b, destination: c }]);
    expect(getTags(b)).toEqual(['one']); expect(getTags(c)).toEqual(['two']);
  });
});
