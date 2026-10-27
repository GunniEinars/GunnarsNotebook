/**
 * Global Atlas in-flight Clear bookkeeping.
 *
 * This is deliberately NOT a chat/message store. Global Atlas keeps its
 * transcript in `ChatInterface`; this module records only which canonical
 * conversation identity has a durable Clear in flight, and the attempt ordinal
 * and clear generation needed to keep a stale completion from writing into a
 * conversation that no longer exists.
 *
 * The key is `conversationStorageId(conversationId, projectId)` — the SAME id
 * the durable row and `agentController.clearContext` use. Portfolio, Project A
 * and Project B are therefore independent; clearing one never blocks another.
 *
 * In-memory only, on purpose: a process restart has no in-flight Clear to
 * resume, and a persisted stale flag would block a conversation for ever.
 */
import { create } from 'zustand';

interface GlobalChatClearStore {
  /** Number of durable Clears in flight for a conversation identity. */
  clearingByIdentity: Record<string, number>;

  /** Monotonic attempt ordinal per identity (0 = never). */
  attemptByIdentity: Record<string, number>;

  /**
   * Monotonic generation per identity, advanced ONLY when a durable Clear
   * succeeds. A turn captures it before dispatch; a completion that advances
   * it makes every older turn for that identity stale, even if the user has
   * returned to the same conversation.
   */
  generationByIdentity: Record<string, number>;

  /** True while any durable Clear of this identity is in flight. */
  isClearing: (identity: string) => boolean;

  /** The latest clear-attempt ordinal for this identity. */
  getAttempt: (identity: string) => number;

  /** The current clear generation for this identity (0 when never cleared). */
  getGeneration: (identity: string) => number;

  /** Mark a durable Clear as started; returns the attempt ordinal. */
  beginClear: (identity: string) => number;

  /** Mark one in-flight Clear as settled (success OR failure). */
  endClear: (identity: string) => void;

  /** A durable Clear succeeded: advance the generation for this identity. */
  recordCleared: (identity: string) => void;
}

export const useGlobalChatClearStore = create<GlobalChatClearStore>((set, get) => ({
  clearingByIdentity: {},
  attemptByIdentity: {},
  generationByIdentity: {},

  isClearing: (identity) => (get().clearingByIdentity[identity] ?? 0) > 0,

  getAttempt: (identity) => get().attemptByIdentity[identity] ?? 0,

  getGeneration: (identity) => get().generationByIdentity[identity] ?? 0,

  beginClear: (identity) => {
    const attempt = (get().attemptByIdentity[identity] ?? 0) + 1;
    set((state) => ({
      attemptByIdentity: {
        ...state.attemptByIdentity,
        [identity]: attempt,
      },
      clearingByIdentity: {
        ...state.clearingByIdentity,
        [identity]: (state.clearingByIdentity[identity] ?? 0) + 1,
      },
    }));
    return attempt;
  },

  endClear: (identity) =>
    set((state) => {
      const next = { ...state.clearingByIdentity };
      const remaining = (next[identity] ?? 1) - 1;
      if (remaining > 0) {
        next[identity] = remaining;
      } else {
        delete next[identity];
      }
      return { clearingByIdentity: next };
    }),

  recordCleared: (identity) =>
    set((state) => ({
      generationByIdentity: {
        ...state.generationByIdentity,
        [identity]: (state.generationByIdentity[identity] ?? 0) + 1,
      },
    })),
}));
