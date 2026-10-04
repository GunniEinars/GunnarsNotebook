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
 * The formula mirrors the frozen contract:
 *
 *   dedupe_key = join('|',
 *     scope,
 *     project_id | GLOBAL_SENTINEL,
 *     origin,
 *     origin_source_type | 'manual',
 *     origin_source_id   | 'none',
 *     normalized_content_hash(content))
 *
 * The hash is a stated FNV-1a over a stated normalization (Unicode NFC,
 * case-fold, whitespace collapse). The DB's UNIQUE constraint is the final
 * guard; the same key maps to ONE row.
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
 * FNV-1a (32-bit) over the normalized content's UTF-16 code units, as 8 hex
 * chars. Deterministic across runs and platforms; no crypto requirement — this
 * is an identity fragment, not a security boundary.
 */
export function assertionContentHash(content: unknown): string {
  const text = normalizeAssertionContent(content);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    // Math.imul keeps the multiply in 32-bit and identical on every engine.
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export interface AssertionDedupeInput {
  scope: AssertionScope;
  projectId?: string | null;
  origin: AssertionOrigin;
  originSourceType?: string | null;
  originSourceId?: string | null;
  content: string;
}

/** The deterministic identity of one assertion. Stable under field absence. */
export function assertionDedupeKey(input: AssertionDedupeInput): string {
  const identity =
    input.scope === 'global'
      ? GLOBAL_DEDUPE_SENTINEL
      : String(input.projectId ?? '').trim() || NONE_DEDUPE_SENTINEL;
  const sourceType = String(input.originSourceType ?? '').trim() || MANUAL_DEDUPE_SENTINEL;
  const sourceId = String(input.originSourceId ?? '').trim() || NONE_DEDUPE_SENTINEL;
  return [
    input.scope,
    identity,
    input.origin,
    sourceType,
    sourceId,
    assertionContentHash(input.content),
  ].join('|');
}
