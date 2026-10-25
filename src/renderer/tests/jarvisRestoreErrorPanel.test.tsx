/**
 * Restoration failure observability — REAL store + REAL panel, with the failure
 * injected at the engine seam.
 *
 * The independent review confirmed restoration withheld unverified runs, but the
 * panel then rendered nothing: an empty surface reads as "no workflow", and the
 * operator had no way to tell a failed restore from having none. The panel must
 * say the saved history could not be verified, must not claim any completed
 * state, must not suggest a past action was undone, and must not render the raw
 * (potentially sensitive) error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/** The injected failure — deliberately contains a path-shaped secret. */
const SENSITIVE = 'ENOENT C:/Users/someone/secret/database.db';
const engineState = vi.hoisted(() => ({ restoreError: null as string | null, restoring: false }));

vi.mock('../lib/jarvis/engine', () => {
  const listeners = new Set<(runs: any[]) => void>();
  return {
    jarvisEngine: {
      getRestoreError: () => engineState.restoreError,
      isRestoring: () => engineState.restoring,
      subscribe: (listener: (runs: any[]) => void) => {
        listeners.add(listener);
        listener([]);
        return () => listeners.delete(listener);
      },
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      start: vi.fn(),
      ensureLoaded: vi.fn(async () => undefined),
    },
  };
});

import { JarvisWorkflowPanel } from '../components/ai/JarvisWorkflowPanel';
import { useJarvisStore } from '../store/useJarvisStore';

async function flush(times = 3) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('JarvisWorkflowPanel — restored-history failure is stated, not blank', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    engineState.restoreError = SENSITIVE;
    engineState.restoring = false;
    useJarvisStore.setState({
      runs: [],
      activeRunId: null,
      bound: false,
      restoring: false,
      restoreError: null,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
  });

  it('shows a non-sensitive verification failure and no false completed status', async () => {
    await act(async () => {
      root.render(createElement(JarvisWorkflowPanel));
    });
    await flush();

    expect(useJarvisStore.getState().restoreError).toBe(SENSITIVE);
    const banner = container.querySelector('[data-jarvis-restore-error="true"]');
    expect(banner, 'the restore failure must not render as an empty panel').toBeTruthy();

    const text = container.textContent ?? '';
    expect(text).toMatch(/could not be verified/i);
    expect(text).toMatch(/no workflow was started, resumed or re-run/i);
    // Non-sensitive: the raw path/error never reaches the surface.
    expect(text).not.toContain('ENOENT');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('/database.db');
    // No false completed / failed status, and no claim that a past action was undone.
    expect(text).not.toMatch(/\bCompleted\b/);
    expect(text).not.toMatch(/\bFailed\b/);
    expect(text).not.toMatch(/\b(undo|undone|reverted|rolled back)\b/i);
  });

  it('renders nothing when restoration succeeded and there is no run', async () => {
    engineState.restoreError = null;
    useJarvisStore.setState({ runs: [], activeRunId: null, restoring: false, restoreError: null });
    await act(async () => {
      root.render(createElement(JarvisWorkflowPanel));
    });
    await flush();

    expect(container.querySelector('[data-jarvis-restore-error="true"]')).toBeNull();
    expect(container.textContent?.trim() ?? '').toBe('');
  });
});
