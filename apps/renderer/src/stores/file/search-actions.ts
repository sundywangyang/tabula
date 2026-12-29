import type { GlobalSearchHit } from './types';
import { joinPath, sameFilePath } from './paths';

export async function checkResults(entries: GlobalSearchHit[]) {
  const valid: GlobalSearchHit[] = [];
  const skipped: string[] = [];
  for (const entry of entries) {
    const stat = await window.tabula.fs.stat(entry.path).catch(() => null);
    if (!stat?.ok || stat.data.isSymlink || stat.data.isDirectory !== entry.isDirectory ||
      stat.data.size !== entry.size || stat.data.mtime !== entry.mtime ||
      (entry.fileId && stat.data.fileId !== entry.fileId)) skipped.push(entry.path);
    else valid.push(entry);
  }
  return { valid, skipped };
}

// Reserve names within this batch as well as on disk. Never overwrite after the review.
export async function moveResults(entries: GlobalSearchHit[], destination: string) {
  const { valid, skipped } = await checkResults(entries);
  const destinations: string[] = [];
  const sources: string[] = [];
  for (const entry of valid) {
    let path = joinPath(destination, entry.name);
    if (sameFilePath(path, entry.path)) { skipped.push(entry.path); continue; }
    const dot = entry.isDirectory ? -1 : entry.name.lastIndexOf('.');
    const stem = dot > 0 ? entry.name.slice(0, dot) : entry.name;
    const suffix = entry.name.slice(stem.length);
    let i = 1;
    while (destinations.some(d => sameFilePath(d, path)) || await window.tabula.fs.exists(path)) {
      path = joinPath(destination, stem + ' (' + ++i + ')' + suffix);
    }
    destinations.push(path);
    sources.push(entry.path);
  }
  if (sources.length) {
    const result = await window.tabula.fs.move({ sources, destinations, destination, expectedSources: valid });
    if (!result.ok) throw new Error(result.error.message);
  }
  return { sources, skipped };
}