import { uiText } from '@tabula/core/locale';
import { app } from 'electron';
import { promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { createZipNameReader } from '@tabula/core/zip-names';
import type { ExtensionManifest } from '@tabula/bridge';

const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?(?:\+[a-zA-Z0-9.-]+)?$/;
const maxSize = 32 * 1024 * 1024;
const maxEntries = 1024;

function versionParts(version: string) {
  const parts = typeof version === 'string' && version.length <= 100 && versionPattern.exec(version);
  if (!parts || parts.slice(1, 4).some(n => !Number.isSafeInteger(Number(n))) ||
      parts[4]?.split('.').some(n => /^0\d+$/.test(n))) throw Error(uiText('扩展版本应为 x.y.z 或 x.y.z-preview.1'));
  return parts;
}

export function isNewer(version: string, installed: string): boolean {
  const a = versionParts(version), b = versionParts(installed);
  for (let i = 1; i <= 3; i++) if (a[i] !== b[i]) return Number(a[i]) > Number(b[i]);
  if (!a[4] || !b[4]) return !a[4] && !!b[4];
  const left = a[4].split('.'), right = b[4].split('.');
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i], y = right[i];
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx !== ny) return ny;
    return nx ? BigInt(x) > BigInt(y) : x > y;
  }
  return left.length > right.length;
}

function relativePath(name: string) {
  const parts = name.split('/');
  if (name.length > 320 || parts.length > 24 || parts.some(p =>
    !p || /[. ]$/.test(p) || /[<>:"\\|?*\x00-\x1f]/.test(p) || reserved.test(p) ||
    p.toLowerCase().endsWith('.asar') || p === '__proto__')) throw Error(uiText('扩展包路径无效'));
  return name;
}

import { validateContributions } from './contributions';

export function parseManifest(value: unknown, path: string, builtin = false): ExtensionManifest {
  if (!value || typeof value !== 'object') throw Error(uiText('扩展清单无效'));
  const pkg = value as Record<string, unknown>;
  const id = pkg.name;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(id)) throw Error(uiText('扩展名称无效'));
  relativePath(id);
  const version = pkg.version as string;
  versionParts(version);
  const main = relativePath(String(pkg.main ?? 'index.js').replace(/^\.\//, ''));
  if (!/\.(js|cjs)$/i.test(main)) throw Error(uiText('扩展需要 CommonJS 入口文件'));
  const permissions = pkg.permissions ?? [];
  if (!Array.isArray(permissions) || permissions.some(p => p !== 'layout')) throw Error(uiText('扩展请求了不支持的权限'));
  const events = pkg.activationEvents ?? [];
  if (!Array.isArray(events) || events.some(e => typeof e !== 'string')) throw Error(uiText('扩展激活事件无效'));
  const contributes = (pkg.contributes ?? {}) as ExtensionManifest['contributes'];
  validateContributions(contributes);
  const commands = contributes.commands ?? [];
  if (!Array.isArray(commands) || commands.some(c => !c || typeof c.command !== 'string')) throw Error(uiText('扩展命令配置无效'));
  const panels = contributes.panels ?? [];
  if (!Array.isArray(panels) || panels.length > 32 || panels.some(p => !p || typeof p.id !== 'string' || !p.id ||
    typeof p.title !== 'string' || (p.icon !== undefined && typeof p.icon !== 'string'))) throw Error(uiText('扩展面板配置无效'));
  const text = (s: unknown) => typeof s === 'string' ? s.replace(/[\r\n\t]/g, ' ').slice(0, 256) : undefined;
  return { id, name: id, displayName: text(pkg.displayName) || id, version, main, path, builtin,
    enabled: builtin, publisher: text(pkg.publisher), description: text(pkg.description),
    engines: { app: text((pkg.engines as {app?: string})?.app) ?? '*' },
    activationEvents: events, permissions, contributes };
}

async function regularFile(dir: string, name: string) {
  let file = dir;
  for (const part of relativePath(name).split('/')) {
    file = join(file, part);
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink()) throw Error(uiText('扩展入口不得包含链接'));
  }
  const stat = await fs.stat(file);
  if (!stat.isFile() || (name === 'package.json' && stat.size > 65536)) throw Error(uiText('扩展文件无效或过大'));
  return file;
}

export async function readManifest(dir: string, builtin = false) {
  const file = await regularFile(dir, 'package.json');
  const pkg = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const manifest = parseManifest(pkg, dir, builtin);
  await regularFile(dir, manifest.main);
  return manifest;
}

export async function discoverExtensions(userDir: string, devMode: boolean): Promise<ExtensionManifest[]> {
  const builtinDir = join(devMode ? app.getAppPath() : process.resourcesPath, 'extensions');
  const result = new Map<string, ExtensionManifest>();
  for (const dir of [builtinDir, userDir]) {
    if (!(await fs.lstat(dir).catch(() => null))?.isDirectory()) continue;
    const folders = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of folders) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      try {
        const ext = await readManifest(join(dir, entry.name), dir === builtinDir);
        const key = ext.id.toLowerCase();
        if (!result.has(key)) result.set(key, ext);
      } catch (e) { console.warn(uiText('[ext-host] 跳过无效扩展'), entry.name, String(e)); }
    }
  }
  return [...result.values()];
}

