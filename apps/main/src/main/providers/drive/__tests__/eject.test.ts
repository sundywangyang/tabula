// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { ejectDrive } from '../eject';
import { readWindowsVolumes } from '../windows';

const drives = { C: 'FIXED', E: 'REMOVABLE', N: 'REMOTE' } as const;
it('distinguishes removable volumes and refuses non-removable or nested mounts', async () => {
  const api = { getLogicalDriveListAsync: async () => drives, ejectDriveAsync: vi.fn(), getVolumeSpaceAsync: async () => null };
  expect((await readWindowsVolumes(api)).map(d => d.type)).toEqual(['fixed', 'removable', 'network']);
  for (const mount of ['C:\\', 'N:\\', 'E:\\test', 'X:\\']) expect((await ejectDrive(mount, vi.fn(), api)).ok).toBe(false);
  expect(api.ejectDriveAsync).not.toHaveBeenCalled();
});
it('reinstates listeners when ejection is vetoed and verifies disappearance on success', async () => {
  const resume = vi.fn(), suspend = vi.fn(() => resume);
  const api = { getLogicalDriveListAsync: vi.fn().mockResolvedValue(drives), ejectDriveAsync: vi.fn().mockResolvedValue(false) };
  expect(await ejectDrive('E:\\', suspend, api)).toMatchObject({ ok: false, error: { code: 'EBUSY', message: expect.stringContaining('E:') } });
  expect(resume).toHaveBeenCalledOnce();
  api.ejectDriveAsync.mockResolvedValue(true);
  api.getLogicalDriveListAsync.mockResolvedValueOnce(drives).mockResolvedValueOnce({ C: 'FIXED' });
  expect((await ejectDrive('E:\\', suspend, api)).ok).toBe(true);
  expect(api.ejectDriveAsync).toHaveBeenLastCalledWith('E', 1);
  expect(resume).toHaveBeenCalledOnce();
});
