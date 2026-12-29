import type { CommandSpec, KeyCombo } from '@tabula/bridge';
import { parseKeyCombo, isSameCombo, formatKeyCombo } from './keymap-parser';

export function planWindowsPreset(commands: CommandSpec[], current: Map<string, KeyCombo | null>, trash: boolean) {
  const desired = new Map(Object.entries({
    'navigation.back': 'Alt+ArrowLeft', 'navigation.forward': 'Alt+ArrowRight', 'navigation.parent': 'Alt+ArrowUp',
    'file.properties': 'Alt+Enter', 'search.find': 'F3', 'preview.side': 'Alt+P',
    'window.new': 'Ctrl+N', 'file.new-folder': 'Ctrl+Shift+N', 'file.redo-alternate': 'Ctrl+Y',
    ...(trash ? { 'file.trash-alternate': 'Ctrl+D' } : {}),
  }));
  const next = new Map(current);
  const changes: string[] = [];
  for (const [id, key] of desired) {
    const spec = commands.find(s => s.id === id);
    if (!spec || spec.reserved) throw new Error('无法设置 ' + id);
    const combo = parseKeyCombo(key)!;
    const previous = current.get(id);
    if (previous && isSameCombo(previous, combo)) continue;
    const conflict = commands.find(s => s.id !== id && isSameCombo(current.get(s.id) ?? null, combo));
    if (conflict?.reserved) throw new Error('快捷键由系统保留 · ' + key);
    if (conflict && !desired.has(conflict.id)) next.set(conflict.id, null);
    changes.push(key + '　' + (conflict ? conflict.title + ' → ' : '') + spec.title +
      (previous ? '（原 ' + formatKeyCombo(previous) + '）' : ''));
    next.set(id, combo);
  }
  return { next, changes };
}
