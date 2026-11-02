/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2: bounded, deterministic conversation retention.
 *
 * FROZEN CONTRACT (architecture §27, Correction 14):
 *   Bounded retention is an architectural requirement; the numeric values below
 *   are TUNABLE PRODUCT POLICY DEFAULTS, not architectural truth. The safety
 *   invariants are not tunable away:
 *     1. project-scoped retrieval — conversation continuity never crosses projects
 *     2. hard bounded growth — a ceiling per axis
 *     3. deterministic pruning — the oldest/lowest-priority material is dropped
 *        by a stated, tested rule
 *     4. raw conversation prose never becomes project memory (no summaries,
 *        assertions or memory records are produced here)
 *     5. no global recent-conversation injection
 *
 * OWNER: this module is the ONE retention algorithm. Both the localStorage
 * conversation store (`useAiConversationStore`) and any future SQLite-side
 * caller apply the SAME pure function — there is never a second algorithm with
 * different semantics. The store is a UI/cache mirror; SQLite
 * (`ai_conversations`) remains the durable record and is unchanged by Phase 2
 * (no schema migration, no Rust change).
 *
 * Pure by design — no IPC, no store, no clock except an injectable `now` — so
 * pruning is fully deterministic and unit-testable: identical input yields
 * identical retained state.
 */

/** Milliseconds per day, named so the age policy reads as days. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RetainedMessage {
  role?: string;
  content: string;
  timestamp?: number;
  /**
   * STAGE 6 (B2) — the stable message identity. Optional only because legacy
   * rows predate it; the retention algorithm preserves every other field by
   * slicing, so an id can never be lost while its message survives.
   */
  messageId?: string;
}

export interface RetainedConversation {
  id: string;
  projectId?: string;
  lastActivity: number;
  messages: RetainedMessage[];
}

export interface ConversationRetentionPolicy {
  /** Drop whole conversations with no activity within this many days. */
  maxAgeDays: number;
  /** Keep at most this many conversations per project (newest by lastActivity). */
  maxConversationsPerProject: number;
  /** Keep at most this many messages per conversation (newest first). */
  maxMessagesPerConversation: number;
  /**
   * A bounded TARGET for message-content characters per conversation — NOT a
   * strict hard cap. The single newest message is atomic: it is always kept,
   * even when that one message alone exceeds this value, so an over-long
   * provider reply can never empty the transcript (see `boundMessages`).
   * This is a WHOLE-MESSAGE eviction rule: a completed assistant answer is
   * stored in full (P2) and is never shortened, but once the conversation
   * exceeds this total the OLDEST messages are dropped. `updateContext` no
   * longer per-message truncates the assistant answer; the model-context bound
   * lives at the prompt boundary (`atlasRuntime/historySemantics.ts`).
   */
  maxCharsPerConversation: number;
}

/**
 * TUNABLE PRODUCT POLICY DEFAULTS. Changing these is a product decision, not an
 * architectural one — but the pruning RULE below is architectural and must not
 * change. Tests assert the bounding BEHAVIOUR, not these literals; a simple
 * freeze test pins them so they cannot drift silently.
 */
export const CONVERSATION_RETENTION: ConversationRetentionPolicy = {
  maxAgeDays: 90,
  maxConversationsPerProject: 20,
  maxMessagesPerConversation: 200,
  maxCharsPerConversation: 200_000,
};

export interface RetentionOptions {
  /** Reference time for the age policy. Injectable so tests are deterministic. */
  now?: number;
  /**
   * A conversation that must never be deleted WHOLE (the active transcript).
   * Its per-message/per-char hard bounds are still enforced.
   */
  protectConversationId?: string;
  /** Override any policy axis (used by tests and future settings). */
  policy?: Partial<ConversationRetentionPolicy>;
}

export interface RetentionResult<T extends RetainedConversation> {
  /** The retained conversations, in the input's own order. */
  kept: T[];
  /** Ids of conversations removed whole (age or per-project cap). */
  droppedConversations: string[];
  /** Conversation id → number of messages trimmed (message or char cap). */
  droppedMessages: Record<string, number>;
}

