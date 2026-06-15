/**
 * AI Audit Store — tracks every item created autonomously by the AI.
 *
 * Persisted to localStorage. Provides a ring buffer of the last 60 entries
 * so the user can review and undo anything the AI created without asking.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type AiAuditEntityType = 'task' | 'event' | 'note' | 'project' | 'transmittal' | 'contact';

export interface AiAuditEntry {
  /** Unique ID for this audit record */
  auditId: string;
  /** The DB entity type */
  entityType: AiAuditEntityType;
  /** The entity's database ID (used for undo/delete) */
  entityId: string;
  /** Human-readable title */
  entityTitle: string;
  /** Which AI feature created this (e.g. 'CatchUp', 'MorningBrief', 'ScaffoldService', 'ScheduleAgent') */
  source: string;
  /** Unix timestamp */
  createdAt: number;
  /** Whether the user has undone this action */
  undone: boolean;
  /** Confidence score 0–1, if available (from CatchUp extraction) */
  confidence?: number;
}

const MAX_ENTRIES = 60;

interface AiAuditState {
  entries: AiAuditEntry[];
  /** Count of entries added since the last acknowledge() call — drives the badge */
  unseenCount: number;

  /** Add a new audit entry. Trims ring buffer to MAX_ENTRIES. */
  addEntry: (entry: Omit<AiAuditEntry, 'auditId' | 'undone'>) => void;
  /** Mark an entry as undone (call AFTER the delete IPC succeeds). */
  markUndone: (auditId: string) => void;
  /** Reset the unseen badge counter. */
  acknowledge: () => void;
  /** Remove all entries (for the "clear" button). */
  clear: () => void;
}

export const useAiAuditStore = create<AiAuditState>()(
  persist(
    (set) => ({
      entries: [],
      unseenCount: 0,

      addEntry: (entry) => {
        const auditId = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        set((state) => {
          const next = [
            { ...entry, auditId, undone: false },
            ...state.entries,
          ].slice(0, MAX_ENTRIES);
          return { entries: next, unseenCount: state.unseenCount + 1 };
        });
      },

      markUndone: (auditId) => {
        set((state) => ({
          entries: state.entries.map((e) =>
            e.auditId === auditId ? { ...e, undone: true } : e
          ),
        }));
      },

      acknowledge: () => set({ unseenCount: 0 }),

      clear: () => set({ entries: [], unseenCount: 0 }),
    }),
    {
      name: 'gunnars-ai-audit',
      version: 1,
    }
  )
);

/** Convenience: record a new AI-created item from outside React. */
export function recordAiCreation(
  entityType: AiAuditEntityType,
  entityId: string,
  entityTitle: string,
  source: string,
  confidence?: number
) {
  useAiAuditStore.getState().addEntry({
    entityType,
    entityId,
    entityTitle,
    source,
    createdAt: Date.now(),
    confidence,
  });
}
