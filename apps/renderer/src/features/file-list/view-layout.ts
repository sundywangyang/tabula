/** 文件视图的尺寸、虚拟行和框选几何，供 DOM 与键盘导航共用。 */
import type { FsEntry } from '@tabula/bridge';
import type { GroupByMode } from '../../stores/file/types';
import { groupEntries } from '../../stores/file/view-selectors';

export const FILE_VIEW_METRICS = {
  rowHeight: 32,
  groupHeaderHeight: 28,
  gridInlinePadding: 8,
  gridColumnGap: 4,
  gridCellExtraWidth: 46,
  gridRowExtraHeight: 48,
  maxGridColumns: 8,
} as const;

export interface VisualFileRow {
  header?: string;
  entries: FsEntry[];
  top: number;
  height: number;
}

export function gridRowHeight(thumbnailSize: number): number {
  return thumbnailSize + FILE_VIEW_METRICS.gridRowExtraHeight;
}

export function gridColumnCount(width: number, thumbnailSize: number): number {
  const { gridInlinePadding, gridColumnGap, gridCellExtraWidth, maxGridColumns } = FILE_VIEW_METRICS;
  const minCellWidth = thumbnailSize + gridCellExtraWidth;
  const available = Math.max(0, width - gridInlinePadding * 2);
  return Math.max(1, Math.min(maxGridColumns, Math.floor((available + gridColumnGap) / (minCellWidth + gridColumnGap))));
}

/** Fixed-size rows need one offset per group, even in a directory with thousands of files. */
export function createViewLayout(
  entries: FsEntry[],
  group: GroupByMode,
  cols = 1,
  cellHeight: number = FILE_VIEW_METRICS.rowHeight,
) {
  const { groupHeaderHeight } = FILE_VIEW_METRICS;
  const groups = group === 'none' ? [{ header: '', entries }] : groupEntries(entries, group);
  let totalHeight = 0;
  const sections = groups.map(({ header, entries: items }) => {
    const top = totalHeight;
    const start = top + (header ? groupHeaderHeight : 0);
    totalHeight = start + Math.ceil(items.length / cols) * cellHeight;
    return { header, items, top, start, end: totalHeight };
  });

  function rowsInRange(from: number, to: number): VisualFileRow[] {
    const rows: VisualFileRow[] = [];
    if (from >= to) return rows;
    let lo = 0;
    let hi = sections.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sections[mid].end <= from) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < sections.length && sections[i].top < to; i++) {
      const { header, items, top, start } = sections[i];
      if (header && start > from) rows.push({ header, entries: [], top, height: groupHeaderHeight });
      const first = Math.max(0, Math.floor((from - start) / cellHeight)) * cols;
      const end = Math.min(items.length, Math.ceil((to - start) / cellHeight) * cols);
      for (let j = first; j < end; j += cols) {
        rows.push({ entries: items.slice(j, j + cols), top: start + (j / cols) * cellHeight, height: cellHeight });
      }
    }
    return rows;
  }
  return { totalHeight, rowsInRange };
}

export function buildViewRows(
  entries: FsEntry[],
  group: GroupByMode,
  cols = 1,
  cellHeight: number = FILE_VIEW_METRICS.rowHeight,
): VisualFileRow[] {
  const layout = createViewLayout(entries, group, cols, cellHeight);
  return layout.rowsInRange(0, layout.totalHeight);
}

export function entriesInBox(
  rows: VisualFileRow[],
  box: { left: number; right: number; top: number; bottom: number },
  width: number,
  cols = 1,
  isGrid = cols > 1,
): string[] {
  const { gridInlinePadding, gridColumnGap } = FILE_VIEW_METRICS;
  const paths: string[] = [];
  const cellWidth = isGrid ? Math.max(0, (width - gridInlinePadding * 2 - (cols - 1) * gridColumnGap) / cols) : width;
  for (const row of rows) {
    if (row.header || row.top + row.height <= box.top || row.top >= box.bottom) continue;
    row.entries.forEach((entry, index) => {
      const left = isGrid ? gridInlinePadding + index * (cellWidth + gridColumnGap) : 0;
      if (left + cellWidth > box.left && left < box.right) paths.push(entry.path);
    });
  }
  return paths;
}

/** Keep the horizontal cell when moving between partial grid rows or groups. */
export function keyboardTarget(rows: VisualFileRow[], cursor: string | null, key: string, page: number) {
  const lines = rows.filter(row => row.entries.length);
  if (!lines.length) return;
  const current = lines.findIndex(row => row.entries.some(entry => entry.path === cursor));
  let i = Math.max(0, current);
  let col = Math.max(0, lines[i].entries.findIndex(entry => entry.path === cursor));
  if (key === 'End' || (current < 0 && ['ArrowUp','ArrowLeft','PageUp'].includes(key))) {
    i = lines.length-1;
    col = lines[i].entries.length-1;
  } else if (key === 'Home' || current < 0) {
    i = col = 0;
  } else if (key === 'ArrowLeft') {
    if (col) col--;
    else if (i) col = lines[--i].entries.length-1;
  } else if (key === 'ArrowRight') {
    if (col+1 < lines[i].entries.length) col++;
    else if (i+1 < lines.length) { i++; col = 0; }
  } else {
    const sign = key.endsWith('Up') ? -1 : 1;
    i = Math.min(lines.length-1,Math.max(0,i+sign*(key.startsWith('Page') ? Math.max(1,page) : 1)));
  }
  const row = lines[i];
  return { entry:row.entries[Math.min(col,row.entries.length-1)], row };
}

/** The common, ungrouped case needs only the destination row, even for a very large folder. */
export function fileKeyboardTarget(entries: FsEntry[], group: GroupByMode, columns:number, height:number,
  cursor:string|null, key:string, page:number) {
  if (!entries.length) return;
  if (group!=='none') return keyboardTarget(buildViewRows(entries,group,columns,height),cursor,key,page);
  const index=entries.findIndex(item=>item.path===cursor);
  const last=entries.length-1;
  let next=index;
  if (key==='End' || (index<0 && ['ArrowUp','ArrowLeft','PageUp'].includes(key))) next=last;
  else if (key==='Home' || index<0) next=0;
  else if (key==='ArrowLeft') next=Math.max(0,index-1);
  else if (key==='ArrowRight') next=Math.min(last,index+1);
  else {
    const step=key.startsWith('Page')?Math.max(1,page):1;
    const line=Math.floor(index/columns)+(key.endsWith('Up')?-step:step);
    const target=Math.max(0,Math.min(Math.floor(last/columns),line));
    next=Math.min(last,target*columns+(index%columns));
  }
  return {entry:entries[next],row:{top:Math.floor(next/columns)*height,height}};
}