/** A non-positive bound disables that axis (never silently wipes everything). */
function axisEnabled(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Deterministic total order: newest activity first, then id ascending so a tie
 * on `lastActivity` can never reorder between runs.
 */
function byRecencyThenId(a: RetainedConversation, b: RetainedConversation): number {
  if (b.lastActivity !== a.lastActivity) return b.lastActivity - a.lastActivity;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Enforce the per-conversation message cap and char cap, oldest-first.
 *
 * Message cap: keep the newest N.
 * Char cap: from the message-capped list, drop the OLDEST messages until the
 * total content length fits. The newest message is atomic and always kept, so a
 * single over-long message cannot empty the transcript — `maxChars` is a
 * bounded TARGET, not a strict hard cap (M1).
 *
 * Generic over the element type so the SAME algorithm trims both the pure
 * `RetainedMessage` shape and the richer `AgentContext.history` entries — a
 * slice preserves every other field (`kind`, `agentName`, `metadata`) exactly.
 */
function boundMessages<T extends { content?: string }>(
  messages: readonly T[],
  maxMessages: number,
  maxChars: number
): { messages: T[]; dropped: number } {
  let working = [...messages];

  if (axisEnabled(maxMessages) && working.length > maxMessages) {
    working = working.slice(working.length - maxMessages);
  }

  if (axisEnabled(maxChars)) {
    let total = 0;
    for (const m of working) total += String(m.content ?? '').length;
    let start = 0;
    while (start < working.length - 1 && total > maxChars) {
      total -= String(working[start].content ?? '').length;
      start += 1;
    }
    if (start > 0) working = working.slice(start);
  }

  return { messages: working, dropped: messages.length - working.length };
}

/**
 * Trim ONE conversation's messages to the policy bounds, using the SAME
 * algorithm as `applyRetention` (there is only ever one). This is the RENDERER
 * MIRROR / model-projection bound — the localStorage cache stays small while
 * `ai_conversations` keeps every durable message (P3). Returns the bounded
 * messages and how many were dropped.
 */
export function trimConversationMessages<T extends { content?: string }>(
  messages: readonly T[],
  policy: Partial<ConversationRetentionPolicy> = {}
): { messages: T[]; dropped: number } {
  const merged: ConversationRetentionPolicy = { ...CONVERSATION_RETENTION, ...policy };
  return boundMessages(
    messages,
    merged.maxMessagesPerConversation,
    merged.maxCharsPerConversation
  );
}

/**
 * Apply the retention rule. Purely functional: the input array is not mutated.
 *
 * Order of operations (stated so it is testable, architecture §27):
 *   1. drop conversations older than the age policy (protect the active one)
 *   2. per project, keep the newest `maxConversationsPerProject` by lastActivity
 *   3. per conversation, enforce the message cap (oldest dropped)
 *   4. per conversation, enforce the char cap (oldest dropped)
 */
export function applyRetention<T extends RetainedConversation>(
  conversations: readonly T[],
  options: RetentionOptions = {}
): RetentionResult<T> {
  const policy: ConversationRetentionPolicy = {
    ...CONVERSATION_RETENTION,
    ...(options.policy ?? {}),
  };
  const now = options.now ?? Date.now();
  const protect = options.protectConversationId;
  const cutoff = now - policy.maxAgeDays * MS_PER_DAY;

  const droppedConversations: string[] = [];

  // 1. Age.
  const ageKept = conversations.filter((c) => {
    if (protect && c.id === protect) return true;
    if (axisEnabled(policy.maxAgeDays) && c.lastActivity < cutoff) {
      droppedConversations.push(c.id);
      return false;
    }
    return true;
  });

  // 2. Per-project conversation cap (grouped by project, so one project's
  //    recency never selects another project's rows out).
  let capped: T[] = ageKept;
  if (axisEnabled(policy.maxConversationsPerProject)) {
    const cap = policy.maxConversationsPerProject;
    const groups = new Map<string, T[]>();
    for (const c of ageKept) {
      const key = c.projectId ?? '__no_project__';
      const bucket = groups.get(key);
      if (bucket) bucket.push(c);
      else groups.set(key, [c]);
    }
    const keep = new Set<string>();
    for (const bucket of groups.values()) {
      const ordered = [...bucket].sort(byRecencyThenId);
      ordered.forEach((c, index) => {
        if (index < cap || (protect && c.id === protect)) keep.add(c.id);
        else droppedConversations.push(c.id);
      });
    }
    capped = ageKept.filter((c) => keep.has(c.id));
  }

  // 3 + 4. Per-conversation bounds. These bound the RENDERER MIRROR (a cache);
  // they are NOT applied to `ai_conversations`, whose durable rows keep every
  // message (P3). A model prompt is bounded separately at the point it is built.
  const droppedMessages: Record<string, number> = {};
  const kept = capped.map((c) => {
    const { messages, dropped } = trimConversationMessages(c.messages, policy);
    if (dropped > 0) droppedMessages[c.id] = dropped;
    return dropped > 0 ? { ...c, messages } : c;
  });

  return { kept, droppedConversations, droppedMessages };
}

/**
 * Project-scoped retrieval of recent messages — the ONLY conversation-continuity
 * read. Rules (architecture §27 invariant 1 and 5):
 *
 *   • an active project returns SAME-PROJECT conversations only;
 *   • no project (`null`/`undefined`/`''`) returns NOTHING — there is no global
 *     all-project fallback;
 *   • there is no cross-project recency fallback.
 *
 * The result is chronological (oldest → newest) and bounded by `limit`, taking
 * the newest messages of the newest same-project conversations. Deterministic:
 * conversations are ordered by `lastActivity` desc then id asc.
 */
export function recentMessagesForProject(
  conversations: readonly RetainedConversation[],
  projectId: string | null | undefined,
  options: { limit?: number } = {}
): RetainedMessage[] {
  const project = projectId ?? '';
  if (!project) return [];
  const limit = options.limit ?? 20;
  if (!Number.isFinite(limit) || limit <= 0) return [];

  const sameProject = conversations
    .filter((c) => c.projectId === project)
    .sort(byRecencyThenId);

  const newestFirst: RetainedMessage[] = [];
  for (const convo of sameProject) {
    for (let i = convo.messages.length - 1; i >= 0 && newestFirst.length < limit; i--) {
      newestFirst.push(convo.messages[i]);
    }
    if (newestFirst.length >= limit) break;
  }

  return newestFirst.reverse();
}
