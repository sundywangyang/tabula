import { uiText } from '@tabula/core/locale';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { NativeFileClipboard } from '@tabula/bridge';
import { createClipboardReader } from './clipboard-reader';
import source from './WindowsFileClipboard.cs?raw';

const helper = join(__dirname, 'TabulaClipboard.exe').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

function clipboardCommand(): [string, string[]] {
  if (existsSync(helper)) return [helper, []];
  // Cross-builds may lack csc. Only the bundled source is interpolated here.
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'",
    source, "'@", "exit [TabulaFileClipboard]::Main()",
  ].join('\n');
  return [powershell, ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]];
}

function invokeClipboard(lines: string[]): Promise<string[]> {
  const [exe, args] = clipboardCommand();
  return new Promise((resolve, reject) => {
    const child = execFile(exe, args, {
      windowsHide: true, timeout: 15000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(error.killed ? uiText('访问系统剪贴板超时') : stderr.trim() || error.message));
        return;
      }
      resolve(stdout.trimEnd().split(/\r?\n/));
    });
    child.stdin?.on('error', reject);
    child.stdin?.end(lines.join('\n') + '\n', 'ascii');
  });
}

function parseSequence(value: string): number {
  if (!/^\d+$/.test(value) || Number(value) > 0xffffffff) throw new Error(uiText('无效的剪贴板序列号'));
  return Number(value);
}

const readFromHelper = createClipboardReader(helper);

export async function readWindowsFileClipboard(): Promise<NativeFileClipboard> {
  const [sequence, mode, ...lines] = await (existsSync(helper) ? readFromHelper() : invokeClipboard(['read']));
  if (mode !== 'copy' && mode !== 'cut') throw new Error(uiText('无效的剪贴板操作'));
  const paths = lines.map(line => Buffer.from(line, 'base64').toString('utf16le'));
  return { sequence: parseSequence(sequence), mode, paths };
}

export async function writeWindowsFileClipboard(paths: string[], mode: 'copy' | 'cut'): Promise<NativeFileClipboard> {
  if (!paths.length || paths.some(path => !isAbsolute(path) || path.includes('\0'))) throw new Error(uiText('文件剪贴板路径无效'));
  const [value] = await invokeClipboard([mode, ...paths.map(path => Buffer.from(path, 'utf16le').toString('base64'))]);
  return { sequence: parseSequence(value), mode, paths };
}

export async function clearWindowsFileClipboard(sequence: number): Promise<boolean> {
  const [cleared] = await invokeClipboard(['clear', String(parseSequence(String(sequence)))]);
  return cleared === '1';
}
