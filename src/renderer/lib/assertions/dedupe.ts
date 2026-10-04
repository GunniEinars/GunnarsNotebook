/**
 * STAGE 6 — ASSERTION DEDUPE KEY.
 *
 * Deterministic, content/source-addressed, idempotent (architecture §17,
 * Correction 17). This is NOT semantic equivalence:
 *
 *   • No Jaccard, no cosine, no embeddings, no LLM ever decides whether two
 *     assertions are "the same". The key only answers "is this exact promotion
 *     identity already stored?".
 *   • A nullable source is represented by a STABLE SENTINEL, never an omitted
 *     field, so the key cannot drift when a value is absent.
 *
 * IDENTITY IS COLLISION-FREE BY CONSTRUCTION. The Phase-3 key ended in a
 * 32-bit FNV-1a digest of the normalized content, which is NOT an identity: two
 * different texts can (and demonstrably do) share a digest, so one could be
 * reported as "already remembered" when it had never been stored. Cryptographic
 * SHA-256 is not synchronously available to this path without adding a bespoke
 * implementation, so the canonical NORMALIZED CONTENT ITSELF is part of the
 * key — `different normalized content → different key` is then a property, not
 * a probability. The content is a bounded claim (≤ 2000 chars), so the key
 * stays a reasonable size for a small table's UNIQUE index.
 *
 * The key is the JSON encoding of the CANONICAL TUPLE, so a separator inside
 * any field can never shift a boundary and forge a collision.
 *
 * IMPORTANT: this Phase-3 branch has never shipped as v41, so no production row
 * uses an older key format. A v41 scratch/test row written before this change is
 * still READ safely (nothing re-derives a key on read); it simply will not match
 * a later promotion of the same content, which is acceptable for temporary data
 * and deliberately not worth a migration.
 */

import type { AssertionOrigin, AssertionScope } from './types';

/** The stable sentinel for a global assertion's project identity. */
export const GLOBAL_DEDUPE_SENTINEL = 'global';
/** The stable sentinel for a manual assertion's absent source type. */
export const MANUAL_DEDUPE_SENTINEL = 'manual';
/** The stable sentinel for an absent source id. */
export const NONE_DEDUPE_SENTINEL = 'none';

/**
 * Stated, tested normalization: NFC, lower-cased, whitespace runs collapsed,
 * trimmed. Not a similarity metric — two different strings stay different.
 */
export function normalizeAssertionContent(content: unknown): string {
  return String(content ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * The content half of the identity: the canonical normalized content itself.
 * Collision-free by construction — equal outputs mean equal normalized content.
 */
export function assertionContentIdentity(content: unknown): string {
  return normalizeAssertionContent(content);
}

export interface AssertionDedupeInput {
  scope: AssertionScope;
  projectId?: string | null;
  origin: AssertionOrigin;
  originSourceType?: string | null;
  originSourceId?: string | null;
  content: string;
}

/**
 * The deterministic identity of one assertion. Stable under field absence, and
 * collision-free: the canonical tuple is JSON-encoded so the full normalized
 * content participates in the identity.
 */
export function assertionDedupeKey(input: AssertionDedupeInput): string {
  const identity =
    input.scope === 'global'
      ? GLOBAL_DEDUPE_SENTINEL
      : String(input.projectId ?? '').trim() || NONE_DEDUPE_SENTINEL;
  const sourceType = String(input.originSourceType ?? '').trim() || MANUAL_DEDUPE_SENTINEL;
  const sourceId = String(input.originSourceId ?? '').trim() || NONE_DEDUPE_SENTINEL;
  return JSON.stringify([
    input.scope,
    identity,
    input.origin,
    sourceType,
    sourceId,
    assertionContentIdentity(input.content),
  ]);
}
