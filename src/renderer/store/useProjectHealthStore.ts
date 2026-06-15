/**
 * useProjectHealthStore — persisted cache of per-project health scores.
 * Updated by the autonomous agent observation layer after each cycle.
 * Read by ProjectHealthCard on the Dashboard.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface ProjectHealthEntry {
  projectId: string;
  projectName: string;
  healthScore: number;     // 0–100
  urgencyScore: number;
  updatedAt: number;       // ms timestamp
}

interface ProjectHealthState {
  scores: Record<string, ProjectHealthEntry>;
  updateScore: (entry: ProjectHealthEntry) => void;
  updateAll: (entries: ProjectHealthEntry[]) => void;
}

export const useProjectHealthStore = create<ProjectHealthState>()(
  persist(
    (set) => ({
      scores: {},
      updateScore: (entry) =>
        set((state) => ({
          scores: { ...state.scores, [entry.projectId]: entry },
        })),
      updateAll: (entries) =>
        set(() => ({
          scores: Object.fromEntries(entries.map((e) => [e.projectId, e])),
        })),
    }),
    { name: 'project-health-scores' }
  )
);
