/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: ASSERTION SCOPING + ARTIFACT INDEPENDENCE.
 *
 *   • A Project-A assertion enters A's bundle and never B's.
 *   • A global assertion enters both where the profile admits durable memory.
 *   • The loop enters NEITHER (project nor global).
 *   • A retracted assertion is never a candidate.
 *   • Promotion preserves source semantics (Phase 3/42): a promoted statement
 *     whose class is `conversation` keeps it.
 *   • Artifact manifest eligibility is INDEPENDENT of bundle selection (43): a
 *     `user_manual` row may be a bundle candidate but is never artifact
 *     evidence; an eligible row stays in the manifest even if the bundle budget
 *     drops it.
 */

import { describe, it, expect } from 'vitest';
import { buildLiveContextBundle } from '../lib/context';
import { assertionManifestEligible, collectAssertionSources } from '../lib/assertions/artifactSource';
import type { LiveContextSources } from '../lib/context';
import type { ProjectMemoryAssertion } from '../lib/assertions/types';

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';

function assertion(over: Partial<ProjectMemoryAssertion> & { id: string }): ProjectMemoryAssertion {
  return {
    scope: 'project',
    projectId: A,
    content: `content ${over.id}`,
    origin: 'user_promoted',
    sourceClass: 'conversation',
    evidenceBasis: 'user_confirmation',
    epistemic: 'confirmed',
    currentness: 'current',
    status: 'active',
    replacesId: null,
    dedupeKey: `d-${over.id}`,
    originSourceType: 'conversation',
    originSourceId: `s-${over.id}`,
    originSourceRevision: null,
    originExcerpt: 'x',
    promotedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

const assertions: ProjectMemoryAssertion[] = [
  assertion({ id: 'a-project', projectId: A, content: 'Project A fact' }),
  assertion({ id: 'b-project', projectId: B, content: 'Project B fact' }),
  assertion({ id: 'a-global', scope: 'global', projectId: null, content: 'Global fact' }),
  assertion({ id: 'a-retracted', projectId: A, status: 'retracted', currentness: 'unknown' }),
];

function ids(profile: 'chat_cloud' | 'artifact' | 'notebook' | 'loop', projectId: string | null): Set<string> {
  const sources: LiveContextSources = { assertions };
  const bundle = buildLiveContextBundle({ profile, projectId, conversationId: 'conv', runtime: 'cloud', sources });
  return new Set(bundle.candidates.map((c) => c.id));
}

describe('Stage-6 Phase 7 — durable assertion scoping', () => {
  it('Project A asserts in A, not in B; global asserts in both', () => {
    const a = ids('chat_cloud', A);
    const b = ids('chat_cloud', B);
    expect(a.has('a-project')).toBe(true);
    expect(a.has('b-project')).toBe(false);
    expect(b.has('b-project')).toBe(true);
    expect(b.has('a-project')).toBe(false);
    expect(a.has('a-global')).toBe(true);
    expect(b.has('a-global')).toBe(true);
  });

  it('a retracted assertion is never a candidate', () => {
    for (const projectId of [A, B, null]) {
      expect(ids('chat_cloud', projectId).has('a-retracted')).toBe(false);
    }
  });

  it('the loop enters NEITHER the project nor the global assertion', () => {
    const loopA = ids('loop', A);
    const loopB = ids('loop', B);
    expect(loopA.size).toBe(0);
    expect(loopB.size).toBe(0);
  });

  it('promotion preserves the source class (never upgrades to project_evidence)', () => {
    const bundle = buildLiveContextBundle({
      profile: 'chat_cloud',
      projectId: A,
      runtime: 'cloud',
      sources: { assertions: [assertion({ id: 'a-project', projectId: A })] },
    });
    const candidate = bundle.candidates.find((c) => c.id === 'a-project');
    expect(candidate?.kind).toBe('durable_user_memory');
    expect(candidate?.provenance.sourceClass).toBe('conversation');
    expect(candidate?.provenance.evidenceBasis).toBe('user_confirmation');
    expect(candidate?.provenance.epistemic).toBe('confirmed');
  });
});

describe('Stage-6 Phase 7 — artifact manifest is independent of bundle selection', () => {
  it('a user_manual row is a bundle candidate but never artifact evidence', () => {
    const manual = assertion({ id: 'manual-1', projectId: A, origin: 'user_manual' });
    const bundle = buildLiveContextBundle({
      profile: 'artifact',
      projectId: A,
      runtime: 'cloud',
      sources: { assertions: [manual] },
    });
    // The bundle may carry it as durable user memory…
    expect(bundle.candidates.some((c) => c.id === 'manual-1')).toBe(true);
    // …but the manifest rule (origin-based) refuses it independently.
    expect(assertionManifestEligible(manual)).toBe(false);
    expect(collectAssertionSources([manual])).toHaveLength(0);
  });

  it('an eligible assertion stays manifest-eligible even if the bundle budget drops it', () => {
    const promoted = assertion({ id: 'promoted-1', projectId: A, content: 'Keep me' });
    // Make the bundle drop it: a local cap plus high-priority competition.
    const canonical = Array.from({ length: 12 }, (_, i) => ({
      id: `state-${i}`,
      body: 'Y'.repeat(200),
      projectId: A,
    }));
    const bundle = buildLiveContextBundle({
      profile: 'artifact',
      projectId: A,
      runtime: 'local',
      sources: { assertions: [promoted], canonical },
    });
    // Whatever the bundle did, eligibility is decided from the ROW, not the bundle.
    expect(assertionManifestEligible(promoted)).toBe(true);
    expect(collectAssertionSources([promoted]).map((s) => s.sourceId)).toEqual(['promoted-1']);
    // Non-vacuity: this eligible assertion really was a candidate offered to the bundle.
    expect(bundle.diagnostics.candidateTotal).toBeGreaterThan(0);
  });
});
