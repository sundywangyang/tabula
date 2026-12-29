import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import type { FsEntry } from '@tabula/bridge';
import type { GroupByMode } from '../../../stores/file/types';
import { createViewLayout, FILE_VIEW_METRICS } from '../view-layout';

const scrollHandlers = new WeakMap<HTMLDivElement, (top: number) => void>();

/** Move the virtual window before paint instead of waiting for a second scroll event. */
export function scrollFileWindow(body: HTMLDivElement, top: number) {
  body.scrollTop = top;
  scrollHandlers.get(body)?.(top);
}

export function useFileWindow(
  ref: RefObject<HTMLDivElement | null>,
  entries: FsEntry[],
  group: GroupByMode,
  columns = 1,
  rowHeight: number = FILE_VIEW_METRICS.rowHeight,
) {
  const layout = useMemo(() => createViewLayout(entries, group, columns, rowHeight), [entries, group, columns, rowHeight]);
  // Bound the initial paint by the window while the browser measures the pane.
  const [viewport, setViewport] = useState(() => ({ top: 0, height: window.innerHeight }));

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Quantize scroll updates. Keep an extra row beyond both edges for partial rows.
    let lastTop: number | undefined;
    const update = (offset: number) => {
      const top = Math.floor(offset / rowHeight) * rowHeight;
      if (lastTop === top) return;
      lastTop = top;
      setViewport(prev => prev.top === top ? prev : { ...prev, top });
    };
    const scroll = () => update(element.scrollTop);
    scrollHandlers.set(element, update);
    const observer = new ResizeObserver(([size]) => {
      const height = size.contentRect.height;
      if (height > 0) setViewport(prev => prev.height === height ? prev : { ...prev, height });
    });
    observer.observe(element);
    element.addEventListener('scroll', scroll, { passive: true });
    return () => {
      scrollHandlers.delete(element);
      observer.disconnect();
      element.removeEventListener('scroll', scroll);
    };
  }, [ref, rowHeight]);

  const rows = useMemo(() => {
    const padding = Math.max(96, rowHeight * 1.5);
    // The browser also clamps scrollTop when filtering or resizing shortens a directory.
    const top = Math.max(0, Math.min(viewport.top, layout.totalHeight - viewport.height));
    return layout.rowsInRange(top - padding, top + viewport.height + padding);
  }, [layout, viewport, rowHeight]);
  return { rows, totalHeight: layout.totalHeight };
}
