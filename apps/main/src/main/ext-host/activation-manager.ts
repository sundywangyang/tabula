/**
 * 插件激活管理器
 *
 * 职责：
 * - 管理激活状态
 * - 按 activationEvents 触发激活
 * - 调用插件的 activate() 函数
 */
import { randomUUID } from 'node:crypto';
import type { ExtensionManifest } from '@tabula/bridge';
import type { JsonRpcChannel } from './json-rpc-channel';

export interface ActivatedExtension {
  manifest: ExtensionManifest;
  subscriptions: unknown[]; // ExtensionContext.subscriptions 里的 disposable
}

export class ActivationManager {
  /** 插件 ID → 激活状态 */
  private layoutTokens = new Map<string,string>();
  canAccessLayout(id: string, token: string) {
    return Boolean(token && this.layoutTokens.get(id) === token);
  }

  private activated = new Map<string, ActivatedExtension>();

  forget(id: string) {
    this.layoutTokens.delete(id);
    this.activated.delete(id);
  }

  getActivated(id: string): ActivatedExtension | undefined {
    return this.activated.get(id);
  }

  isActivated(id: string): boolean {
    return this.activated.has(id);
  }

  /**
   * 激活单个插件
   */
  async activate(
    manifest: ExtensionManifest,
    rpcChannel: JsonRpcChannel,
  ): Promise<void> {
    if (this.activated.has(manifest.id)) return;

    console.log(`[ext-host] activating extension: ${manifest.id} (${manifest.version})`);

    // 通过 JSON-RPC 告诉 ext-host 子进程加载并激活此插件
    const layoutToken = manifest.permissions?.includes('layout') ? randomUUID() : undefined;
    if (layoutToken) this.layoutTokens.set(manifest.id,layoutToken);
    await rpcChannel.request<void>('$activateExtension', {
      layoutToken,
      id: manifest.id,
      mainPath: manifest.main,
      rootPath: manifest.path,
    }).catch(error => { this.layoutTokens.delete(manifest.id); throw error; });

    this.activated.set(manifest.id, {
      manifest,
      subscriptions: [],
    });

    console.log(`[ext-host] extension activated: ${manifest.id}`);
  }

  /**
   * 停用插件（dispose subscriptions）
   */
  async deactivate(id: string, rpcChannel: JsonRpcChannel): Promise<void> {
    this.layoutTokens.delete(id);
    if (!this.activated.has(id)) return;

    console.log(`[ext-host] deactivating extension: ${id}`);

    try {
      await rpcChannel.request('$deactivateExtension', { id });
    } catch (err) {
      console.error(`[ext-host] error deactivating ${id}:`, err);
    }

    this.activated.delete(id);
  }
}
