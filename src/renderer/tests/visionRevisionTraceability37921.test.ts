/**
 * v3.79.21 Blocker 2D — a Work Product pins the ANALYSIS REVISION it was built
 * from, not only the raw image.
 *
 * The raw image is pinned by `contentSha256` (immutable managed storage). This
 * adds `analysisRevisionId`, the exact `asset_vision_revisions.id` that was
 * current at authoring time. A later re-analysis appends a NEW revision; the
 * record already captured for the published revision is frozen and its meaning
 * cannot silently change.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

let currentRevision = 'r1';

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (_c: string, a: any) => ({
      status: 'ok',
      sourceId: a.sourceId,
      projectId: a.projectId,
      knowledgeBaseId: 'kb-1',
      name: 'A-101 plan.png',
      format: 'png',
      width: 4000,
      height: 3000,
      bytes: 900000,
      sha256: 'sha-abc',
      ingestedVision: true,
      visionModel: 'gemini-3.1-flash-lite',
      visionRevisionId: currentRevision,
      visualClass: 'drawing',
      tileCount: 0,
    }),
    listen: async () => () => {},
  },
}));

import { stampVisualEvidence } from '../lib/artifacts/visualEvidence';

const blocks = [
  { id: 'b1', type: 'visual_evidence', sourceType: 'source', sourceId: 'doc-1', caption: 'plan' },
] as any;

beforeEach(() => {
  currentRevision = 'r1';
});

describe('visual evidence pins the analysis revision', () => {
  it('records the current revision and freezes it against a later re-analysis', async () => {
    const first = await stampVisualEvidence(blocks, 'p1');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const recorded = first.records.get('b1');
    expect(recorded?.analysisRevisionId).toBe('r1');
    expect(recorded?.contentSha256).toBe('sha-abc');
    expect(recorded?.visionModel).toBe('gemini-3.1-flash-lite');

    // A re-analysis produces a new current revision…
    currentRevision = 'r2';
    const second = await stampVisualEvidence(blocks, 'p1');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.records.get('b1')?.analysisRevisionId).toBe('r2');

    // …but the record captured for the FIRST (published) revision is unchanged:
    // its historical meaning cannot change under it.
    expect(recorded?.analysisRevisionId).toBe('r1');
  });
});
