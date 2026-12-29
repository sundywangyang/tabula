/** Windows 盘符和容量，原生查询不可用时用 PowerShell。 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DriveInfo } from '@tabula/bridge';
import type { DriveProvider } from './types';

const runFile = promisify(execFile);

type WindowsVolumes = Pick<typeof import('fswin'), 'getLogicalDriveListAsync' | 'getVolumeSpaceAsync'>;

// The sidebar starts this scan while the first tab opens. Use the same native
// module as directory listings so this doesn't start a second PowerShell host.
export async function readWindowsVolumes(api: WindowsVolumes = require('fswin')): Promise<DriveInfo[]> {
  const volumes = await api.getLogicalDriveListAsync();
  const letters = Object.keys(volumes).filter(key => /^[a-z]$/i.test(key)).sort();
  return Promise.all(letters.map(async letter => {
    const label = letter.toUpperCase() + ':';
    const mount = label + '\\';
    const space = await api.getVolumeSpaceAsync(mount).catch(() => null);
    const kind = volumes[letter];
    const type: DriveInfo['type'] = kind === 'REMOVABLE' ? 'removable' : kind === 'REMOTE' ? 'network' :
      kind === 'CDROM' ? 'cdrom' : kind === 'FIXED' ? 'fixed' : 'unknown';
    return { mount, label, totalBytes: space?.TOTAL ?? 0, freeBytes: space?.FREE ?? 0, type };
  }));
}

async function scanNative() {
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      readWindowsVolumes(),
      new Promise<DriveInfo[]>(resolve => { timeout = setTimeout(() => resolve([]), 5000); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

export class WindowsDriveProvider implements DriveProvider {
  constructor(private readonly nativeScan = scanNative) {}
  private pending?: Promise<DriveInfo[]>;

  listDrives(): Promise<DriveInfo[]> {
    // Restored windows share the same scan. Do not block directory IPC while
    // PowerShell starts or waits for a network drive.
    return this.pending ??= this.scan().finally(() => { this.pending = undefined; });
  }

  private async scan(): Promise<DriveInfo[]> {
    const native = await this.nativeScan().catch(() => []);
    if (native.length) return native;
    try {
      const { stdout } = await runFile('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ' +
        'Get-PSDrive -PSProvider FileSystem | Select-Object Name,VolumeLabel,Used,Free,Root,@{n="Kind";e={([IO.DriveInfo]::new($_.Root)).DriveType.ToString()}} | ConvertTo-Json -Compress',
      ], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      const ps = stdout.trim();
      if (!ps) return this.fallback();
      const parsed = JSON.parse(ps);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const drives: DriveInfo[] = arr
        .filter((d: any) => d && d.Root)
        .map((d: any) => {
          const mount: string = d.Root;
          const free = Number(d.Free) || 0;
          const total = (Number(d.Used) || 0) + free;
          return {
            mount,
            label: d.VolumeLabel && String(d.VolumeLabel).trim() ? String(d.VolumeLabel) : mount.replace(/\\$/, ''),
            totalBytes: total,
            freeBytes: free,
            type: (d.Kind === 'Removable' ? 'removable' : d.Kind === 'Network' ? 'network' : d.Kind === 'CDRom' ? 'cdrom' : 'fixed') as DriveInfo['type'],
          };
        });
      return drives.length === 0 ? this.fallback() : drives;
    } catch (err) {
      console.warn('[drive-provider] Windows listDrives failed, fallback:', (err as Error).message);
      return this.fallback();
    }
  }

  private fallback(): DriveInfo[] {
    return [{ mount: 'C:\\', label: 'C:', totalBytes: 0, freeBytes: 0, type: 'fixed' }];
  }
}
