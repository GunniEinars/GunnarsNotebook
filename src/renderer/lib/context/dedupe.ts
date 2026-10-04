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
 * higher candidate `priority`; then the lexicographically smaller `id`; then a
 * further sequence of structural tie-breaks. The order is TOTAL: two candidates
 * that differ in ANY field are ordered deterministically, so a permutation of
 * the input can never change the winner (§17, Correction 17). Without the extra
 * tie-breaks two candidates sharing an id/kind/priority would compare equal and
 * the JS stable sort would fall back to input order, which the contract forbids.
 */

import { KIND_PRIORITY } from './profiles';
import type { ContextCandidate } from './types';

function nonEmpty(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Lexicographic comparison of two strings, total and independent of locale. */
function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Compare optional strings, treating a missing value as the empty string. */
function compareOptionalStrings(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  return compareStrings(a ?? '', b ?? '');
}

/**
 * The remaining structural fields, used only when every earlier tie-break is
 * equal. This keeps the comparator TOTAL for two candidates that differ at all:
 * a permutation of the input cannot change which one is kept or where it sorts.
 * Only stable, already-present fields are read — never a timestamp, never
 * randomness, never insertion order.
 */
function structuralTieBreak(candidate: ContextCandidate): string {
  const provenance = candidate.provenance;
  return [
    candidate.scope,
    candidate.projectId ?? '',
    candidate.conversationId ?? '',
    candidate.sourceRevision ?? '',
    candidate.origin ?? '',
    candidate.relation ?? '',
    candidate.modelGenerated ? '1' : '0',
    candidate.manifestEligible ? '1' : '0',
    provenance.sourceClass,
    provenance.evidenceBasis,
    provenance.epistemic,
    provenance.currentness ?? '',
  ].join('\u0000');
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
 * smaller id, then deterministic structural tie-breaks. Total for any two
 * candidates that differ in at least one compared field.
 */
export function compareCandidates(a: ContextCandidate, b: ContextCandidate): number {
  const byKind = (KIND_PRIORITY[b.kind] ?? 0) - (KIND_PRIORITY[a.kind] ?? 0);
  if (byKind !== 0) return byKind;
  const byPriority = (b.priority ?? 0) - (a.priority ?? 0);
  if (byPriority !== 0) return byPriority;
  const byId = compareStrings(a.id, b.id);
  if (byId !== 0) return byId;
  // Two candidates may share an id, kind and priority but differ in body or
  // metadata. Resolve the conflict deterministically instead of depending on
  // the caller's insertion order.
  const byDedupeKey = compareStrings(candidateDedupeKey(a), candidateDedupeKey(b));
  if (byDedupeKey !== 0) return byDedupeKey;
  const bySourceId = compareOptionalStrings(a.sourceId, b.sourceId);
  if (bySourceId !== 0) return bySourceId;
  const byBody = compareStrings(a.body, b.body);
  if (byBody !== 0) return byBody;
  return compareStrings(structuralTieBreak(a), structuralTieBreak(b));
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
