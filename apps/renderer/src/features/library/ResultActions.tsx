import { uiText } from '@tabula/core/locale';
import { useEffect, useRef, useState } from 'react';
import type { GlobalSearchHit } from '../../stores/file/types';
import { checkResults, moveResults } from '../../stores/file/search-actions';
import { useFileStore } from '../../stores/file-store';
import type { SavedResults } from './library';

const labels = { move: uiText('移动到'), cut: uiText('剪切'), trash: uiText('移入回收站'), permanent: uiText('永久删除') };
type Action = keyof typeof labels;
interface Review { action: Action; entries: GlobalSearchHit[]; destination?: string }

export function ResultActions({ page, paneId, select, rerun }: {
  page: SavedResults; paneId: string; select: (next: Set<string>) => void; rerun?: () => void;
}) {
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [skips, setSkips] = useState<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const files = useFileStore.getState();
  const selected = page.search.results.filter(entry => page.selected.has(entry.path));

  async function request(action: Action) {
    if (busy || !selected.length || review) return;
    const destination = action === 'move' ? await window.tabula.fs.pickDirectory() : undefined;
    if (destination === null) return;
    setReview({ action, entries: selected, destination });
  }

  useEffect(() => { if (review) dialog.current?.showModal(); }, [review]);
  useEffect(() => {
    function handle(event: Event) {
      const { paneId: target, commandId } = (event as CustomEvent).detail;
      if (target !== paneId || busy || review) return;
      switch (commandId) {
        case 'file.select-all': return select(new Set(page.search.results.map(row => row.path)));
        case 'file.copy-path': if (selected.length) void window.tabula.fs.writeClipboard([...page.selected].join('\n')); break;
        case 'file.copy': if (selected.length) files.copyPaths(paneId, [...page.selected]); break;
        case 'file.cut': void request('cut'); break;
        case 'file.delete-permanent': void request('permanent'); break;
        case 'file.delete': case 'file.trash-alternate': void request('trash'); break;
        case 'file.refresh': rerun?.(); break;
      }
    }
    window.addEventListener('tabula-result-action', handle);
    return () => window.removeEventListener('tabula-result-action', handle);
  });

  async function apply({action, entries, destination}: Review) {
    setBusy(true);
    setSkips([]);
    try {
      let completed: string[] = [];
      let skipped: string[] = [];
      if (action === 'move') {
        ({ sources: completed, skipped } = await moveResults(entries, destination!));
      } else if (action === 'cut') {
        const checked = await checkResults(entries);
        if (checked.valid.length) files.cutResults(paneId, checked.valid);
        setSkips(checked.skipped);
        return;
      } else {
        const result = await window.tabula.fs.delete(entries.map(item => item.path), action === 'trash', entries);
        completed = result.items?.filter(item => item.status === 'success').map(item => item.path) ?? [];
        skipped = result.items?.filter(item => item.status !== 'success').map(item => item.path + ' · ' + (item.reason ?? uiText('未执行'))) ?? [];
        if (!result.ok) files.showToast(result.error.message, 'error');
      }
      setSkips(skipped);
      const removed = new Set(completed);
      const results = page.search.results.filter(row => !removed.has(row.path));
      page.search = { ...page.search, page: 0, entries: results, results };
      page.top = 0;
      select(new Set());
      if (completed.length) files.showToast(uiText`已${labels[action]} ${completed.length} 项`, 'success');
    } catch (error) { files.showToast(String(error), 'error'); }
    finally { setBusy(false); setReview(undefined); }
  }

  return <>
    {(Object.keys(labels) as Action[]).map(action => <button key={action} disabled={busy || !selected.length}
      onClick={() => void request(action)}>{labels[action]}{action === 'move' && '…'}</button>)}
    {!!skips.length && <details className="result-skips"><summary>{uiText("已跳过")} {skips.length} {uiText("项，文件发生变化、位置相同或不可用")}</summary>
      {skips.map(value => <div key={value}>{value}</div>)}</details>}
    {review && <dialog ref={dialog} className="result-review" onCancel={e => { e.preventDefault(); if (!busy) setReview(undefined); }}>
      <strong>{labels[review.action]} {review.entries.length} {uiText("项")}{review.action === 'permanent' && uiText('？此操作无法撤销。')}</strong>
      {review.destination && <p>{review.destination} {uiText("· 同名时自动编号保留两份")}</p>}
      <ul>{review.entries.map(row => <li key={row.path}>{row.path}</li>)}</ul>
      <p>{uiText("已发生变化的文件将跳过。")}</p>
      <footer><button autoFocus disabled={busy} onClick={() => setReview(undefined)}>{uiText("取消")}</button>
        <button className={review.action === 'permanent' ? 'destructive' : ''} disabled={busy}
          onClick={() => void apply(review)}>{busy ? uiText('处理中…') : uiText('确认') + labels[review.action]}</button></footer>
    </dialog>}
  </>;
}