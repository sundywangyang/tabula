import { useCallback, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useFileStore } from '../../stores/file-store';
import { scrollFileWindow } from './views/use-file-window';

type Move = { body: HTMLDivElement | null; top: number; height: number };
type PendingMove = { target: Move; frame: number; steps: number; listeners: Set<() => void> };
const moves = new Map<string, PendingMove>();

const paintedAt = new WeakMap<HTMLDivElement, number>();

function paint(paneId: string, pending: PendingMove, now: number) {
  const view = pending.target.body;
  if (view) {
    const prior = paintedAt.get(view);
    // Normal key repeat and the first frame stay immediate. Only a burst of
    // several steps per frame can merge with one more frame, never a third.
    if (pending.steps >= 3 && prior !== undefined && now - prior < 50) {
      paintedAt.delete(view);
      pending.frame = requestAnimationFrame(time => paint(paneId, pending, time));
      return;
    }
    paintedAt.set(view, now);
  }
  moves.delete(paneId);
  const { body, top, height } = pending.target;
  // One commit puts both the virtual rows and the cursor in the new viewport.
  flushSync(() => {
    if (body?.isConnected) {
      const offset = body.scrollTop;
      const visible = body.clientHeight;
      if (top < offset) scrollFileWindow(body, top);
      else if (top + height > offset + visible) scrollFileWindow(body, top + height - visible);
    }
    for (const notify of pending.listeners) notify();
  });
}

// Only the synchronous store update from a navigation key is batched. Mouse
// clicks, directory changes and refreshes must immediately supersede that move.
let updating: PendingMove | undefined;
export function moveCursorInFrame(paneId: string, target: Move, update: () => void) {
  let pending = moves.get(paneId);
  if (!pending) {
    const next: PendingMove = { target, frame: 0, steps: 0, listeners: new Set() };
    next.frame = requestAnimationFrame(time => paint(paneId, next, time));
    moves.set(paneId, next);
    pending = next;
  }
  pending.steps++;
  pending.target = target;
  const prior = updating;
  updating = pending;
  try { update(); } finally { updating = prior; }
}

function cancel(paneId: string, pending: PendingMove) {
  cancelAnimationFrame(pending.frame);
  moves.delete(paneId);
}

/** Read the same logical selection for the file list and its count. */
export function useKeyboardPane<T>(paneId: string, snapshot: () => T): T {
  const subscribe = useCallback((notify: () => void) => {
    const unsubscribe = useFileStore.subscribe((next, previous) => {
      if (next.panes[paneId] === previous.panes[paneId]) return;
      const pending = moves.get(paneId);
      if (pending && pending === updating) {
        pending.listeners.add(notify);
      } else {
        if (pending) cancel(paneId, pending);
        notify();
      }
    });
    return () => {
      unsubscribe();
      const pending = moves.get(paneId);
      if (pending?.listeners.delete(notify) && !pending.listeners.size) cancel(paneId, pending);
    };
  }, [paneId]);
  return useSyncExternalStore(subscribe, snapshot);
}
