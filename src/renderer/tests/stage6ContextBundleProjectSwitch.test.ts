/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: PROJECT SWITCH (G9-11 / G9-12).
 *
 * Structural isolation happens BEFORE ranking/budgeting (Phase 1). Phase 7
 * proves the LIVE producers hand the bundle canonical project identity, so a
 * Project-A candidate cannot survive into a Project-B bundle, while an explicit
 * GLOBAL assertion crosses and a project-less turn keeps none of a project's
 * scoped rows. The working set is guard-isolated the same way.
 */

import { describe, it, expect } from 'vitest';
import { buildLiveContextBundle } from '../lib/context';
import type { LiveContextSources } from '../lib/context';
import type { ProjectMemoryAssertion } from '../lib/assertions/types';

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';

function assertion(id: string, scope: 'project' | 'global', projectId: string | null, content: string): ProjectMemoryAssertion {
  return {
    id,
    scope,
    projectId,
    content,
    origin: 'user_promoted',
    sourceClass: 'conversation',
    evidenceBasis: 'user_confirmation',
    epistemic: 'confirmed',
    currentness: 'current',
    status: 'active',
    replacesId: null,
    dedupeKey: `dedupe-${id}`,
    originSourceType: 'conversation',
    originSourceId: `src-${id}`,
    originSourceRevision: null,
    originExcerpt: 'x',
    promotedAt: 1,
    createdAt: 1,
    updatedAt: 1,
  };
}

const evidence = (id: string, projectId: string) => ({
  id,
  body: `fact ${id}`,
  projectId,
  provenance: {
    sourceClass: 'project_evidence' as const,
    evidenceBasis: 'reported_information' as const,
    epistemic: 'observed' as const,
    currentness: 'unknown' as const,
  },
});

const sources: LiveContextSources = {
  canonical: [
    { id: 'state-A', body: 'A state', projectId: A },
    { id: 'state-B', body: 'B state', projectId: B },
  ],
  evidence: [evidence('ev-A', A), evidence('ev-B', B)],
  assertions: [
    assertion('assert-A', 'project', A, 'A remembers this'),
    assertion('assert-B', 'project', B, 'B remembers this'),
    assertion('assert-G', 'global', null, 'Global truth for everyone'),
  ],
  openLoops: [
    { id: 'loop-A', body: 'A loop', projectId: A },
    { id: 'loop-B', body: 'B loop', projectId: B },
  ],
  continuity: [{ id: 'cont-A', body: 'A continuity', conversationId: 'conv', projectId: A }],
  currentObject: [
    { id: 'cur-A', body: 'A object', projectId: A },
    { id: 'cur-B', body: 'B object', projectId: B },
  ],
  workingSet: [
    { id: 'ws-A', body: 'id-A  row', projectId: A },
    { id: 'ws-B', body: 'id-B  row', projectId: B },
  ],
};

function idsFor(projectId: string | null) {
  const bundle = buildLiveContextBundle({
    profile: 'chat_cloud',
    projectId,
    conversationId: 'conv',
    runtime: 'cloud',
    sources,
  });
  return {
    ids: new Set(bundle.candidates.map((c) => c.id)),
    bundle,
  };
}

describe('Stage-6 Phase 7 — project switch rebuilds structured context', () => {
  it('Project A bundle contains A rows and none of B rows', () => {
    const { ids } = idsFor(A);
    for (const id of ['state-A', 'ev-A', 'assert-A', 'loop-A', 'cont-A', 'cur-A', 'ws-A']) {
      expect(ids.has(id), `A bundle missing ${id}`).toBe(true);
    }
    for (const id of ['state-B', 'ev-B', 'assert-B', 'loop-B', 'cur-B', 'ws-B']) {
      expect(ids.has(id), `A bundle leaked ${id}`).toBe(false);
    }
  });

  it('Project B bundle contains B rows and none of A rows', () => {
    const { ids } = idsFor(B);
    for (const id of ['state-B', 'ev-B', 'assert-B', 'loop-B', 'cur-B', 'ws-B']) {
      expect(ids.has(id), `B bundle missing ${id}`).toBe(true);
    }
    // Project-SCOPED rows never cross. Conversation continuity is conversation-
    // scoped by design and follows the visible conversation (architecture §13.1:
    // "the transcript remains visible"); `cont-A` is that continuity, not a
    // project row, and is asserted separately below.
    for (const id of ['state-A', 'ev-A', 'assert-A', 'loop-A', 'cur-A', 'ws-A']) {
      expect(ids.has(id), `B bundle leaked ${id}`).toBe(false);
    }
  });

  it('conversation continuity follows the conversation across a switch (transcript rule)', () => {
    expect(idsFor(A).ids.has('cont-A')).toBe(true);
    expect(idsFor(B).ids.has('cont-A')).toBe(true);
  });

  it('a global assertion survives the switch; project assertions do not', () => {
    expect(idsFor(A).ids.has('assert-G')).toBe(true);
    expect(idsFor(B).ids.has('assert-G')).toBe(true);
  });

  it('no active project keeps NO project-scoped structured candidate', () => {
    const { ids } = idsFor(null);
    for (const id of ['state-A', 'state-B', 'ev-A', 'ev-B', 'loop-A', 'loop-B', 'cur-A', 'cur-B', 'ws-A', 'ws-B']) {
      expect(ids.has(id), `no-project bundle leaked ${id}`).toBe(false);
    }
    for (const id of ['assert-A', 'assert-B']) {
      expect(ids.has(id), `no-project bundle leaked project assertion ${id}`).toBe(false);
    }
    // The global assertion may remain where the profile admits durable memory.
    expect(ids.has('assert-G')).toBe(true);
  });

  it('isolation is structural: a foreign row never competes for the budget', () => {
    // Even forcing the local cap, B rows are absent from A's bundle text.
    const bundle = buildLiveContextBundle({
      profile: 'chat_local',
      projectId: A,
      conversationId: 'conv',
      sources,
    });
    expect(bundle.text).not.toContain('B state');
    expect(bundle.text).not.toContain('B loop');
    expect(bundle.diagnostics.droppedByKind).toBeDefined();
  });
});
