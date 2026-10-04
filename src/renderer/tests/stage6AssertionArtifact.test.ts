/**
 * ATLAS RUNTIME STAGE 6 — PHASE 3: ASSERTION ARTIFACT-MANIFEST CONTRACT.
 *
 * The Phase-3 trap (§10, Correction 7): ordinary turn-scoped conversation is NOT
 * Artifact-manifest eligible, but a DURABLE PROMOTED ASSERTION may preserve
 * `sourceClass = conversation` and STILL be eligible, because ASSERTION
 * IDENTITY — not the preserved source class — governs eligibility.
 *
 * A promoted assertion is cited by:
 *   sourceType = 'assertion'
 *   sourceId   = <assertion row id>
 * with its four Stage-5 axes PRESERVED and its origin source carried separately.
 */

import { describe, it, expect } from 'vitest';
import { manifestEligibleForClass } from '../lib/evidence/vocabulary';
import {
  assertionManifestEligible,
  assertionToArtifactSource,
  collectAssertionSources,
} from '../lib/assertions/artifactSource';
import { assertionToContextCandidate, assertionsToContextCandidates } from '../lib/assertions/contextCandidate';
import type { ProjectMemoryAssertion } from '../lib/assertions/types';

function assertion(over: Partial<ProjectMemoryAssertion> = {}): ProjectMemoryAssertion {
  return {
    id: 'asm-1',
    scope: 'project',
    projectId: 'p1',
    content: 'All four V02 openings are new.',
    origin: 'user_promoted',
    sourceClass: 'conversation',
    evidenceBasis: 'user_confirmation',
    epistemic: 'confirmed',
    currentness: 'unknown',
    status: 'active',
    replacesId: null,
    dedupeKey: 'k',
    originSourceType: 'conversation',
    originSourceId: 'conv-1',
    originSourceRevision: '3',
    originExcerpt: 'All four V02 openings are new.',
    promotedAt: 10,
    createdAt: 10,
    updatedAt: 10,
    ...over,
  };
}

describe('Stage 6 — an active promoted assertion is an artifact source (§10)', () => {
  it('enters the collection as sourceType = assertion (36)', () => {
    const sources = collectAssertionSources([assertion()]);
    expect(sources).toHaveLength(1);
    expect(sources[0].sourceType).toBe('assertion');
  });

  it('uses the ASSERTION ROW ID as sourceId, never the origin source id (37, 38)', () => {
    const source = assertionToArtifactSource(assertion({ id: 'asm-42', originSourceId: 'conv-99' }));
    expect(source.sourceId).toBe('asm-42');
    expect(source.sourceId).not.toBe('conv-99');
    // The origin is carried separately, so the artifact knows what it came from
    // without mistaking it for the selected source.
    expect(source.origin.sourceType).toBe('conversation');
    expect(source.origin.sourceId).toBe('conv-99');
    expect(source.origin.revision).toBe('3');
    expect(source.origin.excerpt).toBe('All four V02 openings are new.');
  });

  it('preserves the four Stage-5 axes (39)', () => {
    const source = assertionToArtifactSource(assertion());
    expect(source.sourceClass).toBe('conversation');
    expect(source.evidenceBasis).toBe('user_confirmation');
    expect(source.currentness).toBe('unknown');
  });

  it('keeps a promoted conversation assertion manifest-eligible even though sourceClass = conversation (40)', () => {
    const row = assertion();
    expect(row.sourceClass).toBe('conversation');
    expect(assertionManifestEligible(row)).toBe(true);
    expect(collectAssertionSources([row])).toHaveLength(1);
  });

  it('still refuses an ORDINARY unpromoted conversation candidate (41)', () => {
    // The ordinary class rule is untouched: a turn-scoped conversation candidate
    // is not manifest eligible. Only the durable assertion is.
    expect(manifestEligibleForClass('conversation')).toBe(false);
    expect(manifestEligibleForClass('unknown')).toBe(false);
    expect(manifestEligibleForClass('model_narrative')).toBe(false);
    expect(manifestEligibleForClass('project_evidence')).toBe(true);
  });
});

