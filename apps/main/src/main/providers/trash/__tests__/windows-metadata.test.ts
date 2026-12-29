import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WindowsTrashProvider } from '../windows';
import { restoreWindowsItem } from '../windows-operations';

const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const when = 1_712_345_678_000;

function metadata(original: string) {
  const text = Buffer.from(original + '\0', 'utf16le');
  const bytes = Buffer.alloc(28 + text.length);
  bytes.writeBigInt64LE(2n);
  bytes.writeBigInt64LE(5_000_000_000n, 8);
  bytes.writeBigInt64LE(BigInt(when + 712) * 10000n + 116444736000000000n, 16);
  bytes.writeInt32LE(text.length / 2, 24);
  text.copy(bytes, 28);
  return bytes;
}

// Exercise the production parser and output protocol on an isolated directory.
// These tests never open a system Recycle Bin.
describe.runIf(process.platform === 'win32' && existsSync(csc))('Windows recycle metadata', () => {
  let root: string;
  let exe: string;
  beforeAll(() => {
    const tmp = resolve('out/test-fixtures');
    mkdirSync(tmp, { recursive: true });
    root = mkdtempSync(join(tmp, 'bin-'));
    exe = join(root, 'fixture.exe');
    const sources = resolve('apps/main/src/main/providers/trash');
    execFileSync(csc, ['/nologo', '/platform:x64', '/main:TrashFixture', '/out:' + exe,
      join(sources, 'TrashReader.cs'), join(sources, 'TrashMetadata.cs'), join(sources, 'TrashRestore.cs'),
      join(sources, '__tests__/TrashFixture.cs')],
    { windowsHide: true });
  });

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function fixture() {
    return mkdtempSync(join(root, 'items-'));
  }
  function run(dir: string, ...args: string[]) {
    const proc = spawnSync(exe, [dir, ...args], { encoding: 'utf8', windowsHide: true });
    if (proc.error) throw proc.error;
    return { code: proc.status, lines: proc.stdout.trim().split(/\r?\n/) };
  }

  it('pairs by suffix, skips orphans and preserves original names, large sizes, folders and UTC seconds', async () => {
    const dir = fixture();
    const path = join(parse(dir).root, '中文 空格', '文档😀.txt');
    writeFileSync(join(dir, '$I123456.txt'), metadata(path));
    writeFileSync(join(dir, '$R123456.txt'), 'fixture');
    writeFileSync(join(dir, '$I654321'), metadata(join(parse(dir).root, '资料')));
    mkdirSync(join(dir, '$R654321'));
    writeFileSync(join(dir, '$Iorphan'), 'stray index');
    writeFileSync(join(dir, '$Rorphan2'), 'stray data');
    const result = run(dir);
    expect(result.code).toBe(0);
    expect(result.lines.pop()).toBe('END');
    const provider = new WindowsTrashProvider(async function* () { yield* result.lines; });
    expect(await provider.list()).toMatchObject({ ok: true, data: { total: 2, entries: [
      { itemPath: join(dir, '$R123456.txt'), originalPath: path, deletedTime: when, size: 5_000_000_000, isDirectory: false },
      { originalPath: join(parse(dir).root, '资料'), isDirectory: true },
    ] } });
  });

  it('retains a root-level original path and the JSON fields passed to the renderer', async () => {
    const dir = fixture();
    const name = '测试 emoji 🚀.txt';
    const originalPath = join(parse(dir).root, name);
    const itemPath = join(dir, '$Rroot.txt');
    writeFileSync(join(dir, '$Iroot.txt'), metadata(originalPath));
    writeFileSync(itemPath, 'fixture');
    const { lines } = run(dir);
    const entry = { itemPath, name, originalPath, deletedTime: when, size: 5_000_000_000, isDirectory: false };
    expect(JSON.parse(lines[0])).toEqual([entry]);
    const provider = new WindowsTrashProvider(async () => lines[0]);
    expect(await provider.list()).toEqual({ ok: true, data: { entries: [entry], total: 1 } });
  });

  it.each([false, true])('02 · moves a real local Shell fixture, returns its final path and verifies file ID (folder=%s)', async folder => {
    const dir = fixture();
    const source = join(dir, "$R中文 一'二" + (folder ? '' : '.txt'));
    const target = join(dir, "原 $名称 一'二" + (folder ? '' : '.txt'));
    if (folder) mkdirSync(source);
    writeFileSync(folder ? join(source, 'child.txt') : source, 'fixture');
    const result = await restoreWindowsItem(source, target, async (itemPath, originalPath) => {
      const move = run('move-fixture', itemPath, originalPath);
      expect(move.code).toBe(0);
      return move.lines[0];
    });
    expect(result).toEqual({ ok: true, data: { restoredPath: target } });
    expect(existsSync(source)).toBe(false);
    expect(readFileSync(folder ? join(target, 'child.txt') : target, 'utf8')).toBe('fixture');
  });

  it.each([false,true])('07 · redirects a real Shell move and keeps both names (folder=%s)', async folder => {
    const dir = fixture();
    const destination = join(dir, '新位置');
    mkdirSync(destination);
    const source = join(dir,'$Ritem');
    const name = folder ? '目录.a' : '同名.txt';
    const original = join(dir, '已不存在', name);
    const existing = join(destination, name);
    const redirected = join(destination, folder ? '目录.a (2)' : '同名 (2).txt');
    if (folder) mkdirSync(source);
    writeFileSync(folder ? join(source,'a') : source,'restored');
    writeFileSync(existing,'keep');
    const result = await restoreWindowsItem(source,original,async (path,expected,to)=>{
      const moved = run('restore-to', path, expected, to!);
      expect(moved.code).toBe(0);
      return moved.lines[0];
    },destination);
    expect(result).toEqual({ok:true,data:{restoredPath:redirected}});
    expect(readFileSync(existing,'utf8')).toBe('keep');
    expect(readFileSync(folder ? join(redirected,'a') : redirected,'utf8')).toBe('restored');
    expect(existsSync(source)).toBe(false);
  });

  it('completes empty, full and single-item tail batches', () => {
    const dir = fixture();
    expect(run(dir)).toEqual({ code: 0, lines: ['END'] });
    for (let i = 0; i < 129; i++) {
      writeFileSync(join(dir, '$I' + i), metadata(join(dir, String(i))));
      mkdirSync(join(dir, '$R' + i));
    }
    const result = run(dir);
    expect(result.lines.pop()).toBe('END');
    expect(result.lines.map(line => JSON.parse(line).length)).toEqual([128, 1]);
  });

  it.each(['unsupported', 'truncated', 'length', 'terminator', 'path', 'changed'])('does not commit a %s scan', mode => {
    const dir = fixture();
    let bytes = metadata(mode === 'path' ? 'relative.txt' : join(dir, 'fixture'));
    if (mode === 'unsupported') bytes.writeBigInt64LE(9n);
    if (mode === 'truncated') bytes = Buffer.from([1]);
    if (mode === 'length') bytes.writeInt32LE(99999, 24);
    if (mode === 'terminator') bytes[bytes.length - 1] = 1;
    writeFileSync(join(dir, '$I123456'), bytes);
    mkdirSync(join(dir, '$R123456'));
    const result = run(dir, ...(mode === 'changed' ? ['change'] : []));
    expect(result.code).toBe(1);
    expect(result.lines).not.toContain('END');
  });
});
