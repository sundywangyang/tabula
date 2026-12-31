import { uiText } from '@tabula/core/locale';
import type { CommandSpec, KeyCombo } from '@tabula/bridge';
import { parseKeyCombo, isSameCombo, formatKeyCombo } from './keymap-parser';

const common = { 'window.new': 'Ctrl+N', 'file.new-folder': 'Ctrl+Shift+N' };
const windows = {
  ...common, 'navigation.back': 'Alt+ArrowLeft', 'navigation.forward': 'Alt+ArrowRight', 'navigation.parent': 'Alt+ArrowUp',
  'file.properties': 'Alt+Enter', 'search.find': 'F3', 'preview.side': 'Alt+P', 'file.redo-alternate': 'Ctrl+Y',
  'navigation.back-extra': 'Backspace', 'navigation.address': 'Alt+D', 'navigation.history': 'F4', 'navigation.focus-next': 'F6',
  'search.find-extra': 'Ctrl+E', 'view.info': 'Alt+Shift+P', 'view.fit': 'Ctrl+NumpadAdd',
  'view.largest': 'Ctrl+Shift+1', 'view.large': 'Ctrl+Shift+2', 'view.medium': 'Ctrl+Shift+3', 'view.small': 'Ctrl+Shift+4',
  'view.list': 'Ctrl+Shift+5', 'view.details': 'Ctrl+Shift+6', 'file.copy-path':'Ctrl+Shift+C',
  'file.open':'Enter', 'file.rename':'F2', 'tab.switch-to-1':'Ctrl+1', 'tab.switch-to-2':'Ctrl+2',
  'tab.switch-to-3':'Ctrl+3', 'tab.switch-to-4':'Ctrl+4',
};

// The primary modifier is stored as Ctrl throughout Tabula and maps to Command on a Mac.
export function finderKeys(mac: boolean) {
  return {
    ...common, 'navigation.back':'Ctrl+[', 'navigation.forward':'Ctrl+]', 'navigation.parent':'Ctrl+ArrowUp',
    'file.properties':'Ctrl+I', 'file.duplicate':'Ctrl+D', 'navigation.address':'Ctrl+Shift+G',
    'file.open':'Ctrl+O', 'file.open-extra':'Ctrl+ArrowDown', 'file.rename':'Enter', 'file.rename-extra':'F2',
    'file.trash-alternate':'Ctrl+Backspace', 'file.paste-move':'Ctrl+Alt+V', 'file.copy-path':'Ctrl+Alt+C',
    'file.group-folder':mac?'Ctrl+Meta+N':'Ctrl+Alt+Shift+N', 'navigation.favorites':mac?'Ctrl+Meta+T':'Ctrl+Alt+Shift+T',
    'view.grid':'Ctrl+1', 'view.details':'Ctrl+2', 'view.columns':'Ctrl+3', 'view.gallery':'Ctrl+4',
    'view.hidden':'Ctrl+Shift+.', 'view.sidebar':'Ctrl+Alt+S', 'view.status':'Ctrl+/', 'view.path':'Ctrl+Alt+P',
    'navigation.home':'Ctrl+Shift+H', 'navigation.desktop':'Ctrl+Shift+D', 'navigation.documents':'Ctrl+Shift+O',
    'navigation.downloads':'Ctrl+Alt+L', 'tools.network':'Ctrl+K', 'preview.quick':'Ctrl+Y', 'view.slides':'Ctrl+Alt+Y',
  };
}

export function planWindowsPreset(commands: CommandSpec[], current: Map<string, KeyCombo | null>, trash: boolean, style: 'windows'|'finder' = 'windows') {
  const finder = finderKeys(process.platform==='darwin');
  const keys = style === 'finder' ? finder : {
    ...windows, ...(trash ? { 'file.trash-alternate': 'Ctrl+D' } :
      isSameCombo(current.get('file.trash-alternate') ?? null,parseKeyCombo('Ctrl+D')) ? { 'file.duplicate':'Ctrl+D' } : {}),
  };
  const desired = new Map<string,string>(Object.entries(keys));
  const replacing = new Set(desired.values());
  const next = new Map(current);
  const changes: string[] = [];
  // Remove only exact preset leftovers. A user-edited binding remains untouched.
  for (const [id,key] of Object.entries(style==='finder' ? windows : finder)) {
    if (id === 'file.duplicate' || desired.has(id) || !isSameCombo(current.get(id) ?? null,parseKeyCombo(key)) || replacing.has(key)) continue;
    const spec = commands.find(s=>s.id===id);
    if (spec && !spec.reserved) {
      next.set(id,null);
      changes.push(key+uiText('　取消 ')+spec.title);
    }
  }
  for (const [id, key] of desired) {
    const spec = commands.find(s => s.id === id);
    if (!spec || spec.reserved) throw new Error(uiText('无法设置 ') + id);
    const combo = parseKeyCombo(key);
    if (!combo) throw new Error(uiText('无效快捷键 ')+key);
    const previous = current.get(id);
    if (previous && isSameCombo(previous, combo)) continue;
    const conflict = commands.find(s => s.id !== id && isSameCombo(current.get(s.id) ?? null, combo));
    if (conflict?.reserved) throw new Error(uiText('快捷键由系统保留 · ') + key);
    if (conflict && !desired.has(conflict.id)) next.set(conflict.id, null);
    changes.push(key + '　' + (conflict ? conflict.title + ' → ' : '') + spec.title +
      (previous ? uiText('（原 ') + formatKeyCombo(previous) + '）' : ''));
    next.set(id, combo);
  }
  return { next, changes };
}
