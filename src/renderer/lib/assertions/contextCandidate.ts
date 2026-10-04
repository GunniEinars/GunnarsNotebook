/**
 * STAGE 6 — ASSERTION → CONTEXTCANDIDATE (architecture §15.2, Correction 1).
 *
 * A durable assertion enters a context bundle as `kind = 'durable_user_memory'`.
 * It is NOT a new `SourceClass` — "this came from the assertion table" is WHERE
 * it is stored, not WHAT relationship it has to the project. The candidate
 * therefore preserves the assertion row's own four Stage-5 axes, which were
 * themselves copied from the source candidate at promotion.
 *
 * Identity rules:
 *   • `id` and `sourceId` are the ASSERTION ROW ID. The conversation/document
 *     the claim was promoted from is provenance (`origin`), never identity —
 *     otherwise the artifact/context would cite the original source as if it
 *     had been directly selected.
 *   • The bundle's own dedupe key is the assertion's deterministic `dedupeKey`.
 *
 * This module only MAPS. Wiring assertions into the live chat/loop prompt is
 * Phase 7 (ContextBundle production cutover); nothing here changes a prompt.
 */

import type { ContextCandidate } from '../context/types';
import { assertionManifestEligible } from './artifactSource';
import type { ProjectMemoryAssertion } from './types';

/**
 * Map one assertion to a context candidate. `scope` is project/global; the four
 * axes are preserved exactly.
 */
export function assertionToContextCandidate(assertion: ProjectMemoryAssertion): ContextCandidate {
  return {
    id: assertion.id,
    kind: 'durable_user_memory',
    scope: assertion.scope,
    projectId: assertion.scope === 'project' ? assertion.projectId : null,
    sourceId: assertion.id,
    body: assertion.content,
    dedupeKey: assertion.dedupeKey,
    manifestEligible: assertionManifestEligible(assertion),
    provenance: {
      sourceClass: assertion.sourceClass,
      evidenceBasis: assertion.evidenceBasis,
      epistemic: assertion.epistemic,
      currentness: assertion.currentness,
    },
    origin: assertion.origin,
  };
}

/**
 * Map many assertions, dropping retracted ones by default (a retracted claim is
 * not current durable memory). Superseded rows are kept only when asked, and are
 * never preferred over their active replacement by the bundle's ordering.
 */
export function assertionsToContextCandidates(
  assertions: readonly ProjectMemoryAssertion[],
  options: { includeRetracted?: boolean; includeSuperseded?: boolean } = {},
): ContextCandidate[] {
  const { includeRetracted = false, includeSuperseded = false } = options;
  return assertions
    .filter((assertion) => includeRetracted || assertion.status === 'active')
    .filter((assertion) => includeSuperseded || assertion.currentness !== 'superseded')
    .map(assertionToContextCandidate);
}
