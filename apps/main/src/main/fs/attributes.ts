import { join, toNamespacedPath } from 'node:path';

type Flags = { isHidden?: true; isSystem?: true; cloudState?: 'local' | 'online'; size?: number; mtime?: number };
type Raw = { IS_HIDDEN: boolean; IS_SYSTEM: boolean; IS_RECALL_ON_OPEN?: boolean; IS_OFFLINE?: boolean;
  IS_RECALL_ON_DATA_ACCESS?: boolean; IS_PINNED?: boolean; IS_UNPINNED?: boolean; REPARSE_POINT_TAG?: string | number };
export function flags(raw: Raw | null): Flags {
  const result: Flags = {};
  if (raw?.IS_HIDDEN) result.isHidden = true;
  if (raw?.IS_SYSTEM) result.isSystem = true;
  if (raw?.IS_OFFLINE || raw?.IS_RECALL_ON_DATA_ACCESS || raw?.IS_RECALL_ON_OPEN) result.cloudState = 'online';
  else if (raw?.IS_PINNED || raw?.IS_UNPINNED || String(raw?.REPARSE_POINT_TAG).startsWith('CLOUD')) result.cloudState = 'local';
  return result;
}

// Lazy load the N-API binding only on Windows. One enumeration per directory,
// not one process or extra attribute lookup per file.
function windows(): typeof import('fswin') {
  return require('fswin');
}
export async function directoryFlags(path: string) {
  const result = new Map<string, Flags>();
  if (process.platform === 'win32') {
    for (const item of await windows().findAsync(toNamespacedPath(join(path, '*')))) {
      const state = flags(item);
      if (state.cloudState === 'online') {
        state.size = item.SIZE;
        state.mtime = item.LAST_WRITE_TIME.getTime();
      }
      if (state.isHidden || state.isSystem || state.cloudState) result.set(item.LONG_NAME, state);
    }
  }
  return result;
}

export async function fileFlags(path: string): Promise<Flags> {
  return process.platform === 'win32' ? flags(await windows().getAttributesAsync(toNamespacedPath(path))) : {};
}
