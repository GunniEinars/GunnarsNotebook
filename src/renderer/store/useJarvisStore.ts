/**
 * UI mirror of the JARVIS engine. The engine is the owner; this store only
 * renders what it reports, so a remount can never invent progress.
 */

import { create } from 'zustand';
import { jarvisEngine } from '../lib/jarvis/engine';
import type { JarvisRun } from '../lib/jarvis/types';

interface JarvisStoreState {
  runs: JarvisRun[];
  activeRunId: string | null;
  bound: boolean;
  /**
   * Sixth-gate M1 — true while the engine is validating restored state. The
   * surface shows this instead of an empty list, and no restored run is
   * exposed until validation finishes.
   */
  restoring: boolean;
  /**
   * FINAL H2/M1 — a truthful reason when restoration failed and every unverified
   * run was withheld. The panel must say "saved workflow history could not be
   * verified" rather than rendering an empty list, which reads as "no workflow".
   * The raw error text stays in the app log; the panel shows a non-sensitive
   * message.
   */
  restoreError: string | null;
  setActiveRun: (id: string | null) => void;
  bind: () => () => void;
}

let unsubscribe: (() => void) | null = null;

export const useJarvisStore = create<JarvisStoreState>((set, get) => ({
  runs: [],
  activeRunId: null,
  bound: false,
  restoring: true,
  restoreError: jarvisEngine.getRestoreError(),
  setActiveRun: (id) => set({ activeRunId: id }),
  bind: () => {
    if (unsubscribe) return unsubscribe;
    let known = new Set<string>();
    unsubscribe = jarvisEngine.subscribe((runs) => {
      const state = get();
      const current = state.activeRunId;
      const sorted = runs.slice().sort((a, b) => b.updatedAt - a.updatedAt);
      // A NEW run takes the surface. An existing selection is kept so a
      // completed run's result stays readable while another starts.
      const newlyStarted = sorted.find((r) => !known.has(r.id));
      known = new Set(sorted.map((r) => r.id));
      const nextActive =
        newlyStarted?.id ??
        (current && sorted.some((r) => r.id === current) ? current : null) ??
        sorted.find((r) => !['completed', 'failed', 'cancelled'].includes(r.status))?.id ??
        sorted[0]?.id ??
        null;
      set({
        runs: sorted,
        activeRunId: nextActive,
        bound: true,
        restoring: jarvisEngine.isRestoring(),
        restoreError: jarvisEngine.getRestoreError(),
      });
    });
    return unsubscribe;
  },
}));

/** The run a compact surface should show. */
export function selectVisibleRun(state: Pick<JarvisStoreState, 'runs' | 'activeRunId'>): JarvisRun | null {
  if (state.runs.length === 0) return null;
  if (state.activeRunId) {
    const selected = state.runs.find((r) => r.id === state.activeRunId);
    if (selected) return selected;
  }
  return state.runs.find((r) => !['completed', 'failed', 'cancelled'].includes(r.status)) ?? state.runs[0] ?? null;
}
