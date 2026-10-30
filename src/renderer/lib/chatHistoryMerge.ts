/**
 * Merge a durable conversation read with the messages already on screen.
 *
 * Phase A's history effect refused a durable read whenever a Notebook bucket
 * already held content. That is correct while a turn is in flight and wrong the
 * moment a user SENDS before the FIRST load completes: the bucket is non-empty
 * only because of the new optimistic turn, so the older durable history was
 * discarded and stayed hidden until a remount.
 *
 * Phase B adds a second, independent problem the first merge could not see: the
 * durable answer is TRUNCATED (`1200` local / `2000` cloud chars + `…`) and a
 * claim correction is persisted as its own typed entry, while the live surface
 * holds the complete answer. Identity was `(role, content)`, so the truncated
 * durable copy and the full local copy both survived — one assistant turn
 * rendered twice.
 *
 * The rule is therefore identity first, content second, and content only where
 * the surrounding turn makes the match unambiguous:
 *
 *   - a stable `messageId` (see `conversationMessage.ts`) is the durable
 *     message's identity; a full local answer and its shortened durable copy
 *     share it, so they are ONE turn and the local (complete) copy wins. A
 *     message that HAS an id is never matched by text in either direction;
 *   - a durable `claim_correction` entry is represented by the local answer
 *     that carries the SAME correction id; only legacy copies without an id
 *     fall back to text containment inside the same user turn;
 *   - without an id on EITHER side (legacy rows), an exact `(role, content)`
 *     match is used, and only at the same position in an unbroken prefix. A
 *     greedy text search is what let an unrelated newer turn replace an older
 *     durable one whenever the two happened to contain identical text;
 *   - a truncated-prefix fallback runs only inside the SAME user turn, only
 *     when neither side has a stable id, and only when exactly one candidate
 *     exists — two answers sharing a prefix are never collapsed, and two
 *     genuinely identical turns keep distinct ids;
 *   - if the local bucket already holds the whole durable transcript, the local
 *     order is the complete transcript. A repeated trailing copy of the durable
 *     suffix is dropped ONLY when every message in the removed block carries a
 *     stable `messageId` that also appears in the retained block and the durable
 *     suffix. Legacy messages without ids are never removed on equal text: a
 *     duplicate is cosmetic, a deleted turn is lost content, so the ambiguity is
 *     resolved by keeping the message;
 *   - otherwise the durable list is the older history and only local messages
 *     it does not represent are newer. Durable first, newer last — never the
 *     reverse, so an active turn is preserved and older history is not hidden.
 *
 * This preserves an active turn, never replaces newer messages with older
 * durable history, and is idempotent: feeding the result back in yields the
 * same list.
 */

export interface MergeableMessage {
  role: string;
  content: string;
  /**
   * STAGE 6 (B2) — the stable identity of the durable message. Assigned once
   * when the message is created and propagated onto the live message by the
   * controller's turn metadata.
   */
  messageId?: string;
  /** Typed history semantics: `claim_correction` is its own durable entry. */
  kind?: string;
  /** App-owned metadata, including `turnMessageIds` on a live answer. */
  metadata?: Record<string, any>;
}

const TRUNCATION_MARKERS = ['... [content truncated]', '...[truncated]', '…', '...'];

function contentOf(message: MergeableMessage): string {
  return typeof message.content === 'string' ? message.content : '';
}

function idOf(message: MergeableMessage | null | undefined): string | undefined {
  const id = message?.messageId;
  return typeof id === 'string' && id.trim() ? id.trim() : undefined;
}

function turnMessageIdsOf(
  message: MergeableMessage
): { userMessageId?: string; assistantMessageId?: string; correctionMessageId?: string } {
  const raw = message.metadata?.turnMessageIds;
  if (!raw || typeof raw !== 'object') return {};
  return raw as { userMessageId?: string; assistantMessageId?: string; correctionMessageId?: string };
}

function correctionIdOf(message: MergeableMessage): string | undefined {
  const id = turnMessageIdsOf(message).correctionMessageId;
  return typeof id === 'string' && id.trim() ? id.trim() : undefined;
}

function hasClaimCorrection(message: MergeableMessage): boolean {
  return (
    typeof message.metadata?.claimCorrection === 'string' ||
    (message.metadata?.claimCorrection === true && message.kind === 'claim_correction')
  );
}

/** The operator turn a message belongs to: its nearest preceding user text. */
function precedingUserContent(
  messages: readonly MergeableMessage[],
  index: number
): string | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return contentOf(messages[i]);
  }
  return null;
}

