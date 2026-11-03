/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: THE LIVE GATHERER DECOMPOSES, NOT WRAPS.
 *
 * The gatherer reads the same settled sources the v3.67 assistant context did,
 * but decomposes them into typed candidates instead of wrapping one 2,000-token
 * blob. This drives it with injected seams (no IPC) and asserts the mapping and
 * the working-set project guard.
 */

import { describe, it, expect } from 'vitest';
import { gatherChatLiveContext, workingSetPartsFor, assistantContextSources } from '../lib/context/liveGather';
import { buildLiveContextBundle } from '../lib/context/live';
import { renderStateEvidenceForPrompt } from '../lib/atlasRuntime/stateQuestion';

const P = 'aaaaaaaa-1111-4111-8111-111111111111';
const Q = 'bbbbbbbb-2222-4222-8222-222222222222';

const situation = {
  now: 1,
  sync: {
    lastInboxAttemptAt: 1,
    lastInboxOk: true,
    lastInboxReason: '',
    lastCalendarAttemptAt: 0,
    lastCalendarOk: false,
    lastCalendarReason: '',
    lastCatchUpIncomplete: null,
    inboxCatchUp: null,
  },
  pendingAnalysis: 2,
  pendingAnalysisCapped: false,
  pendingProposals: 1,
  ambiguous: 0,
  todayEvents: [{ title: 'Fundur', startDate: 1 }],
  activityToday: [{ title: 'Created a task', eventType: 'create' }],
  briefing: { markAt: null, unseenMessages: [], unseenMessageCount: 0, unseenProposals: 0 },
} as any;

const assistantContext = {
  focus: {
    conversationId: 'c1',
    updatedAt: Date.now(),
    projectId: P,
    projectName: 'Menningarhúsið',
    personName: 'Hekla',
    topic: 'brunahólfun',
    communicationId: 'comm-1',
    communicationSubject: 'RE: M-hús',
    entities: [],
    source: 'search',
  },
  project: { id: P, name: 'Menningarhúsið', projectNr: '123', status: 'active', lifecycle: 'active' },
  aliases: [{ alias: 'm-húsið', projectId: P }],
  people: [{ name: 'Hekla', email: 'h@example.is', source: 'contact', isInternal: false, company: 'Arkís' }],
  loops: [
    {
      id: 'loop-1',
      projectId: P,
      kind: 'waiting_on',
      state: 'waiting',
      summary: 'Waiting on Arkís',
      sourceQuote: 'we will send',
      canonicalEntityType: '',
      canonicalEntityId: '',
    },
  ],
  episodes: [{ id: 'comm-1', timestamp: Date.UTC(2026, 4, 20), sender: 'Hekla', subject: 'RE: M-hús' }],
  manageable: true,
} as any;

const seams = {
  loadSituation: async () => situation,
  loadAssistantContext: async () => assistantContext,
  listAssertions: async () => [
    {
      id: 'assert-1',
      scope: 'project' as const,
      projectId: P,
      content: 'Remember the lift pit.',
      origin: 'user_promoted' as const,
      sourceClass: 'conversation' as const,
      evidenceBasis: 'user_confirmation' as const,
      epistemic: 'confirmed' as const,
      currentness: 'current' as const,
      status: 'active' as const,
      replacesId: null,
      dedupeKey: 'd1',
      originSourceType: 'conversation',
      originSourceId: 's1',
      originSourceRevision: null,
      originExcerpt: 'x',
      promotedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    },
  ],
  listOpenLoops: async () => [],
  snapshotWorkingSet: () => [
    { kind: 'task' as const, entries: [{ id: 't1', label: 'Steypa', projectId: P }] },
    { kind: 'rfi' as const, entries: [{ id: 'r1', label: 'Foreign RFI', projectId: Q }] },
  ],
};

