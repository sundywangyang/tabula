// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { getExtractCommands, invokeExtractCommand } from '../archive-commands';

const { run, stat } = vi.hoisted(() => ({ run: vi.fn(), stat: vi.fn() }));
vi.mock('node:fs/promises', () => ({ lstat: stat }));
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: run }),
}));
const file = 'C:\\测试 目录\\中文 & 文件.zip', id = '2'.repeat(64);
beforeEach(() => {
  vi.resetAllMocks();
  stat.mockResolvedValue({ isFile: () => true });
  run.mockResolvedValue({ stdout: id + '\tNanaZip\t提取到当前位置\r\n' });
});

it.skipIf(process.platform !== 'win32')('passes an opaque token and the exact path only to the bundled helper', async () => {
  expect(await getExtractCommands(file)).toEqual([{ id, tool: 'NanaZip', label: '提取到当前位置' }]);
  await invokeExtractCommand(file, id);
  expect(run).toHaveBeenLastCalledWith(expect.stringMatching(/TabulaArchiveCommands\.exe$/), [file, id],
    expect.objectContaining({ windowsHide: true }));
  run.mockRejectedValueOnce({ code: 2 });
  await expect(invokeExtractCommand(file, id)).rejects.toThrow('菜单已变化');
});

it.skipIf(process.platform !== 'win32')('never forwards arbitrary verbs, missing archives or other file types', async () => {
  for (const path of ['relative.zip', '\\root.zip', '\\\\.\\device.zip', file + '.exe', file + ':test.zip', file + '\0.zip']) {
    await expect(invokeExtractCommand(path, id)).rejects.toThrow();
  }
  await expect(invokeExtractCommand(file, 'delete')).rejects.toThrow();
  stat.mockResolvedValueOnce({ isFile: () => false });
  await expect(invokeExtractCommand(file, id)).rejects.toThrow('不存在');
  expect(run).not.toHaveBeenCalled();
});

it.skipIf(process.platform === 'win32')('does not offer Windows shell commands elsewhere', async () => {
  expect(await getExtractCommands('/tmp/file.zip')).toEqual([]);
  expect(run).not.toHaveBeenCalled();
});
