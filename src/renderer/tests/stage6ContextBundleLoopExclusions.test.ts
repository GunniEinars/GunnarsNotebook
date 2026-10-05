/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: LOOP EXCLUSIONS (permanent).
 *
 * The unattended loop observes STATE. It must never act on a durable user
 * assertion as if it were a project instruction, never carry raw conversation
 * continuity, and never admit generated memory prose. This test feeds the loop
 * profile a candidate set containing all of those and proves they are excluded —
 * and that the LIVE loop producer supplies only open loops.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildLiveContextBundle } from '../lib/context';
import type { LiveContextSources } from '../lib/context';
import type { ProjectMemoryAssertion } from '../lib/assertions/types';

const P = 'aaaaaaaa-1111-4111-8111-111111111111';

const assertion: ProjectMemoryAssertion = {
  id: 'assert-1',
  scope: 'project',
  projectId: P,
  content: 'Remember to always chase Arkís on Mondays.',
  origin: 'user_promoted',
  sourceClass: 'conversation',
  evidenceBasis: 'user_confirmation',
  epistemic: 'confirmed',
  currentness: 'current',
  status: 'active',
  replacesId: null,
  dedupeKey: 'd1',
  originSourceType: 'conversation',
  originSourceId: 's1',
  originSourceRevision: null,
  originExcerpt: 'x',
  promotedAt: 1,
  createdAt: 1,
  updatedAt: 1,
};

const sources: LiveContextSources = {
  canonical: [{ id: 'state-1', body: 'project state', projectId: P }],
  assertions: [assertion],
  openLoops: [{ id: 'loop-1', body: '[waiting_on] reply', projectId: P }],
  continuity: [{ id: 'cont-1', body: 'we talked about X', conversationId: 'conv', projectId: P }],
  workProducts: [{ id: 'wp-1', body: 'plan', projectId: P }],
  currentObject: [{ id: 'cur-1', body: 'open task', projectId: P }],
  workingSet: [{ id: 'ws-1', body: 'id-1  row', projectId: P }],
  evidence: [
    {
      id: 'digest-1',
      body: 'generated digest prose',
      projectId: P,
      modelGenerated: true,
      provenance: {
        sourceClass: 'model_narrative',
        evidenceBasis: 'model_interpretation',
        epistemic: 'inferred',
        currentness: 'unknown',
      },
    },
  ],
};

describe('Stage-6 Phase 7 — loop context exclusions', () => {
  const bundle = buildLiveContextBundle({
    profile: 'loop',
    projectId: P,
    conversationId: 'conv',
    runtime: 'cloud',
    sources,
  });

  it('admits canonical_state, open_loop, current_object and working_set', () => {
    const kinds = new Set(bundle.candidates.map((c) => c.kind));
    expect(kinds.has('canonical_state')).toBe(true);
    expect(kinds.has('open_loop')).toBe(true);
    expect(kinds.has('current_object')).toBe(true);
    expect(kinds.has('working_set')).toBe(true);
  });

  it('excludes durable_user_memory', () => {
    expect(bundle.candidates.some((c) => c.kind === 'durable_user_memory')).toBe(false);
    expect(bundle.text).not.toContain('always chase Arkís');
  });

  it('excludes conversation_continuity', () => {
    expect(bundle.candidates.some((c) => c.kind === 'conversation_continuity')).toBe(false);
    expect(bundle.text).not.toContain('we talked about X');
  });

  it('excludes generated narrative prose', () => {
    expect(bundle.candidates.some((c) => c.modelGenerated)).toBe(false);
    expect(bundle.text).not.toContain('generated digest prose');
  });

  it('the LIVE loop producer supplies only open loops (source guard)', () => {
    const file = join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'planningLayer.ts');
    const src = readFileSync(file, 'utf8');
    expect(src).toContain("profile: 'loop'");
    // It must not feed durable memory or continuity into the loop bundle.
    expect(src).not.toMatch(/buildLoopRecalledContext[\s\S]*assertions:/);
    expect(src).not.toMatch(/buildLoopRecalledContext[\s\S]*continuity:/);
    expect(src).not.toContain('loadRelevantMemories');
    expect(src).not.toContain('atlasMemory');
  });
});