describe('Stage-6 Phase 7 — gatherer decomposes the assistant context', () => {
  it('classifies each piece by its own kind', async () => {
    const sources = await gatherChatLiveContext({
      projectId: P,
      conversationId: 'c1',
      liveData: 'Tasks: 3 open',
      historySummary: 'Earlier we discussed the lift pit.',
      seams,
    });

    // canonical: the workspace snapshot + situation + project identity/aliases/people
    expect((sources.canonical ?? []).length).toBeGreaterThan(0);
    expect((sources.canonical ?? []).some((p) => p.id === 'project-identity')).toBe(true);

    // continuity: the focus AND the visible rolling summary
    const continuityIds = (sources.continuity ?? []).map((p) => p.id);
    expect(continuityIds).toContain('focus:c1');
    expect(continuityIds).toContain('history:c1');

    // open loop, evidence pointer and durable assertion
    expect((sources.openLoops ?? []).map((p) => p.id)).toEqual(['loop-1']);
    expect((sources.evidence ?? []).map((p) => p.id)).toEqual(['comm-1']);
    expect((sources.assertions ?? []).map((a) => a.id)).toEqual(['assert-1']);
  });

  it('the working-set guard drops a foreign project entry', async () => {
    const sources = await gatherChatLiveContext({ projectId: P, conversationId: 'c1', seams });
    const ids = (sources.workingSet ?? []).map((p) => p.id);
    expect(ids).toEqual(['t1']);
    expect(ids).not.toContain('r1');
  });

  it('a verified current-state read enters as high-priority canonical evidence', async () => {
    const sources = await gatherChatLiveContext({
      projectId: P,
      conversationId: 'c1',
      verifiedState:
        '## Verified current state\nScope: current project.\nMissions (1): "Tryggja svar við RFI-031" [active].\n' +
        'Never say a record does not exist unless this block says it does not.',
      seams,
    });
    const verified = (sources.canonical ?? []).filter((p) => p.id.startsWith('verified-state-'));
    expect(verified.length).toBeGreaterThan(0);
    expect(verified.some((p) => p.body.includes('Tryggja svar við RFI-031'))).toBe(true);
    // The heading is structural, never a candidate body.
    expect(verified.some((p) => p.body.startsWith('## '))).toBe(false);
    // Highest priority wins over ambient project context.
    expect(Math.max(...verified.map((p) => p.priority ?? 0))).toBeGreaterThan(90);
    // A project-scoped question is PROJECT-scoped evidence.
    expect(verified.every((p) => p.scope === 'project')).toBe(true);
  });

  it('portfolio verified state is GLOBAL-scoped so the bundle does not drop it', async () => {
    const verifiedState = renderStateEvidenceForPrompt({
      domain: 'commitments',
      kind: 'mission',
      ok: true,
      scope: 'portfolio',
      readAt: 1,
      matches: [
        { kind: 'mission', label: 'Alpha Mission', status: 'active' },
        { kind: 'mission', label: 'Bravo Mission', status: 'active' },
      ],
      total: 2,
      qualifier: 'active',
    });
    const sources = await gatherChatLiveContext({
      projectId: null,
      conversationId: 'c1',
      verifiedState,
      seams,
    });
    const verified = (sources.canonical ?? []).filter((p) => p.id.startsWith('verified-state-'));
    expect(verified.length).toBeGreaterThan(0);
    // No project binding => explicitly portfolio (global) evidence, never a
    // project-scoped candidate with a null id (which the scope filter drops).
    expect(verified.every((p) => p.scope === 'global')).toBe(true);
    expect(verified.every((p) => p.projectId == null)).toBe(true);

    // Prove it survives the REAL bundle pipeline for a portfolio turn.
    const bundle = buildLiveContextBundle({
      profile: 'chat_cloud',
      projectId: null,
      conversationId: 'c1',
      sources: { canonical: sources.canonical },
    });
    expect(bundle.text).toContain('APP STATE (read by the application NOW)');
    expect(bundle.text).toContain('Alpha Mission');
    expect(bundle.text).toContain('Bravo Mission');
  });

  it('the LOCAL profile also keeps the verified state rule AND the compact state', async () => {
    const verifiedState = renderStateEvidenceForPrompt({
      domain: 'commitments',
      kind: 'mission',
      ok: true,
      scope: 'portfolio',
      readAt: 1,
      matches: [{ kind: 'mission', label: 'Alpha Mission', status: 'active' }],
      total: 1,
      qualifier: 'active',
    });
    const sources = await gatherChatLiveContext({
      projectId: null,
      conversationId: 'c1',
      verifiedState,
      seams,
    });
    const bundle = buildLiveContextBundle({
      profile: 'chat_local',
      projectId: null,
      conversationId: 'c1',
      sources: { canonical: sources.canonical },
    });
    // The rule AND the compact state survive the local ceiling; the answer can
    // never become a definite "none" merely because later lines were trimmed.
    expect(bundle.text).toContain('APP STATE (read by the application NOW)');
    expect(bundle.text).toMatch(/Missions \(1\)|Alpha Mission/);
  });

  it('a failing producer omits its class instead of falling back', async () => {
    const sources = await gatherChatLiveContext({
      projectId: P,
      conversationId: 'c1',
      liveData: 'x',
      seams: {
        ...seams,
        listAssertions: async () => {
          throw new Error('db down');
        },
      },
    });
    expect(sources.assertions).toBeUndefined();
    // Other classes still produce; no cross-project fallback happened.
    expect((sources.canonical ?? []).length).toBeGreaterThan(0);
  });
});

describe('Stage-6 Phase 7 — pure working-set and assistant-context mappers', () => {
  it('workingSetPartsFor keeps unstamped legacy entries only with no active project', () => {
    const snapshot = [{ kind: 'task' as const, entries: [{ id: 'a', label: 'A', projectId: undefined }] }];
    expect(workingSetPartsFor(null, snapshot).map((p) => p.id)).toEqual(['a']);
    expect(workingSetPartsFor(P, snapshot)).toEqual([]);
  });

  it('assistantContextSources emits typed classes, never one blob', () => {
    const mapped = assistantContextSources(assistantContext, P, 'c1');
    expect((mapped.canonical ?? []).length).toBeGreaterThan(0);
    expect((mapped.continuity ?? []).length).toBe(1);
    expect((mapped.openLoops ?? []).length).toBe(1);
    expect((mapped.evidence ?? []).length).toBe(1);
  });
});
