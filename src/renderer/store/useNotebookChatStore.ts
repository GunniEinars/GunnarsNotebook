/**
 * Notebook Chat Store — persists in-progress streaming across navigation.
 *
 * Problem: EnhancedChatPanel's `for await` streaming loop runs inside the
 * component. When the user navigates away, the component unmounts and the
 * loop stops — content is lost, the response never completes.
 *
 * Solution: The `startStream` action runs the `for await` loop OUTSIDE React
 * in a plain async IIFE that lives at module scope. It writes tokens directly
 * to the store. The component just reads store state (messages + isStreaming)
 * and re-renders. Navigation is transparent — the loop keeps running, the
 * store keeps updating, and when the component remounts it reads the current
 * state including any in-progress content.
 *
 * Keyed by the conversation's canonical DISPLAY identity — `conversationId` for
 * the portfolio and `conversationId::projectId` for a project conversation (the
 * same value `conversationStorageId` uses for the durable row). A notebook's
 * projects are therefore separate buckets: opening Project B can never present
 * Project A's cached thread as B's history, and a pending turn for A keeps
 * writing into A's bucket while B is on screen.
 */

import { create } from 'zustand';
import { setLiveConversationTranscript } from '../lib/conversationMessage';

/**
 * ONE submitted Notebook turn that is still preparing (RAG, document reads,
 * vision, local map-reduce) and has not reached the controller yet.
 *
 * A component-local flag cannot own this window: the panel may unmount during
 * preparation, and the turn it submitted must continue — while an explicit
 * Stop, a durable Clear or a genuine refusal must still reach it. This record
 * is the shared owner of that window, per canonical conversation identity.
 */
export interface PendingNotebookTurn {
  /** The submitting panel's monotonic turn token (its own staleness guard). */
  id: number;
  /** True once an explicit Stop (from any mounted panel) targeted this turn. */
  stopRequested: boolean;
  /** Aborts the pre-dispatch controller, so preparation unwinds promptly. */
  abort: () => void;
}

export interface StoredMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  /** STAGE 6 (B2) — stable durable identity of this message, when it has one. */
  messageId?: string;
  sources?: string[];
  timestamp: Date;
  documentReferences?: string[];
  agentName?: string;
  /** The model/agent label the surface renders beside the answer. */
  model?: string;
  /** True when the answer came from the response cache. */
  fromCache?: boolean;
  toolCalls?: any[];
  status?: 'executing' | 'success' | 'error';
  metadata?: Record<string, any>;
  /** Typed history semantics (3.69.0) — see `historySemantics.ts`. */
  kind?: string;
}

interface NotebookChatStore {
  /** All messages keyed by canonical conversation display identity */
  messagesByConversation: Record<string, StoredMessage[]>;

  /** True while a stream is active for this conversation identity */
  isStreaming: Record<string, boolean>;

  /**
   * The final AgentResponse object received at the end of a stream, keyed by
   * conversation identity. The component watches this and processes it (tool
   * calls, metadata, document references) then calls clearPendingResponse.
   */
  pendingResponse: Record<string, any>;

  /**
   * Monotonic generation per conversation identity, advanced ONLY when a
   * durable clear succeeds. An asynchronous history read captures this at the
   * start and refuses to apply if it changed: a read begun before the clear
   * carries the pre-clear transcript and would otherwise resurrect it.
   *
   * Deliberately lives in the store, not in one component: a clear may settle
   * after its initiating panel unmounted, while another instance of the SAME
   * conversation is mounted and reading.
   */
  transcriptGeneration: Record<string, number>;

  /**
   * Number of durable clears IN FLIGHT for a conversation identity. A value
   * above zero means the conversation is being cleared and a new turn must not
   * be dispatched into it.
   *
   * Lives in the shared store, not in one component, because the submission
   * boundary has to hold while the confirmation dialog is closed and while the
   * panel that started the clear is unmounted. It is per identity, so clearing
   * A never blocks B.
   */
  clearingByConversation: Record<string, number>;

  /**
   * Monotonic clear-attempt ordinal per conversation identity. Two clears of
   * the same conversation cannot race into conflicting completions: only the
   * latest attempt may apply component-local effects (close its dialog, raise a
   * failure toast), while every attempt still releases its own in-flight count.
   */
  clearAttemptByConversation: Record<string, number>;

  /** Returns messages for a conversation identity, or an empty array */
  getMessages: (conversationKey: string) => StoredMessage[];

  /** Replace the full message list for a conversation identity */
  setMessages: (conversationKey: string, messages: StoredMessage[]) => void;

