import { open, stat } from 'node:fs/promises';
import { extname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenPathResult, Result } from '@tabula/bridge';
import { mapError, ok } from './result';

type PathShell = Pick<Electron.Shell, 'readShortcutLink' | 'openPath'>;

// Internet shortcuts can point to local folders as well as web pages. Read only
// the InternetShortcut section, without treating an arbitrary URL as a path.
async function internetShortcut(path: string): Promise<string | undefined> {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const encoding = buffer[0] === 0xff && buffer[1] === 0xfe ? 'utf16le' : 'utf8';
    let section = false;
    for (const line of buffer.toString(encoding, 0, bytesRead).split(/\r?\n/)) {
      const value = line.trim();
      if (value.startsWith('[')) section = value.toLowerCase() === '[internetshortcut]';
      const match = section && /^URL\s*=\s*(file:.+)$/i.exec(value);
      if (match) return fileURLToPath(match[1]);
    }
  } finally {
    await file.close();
  }
}

/** Resolve on explicit open only. Never scan shortcut targets during listing or search. */
export async function folderShortcut(
  path: string, shell: Pick<PathShell, 'readShortcutLink'>, platform = process.platform,
): Promise<string | undefined> {
  if (platform !== 'win32') return;
  const ext = extname(path).toLowerCase();
  if (ext !== '.lnk' && ext !== '.url') return;
  try {
    const target = ext === '.lnk' ? shell.readShortcutLink(path).target : await internetShortcut(path);
    if (target && isAbsolute(target) && (await stat(target)).isDirectory()) return target;
  } catch {
    // Let Windows handle unreadable, non-filesystem or broken shortcuts as before.
  }
}

export async function openPath(path: string, shell: PathShell, platform = process.platform): Promise<Result<OpenPathResult>> {
  try {
    // A pinned file or a saved search result may have changed since it was listed.
    const info = await stat(path);
    if (info.isDirectory()) return ok({ kind: 'directory', path });
    const folder = await folderShortcut(path, shell, platform);
    if (folder) return ok({ kind: 'directory', path: folder });
    const error = await shell.openPath(path);
    if (error) return mapError(new Error(error), path);
    return ok({ kind: 'file' });
  } catch (error) {
    return mapError(error, path);
  }
}
