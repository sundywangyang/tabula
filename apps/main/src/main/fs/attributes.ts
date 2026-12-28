import { join, toNamespacedPath } from 'node:path';

type Flags = { isHidden?: true; isSystem?: true };
function flags(raw: { IS_HIDDEN: boolean; IS_SYSTEM: boolean } | null): Flags {
  const result: Flags = {};
  if (raw?.IS_HIDDEN) result.isHidden = true;
  if (raw?.IS_SYSTEM) result.isSystem = true;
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
      if (item.IS_HIDDEN || item.IS_SYSTEM) result.set(item.LONG_NAME, flags(item));
    }
  }
  return result;
}

export async function fileFlags(path: string): Promise<Flags> {
  return process.platform === 'win32' ? flags(await windows().getAttributesAsync(toNamespacedPath(path))) : {};
}
