import { uiText } from '@tabula/core/locale';
import { existsSync, promises as fs } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { dirname, join, resolve } from 'node:path';
import type { ArchiveError, ArchiveInfo, Result } from '@tabula/bridge';
import type { ArchiveJobInternal } from './types';

type ReadResult = Result<{ info: ArchiveInfo; data?: [string, Uint8Array][] }, ArchiveError>;

/** Each decoder runs in a disposable worker with no host filesystem mounted in WASM. */
export function readSeven(archive: string, password?: string, selected?: string[], job?: ArchiveJobInternal): Promise<ReadResult> {
  const resources = join(process.resourcesPath || '', 'seven');
  const packaged = existsSync(join(resources, 'seven-worker.cjs'));
  const script = packaged ? join(resources, 'seven-worker.cjs') : resolve('build-assets/seven-worker.cjs');
  const engine = packaged ? resources : resolve('out/seven');
  return new Promise(resolveResult => {
    const worker = new Worker(script, { workerData: { engine, archive, password, selected } });
    let ended = false;
    const finish = (result: ReadResult) => {
      if (ended) return;
      ended = true;
      if (job) job.terminator = undefined;
      void worker.terminate();
      resolveResult(result);
    };
    const fail = (message: string) => finish({ ok: false, error: { code: 'IO_ERROR', message } });
    if (job) job.terminator = () => fail(uiText('已取消解压'));
    worker.once('message', finish);
    worker.once('error', e => fail(e.message));
    worker.once('exit', () => fail(uiText('7z 任务已停止')));
  });
}

export async function checkParents(target: string) {
  let path = dirname(target);
  while (true) {
    const stat = await fs.lstat(path).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
    if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) throw new Error(uiText('解压目标包含链接或非目录：') + path);
    if (dirname(path) === path) break;
    path = dirname(path);
  }
}