  /** Append a single message */
  appendMessage: (conversationKey: string, message: StoredMessage) => void;

  /** Update the LAST message in a conversation using an updater function */
  updateLastMessage: (
    conversationKey: string,
    updater: (msg: StoredMessage) => StoredMessage
  ) => void;

  /**
   * Remove the last message if it is an empty assistant placeholder.
   * Used to clean up placeholder messages on stream error.
   */
  removeLastIfEmpty: (conversationKey: string) => void;

  /** Clear all messages for a conversation identity */
  clearMessages: (conversationKey: string) => void;

  /** Clear the pending response after the component has processed it */
  clearPendingResponse: (conversationKey: string) => void;

  /** The current clear generation for a conversation identity (0 when never cleared). */
  getTranscriptGeneration: (conversationKey: string) => number;

  /** True while a durable clear of this conversation identity is in flight. */
  isConversationClearing: (conversationKey: string) => boolean;

  /** The latest clear-attempt ordinal for a conversation identity (0 = never). */
  getClearAttempt: (conversationKey: string) => number;

  /**
   * Mark a durable clear of this identity as started. Returns the attempt
   * ordinal used to decide whether a completion is still the latest one.
   */
  beginConversationClear: (conversationKey: string) => number;

  /**
   * Mark one in-flight clear of this identity as settled (success OR failure).
   * The identity stops clearing when the last attempt settles.
   */
  endConversationClear: (conversationKey: string) => void;

  /**
   * A durable clear SUCCEEDED for this identity. Advances the generation and
   * drops the cached thread so:
   *   - an in-flight pre-clear history read cannot re-apply it;
   *   - reopening the conversation cannot show a stale cached transcript.
   *
   * This is durable-state mirroring, not a component-local effect: it is safe
   * (and required) even when the panel that initiated the clear has unmounted,
   * because it touches only that identity's bucket.
   */
  recordConversationCleared: (conversationKey: string) => void;

  /**
   * The abort function of the ONE active stream per conversation identity.
   *
   * This map is the OWNER of an in-flight stream. A panel that unmounts keeps
   * no reference to it, so Stop (and a durable Clear) must be able to reach the
   * operation from the shared store instead of from component-local state.
   * Without it, a turn that survived navigation could not be stopped by the
   * panel the user returns to.
   */
  streamAbortByConversation: Record<string, () => void>;

  /**
   * Start consuming an AsyncGenerator at MODULE SCOPE (outside React).
   * The for-await loop writes tokens to the store and completes even if
   * the EnhancedChatPanel / ChatInterface component unmounts mid-stream.
   *
   * `onAbort` is invoked when the stream is stopped (Stop or a durable Clear),
   * so the caller can also abort the transport signal it owns.
   *
   * Returns an abort function that stops the loop (useful for "stop" button).
   */
  startStream: (
    conversationKey: string,
    stream: AsyncGenerator<string | any>,
    onAbort?: () => void
  ) => () => void;

  /**
   * Cancel the active stream for ONE identity, if there is one. This is the
   * deliberate Stop path; ordinary navigation never calls it.
   */
  cancelStream: (conversationKey: string) => void;

  /**
   * The ONE submitted turn that is still preparing before dispatch, per
   * identity. Ordinary navigation never clears it; Stop and a durable Clear do.
   */
  pendingTurnByConversation: Record<string, PendingNotebookTurn | undefined>;

  /**
   * Claim the pre-dispatch window for this identity. Returns false when another
   * submitted turn already owns it (one active operation per conversation).
   */
  beginPendingTurn: (conversationKey: string, id: number, abort: () => void) => boolean;

  /** The pending turn for an identity, if one is still preparing. */
  getPendingTurn: (conversationKey: string) => PendingNotebookTurn | undefined;

  /** True while this exact turn still owns the pre-dispatch window. */
  isPendingTurnCurrent: (conversationKey: string, id: number) => boolean;

  /** True when an explicit Stop has targeted this exact turn. */
  isPendingTurnStopped: (conversationKey: string, id: number) => boolean;

  /**
   * Record an explicit Stop for the pending turn (optionally only for `id`) and
   * abort its preparation. Returns true when a matching turn was stopped.
   */
  requestPendingTurnStop: (conversationKey: string, id?: number) => boolean;

  /**
   * Release the pre-dispatch window. Only the turn that still owns it may do
   * so; a newer turn's ownership is never disturbed.
   */
  endPendingTurn: (conversationKey: string, id: number) => void;
}

