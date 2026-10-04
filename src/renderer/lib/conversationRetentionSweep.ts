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
 *   • it calls the SAME pure `applyRetention` / `trimConversationMessages`;
 *   • it uses only the EXISTING commands (`conversation_list`,
 *     `conversation_load`, `conversation_save`, `conversation_delete`) — no new
 *     schema, no Rust change, no v41.
 *
 * Ordering (identical logical outcome to the mirror):
 *   1. whole-conversation pruning is decided from metadata alone — age, then the
 *      PER-PROJECT conversation cap (applyRetention groups by project, so one
 *      project's volume can never evict another's rows);
 *   2. each survivor is loaded and its message array trimmed to the message /
 *      char bounds; a survivor is written back ONLY when something was dropped,
 *      so the durable row always reflects the bounded form.
 *
 * The active conversation is protected from whole-conversation deletion but
 * still obeys its per-message / per-char bounds (the caller trims it before its
 * own save; the sweep trims any survivor that arrived over-limit).
 *
 * It never produces summaries, assertions or memory records — it deletes and
 * re-saves conversations, and nothing else.
 */
import {
  applyRetention,
  trimConversationMessages,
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
  /** Conversation ids whose trimmed messages were written back. */
  resaved: string[];
}

/**
 * Apply the ONE retention rule to the durable store. Never throws for an
 * individual row: a failed delete/save is left for the next sweep so a single
 * bad row cannot abort retention for every other conversation.
 */
export async function sweepDurableConversations(
  io: ConversationRetentionIo,
  options: DurableSweepOptions = {}
): Promise<DurableSweepResult> {
  const result: DurableSweepResult = { deleted: [], resaved: [] };

  const metas = await io.list();
  if (!metas || metas.length === 0) return result;

  // 1. Whole-conversation pruning, decided from metadata alone. `messages: []`
  //    is deliberate — this pass only decides which CONVERSATIONS survive; the
  //    per-message bounds run in pass 2 on the survivors, so we never load a
  //    row we are about to delete.
  const asConversations: RetainedConversation[] = metas.map((m) => ({
    id: m.id,
    projectId: m.projectId ?? undefined,
    lastActivity: Number(m.updatedAt) || 0,
    messages: [],
  }));

  const { kept, droppedConversations } = applyRetention(asConversations, {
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

  // 2. Per-conversation message / char bounds on the survivors, persisted back
  //    so the durable row can never be larger than the mirror. `dropped === 0`
  //    (the common case) writes nothing.
  for (const survivor of kept) {
    try {
      const record = await io.load(survivor.id);
      if (!record) continue; // removed between list and load
      const { messages, dropped } = trimConversationMessages(
        record.messages,
        options.policy
      );
      if (dropped <= 0) continue;
      await io.save({ ...record, messages });
      result.resaved.push(record.id);
    } catch {
      // Left for the next sweep.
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
