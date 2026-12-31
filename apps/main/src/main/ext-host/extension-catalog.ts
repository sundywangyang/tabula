import { uiText } from '@tabula/core/locale';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { net } from 'electron';
import type { ExtensionManifest, StoreExtension } from '@tabula/bridge';
import { parseManifest, isNewer, type ExtensionFiles } from './plugin-discovery';

const base = 'https://raw.githubusercontent.com/sundywangyang/tabula/master/extension-store/';
const limit = 512 * 1024;
type Item = { manifest: ExtensionManifest; sha256: string; remote: boolean };

async function download(path: string) {
  const response = await net.fetch(base + path, {
    signal: AbortSignal.timeout(12000), redirect: 'error', credentials: 'omit', cache: 'no-store',
  });
  if (!response.ok || !response.body) throw Error(uiText('无法获取商店内容 (HTTP ') + response.status + ')');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw Error(uiText('商店文件过大'));
    }
    chunks.push(value);
  }
}

function index(bytes: Buffer, remote: boolean) {
  const items = JSON.parse(bytes.toString('utf8'));
  if (!Array.isArray(items) || items.length > 256) throw Error(uiText('商店目录无效'));
  const result = new Map<string, Item>();
  for (const item of items) {
    const manifest = parseManifest(item, '');
    if (manifest.main !== 'extension.js' || !/^[a-f0-9]{64}$/.test(item.sha256) ||
        manifest.id !== manifest.id.toLowerCase() || result.has(manifest.id)) throw Error(uiText('商店条目无效'));
    result.set(manifest.id, { manifest, remote, sha256: item.sha256 });
  }
  return result;
}

// A refresh is explicit. Never drop the bundled catalog if the online service is unavailable.
export class ExtensionCatalog {
  private entries?: Map<string, Item>;
  constructor(private root: string, private fetchFile = download) {}

  async list(installed: ExtensionManifest[], refresh = false): Promise<StoreExtension[]> {
    if (!this.entries) this.entries = index(await fs.readFile(join(this.root, 'catalog.json')), false);
    if (refresh) {
      const online = index(await this.fetchFile('catalog.json'), true);
      for (const [id, next] of online) {
        const current = this.entries.get(id);
        if (!current || isNewer(next.manifest.version, current.manifest.version)) this.entries.set(id, next);
      }
    }
    return [...this.entries.values()].map(({ manifest, remote }) => {
      const { id, displayName, description, version, permissions, publisher } = manifest;
      const ext = installed.find(e => e.id === id);
      return { id, displayName, description, version, permissions, publisher, remote,
        update: !!ext && !ext.builtin && isNewer(version, ext.version) };
    });
  }

  async files(id: string): Promise<ExtensionFiles> {
    const item = this.entries?.get(id);
    if (!item) throw Error(uiText('请刷新扩展商店后重试'));
    const name = id + '/extension.js';
    const bytes = item.remote ? await this.fetchFile(name) : await fs.readFile(join(this.root, name));
    if (createHash('sha256').update(bytes).digest('hex') !== item.sha256) {
      throw Error(uiText('扩展文件与商店清单不匹配，请重新检查更新'));
    }
    const { displayName, version, main, description, permissions, contributes, publisher, activationEvents } = item.manifest;
    const pkg = { name: id, displayName, version, main, description, permissions, contributes, publisher, activationEvents };
    return new Map([['package.json', Buffer.from(JSON.stringify(pkg, null, 2))], [main, bytes]]);
  }
}
