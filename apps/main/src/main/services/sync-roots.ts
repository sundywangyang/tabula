import { uiText } from '@tabula/core/locale';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAbsolute, join, normalize } from 'node:path';
import type { SyncRoot } from '@tabula/bridge';

const execute = promisify(execFile);

// Enumerate configured roots only when opening the storage section. Do not probe
// the folders themselves: a disconnected provider must not block other locations.
export async function findSyncRoots(env = process.env, registry = readRegistry): Promise<SyncRoot[]> {
  const roots = new Map<string, SyncRoot>();
  const append = (name: string, path?: string) => {
    if (!path || !isAbsolute(path)) return;
    const key = normalize(path).toLowerCase();
    if (!roots.has(key)) roots.set(key, { name, path: normalize(path) });
  };
  for (const key of ['OneDriveCommercial', 'OneDriveConsumer', 'OneDrive']) append(key === 'OneDriveCommercial' ? uiText('OneDrive · 工作') : 'OneDrive', env[key]);
  for (const base of [env.LOCALAPPDATA, env.APPDATA]) {
    if (!base) continue;
    try {
      const accounts = JSON.parse(await fs.readFile(join(base,'Dropbox','info.json'),'utf8'));
      for (const info of Object.values(accounts) as { path?: string }[]) append('Dropbox', info.path);
    } catch { /* Dropbox may not be installed. */ }
  }
  for (const item of await registry()) append(item.name, item.path);
  return [...roots.values()];
}

async function readRegistry(): Promise<SyncRoot[]> {
  if (process.platform !== 'win32') return [];
  const command = [
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$rows=foreach($provider in (Get-ChildItem -LiteralPath HKCU:\\Software\\SyncEngines\\Providers -ErrorAction SilentlyContinue)){',
    'foreach($item in @($provider)+(Get-ChildItem -LiteralPath $provider.PSPath -Recurse -ErrorAction SilentlyContinue)){',
    '$mount=$item.GetValue("MountPoint");if($mount){[pscustomobject]@{name=$provider.PSChildName;path=$mount}}}}',
    'ConvertTo-Json -InputObject @($rows) -Compress',
  ].join('\n');
  try {
    const {stdout} = await execute('powershell.exe',['-NonInteractive','-NoProfile','-Command',command],{ windowsHide:true,timeout:5000 });
    return JSON.parse(stdout.trim() || '[]') ?? [];
  } catch { return []; }
}
