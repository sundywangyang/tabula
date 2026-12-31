import { uiText } from '@tabula/core/locale';
import { promises as fs } from 'node:fs';
import { nativeImage } from 'electron';
import type { ImagePreview, Result } from '@tabula/bridge';
import { readRasterInfo } from './image-dimensions';
import { ok, mapError } from './result';
import { checkCancelled } from './transfer-control';

const side = 1280;
const maxOriginal = 128 * 1024 * 1024;

async function read(path: string, original: boolean, signal: AbortSignal): Promise<ImagePreview> {
  if (!/\.(?:jpe?g|png|gif|webp|svg|bmp|ico|heic|avif|tiff?|psd|raw)$/i.test(path)) throw Error(uiText('不支持此图片格式'));
  const stat = await fs.stat(path);
  if (!stat.isFile()) throw Error(uiText('不是图片文件'));
  const info = await readRasterInfo(path, stat.size, () => false);
  checkCancelled(signal);
  if (info && !original && (stat.size > 5 * 1024 * 1024 || Math.max(info.width, info.height) > side)) {
    try {
      const thumbnail = await nativeImage.createThumbnailFromPath(path, { width: side, height: side });
      checkCancelled(signal);
      const { width, height } = thumbnail.getSize();
      if (width && height && Math.abs((width * info.height) / (height * info.width) - 1) < 0.04) {
        const scale = Math.min(1, side / Math.max(width, height));
        const image = scale === 1 ? thumbnail : thumbnail.resize({ width: Math.max(1, Math.round(width * scale)) });
        return { width: info.width, height: info.height, bytes: image.toPNG(), scaled: true };
      }
    } catch { checkCancelled(signal); }
  }
  if (stat.size > maxOriginal || (info && info.width * info.height > 100_000_000)) {
    throw Error(uiText('原图超出安全解码上限（128 MiB 或 1 亿像素）'));
  }
  const bytes = await fs.readFile(path, { signal });
  return { bytes, scaled: false, width: info?.width, height: info?.height };
}

// At most one native decoder per window. Ignore superseded results and skip
// obsolete queued requests before opening their files.
export class ImageRequests {
  private current?: AbortController;
  private tail: Promise<void> = Promise.resolve();
  constructor(private load = read) {}
  cancel() { this.current?.abort(); }
  request(path: string, original: boolean): Promise<Result<ImagePreview>> {
    this.cancel();
    const controller = this.current = new AbortController();
    const result = this.tail.then(async () => {
      try {
        checkCancelled(controller.signal);
        const data = await this.load(path, original, controller.signal);
        checkCancelled(controller.signal);
        return ok(data);
      } catch (error) { return mapError(error, path); }
      finally { if (this.current === controller) this.current = undefined; }
    });
    this.tail = result.then(() => {});
    return result;
  }
}
