// @vitest-environment node
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFolderDefault } from '../folder-default';
import type { IpcContext } from '../context';

const mocks = vi.hoisted(() => ({
  handle: vi.fn(), execute: vi.fn(), exists: vi.fn(), seen: false, app: { isPackaged: true },
}));
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle }, app: mocks.app }));
vi.mock('node:fs', () => ({ existsSync: mocks.exists }));
vi.mock('node:child_process', () => ({ execFile: mocks.execute }));
vi.mock('../../store/config', () => ({
  getConfig: () => mocks.seen,
  setConfig: (key: string, value: boolean) => { if (key === 'folderDefaultPromptSeen') mocks.seen = value; },
}));

function setup(isExternalLaunch = false) {
  const makeWindow = () => ({
    isDestroyed: () => false,
    webContents: { mainFrame: {}, getURL: () => pathToFileURL(join(__dirname, '../../renderer/index.html')).href },
  });
  const main = makeWindow(), second = makeWindow();
  const windowManager = { getMainWindow: () => main, getAllWindows: () => [main, second] };
  registerFolderDefault({ windowManager, isExternalLaunch } as unknown as IpcContext);
  const listener = mocks.handle.mock.lastCall![1];
  return async (action: string, win = 'main') => {
    const sender = (win === 'second' ? second : main).webContents;
    return listener({ sender, senderFrame: win === 'subframe' ? {} : sender.mainFrame }, action);
  };
}

describe.skipIf(process.platform !== 'win32')('per-user folder default', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.app.isPackaged = true;
    mocks.seen = false;
    mocks.exists.mockReturnValue(true);
    mocks.execute.mockImplementation((_file, args, _options, done) =>
      done(null, { stdout: args[0] === 'enable' ? 'enabled\r\n' : 'disabled\r\n' }));
  });

  it('only offers once in the first window and does not write on launch', async () => {
    const invoke = setup();
    expect(await invoke('offer', 'second')).toMatchObject({ data: 'unavailable' });
    const [first, second] = await Promise.all([invoke('offer'), invoke('offer')]);
    expect(first.data).toBe('disabled');
    expect(second.data).toBe('unavailable');
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.execute).toHaveBeenCalledWith(expect.stringMatching(/TabulaFolders\.exe$/),
      ['status', process.execPath], expect.objectContaining({ windowsHide: true }), expect.any(Function));
    expect((await setup()('offer')).data).toBe('unavailable');
    expect((await invoke('enable')).data).toBe('enabled');
    expect((await invoke('restore', 'second')).data).toBe('disabled');
  });

  it('leaves external launches, development and standalone builds untouched', async () => {
    expect((await setup(true)('offer')).data).toBe('unavailable');
    mocks.app.isPackaged = false;
    expect((await setup()('enable')).data).toBe('unavailable');
    mocks.app.isPackaged = true;
    mocks.exists.mockReturnValue(false);
    expect((await setup()('enable')).data).toBe('unavailable');
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.seen).toBe(false);
  });

  it('rejects subframes and unknown commands and reports helper errors', async () => {
    const invoke = setup();
    expect((await invoke('enable', 'subframe')).ok).toBe(false);
    expect((await invoke('delete')).ok).toBe(false);
    expect(mocks.execute).not.toHaveBeenCalled();
    mocks.execute.mockImplementationOnce((_file, _args, _options, done) => done({ stderr: '拒绝访问' }));
    expect(await invoke('enable')).toMatchObject({ ok: false, error: { message: '拒绝访问' } });
    expect(mocks.seen).toBe(false);
    expect((await invoke('status')).data).toBe('disabled');
  });
});
