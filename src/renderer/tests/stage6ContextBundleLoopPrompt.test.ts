/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7 FIX, INTEGRATION TEST A: THE FINAL LOOP PROMPT.
 *
 * Kimi found the Phase-7 loop coverage stopped at `profileAllowsCandidate` and
 * `buildContextBundle` — it never inspected the FINAL prompt the loop model
 * receives. This drives the exact production seams:
 *
 *   buildLoopRecalledContext(projectId)  → the real `loop`-profile bundle, and
 *   buildUserPrompt(...)                 → the final user prompt text.
 *
 * The loop's FROZEN observation/state channel (project/register/calendar
 * sections built inside `buildUserPrompt`) is untouched — this test only proves
 * that no DISALLOWED recalled-context class leaks into the final prompt:
 * durable user memory, conversation continuity, a model-generated history
 * summary, or any generic generated narrative.
 */

import { describe, it, expect, vi } from 'vitest';

const loopRows = vi.hoisted(() => ({ rows: [] as import('../lib/bindings').AssistantOpenLoop[] }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string) => {
      if (command === 'assistant_open_loop_list') return loopRows.rows;
      return null;
    },
    listen: async () => () => {},
  },
}));

import { buildLoopRecalledContext, buildUserPrompt } from '../lib/autonomousAgent/planningLayer';
import { buildLiveContextBundle, renderLiveContextBlock } from '../lib/context';
import type { LiveContextSources } from '../lib/context';
import type { AgentObservation, AgentGoal } from '../lib/autonomousAgent/types';
import type { AssistantOpenLoop } from '../lib/bindings';

const P = 'aaaaaaaa-1111-4111-8111-111111111111';
const CONV = 'conv-loop';

const LOOP_ID = 'loop-1';
const LOOP_SUMMARY = 'Chase';

const ASSERTION_TEXT = 'Remember the user always wants written confirmation';
const CONTINUITY_TEXT = 'Earlier we talked about the basement stair';
const GENERATED_TEXT = 'Atlas generated digest prose about the schedule';

function loopRow(over: Partial<AssistantOpenLoop> = {}): AssistantOpenLoop {
  return {
    id: LOOP_ID,
    projectId: P,
    kind: 'waiting_on',
    state: 'waiting',
    summary: LOOP_SUMMARY,
    detail: '',
    ownerKind: 'unknown',
    ownerContactId: null,
    ownerName: '',
    waitingOnContactId: null,
    waitingOnName: 'Arkís',
    dueAt: null,
    canonicalEntityType: '',
    canonicalEntityId: '',
    sourceKind: 'communication',
    sourceId: 'comm-1',
    sourceQuote: 'we will send it',
    sourceAt: null,
    dedupeKey: 'k',
    createdAt: 1,
    updatedAt: 1,
    lastEvidenceAt: null,
    resolvedAt: null,
    resolutionSourceId: null,
    resolutionNote: '',
    ...over,
  };
}

const GOALS: AgentGoal[] = [
  { id: 'g1', projectId: P, description: 'Keep the project moving', status: 'active', createdAt: 0, updatedAt: 0, steps: [] },
];

function observation(): AgentObservation {
  return {
    projectId: P,
    projectName: 'Menningarhúsið',
    taskSummary: { total: 0, todo: 0, inProgress: 0, done: 0, overdue: 0 },
    deadlineSummary: { upcoming7d: 0, upcoming30d: 0, overdue: 0 },
    docSummary: { kbCount: 0, folderAttached: false, docCount: 0 },
    briefSummary: { hasBrief: false, phase: 'design', lastUpdated: null },
    stalledItems: 0,
    recentChanges: 0,
    overdueTasks: [],
    stalledTasks: [],
    upcomingTasks: [],
    rfiSummary: { openCount: 0, overdueCount: 0, topOverdue: [] },
    transmittalSummary: { pendingCount: 0, topPending: [] },
    riskSummary: { openCount: 0, criticalCount: 0, highCount: 0, topRisks: [] },
    submittalSummary: { pendingReviewCount: 0, overdueCount: 0, topOverdue: [] },
    changeOrderSummary: { pendingCount: 0, stalePendingCount: 0, pendingCostImpact: 0, topPending: [] },
    procurementSummary: { packageCount: 0, packagesAtRisk: 0, bidsExpiringSoon: 0, bidsExpired: 0, overdueQueries: 0, topSignals: [] },
    coordinationSummary: {
      interfaceCount: 0,
      blockedCount: 0,
      overdueCount: 0,
      dueSoonCount: 0,
      gateAtRiskCount: 0,
      nextGate: null,
      topSignals: [],
    },
    urgencyScore: 5,
    healthScore: 90,
  };
}

