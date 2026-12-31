import { uiText } from '@tabula/core/locale';
import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import type { Result } from '@tabula/bridge';

export function externalPath(args: string[], packaged: boolean): string | undefined {
  const values = args.slice(packaged ? 1 : 2);
  const flag = values.indexOf('--tabula-open');
  const candidate = flag >= 0 ? values[flag + 1] : values.find(p => win32.isAbsolute(p));
  if (!candidate || !win32.isAbsolute(candidate) || candidate.includes('\0')) return;
  return win32.normalize(candidate);
}

export class OpenInbox {
  private pending: string[] = [];
  push(path?: string) { if (path) this.pending.push(path); }
  take() { return this.pending.splice(0); }
}
export const openInbox = new OpenInbox();

const roots = ['Directory', 'Directory\\Background'].map(kind => 'HKCU\\Software\\Classes\\' + kind + '\\shell\\Tabula');
const run = promisify(execFile);
type Runner = (args: string[]) => Promise<string>;
const registry: Runner = async args => (await run('reg.exe', args, { windowsHide: true, timeout: 6000 })).stdout;
function command(executable: string, index: number) {
  return '"' + executable + '" --tabula-open "' + (index ? '%V\\.' : '%1') + '"';
}

export async function explorerMenu(executable: string, enabled?: boolean, execute: Runner = registry): Promise<Result<boolean>> {
  const exists = async (key: string) => {
    try { await execute(['query', key]); return true; }
    catch (e) { if ((e as NodeJS.ErrnoException).code && Number((e as any).code) !== 1) throw e; return false; }
  };
  const remove = async () => {
    for (const key of roots) if (await exists(key)) await execute(['delete', key, '/f']);
  };
  try {
    if (enabled === false) await remove();
    if (enabled === true) {
      try {
        for (const [index, key] of roots.entries()) {
          await execute(['add', key, '/ve', '/d', uiText('在 Tabula 中打开'), '/f']);
          await execute(['add', key, '/v', 'Icon', '/d', '"' + executable + '",0', '/f']);
          await execute(['add', key + '\\command', '/ve', '/d', command(executable, index), '/f']);
        }
      } catch (error) { await remove(); throw error; }
    }
    for (const key of roots) if (!await exists(key + '\\command')) return { ok: true, data: false };
    return { ok: true, data: true };
  } catch (e) { return { ok: false, error: { code: 'UNKNOWN', message: String(e) } }; }
}
