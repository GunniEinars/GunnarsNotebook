/**
 * ONE ATLAS Increment 1C — review mode through the REAL executor, handler and
 * gather (mocked IPC transport only).
 *
 * Proves:
 *   • `mode: 'review'` returns the deterministic briefing PLUS the review
 *     sections, with metadata that says what was computed and what evidence was
 *     selected;
 *   • the read is STRICTLY project-scoped — another project's rows never enter
 *     the evidence, the reconciliation or the answer;
 *   • a failed meeting-minutes read is UNKNOWN, not "no actions";
 *   • the evidence bundle is bounded and its manifest is the citation
 *     vocabulary;
 *   • the tool is READ-ONLY: no write command is ever reached;
 *   • status and briefing modes are unchanged (no review sections, no review
 *     metadata).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { classifyTurn, preflightProject } from '../lib/atlasRuntime';

const ALPHA = 'aaaaaaaa-1111-4111-8111-111111111111';
const BETA = 'bbbbbbbb-2222-4222-8222-222222222222';
const NOW = Date.now();
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const alphaProject = {
  id: ALPHA,
  name: 'Review Alpha',
  status: 'active',
  lifecycle: 'active',
  createdAt: NOW - 30 * DAY,
  updatedAt: NOW - DAY,
};
const betaProject = { ...alphaProject, id: BETA, name: 'Review Beta' };

const tasks = [
  {
    id: 'task-alpha-represented',
    projectId: ALPHA,
    title: 'Senda teikningar til Arkís',
    status: 'todo',
    assignee: 'Anna Jónsdóttir',
    dueDate: NOW + 4 * DAY,
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - DAY,
  },
  {
    id: 'task-alpha-overdue',
    projectId: ALPHA,
    title: 'Steypuvinna kjallara',
    status: 'todo',
    assignee: 'Björn',
    dueDate: NOW - 3 * DAY,
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - DAY,
  },
  // A task of ANOTHER project with the same wording as an Alpha action.
  {
    id: 'task-beta-lookalike',
    projectId: BETA,
    title: 'Tryggja brunahólfun í kjallara',
    status: 'todo',
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - DAY,
  },
];

const meetingMinutes = [
  {
    id: 'mm-alpha',
    projectId: ALPHA,
    title: 'Alpha design meeting',
    meetingDate: iso(NOW - 5 * DAY),
    data: {
      items: [
        { id: 'a-1', itemNo: '1', content: 'Senda teikningar til Arkís', actionBy: 'Anna Jónsdóttir' },
        {
          id: 'a-2',
          itemNo: '2',
          content: 'Tryggja brunahólfun í kjallara',
          actionBy: 'Björn',
          dateRequired: iso(NOW - DAY),
        },
        { id: 'a-3', itemNo: '3', content: 'Ákveðið að fresta steypu' },
      ],
    },
    createdAt: NOW - 5 * DAY,
    updatedAt: NOW - 5 * DAY,
  },
  {
    id: 'mm-beta',
    projectId: BETA,
    title: 'Beta design meeting',
    meetingDate: iso(NOW - 4 * DAY),
    data: { items: [{ id: 'b-1', itemNo: '1', content: 'Tryggja brunahólfun í kjallara' }] },
    createdAt: NOW - 4 * DAY,
    updatedAt: NOW - 4 * DAY,
  },
];

const rfiRows = [
  {
    id: 'rfi-alpha',
    projectId: ALPHA,
    rfiNo: 'RFI-004',
    subject: 'Burðarveggur',
    status: 'submitted',
    responseDue: NOW - DAY,
    createdAt: NOW - 8 * DAY,
    updatedAt: NOW - DAY,
  },
];

let calls: Array<{ command: string; args: any }> = [];
let failMinutes = false;

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
  const projectId =
    typeof args === 'string' ? args : typeof args?.projectId === 'string' ? args.projectId : '';

  switch (command) {
    case 'project:list':
      return [alphaProject, betaProject];
    case 'project:get':
      if (projectId === ALPHA) return alphaProject;
      if (projectId === BETA) return betaProject;
      return null;
    case 'task:list':
      return tasks;
    // The evidence collector reads through the snake_case command names.
    case 'task_list':
      return tasks;
    case 'risk_list':
      return [];
    case 'rfi_list':
      return rfiRows;
    case 'meeting_minutes_list':
      if (failMinutes) throw new Error('meeting minutes unavailable in this test');
      return meetingMinutes;
    case 'meetingMinutes:list':
      if (failMinutes) throw new Error('meeting minutes unavailable in this test');
      return meetingMinutes;
    case 'rfi:list':
      return rfiRows;
    case 'deliverable_list':
    case 'risk:list':
    case 'co:list':
    case 'coordinationMilestone:list':
    case 'coordinationInterface:list':
    case 'entity_link_list':
    case 'event_list':
    case 'assistant_open_loop_list':
    case 'note:list':
    case 'note_list':
      return [];
    case 'atlas_proposal_list':
      return [
        {
          id: 'prop-alpha',
          projectId: ALPHA,
          sourceKind: 'meeting',
          sourceMeetingId: 'mm-alpha',
          sourceItemToken: 'id:a-2',
          resultId: 'task-beta-lookalike',
          status: 'applied',
        },
      ];
    case 'scheduled_intent_list':
      return [];
    case 'communication_list':
      return [];
    case 'appState:get':
      return args?.key === 'communication_sync_state'
        ? JSON.stringify({
            lastInboxSyncAt: NOW - 30 * 60 * 1000,
            lastCalendarSyncAt: 0,
            lastInboxScanned: 10,
            lastCalendarScanned: 0,
            inboxCatchUp: null,
            lastCatchUpIncomplete: null,
            lastInboxAttemptAt: NOW - 30 * 60 * 1000,
            lastInboxOk: true,
            lastInboxReason: '',
            lastCalendarAttemptAt: 0,
            lastCalendarOk: false,
            lastCalendarReason: '',
          })
        : null;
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
  failMinutes = false;
  invoke.mockClear();
});

async function contextFor(message: string, activeProjectId?: string) {
  const intent = classifyTurn(message);
  const scope = await preflightProject(message, intent);
  return {
    sessionId: 'review-tool-test',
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
    { id: 'review-call', name: 'get_project_overview', args } as any,
    context
  );
}

const WRITE_COMMAND =
  /(?:^|_)(?:create|update|delete|upsert|apply|claim|mark|approve|deny|expire|publish|move|rename|link_unlink)/i;

function writeCommands(): string[] {
  return calls.map((call) => call.command).filter((command) => WRITE_COMMAND.test(command));
}

describe('get_project_overview — review mode', () => {
  it('returns briefing + review sections and the deterministic metadata', async () => {
    const message = 'Review Project Review Alpha and identify unresolved actions.';
    const context = await contextFor(message, ALPHA);
    const result = await run({ mode: 'review' }, context);

    expect(result.content).toContain('FACTS — from project records');
    expect(result.content).toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(result.content).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(result.content).toContain('RECORDED ACTIONS ALREADY REPRESENTED BY A TASK');
    expect(result.content).toContain('POTENTIALLY UNREPRESENTED ACTIONS');
    expect(result.content).toContain('EVIDENCE READ FOR THIS REVIEW');
    expect(result.content).toContain('SOURCES');

    expect(result.metadata?.overviewMode).toBe('review');
    expect(result.metadata?.review).toBe(true);
    expect(result.metadata?.readOnly).toBe(true);
    expect(result.metadata?.notApplied).toBeUndefined();
    expect(result.metadata?.reviewActionTotals).toMatchObject({
      represented: 1,
      unrepresented: 1,
      notAction: 1,
    });
    expect(result.metadata?.reviewEvidence).toMatchObject({ profile: 'project_brief' });

    // The transient interpretation packet exists on the RESULT (the controller
    // consumes it) and carries only Alpha's project-scoped sources.
    const packet = result.metadata?.reviewAnalysis as any;
    expect(packet).toBeTruthy();
    expect(packet.projectId).toBe(ALPHA);
    expect(packet.evidenceText.length).toBeGreaterThan(0);
    expect(packet.factsDigest).toContain('Review Alpha');
  });

  it('binds the NAMED project even when another project page is open', async () => {
    const message = 'Review Project Review Alpha and identify unresolved actions.';
    const context = await contextFor(message, BETA);
    expect(context.projectScope).toMatchObject({ kind: 'trusted', projectId: ALPHA });

    const result = await run({ mode: 'review' }, context);
    expect(result.metadata?.projectId).toBe(ALPHA);
    expect(result.content).toContain('Project: "Review Alpha"');
    expect(result.content).not.toContain('Review Beta');
    // Alpha's action is a CANDIDATE: Beta's identical task title must not match.
    expect(result.content).toContain(
      'Tryggja brunahólfun í kjallara'
    );
    expect(result.metadata?.reviewActionTotals?.represented).toBe(1);
    expect(result.content).not.toContain('task-beta-lookalike');
  });

  it('reports a failed meeting-minutes read as UNKNOWN, not zero actions', async () => {
    failMinutes = true;
    const message = 'Review Project Review Alpha and identify unresolved actions.';
    const context = await contextFor(message, ALPHA);
    const result = await run({ mode: 'review' }, context);

    expect(result.content).toContain('Meeting minutes: UNKNOWN — the register could not be read');
    expect(result.content).toContain('NOT a meeting with zero actions');
    expect(result.metadata?.partial).toBe(true);
    expect(
      (result.metadata?.sourceFailures as Array<{ source: string }>).some(
        (failure) => failure.source === 'meeting_minutes'
      )
    ).toBe(true);
    // A failed source must not advance the completed-review baseline.
    expect(result.metadata?.reviewMark).toBeUndefined();
  });

  it('bounds the evidence selection and keeps it project-scoped', async () => {
    const message = 'Review Project Review Alpha and identify unresolved actions.';
    const context = await contextFor(message, ALPHA);
    const result = await run({ mode: 'review' }, context);
    const packet = result.metadata?.reviewAnalysis as any;
    const evidence = result.metadata?.reviewEvidence as any;

    expect(evidence.usedChars).toBeGreaterThan(0);
    expect(evidence.usedChars).toBeLessThanOrEqual(evidence.budgetChars + 200);
    expect(packet.evidenceText).not.toContain('Review Beta');
    expect(packet.evidenceText).not.toContain('task-beta-lookalike');
    // Every supplied source id comes from the project-scoped read.
    expect(packet.sources.length).toBeGreaterThan(0);
    for (const source of packet.sources as Array<{ id: string }>) {
      expect(['task-alpha-represented', 'task-alpha-overdue', 'rfi-alpha', 'mm-alpha']).toContain(
        source.id
      );
    }
    expect(evidence.sourceIdCount).toBe(packet.sources.length);
  });

  it('never reaches a write command', async () => {
    const message = 'Review Project Review Alpha and identify unresolved actions.';
    const context = await contextFor(message, ALPHA);
    await run({ mode: 'review' }, context);
    expect(writeCommands()).toEqual([]);
    expect(calls.some((call) => call.command === 'task:create')).toBe(false);
  });

  it('leaves status and briefing output unchanged', async () => {
    const message = 'Review Project Review Alpha and identify unresolved actions.';
    const context = await contextFor(message, ALPHA);

    const status = await run({}, context);
    expect(status.metadata?.review).toBeUndefined();
    expect(status.metadata?.reviewAnalysis).toBeUndefined();
    expect(status.content).not.toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');

    const briefing = await run({ mode: 'briefing' }, context);
    expect(briefing.metadata?.briefing).toBe(true);
    expect(briefing.metadata?.review).toBeUndefined();
    expect(briefing.content).toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(briefing.content).not.toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
  });
});
