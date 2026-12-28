// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { readWindowsVolumes, WindowsDriveProvider } from '../windows';

const scan = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: scan }),
}));

afterEach(() => { vi.resetAllMocks(); vi.restoreAllMocks(); });

it('shares concurrent drive scans but picks up a later manual refresh', async () => {
  const provider = new WindowsDriveProvider(async () => []);
  const c = { Root: 'C:\\', VolumeLabel: '本地磁盘', Used: 122, Free: 78 };
  const d = { Root: 'D:\\', VolumeLabel: '', Used: 90, Free: 10 };
  scan.mockResolvedValueOnce({ stdout: JSON.stringify(c) }).mockResolvedValueOnce({ stdout: JSON.stringify([c, d]) });
  const first = provider.listDrives();
  const second = provider.listDrives();
  expect(second).toBe(first);
  expect(await first).toEqual([{ mount: 'C:\\', label: '本地磁盘', totalBytes: 200, freeBytes: 78, type: 'fixed' }]);
  expect(scan).toHaveBeenCalledTimes(1);
  const refreshed = await provider.listDrives();
  expect(refreshed[1]).toMatchObject({ label: 'D:', totalBytes: 100, freeBytes: 10 });
  expect(scan).toHaveBeenCalledTimes(2);
  expect(scan).toHaveBeenCalledWith('powershell.exe', expect.any(Array), expect.objectContaining({ windowsHide: true, timeout: 5000 }));
});

it('falls back after a timeout and allows later scans to retry', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  scan.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ stdout: '{"Root":"D:\\\\"}' });
  const provider = new WindowsDriveProvider(async () => { throw new Error('native unavailable'); });
  expect((await provider.listDrives())[0].mount).toBe('C:\\');
  expect((await provider.listDrives())[0].mount).toBe('D:\\');
});

it('shares the native query and refreshes drive space without starting PowerShell', async () => {
  const getVolumeSpaceAsync = vi.fn().mockResolvedValueOnce({ TOTAL: 10, FREE: 0 }).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ TOTAL: 10, FREE: 7 });
  const drives = vi.fn(() => readWindowsVolumes({
    getLogicalDriveListAsync: async () => ({ Y: 'REMOTE', C: 'FIXED' } as const),
    getVolumeSpaceAsync,
  }));
  const provider = new WindowsDriveProvider(drives);
  const first = provider.listDrives();
  expect(first).toBe(provider.listDrives());
  expect(await first).toMatchObject([
    { mount: 'C:\\', label: 'C:', totalBytes: 10, freeBytes: 0 },
    { mount: 'Y:\\', label: 'Y:', totalBytes: 0, freeBytes: 0 },
  ]);
  expect((await provider.listDrives())[0].freeBytes).toBe(7);
  expect(drives).toHaveBeenCalledTimes(2);
  expect(scan).not.toHaveBeenCalled();
});
