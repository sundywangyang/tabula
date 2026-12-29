// @vitest-environment node
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { search } from '../filesystem';
import { openPath } from '../open-path';

let root: string;
let folder: string;
let file: string;
const shell = {
  openPath: vi.fn(async (_path: string) => ''),
  readShortcutLink: vi.fn((_path: string) => ({ target: folder })),
};

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), 'tabula-open-'));
  folder = join(root, '资料 目录');
  file = join(root, 'note.txt');
  await mkdir(folder);
  await writeFile(file, 'example');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('rechecks a stale file path before asking the OS to open it', async () => {
  await rename(file, join(root, 'old.txt'));
  await mkdir(file);
  expect(await openPath(file, shell)).toEqual({ ok: true, data: { kind: 'directory', path: file } });
  expect(shell.openPath).not.toHaveBeenCalled();
});

it('keeps a directory junction browsable while excluding its descendants from search', async () => {
  const alias = join(root, 'match');
  await symlink(folder, alias, 'junction');
  await writeFile(join(folder, 'match.txt'), 'content');
  const index = {};
  for (const indexed of [false, true, true]) {
    const result = await search({ path: root, query: 'match', indexed, maxResults: 10 }, undefined, index);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.data.entries).toEqual(expect.arrayContaining([expect.objectContaining({ path: alias, isDirectory: true })]));
    expect(result.data.entries).toHaveLength(2);
    expect(result.data.coverage?.links).toBe(1);
  }
  expect(await openPath(alias, shell)).toEqual({ ok: true, data: { kind: 'directory', path: alias } });
  expect(shell.openPath).not.toHaveBeenCalled();
});

it('resolves folder shortcuts but preserves file shortcuts and their launch arguments', async () => {
  const link = join(root, 'folder.LNK');
  await writeFile(link, '');
  expect(await openPath(link, shell, 'win32')).toEqual({ ok: true, data: { kind: 'directory', path: folder } });
  expect(shell.openPath).not.toHaveBeenCalled();
  shell.readShortcutLink.mockReturnValueOnce({ target: file });
  expect(await openPath(link, shell, 'win32')).toEqual({ ok: true, data: { kind: 'file' } });
  expect(shell.openPath).toHaveBeenCalledWith(link);
});

it.each(['utf8', 'utf16le'] as const)('recognizes a %s local folder Internet shortcut', async encoding => {
  const link = join(root, 'folder.url');
  await writeFile(link, '\ufeff[InternetShortcut]\r\nURL=' + pathToFileURL(folder).href + '\r\n', encoding);
  expect(await openPath(link, shell, 'win32')).toEqual({ ok: true, data: { kind: 'directory', path: folder } });
  expect(shell.openPath).not.toHaveBeenCalled();
});

it('keeps ordinary documents, web links, and non-Windows shortcuts with their associated programs', async () => {
  const web = join(root, 'web.url');
  const other = join(root, 'other.lnk');
  await writeFile(web, '[InternetShortcut]\nURL=https://example.org/');
  await writeFile(other, '');
  await openPath(file, shell, 'win32');
  await openPath(web, shell, 'win32');
  await openPath(other, shell, 'linux');
  expect(shell.openPath.mock.calls).toEqual([[file], [web], [other]]);
  expect(shell.readShortcutLink).not.toHaveBeenCalled();
});

it('reports missing files and failed launches without signalling a successful open', async () => {
  expect(await openPath(join(root, 'missing'), shell)).toMatchObject({ ok: false, error: { code: 'ENOENT' } });
  expect(shell.openPath).not.toHaveBeenCalled();
  shell.openPath.mockResolvedValueOnce('No associated application');
  expect(await openPath(file, shell)).toMatchObject({ ok: false, error: { message: 'No associated application' } });
});
