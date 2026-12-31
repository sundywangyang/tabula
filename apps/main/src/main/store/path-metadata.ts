
import { sep, normalize } from 'node:path';

export type Mapping = { source: string; destination: string };
export function key(path: string) {
  return process.platform === 'win32' || /^[a-z]:[\\/]|^\\\\/i.test(path)
    ? path.replace(/\\/g, '/').toLowerCase() : normalize(path);
}

export function includesPath(parent: string, path: string) {
  const a = key(parent), b = key(path);
  if (!parent) return false;
  const boundary = a.endsWith('/') || a.endsWith(sep) ? '' : a.includes('/') ? '/' : sep;
  return a === b || b.startsWith(a + boundary);
}

export function mapped(path: string, mappings: Mapping[]) {
  const rule = mappings.find(m => m.source && includesPath(m.source, path));
  return rule ? rule.destination + path.slice(rule.source.length) : undefined;
}

// Build both sides from one snapshot, including cycles and untagged sources.
// Undo touches only destination subtrees. Never roll back unrelated edits.
export function migrateRecords<T>(read: () => Record<string,T>, write: (next: Record<string,T>) => void,
  mappings: Mapping[], copy: boolean) {
  const before = read();
  const affected = (path: string) => mappings.some(m => includesPath(m.destination, path));
  const displaced: Record<string,T> = {};
  const next = { ...before };
  const updates: Record<string,T> = {};
  for (const [path, value] of Object.entries(before)) {
    if (affected(path)) {
      displaced[path] = value;
      delete next[path];
    }
    const dest = mapped(path, mappings);
    if (dest) {
      if (!copy) delete next[path];
      updates[dest] = value;
    }
  }
  if (Object.keys(displaced).length || Object.keys(updates).length) write({ ...next, ...updates });
  return () => {
    const current = { ...read() };
    const size = Object.keys(current).length;
    for (const path of Object.keys(current)) if (affected(path)) delete current[path];
    if (Object.keys(displaced).length || Object.keys(current).length !== size) write({ ...current, ...displaced });
  };
}
