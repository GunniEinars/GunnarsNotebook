/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: LIVE BUDGET PROOF.
 *
 * The frozen local contract (§18.1):
 *   • ContextBundle hard cap 1,600 chars
 *   • outside-bundle live material ≤ 350 chars
 *   • combined ≤ 1,950 (well inside the 2,000 slack above the 22,000 reserve)
 * The frozen cloud contract (§18.2): ContextBundle hard cap 4,000 chars.
 *
 * "Token" in the task language maps to the frozen Phase-1 character estimator;
 * these assertions use the same unit the allocator uses.
 *
 * Outside-bundle material is the date header + capability block ONLY. The user
 * message, the static system directive and the tool schemas are NOT Stage-6
 * context and are not counted.
 */

import { describe, it, expect } from 'vitest';
import {
  LOCAL_CONTEXT_BUNDLE_CAP,
  CLOUD_CONTEXT_BUNDLE_CAP,
  assembleLiveContextCandidates,
  buildLiveContextBundle,
} from '../lib/context';
import type { LiveContextSources } from '../lib/context';
import { buildAtlasChatPrompt, buildOutsideBundleHead, OUTSIDE_BUNDLE_CAP } from '../lib/atlasPrompt';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';

function bigSources(): LiveContextSources {
  const long = 'X'.repeat(400);
  return {
    canonical: Array.from({ length: 12 }, (_, i) => ({ id: `state-${i}`, body: `${long} ${i}`, projectId: PROJECT })),
    evidence: Array.from({ length: 12 }, (_, i) => ({
      id: `ev-${i}`,
      body: `${long} ${i}`,
      projectId: PROJECT,
      provenance: {
        sourceClass: 'project_evidence' as const,
        evidenceBasis: 'reported_information' as const,
        epistemic: 'observed' as const,
        currentness: 'unknown' as const,
      },
    })),
    openLoops: Array.from({ length: 12 }, (_, i) => ({ id: `loop-${i}`, body: `${long} ${i}`, projectId: PROJECT })),
    continuity: Array.from({ length: 12 }, (_, i) => ({
      id: `cont-${i}`,
      body: `${long} ${i}`,
      conversationId: 'conv-1',
      projectId: PROJECT,
    })),
    workProducts: Array.from({ length: 12 }, (_, i) => ({ id: `wp-${i}`, body: `${long} ${i}`, projectId: PROJECT })),
    currentObject: Array.from({ length: 12 }, (_, i) => ({ id: `cur-${i}`, body: `${long} ${i}`, projectId: PROJECT })),
    workingSet: Array.from({ length: 12 }, (_, i) => ({ id: `ws-${i}`, body: `${long} ${i}`, projectId: PROJECT })),
  };
}

describe('Stage-6 Phase 7 — live bundle is hard-capped', () => {
  it('an oversized local candidate set never exceeds 1,600 chars', () => {
    const bundle = buildLiveContextBundle({
      profile: 'chat_local',
      projectId: PROJECT,
      sources: bigSources(),
    });
    expect(bundle.text.length).toBeLessThanOrEqual(LOCAL_CONTEXT_BUNDLE_CAP);
    expect(bundle.diagnostics.runtime).toBe('local');
    expect(bundle.diagnostics.usedChars).toBe(bundle.text.length);
    expect(bundle.diagnostics.overflowPrevented).toBe(true);
  });

  it('an oversized cloud candidate set never exceeds 4,000 chars', () => {
    const bundle = buildLiveContextBundle({
      profile: 'chat_cloud',
      projectId: PROJECT,
      sources: bigSources(),
    });
    expect(bundle.text.length).toBeLessThanOrEqual(CLOUD_CONTEXT_BUNDLE_CAP);
    expect(bundle.diagnostics.runtime).toBe('cloud');
  });

  it('an oversized loop candidate set (profile=loop) never exceeds 1,600 chars', () => {
    const bundle = buildLiveContextBundle({
      profile: 'loop',
      projectId: PROJECT,
      sources: bigSources(),
    });
    expect(bundle.text.length).toBeLessThanOrEqual(LOCAL_CONTEXT_BUNDLE_CAP);
  });
});

