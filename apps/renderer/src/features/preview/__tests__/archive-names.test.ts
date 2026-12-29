import { expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { parseArchive } from '../views/ArchiveView';

it('previews unflagged ZIP names without changing the data key or inflating large files', async () => {
  const bytes = zipSync({ '中文项目/目录.txt': strToU8('正文'), 'large.bin': new Uint8Array(8192) });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const central = view.getUint32(bytes.length - 6, true);
  view.setUint16(6, 0, true);
  view.setUint16(central + 8, 0, true);
  const entries = await parseArchive(bytes.slice().buffer, '.zip');
  expect(entries).toContainEqual({ name: '中文项目/目录.txt', isDir: false, size: 6, preview: '正文' });
  expect(entries).toContainEqual({ name: 'large.bin', isDir: false, size: 8192, preview: null });
});
