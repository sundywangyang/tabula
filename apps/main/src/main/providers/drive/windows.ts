/**
 * Windows DriveProvider — 用 PowerShell Get-PSDrive -PSProvider FileSystem
 * 列出所有文件系统盘符, JSON 输出后解析。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DriveInfo } from '@tabula/bridge';
import type { DriveProvider } from './types';

const runFile = promisify(execFile);

export class WindowsDriveProvider implements DriveProvider {
  private pending?: Promise<DriveInfo[]>;

  listDrives(): Promise<DriveInfo[]> {
    // Restored windows share the same scan. Do not block directory IPC while
    // PowerShell starts or waits for a network drive.
    return this.pending ??= this.scan().finally(() => { this.pending = undefined; });
  }

  private async scan(): Promise<DriveInfo[]> {
    try {
      const { stdout } = await runFile('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ' +
        'Get-PSDrive -PSProvider FileSystem | Select-Object Name,VolumeLabel,Used,Free,Root | ConvertTo-Json -Compress',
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
            type: 'fixed' as const,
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
