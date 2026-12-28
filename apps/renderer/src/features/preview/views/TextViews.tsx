import { useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import type { HLJSApi } from 'highlight.js';

// =================== RTF 文档 ===================

/**
 * 主进程使用 Node RTF 转换器生成 HTML,渲染端只负责显示。
 * 限制: 嵌入图/复杂表格/页眉页脚 不可见 (rtf-to-html 局限).
 */
export function RtfView({ html }: { html: string; }) {
  return (
    <div
      className="preview-rtf-wrap"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// =================== Markdown 渲染 ===================

export function MarkdownView({ text }: { text: string; }) {
  const [highlighter, setHighlighter] = useState<HLJSApi>();
  const { html, hasCode } = useMemo(() => {
    let hasCode = false;
    const renderer = new marked.Renderer();
    renderer.code = ({ text: code, lang = '' }) => {
      hasCode = true;
      let highlighted = escapeHtml(code);
      if (highlighter) {
        try {
          highlighted = lang && highlighter.getLanguage(lang)
            ? highlighter.highlight(code, { language: lang }).value
            : highlighter.highlightAuto(code).value;
        } catch {
          // Keep the escaped source for unsupported code.
        }
      }
      const langClass = lang ? `language-${escapeHtml(lang)} hljs` : 'hljs';
      return `<pre><code class="${langClass}">${highlighted}</code></pre>`;
    };
    const html = marked.parse(text, { renderer, async: false, gfm: true, breaks: true });
    return { html, hasCode };
  }, [text, highlighter]);

  useEffect(() => {
    if (!hasCode || highlighter) return;
    let active = true;
    void import('highlight.js').then(({ default: hljs }) => {
      if (active) setHighlighter(hljs);
    }).catch(() => { /* The escaped code remains readable if the chunk is unavailable. */ });
    return () => { active = false; };
  }, [hasCode, highlighter]);

  return (
    <div
      className="preview-markdown"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// =================== 文本 / 代码:行号 ===================

export function TextWithLineNumbers({ text }: { text: string; }) {
  const lines = text.split(/\r?\n/);
  // 末行如果是空字符串(text 以 \n 结尾),不显示行号(N 行 → N 个行号)
  const display = lines[lines.length - 1] === '' ? lines.slice(0, -1) : lines;
  return (
    <div className="preview-textview">
      <div className="preview-linenums" aria-hidden>
        {display.map((_, i) => (
          <div key={i} className="preview-linenum">{i + 1}</div>
        ))}
      </div>
      <pre className="preview-text">
        {display.map((line, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} className="preview-textline">{line || ' '}</div>
        ))}
      </pre>
    </div>
  );
}

// =================== 工具 ===================

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
