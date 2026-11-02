/**
 * ATLAS RUNTIME STAGE 6 — PHASE 3 (B2): STABLE CONVERSATION MESSAGE IDENTITY.
 *
 * A durable promotion must name a source that CANNOT move. The Phase-3 defect
 * identified a conversation turn by `(conversationId, array index)` — but the
 * stored history array is mutable by construction: it is appended to on every
 * turn, replaced by a clear, and the RENDERER MIRROR applies the 200-message /
 * 200,000-char budget. (P3 removed the durable per-message trim: the durable row
 * keeps every message. The array is still not a stable identity.) Index `N`
 * today is a different message tomorrow, so an assertion promoted "from turn 2"
 * could, after a clear, cite a turn the user never promoted.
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
 * The live in-memory transcript of ONE conversation identity.
 *
 * A surface registers this so the persistence boundary can give its messages
 * the SAME stable ids it just assigned to the durable rows. Without it, a
 * legacy row is stamped in SQLite while the mounted bucket still holds the
 * earlier id-less copy, and a remount (which reconciles by id) renders the one
 * logical turn twice.
 *
 * Deliberately keyed by the canonical `conversationStorageId`: a save for one
 * conversation can never stamp a message in another project's bucket.
 */
export interface LiveConversationTranscript {
  read: (conversationStorageId: string) => readonly IdentifiableMessage[];
  write: (conversationStorageId: string, messages: IdentifiableMessage[]) => void;
}

let liveTranscript: LiveConversationTranscript | null = null;

/** Register the ONE live transcript owner (the Notebook store in production). */
export function setLiveConversationTranscript(
  transcript: LiveConversationTranscript | null
): void {
  liveTranscript = transcript;
}

export interface AdoptedMessageIds<T> {
  messages: T[];
  adopted: number;
}

/**
 * Adopt stable ids assigned by ONE persistence operation onto the live messages
 * at the SAME POSITIONS.
 *
 * The persistence operation loaded this transcript through the owning
 * controller and stamped it in place; the live bucket holds the same ordered
 * transcript (possibly with newer optimistic messages appended). Correspondence
 * is therefore positional, never a text search:
 *
 *   • only a message that is ID-LESS locally may adopt an id;
 *   • the roles and contents at that exact position must be equal — the first
 *     divergence stops the walk, so a newer/truncated/edited copy is never
 *     stamped from a different message;
 *   • a local message that already carries a DIFFERENT id is a conflict and
 *     stops the walk — identity is never overwritten;
 *   • nothing is reordered, removed or merged.
 *
 * Returns `null` when no id can be adopted (the common case).
 */
export function adoptStampedMessageIds<T extends IdentifiableMessage>(
  local: readonly T[],
  persisted: readonly IdentifiableMessage[]
): AdoptedMessageIds<T> | null {
  const limit = Math.min(local.length, persisted.length);
  if (limit === 0) return null;
  let next: T[] | null = null;
  let adopted = 0;
  for (let i = 0; i < limit; i += 1) {
    const durable = persisted[i];
    const live = local[i];
    if (!live || !durable) break;
    if ((live.role ?? undefined) !== (durable.role ?? undefined)) break;
    if (String(live.content ?? '') !== String(durable.content ?? '')) break;
    const durableId = idOf(durable);
    const liveId = idOf(live);
    if (liveId) {
      // An existing identity is authoritative. The same id confirms the
      // alignment; a different id means the two lists have diverged.
      if (durableId && durableId !== liveId) break;
      continue;
    }
    if (!durableId) continue;
    if (!next) next = [...local];
    next[i] = { ...live, messageId: durableId };
    adopted += 1;
  }
  return next ? { messages: next, adopted } : null;
}

/**
 * Reflect the ids a persistence operation just assigned onto the registered
 * live transcript for the SAME conversation identity.
 *
 * Called at the persistence boundary (before the durable row becomes readable),
 * so a navigation/remount can never observe durable ids the in-memory bucket
 * does not already carry. Returns how many messages adopted an id.
 */
export function adoptPersistedMessageIds(
  conversationStorageId: string,
  persisted: readonly IdentifiableMessage[]
): number {
  if (!liveTranscript) return 0;
  const key = typeof conversationStorageId === 'string' ? conversationStorageId.trim() : '';
  if (!key || persisted.length === 0) return 0;
  const local = liveTranscript.read(key);
  if (local.length === 0) return 0;
  const result = adoptStampedMessageIds(local, persisted);
  if (!result) return 0;
  liveTranscript.write(key, result.messages);
  return result.adopted;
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
