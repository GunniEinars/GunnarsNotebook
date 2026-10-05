/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7 FIX, INTEGRATION TEST C: THE ARTIFACT
 * RECALLED-MEMORY PRODUCTION PATH.
 *
 * Kimi found the artifact path was proven only through assertion helpers and
 * direct `buildLiveContextBundle` calls, never through the real
 * `buildArtifactContext`. This drives it — with a mocked IPC layer — and proves
 * the two concerns are kept apart:
 *
 *   • RECALLED MEMORY (`## Recalled memory`, the artifact ContextBundle profile)
 *     offers EVERY active durable assertion, including a `user_manual` row.
 *   • The MANIFEST may cite only an ACTIVE, USER_PROMOTED assertion, decided
 *     from the ROW and independent of whether the bundle selected it.
 *
 * The Stage-5 evidence pipeline is untouched: it still owns artifact grounding;
 * this test only exercises the supplementary recalled-memory channel.
 */

import { describe, it, expect, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  assertions: [] as import('../lib/assertions/types').ProjectMemoryAssertion[],
  project: null as Record<string, unknown> | null,
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string) => {
      if (command === 'assertion_list') return backend.assertions;
      if (command === 'project_get') return backend.project;
      // Every register/corpus read the evidence pipeline makes: empty, never a throw.
      return [];
    },
    listen: async () => () => {},
  },
}));

import { buildArtifactContext } from '../lib/artifacts/contextBuilder';
import type { ProjectMemoryAssertion } from '../lib/assertions/types';

const P = 'aaaaaaaa-1111-4111-8111-111111111111';

const MANUAL_ID = 'a-manual-1';
const MANUAL_TEXT = 'MANUAL-MEMORY the user typed this by hand';

function assertion(over: Partial<ProjectMemoryAssertion> & { id: string }): ProjectMemoryAssertion {
  return {
    scope: 'project',
    projectId: P,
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

/**
 * 6 oversized ELIGIBLE promoted assertions (ids sort AFTER the manual row, so
 * the manual row wins the bundle and the eligible rows are pushed out by the
 * `durable_user_memory` ceiling) plus one `user_manual` row.
 */
function seed(): { eligibleIds: string[] } {
  const eligibleIds = Array.from({ length: 6 }, (_, i) => `z-elig-${i + 1}`);
  backend.project = { id: P, name: 'Menningarhúsið', status: 'active', projectNr: '1', description: '', metadata: {} };
  backend.assertions = [
    ...eligibleIds.map((id, i) =>
      assertion({ id, content: `ELIGIBLE-CONTENT-${i + 1} ${'P'.repeat(380)}` })
    ),
    assertion({
      id: MANUAL_ID,
      origin: 'user_manual',
      sourceClass: 'unknown',
      evidenceBasis: 'reported_information',
      epistemic: 'unknown',
      currentness: 'unknown',
      originSourceType: null,
      originSourceId: null,
      originExcerpt: null,
      content: MANUAL_TEXT,
    }),
  ];
  return { eligibleIds };
}

describe('Stage-6 Phase 7 — Integration C: buildArtifactContext recalled memory', () => {
  it('produces `## Recalled memory` through the artifact ContextBundle profile', async () => {
    seed();
    const bundle = await buildArtifactContext({ projectId: P, artifactType: 'plan' });
    expect(bundle.text).toContain('## Recalled memory');
    expect(bundle.text).toContain('[kind:durable_user_memory]');
  });

  it('user_manual MAY appear in the recalled bundle but is NEVER artifact evidence', async () => {
    seed();
    const bundle = await buildArtifactContext({ projectId: P, artifactType: 'plan' });
    // Recalled: the manual row is durable user context the model may read.
    expect(bundle.text).toContain(MANUAL_TEXT);
    // Cited: never — the manifest carries no manual source.
    expect(bundle.manifest.some((m) => m.sourceId === MANUAL_ID)).toBe(false);
  });

  it('a promoted eligible assertion stays manifest-eligible even when the bundle drops it', async () => {
    const { eligibleIds } = seed();
    const bundle = await buildArtifactContext({ projectId: P, artifactType: 'plan' });

    // The bundle's ceiling dropped the eligible rows (the manual row won), so the
    // rendered text carries none of their content…
    for (let i = 1; i <= eligibleIds.length; i += 1) {
      expect(bundle.text).not.toContain(`ELIGIBLE-CONTENT-${i}`);
    }
    // …yet the manifest still names every eligible row, decided from the ROW.
    const cited = bundle.manifest.filter((m) => m.sourceType === 'assertion').map((m) => m.sourceId);
    for (const id of eligibleIds) expect(cited).toContain(id);
    expect(cited).not.toContain(MANUAL_ID);
  });

  it('a retracted or superseded assertion is neither recalled nor cited', async () => {
    backend.project = { id: P, name: 'X', status: 'active', projectNr: '1', description: '', metadata: {} };
    backend.assertions = [
      assertion({ id: 'retracted-1', status: 'retracted', content: 'RETRACTED-TEXT' }),
      assertion({ id: 'superseded-1', currentness: 'superseded', content: 'SUPERSEDED-TEXT' }),
    ];
    const bundle = await buildArtifactContext({ projectId: P, artifactType: 'plan' });
    expect(bundle.text).not.toContain('RETRACTED-TEXT');
    expect(bundle.text).not.toContain('SUPERSEDED-TEXT');
    expect(bundle.manifest.some((m) => m.sourceId === 'retracted-1')).toBe(false);
    expect(bundle.manifest.some((m) => m.sourceId === 'superseded-1')).toBe(false);
  });
});