describe('Stage 6 — B1: manual memory is NOT artifact evidence', () => {
  it('an ACTIVE user_manual assertion is NOT manifest eligible', () => {
    const manual = assertion({
      id: 'manual-1',
      origin: 'user_manual',
      content: 'This wall is definitely fire-rated EI60.',
      sourceClass: 'unknown',
      evidenceBasis: 'reported_information',
      epistemic: 'unknown',
      currentness: 'unknown',
      originSourceType: null,
      originSourceId: null,
      originExcerpt: null,
    });
    expect(manual.status).toBe('active');
    expect(assertionManifestEligible(manual)).toBe(false);
    // Its four axes are NOT upgraded to manufacture eligibility.
    expect(manual.sourceClass).toBe('unknown');
    expect(manual.evidenceBasis).toBe('reported_information');
    expect(manual.epistemic).toBe('unknown');
    expect(manual.currentness).toBe('unknown');
  });

  it('an active user_manual assertion is NOT collected as an artifact source', () => {
    const manual = assertion({ id: 'manual-1', origin: 'user_manual', sourceClass: 'unknown' });
    expect(collectAssertionSources([manual])).toHaveLength(0);
  });

  it('maps a manual assertion to a context candidate that is NOT manifest eligible', () => {
    const manual = assertion({ id: 'manual-1', origin: 'user_manual', sourceClass: 'unknown' });
    expect(assertionToContextCandidate(manual).manifestEligible).toBe(false);
  });

  it('an ACTIVE user_promoted assertion remains eligible, including sourceClass = conversation', () => {
    const promotedConversation = assertion({
      id: 'promoted-1',
      origin: 'user_promoted',
      sourceClass: 'conversation',
    });
    expect(assertionManifestEligible(promotedConversation)).toBe(true);
    expect(collectAssertionSources([promotedConversation])).toHaveLength(1);
    expect(assertionToContextCandidate(promotedConversation).manifestEligible).toBe(true);
  });
});

describe('Stage 6 — retracted and superseded assertions in the artifact', () => {
  it('excludes a retracted assertion by default (42)', () => {
    const sources = collectAssertionSources([assertion({ status: 'retracted' })]);
    expect(sources).toHaveLength(0);
    expect(assertionManifestEligible(assertion({ status: 'retracted' }))).toBe(false);
  });

  it('does not prefer a superseded assertion over its active replacement (43)', () => {
    const old = assertion({ id: 'old', currentness: 'superseded' });
    const replacement = assertion({ id: 'new', replacesId: 'old', currentness: 'unknown' });
    const sources = collectAssertionSources([old, replacement]);
    expect(sources.map((s) => s.sourceId)).toEqual(['new']);
    // History is preserved when explicitly requested, and NEVER deleted.
    const withHistory = collectAssertionSources([old, replacement], { includeSuperseded: true });
    expect(withHistory.map((s) => s.sourceId)).toEqual(['old', 'new']);
  });
});

describe('Stage 6 — self-citation / lineage protection (§22)', () => {
  it('excludes an assertion promoted from the artifact being regenerated (44)', () => {
    const fromSelf = assertion({
      id: 'self',
      originSourceType: 'artifact_revision',
      originSourceId: 'rev-1',
    });
    const other = assertion({ id: 'other', originSourceType: 'artifact_revision', originSourceId: 'rev-2' });
    const sources = collectAssertionSources([fromSelf, other], {
      selfOrigins: [{ sourceType: 'artifact_revision', sourceId: 'rev-1' }],
    });
    expect(sources.map((s) => s.sourceId)).toEqual(['other']);
  });
});

describe('Stage 6 — assertion → ContextCandidate mapping (§15.2)', () => {
  it('maps to kind durable_user_memory with the assertion row as identity', () => {
    const candidate = assertionToContextCandidate(assertion({ id: 'asm-7' }));
    expect(candidate.kind).toBe('durable_user_memory');
    expect(candidate.id).toBe('asm-7');
    expect(candidate.sourceId).toBe('asm-7');
    expect(candidate.scope).toBe('project');
    expect(candidate.projectId).toBe('p1');
    expect(candidate.provenance.sourceClass).toBe('conversation');
    expect(candidate.provenance.evidenceBasis).toBe('user_confirmation');
    expect(candidate.provenance.epistemic).toBe('confirmed');
    expect(candidate.provenance.currentness).toBe('unknown');
    expect(candidate.origin).toBe('user_promoted');
    expect(candidate.manifestEligible).toBe(true);
  });

  it('gives a global assertion no projectId', () => {
    const candidate = assertionToContextCandidate(
      assertion({ scope: 'global', projectId: null }),
    );
    expect(candidate.scope).toBe('global');
    expect(candidate.projectId).toBeNull();
  });

  it('drops retracted and superseded assertions by default', () => {
    const rows = [
      assertion({ id: 'active' }),
      assertion({ id: 'retracted', status: 'retracted' }),
      assertion({ id: 'superseded', currentness: 'superseded' }),
    ];
    expect(assertionsToContextCandidates(rows).map((c) => c.id)).toEqual(['active']);
    expect(assertionsToContextCandidates(rows, { includeSuperseded: true }).map((c) => c.id)).toEqual([
      'active',
      'superseded',
    ]);
  });
});