describe('Stage-6 Phase 7 — outside-bundle material is bounded', () => {
  // A realistic rendered capability block (the router's instruction) plus the
  // date header. These are the ONLY non-directive live items outside the bundle.
  const dateLine = 'Today: 2026-10-05 (Monday) | Tomorrow: 2026-10-06 | Time: 09:03';
  const capability = 'This is a durable work product: create it with create_artifact. '.repeat(4);

  it('the date header + capability block never exceeds 350 chars', () => {
    const head = buildOutsideBundleHead({
      dateLine,
      nextDays: 'Tue 6, Wed 7, Thu 8, Fri 9',
      currentPage: 'projects',
      capability,
    });
    expect(head.length).toBeLessThanOrEqual(OUTSIDE_BUNDLE_CAP);
  });

  it('the capability block survives even when the optional lines are shed', () => {
    const head = buildOutsideBundleHead({
      dateLine,
      nextDays: 'Tue 6, Wed 7, Thu 8, Fri 9',
      currentPage: 'projects',
      capability,
    });
    expect(head).toContain('durable work product');
  });
});

describe('Stage-6 Phase 7 — combined local context fits the frozen slack', () => {
  it('bundle + outside-bundle ≤ 1,950 chars through the real prompt assembly', () => {
    const dateLine = 'Today: 2026-10-05 (Monday) | Tomorrow: 2026-10-06 | Time: 09:03';
    const capability = 'This is a durable work product: create it with create_artifact. '.repeat(4);
    const bundle = buildLiveContextBundle({
      profile: 'chat_local',
      projectId: PROJECT,
      sources: bigSources(),
    });

    const prompt = buildAtlasChatPrompt({
      mode: 'local',
      context: {
        today: '2026-10-05',
        dayOfWeek: 'Monday',
        tomorrow: '2026-10-06',
        time: '09:03',
        nextDays: 'Tue 6, Wed 7, Thu 8, Fri 9',
        currentPage: 'projects',
        capability,
        contextBundle: bundle.text,
      },
    });

    // The bundle itself is present in the assembled prompt verbatim.
    expect(prompt).toContain(bundle.text.trim());
    // The outside head is exactly what the helper produces.
    const head = buildOutsideBundleHead({ dateLine, nextDays: 'Tue 6, Wed 7, Thu 8, Fri 9', currentPage: 'projects', capability });
    expect(prompt).toContain(head);

    const outside = head.length;
    const inside = bundle.text.trim().length;
    expect(outside).toBeLessThanOrEqual(OUTSIDE_BUNDLE_CAP);
    expect(inside).toBeLessThanOrEqual(LOCAL_CONTEXT_BUNDLE_CAP);
    expect(outside + inside).toBeLessThanOrEqual(1950);
  });
});

describe('Stage-6 Phase 7 — no dual context path in the assembled prompt', () => {
  it('passing only contextBundle renders no legacy direct block', () => {
    const prompt = buildAtlasChatPrompt({
      mode: 'local',
      context: {
        today: '2026-10-05',
        dayOfWeek: 'Monday',
        tomorrow: '2026-10-06',
        time: '09:03',
        nextDays: '',
        contextBundle: '- [kind:canonical_state][class:application_state][confirmed][basis:canonical_application_state][currentness:current] OK [id:state-1]',
      },
    });
    expect(prompt).toContain('[kind:canonical_state]');
    expect(prompt).not.toContain('[Earlier conversation summary');
  });

  it('the production producer set is the bundle, not the old per-block policy', () => {
    const candidates = assembleLiveContextCandidates({
      profile: 'chat_local',
      projectId: PROJECT,
      sources: bigSources(),
    });
    // Candidates exist; the bundle decides admission (this is the seam).
    expect(candidates.length).toBeGreaterThan(0);
  });
});
