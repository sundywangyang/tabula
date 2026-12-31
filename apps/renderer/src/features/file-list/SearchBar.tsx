/** Inline filename filter. Ctrl+F opens it for the focused pane. */
import { uiText } from '@tabula/core/locale';
import { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { useFileStore } from '../../stores/file-store';
import './SearchBar.css';

export function SearchBar({ paneId }: { paneId: string }) {
  const open = useFileStore((s) => s.panes[paneId]?.searchOpen ?? false);
  const query = useFileStore((s) => s.panes[paneId]?.searchQuery ?? '');
  const setQuery = useFileStore((s) => s.setSearchQuery);
  const closeSearch = useFileStore((s) => s.closeSearch);
  const clearSearch = useFileStore((s) => s.clearSearch);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div className="search-bar" role="search">
      <span className="search-bar-icon"><Search size={14} /></span>
      <input
        ref={inputRef}
        className="search-bar-input"
        value={query}
        onChange={(e) => setQuery(paneId, e.target.value)}
        placeholder={uiText("搜索")}
        aria-label={uiText("筛选当前目录的文件名")}
        onBlur={e => {
          if (!query && !e.currentTarget.parentElement?.contains(e.relatedTarget)) closeSearch(paneId);
        }}
        spellCheck={false}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            if (query) {
              // 第一次 Esc:清空 + 折叠
              clearSearch(paneId);
            } else {
              // 没 query:单纯折叠
              closeSearch(paneId);
            }
          } else if (e.key === 'Enter') {
            e.preventDefault();
            inputRef.current?.blur();
          }
        }}
      />
      <button
        className="search-bar-clear"
        onClick={() => { clearSearch(paneId); }}
        title={uiText("清空并关闭搜索")} aria-label={uiText("清空并关闭搜索")}
      >
        <X size={12} />
      </button>
    </div>
  );
}
