import { promises as fs } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import type { MoveOrCopyRequest } from '@tabula/bridge';
import { fingerprint } from './operations';
import { checkCancelled } from './transfer-control';

export interface Failure { path: string; message: string }

// A paused move may already have committed some items. Check the state at the
// pause boundary, including the identities of both containing directories.
export async function transferSnapshot(request: MoveOrCopyRequest, signal: AbortSignal, failures: Failure[], initial = false) {
  const hash = createHash('sha256');
  const parents = new Set<string>();
  const capture = async (path: string, mustExist: boolean) => {
    try {
      const parent = dirname(path);
      if (!parents.has(parent)) {
        const stat = await fs.stat(parent, { bigint: true });
        hash.update(JSON.stringify([parent, String(stat.dev), String(stat.ino), await fs.realpath(parent)]));
        parents.add(parent);
      }
      const state = await fingerprint(path);
      if (mustExist && state === null) throw new Error('源文件不存在');
      hash.update(JSON.stringify([path, state]));
    } catch (error) { failures.push({ path, message: String(error) }); }
  };
  for (const [i, source] of request.sources.entries()) {
    checkCancelled(signal);
    await capture(source, initial);
    await capture(request.destinations?.[i] ?? join(request.destination, basename(source)), false);
  }
  if (failures.length) throw new Error(failures[0].path + ' · ' + failures[0].message);
  return hash.digest('hex');
}