/**
 * True when `durable` is the truncated representation of `local`: the durable
 * text ends with a known truncation marker and its remaining stem is a strict
 * prefix of the local text. A mere shared prefix is NOT enough.
 */
function isTruncationOf(durable: MergeableMessage, local: MergeableMessage): boolean {
  const durableText = contentOf(durable).trimEnd();
  const localText = contentOf(local);
  for (const marker of TRUNCATION_MARKERS) {
    if (durableText.length <= marker.length) continue;
    if (!durableText.endsWith(marker)) continue;
    const stem = durableText.slice(0, durableText.length - marker.length).trimEnd();
    return stem.length > 0 && localText.startsWith(stem) && localText.length > stem.length;
  }
  return false;
}

/**
 * True when `local` is the live answer that produced the durable correction:
 * it carries the correction (by id or in its own text) and starts with the
 * durable answer that was stored separately from it.
 *
 * Identity decides when either side has one: a durable correction id matches
 * only the live answer that declares that same correction id. Text containment
 * is a legacy fallback for two copies that BOTH lack an id.
 */
function localContainsCorrection(
  durableCorrection: MergeableMessage,
  local: MergeableMessage
): boolean {
  const correction = contentOf(durableCorrection).trim();
  if (!correction) return false;
  const localText = contentOf(local).trim();
  if (!localText.includes(correction)) return false;
  const durableId = idOf(durableCorrection);
  const localId = correctionIdOf(local);
  if (durableId || localId) return durableId === localId;
  return true;
}

/**
 * True when `local` is the live answer that preceded `durableAssistant`, and it
 * contains the correction which was persisted as a separate entry.
 */
function localAnswerCarriesCorrection(
  durableAssistant: MergeableMessage,
  local: MergeableMessage
): boolean {
  if (!hasClaimCorrection(local)) return false;
  const durableText = contentOf(durableAssistant).trim();
  if (!durableText) return false;
  return contentOf(local).trim().startsWith(durableText);
}

interface Reconciliation {
  matchByDurable: Map<number, number>;
  representedCorrections: Set<number>;
  consumedLocal: Set<number>;
}

function reconcile(
  history: readonly MergeableMessage[],
  local: readonly MergeableMessage[]
): Reconciliation {
  const matchByDurable = new Map<number, number>();
  const representedCorrections = new Set<number>();
  const consumedLocal = new Set<number>();

  // ── 1. Stable identity. This is the authoritative match: the live answer and
  // the durable (possibly truncated) row are the same message.
  const localById = new Map<string, number>();
  local.forEach((message, index) => {
    const id = idOf(message);
    if (id && !localById.has(id)) localById.set(id, index);
  });
  history.forEach((message, index) => {
    const id = idOf(message);
    if (!id) return;
    const localIndex = localById.get(id);
    if (localIndex === undefined || consumedLocal.has(localIndex)) return;
    if (local[localIndex].role !== message.role) return;
    matchByDurable.set(index, localIndex);
    consumedLocal.add(localIndex);
  });

  // ── 2. Exact role + content, for rows that predate stable ids. Identity is
  // authoritative: a message carrying an id is NEVER matched by text, and the
  // legacy fallback runs only at the SAME position in an unbroken prefix. A
  // greedy text search across the whole list is what let an unrelated newer
  // turn replace an older durable one when both contained identical text.
  let positionAligned = true;
  history.forEach((message, index) => {
    if (matchByDurable.has(index)) return; // identity already decided this one
    if (!positionAligned) return;
    if (idOf(message)) {
      // A stable durable id with no local partner leaves every later
      // positional relationship unproven.
      positionAligned = false;
      return;
    }
    const candidate = local[index];
    if (!candidate || consumedLocal.has(index)) {
      positionAligned = false;
      return;
    }
    if (idOf(candidate)) {
      // A stable local id is identity too: text may not attach it here.
      positionAligned = false;
      return;
    }
    if (candidate.role !== message.role || contentOf(candidate) !== contentOf(message)) {
      positionAligned = false;
      return;
    }
    matchByDurable.set(index, index);
    consumedLocal.add(index);
  });

  // ── 3. A durable correction that the live answer already carries. Identity
  // decides first: a correction WITH a stable id is represented only by the
  // live answer that declares the SAME correction id. Same-turn text
  // containment is the legacy path, and only when neither side has an id.
  history.forEach((message, index) => {
    if (message.kind !== 'claim_correction') return;
    const durableId = idOf(message);

    if (durableId) {
      for (let j = 0; j < local.length; j += 1) {
        const candidate = local[j];
        if (candidate.role !== 'assistant') continue;
        if (correctionIdOf(candidate) !== durableId) continue;
        if (!localContainsCorrection(message, candidate)) continue;
        representedCorrections.add(index);
        return;
      }
      return;
    }

    const turn = precedingUserContent(history, index);
    if (turn === null) return;
    let match = -1;
    for (let j = 0; j < local.length; j += 1) {
      const candidate = local[j];
      if (candidate.role !== 'assistant') continue;
      // A live message with a stable id is not a legacy duplicate: identity may
      // not be overridden by text in either direction.
      if (idOf(candidate)) continue;
      // A live copy with a stable correction id is not a legacy duplicate.
      if (correctionIdOf(candidate)) continue;
      if (precedingUserContent(local, j) !== turn) continue;
      if (!localContainsCorrection(message, candidate)) continue;
      if (match !== -1) {
        // More than one candidate: not unambiguous, so do not suppress it.
        match = -1;
        break;
      }
      match = j;
    }
    if (match !== -1) representedCorrections.add(index);
  });

  // ── 4. Turn-scoped truncation fallback, only when the ids are absent on both
  // sides. Exactly one candidate in the same user turn is required.
  history.forEach((message, index) => {
    if (matchByDurable.has(index) || representedCorrections.has(index)) return;
    if (message.role !== 'assistant' || message.kind === 'claim_correction') return;
    const turn = precedingUserContent(history, index);
    if (turn === null) return;
    const candidates: number[] = [];
    for (let j = 0; j < local.length; j += 1) {
      if (consumedLocal.has(j)) continue;
      const candidate = local[j];
      if (candidate.role !== 'assistant') continue;
      if (precedingUserContent(local, j) !== turn) continue;
      if (idOf(message) || idOf(candidate)) continue;
      if (!isTruncationOf(message, candidate) && !localAnswerCarriesCorrection(message, candidate)) {
        continue;
      }
      candidates.push(j);
    }
    if (candidates.length === 1) {
      matchByDurable.set(index, candidates[0]);
      consumedLocal.add(candidates[0]);
    }
  });

  return { matchByDurable, representedCorrections, consumedLocal };
}

