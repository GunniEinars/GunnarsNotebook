/**
 * Job Store — tracks background Rust jobs (navigation-resilient extractions).
 *
 * Jobs are created via `job:create` IPC → Rust tokio::spawn runs them.
 * When a job completes, Rust emits a `job:complete` Tauri event.
 * This store subscribes to that event and shows a toast notification.
 */

import { create } from 'zustand';

export interface JobEntry {
  id: string;
  jobType: string;
  status: 'pending' | 'running' | 'complete' | 'failed';
  summary?: string;
  createdAt: number;
}

interface JobStore {
  jobs: Record<string, JobEntry>;
  addJob: (id: string, jobType: string) => void;
  completeJob: (id: string, summary: string) => void;
  failJob: (id: string, error: string) => void;
  clearCompleted: () => void;
}

export const useJobStore = create<JobStore>()((set) => ({
  jobs: {},

  addJob: (id, jobType) =>
    set((state) => ({
      jobs: {
        ...state.jobs,
        [id]: { id, jobType, status: 'running', createdAt: Date.now() },
      },
    })),

  completeJob: (id, summary) =>
    set((state) => ({
      jobs: {
        ...state.jobs,
        [id]: { ...state.jobs[id], status: 'complete', summary },
      },
    })),

  failJob: (id, error) =>
    set((state) => ({
      jobs: {
        ...state.jobs,
        [id]: { ...state.jobs[id], status: 'failed', summary: error },
      },
    })),

  clearCompleted: () =>
    set((state) => {
      const filtered: Record<string, JobEntry> = {};
      for (const [k, v] of Object.entries(state.jobs)) {
        if (v.status === 'pending' || v.status === 'running') filtered[k] = v;
      }
      return { jobs: filtered };
    }),
}));


