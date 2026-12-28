// @vitest-environment node
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearThumbnailCache, getThumbnail, getThumbnailCacheStats } from '../thumbnail';

const shell = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ nativeImage: { createThumbnailFromPath: shell, createFromPath: vi.fn() } }));
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
let folder: string;
function thumbnail(value: number) {
  return { isEmpty: () => false, getSize: () => ({ width: 128, height: 64 }), toJPEG: () => Buffer.from([value]) };
}
async function source(name: string, color = 1, size = 80 * 1024) {
  // Only the header is parsed here. The mock shell encodes the last byte.
  const bytes = Buffer.alloc(size);
  Buffer.from('89504e470d0a1a0a0000000d494844520000100000000800', 'hex').copy(bytes);
  bytes[size - 1] = color;
  const path = join(folder, name + '.png');
  await fs.writeFile(path, bytes);
  return path;
}
beforeEach(async () => {
  folder = await fs.mkdtemp(join(tmpdir(), 'tabula-thumbnail-'));
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'win32' });
  clearThumbnailCache();
  shell.mockReset().mockImplementation(async (path: string) => {
    const bytes = await fs.readFile(path);
    await new Promise(resolve => setTimeout(resolve, 4));
    return thumbnail(bytes[bytes.length - 1]);
  });
});
afterEach(async () => {
  Object.defineProperty(process, 'platform', originalPlatform);
  clearThumbnailCache();
  await fs.rm(folder, { recursive: true, force: true });
});

describe('content reuse for Windows thumbnails', () => {
  it('shares equal files in a burst but preserves per-file timestamps and path cache entries', async () => {
    const files = await Promise.all(['one', 'two', 'three', 'four'].map(name => source(name)));
    await fs.utimes(files[1], 1700000000, 1700000000);
    const results = await Promise.all(files.map(getThumbnail));
    expect(results.every(result => result.ok)).toBe(true);
    expect(shell).toHaveBeenCalledTimes(1);
    expect(getThumbnailCacheStats().size).toBe(4);
    for (const [i, result] of results.entries()) {
      if (result.ok) expect(result.data.mtime).toBe((await fs.stat(files[i])).mtimeMs);
    }
    clearThumbnailCache();
    expect(getThumbnailCacheStats().size).toBe(0);
    await getThumbnail(files[0]);
    expect(shell).toHaveBeenCalledTimes(2);
  });

  it('distinguishes same-sized files differing only after the first 64 KiB', async () => {
    const files = await Promise.all([source('red', 1), source('blue', 2), source('red2', 1)]);
    const results = await Promise.all(files.map(getThumbnail));
    const urls = results.map(r => r.ok && r.data.dataUrl);
    expect(urls[0]).toBeTruthy();
    expect(urls[1]).toBeTruthy();
    expect(urls[0]).not.toBe(urls[1]);
    expect(urls[2]).toBe(urls[0]);
    expect(shell).toHaveBeenCalledTimes(2);
  });

  it('leaves files above the read budget on the normal header-only path', async () => {
    const files = await Promise.all([source('large1', 1, 1048577), source('large2', 1, 1048577)]);
    await Promise.all(files.map(getThumbnail));
    expect(shell).toHaveBeenCalledTimes(2);
  });

  it('also shares matching JPEGs with different extensions', async () => {
    const files = ['one.jpeg', 'two.JPG', 'three.jpg'].map(name => join(folder, name));
    const jpeg = Buffer.from('ffd8ffe1000601020304ffc2000b080800100001011100', 'hex');
    await Promise.all(files.map(path => fs.writeFile(path, jpeg)));
    const results = await Promise.all(files.map(getThumbnail));
    for (const result of results) {
      expect(result).toMatchObject({ ok: true, data: { width: 4096, height: 2048 } });
    }
    expect(shell).toHaveBeenCalledTimes(1);
  });

  it('does not share a rendering if the underlying file changed mid-request', async () => {
    const files = await Promise.all([source('first'), source('second')]);
    shell.mockImplementationOnce(async (path: string) => {
      await fs.appendFile(path, Buffer.from([2]));
      return thumbnail(2);
    });
    const results = await Promise.all(files.map(getThumbnail));
    const ok = results.filter(v => v.ok);
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject({ data: { dataUrl: 'data:image/jpeg;base64,AQ==' } });
    expect(shell).toHaveBeenCalledTimes(2);
  });
});
