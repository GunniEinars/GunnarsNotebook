import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { tauriAdapter } from '../lib/tauriAdapter';
import { DATA_CHANGED_EVENT } from '../lib/constants';
import { parkedProjectIds } from '../lib/projectVisibility';
import type { LifecycleCarrier } from '../lib/projectLifecycle';
import { appWarn } from './useLogStore';

/**
 * Whether the everyday views show Frozen and Closed projects.
 *
 * A VIEW PREFERENCE, not a record — losing it costs one click, and carrying one
 * machine's choice onto another in a backup would be wrong — so it persists in
 * the browser like the locale switch, and only `showParked` is persisted.
 *
 * The parked-id index is shared, in memory, for the views that do not load the
 * project list themselves (dashboard widgets, the calendar). Views that DO load
 * projects pass their own list to `useProjectVisibility`, which is fresher.
 */
interface ProjectVisibilityState {
  showParked: boolean;
  setShowParked: (show: boolean) => void;
  parkedIds: string[];
  refreshIndex: () => Promise<void>;
}

let inflight: Promise<void> | null = null;

export const useProjectVisibilityStore = create<ProjectVisibilityState>()(
  persist(
    (set) => ({
      showParked: false,
      setShowParked: (showParked) => set({ showParked }),
      parkedIds: [],
      refreshIndex: () => {
        if (inflight) return inflight;
        inflight = (async () => {
          try {
            const projects = await tauriAdapter.invoke<Array<LifecycleCarrier & { id: string }>>('project:list', undefined);
            set({ parkedIds: [...parkedProjectIds(projects ?? [])] });
          } catch (e) {
            // Keep the last known index. A failed read hides NOTHING new — the
            // safe direction for a display filter is to show too much.
            appWarn('[ProjectVisibility]', 'Could not refresh the frozen/closed project index', { error: String(e) });
          } finally {
            inflight = null;
          }
        })();
        return inflight;
      },
    }),
    {
      name: 'gunnars-project-visibility',
      version: 1,
      partialize: (s) => ({ showParked: s.showParked }),
    },
  ),
);

/**
 * The visibility state for one view.
 *
 * Pass the page's own project list when it has one; omit it to use the shared
 * index (loaded once and refreshed whenever a project changes — which is how a
 * freeze made on the project page reaches the dashboard without a reload).
 */
export function useProjectVisibility(projects?: ReadonlyArray<LifecycleCarrier & { id: string }> | null) {
  const showParked = useProjectVisibilityStore((s) => s.showParked);
  const setShowParked = useProjectVisibilityStore((s) => s.setShowParked);
  const indexIds = useProjectVisibilityStore((s) => s.parkedIds);
  const usesIndex = projects === undefined || projects === null;

  useEffect(() => {
    if (!usesIndex) return;
    const { refreshIndex } = useProjectVisibilityStore.getState();
    void refreshIndex();
    const onChange = (e: Event) => {
      const type = (e as CustomEvent<{ type?: string }>).detail?.type;
      if (type === 'project' || type === 'all') void refreshIndex();
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onChange);
  }, [usesIndex]);

  const parked = useMemo(
    () => (usesIndex ? new Set(indexIds) : parkedProjectIds(projects as Array<LifecycleCarrier & { id: string }>)),
    [usesIndex, indexIds, projects],
  );

  return { parked, showParked, setShowParked };
}
