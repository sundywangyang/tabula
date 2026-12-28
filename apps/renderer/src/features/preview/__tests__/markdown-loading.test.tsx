import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { MarkdownView } from '../views/TextViews';

const moduleLoaded = vi.hoisted(() => vi.fn());
vi.mock('highlight.js', async importOriginal => {
  moduleLoaded();
  return importOriginal<typeof import('highlight.js')>();
});

it('keeps plain Markdown light and loads syntax highlighting when a code block is present', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(<MarkdownView text={'# Test\n\nInline `1+1`'} />));
    expect(container.querySelector('h1')?.textContent).toBe('Test');
    expect(container.querySelector('code')?.textContent).toBe('1+1');
    expect(moduleLoaded).not.toHaveBeenCalled();
    await act(async () => root.render(<MarkdownView text={'~~~js\nconst x = "<img>";\n~~~'} />));
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(moduleLoaded).toHaveBeenCalledOnce();
    expect(container.querySelector('pre .hljs-keyword')?.textContent).toBe('const');
    expect(container.querySelector('pre img')).toBeNull();
    await act(async () => root.render(<MarkdownView text={'# Another'} />));
    expect(container.querySelector('pre')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
