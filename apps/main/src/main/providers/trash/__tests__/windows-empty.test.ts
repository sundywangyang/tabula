// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowsTrashProvider } from '../windows';
import { clearScript, clearWindowsDrive } from '../windows-operations';

// No test is allowed to invoke the real Clear-RecycleBin command.
vi.mock('../windows-operations', async importOriginal => ({
  ...await importOriginal<typeof import('../windows-operations')>(),
  clearWindowsDrive: vi.fn(),
}));
const clear = vi.mocked(clearWindowsDrive);
const c = { recyclePath: 'C:\\$Recycle.Bin\\$Ra.txt' };
const d = { recyclePath: 'D:\\$Recycle.Bin\\$Rb.txt' };
const d2 = { recyclePath: 'd:\\$Recycle.Bin\\$Rc.txt' };

function prepare(after: unknown[] | Error) {
  const read = vi.fn<() => Promise<string>>().mockResolvedValueOnce(JSON.stringify([c, d, d2]));
  if (after instanceof Error) read.mockRejectedValueOnce(after);
  else read.mockResolvedValueOnce(JSON.stringify(after));
  return { bin: new WindowsTrashProvider(read), read };
}

describe('01 · drive clearing and authoritative post-operation snapshot', () => {
  beforeEach(() => { clear.mockReset().mockResolvedValue(undefined); });

  it('keeps failed-drive items, names its error and enumerates again after both commands', async () => {
    const { bin, read } = prepare([d, d2]);
    clear.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('拒绝访问'));
    const result = await bin.empty();
    expect(clear.mock.calls).toEqual([['C'], ['D']]);
    expect(read.mock.invocationCallOrder[1]).toBeGreaterThan(clear.mock.invocationCallOrder[1]);
    expect(result).toMatchObject({ ok: false, error: { message: 'D: 拒绝访问' },
      snapshot: { total: 2, entries: [{ itemPath: d.recyclePath }, { itemPath: d2.recyclePath }] } });
  });

  it('does not short circuit on the first error or report success when every drive fails', async () => {
    const { bin, read } = prepare([c, d]);
    clear.mockRejectedValueOnce(new Error('占用')).mockRejectedValueOnce(new Error('权限不足'));
    expect(await bin.empty()).toMatchObject({ ok: false, error: { message: 'C: 占用；D: 权限不足' }, snapshot: { total: 2 } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reports completed commands with residual entries as failures', async () => {
    const { bin } = prepare([d]);
    expect(await bin.empty()).toMatchObject({ ok: false, error: { message: expect.stringContaining('D: 仍有 1 项') } });
  });

  it('retains command errors even when another process removes the last item', async () => {
    const { bin } = prepare([]);
    clear.mockRejectedValue(new Error('拒绝访问'));
    expect(await bin.empty()).toMatchObject({ ok: false, snapshot: { total: 0 } });
  });

  it('reports a failed verification together with the drive error', async () => {
    const { bin } = prepare(new Error('枚举中断'));
    clear.mockRejectedValueOnce(new Error('失败'));
    expect(await bin.empty()).toMatchObject({ ok: false, error: { message: 'C: 失败；无法核对清空结果 枚举中断' } });
  });

  it('only succeeds after confirming a complete empty enumeration', async () => {
    const { bin, read } = prepare([]);
    expect(await bin.empty()).toEqual({ ok: true, data: undefined, snapshot: { total: 0, entries: [] } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not invoke a clear when it cannot enumerate the initial targets', async () => {
    const bin = new WindowsTrashProvider(async () => { throw new Error('读取失败'); });
    expect(await bin.empty()).toMatchObject({ ok: false, error: { message: '读取失败' } });
    expect(clear).not.toHaveBeenCalled();
  });

  it('never passes unknown or UNC locations to the system', async () => {
    const bin = new WindowsTrashProvider(async () => JSON.stringify([{ recyclePath: '\\\\server\\share\\file' }]));
    expect(await bin.empty()).toMatchObject({ ok: false, error: { message: expect.stringContaining('未知磁盘') } });
    expect(clear).not.toHaveBeenCalled();
  });

  it.runIf(process.platform === 'win32')('exercises real PowerShell error handling with a test-only cmdlet', () => {
    // Replace the command name *before* spawning PowerShell, even on test failure.
    const mock = clearScript.replaceAll('Clear-RecycleBin', 'Invoke-TestOnlyClear');
    expect(mock).not.toMatch(/Clear-RecycleBin/i);
    const fn = "function Invoke-TestOnlyClear { [CmdletBinding()] param([string]$DriveLetter,[switch]$Force) " +
      "if (!$Force -or $ErrorActionPreference -ne 'Stop') { throw 'wrong arguments' }; " +
      "if ($DriveLetter -eq 'D') { Write-Error '拒绝访问' } }; ";
    // Windows CI can spend more than eight seconds starting a cold PowerShell process.
    const run = (drive: string) => execFileSync('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', fn + mock], {
        windowsHide: true, encoding: 'utf8', timeout: 20_000, env: { ...process.env, TABULA_TRASH_DRIVE: drive },
      }).trim();
    expect(run('C')).toBe('OK');
    expect(run('D')).toContain('ERROR 拒绝访问');
  }, 45_000);
});
