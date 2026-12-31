import { isLocalListing, type FsEntry } from '@tabula/bridge';

const provisional = new WeakSet<FsEntry[]>();
export const canPatchListing = (entries: FsEntry[]) => isLocalListing(entries) || provisional.has(entries);

const stableId = (entry: FsEntry) => entry.fileId?.split(':', 2).join(':');

export function mergeWatchBatch(entries: FsEntry[], changes: FsEntry[]): FsEntry[] | null {
  const pending = new Map<string, FsEntry>();
  for (const entry of changes) {
    const key = entry.name.toLowerCase();
    if (pending.has(key) || entry.isHidden || entry.isSystem || entry.cloudState ||
        !entry.isFile || entry.isSymlink || !entry.fileId) return null;
    pending.set(key, entry);
  }
  const next = entries.slice();
  for (let i = 0; i < entries.length; i++) {
    const prior = entries[i];
    const key = prior.name.toLowerCase();
    const change = pending.get(key);
    if (!change) continue;
    if (prior.path !== change.path || stableId(prior) !== stableId(change) ||
        prior.birthtime !== change.birthtime) return null;
    next[i] = change;
    pending.delete(key);
  }
  next.push(...pending.values());
  // Never attach the previous listing's record offsets to a modified array.
  provisional.add(next);
  return next;
}

// Coalesce updates while IPC or a slow full refresh is in flight. A pending
// reconciliation always takes precedence over any additional partial batch.
export function watchQueue(run: (names?: string[]) => Promise<void>) {
  let busy = false;
  let full = false;
  const pending = new Set<string>();
  return async (names?: string[]) => {
    if (!names?.length) full = true;
    else if (!full) for (const name of names) pending.add(name);
    if (pending.size > 64) full = true;
    if (busy) return;
    busy = true;
    try {
      while (full || pending.size) {
        const batch = full ? undefined : [...pending];
        pending.clear();
        full = false;
        await run(batch);
      }
    } finally { busy = false; }
  };
}
