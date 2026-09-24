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
 * Keyed by conversationId (e.g. "nb_abc123") so multiple KBs are independent.
 */

import { create } from 'zustand';

export interface StoredMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  sources?: string[];
  timestamp: Date;
  documentReferences?: string[];
  agentName?: string;
  toolCalls?: any[];
  status?: 'executing' | 'success' | 'error';
  metadata?: Record<string, any>;
  /** Typed history semantics (3.69.0) — see `historySemantics.ts`. */
  kind?: string;
}

interface NotebookChatStore {
  /** All messages keyed by conversationId */
  messagesByConversation: Record<string, StoredMessage[]>;

  /** True while a stream is active for this conversationId */
  isStreaming: Record<string, boolean>;

  /**
   * The final AgentResponse object received at the end of a stream, keyed by
   * conversationId. The component watches this and processes it (tool calls,
   * metadata, document references) then calls clearPendingResponse.
   */
  pendingResponse: Record<string, any>;

  /** Returns messages for a conversation, or an empty array */
  getMessages: (conversationId: string) => StoredMessage[];

  /** Replace the full message list for a conversation */
  setMessages: (conversationId: string, messages: StoredMessage[]) => void;

  /** Append a single message */
  appendMessage: (conversationId: string, message: StoredMessage) => void;

  /** Update the LAST message in a conversation using an updater function */
  updateLastMessage: (
    conversationId: string,
    updater: (msg: StoredMessage) => StoredMessage
  ) => void;

  /**
   * Remove the last message if it is an empty assistant placeholder.
   * Used to clean up placeholder messages on stream error.
   */
  removeLastIfEmpty: (conversationId: string) => void;

  /** Clear all messages for a conversation */
  clearMessages: (conversationId: string) => void;

  /** Clear the pending response after the component has processed it */
  clearPendingResponse: (conversationId: string) => void;

  /**
   * Start consuming an AsyncGenerator at MODULE SCOPE (outside React).
   * The for-await loop writes tokens to the store and completes even if
   * the EnhancedChatPanel component unmounts mid-stream.
   *
   * Returns an abort function that stops the loop (useful for "stop" button).
   */
  startStream: (conversationId: string, stream: AsyncGenerator<string | any>) => () => void;
}

export const useNotebookChatStore = create<NotebookChatStore>((set, get) => ({
  messagesByConversation: {},
  isStreaming: {},
  pendingResponse: {},

  getMessages: (conversationId) => get().messagesByConversation[conversationId] ?? [],

  setMessages: (conversationId, messages) =>
    set((state) => ({
      messagesByConversation: {
        ...state.messagesByConversation,
        [conversationId]: messages,
      },
    })),

  appendMessage: (conversationId, message) =>
    set((state) => {
      const existing = state.messagesByConversation[conversationId] ?? [];
      let messages = [...existing, message];

      // Prune old messages: keep max 500 messages per conversation
      const MAX_MESSAGES_PER_CONVERSATION = 500;
      if (messages.length > MAX_MESSAGES_PER_CONVERSATION) {
        const removed = messages.length - MAX_MESSAGES_PER_CONVERSATION;
        messages = messages.slice(removed);
        console.log(
          `[NotebookChatStore] Pruned ${removed} old messages from ${conversationId}, keeping last ${MAX_MESSAGES_PER_CONVERSATION}`
        );
      }

      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [conversationId]: messages,
        },
      };
    }),

  updateLastMessage: (conversationId, updater) =>
    set((state) => {
      const existing = state.messagesByConversation[conversationId] ?? [];
      if (existing.length === 0) return state;
      const updated = [...existing];
      updated[updated.length - 1] = updater(updated[updated.length - 1]);
      return {
        messagesByConversation: {
          ...state.messagesByConversation,
          [conversationId]: updated,
        },
      };
    }),

  removeLastIfEmpty: (conversationId) =>
    set((state) => {
      const existing = state.messagesByConversation[conversationId] ?? [];
      if (existing.length === 0) return state;
      const last = existing[existing.length - 1];
      if (last.role === 'assistant' && !last.content) {
        return {
          messagesByConversation: {
            ...state.messagesByConversation,
            [conversationId]: existing.slice(0, -1),
          },
        };
      }
      return state;
    }),

  clearMessages: (conversationId) =>
    set((state) => {
      const next = { ...state.messagesByConversation };
      delete next[conversationId];
      return { messagesByConversation: next };
    }),

  clearPendingResponse: (conversationId) =>
    set((state) => {
      const next = { ...state.pendingResponse };
      delete next[conversationId];
      return { pendingResponse: next };
    }),

  startStream: (conversationId, stream) => {
    let aborted = false;
    let firstTokenTimestamp: Date | null = null;
    const streamStartTime = Date.now();

    // Mark stream as active BEFORE the IIFE starts (synchronous)
    set((state) => ({
      isStreaming: { ...state.isStreaming, [conversationId]: true },
    }));

    // Run the for-await loop at MODULE SCOPE — completely independent of
    // React component lifecycle. Navigation does not stop this loop.
    (async () => {
      try {
        for await (const chunk of stream) {
          if (aborted) break;

          if (typeof chunk === 'string') {
            // Track first token timestamp for accurate response timing
            if (!firstTokenTimestamp) {
              firstTokenTimestamp = new Date();
            }
            // Token — append to the last (placeholder) assistant message
            // Update timestamp to reflect when the FIRST token arrived,
            // not when the placeholder was created (which was same time as user message)
            get().updateLastMessage(conversationId, (msg) => ({
              ...msg,
              content: msg.content + chunk,
              // Set timestamp to first-token time on first token,
              // keep it on subsequent tokens (don't overwrite)
              timestamp: firstTokenTimestamp ?? msg.timestamp,
            }));
          } else if (chunk && typeof chunk === 'object') {
            // Final AgentResponse object — store for the component to process
            // Update timestamp to completion time
            get().updateLastMessage(conversationId, (msg) => ({
              ...msg,
              timestamp: new Date(),
            }));
            set((state) => ({
              pendingResponse: {
                ...state.pendingResponse,
                [conversationId]: chunk,
              },
            }));
          }
        }
      } catch (error: any) {
        if (!aborted && error?.name !== 'AbortError') {
          console.error('[NotebookChatStore] Stream error:', error);
          get().removeLastIfEmpty(conversationId);
          get().appendMessage(conversationId, {
            role: 'assistant',
            content: 'An error occurred. Please try again.',
            timestamp: new Date(),
          });
        }
      } finally {
        // Final timestamp update: mark when the stream actually completed
        const responseDurationMs = Date.now() - streamStartTime;
        get().updateLastMessage(conversationId, (msg) => {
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
        set((state) => ({
          isStreaming: { ...state.isStreaming, [conversationId]: false },
        }));
      }
    })();

    // Return abort function for "stop" button
    return () => {
      aborted = true;
    };
  },
}));
