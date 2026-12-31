import { afterEach, expect, it } from 'vitest';
import english from '../en-US.json';
import { setLanguage, uiText } from '../locale';

afterEach(() => setLanguage('zh-CN'));

it('translates only UI text and leaves path and tag values alone', () => {
  const name = '文件列表 {0} $&';
  expect(uiText`按${name}排序`).toBe('按文件列表 {0} $&排序');
  setLanguage('en-US');
  expect(uiText('设置')).toBe('Settings');
  expect(uiText`按${name}排序`).toBe('Sort by 文件列表 {0} $&');
  expect(uiText('unknown item')).toBe('unknown item');
});

it('preserves every placeholder when switching languages', () => {
  const parameters = (s:string) => (s.match(/\{\d+\}/g) ?? []).sort();
  for (const [key, value] of Object.entries(english)) {
    expect(value.trim(), key).not.toBe('');
    expect(parameters(value), key).toEqual(parameters(key));
  }
});
