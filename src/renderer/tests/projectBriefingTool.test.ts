/**
 * ONE ATLAS Increment 1B — `get_project_overview` mode: 'briefing' through the
 * REAL executor and project binding.
 *
 * The status mode is the existing behaviour and remains the default. Briefing
 * mode adds the extras without changing binding, scoping, refusal or read-only
 * semantics. A failed briefing source is partial and cannot produce a review
 * mark. No write command is ever reached.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { classifyTurn, preflightProject } from '../lib/atlasRuntime';
import {
  ALPHA_ID,
  BETA_ID,
  betaProject,
  makeOverviewInput,
} from './fixtures/projectOverviewFixture';
import { SYNC_STATE_KEY } from '../lib/communications/sync';

const fixture = makeOverviewInput();
const alphaProjectRow = { ...fixture.project, name: 'Alpha Project' };
const betaProjectRow = { ...betaProject, name: 'Beta Project' };

const READ_COMMANDS = new Set([
  'project:list',
  'project:get',
  'task:list',
  'deliverable_list',
  'risk:list',
  'rfi:list',
  'co:list',
  'meetingMinutes:list',
  'coordinationMilestone:list',
  'coordinationInterface:list',
  'entity_link_list',
  'scheduled_intent_list',
  'communication_list',
  'note:list',
  'appState:get',
]);

let calls: Array<{ command: string; args: any }> = [];
let failCommitments = false;
let failCommunications = false;
let syncRaw: string | null = null;

const commitment = {
  id: 'intent-brief-1',
  projectId: ALPHA_ID,
  kind: 'followup',
  title: 'Chase the lift-pit answer',
  detail: '',
  fireAt: fixture.now + 2 * 86_400_000,
  conditionType: 'task_open',
  conditionTargetId: 'task-a4',
  action: 'notify',
  actionPayload: '',
  status: 'pending',
  firedAt: null,
  resultSummary: '',
  createdAt: fixture.now - 2 * 86_400_000,
  updatedAt: fixture.now - 2 * 86_400_000,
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
};

const communication = {
  id: 'comm-brief-1',
  provider: 'outlook',
  account: '',
  externalId: 'ext-brief-1',
  threadId: 'thread-brief-1',
  kind: 'email',
  subject: 'Lift pit clarification',
  bodyText: 'THIS BODY MUST NOT BE SHOWN',
  timestamp: fixture.now - 86_400_000,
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
  analysisAt: fixture.now - 12 * 60 * 60 * 1000,
  dismissed: false,
  rawMetadata: '{}',
  createdAt: fixture.now - 86_400_000,
  updatedAt: fixture.now - 86_400_000,
};

const decoyCommunication = {
  ...communication,
  id: 'comm-decoy',
  externalId: 'ext-decoy',
  projectId: BETA_ID,
  subject: 'DECOY COMMUNICATION',
};

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
  const projectId =
    typeof args === 'string' ? args : typeof args?.projectId === 'string' ? args.projectId : '';
  switch (command) {
    case 'project:list':
      return [alphaProjectRow, betaProjectRow];
    case 'project:get':
      if (projectId === ALPHA_ID) return alphaProjectRow;
      if (projectId === BETA_ID) return betaProjectRow;
      return null;
    case 'task:list':
      return [...fixture.tasks];
    case 'deliverable_list':
      return [...fixture.deliverables];
    case 'risk:list':
      return [...fixture.risks];
    case 'rfi:list':
      return [...fixture.rfis];
    case 'co:list':
      return [...fixture.changeOrders];
    case 'meetingMinutes:list':
      return [...fixture.meetingMinutes];
    case 'coordinationMilestone:list':
      return [...fixture.coordinationMilestones];
    case 'coordinationInterface:list':
      return [...fixture.coordinationInterfaces];
    case 'entity_link_list':
      return [...(fixture.entityLinks ?? [])];
    case 'scheduled_intent_list':
      if (failCommitments) throw new Error('commitments unavailable');
      return [commitment, { ...commitment, id: 'intent-foreign', projectId: BETA_ID }];
    case 'communication_list':
      if (failCommunications) throw new Error('communications unavailable');
      return [communication, decoyCommunication];
    case 'note:list':
    case 'note_list':
      return [];
    case 'appState:get':
      if (args?.key === SYNC_STATE_KEY) return syncRaw;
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
  calls = [];
  failCommitments = false;
  failCommunications = false;
  syncRaw = JSON.stringify({
    lastInboxSyncAt: fixture.now - 30 * 60 * 1000,
    lastCalendarSyncAt: 0,
    lastInboxScanned: 10,
    lastCalendarScanned: 0,
    inboxCatchUp: null,
    lastCatchUpIncomplete: null,
    lastInboxAttemptAt: fixture.now - 30 * 60 * 1000,
    lastInboxOk: true,
    lastInboxReason: '',
    lastCalendarAttemptAt: 0,
    lastCalendarOk: false,
    lastCalendarReason: '',
  });
  invoke.mockClear();
});

async function contextFor(message: string, activeProjectId?: string) {
  const intent = classifyTurn(message);
  const scope = await preflightProject(message, intent);
  return {
    sessionId: 'briefing-tool-test',
    rawUserMessage: message,
    projectScope: scope,
    namedProjectId: scope.kind === 'trusted' ? scope.projectId : undefined,
    namedProjectName: scope.kind === 'trusted' ? scope.projectName : undefined,
    projectId: activeProjectId,
  };
}

async function run(args: Record<string, unknown>, context: any) {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute(
    { id: 'briefing-call', name: 'get_project_overview', args } as any,
    context
  );
}

function unexpectedReads(): string[] {
  return calls
    .map((call) => call.command)
    .filter((command) => !READ_COMMANDS.has(command));
}

const BRIEFING_REQUEST = 'Give me a complete briefing on Alpha Project';

describe('get_project_overview — mode defaults and status compatibility', () => {
  it('an omitted mode is the existing status answer and reads no briefing source', async () => {
    const context = await contextFor('Hvað er staðan á verkefninu Alpha Project?', ALPHA_ID);
    const withoutMode = await run({}, context);
    const explicitStatus = await run({ mode: 'status' }, context);

    expect(withoutMode.metadata?.overviewMode).toBe('status');
    expect(withoutMode.metadata?.briefing).toBeUndefined();
    expect(withoutMode.content).toBe(explicitStatus.content);
    expect(withoutMode.content).not.toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(withoutMode.content).not.toContain('RECENT CORRESPONDENCE — RECORDED FACTS');
    expect(calls.some((call) => call.command === 'scheduled_intent_list')).toBe(false);
    expect(calls.some((call) => call.command === 'communication_list')).toBe(false);
  });

  it('refuses an unrecognised mode before reading any register', async () => {
    const context = await contextFor('Hvað er staðan á verkefninu Alpha Project?', ALPHA_ID);
    calls = [];
    const result = await run({ mode: 'brief' }, context);
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('INVALID_ARGUMENT');
    expect(result.content).toContain('"mode" must be "status", "briefing" or "review"');
    expect(calls.some((call) => call.command === 'task:list')).toBe(false);
  });
});

describe('get_project_overview — briefing mode', () => {
  it('binds the named project, adds the extras, and never reaches a write', async () => {
    const context = await contextFor(BRIEFING_REQUEST, BETA_ID); // on Beta's page
    expect(context.projectScope).toMatchObject({ kind: 'trusted', projectId: ALPHA_ID });

    const result = await run({ mode: 'briefing' }, context);

    expect(result.metadata?.projectId).toBe(ALPHA_ID);
    expect(result.metadata?.overviewMode).toBe('briefing');
    expect(result.metadata?.briefing).toBe(true);
    expect(result.metadata?.readOnly).toBe(true);
    expect(result.metadata?.partial).toBe(false);
    expect(result.metadata?.reviewMark).toMatchObject({ at: expect.any(Number), id: expect.any(String) });

    expect(result.content).toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(result.content).toContain('RECENT CORRESPONDENCE — RECORDED FACTS');
    expect(result.content).toContain('Chase the lift-pit answer');
    expect(result.content).toContain('persisted status: pending');
    expect(result.content).toContain('condition evaluated');
    expect(result.content).toContain('not a due date');
    expect(result.content).toContain('Lift pit clarification');
    expect(result.content).toContain('interpretation stored');
    expect(result.content).toContain('the read succeeded');

    // Project-scoped: no Decoy row or body. Every project read was for Alpha.
    expect(result.content).not.toContain('DECOY');
    expect(result.content).not.toContain('THIS BODY MUST NOT BE SHOWN');
    expect(result.content).not.toContain(BETA_ID);
    const scopedReads = calls.filter((call) =>
      ['task:list', 'scheduled_intent_list', 'communication_list'].includes(call.command)
    );
    expect(scopedReads.length).toBeGreaterThanOrEqual(3);
    for (const call of scopedReads) {
      expect(call.args?.projectId).toBe(ALPHA_ID);
    }
    expect(unexpectedReads()).toEqual([]);
  });

  it('a failed briefing source is partial, UNKNOWN and cannot advance the review baseline', async () => {
    failCommunications = true;
    const context = await contextFor(BRIEFING_REQUEST, ALPHA_ID);
    const result = await run({ mode: 'briefing' }, context);

    expect(result.metadata?.partial).toBe(true);
    expect(result.metadata?.reviewMark).toBeUndefined();
    expect(result.metadata?.sourceFailures).toEqual(
      expect.arrayContaining([{ source: 'communications', error: expect.stringContaining('unavailable') }])
    );
    expect(result.content).toContain('RECENT CORRESPONDENCE — RECORDED FACTS');
    expect(result.content).toContain('could not be read');
    expect(result.content).toContain('NOT an empty register');
    expect(unexpectedReads()).toEqual([]);
  });

  it('a failed commitment source is reported, not treated as an empty register', async () => {
    failCommitments = true;
    const context = await contextFor(BRIEFING_REQUEST, ALPHA_ID);
    const result = await run({ mode: 'briefing' }, context);
    expect(result.metadata?.partial).toBe(true);
    expect(result.metadata?.reviewMark).toBeUndefined();
    expect(result.content).toContain('UNKNOWN — the project commitments could not be read');
    expect(result.content).toContain('This is NOT an empty register');
  });

  it('a never-read mailbox is partial coverage and does not advance the baseline', async () => {
    syncRaw = null;
    const context = await contextFor(BRIEFING_REQUEST, ALPHA_ID);
    const result = await run({ mode: 'briefing' }, context);
    expect(result.metadata?.partial).toBe(true);
    expect(result.metadata?.briefingCoverageUnknown).toBe(true);
    expect(result.metadata?.reviewMark).toBeUndefined();
    expect(result.content).toContain('no read is recorded');
    expect(result.content).toContain('coverage is UNKNOWN');
  });

  it('refuses an ambiguous project before any register or briefing read', async () => {
    const context = await contextFor(
      'Give me a complete briefing on Alpha Project and Beta Project',
      ALPHA_ID
    );
    calls = [];
    const result = await run({ mode: 'briefing' }, context);
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('Could not identify which project');
    expect(calls.some((call) => call.command === 'task:list')).toBe(false);
    expect(calls.some((call) => call.command === 'scheduled_intent_list')).toBe(false);
  });
});