export type ExtensionFiles = Map<string, Uint8Array>;

export async function readExtensionZip(source: string): Promise<ExtensionFiles> {
  if (typeof source !== 'string' || !/\.zip$/i.test(source)) throw Error(uiText('请选择扩展 ZIP 文件'));
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size > maxSize) throw Error(uiText('扩展 ZIP 最大为 32 MB'));
  const bytes = await fs.readFile(source);
  const { unzipSync } = await import('fflate');
  const names = new Map<string, {name: string; crc: number; size: number}>();
  const seen = new Set<string>();
  let total = 0, checksum = 0;
  const readName = createZipNameReader(bytes, (crc, mode, flags) => {
    if ((mode & 0xf000) === 0xa000 || flags & 1) throw Error(uiText('不支持含符号链接或加密文件的扩展'));
    checksum = crc;
  });
  const files = unzipSync(bytes, {filter(file) {
    const entry = readName(file.name);
    const name = relativePath(entry.replace(/\/$/, ''));
    const key = name.toLowerCase();
    if (seen.has(key) || names.has(file.name) || file.name === '__proto__') throw Error(uiText('扩展 ZIP 含重名文件'));
    seen.add(key);
    total += file.originalSize;
    if (seen.size > maxEntries || total > maxSize) throw Error(uiText('扩展解压后不可超过 32 MB 或 1024 项'));
    if (entry.endsWith('/')) return false;
    names.set(file.name, {name, crc: checksum, size: file.originalSize});
    return true;
  }});
  const first = names.values().next().value?.name.split('/')[0];
  const root = seen.has('package.json') ? '' : first + '/';
  if (!seen.has(root.toLowerCase() + 'package.json')) throw Error(uiText('未找到 package.json，请将扩展放在 ZIP 根目录或单个子目录中'));
  const output: ExtensionFiles = new Map();
  for (const [key, {name, crc, size}] of names) {
    if (!name.startsWith(root)) throw Error(uiText('请在 ZIP 中仅放置一个扩展'));
    const data = files[key];
    if (!data || data.length !== size || crc32(data) !== crc) throw Error(uiText('扩展 ZIP 文件校验失败'));
    output.set(name.slice(root.length), data);
  }
  return output;
}

export async function ensureDirectory(root: string) {
  await fs.mkdir(root, { recursive: true });
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error(uiText('扩展目录不能是链接'));
  return root;
}

// All writes and replacements are confined to immediate children of the profile directory.
export async function stageExtension(files: ExtensionFiles, root: string) {
  await ensureDirectory(root);
  const dir = await fs.mkdtemp(join(root, '.install-'));
  try {
    for (const [name, data] of files) {
      const file = join(dir, relativePath(name));
      await fs.mkdir(dirname(file), { recursive: true });
      await fs.writeFile(file, data, { flag: 'wx' });
    }
    return await readManifest(dir);
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function managedDirectory(root: string, ext: ExtensionManifest) {
  if (ext.builtin || dirname(resolve(ext.path)) !== resolve(root)) throw Error(uiText('仅可管理用户扩展目录中的扩展'));
  await ensureDirectory(root);
  const stat = await fs.lstat(ext.path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error(uiText('扩展目录无效'));
  const file = await regularFile(ext.path, 'package.json');
  const pkg = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  if (pkg.name !== ext.id || pkg.version !== ext.version) throw Error(uiText('扩展目录发生变化，请重新启动 Tabula'));
  return ext.path;
}
