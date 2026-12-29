import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ContextMenu } from '../../ContextMenu';
import { setGlobalState } from '../state';
import { deferred, entry, seedFiles } from '../../../stores/__tests__/file-fixtures';
import type { ArchiveApplication, ArchiveExtractCommand } from '@tabula/bridge';
import { useFileStore } from '../../../stores/file-store';

it('updates an already open archive submenu when installed software is found', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; await seedFiles();
  const pending = deferred<ArchiveApplication[]>(); window.tabula.fs.getArchiveApplications = vi.fn(() => pending.promise);
  window.tabula.fs.openWithArchiveApplication = vi.fn(async () => ({ method: 'application' as const }));
  const element = document.createElement('div'); document.body.append(element); const root = createRoot(element);
  const file = entry('C:\\folder\\文件.rar');
  setGlobalState({ paneId: 'p', entry: file, visible: true, pos: { x: 100, y: 100 } });
  try {
    await act(async () => root.render(<ContextMenu />));
    const item = [...element.querySelectorAll('button')].find(button => button.textContent?.includes('压缩/解压'))!;
    await act(async () => item.click());
    expect(document.querySelector('.submenu-panel')?.textContent).toContain('正在查询系统应用');
    await act(async () => pending.resolve([{ id: '7zip', name: '7-Zip' }]));
    const button = [...document.querySelectorAll<HTMLButtonElement>('.submenu-panel button')].find(item => item.textContent?.includes('使用 7-Zip 打开'))!;
    expect(button).toBeDefined();
    await act(async () => button.click());
    expect(window.tabula.fs.openWithArchiveApplication).toHaveBeenCalledWith(file.path, '7zip');
  } finally {
    await act(async () => { setGlobalState({ paneId: null, entry: null, visible: false, pos: { x: 0, y: 0 } }); root.unmount(); });
    element.remove();
  }
});

it('shows only the current archive’s native extraction commands and dispatches the chosen tool', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  await seedFiles();
  const older = deferred<ArchiveExtractCommand[]>(), current = deferred<ArchiveExtractCommand[]>();
  const invoke = vi.fn(async () => {});
  const refresh = vi.spyOn(useFileStore.getState(), 'requestRefresh').mockImplementation(() => {});
  const open = vi.fn();
  window.tabula.fs.openWithArchiveApplication = open;
  window.tabula.archive = {
    ...window.tabula.archive,
    getExtractCommands: vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(current.promise),
    invokeExtractCommand: invoke,
  };
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  const path = 'C:\\目录\\中文 & 测试.zip';
  const show = (file: string) => setGlobalState({ paneId: 'p', entry: entry(file), visible: true, pos: { x: 100, y: 100 } });
  try {
    show('C:\\目录\\之前.rar');
    await act(async () => root.render(<ContextMenu />));
    await act(async () => show(path));
    const quick = [...element.querySelectorAll('button')].find(b => b.textContent?.includes('快速解压到'))!;
    await act(async () => quick.click());
    await act(async () => older.resolve([{ id: 'old', tool: '旧工具', label: '解压到之前' }]));
    expect(document.querySelector('.submenu-panel')?.textContent).toContain('正在读取系统解压菜单');
    await act(async () => current.resolve([
      { id: 'one', tool: 'NanaZip', label: '提取到当前位置' },
      { id: 'two', tool: 'WPS解压', label: '解压到 中文 & 测试\\' },
    ]));
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.submenu-panel button')];
    expect(buttons.map(b => b.textContent)).toEqual(['提取到当前位置NanaZip', '解压到 中文 & 测试\\WPS解压']);
    await act(async () => buttons[1].click());
    expect(invoke).toHaveBeenCalledWith(path, 'two');
    expect(open).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledWith('p');
  } finally {
    refresh.mockRestore();
    await act(async () => { setGlobalState({ paneId: null, entry: null, visible: false, pos: { x: 0, y: 0 } }); root.unmount(); });
    element.remove();
  }
});
