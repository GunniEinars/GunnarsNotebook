/**
 * ATLAS RUNTIME STAGE 6 — PHASE 3 (B2): STABLE CONVERSATION MESSAGE IDENTITY.
 *
 * A durable promotion must name a source that CANNOT move. The Phase-3 defect
 * identified a conversation turn by `(conversationId, array index)` — but the
 * stored history array is mutable by construction: Phase 2 legitimately trims
 * it (`maxMessagesPerConversation`), drops characters (`maxCharsPerConversation`),
 * replaces it with a sliding window on compression, and the durable retention
 * sweep rewrites it. Index `N` today is a different message tomorrow, so an
 * assertion promoted "from turn 2" could, after a trim, cite a turn the user
 * never promoted.
 *
 * This module owns the ONE stable identity:
 *
 *   • `messageId` is assigned EXACTLY ONCE, when a message is created, and
 *     persisted inside the durable conversation JSON with every other field.
 *   • It survives save/reload, head trimming of earlier messages, and history
 *     compression while the message itself still exists.
 *   • It is never recomputed from array position.
 *   • It is unique within (at least) the conversation.
 *
 * LEGACY MESSAGES: a message stored before this field existed has no id. It is
 * never guessed from its current position. When it next passes through the
 * owning persistence boundary (`agentController.saveContext`, which is called
 * on every turn) it is assigned a stable id ONCE and persisted; until then a
 * promotion that names it resolves to nothing and fails closed.
 *
 * This module is pure and IO-free so the identity rules are unit-testable.
 */

/** Any message that can carry a durable identity. */
export interface IdentifiableMessage {
  messageId?: string;
  role?: string;
  content?: string;
}

const MESSAGE_ID_PREFIX = 'msg_';

/**
 * A fresh, stable, unique message id. Prefixed so a log line reads as what it
 * is. `crypto.randomUUID` is present in WebView2 and every supported Node; the
 * fallback keeps the helper usable in a stripped test environment.
 */
export function newConversationMessageId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `${MESSAGE_ID_PREFIX}${cryptoObj.randomUUID()}`;
  }
  return `${MESSAGE_ID_PREFIX}${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** A non-empty string id, or undefined. */
function idOf(message: IdentifiableMessage | null | undefined): string | undefined {
  const id = message?.messageId;
  return typeof id === 'string' && id.trim() ? id.trim() : undefined;
}

/**
 * Assign a stable id to every message that lacks one, IN PLACE, and return how
 * many were assigned. Called at the persistence boundary so a legacy message is
 * migrated exactly once. An existing id is never overwritten — that would break
 * every assertion that already points at it.
 */
export function stampMessageIds(messages: readonly IdentifiableMessage[]): number {
  let assigned = 0;
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    if (idOf(message)) continue;
    message.messageId = newConversationMessageId();
    assigned += 1;
  }
  return assigned;
}

/**
 * Find the ONE message carrying `messageId`. Returns `null` when absent, and
 * `null` (fail closed) when more than one message claims the same id — a
 * duplicate identity is corruption, not a coin flip.
 */
export function findMessageByStableId(
  messages: readonly IdentifiableMessage[],
  messageId: string | null | undefined,
): IdentifiableMessage | null {
  const wanted = typeof messageId === 'string' ? messageId.trim() : '';
  if (!wanted) return null;
  let found: IdentifiableMessage | null = null;
  for (const message of messages) {
    if (message && typeof message === 'object' && idOf(message) === wanted) {
      if (found) return null; // duplicate identity — refuse, never pick one
      found = message;
    }
  }
  return found;
}

/**
 * Normalise a source excerpt for an identity-consistency check: Unicode NFC,
 * case-folded, whitespace runs collapsed, trimmed. It is a comparison helper
 * only — the resolved message's OWN content stays canonical.
 */
export function normalizeAnchorText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Verify a model-supplied anchor against the RESOLVED message's canonical
 * content. The anchor is a consistency check, never the source of truth:
 *
 *   • an absent/blank anchor is not a failure (it is optional); and
 *   • a supplied anchor must be a NON-EMPTY normalized substring of the
 *     resolved content.
 *
 * A mismatch means the model is describing a different message than the id it
 * named, and the promotion must be refused.
 */
export function verifySourceAnchor(anchor: unknown, resolvedContent: unknown): boolean {
  const normalizedAnchor = normalizeAnchorText(anchor);
  if (!normalizedAnchor) return true;
  const normalizedContent = normalizeAnchorText(resolvedContent);
  return normalizedContent.includes(normalizedAnchor);
}
