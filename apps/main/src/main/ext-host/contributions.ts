import { uiText } from '@tabula/core/locale';
import type { ExtensionContributions, ExtensionManifest, ExtensionSetting, ExtensionValues, CommandSpec } from '@tabula/bridge';
import { getAllCommands, parseKeyCombo, isReservedCombo } from '../keymap/command-catalog';

export function validValue(field: ExtensionSetting, value: unknown) {
  if (typeof value !== field.type) return false;
  if (field.enum && !field.enum.some(option => option === value)) return false;
  if (typeof value === 'number') return Number.isFinite(value) && value >= (field.minimum ?? -Infinity) && value <= (field.maximum ?? Infinity);
  return typeof value === 'boolean' || (typeof value === 'string' && value.length <= 4096);
}

export function validateContributions(c: ExtensionContributions) {
  const invalid = () => { throw Error(uiText('扩展贡献配置无效')); };
  if (!c || typeof c !== 'object' || Array.isArray(c)) invalid();
  for (const key of ['themes','views','previewers','keybindings','commands','panels'] as const) {
    const items = c[key];
    if (items && (!Array.isArray(items) || items.length > 128 || items.some(it => !it || typeof it !== 'object'))) invalid();
  }
  const text = (s:unknown) => typeof s === 'string' && s.trim().length > 0 && s.length <= 192;
  for (const p of c.panels ?? []) if (p.location && !['left','right','bottom'].includes(p.location)) invalid();
  for (const cmd of c.commands ?? []) if (!text(cmd.command) || (cmd.title !== undefined && !text(cmd.title)) || (cmd.category && !text(cmd.category))) invalid();
  for (const v of c.views ?? []) if (!text(v.id) || !text(v.name)) invalid();
  for (const p of c.previewers ?? []) {
    if (!text(p.id) || ![p.extension,p.mimeType,p.scheme].some(text) ||
        [p.extension,p.mimeType,p.scheme].some(v=>v !== undefined && !text(v)) ||
        (p.priority !== undefined && !Number.isFinite(p.priority))) invalid();
  }
  for (const k of c.keybindings ?? []) if (!text(k.command) || !text(k.key) || [k.win,k.linux,k.mac].some(v=>v !== undefined && !text(v))) invalid();
  for (const t of c.themes ?? []) {
    if (!text(t.id) || !text(t.label) || !['dark','light','hc'].includes(t.type)) invalid();
    if (t.colors && Object.values(t.colors).some(v => typeof v !== 'string' || !/^#[\da-f]{6}$/i.test(v))) invalid();
  }
  if (c.configuration !== undefined) {
    const fields = c.configuration?.properties;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length > 64) invalid();
    for (const [id,f] of Object.entries(fields)) {
      if (!text(id) || id in Object.prototype || !f || !['string','boolean','number'].includes(f.type) ||
        (f.title && !text(f.title)) || (f.description && typeof f.description !== 'string') ||
        (f.enum && (!Array.isArray(f.enum) || f.enum.length > 128 || f.enum.some(v => typeof v !== f.type))) ||
        (f.minimum !== undefined && !Number.isFinite(f.minimum)) || (f.maximum !== undefined && !Number.isFinite(f.maximum)) ||
        (f.default !== undefined && !validValue(f, f.default))) invalid();
    }
  }
}

export function settings(ext: ExtensionManifest, saved: ExtensionValues = {}) {
  const values: ExtensionValues = {};
  for (const [key, field] of Object.entries(ext.contributes?.configuration?.properties ?? {})) {
    if (validValue(field, saved[key])) values[key] = saved[key];
    else if (field.default !== undefined) values[key] = field.default;
  }
  return values;
}

export function commandSpecs(extensions: ExtensionManifest[]): CommandSpec[] {
  const builtins = getAllCommands();
  const used = new Set(builtins.map(spec=>spec.id));
  const result: CommandSpec[] = [];
  const platform = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux';
  for (const ext of extensions) {
    if (!ext.enabled) continue;
    for (const c of ext.contributes?.commands ?? []) {
      if (used.has(c.command) || c.command in Object.prototype) continue;
      used.add(c.command);
      const binding = ext.contributes.keybindings?.find(k => k.command === c.command);
      const combo = binding && parseKeyCombo(binding[platform] ?? binding.key);
      result.push({id:c.command,title:c.title || c.command,category:c.category || ext.displayName || ext.id,
        extensionId:ext.id, reserved:false, defaultCombo:combo && !isReservedCombo(combo) ? combo : null});
    }
  }
  return result;
}
