import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { FsEntry } from '@tabula/bridge';
import type { PaneFileData } from '../../stores/file/types';
import { useFileStore } from '../../stores/file-store';
import { useLayoutStore } from '../../stores/layout-store';
import { priorOffset, rememberOffset } from '../../stores/file/locations';
import { buildViewRows, FILE_VIEW_METRICS, gridRowHeight } from './view-layout';

const initials = new WeakMap<FsEntry, string>();
export async function matchPrefix(entries: FsEntry[], query: string, allowPinyin: boolean) {
  const prefix = query.toLocaleLowerCase();
  const direct = entries.find(item => item.name.toLocaleLowerCase().startsWith(prefix));
  if (direct || !allowPinyin || !/^[a-z]+$/.test(prefix)) return direct;
  const { pinyin } = await import('pinyin-pro');
  return entries.find(item => {
    if (!/[\u3400-\u9fff]/.test(item.name)) return false;
    let letters = initials.get(item);
    if (letters === undefined) {
      letters = pinyin(item.name, { pattern: 'first', toneType: 'none', separator: '' }).toLowerCase();
      initials.set(item, letters);
    }
    return letters.startsWith(prefix);
  });
}

export function useTypeahead(paneId: string, entries: FsEntry[], body: React.RefObject<HTMLDivElement>, cols: number, data: PaneFileData | undefined) {
  const input = useRef<HTMLInputElement>(null);
  const location = data?.location;
  const sequence = useRef(0);
  const buffer = useRef('');
  const [prefix, setPrefix] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const focus = useCallback(() => {
    if (!useFileStore.getState().panes[paneId]?.renameTarget) input.current?.focus({ preventScroll: true });
  }, [paneId]);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !location || data?.loading) return;
    el.scrollTop = priorOffset(location);
    const save = () => rememberOffset(location, el.scrollTop);
    el.addEventListener('scroll', save, { passive: true });
    if (useLayoutStore.getState().activePaneId === paneId && !document.querySelector('[aria-modal=true]') &&
      !document.activeElement?.matches('input, textarea, [contenteditable=true]')) focus();
    return () => { el.removeEventListener('scroll', save); };
  }, [location, data?.loading, data?.viewMode, !!entries.length, body, focus, paneId]);
  useLayoutEffect(() => {
    buffer.current = '';
    setPrefix('');
    return () => { sequence.current++; clearTimeout(timer.current); };
  }, [location, data?.renameTarget]);
  const type = useCallback(async (text: string) => {
    if (!text || data?.renameTarget) return;
    const seq = ++sequence.current;
    const next = buffer.current + text;
    buffer.current = next;
    setPrefix(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { buffer.current = ''; setPrefix(''); }, 950);
    const state = useFileStore.getState();
    const match = await matchPrefix(entries, next, state.pinyinJump);
    if (seq !== sequence.current || !match || !data || !body.current || useFileStore.getState().panes[paneId]?.entries !== data.entries) return;
    state.selectOne(paneId, match.path);
    const grid = data.viewMode === 'grid';
    const row = buildViewRows(entries, data.groupBy, grid ? cols : 1, grid ? gridRowHeight(data.iconSize ?? state.thumbnailSize) : FILE_VIEW_METRICS.rowHeight)
      .find(row => row.entries.includes(match));
    if (row) body.current.scrollTop = Math.max(0, row.top - (body.current.clientHeight - row.height) / 2);
  }, [entries, data, body, cols, paneId]);
  return { input, prefix, type, focus };
}
