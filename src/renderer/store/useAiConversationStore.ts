/**
 * Shared AI Conversation Store — Phase 8A: Cross-Context AI
 *
 * Zustand + localStorage store that persists AI conversation state
 * across both Notebook chat and main ChatInterface.
 *
 * Both EnhancedChatPanel and ChatInterface read from and write to
 * the same store. The user can start an analysis in Notebook and
 * continue it in the main chat.
 *
 * Design:
 *   - conversations: Map of conversationId → message list
 *   - activeConversationId: Which conversation is currently active
 *   - sharedContext: Cross-conversation context (project, KB, etc.)
 *   - Persisted to localStorage so it survives page navigation
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  applyRetention,
  recentMessagesForProject,
} from '../lib/conversationRetention';

export interface SharedMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  model?: string;
  toolCalls?: Array<{ name: string; args: Record<string, any>; resultContent?: string }>;
  sources?: string[];
}

export interface SharedConversation {
  id: string;
  title: string;
  messages: SharedMessage[];
  projectId?: string;
  knowledgeBaseId?: string;
  lastActivity: number;
  source: 'notebook' | 'chat' | 'project';
}

export interface SharedContext {
  /** Currently active project context */
  projectId?: string;
  /** Currently active knowledge base context */
  knowledgeBaseId?: string;
  /** Last 5 AI operations across all sessions */
  recentOperations: Array<{
    toolName: string;
    entityType?: string;
    entityName?: string;
    action: string;
    ts: number;
  }>;
}

interface AiConversationStore {
  // ── State ──────────────────────────────────────────────────────────────────
  conversations: Record<string, SharedConversation>;
  activeConversationId: string | null;
  sharedContext: SharedContext;

  // ── Actions ────────────────────────────────────────────────────────────────
  /** Get or create a conversation */
  getOrCreateConversation: (
    id: string,
    source: 'notebook' | 'chat' | 'project',
    projectId?: string,
    knowledgeBaseId?: string
  ) => SharedConversation;

  /** Add a message to a conversation */
  addMessage: (conversationId: string, message: SharedMessage) => void;

  /** Set the active conversation */
  setActiveConversation: (id: string | null) => void;

  /** Update shared context (project, KB, etc.) */
  updateSharedContext: (patch: Partial<SharedContext>) => void;

  /** Record a recent AI operation in shared context */
  recordOperation: (op: {
    toolName: string;
    entityType?: string;
    entityName?: string;
    action: string;
  }) => void;

  /** Clear a specific conversation */
  clearConversation: (id: string) => void;

  /** Clear all conversations */
  clearAll: () => void;

  /**
   * Recent messages for ONE project (Stage 6).
   *
   * There is NO global/all-project aggregation any more: raw cross-conversation
   * prose is not an ambient producer (architecture §6 H, §27 invariant 5). An
   * absent project returns nothing rather than falling back to global recency.
   */
  getRecentMessages: (
    projectId: string | null | undefined,
    options?: { limit?: number }
  ) => SharedMessage[];
}

/**
 * Apply the ONE retention algorithm at the store boundary. The store is a
 * UI/cache mirror; this keeps it bounded and deterministic. SQLite
 * (`ai_conversations`) stays the durable owner and is untouched.
 */
function pruneConversations(
  conversations: Record<string, SharedConversation>,
  protectConversationId?: string
): Record<string, SharedConversation> {
  const { kept } = applyRetention(Object.values(conversations), {
    protectConversationId,
  });
  const next: Record<string, SharedConversation> = {};
  for (const convo of kept) next[convo.id] = convo;
  return next;
}

export const useAiConversationStore = create<AiConversationStore>()(
  persist(
    (set, get) => ({
      conversations: {},
      activeConversationId: null,
      sharedContext: {
        recentOperations: [],
      },

      getOrCreateConversation: (id, source, projectId, knowledgeBaseId) => {
        const state = get();
        if (state.conversations[id]) {
          return state.conversations[id];
        }

        const newConvo: SharedConversation = {
          id,
          title:
            source === 'notebook'
              ? 'Notebook Chat'
              : source === 'chat'
                ? 'Main Chat'
                : 'Project Chat',
          messages: [],
          projectId,
          knowledgeBaseId,
          lastActivity: Date.now(),
          source,
        };

        set((s) => ({
          conversations: pruneConversations({ ...s.conversations, [id]: newConvo }, id),
        }));

        return newConvo;
      },

      addMessage: (conversationId, message) => {
        set((s) => {
          const convo = s.conversations[conversationId];
          if (!convo) return s;

          const updated: Record<string, SharedConversation> = {
            ...s.conversations,
            [conversationId]: {
              ...convo,
              messages: [...convo.messages, message],
              lastActivity: Date.now(),
            },
          };
          // Bound growth at the write boundary; the active transcript keeps its
          // newest messages but is protected from whole-conversation deletion.
          return { conversations: pruneConversations(updated, conversationId) };
        });
      },

      setActiveConversation: (id) => {
        set({ activeConversationId: id });
      },

      updateSharedContext: (patch) => {
        set((s) => ({
          sharedContext: { ...s.sharedContext, ...patch },
        }));
      },

      recordOperation: (op) => {
        set((s) => {
          const recentOperations = [
            { ...op, ts: Date.now() },
            ...s.sharedContext.recentOperations,
          ].slice(0, 5); // Keep last 5

          return {
            sharedContext: { ...s.sharedContext, recentOperations },
          };
        });
      },

      clearConversation: (id) => {
        set((s) => {
          const { [id]: _, ...rest } = s.conversations;
          return { conversations: rest };
        });
      },

      clearAll: () => {
        set({ conversations: {}, activeConversationId: null });
      },

      getRecentMessages: (projectId, options) => {
        const state = get();
        return recentMessagesForProject(
          Object.values(state.conversations),
          projectId,
          options
        ) as SharedMessage[];
      },
    }),
    {
      name: 'gunnars-ai-conversations',
      version: 1,
      // Only persist conversations and sharedContext, not derived data
      partialize: (state) => ({
        conversations: state.conversations,
        sharedContext: state.sharedContext,
      }),
    }
  )
);
