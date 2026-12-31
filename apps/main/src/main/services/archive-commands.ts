import { uiText } from '@tabula/core/locale';
import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';
import type { ArchiveExtractCommand } from '@tabula/bridge';
import { isArchiveFile } from '@tabula/core/file-rules';

const run = promisify(execFile);
const helper = join(__dirname, 'TabulaArchiveCommands.exe').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
const token = /^[a-f0-9]{64}$/;

async function validateArchive(path: string) {
  if (typeof path !== 'string' || path.length > 32767 || !win32.isAbsolute(path) ||
      win32.parse(path).root.length < 3 || /^[\\/]{2}[.?][\\/]/.test(path) ||
      /[\x00-\x1f]/.test(path) || path.slice(2).includes(':') || !isArchiveFile(path)) {
    throw new Error(uiText('压缩文件路径无效'));
  }
  if (!await lstat(path).then(file => file.isFile(), () => false)) throw new Error(uiText('压缩文件不存在或无法访问'));
}

export async function getExtractCommands(path: string): Promise<ArchiveExtractCommand[]> {
  if (process.platform !== 'win32') return [];
  await validateArchive(path);
  const { stdout } = await run(helper, [path], { windowsHide: true, timeout: 15000, encoding: 'utf8' });
  return stdout.split(/\r?\n/).filter(Boolean).map(line => {
    const [id, tool, label, extra] = line.split('\t');
    if (!token.test(id) || !tool || !label || extra !== undefined) throw new Error(uiText('系统解压菜单无效'));
    return { id, tool, label };
  });
}

export async function invokeExtractCommand(path: string, id: string): Promise<void> {
  if (process.platform !== 'win32' || typeof id !== 'string' || !token.test(id)) throw new Error(uiText('解压命令无效'));
  await validateArchive(path);
  try {
    // The helper rebuilds the file's menu, matches the token and invokes the
    // extension directly. No script, executable or Shell verb comes from IPC.
    await run(helper, [path, id], { windowsHide: true, timeout: 120000 });
  } catch (error) {
    const result = error as { code?: number; killed?: boolean };
    if (result.code === 2) throw new Error(uiText('系统解压菜单已变化，请重新右键选择'));
    if (result.killed) throw new Error(uiText('尚未确认解压请求，请检查解压工具窗口'));
    throw new Error(uiText('无法调用系统解压命令，请检查解压工具'));
  }
}