describe('Stage-6 Phase 7 — Integration A: the final loop prompt', () => {
  it('the LIVE producer supplies only open loops (profile=loop)', async () => {
    loopRows.rows = [loopRow()];
    const recalled = await buildLoopRecalledContext(P);
    expect(recalled).toContain('[kind:open_loop]');
    expect(recalled).toContain(LOOP_SUMMARY);
    expect(recalled).toContain(`[id:${LOOP_ID}]`);
  });

  it('a mixed source set loses every disallowed class, and the FINAL prompt text proves it', async () => {
    loopRows.rows = [loopRow()];
    // A source set that WOULD leak if the loop profile were permissive.
    const poisoned: LiveContextSources = {
      openLoops: [{ id: LOOP_ID, body: `[waiting_on] ${LOOP_SUMMARY}`, projectId: P }],
      canonical: [{ id: 'state-1', body: 'Project is active.', projectId: P }],
      assertions: [
        {
          id: 'assert-1',
          scope: 'project',
          projectId: P,
          content: ASSERTION_TEXT,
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
        },
      ],
      continuity: [
        {
          id: `history:${CONV}`,
          body: CONTINUITY_TEXT,
          conversationId: CONV,
          projectId: P,
          provenance: {
            sourceClass: 'model_narrative',
            evidenceBasis: 'model_interpretation',
            epistemic: 'inferred',
            currentness: 'unknown',
          },
          modelGenerated: true,
        },
      ],
      evidence: [
        {
          id: 'digest-1',
          body: GENERATED_TEXT,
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

    const bundle = buildLiveContextBundle({
      profile: 'loop',
      projectId: P,
      conversationId: CONV,
      // Force the broader cloud caps: if the exclusion held under the widest
      // budget it is a profile rule, not a local ceiling.
      runtime: 'cloud',
      sources: poisoned,
    });
    const recalledContext = renderLiveContextBlock(bundle);

    // The recalled block keeps permitted loop material…
    expect(recalledContext).toContain('[kind:open_loop]');
    expect(recalledContext).toContain(LOOP_SUMMARY);
    expect(recalledContext).toContain('[kind:canonical_state]');
    // …and carries no disallowed class.
    expect(recalledContext).not.toContain(ASSERTION_TEXT);
    expect(recalledContext).not.toContain(CONTINUITY_TEXT);
    expect(recalledContext).not.toContain(GENERATED_TEXT);
    expect(recalledContext).not.toContain('durable_user_memory');
    expect(recalledContext).not.toContain('conversation_continuity');
    expect(recalledContext).not.toContain('[model-generated]');

    // THE FINAL PROMPT — the exact production seam Kimi found uninspected.
    const prompt = buildUserPrompt(observation(), GOALS, '', undefined, undefined, undefined, 1, '', '', {
      recalledContext,
    });
    expect(prompt).toContain('RECALLED CONTEXT');
    expect(prompt).toContain(LOOP_SUMMARY);
    expect(prompt).toContain(`[id:${LOOP_ID}]`);
    for (const forbidden of [ASSERTION_TEXT, CONTINUITY_TEXT, GENERATED_TEXT, '[model-generated]']) {
      expect(prompt, `final loop prompt leaked: ${forbidden}`).not.toContain(forbidden);
    }
    expect(prompt).not.toContain('[kind:durable_user_memory]');
    expect(prompt).not.toContain('[kind:conversation_continuity]');
  });

  it('the final prompt carries the LIVE producer block with permitted material only', async () => {
    loopRows.rows = [loopRow()];
    const recalledContext = await buildLoopRecalledContext(P);
    const prompt = buildUserPrompt(observation(), GOALS, '', undefined, undefined, undefined, 1, '', '', {
      recalledContext,
    });
    expect(prompt).toContain(LOOP_SUMMARY);
    expect(prompt).not.toContain('[model-generated]');
    expect(prompt).not.toContain('[kind:durable_user_memory]');
    expect(prompt).not.toContain('[kind:conversation_continuity]');
  });
});