export const useNotebookChatStore = create<NotebookChatStore>((set, get) => ({
  messagesByConversation: {},
  isStreaming: {},
  pendingResponse: {},
  transcriptGeneration: {},
  clearingByConversation: {},
  clearAttemptByConversation: {},
  streamAbortByConversation: {},
  pendingTurnByConversation: {},

  getMessages: (conversationKey) => get().messagesByConversation[conversationKey] ?? [],

  setMessages: (conversationKey, messages) =>
    set((state) => ({
      messagesByConversation: {
        ...state.messagesByConversation,
        [conversationKey]: messages,
      },
    })),

  appendMessage: (conversationKey, message) =>
    set((state) => {
      const existing = state.messagesByConversation[conversationKey] ?? [];
      let messages = [...existing, message];

      // Prune old messages: keep max 500 messages per conversation
      const MAX_MESSAGES_PER_CONVERSATION = 500;
      if (messages.length > MAX_MESSAGES_PER_CONVERSATION) {
        const removed = messages.length - MAX_MESSAGES_PER_CONVERSATION;
        messages = messages.slice(removed);
        console.log(
          `[NotebookChatStore] Pruned ${removed} old messages from ${conversationKey}, keeping last ${MAX_MESSAGES_PER_CONVERSATION}`
        );
      }

      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [conversationKey]: messages,
        },
      };
    }),

  updateLastMessage: (conversationKey, updater) =>
    set((state) => {
      const existing = state.messagesByConversation[conversationKey] ?? [];
      if (existing.length === 0) return state;
      const updated = [...existing];
      updated[updated.length - 1] = updater(updated[updated.length - 1]);
      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [conversationKey]: updated,
        },
      };
    }),

  removeLastIfEmpty: (conversationKey) =>
    set((state) => {
      const existing = state.messagesByConversation[conversationKey] ?? [];
      if (existing.length === 0) return state;
      const last = existing[existing.length - 1];
      if (last.role === 'assistant' && !last.content) {
        return {
          messagesByConversation: {
            ...state.messagesByConversation,
            [conversationKey]: existing.slice(0, -1),
          },
        };
      }
      return state;
    }),

  clearMessages: (conversationKey) =>
    set((state) => {
      const next = { ...state.messagesByConversation };
      delete next[conversationKey];
      return { messagesByConversation: next };
    }),

  clearPendingResponse: (conversationKey) =>
    set((state) => {
      const next = { ...state.pendingResponse };
      delete next[conversationKey];
      return { pendingResponse: next };
    }),

  getTranscriptGeneration: (conversationKey) =>
    get().transcriptGeneration[conversationKey] ?? 0,

  isConversationClearing: (conversationKey) =>
    (get().clearingByConversation[conversationKey] ?? 0) > 0,

  getClearAttempt: (conversationKey) =>
    get().clearAttemptByConversation[conversationKey] ?? 0,

  beginConversationClear: (conversationKey) => {
    const attempt = (get().clearAttemptByConversation[conversationKey] ?? 0) + 1;
    set((state) => ({
      clearAttemptByConversation: {
        ...state.clearAttemptByConversation,
        [conversationKey]: attempt,
      },
      clearingByConversation: {
        ...state.clearingByConversation,
        [conversationKey]: (state.clearingByConversation[conversationKey] ?? 0) + 1,
      },
    }));
    return attempt;
  },

  endConversationClear: (conversationKey) =>
    set((state) => {
      const next = { ...state.clearingByConversation };
      const remaining = (next[conversationKey] ?? 1) - 1;
      if (remaining > 0) {
        next[conversationKey] = remaining;
      } else {
        delete next[conversationKey];
      }
      return { clearingByConversation: next };
    }),

  recordConversationCleared: (conversationKey) => {
    // Stop the stream at its SOURCE before dropping its bookkeeping. The
    // generation check already prevents it writing, but an aborted reader also
    // releases the transport instead of finishing work for a conversation that
    // no longer exists.
    const streamAbort = get().streamAbortByConversation[conversationKey];
    if (streamAbort) {
      try {
        streamAbort();
      } catch {
        /* an abort must never make Clear fail */
      }
    }
    // A submitted turn still PREPARING belongs to the conversation being
    // erased too. Abort its preparation now and drop the ownership; the turn's
    // own generation check then refuses any dispatch or late write into the
    // cleared (or restarted) conversation.
    const pendingTurn = get().pendingTurnByConversation[conversationKey];
    if (pendingTurn) {
      try {
        pendingTurn.abort();
      } catch {
        /* an abort must never make Clear fail */
      }
    }
    set((state) => {
      const nextMessages = { ...state.messagesByConversation };
      delete nextMessages[conversationKey];
      const nextPending = { ...state.pendingResponse };
      delete nextPending[conversationKey];
      // A stream that was running for this identity must not keep the panel in
      // a loading state after its conversation was durably cleared. The stream
      // loop's generation check stops it writing anything further.
      const nextStreaming = { ...state.isStreaming };
      delete nextStreaming[conversationKey];
      const nextAborts = { ...state.streamAbortByConversation };
      delete nextAborts[conversationKey];
      const nextPendingTurns = { ...state.pendingTurnByConversation };
      delete nextPendingTurns[conversationKey];
      return {
        messagesByConversation: nextMessages,
        pendingResponse: nextPending,
        isStreaming: nextStreaming,
        streamAbortByConversation: nextAborts,
        pendingTurnByConversation: nextPendingTurns,
        transcriptGeneration: {
          ...state.transcriptGeneration,
          [conversationKey]: (state.transcriptGeneration[conversationKey] ?? 0) + 1,
        },
      };
    });
  },

  cancelStream: (conversationKey) => {
    const abort = get().streamAbortByConversation[conversationKey];
    if (!abort) return;
    try {
      abort();
    } catch {
      /* Stop is best-effort; the generation / settlement path remains */
    }
  },

  getPendingTurn: (conversationKey) => get().pendingTurnByConversation[conversationKey],

  isPendingTurnCurrent: (conversationKey, id) =>
    get().pendingTurnByConversation[conversationKey]?.id === id,

  isPendingTurnStopped: (conversationKey, id) =>
    get().pendingTurnByConversation[conversationKey]?.stopRequested === true &&
    get().pendingTurnByConversation[conversationKey]?.id === id,

  beginPendingTurn: (conversationKey, id, abort) => {
    // ONE submitted operation per canonical conversation identity. A panel that
    // remounts during preparation must not start a second turn into the same
    // conversation; the surface also stays busy while this record exists.
    if (get().pendingTurnByConversation[conversationKey]) return false;
    set((state) => ({
      pendingTurnByConversation: {
        ...state.pendingTurnByConversation,
        [conversationKey]: { id, stopRequested: false, abort },
      },
    }));
    return true;
  },

  requestPendingTurnStop: (conversationKey, id) => {
    const pending = get().pendingTurnByConversation[conversationKey];
    if (!pending) return false;
    if (id !== undefined && pending.id !== id) return false;
    set((state) => {
      const current = state.pendingTurnByConversation[conversationKey];
      if (!current || (id !== undefined && current.id !== id)) return state;
      return {
        pendingTurnByConversation: {
          ...state.pendingTurnByConversation,
          [conversationKey]: { ...current, stopRequested: true },
        },
      };
    });
    // Abort OUTSIDE the state updater: preparation unwinds promptly, and the
    // stop flag above is what makes the controller dispatch refuse afterwards.
    try {
      pending.abort();
    } catch {
      /* Stop is best-effort; the stop flag still refuses dispatch */
    }
    return true;
  },

  endPendingTurn: (conversationKey, id) => {
    set((state) => {
      const current = state.pendingTurnByConversation[conversationKey];
      if (!current || current.id !== id) return state;
      const next = { ...state.pendingTurnByConversation };
      delete next[conversationKey];
      return { pendingTurnByConversation: next };
    });
  },

  startStream: (conversationKey, stream, onAbort) => {
    // ONE active operation per conversation identity. The panels already refuse
    // a second send, but this is the owner's own boundary: a caller that slips
    // past the UI must not interleave two loops into one assistant bubble. The
    // refused generator is closed before it starts, so no model work is run.
    if (get().isStreaming[conversationKey]) {
      try {
        void stream.return?.(undefined);
      } catch {
        /* closing an unstarted generator must not throw to the caller */
      }
      return () => {};
    }
    let aborted = false;
    let firstTokenTimestamp: Date | null = null;
    const streamStartTime = Date.now();
    // The generation this stream belongs to. A durable Clear of the same
    // identity advances it; from that moment this stream must write NOTHING —
    // not a token, not a pending response, not a loading flag — because the
    // conversation it was answering no longer exists. Checking per chunk (and
    // not only at the end) is what stops a late response repopulating a cleared
    // thread, and what stops an OLD stream from being attributed to a NEW turn
    // sent after the clear.
    const generation = get().getTranscriptGeneration(conversationKey);
    const isSameGeneration = () =>
      get().getTranscriptGeneration(conversationKey) === generation;

    const abort = () => {
      aborted = true;
      try {
        onAbort?.();
      } catch {
        /* the transport signal is best-effort; `aborted` still stops the loop */
      }
    };

    // Mark stream as active BEFORE the IIFE starts (synchronous), and publish
    // the abort owner so a panel that remounts later can still Stop it.
    set((state) => ({
      isStreaming: { ...state.isStreaming, [conversationKey]: true },
      streamAbortByConversation: {
        ...state.streamAbortByConversation,
        [conversationKey]: abort,
      },
    }));

    // Run the for-await loop at MODULE SCOPE — completely independent of
    // React component lifecycle. Navigation does not stop this loop.
    (async () => {
      try {
        for await (const chunk of stream) {
          if (aborted) break;
          if (!isSameGeneration()) {
            aborted = true;
            break;
          }

          if (typeof chunk === 'string') {
            // Track first token timestamp for accurate response timing
            if (!firstTokenTimestamp) {
              firstTokenTimestamp = new Date();
            }
            // Token — append to the last (placeholder) assistant message
            // Update timestamp to reflect when the FIRST token arrived,
            // not when the placeholder was created (which was same time as user message)
            get().updateLastMessage(conversationKey, (msg) => ({
              ...msg,
              content: msg.content + chunk,
              // Set timestamp to first-token time on first token,
              // keep it on subsequent tokens (don't overwrite)
              timestamp: firstTokenTimestamp ?? msg.timestamp,
            }));
          } else if (chunk && typeof chunk === 'object') {
            // Final AgentResponse object — store for the component to process
            // Update timestamp to completion time
            get().updateLastMessage(conversationKey, (msg) => ({
              ...msg,
              timestamp: new Date(),
            }));
            set((state) => ({
              pendingResponse: {
                ...state.pendingResponse,
                [conversationKey]: chunk,
              },
            }));
          }
        }
      } catch (error: any) {
        // A stream whose conversation was cleared mid-flight must not append an
        // error bubble to the cleared (or newly started) thread either.
        if (!aborted && isSameGeneration() && error?.name !== 'AbortError') {
          console.error('[NotebookChatStore] Stream error:', error);
          get().removeLastIfEmpty(conversationKey);
          get().appendMessage(conversationKey, {
            role: 'assistant',
            content: 'An error occurred. Please try again.',
            timestamp: new Date(),
          });
        }
      } finally {
        // Only the stream that still owns this identity may touch its state.
        // A cleared conversation has already dropped `isStreaming`; a NEW turn
        // for the same identity must not be marked idle by the OLD stream.
        if (isSameGeneration()) {
          // Final timestamp update: mark when the stream actually completed
          const responseDurationMs = Date.now() - streamStartTime;
          get().updateLastMessage(conversationKey, (msg) => {
            if (msg.role === 'assistant' && msg.content) {
              return {
                ...msg,
                timestamp: new Date(),
                metadata: {
                  ...(msg.metadata || {}),
                  responseDurationMs,
                },
              };
            }
            return msg;
          });
          set((state) => {
            const nextAborts = { ...state.streamAbortByConversation };
            const ownsIdentity = nextAborts[conversationKey] === abort;
            // Only the stream that still owns this identity may remove the
            // abort entry or mark it idle; a newer turn for the same identity
            // keeps its own owner and its own loading state.
            if (ownsIdentity) delete nextAborts[conversationKey];
            const nextStreaming = { ...state.isStreaming };
            if (ownsIdentity) {
              nextStreaming[conversationKey] = false;
            }
            return {
              isStreaming: nextStreaming,
              streamAbortByConversation: nextAborts,
            };
          });
        }
      }
    })();

    // Return abort function for "stop" button
    return abort;
  },
}));

/**
 * The Notebook store is the ONE live transcript for this app. Registering it
 * here (module scope, not a component effect) means the controller's
 * persistence boundary can reflect stable ids onto the bucket even while NO
 * panel is mounted — which is exactly the navigation/remount window these ids
 * exist for. Keyed by the canonical conversation identity inside the store.
 */
setLiveConversationTranscript({
  read: (conversationKey) => useNotebookChatStore.getState().getMessages(conversationKey),
  write: (conversationKey, messages) =>
    useNotebookChatStore
      .getState()
      .setMessages(conversationKey, messages as unknown as StoredMessage[]),
});
