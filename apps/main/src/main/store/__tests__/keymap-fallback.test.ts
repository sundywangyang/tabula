/** 同一配置文件无法读取时,快捷键也回退到本次运行的内存状态。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandSpec, KeyCombo } from '@tabula/bridge';

const mocks = vi.hoisted(() => ({ construct: vi.fn(), get: vi.fn(), set: vi.fn() }));
vi.mock('electron-store', () => ({
  default: class {
    constructor(options: unknown) { mocks.construct(options); }
    get(key: string) { return mocks.get(key); }
    set(key: string, value: unknown) { mocks.set(key, value); }
  },
}));

const combo = (key: string): KeyCombo => ({ key, ctrl: true, alt: true, shift: false, meta: false });
const specs: CommandSpec[] = [{ id: 'test.action', title: 'Test', category: 'Test', defaultCombo: combo('j'), reserved: false }];

beforeEach(() => {
  vi.resetModules();
  mocks.construct.mockReset();
  mocks.get.mockReset().mockReturnValue({});
  mocks.set.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('shortcut configuration fallback', () => {
  it('uses default shortcuts when the shared configuration is corrupt and keeps later edits in memory', async () => {
    mocks.construct.mockImplementation(() => { throw new SyntaxError('invalid JSON'); });
    const { initKeymap, getKeymapManager } = await import('../../keymap/keymap-manager');
    expect(() => initKeymap(specs)).not.toThrow();
    const keymap = getKeymapManager();
    expect(keymap.getBindings()[0]?.combo).toEqual(combo('j'));
    expect(keymap.setBinding('test.action', combo('k')).ok).toBe(true);
    initKeymap(specs);
    expect(keymap.getBindings()[0]?.combo).toEqual(combo('k'));
    keymap.resetAll();
    expect(keymap.getBindings()[0]?.combo).toEqual(combo('j'));
    expect(mocks.construct).toHaveBeenCalledOnce();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('falls back when reading an already constructed store fails', async () => {
    mocks.get.mockImplementation(() => { throw new Error('unreadable'); });
    const { initKeymap, getKeymapManager } = await import('../../keymap/keymap-manager');
    initKeymap(specs);
    const keymap = getKeymapManager();
    expect(keymap.setBinding('test.action', null).ok).toBe(true);
    expect(keymap.getBindings()[0]?.combo).toBeNull();
    expect(mocks.get).toHaveBeenCalledOnce();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('retains shortcut edits after a write failure without retrying the original file', async () => {
    const { initKeymap, getKeymapManager } = await import('../../keymap/keymap-manager');
    initKeymap(specs);
    mocks.set.mockImplementation(() => { throw new Error('read-only storage'); });
    const keymap = getKeymapManager();
    expect(keymap.setBinding('test.action', combo('k')).ok).toBe(true);
    expect(keymap.getBindings()[0]?.combo).toEqual(combo('k'));
    keymap.setBinding('test.action', null);
    initKeymap(specs);
    expect(keymap.getBindings()[0]?.combo).toBeNull();
    expect(mocks.set).toHaveBeenCalledOnce();
  });
});

it('04–06 · previews the Windows preset, keeps Ctrl+D and custom keys until explicitly confirmed',async()=>{
  const { initKeymap, getKeymapManager } = await import('../../keymap/keymap-manager');
  const { COMMAND_CATALOG,parseKeyCombo } = await import('../../keymap/command-catalog');
  mocks.get.mockReturnValue({'test.action':'Ctrl+Alt+K'});
  initKeymap([...COMMAND_CATALOG,...specs]);
  const manager = getKeymapManager();
  const binding = (id:string) => manager.getBindings().find(row=>row.commandId===id)?.combo;
  const initial = binding('file.duplicate');
  expect(initial).toEqual(parseKeyCombo('Ctrl+D'));
  const preview = manager.windowsPreset(false);
  expect(mocks.set).not.toHaveBeenCalled();
  expect(()=>manager.windowsPreset(true,preview)).toThrow('重新核对');
  manager.windowsPreset(false,preview);
  expect(binding('file.duplicate')).toEqual(initial);
  for (const [id,key] of Object.entries({
    'navigation.back':'Alt+ArrowLeft','navigation.forward':'Alt+ArrowRight','navigation.parent':'Alt+ArrowUp',
    'file.properties':'Alt+Enter','preview.side':'Alt+P','search.find':'F3','window.new':'Ctrl+N',
    'file.new-folder':'Ctrl+Shift+N','file.redo-alternate':'Ctrl+Y','test.action':'Ctrl+Alt+K',
  })) expect(binding(id)).toEqual(parseKeyCombo(key));
  mocks.get.mockReturnValue(mocks.set.mock.calls[0][1]);
  const optional = manager.windowsPreset(true);
  expect(optional).toEqual([expect.stringMatching(/Ctrl\+D.*复制.*回收站/)]);
  manager.windowsPreset(true,optional);
  expect(binding('file.duplicate')).toBeNull();
  expect(binding('file.trash-alternate')).toEqual(initial);
});

it('switches between Finder and Windows with no duplicate keys or leftover destructive shortcuts',async()=>{
  const {planWindowsPreset}=await import('../../keymap/windows-preset');
  const {COMMAND_CATALOG,parseKeyCombo,formatKeyCombo}=await import('../../keymap/command-catalog');
  const commands=[...COMMAND_CATALOG,...specs];
  const initial=new Map(commands.map(c=>[c.id,c.defaultCombo]));
  initial.set('test.action',parseKeyCombo('Ctrl+Alt+K'));
  const windows=planWindowsPreset(commands,initial,true).next;
  expect(windows.get('file.trash-alternate')).toEqual(parseKeyCombo('Ctrl+D'));
  const finder=planWindowsPreset(commands,windows,false,'finder').next;
  expect(finder.get('file.trash-alternate')).toEqual(parseKeyCombo('Ctrl+Backspace'));
  expect(finder.get('file.duplicate')).toEqual(parseKeyCombo('Ctrl+D'));
  expect(finder.get('view.columns')).toEqual(parseKeyCombo('Ctrl+3'));
  expect(finder.get('file.rename')).toEqual(parseKeyCombo('Enter'));
  expect(finder.get('navigation.back-extra')).toBeNull();
  expect(planWindowsPreset(commands,finder,false,'finder').changes).toEqual([]);
  const back=planWindowsPreset(commands,finder,false).next;
  expect(back.get('file.duplicate')).toEqual(parseKeyCombo('Ctrl+D'));
  expect(back.get('file.trash-alternate')).toBeNull();
  expect(back.get('file.open')).toEqual(parseKeyCombo('Enter'));
  expect(back.get('tab.switch-to-3')).toEqual(parseKeyCombo('Ctrl+3'));
  for (const state of [windows,finder,back]) {
    const keys=[...state.values()].filter(Boolean).map(formatKeyCombo);
    expect(new Set(keys).size).toBe(keys.length);
    expect(state.get('test.action')).toEqual(parseKeyCombo('Ctrl+Alt+K'));
  }
});

it('unchecking the Windows recycle option restores copy without affecting permanent delete',async()=>{
  const {planWindowsPreset}=await import('../../keymap/windows-preset');
  const {COMMAND_CATALOG,parseKeyCombo}=await import('../../keymap/command-catalog');
  const initial=new Map(COMMAND_CATALOG.map(c=>[c.id,c.defaultCombo]));
  const enabled=planWindowsPreset(COMMAND_CATALOG,initial,true).next;
  const safe=planWindowsPreset(COMMAND_CATALOG,enabled,false).next;
  expect(safe.get('file.trash-alternate')).toBeNull();
  expect(safe.get('file.duplicate')).toEqual(parseKeyCombo('Ctrl+D'));
  expect(safe.get('file.delete-permanent')).toEqual(parseKeyCombo('Shift+Delete'));
});
