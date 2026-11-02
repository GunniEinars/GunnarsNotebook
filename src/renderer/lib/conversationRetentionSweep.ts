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
 * silently deleted the oldest messages from the user's own transcript.
 *
 * CONTROLLED INTERNAL RELEASE POLICY (v3.79.38-rc.1): automatic
 * whole-conversation pruning is DISABLED for ordinary chat persistence. The
 * reviewed orchestrator below (`sweepDurableConversations`) is retained for
 * explicit maintenance and its pure policy tests, but the production save path
 * goes through `maybeSweepDurableConversations`, which consults
 * `AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED` and performs NO list/delete
 * call while that flag is false. Explicit Clear Chat and deliberate
 * conversation deletion are unaffected: they never come through this module.
 *
 * This is a release-policy switch, not a new retention subsystem: there is no
 * schema migration, no archive service, and no second algorithm.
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
 *
 * v3.79.38-rc.1 — this orchestrator is NOT called automatically from the
 * production save path. Whole-conversation pruning by age / per-project count
 * is an explicit maintenance decision. `maybeSweepDurableConversations` is the
 * guarded entry point the controller uses.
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
 * v3.79.38-rc.1 CONTROLLED INTERNAL RELEASE POLICY.
 *
 * `false` means an ordinary chat save NEVER deletes a whole conversation. It
 * does not mean conversations are preserved for ever: explicit Clear Chat,
 * deliberate deletion, backup/restore, database corruption and filesystem
 * limits are separate concerns. The durable rows are simply no longer pruned by
 * an age or per-project-count rule as a side effect of saving a turn.
 *
 * This is deliberately a single explicit constant, not a setting: turning
 * automatic destructive pruning back on must be a reviewed code decision, and
 * the regression suite asserts the production save path does not bypass it.
 */
export const AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED = false;

/**
 * The guarded entry point for the PRODUCTION save path.
 *
 * While `AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED` is false this returns
 * without even listing the store — no IPC, no decision, no deletion. The
 * reviewed orchestrator `sweepDurableConversations` remains available for an
 * explicit maintenance action and for its pure policy tests.
 */
export async function maybeSweepDurableConversations(
  io: ConversationRetentionIo,
  options: DurableSweepOptions = {}
): Promise<DurableSweepResult> {
  if (!AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED) {
    return { deleted: [] };
  }
  return sweepDurableConversations(io, options);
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
