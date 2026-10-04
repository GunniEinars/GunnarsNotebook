/**
 * ATLAS RUNTIME STAGE 6 — DETERMINISTIC CONTEXT-CANDIDATE DEDUPLICATION.
 *
 * Dedupe is IDENTITY-based and deterministic (§17, Correction 17). It is
 * **not** semantic equivalence:
 *
 *   • No Jaccard, no cosine, no embeddings, no LLM comparison ever decides
 *     whether two candidates are "the same".
 *   • Two textually similar candidates with DIFFERENT identities stay separate.
 *   • Two textually different candidates with the SAME identity collapse.
 *
 * A producer SHOULD supply `dedupeKey` — the content/source-addressed key of
 * §17 (`hash(scope, project/global identity, origin, origin source, normalized
 * content hash)`). When it does not, a STRUCTURAL fallback is derived from the
 * candidate's identity fields. The fallback never reads the body, so it cannot
 * become a similarity metric by accident.
 *
 * Winner rule: the candidate with the higher kind priority wins; then the
 * higher candidate `priority`; then the lexicographically smaller `id`. That is
 * "earlier/higher-priority wins with a deterministic tie-break by id", and it
 * is independent of input order.
 */

import { KIND_PRIORITY } from './profiles';
import type { ContextCandidate } from './types';

function nonEmpty(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The structural fallback identity. Deliberately derived from KIND + SCOPE +
 * PROJECT + CONVERSATION + SOURCE only — never from `body`.
 */
export function fallbackDedupeKey(candidate: ContextCandidate): string {
  return [
    candidate.kind,
    candidate.scope,
    nonEmpty(candidate.projectId) ?? '-',
    nonEmpty(candidate.conversationId) ?? '-',
    nonEmpty(candidate.sourceId) ?? candidate.id,
  ].join('|');
}

/** The identity used for dedupe: the explicit key when present, else the fallback. */
export function candidateDedupeKey(candidate: ContextCandidate): string {
  return nonEmpty(candidate.dedupeKey) ?? fallbackDedupeKey(candidate);
}

/**
 * The total order: higher kind priority, then higher explicit priority, then
 * smaller id. Deterministic and total for distinct ids.
 */
export function compareCandidates(a: ContextCandidate, b: ContextCandidate): number {
  const byKind = (KIND_PRIORITY[b.kind] ?? 0) - (KIND_PRIORITY[a.kind] ?? 0);
  if (byKind !== 0) return byKind;
  const byPriority = (b.priority ?? 0) - (a.priority ?? 0);
  if (byPriority !== 0) return byPriority;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/** Deterministic ordering used for both dedupe precedence and the final render. */
export function orderCandidates(candidates: readonly ContextCandidate[]): ContextCandidate[] {
  return [...candidates].sort(compareCandidates);
}

export interface DedupeResult {
  /** One winner per identity, in deterministic precedence order. */
  kept: ContextCandidate[];
  /** The candidates that collapsed into a kept winner. */
  collapsed: ContextCandidate[];
}

/**
 * Collapse candidates that share an identity, keeping the deterministic winner.
 * Duplicate ids are resolved by the precedence comparator, never by input order.
 */
export function dedupeCandidates(candidates: readonly ContextCandidate[]): DedupeResult {
  const ordered = orderCandidates(candidates);
  const seen = new Set<string>();
  const kept: ContextCandidate[] = [];
  const collapsed: ContextCandidate[] = [];
  for (const candidate of ordered) {
    const key = candidateDedupeKey(candidate);
    if (seen.has(key)) {
      collapsed.push(candidate);
      continue;
    }
    seen.add(key);
    kept.push(candidate);
  }
  return { kept, collapsed };
}
