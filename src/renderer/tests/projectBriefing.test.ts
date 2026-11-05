/**
 * ONE ATLAS Increment 1B — briefing gather and deterministic rendering.
 *
 * These cases drive the REAL briefing gather (mocked IPC transport only) and the
 * REAL renderer. They pin:
 *
 *   • project-scoped commitments, kept with their persisted status and without
 *     turning a conditional evaluation time into a deadline;
 *   • the ONE communications ledger, with foreign/ambiguous rows excluded;
 *   • mailbox freshness as recorded fact (never "nothing new" from an empty
 *     project ledger);
 *   • failed reads as UNKNOWN / SOURCE FAILED, never as empty;
 *   • first-run recency wording;
 *   • the briefing sections, and BYTE-IDENTICAL status-mode output.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { ALPHA_ID, BETA_ID, NOW, makeOverviewInput } from './fixtures/projectOverviewFixture';
import { buildProjectOverview } from '../lib/projectIntelligence/overview';
import { renderProjectOverview } from '../lib/projectIntelligence/render';
import { gatherProjectBriefing } from '../lib/projectIntelligence/briefing';
import { SYNC_STATE_KEY } from '../lib/communications/sync';
import type { ChangeSummary } from '../lib/projectIntelligence/types';

const DAY = 86_400_000;

const state = vi.hoisted(() => ({
  intents: [] as any[],
  communications: [] as any[],
  failIntents: false,
  failCommunications: false,
  syncRaw: null as string | null,
  failSyncRead: false,
}));

const invoke = vi.fn(async (command: string, args?: any) => {
  switch (command) {
    case 'scheduled_intent_list':
      if (state.failIntents) throw new Error('commitments unavailable');
      return state.intents;
    case 'communication_list':
      if (state.failCommunications) throw new Error('communications unavailable');
      return state.communications;
    case 'appState:get':
      if (args?.key === SYNC_STATE_KEY) {
        if (state.failSyncRead) throw new Error('sync state unavailable');
        return state.syncRaw;
      }
      return null;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  state.intents = [];
  state.communications = [];
  state.failIntents = false;
  state.failCommunications = false;
  state.syncRaw = null;
  state.failSyncRead = false;
  invoke.mockClear();
});

const EMPTY_CHANGES: ChangeSummary = {
  mode: 'none',
  baselineAt: null,
  baselineId: null,
  total: 0,
  bySource: {},
  items: [],
  deletionsDetectable: false,
};

function intent(overrides: Record<string, any> = {}) {
  return {
    id: 'intent-1',
    projectId: ALPHA_ID,
    kind: 'followup',
    title: 'Chase the RFI answer',
    detail: '',
    fireAt: NOW + 2 * DAY,
    conditionType: 'task_open',
    conditionTargetId: 'task-a4',
    action: 'notify',
    actionPayload: '',
    status: 'pending',
    firedAt: null,
    resultSummary: '',
    createdAt: NOW - 3 * DAY,
    updatedAt: NOW - 3 * DAY,
    commitmentKind: 'deferred',
    recurrenceRule: null,
    triggerKind: 'schedule',
    eventType: '',
    eventFilter: '',
    missionKind: '',
    missionStatus: '',
    missionObjective: '',
    missionTargetType: '',
    missionTargetId: '',
    missionDeadlineAt: null,
    missionLastStatus: '',
    missionLastImpact: '',
    missionMonitorImpact: false,
    ...overrides,
  };
}

function communication(overrides: Record<string, any> = {}) {
  return {
    id: 'comm-1',
    provider: 'outlook',
    account: '',
    externalId: 'ext-1',
    threadId: 'thread-1',
    kind: 'email',
    subject: 'Lift pit clarification',
    bodyText: 'BODY MUST NOT BE RENDERED',
    timestamp: NOW - 1 * DAY,
    endTimestamp: null,
    senderName: 'Anna Jónsdóttir',
    senderEmail: 'anna@example.invalid',
    participants: '[]',
    projectId: ALPHA_ID,
    associationState: 'trusted',
    associationEvidence: 'name',
    associationSource: 'name',
    associationCandidates: '[]',
    analysisState: 'analyzed',
    analysisVersion: '1',
    analysisJson: '{"summary":"x"}',
    analysisError: '',
    analysisAttempts: 1,
    analysisAt: NOW - 12 * 60 * 60 * 1000,
    dismissed: false,
    rawMetadata: '{}',
    createdAt: NOW - 1 * DAY,
    updatedAt: NOW - 1 * DAY,
    ...overrides,
  };
}

function syncState(overrides: Record<string, any> = {}) {
  return JSON.stringify({
    lastInboxSyncAt: NOW - 30 * 60 * 1000,
    lastCalendarSyncAt: 0,
    lastInboxScanned: 20,
    lastCalendarScanned: 0,
    inboxCatchUp: null,
    lastCatchUpIncomplete: null,
    lastInboxAttemptAt: NOW - 30 * 60 * 1000,
    lastInboxOk: true,
    lastInboxReason: '',
    lastCalendarAttemptAt: 0,
    lastCalendarOk: false,
    lastCalendarReason: '',
    ...overrides,
  });
}

function briefingOptions(overrides: Record<string, any> = {}) {
  const input = makeOverviewInput();
  return {
    projectId: ALPHA_ID,
    project: input.project,
    tasks: input.tasks,
    deliverables: input.deliverables,
    risks: input.risks,
    rfis: input.rfis,
    changeOrders: input.changeOrders,
    meetingMinutes: input.meetingMinutes,
    coordinationMilestones: input.coordinationMilestones,
    coordinationInterfaces: input.coordinationInterfaces,
    baseline: { mode: 'none' as const },
    changesSince: EMPTY_CHANGES,
    now: NOW,
    ...overrides,
  };
}

describe('briefing gather — commitments', () => {
  it('keeps only this project\'s non-terminal commitments, with their persisted status', async () => {
    state.intents = [
      intent({ id: 'intent-pending', status: 'pending', conditionType: 'task_open' }),
      intent({
        id: 'intent-paused',
        title: 'Call the client',
        status: 'paused',
        conditionType: 'always',
        fireAt: NOW + 5 * DAY,
      }),
      intent({ id: 'intent-fired', status: 'fired', title: 'Already fired' }),
      intent({ id: 'intent-cancelled', status: 'cancelled', title: 'Cancelled' }),
      intent({ id: 'intent-foreign', projectId: BETA_ID, title: 'DECOY COMMITMENT' }),
    ];

    const briefing = await gatherProjectBriefing(briefingOptions());

    expect(briefing.sources.commitments.state).toBe('read');
    expect(briefing.commitments.map((c) => c.id)).toEqual(['intent-pending', 'intent-paused']);
    expect(briefing.commitments.find((c) => c.id === 'intent-pending')?.status).toBe('pending');
    expect(briefing.commitments.find((c) => c.id === 'intent-paused')?.status).toBe('paused');
    expect(briefing.foreignCommitmentsDropped).toBe(1); // fired/cancelled are terminal, not foreign
    expect(briefing.commitments.map((c) => c.title).join(' ')).not.toContain('DECOY');
  });

  it('a paused Mission is never given a "Monitoring" outcome label', async () => {
    state.intents = [
      intent({
        id: 'mission-paused',
        title: 'Resolve RFI-031',
        status: 'paused',
        commitmentKind: 'mission',
        triggerKind: 'mission',
        missionKind: 'rfi_resolution',
        missionStatus: 'active',
        missionTargetType: 'rfi',
        missionTargetId: 'rfi-1',
      }),
    ];
    const briefing = await gatherProjectBriefing(briefingOptions());
    const commitment = briefing.commitments.find((c) => c.id === 'mission-paused');
    expect(commitment?.activation).toBe('paused');
    expect(commitment?.missionStatusLabel).toBeNull();
  });

  it('marks a conditional schedule as an evaluation time, not a deadline', async () => {
    state.intents = [
      intent({ id: 'conditional', conditionType: 'task_open' }),
      intent({ id: 'scheduled', conditionType: 'always' }),
    ];
    const briefing = await gatherProjectBriefing(briefingOptions());
    const conditional = briefing.commitments.find((c) => c.id === 'conditional');
    const scheduled = briefing.commitments.find((c) => c.id === 'scheduled');
    expect(conditional?.scheduledIsEvaluation).toBe(true);
    expect(conditional?.scheduledAt).toBe(NOW + 2 * DAY);
    expect(scheduled?.scheduledIsEvaluation).toBe(false);
  });

  it('reports a failed commitment read as FAILED, never as an empty register', async () => {
    state.failIntents = true;
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.commitments.state).toBe('failed');
    expect(briefing.sources.commitments.error).toContain('commitments unavailable');
    expect(briefing.commitments).toEqual([]);
    expect(briefing.unknowns.join(' ')).toContain('UNKNOWN, not an empty register');
  });
});

describe('briefing gather — recorded communications', () => {
  it('keeps only trusted rows for this project and never renders the body', async () => {
    state.communications = [
      communication({ id: 'own-1' }),
      communication({
        id: 'own-ambiguous',
        associationState: 'ambiguous',
        subject: 'AMBIGUOUS-DECOY',
      }),
      communication({
        id: 'foreign-trusted',
        projectId: BETA_ID,
        subject: 'FOREIGN-DECOY',
      }),
    ];

    const briefing = await gatherProjectBriefing(briefingOptions());

    expect(briefing.sources.communications.state).toBe('read');
    expect(briefing.communications.map((c) => c.id)).toEqual(['own-1']);
    expect(briefing.foreignCommunicationsDropped).toBe(1);
    const rendered = renderProjectOverview({
      ...buildProjectOverview(makeOverviewInput()),
      briefing,
    });
    expect(rendered).toContain('Lift pit clarification');
    expect(rendered).not.toContain('BODY MUST NOT BE RENDERED');
    expect(rendered).not.toContain('FOREIGN-DECOY');
    expect(rendered).not.toContain('AMBIGUOUS-DECOY');
  });

  it('reports a failed communications read as FAILED, never as an empty ledger', async () => {
    state.failCommunications = true;
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.communications.state).toBe('failed');
    expect(briefing.sources.communications.error).toContain('communications unavailable');
    expect(briefing.unknowns.join(' ')).toContain('UNKNOWN, not an empty register');
  });
});

describe('briefing gather — mailbox freshness and coverage', () => {
  it('distinguishes a mailbox that has never been read', async () => {
    state.syncRaw = null;
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.mailbox.state).toBe('never_read');
  });

  it('distinguishes a successfully read mailbox with zero project records', async () => {
    state.syncRaw = syncState();
    state.communications = [];
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.mailbox.state).toBe('read_ok');
    expect(briefing.sources.mailbox.lastAttemptAt).toBe(NOW - 30 * 60 * 1000);
    const rendered = renderProjectOverview({
      ...buildProjectOverview(makeOverviewInput()),
      briefing,
    });
    expect(rendered).toContain('the read succeeded');
    expect(rendered).toContain('This is not a claim that nothing new exists');
    expect(rendered).toContain('does not prove complete coverage for this project');
  });

  it('distinguishes a successfully read mailbox with project records', async () => {
    state.syncRaw = syncState();
    state.communications = [communication()];
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.mailbox.state).toBe('read_ok');
    expect(briefing.communications).toHaveLength(1);
  });

  it('reports a failed read as read_failed with its reason', async () => {
    state.syncRaw = syncState({
      lastInboxOk: false,
      lastInboxReason: 'Outlook is not running',
      lastInboxSyncAt: 0,
    });
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.mailbox.state).toBe('read_failed');
    expect(briefing.sources.mailbox.reason).toContain('Outlook is not running');
    const rendered = renderProjectOverview({
      ...buildProjectOverview(makeOverviewInput()),
      briefing,
    });
    expect(rendered).toContain('FAILED');
    expect(rendered).toContain('A failed read is not an empty mailbox');
  });

  it('reports an unreadable sync state as UNKNOWN, not never_read', async () => {
    state.syncRaw = '{not-json';
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.mailboxState.state).toBe('failed');
    expect(briefing.sources.mailbox.state).toBe('unknown');
    expect(briefing.unknowns.join(' ')).toContain('mailbox freshness is UNKNOWN');
  });

  it('reports a sync-state read failure as UNKNOWN', async () => {
    state.failSyncRead = true;
    const briefing = await gatherProjectBriefing(briefingOptions());
    expect(briefing.sources.mailboxState.state).toBe('failed');
    expect(briefing.sources.mailbox.state).toBe('unknown');
  });
});

describe('briefing gather — first-run recency', () => {
  it('counts created and modified records separately and never claims a change baseline', async () => {
    const options = briefingOptions({
      project: {
        ...makeOverviewInput().project,
        createdAt: NOW - 100 * DAY,
        updatedAt: NOW - 40 * DAY,
      },
      tasks: [
        {
          id: 'task-new',
          projectId: ALPHA_ID,
          title: 'New',
          status: 'todo',
          createdAt: NOW - 1 * DAY,
          updatedAt: NOW - 1 * DAY,
        },
        {
          id: 'task-old',
          projectId: ALPHA_ID,
          title: 'Old',
          status: 'todo',
          createdAt: NOW - 40 * DAY,
          updatedAt: NOW - 40 * DAY,
        },
        {
          id: 'task-untimed',
          projectId: ALPHA_ID,
          title: 'Untimed',
          status: 'todo',
        },
        {
          id: 'task-foreign',
          projectId: BETA_ID,
          title: 'DECOY',
          status: 'todo',
          createdAt: NOW - 1 * DAY,
          updatedAt: NOW - 1 * DAY,
        },
      ],
      deliverables: [],
      risks: [],
      rfis: [],
      changeOrders: [],
      meetingMinutes: [],
      coordinationMilestones: [],
      coordinationInterfaces: [],
    });
    const briefing = await gatherProjectBriefing(options as any);
    expect(briefing.recency.baselineMode).toBe('none');
    expect(briefing.recency.changesSinceBaseline).toBeNull();
    expect(briefing.recency.createdInWindow).toBe(1);
    expect(briefing.recency.updatedInWindow).toBe(1);
    expect(briefing.recency.withoutTimestamps).toBe(1);
    expect(briefing.unknowns.join(' ')).toContain('recency is UNKNOWN');
  });

  it('uses the review baseline for actual changes when one is recorded', async () => {
    const briefing = await gatherProjectBriefing(
      briefingOptions({
        baseline: { mode: 'recorded', mark: { at: NOW - 10 * DAY, id: 'task-a1' } },
        changesSince: { ...EMPTY_CHANGES, mode: 'recorded', total: 3 },
      }) as any
    );
    expect(briefing.recency.baselineMode).toBe('recorded');
    expect(briefing.recency.changesSinceBaseline).toBe(3);
  });
});

describe('briefing rendering', () => {
  it('adds the required sections and keeps priorities explicitly deterministic', async () => {
    state.intents = [intent()];
    state.syncRaw = syncState();
    state.communications = [communication()];
    const briefing = await gatherProjectBriefing(briefingOptions());
    const rendered = renderProjectOverview({
      ...buildProjectOverview(makeOverviewInput()),
      briefing,
    });

    expect(rendered).toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(rendered).toContain('RECENT CORRESPONDENCE — RECORDED FACTS');
    expect(rendered).toContain('RECENCY — RECORD ACTIVITY');
    expect(rendered).toContain('PRIORITIES — deterministic calculation');
    expect(rendered).toContain('suggestions, not facts and not changes');
    expect(rendered).toContain('RECOMMENDATIONS — AI suggestions');
    expect(rendered).toContain('Briefing sources: commitments read');
    // No invented completion percentage.
    expect(rendered).not.toMatch(/\b\d+(?:[.,]\d+)?\s*%/);
  });

  it('renders a never-read mailbox as UNKNOWN coverage, not zero correspondence', async () => {
    state.syncRaw = null;
    const briefing = await gatherProjectBriefing(briefingOptions());
    const rendered = renderProjectOverview({
      ...buildProjectOverview(makeOverviewInput()),
      briefing,
    });
    expect(rendered).toContain('UNKNOWN — no project-associated communication can be confirmed');
    expect(rendered).toContain('no read is recorded');
    expect(rendered).not.toContain('No project-associated communication is recorded. This is not a claim');
  });

  it('renders first-run recency honestly', async () => {
    const briefing = await gatherProjectBriefing(briefingOptions());
    const rendered = renderProjectOverview({
      ...buildProjectOverview(makeOverviewInput()),
      briefing,
    });
    expect(rendered).toContain('No recorded review baseline exists (first briefing)');
    expect(rendered).toContain('It is record activity, not a verified statement of what changed');
  });

  it('is byte-identical to the status renderer when no briefing extras are present', () => {
    const overview = buildProjectOverview(makeOverviewInput());
    const rendered = renderProjectOverview(overview);
    // Golden captured from the status renderer BEFORE briefing mode existed.
    expect(createHash('sha256').update(rendered, 'utf8').digest('hex')).toBe(
      'b2b030bbfa2ac45d497f7d2c5749738fdafe60a06795ddbb12e19a2dd76d9967'
    );
    expect(rendered).not.toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(rendered).not.toContain('RECENT CORRESPONDENCE — RECORDED FACTS');
    expect(rendered).not.toContain('RECENCY — RECORD ACTIVITY');
  });
});
