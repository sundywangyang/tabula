import { useEffect, useState } from 'react';
import type { ArchiveExtractCommand } from '@tabula/bridge';
import { isArchiveFile } from '@tabula/core/file-rules';
import { getCachedPlatform } from '../../platform-cache';

export { isArchiveFile };

function useArchiveMenuQuery<T>(path: string | null, query?: (path: string) => Promise<T[]>) {
  const [result, setResult] = useState<{ path: string; items: T[]; loading: boolean; error?: boolean } | null>(null);
  useEffect(() => {
    if (!path || !isArchiveFile(path) || !query) { setResult(null); return; }
    let active = true;
    setResult({ path, items: [], loading: true });
    void query(path)
      .then(items => { if (active) setResult({ path, items, loading: false }); })
      .catch(() => { if (active) setResult({ path, items: [], loading: false, error: true }); });
    return () => { active = false; };
  }, [path, query]);
  if (!path || !isArchiveFile(path) || !query) return null;
  return result?.path === path ? result : { path, items: [] as T[], loading: true };
}

export function useArchiveApplications(path: string | null) {
  const result = useArchiveMenuQuery(path, window.tabula.fs.getArchiveApplications);
  return result && { ...result, apps: result.items };
}

export function useExtractCommands(path: string | null) {
  return useArchiveMenuQuery<ArchiveExtractCommand>(
    path, getCachedPlatform() === 'windows' ? window.tabula.archive?.getExtractCommands : undefined,
  );
}
