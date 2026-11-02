/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2 (B1): durable SQLite conversation retention.
 *
 * `conversationRetention.ts` owns the ONE retention algorithm and
 * `useAiConversationStore` applies it to the localStorage MIRROR. That alone
 * bounds a cache, not the durable record: `ai_conversations` is what survives a
 * restart and what a backup reads, so an unbounded SQLite table is an unbounded
 * conversation store no matter how small the mirror is.
 *
 * This module is the durable half. It is an ORCHESTRATOR, not a second policy:
 *   • it maps `conversation_list` metadata into the SAME `RetainedConversation`
 *     shape `applyRetention` already takes;
 *   • it calls the SAME pure `applyRetention`;
 *   • it uses only the EXISTING commands (`conversation_list`,
 *     `conversation_delete`) — no new schema, no Rust change, no v41.
 *
 * P3 — it deliberately does NOT bound individual messages. That bound is a
 * model-context/renderer-cache budget, and applying it to `ai_conversations`
 * silently deleted the oldest messages from the user's own transcript. Whole
 * conversations are still pruned by age and the per-project count (rule
 * unchanged), so the store is bounded across conversations without ever
 * shortening one the user may still be reading.
 *
 * The active conversation is protected from whole-conversation deletion.
 *
 * It never produces summaries, assertions or memory records — it deletes
 * conversations, and nothing else.
 */
import {
  applyRetention,
  type ConversationRetentionPolicy,
  type RetainedConversation,
  type RetainedMessage,
} from './conversationRetention';
import { tauriAdapter } from './tauriAdapter';

/** Metadata `conversation_list` returns for one durable row. */
export interface DurableConversationMeta {
  id: string;
  projectId?: string | null;
  updatedAt: number;
}

/** A fully loaded durable conversation (metadata + messages). */
export interface DurableConversationRecord extends DurableConversationMeta {
  title?: string;
  messages: RetainedMessage[];
}

/**
 * The four operations the sweep needs. Kept as an interface so the retention
 * rule is testable against an in-memory durable store without IPC — the
 * production implementation rides the existing conversation commands.
 */
export interface ConversationRetentionIo {
  list(): Promise<DurableConversationMeta[]>;
  load(id: string): Promise<DurableConversationRecord | null>;
  remove(id: string): Promise<void>;
  save(record: DurableConversationRecord): Promise<void>;
}

export interface DurableSweepOptions {
  /** The active conversation must never be deleted WHOLE (bounds still apply). */
  protectConversationId?: string;
  /** Reference time for the age policy. Injectable so tests are deterministic. */
  now?: number;
  /** Override any policy axis (tests / future settings). */
  policy?: Partial<ConversationRetentionPolicy>;
}

export interface DurableSweepResult {
  /** Conversation ids removed whole. */
  deleted: string[];
}

/**
 * Apply the durable whole-conversation policy. Never throws for an individual
 * row: a failed delete is left for the next sweep so a single bad row cannot
 * abort retention for every other conversation.
 *
 * P3 — this NO LONGER trims individual messages. The 200-message / 200,000-char
 * array bound is a MODEL-CONTEXT and RENDERER-CACHE budget; applying it here
 * silently deleted the oldest messages from the user's own durable transcript
 * (200 messages, then 200,000 characters) on every ordinary save. The durable
 * row keeps every message it was given; the prompt is bounded at the point it
 * is built, and the localStorage mirror stays bounded by `applyRetention`.
 * Whole-conversation policy (age, then the per-project conversation cap) is
 * unchanged and still bounds growth across conversations — and the active
 * conversation is protected from whole deletion, as before.
 */
export async function sweepDurableConversations(
  io: ConversationRetentionIo,
  options: DurableSweepOptions = {}
): Promise<DurableSweepResult> {
  const result: DurableSweepResult = { deleted: [] };

  const metas = await io.list();
  if (!metas || metas.length === 0) return result;

  // Whole-conversation pruning, decided from metadata alone. `messages: []` is
  // deliberate — this pass only decides which CONVERSATIONS survive, so a row
  // that is about to be deleted is never loaded.
  const asConversations: RetainedConversation[] = metas.map((m) => ({
    id: m.id,
    projectId: m.projectId ?? undefined,
    lastActivity: Number(m.updatedAt) || 0,
    messages: [],
  }));

  const { droppedConversations } = applyRetention(asConversations, {
    now: options.now,
    policy: options.policy,
    protectConversationId: options.protectConversationId,
  });

  for (const id of droppedConversations) {
    try {
      await io.remove(id);
      result.deleted.push(id);
    } catch {
      // Left for the next sweep; a transient failure must not abort the rest.
    }
  }

  return result;
}

/**
 * Production IO over the EXISTING conversation commands. `ai:getConversation`
 * and `ai:clearConversation` take a bare id (the adapter wraps them); `save`
 * and `list` take/return the row shapes `conversation_save` / `conversation_list`
 * already use.
 */
export function createTauriConversationIo(): ConversationRetentionIo {
  return {
    async list() {
      const rows = await tauriAdapter.invoke<any[]>('ai:listConversations');
      if (!Array.isArray(rows)) return [];
      return rows
        .filter((r) => r && typeof r.id === 'string' && r.id.trim())
        .map((r) => ({
          id: r.id,
          projectId: typeof r.projectId === 'string' ? r.projectId : null,
          updatedAt: Number(r.updatedAt) || 0,
        }));
    },

    async load(id) {
      const row = await tauriAdapter.invoke<any>('ai:getConversation', id);
      if (!row || typeof row !== 'object') return null;
      return {
        id: typeof row.id === 'string' ? row.id : id,
        projectId: typeof row.projectId === 'string' ? row.projectId : null,
        title: typeof row.title === 'string' ? row.title : undefined,
        updatedAt: Number(row.updatedAt) || 0,
        messages: Array.isArray(row.messages) ? row.messages : [],
      };
    },

    async remove(id) {
      await tauriAdapter.invoke('ai:clearConversation', id);
    },

    async save(record) {
      await tauriAdapter.invoke('ai:saveConversation', {
        id: record.id,
        projectId: record.projectId ?? undefined,
        title: record.title,
        messages: record.messages,
      });
    },
  };
}
