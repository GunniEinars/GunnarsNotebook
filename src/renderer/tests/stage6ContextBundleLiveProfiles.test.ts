/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: LIVE PROFILE MEMBERSHIP.
 *
 * Drives the REAL production assembly seam (`assembleLiveContextCandidates` →
 * `buildLiveContextBundle` → frozen renderer) with an injected source set that
 * covers every candidate kind, for every one of the six frozen profiles. It
 * asserts the profile matrix is the thing that decides membership — not the
 * caller, not a prompt builder.
 */

import { describe, it, expect } from 'vitest';
import {
  CONTEXT_PROFILES,
  CONTEXT_PROFILE_IDS,
  CONTEXT_CANDIDATE_KINDS,
  assembleLiveContextCandidates,
  buildLiveContextBundle,
  renderLiveContextBlock,
} from '../lib/context';
import type { ContextCandidateKind, ContextProfileId, LiveContextSources } from '../lib/context';
import type { ProjectMemoryAssertion } from '../lib/assertions/types';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const CONVERSATION = 'conv-1';

function assertion(over: Partial<ProjectMemoryAssertion> = {}): ProjectMemoryAssertion {
  return {
    id: 'assert-1',
    scope: 'project',
    projectId: PROJECT,
    content: 'Krafa um brunahólfun í kjallara.',
    origin: 'user_promoted',
    sourceClass: 'conversation',
    evidenceBasis: 'user_confirmation',
    epistemic: 'confirmed',
    currentness: 'current',
    status: 'active',
    replacesId: null,
    dedupeKey: 'dedupe-1',
    originSourceType: 'conversation',
    originSourceId: 'conv-src',
    originSourceRevision: null,
    originExcerpt: 'confirm this',
    promotedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

/** One candidate of every kind, all in scope for PROJECT / CONVERSATION. */
function allKindSources(modelGenerated = false): LiveContextSources {
  return {
    canonical: [{ id: 'state-1', body: 'Project is active.', projectId: PROJECT }],
    evidence: [
      {
        id: 'ev-1',
        body: 'Reported fact.',
        projectId: PROJECT,
        provenance: {
          sourceClass: 'project_evidence',
          evidenceBasis: 'reported_information',
          epistemic: 'observed',
          currentness: 'unknown',
        },
      },
    ],
    assertions: [assertion()],
    openLoops: [{ id: 'loop-1', body: '[waiting_on] reply from Arkís', projectId: PROJECT }],
    continuity: [{ id: 'cont-1', body: 'We discussed the lift pit.', conversationId: CONVERSATION, projectId: PROJECT }],
    workProducts: [{ id: 'wp-1', body: 'Framkvæmdaáætlun v2', projectId: PROJECT }],
    currentObject: [{ id: 'cur-1', body: 'open task "Steypa"', projectId: PROJECT }],
    workingSet: [{ id: 'ws-1', body: 'id-1  Steypa', projectId: PROJECT }],
    // A generated-narrative evidence candidate, gated by the profile.
    ...(modelGenerated
      ? {
          evidence: [
            {
              id: 'digest-1',
              body: 'Atlas digest prose.',
              projectId: PROJECT,
              modelGenerated: true,
              provenance: {
                sourceClass: 'model_narrative' as const,
                evidenceBasis: 'model_interpretation' as const,
                epistemic: 'inferred' as const,
                currentness: 'unknown' as const,
              },
            },
          ],
        }
      : {}),
  };
}

function bundleFor(profile: ContextProfileId, sources: LiveContextSources) {
  return buildLiveContextBundle({
    profile,
    projectId: PROJECT,
    conversationId: CONVERSATION,
    // Force cloud caps for the membership assertions so a local ceiling cannot
    // be mistaken for a profile rule; loop membership is asserted too.
    runtime: profile === 'loop' ? 'cloud' : undefined,
    sources,
  });
}

describe('Stage-6 Phase 7 — live profile membership', () => {
  it('the six profiles are the frozen set', () => {
    expect([...CONTEXT_PROFILE_IDS].sort()).toEqual(
      ['artifact', 'chat_cloud', 'chat_local', 'communication_analysis', 'loop', 'notebook'].sort()
    );
  });

  it('assembleLiveContextCandidates produces every frozen kind for a full source set', () => {
    const candidates = assembleLiveContextCandidates({
      profile: 'chat_cloud',
      projectId: PROJECT,
      sources: allKindSources(),
    });
    const kinds = new Set(candidates.map((c) => c.kind));
    for (const kind of CONTEXT_CANDIDATE_KINDS) {
      expect(kinds.has(kind), `missing ${kind}`).toBe(true);
    }
  });

  for (const profile of CONTEXT_PROFILE_IDS) {
    it(`${profile} admits only its allowed kinds and renders them through the frozen grammar`, () => {
      const bundle = bundleFor(profile, allKindSources());
      const allowed = new Set<ContextCandidateKind>(CONTEXT_PROFILES[profile].allowedKinds);
      for (const candidate of bundle.candidates) {
        expect(allowed.has(candidate.kind), `${profile} admitted ${candidate.kind}`).toBe(true);
      }
      if (bundle.candidates.length > 0) {
        expect(renderLiveContextBlock(bundle)).toBe(bundle.text.trim());
        for (const line of bundle.text.split('\n')) {
          expect(line.startsWith('- [kind:')).toBe(true);
        }
      }
    });
  }

  it('loop excludes durable user memory and conversation continuity', () => {
    const bundle = bundleFor('loop', allKindSources());
    const kinds = new Set(bundle.candidates.map((c) => c.kind));
    expect(kinds.has('durable_user_memory')).toBe(false);
    expect(kinds.has('conversation_continuity')).toBe(false);
    expect(kinds.has('canonical_state') || kinds.has('open_loop') || kinds.has('working_set')).toBe(true);
  });

  it('communication_analysis is restricted to canonical_state / project_evidence / current_object', () => {
    const bundle = bundleFor('communication_analysis', allKindSources());
    const kinds = new Set(bundle.candidates.map((c) => c.kind));
    expect(kinds.has('durable_user_memory')).toBe(false);
    expect(kinds.has('open_loop')).toBe(false);
    expect(kinds.has('conversation_continuity')).toBe(false);
    expect(kinds.has('work_product_ref')).toBe(false);
    expect(kinds.has('working_set')).toBe(false);
  });

  it('artifact excludes conversation continuity', () => {
    const kinds = new Set(bundleFor('artifact', allKindSources()).candidates.map((c) => c.kind));
    expect(kinds.has('conversation_continuity')).toBe(false);
  });

  it('chat profiles admit durable user memory; loop and communication_analysis do not', () => {
    expect(bundleFor('chat_cloud', allKindSources()).candidates.some((c) => c.kind === 'durable_user_memory')).toBe(true);
    expect(bundleFor('artifact', allKindSources()).candidates.some((c) => c.kind === 'durable_user_memory')).toBe(true);
    expect(bundleFor('notebook', allKindSources()).candidates.some((c) => c.kind === 'durable_user_memory')).toBe(true);
    expect(bundleFor('loop', allKindSources()).candidates.some((c) => c.kind === 'durable_user_memory')).toBe(false);
    expect(
      bundleFor('communication_analysis', allKindSources()).candidates.some((c) => c.kind === 'durable_user_memory')
    ).toBe(false);
  });
});

describe('Stage-6 Phase 7 — generated narrative is profile-gated', () => {
  it('every profile except notebook drops a model-generated candidate', () => {
    for (const profile of CONTEXT_PROFILE_IDS) {
      const bundle = bundleFor(profile, allKindSources(true));
      const hasGenerated = bundle.candidates.some((c) => c.modelGenerated);
      if (profile === 'notebook') expect(hasGenerated, 'notebook should admit generated narrative').toBe(true);
      else expect(hasGenerated, `${profile} must not admit generated narrative`).toBe(false);
    }
  });

  it('notebook keeps the model_narrative semantics unchanged when it admits one', () => {
    const bundle = bundleFor('notebook', allKindSources(true));
    const generated = bundle.candidates.find((c) => c.modelGenerated);
    expect(generated).toBeTruthy();
    expect(generated?.provenance.sourceClass).toBe('model_narrative');
    expect(generated?.provenance.evidenceBasis).toBe('model_interpretation');
    expect(generated?.provenance.epistemic).toBe('inferred');
    expect(generated?.manifestEligible ?? false).toBe(false);
    expect(bundle.text).toContain('[model-generated]');
  });
});