/**
 * A remount can hand back the durable transcript plus a repeated trailing copy
 * of its own suffix. Drop that repeated tail ONLY where a stable `messageId`
 * PROVES it is a duplicate: every message in the removed block must carry an id,
 * and that same id must appear in the retained block immediately before it and
 * in the durable suffix. Equal `(role, content)` is not identity — two ID-less
 * messages with identical text are two legitimate messages, and removing one on
 * that basis made the merge non-idempotent (the next merge restored it) while
 * hiding real legacy content. A genuinely newer turn is never touched.
 */
function dropRepeatedDurableTail(
  local: readonly MergeableMessage[],
  history: readonly MergeableMessage[]
): MergeableMessage[] {
  const maxK = Math.min(history.length, Math.floor(local.length / 2));
  for (let k = maxK; k >= 1; k -= 1) {
    const start = local.length - k;
    if (start < k) continue;
    let verifiedByIdentity = true;
    for (let i = 0; i < k; i += 1) {
      const id = idOf(local[start + i]);
      if (
        !id ||
        idOf(history[history.length - k + i]) !== id ||
        idOf(local[start - k + i]) !== id
      ) {
        verifiedByIdentity = false;
        break;
      }
    }
    if (verifiedByIdentity) return [...local.slice(0, start)];
  }
  return [...local];
}

export function mergeHistoryWithLocal<T extends MergeableMessage>(
  history: readonly T[],
  local: readonly T[]
): T[] {
  if (local.length === 0) return [...history];
  if (history.length === 0) return [...local];

  const { matchByDurable, representedCorrections, consumedLocal } = reconcile(history, local);
  const allDurableRepresented = history.every(
    (_message, index) => matchByDurable.has(index) || representedCorrections.has(index)
  );

  if (allDurableRepresented) {
    // The local transcript already represents every durable message (often a
    // remount over a completed turn), so it owns the order and its complete
    // copy of each answer. Remove only a repeated trailing durable suffix.
    return dropRepeatedDurableTail(local, history) as T[];
  }

  // The durable list holds messages the local bucket does not (older history),
  // so it leads. A matched message is rendered from the LIVE copy when one
  // exists (the complete answer); local-only messages are the turn(s) that
  // arrived while the read was in flight.
  const result: T[] = [];
  history.forEach((message, index) => {
    if (representedCorrections.has(index)) return;
    const localIndex = matchByDurable.get(index);
    result.push((localIndex !== undefined ? local[localIndex] : message) as T);
  });
  local.forEach((message, index) => {
    if (consumedLocal.has(index)) return;
    result.push(message as T);
  });
  return result;
}
