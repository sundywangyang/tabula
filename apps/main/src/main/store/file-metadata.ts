import { promises as fs } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import Store from 'electron-store';
import { getAllConfig, setConfig } from './config';
import { getAllTags, migrateTags } from './tags-store';
import { migrateFolderIcons, iconPaths } from '../services/folder-icons';
import { includesPath, key, mapped, migrateRecords, type Mapping } from './path-metadata';

type Ids = Record<string,string>;
type Config = ReturnType<typeof getAllConfig>;

function trackedPaths(cfg: Config) {
  return [...Object.keys(getAllTags()), ...iconPaths(), ...cfg.pinnedFiles ?? [], ...cfg.favorites?.map(f=>f.path) ?? []];
}

// ctime changes on rename. Use the native, full-width file number and birth
// time instead. Hard links don't identify a unique directory entry.
async function identity(path: string) {
  try {
    const s = await fs.lstat(path, { bigint: true });
    if (!s.ino || s.isSymbolicLink() || (s.isFile() && s.nlink > 1n)) return undefined;
    return [s.dev, s.ino, s.birthtimeNs].join(':');
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

export class FileMetadata {
  private revision = 0;
  private ids?: Ids;
  private store?: Store<{ anchors: Ids }>;
  private changes = new Map<string, Set<string>>();
  constructor(private notify: () => void) {}

  private anchors() {
    this.store ??= new Store({ name: 'tabula-identities', defaults: { anchors: {} } });
    return this.ids ??= this.store.get('anchors', {});
  }

  private commit(ids: Ids) {
    this.revision++;
    this.ids = ids;
    this.store!.set('anchors', ids);
  }

  note(directory: string, name: string) {
    const k = key(directory);
    if (!this.changes.has(k)) {
      if (this.changes.size >= 128) this.changes.delete(this.changes.keys().next().value!);
      this.changes.set(k, new Set());
    }
    const names = this.changes.get(k)!;
    if (names.size < 2048) names.add(name);
  }

  async remember(path: string) {
    return this.track([path]);
  }

  async track(paths: string[]) {
    const tracked = trackedPaths(getAllConfig());
    const ids = this.anchors();
    const wanted = paths.filter(p => !ids[p] && tracked.includes(p));
    const revision = this.revision;
    const found = new Map<string,string>();
    for (let i = 0; i < wanted.length; i += 32) {
      await Promise.all(wanted.slice(i,i+32).map(async path => {
        const id = await identity(path);
        if (id) found.set(path,id);
      }));
    }
    if (revision !== this.revision) return;
    const next = { ...ids, ...Object.fromEntries(found) };
    for (const path of Object.keys(ids)) {
      if (!tracked.some(p => includesPath(path,p))) delete next[path];
    }
    if (found.size || Object.keys(next).length !== Object.keys(ids).length) this.commit(next);
  }

  private updateLibrary(mappings: Mapping[], removed: string[] = []) {
    const cfg: Config = getAllConfig();
    const keep = (p: string) => !removed.some(old => includesPath(old, p)) || !!mapped(p,mappings);
    const move = (p: string) => mapped(p, mappings) ?? p;
    let changed = false;
    for (const k of ['pinnedFiles','recentFiles'] as const) {
      const items = cfg[k] ?? [];
      const next = [...new Set(items.filter(keep).map(move))];
      if (next.length !== items.length || next.some((p,i) => items[i] !== p)) {
        setConfig(k, next);
        changed = true;
      }
    }
    if (cfg.favorites?.some(f => !keep(f.path) || move(f.path) !== f.path)) {
      setConfig('favorites', cfg.favorites.filter(f => keep(f.path)).map(f => ({ ...f, path:move(f.path) })));
      changed = true;
    }
    if (changed) this.notify();
  }

  private moveLibrary(mappings: Mapping[], destinations: string[]) {
    const displaced = (path: string) => !mapped(path,mappings) && destinations.some(d => includesPath(d,path));
    const original = getAllConfig();
    this.updateLibrary(mappings, destinations);
    // Reverse migration has already restored the source. Reinsert only
    // displaced favorites, preserving edits to unrelated items after the move.
    return () => {
      const current = getAllConfig();
      let changed = false;
      for (const k of ['pinnedFiles','recentFiles','favorites'] as const) {
        const next = [...current[k] ?? []];
        const pathOf = (item: typeof next[number]) => typeof item === 'string' ? item : item.path;
        original[k]?.forEach((item,index) => {
          if (!displaced(pathOf(item)) || next.some(it => pathOf(it) === pathOf(item))) return;
          next.splice(index,0,item);
        });
        if (next.length !== (current[k]?.length ?? 0)) {
          setConfig(k,next as Config[typeof k]);
          changed = true;
        }
      }
      if (changed) this.notify();
    };
  }

  private forget(paths: string[]) {
    const ids = { ...this.anchors() };
    for (const p of Object.keys(ids)) if (paths.some(root => includesPath(root, p))) delete ids[p];
    this.commit(ids);
  }

  migrate(mappings: Mapping[], copy = false) {
    if (!mappings.length) return;
    const restoreTags = migrateTags(mappings, copy);
    const restoreIcons = migrateFolderIcons(mappings, copy);
    const destinations = mappings.map(m => m.destination);
    // A copy is a new file. Never reuse the file ID of its source.
    const indexRules = copy ? destinations.map(destination => ({source:'', destination})) : mappings;
    this.revision++;
    const restoreIds = migrateRecords(() => this.anchors(), ids => this.commit(ids), indexRules, copy);
    const restoreLibrary = !copy && this.moveLibrary(mappings, destinations);
    return () => {
      restoreTags();
      restoreIcons();
      restoreIds();
      if (restoreLibrary) restoreLibrary();
    };
  }

  // Run after readdir, outside ongoing mutations. Only probe tagged/favorited
  // children on ordinary visits. Resolve a missing name from watch events or
  // a bounded sibling scan, never by comparing display names or file sizes.
  async reconcile(directory: string, entries: Iterable<{ path:string }>, busy: () => boolean) {
    if (busy()) return;
    const revision = this.revision;
    const cfg: Config = getAllConfig();
    const roots = new Set<string>();
    for (const p of trackedPaths(cfg)) {
      if (!includesPath(directory,p) || key(directory) === key(p)) continue;
      const child = relative(directory, p).split(sep)[0];
      if (child) roots.add(join(directory, child));
    }
    const hints = this.changes.get(key(directory));
    this.changes.delete(key(directory));
    if (!roots.size && !hints?.size) return;
    const ids = this.anchors();
    const current = new Map<string, string | null | undefined>();
    const check = async (paths: string[]) => {
      for (let i = 0; i < paths.length; i += 32) {
        if (busy() || revision !== this.revision) return;
        await Promise.all(paths.slice(i,i+32).map(async p => current.set(p, await identity(p))));
      }
    };
    await check([...roots]);
    const mismatches = [...roots].filter(p => ids[p] && current.get(p) !== undefined && ids[p] !== current.get(p));
    const candidates = new Set<string>();
    if (mismatches.length) {
      for (const row of entries) {
        if (candidates.size >= 512) break;
        candidates.add(row.path);
      }
    }
    if (hints?.size && Object.keys(ids).length) for (const name of hints) candidates.add(join(directory,name));
    await check([...candidates].filter(p => !current.has(p)));
    if (busy() || revision !== this.revision) return;
    const moves: Mapping[] = [];
    const replaced: string[] = [];
    const byId = new Map([...current].filter(([,id])=>!!id).map(([p,id])=>[id,p]));
    for (const [old,id] of Object.entries(ids)) {
      const dest = byId.get(id);
      if (dest && old !== dest && (!includesPath(old, dest) || key(old) === key(dest))) {
        if (key(old) === key(dest) || (current.has(old) ? current.get(old) : await identity(old)) !== id) {
          moves.push({source:old,destination:dest});
        }
      } else if (mismatches.includes(old) && current.get(old)) replaced.push(old);
    }
    if (busy() || revision !== this.revision) return;
    if (moves.length) this.migrate(moves);
    // If a tracked file was renamed over another tracked file, migration
    // already displaced the old destination. Keep the arriving file's tags.
    const stale = replaced.filter(p => !moves.some(m => key(m.destination) === key(p)));
    if (stale.length) {
      // Drop obsolete metadata without attaching it to a replacement file.
      const clear = stale.map(destination => ({ source:'', destination }));
      migrateTags(clear, true);
      migrateFolderIcons(clear, true);
      this.updateLibrary([],stale);
      this.forget(stale);
    }
    const next = { ...this.anchors() };
    const tracked = new Set([...roots].map(p => mapped(p, moves) ?? p));
    for (const m of moves) tracked.add(m.destination);
    let changed = false;
    for (const path of tracked) {
      const id = current.get(path);
      if (id && next[path] !== id && !stale.includes(path)) {
        next[path] = id;
        changed = true;
      }
    }
    if (changed) this.commit(next);
  }
}
