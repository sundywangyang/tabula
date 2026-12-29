import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { PerfPanel } from '../PerfPanel';
import { handleShortcutKeyDown } from '../../../keyboard-shortcuts';
import { usePerfStore } from '../../../stores/perf-store';
import { getFps, startFpsSampling } from '../../../perf/perf-client';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('does not request frames or poll the heap until opened, then stops and restarts cleanly', async () => {
  vi.useFakeTimers();
  const frame = vi.fn(() => 14);
  const cancel = vi.fn();
  const heap = vi.fn();
  const snapshot = vi.fn(async () => ({ ipcCallCount: {}, memory: [], events: [] }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', frame);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  vi.stubGlobal('tabula', { perf: { snapshot } });
  window.addEventListener('keydown', handleShortcutKeyDown, true);
  const original = usePerfStore.getState();
  usePerfStore.setState({ panelOpen: false, refreshRendererHeap: heap });
  const root = createRoot(document.createElement('div'));
  const toggle = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, altKey: true }));
  try {
    await act(async () => root.render(<PerfPanel />));
    act(() => { vi.advanceTimersByTime(2500); });
    expect(frame).not.toHaveBeenCalled();
    expect(heap).not.toHaveBeenCalled();
    expect(snapshot).not.toHaveBeenCalled();
    await act(async () => { toggle(); });
    expect(frame).toHaveBeenCalledOnce();
    expect(heap).toHaveBeenCalledOnce();
    expect(snapshot).toHaveBeenCalledOnce();
    act(() => { vi.advanceTimersByTime(2000); });
    expect(heap).toHaveBeenCalledTimes(2);
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(cancel).toHaveBeenCalledWith(14);
    act(() => { vi.advanceTimersByTime(2500); });
    expect(heap).toHaveBeenCalledTimes(2);
    await act(async () => { toggle(); });
    expect(frame).toHaveBeenCalledTimes(2);
    expect(heap).toHaveBeenCalledTimes(3);
  } finally {
    window.removeEventListener('keydown', handleShortcutKeyDown, true);
    act(() => root.unmount());
    usePerfStore.setState(original, true);
  }
  expect(cancel).toHaveBeenCalledTimes(2);
});

it('measures the last second even when the window has been open a long time', () => {
  let tick!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { tick = cb; return 42; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const stop = startFpsSampling();
  try {
    for (let t = 30000; t <= 31000; t += 50) tick(t);
    expect(getFps()).toBe(20);
    for (let t = 31020; t <= 32000; t += 20) tick(t);
    expect(getFps()).toBe(50);
  } finally { stop(); }
  expect(getFps()).toBe(60);
});
