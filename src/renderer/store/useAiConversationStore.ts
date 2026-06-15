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

export interface SharedMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  model?: string;
  toolCalls?: Array<{ name: string; args: Record<string, any> }>;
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

  /** Get messages from the most recent conversation (cross-context continuity) */
  getRecentMessages: (limit?: number) => SharedMessage[];

  /** Get the current shared context summary for AI prompts */
  getContextSummary: () => string;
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
          conversations: { ...s.conversations, [id]: newConvo },
        }));

        return newConvo;
      },

      addMessage: (conversationId, message) => {
        set((s) => {
          const convo = s.conversations[conversationId];
          if (!convo) return s;

          return {
            conversations: {
              ...s.conversations,
              [conversationId]: {
                ...convo,
                messages: [...convo.messages, message],
                lastActivity: Date.now(),
              },
            },
          };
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

      getRecentMessages: (limit = 5) => {
        const state = get();
        const allConvos = Object.values(state.conversations);
        const sortedConvos = allConvos.sort((a, b) => b.lastActivity - a.lastActivity);

        const messages: SharedMessage[] = [];
        for (const convo of sortedConvos) {
          const recentMsgs = convo.messages.slice(-limit);
          messages.push(
            ...recentMsgs.map((m) => ({
              ...m,
              content: `[${convo.source}] ${m.content}`,
            }))
          );
          if (messages.length >= limit) break;
        }

        return messages.slice(0, limit);
      },

      getContextSummary: () => {
        const state = get();
        const ctx = state.sharedContext;
        const lines: string[] = [];

        if (ctx.projectId) {
          lines.push(`Active project: ${ctx.projectId}`);
        }
        if (ctx.knowledgeBaseId) {
          lines.push(`Active notebook: ${ctx.knowledgeBaseId}`);
        }

        if (ctx.recentOperations.length > 0) {
          lines.push('Recent AI actions:');
          ctx.recentOperations.forEach((op) => {
            lines.push(
              `  - ${op.action} ${op.entityType || 'item'}${op.entityName ? ` "${op.entityName}"` : ''}`
            );
          });
        }

        return lines.join('\n');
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
