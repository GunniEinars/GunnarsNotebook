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
  setActiveRun: (id: string | null) => void;
  bind: () => () => void;
}

let unsubscribe: (() => void) | null = null;

export const useJarvisStore = create<JarvisStoreState>((set, get) => ({
  runs: [],
  activeRunId: null,
  bound: false,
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
      set({ runs: sorted, activeRunId: nextActive, bound: true });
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
