// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeDirectoryFlags } from '../attributes';

const encoded = (name: string) => Buffer.from(name, 'utf16le').toString('base64');

describe('large directory attributes', () => {
  it('accepts a complete empty scan and keeps hidden, system and cloud attributes distinct', () => {
    expect(decodeDirectoryFlags('.\r\n').size).toBe(0);
    const data = decodeDirectoryFlags([
      '1:' + encoded('隐藏 1.txt'),
      '2:' + encoded('system'),
      '3:' + encoded('both'),
      '8:' + encoded('local'),
      '7:4294967297:1700010000777:' + encoded('云 🐣'),
      '.', '',
    ].join('\r\n'));
    expect(Object.fromEntries(data)).toEqual({
      '隐藏 1.txt': { isHidden: true },
      system: { isSystem: true },
      both: { isSystem: true, isHidden: true },
      local: { cloudState: 'local' },
      '云 🐣': { isHidden: true, isSystem: true, cloudState: 'online', size: 4294967297, mtime: 1700010000777 },
    });
  });
  it('rejects incomplete, malformed or duplicated entries instead of returning partial results', () => {
    const item = '1:' + encoded('文');
    for (const bad of ['', item, item + '\n' + item + '\n.', '99:QQA=\n.', '4:abc:3:QQA=\n.', '4:QQA=\n.']) {
      expect(() => decodeDirectoryFlags(bad)).toThrow();
    }
  });
});
