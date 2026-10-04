/**
 * STAGE 6 — ASSERTION → ARTIFACT MANIFEST SOURCE (architecture §10).
 *
 * An assertion is a MANIFEST-SOURCE extension, not a `SourceClass`:
 *
 *   sourceType = 'assertion'          (additive `EvidenceSourceType` member)
 *   sourceId   = <assertion row id>   (the ASSERTION's identity, never the
 *                                      conversation/document it came from)
 *
 * The four Stage-5 axes are PRESERVED from the assertion row; the origin source
 * is carried SEPARATELY as provenance. The artifact therefore cites the promoted
 * assertion — not the original conversation — so a reader can tell that the
 * SELECTED source is the durable user claim.
 *
 * MANIFEST ELIGIBILITY (Correction 7, the Phase-3 trap):
 *   ORIGIN governs eligibility, NOT the preserved `sourceClass`. An ACTIVE,
 *   USER_PROMOTED assertion is eligible as `sourceType = 'assertion'` EVEN WHEN
 *   `sourceClass = conversation`, because promotion preserved the original
 *   semantics. Running it through `manifestEligibleForClass('conversation')`
 *   would wrongly exclude it — that ordinary rule still correctly excludes an
 *   UNPROMOTED conversation candidate.
 *
 *   A `user_manual` assertion is NOT artifact evidence merely because it is
 *   durable. Manual memory is durable context for the USER (architecture §11.2:
 *   "arbitrary text a person typed" fails closed), and there is no classified
 *   source behind it, so it can never enter an artifact's manifest. Promotion is
 *   the act that provides the classified source; only `user_promoted` rows have
 *   one. `MANUAL MEMORY ≠ MODEL MEMORY`, and `MANUAL PERSISTENCE ≠ ARTIFACT
 *   EVIDENCE`.
 */

import type { Currentness, EvidenceBasis, SourceClass } from '../evidence/types';
import type { ProjectMemoryAssertion } from './types';

export interface AssertionOriginTrace {
  sourceType: string | null;
  sourceId: string | null;
  revision: string | null;
  excerpt: string | null;
}

export interface AssertionArtifactSource {
  sourceType: 'assertion';
  /** The assertion row id — the selected source identity. */
  sourceId: string;
  label?: string;
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  currentness: Currentness;
  /** Origin kept separate from the semantics above. */
  origin: AssertionOriginTrace;
}

/**
 * Is this an assertion the artifact may cite right now?
 *
 * Default eligibility requires BOTH:
 *   • `status === 'active'`  — a retracted claim is not current memory; and
 *   • `origin === 'user_promoted'` — only a promotion carries the CLASSIFIED
 *     source an artifact may cite. A `user_manual` row is durable user context,
 *     never project evidence, however active it is.
 */
export function assertionManifestEligible(assertion: ProjectMemoryAssertion): boolean {
  return assertion.status === 'active' && assertion.origin === 'user_promoted';
}

/** The origin trace, kept apart from the preserved semantics. */
export function assertionOriginTrace(assertion: ProjectMemoryAssertion): AssertionOriginTrace {
  return {
    sourceType: assertion.originSourceType ?? null,
    sourceId: assertion.originSourceId ?? null,
    revision: assertion.originSourceRevision ?? null,
    excerpt: assertion.originExcerpt ?? null,
  };
}

/** Map one assertion to its artifact manifest source. Semantics preserved. */
export function assertionToArtifactSource(
  assertion: ProjectMemoryAssertion,
): AssertionArtifactSource {
  return {
    sourceType: 'assertion',
    sourceId: assertion.id,
    sourceClass: assertion.sourceClass,
    evidenceBasis: assertion.evidenceBasis,
    currentness: assertion.currentness,
    origin: assertionOriginTrace(assertion),
  };
}

export interface SelfOriginKey {
  sourceType: string;
  sourceId: string;
}

/**
 * Self-lineage guard (architecture §22): an assertion promoted FROM this same
 * artifact must not be cited back into it. Matching is exact on
 * `(originSourceType, originSourceId)` against the caller's own origins, so the
 * rule fails closed without needing to resolve a revision to its artifact.
 */
export function isAssertionSelfOrigin(
  assertion: ProjectMemoryAssertion,
  selfOrigins: readonly SelfOriginKey[],
): boolean {
  if (!assertion.originSourceType || !assertion.originSourceId) return false;
  return selfOrigins.some(
    (origin) =>
      origin.sourceType === assertion.originSourceType && origin.sourceId === assertion.originSourceId,
  );
}

export interface CollectAssertionSourcesOptions {
  /** Default false — a superseded row is history, not the current memory. */
  includeSuperseded?: boolean;
  /** Origins belonging to the artifact being generated (self-citation guard). */
  selfOrigins?: readonly SelfOriginKey[];
}

/**
 * The artifact-facing collection: active assertions only (retracted excluded),
 * superseded excluded unless asked, self-origin assertions excluded. Returns
 * manifest sources, never a raw model payload.
 */
export function collectAssertionSources(
  assertions: readonly ProjectMemoryAssertion[],
  options: CollectAssertionSourcesOptions = {},
): AssertionArtifactSource[] {
  const { includeSuperseded = false, selfOrigins = [] } = options;
  return assertions
    .filter((assertion) => assertionManifestEligible(assertion))
    .filter((assertion) => includeSuperseded || assertion.currentness !== 'superseded')
    .filter((assertion) => !isAssertionSelfOrigin(assertion, selfOrigins))
    .map(assertionToArtifactSource);
}
