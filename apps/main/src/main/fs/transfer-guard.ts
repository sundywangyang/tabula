import { uiText } from '@tabula/core/locale';
import { promises as fs } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import type { MoveOrCopyRequest } from '@tabula/bridge';
import { fingerprint } from './operations';
import { checkCancelled } from './transfer-control';

export interface Failure { path: string; message: string }

// A paused move may already have committed some items. Check the state at the
// pause boundary, including the identities of both containing directories.
export async function transferSnapshot(request: MoveOrCopyRequest, signal: AbortSignal, failures: Failure[], initial = false, versions?: string[]) {
  const hash = createHash('sha256');
  const parents = new Map<string,string>();
  let item = createHash('sha256');
  let firstError: NodeJS.ErrnoException | undefined;
  const capture = async (path: string, mustExist: boolean) => {
    try {
      const parent = dirname(path);
      if (!parents.has(parent)) {
        const stat = await fs.stat(parent, { bigint: true });
        parents.set(parent, JSON.stringify([parent, String(stat.dev), String(stat.ino), await fs.realpath(parent)]));
      }
      const state = await fingerprint(path);
      if (mustExist && state === null) throw new Error(uiText('源文件不存在'));
      item.update(parents.get(parent)!).update(JSON.stringify([path, state]));
    } catch (error) {
      if (!failures.length) firstError = error as NodeJS.ErrnoException;
      failures.push({ path, message: String(error) });
    }
  };
  for (const [i, source] of request.sources.entries()) {
    checkCancelled(signal);
    item = createHash('sha256');
    const errors = failures.length;
    await capture(source, initial);
    await capture(request.destinations?.[i] ?? join(request.destination, basename(source)), false);
    const version = errors === failures.length ? item.digest('hex') : '';
    hash.update(version);
    versions?.push(version);
  }
  if (failures.length) {
    const error = new Error(failures[0].path + ' · ' + failures[0].message);
    throw Object.assign(error, { code: firstError?.code, path: firstError?.path });
  }
  return hash.digest('hex');
}
