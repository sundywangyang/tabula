// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { externalPath } from '../explorer';

const compiler = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
it.skipIf(process.platform !== 'win32' || !existsSync(compiler))('resolves and restores the default in a private Windows application hive', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tabula-folder-'));
  const exe = join(dir, 'test.exe');
  try {
    execFileSync(compiler, ['/nologo', '/platform:x64', '/codepage:65001', '/main:FolderDefaultTest',
      '/out:' + exe, join(__dirname, '../DefaultFolder.cs'), join(__dirname, 'FolderDefaultTest.cs')], { windowsHide: true });
    expect(execFileSync(exe, [join(dir, 'folders.dat')], { encoding: 'utf8', windowsHide: true }).trim()).toBe('OK');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}, 20000);

it('keeps spaces, special characters and UNC paths intact in the directory command', () => {
  for (const path of ['C:\\文件 夹\\A & B', '\\\\server\\共享 空间\\项目', 'C:\\']) {
    expect(externalPath(['Tabula.exe', '--tabula-open', path + '\\.'], true)).toBe(path);
  }
});

it('uninstalls the owned verb separately from the menu and skips cleanup on updates', () => {
  const script = readFileSync(join(process.cwd(), 'build-assets/tabula-menu.nsh'), 'utf8');
  expect(script).toContain('!define TABULA_VERB "Tabula.OpenFolder"');
  expect(script).toMatch(/IfNot\} \$\{isUpdated\}\s+!insertmacro restoreFolderDefault/);
  expect(script).toContain('"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" --tabula-open "%1\\."');
  expect(script).toContain('"PreviousVerb"');
  expect(script).not.toMatch(/DeleteRegKey HKCU "\$\{TABULA_DIRECTORY\}"/);
});
