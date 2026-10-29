/**
 * B3 P-9 — meeting proposal application through the ONE canonical executor.
 *
 * These tests drive the PRODUCTION `approveAndApplyProposal` / `toolExecutor`
 * path against a mocked IPC transport. They prove the TypeScript half:
 * trusted-context selection, model-field stripping, claim/dispatch ordering,
 * authoritative outcome classification, and strict UNKNOWN/no-retry.
 *
 * The SQLite atomicity, claim CAS and recovery properties are proven separately
 * in `src-tauri/src/commands/meeting_proposals.rs` against a real on-disk
 * database. A mock cannot substitute for that.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { toolExecutor } from '../lib/toolExecutor';
import {
  approveAndApplyProposal,
  meetingProposalHighImpactRefusal,
  recoverMeetingProposals,
} from '../lib/actionProposals';
import { originRequiresHumanApproval, requiresHumanApproval } from '../lib/humanApproval';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { testAuthority } from './helpers/testAuthority';

const hoisted = vi.hoisted(() => {
  const state: any = {
    proposal: null,
    linkedTask: null,
    projectReads: [] as Array<'active' | 'frozen' | 'throw'>,
    taskList: [] as any[],
    taskCreateImpl: null as null | ((payload: any) => Promise<any>),
    outcomeThrows: false,
    activity: [] as any[],
    activityThrows: false,
    calls: {
      claim: [] as any[],
      dispatch: [] as any[],
      expire: [] as any[],
      fail: [] as any[],
      taskCreate: [] as any[],
      outcome: 0,
      recover: [] as any[],
    },
  };
  return { state, invoke: vi.fn() };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => hoisted.invoke(command, args),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/atlasActivity', () => ({
  recordAtlasActivity: (input: any) => {
    if (hoisted.state.activityThrows) throw new Error('the Activity writer is unavailable');
    hoisted.state.activity.push(input);
  },
  resolveActivityForSource: async () => 0,
  loadAtlasActivity: async () => [],
  acknowledgeActivity: async () => {},
  loadAttentionCount: async () => 0,
  activityEventLabel: (value: string) => value,
  renderActivityForUser: () => '',
  isActivityEventType: () => true,
  activityEntry: () => undefined,
  ATLAS_ACTIVITY_REGISTRY: [],
  ATLAS_ACTIVITY_TYPES: [],
}));

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const MEETING = 'm-1';
const TITLE = 'Steypa í kjallara';

function proposal(overrides: Record<string, unknown> = {}) {
  return {
    id: 'prop-1',
    projectId: PROJECT,
    sourceKind: 'meeting',
    commitmentId: '',
    missionKind: '',
    sourceActivityId: '',
    sourceCommunicationId: '',
    actionType: 'create_task',
    toolName: 'create_task',
    toolArgs: JSON.stringify({ title: TITLE, projectId: PROJECT }),
    reason: '',
    evidenceText: 'Steypa í kjallara',
    targetType: '',
    targetId: '',
    status: 'pending',
    dedupeKey: 'd',
    createdAt: 1,
    approvedAt: null,
    appliedAt: null,
    failedAt: null,
    failureReason: '',
    sourceMeetingId: MEETING,
    sourceItemKey: 'id:i-1',
    sourceItemRef: 'item 1',
    sourceItemToken: 'id:i-1',
    sourceItemTextHash: 'h',
    sourceQuote: 'steypa',
    sourceQuoteOffset: 0,
    sourceMeetingUpdatedAt: 1,
    sourceMeetingDate: '',
    sourceExtractionEngine: 'cloud',
    sourceExtractionVersion: 'b3.v1',
    valueKey: 'steypa í kjallara',
    supersedeKey: 's',
    occurrenceId: '',
    certainty: 'confirmed',
    fieldEvidence: '{}',
    dispatchStartedAt: null,
    resultType: '',
    resultId: '',
    resultSummary: '',
    claimOwner: '',
    claimToken: '',
    claimLeaseUntil: null,
    ...overrides,
  } as any;
}

function project(state: 'active' | 'frozen' | 'throw') {
  if (state === 'throw') throw new Error('database is unavailable');
  return {
    id: PROJECT,
    name: 'Project',
    status: 'active',
    lifecycle: state === 'frozen' ? 'frozen' : 'active',
    lifecycleChangedAt: state === 'frozen' ? 222 : null,
  };
}

function outcomeFromState() {
  const p = hoisted.state.proposal;
  const task = hoisted.state.linkedTask;
  // The Rust outcome command reconciles an `approved` row that already has a
  // link to `applied` from the linked row. Mirror that here so the mock agrees
  // with the command (a mock that disagrees certifies a bug).
  const status = p.status === 'approved' && task ? 'applied' : p.status;
  return {
    proposalId: p.id,
    status,
    proposalProjectId: PROJECT,
    sourceMeetingId: MEETING,
    claimOwner: p.claimOwner,
    claimToken: p.claimToken,
    claimLeaseUntil: p.claimLeaseUntil,
    dispatchStartedAt: p.dispatchStartedAt,
    linkedTaskId: task?.id ?? '',
    linkedTaskTitle: task?.title ?? '',
    linkedTaskProjectId: task?.projectId ?? '',
    resultType: p.resultType,
    resultId: p.resultId,
    resultSummary: p.resultSummary,
    failureReason: p.failureReason,
    appliedAt: p.appliedAt,
    readAt: Date.now(),
  };
}

function installHandler() {
  hoisted.invoke.mockImplementation(async (command: string, args: any) => {
    switch (command) {
      case 'project:get': {
        const state = hoisted.state.projectReads.shift() ?? 'active';
        return project(state);
      }
      case 'task:list':
        return [...hoisted.state.taskList];
      case 'task:create': {
        hoisted.state.calls.taskCreate.push(args);
        if (hoisted.state.taskCreateImpl) {
          return await hoisted.state.taskCreateImpl(args);
        }
        const task = {
          id: 'task-1',
          projectId: args.projectId,
          title: args.title,
          status: 'todo',
        };
        hoisted.state.linkedTask = task;
        return task;
      }
      case 'atlas_proposal_get':
        return { ...hoisted.state.proposal };
      case 'atlas_meeting_proposal_claim': {
        hoisted.state.calls.claim.push(args);
        const p = hoisted.state.proposal;
        if (p.status !== 'pending') return false;
        p.status = 'approved';
        p.claimOwner = args.owner;
        p.claimToken = args.token;
        p.claimLeaseUntil = args.leaseUntil;
        return true;
      }
      case 'atlas_meeting_proposal_dispatch': {
        hoisted.state.calls.dispatch.push(args);
        const p = hoisted.state.proposal;
        if (
          p.status !== 'approved' ||
          p.claimToken !== args.token ||
          p.dispatchStartedAt != null
        ) {
          return false;
        }
        p.dispatchStartedAt = Date.now();
        return true;
      }
      case 'atlas_meeting_proposal_expire': {
        hoisted.state.calls.expire.push(args);
        // Mirror the Rust M3 contract: only pending (no token) and approved
        // (owning token) may be expired; a terminal expected state is refused.
        if (args.expectedStatus !== 'pending' && args.expectedStatus !== 'approved') {
          throw new Error('a terminal meeting proposal cannot be expired');
        }
        if (args.expectedStatus === 'pending' && args.claimToken !== '') {
          throw new Error('a pending expiry takes no claim token');
        }
        if (args.expectedStatus === 'approved' && !args.claimToken) {
          throw new Error('an approved expiry requires its claim token');
        }
        const p = hoisted.state.proposal;
        if (p.status !== args.expectedStatus || p.claimToken !== args.claimToken) return false;
        p.status = 'expired';
        p.failureReason = args.reason;
        return true;
      }
      case 'atlas_meeting_proposal_fail': {
        hoisted.state.calls.fail.push(args);
        const p = hoisted.state.proposal;
        if (p.status !== 'approved' || p.claimToken !== args.claimToken) return false;
        p.status = 'failed';
        p.failureReason = args.reason;
        p.resultType = args.resultType;
        p.resultId = args.resultId;
        p.resultSummary = args.resultSummary;
        return true;
      }
      case 'atlas_meeting_proposal_outcome': {
        hoisted.state.calls.outcome += 1;
        if (hoisted.state.outcomeThrows) throw new Error('outcome read failed');
        return outcomeFromState();
      }
      case 'atlas_meeting_proposal_recover':
        hoisted.state.calls.recover.push(args);
        return {
          meetingId: args.meetingId,
          examined: 0,
          reconciledApplied: 0,
          failed: 0,
          skipped: 0,
          truncated: false,
          nextCursor: null,
          rows: [],
          readAt: Date.now(),
        };
      default:
        return null;
    }
  });
}

beforeEach(() => {
  hoisted.state.proposal = proposal();
  hoisted.state.linkedTask = null;
  hoisted.state.projectReads = [];
  hoisted.state.taskList = [];
  hoisted.state.taskCreateImpl = null;
  hoisted.state.outcomeThrows = false;
  hoisted.state.activity = [];
  hoisted.state.activityThrows = false;
  hoisted.state.calls = {
    claim: [],
    dispatch: [],
    expire: [],
    fail: [],
    taskCreate: [],
    outcome: 0,
    recover: [],
  };
  installHandler();
  hoisted.invoke.mockClear();
});

describe('B3 P-9 — the authoritative outcome wins over the executor text', () => {
  it('reports applied after a lost IPC response when the link committed', async () => {
    hoisted.state.taskCreateImpl = async (payload: any) => {
      hoisted.state.linkedTask = {
        id: 'task-1',
        projectId: payload.projectId,
        title: payload.title,
      };
      hoisted.state.proposal.status = 'applied';
      hoisted.state.proposal.appliedAt = Date.now();
      hoisted.state.proposal.resultType = 'task';
      hoisted.state.proposal.resultId = 'task-1';
      hoisted.state.proposal.resultSummary = payload.title;
      throw new Error('the invoke response was lost');
    };

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('applied');
    expect(result.message).toContain('Applied');
    expect(result.message).toContain(TITLE);
    expect(result.message).not.toContain('Nothing was changed');
    expect(hoisted.state.calls.taskCreate).toHaveLength(1);
    expect(hoisted.state.calls.fail).toHaveLength(0);
  });

  it('reports applied when the executor returns a notApplied result but the link exists', async () => {
    hoisted.state.taskCreateImpl = async (payload: any) => {
      hoisted.state.linkedTask = { id: 'task-1', projectId: payload.projectId, title: payload.title };
      hoisted.state.proposal.status = 'applied';
      hoisted.state.proposal.resultType = 'task';
      hoisted.state.proposal.resultId = 'task-1';
      hoisted.state.proposal.resultSummary = payload.title;
      return { id: 'task-1', projectId: payload.projectId, title: payload.title };
    };

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });
    expect(result.ok).toBe(true);
    expect(result.status).toBe('applied');
  });

  it('re-reads when a failure CAS loses to a concurrent applied row (INV-C5)', async () => {
    hoisted.state.taskCreateImpl = async () => {
      throw new Error('the transaction rolled back');
    };
    const base = hoisted.invoke.getMockImplementation()!;
    hoisted.invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'atlas_meeting_proposal_fail') {
        // Another actor changed the row between the outcome read and the CAS.
        hoisted.state.proposal.status = 'applied';
        hoisted.state.proposal.resultType = 'task';
        hoisted.state.proposal.resultId = 'task-race';
        hoisted.state.linkedTask = { id: 'task-race', projectId: PROJECT, title: TITLE };
        return false;
      }
      return base(command, args);
    });

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('applied');
    expect(result.message).toContain(TITLE);
    expect(result.message).not.toContain('Nothing was changed');
  });

  it('treats a link with a failed status as a conflict, not a normal failure', async () => {
    const base = hoisted.invoke.getMockImplementation()!;
    hoisted.invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'atlas_meeting_proposal_outcome') {
        return {
          ...outcomeFromState(),
          status: 'failed',
          linkedTaskId: 'task-fault',
          linkedTaskTitle: TITLE,
        };
      }
      return base(command, args);
    });

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('conflict');
    expect(result.message).toContain('data fault');
    expect(result.message).not.toContain('Nothing was changed');
  });

  it('never says "Nothing was changed" when the outcome cannot be read', async () => {
    hoisted.state.outcomeThrows = true;

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('unknown');
    expect(result.message).not.toContain('Nothing was changed');
    expect(result.message.toLowerCase()).toContain('could not confirm');
    expect(hoisted.state.calls.taskCreate).toHaveLength(1);
    expect(hoisted.state.calls.fail).toHaveLength(0);
    expect(hoisted.state.calls.expire).toHaveLength(0);
  });
});

describe('B3 P-9 — proven no-write outcomes', () => {
  it('classifies a duplicate-title skip as failed/existing, not success', async () => {
    hoisted.state.taskList = [{ id: 'task-existing', title: TITLE, status: 'todo' }];

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('failed');
    expect(result.message).toContain('already represented');
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
    expect(hoisted.state.calls.fail).toHaveLength(1);
    expect(hoisted.state.calls.fail[0]).toMatchObject({
      resultType: 'existing',
      resultId: 'task-existing',
    });
  });

  it('expires on a pre-handler lifecycle refusal after dispatch', async () => {
    hoisted.state.projectReads = ['active', 'active', 'frozen'];

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('expired');
    expect(result.message).toContain('frozen');
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
    expect(hoisted.state.calls.expire).toHaveLength(1);
    expect(hoisted.state.calls.expire[0]).toMatchObject({
      expectedStatus: 'approved',
    });
  });

  it('treats PROJECT_UNREADABLE as UNKNOWN and does not mark the claim failed', async () => {
    hoisted.state.projectReads = ['active', 'active', 'throw'];

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('unknown');
    expect(result.message).not.toContain('Nothing was changed');
    expect(hoisted.state.calls.fail).toHaveLength(0);
  });

  it('marks a proven no-commit as failed and never claims success', async () => {
    hoisted.state.taskCreateImpl = async () => {
      throw new Error('the transaction rolled back');
    };

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('failed');
    expect(result.message).toContain('no task exists');
    expect(result.message).toContain('Nothing was changed');
    expect(hoisted.state.calls.fail).toHaveLength(1);
    expect(hoisted.state.calls.fail[0].resultType).toBe('');
  });
});

describe('B3 P-9 — authority and identity', () => {
  it('refuses a review project that is not the proposal project, before claim', async () => {
    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: 'another-project' });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('refused');
    expect(result.message).toContain('Nothing was changed');
    expect(hoisted.state.calls.claim).toHaveLength(0);
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
    expect(hoisted.state.proposal.status).toBe('pending');
  });

  it('expires a frozen-action project mismatch before claim', async () => {
    hoisted.state.proposal.toolArgs = JSON.stringify({ title: TITLE, projectId: 'other-project' });

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('expired');
    expect(hoisted.state.calls.claim).toHaveLength(0);
    expect(hoisted.state.calls.expire).toHaveLength(1);
    expect(hoisted.state.calls.expire[0].expectedStatus).toBe('pending');
  });

  it('passes the exact trusted lifecycle snapshot to task_create', async () => {
    await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    const payload = hoisted.state.calls.taskCreate[0];
    expect(payload.proposalId).toBe('prop-1');
    expect(payload.proposalClaimToken).toBe(hoisted.state.proposal.claimToken);
    expect(payload.proposalExpectedLifecycle).toBe('active');
    expect(payload.proposalExpectedProjectStatus).toBe('active');
    expect(payload.proposalExpectedLifecycleChangedAt).toBeNull();
    expect(payload.proposalAuthorityCanApplyMutation).toBe(true);
  });

  it('refuses when context.projectId differs from the frozen action project (P5)', async () => {
    hoisted.state.taskCreateImpl = async (payload: any) => ({
      id: 'task-1',
      projectId: payload.projectId,
      title: payload.title,
    });

    const result = await toolExecutor.execute(
      {
        id: 'call-p5',
        name: 'create_task',
        args: { projectId: PROJECT, title: TITLE },
      } as any,
      {
        sessionId: 'test',
        projectId: 'another-project',
        aiSource: 'atlas',
        mutationAuthority: testAuthority(['create_task']),
        proposalApplicationId: 'prop-1',
        proposalClaimToken: 'token-1',
        proposalExpectedLifecycle: 'active',
        proposalExpectedProjectStatus: 'active',
        proposalExpectedLifecycleChangedAt: null,
        proposalAuthorityCanApplyMutation: true,
        proposalReviewProjectId: 'another-project',
      } as any,
    );

    expect(result.content).toContain('different project');
    expect(result.metadata?.outcomeCode).toBe('PROJECT_MISMATCH');
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
  });

  it('reports a still-pending outcome as pending, not failure (M-3)', async () => {
    // The claim command reports success but the row is still pending when the
    // apply re-reads it: the outcome branch must report `pending`.
    hoisted.invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'project:get') return project('active');
      if (command === 'atlas_proposal_get') return { ...hoisted.state.proposal };
      if (command === 'atlas_meeting_proposal_claim') return true;
      if (command === 'atlas_meeting_proposal_outcome') return outcomeFromState();
      return null;
    });

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });
    expect(result.status).toBe('pending');
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
  });

  it('does not execute when the dispatch CAS loses', async () => {
    hoisted.invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'project:get') return project('active');
      if (command === 'atlas_proposal_get') return { ...hoisted.state.proposal };
      if (command === 'atlas_meeting_proposal_claim') {
        hoisted.state.proposal.status = 'approved';
        hoisted.state.proposal.claimToken = args.token;
        return true;
      }
      if (command === 'atlas_meeting_proposal_dispatch') return false;
      if (command === 'atlas_meeting_proposal_outcome') return outcomeFromState();
      return null;
    });

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
    expect(result.ok).toBe(false);
  });

  it('recovery passes this window identity and active claims, and executes nothing', async () => {
    const recovered = await recoverMeetingProposals(MEETING);

    expect(recovered).not.toBeNull();
    expect(hoisted.state.calls.recover).toHaveLength(1);
    expect(hoisted.state.calls.recover[0].meetingId).toBe(MEETING);
    expect(hoisted.state.calls.recover[0].owner).toContain(':');
    expect(Array.isArray(hoisted.state.calls.recover[0].activeClaimTokens)).toBe(true);
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
  });
});

describe('B3 P-9 — the executor strips model-supplied proposal identity', () => {
  it('uses only trusted context and never the model’s proposalId/token', async () => {
    hoisted.state.taskCreateImpl = async (payload: any) => ({
      id: 'task-1',
      projectId: payload.projectId,
      title: payload.title,
    });

    const result = await toolExecutor.execute(
      {
        id: 'call-1',
        name: 'create_task',
        args: {
          projectId: PROJECT,
          title: TITLE,
          proposalId: 'model-invented',
          proposalClaimToken: 'model-token',
          proposalExpectedLifecycle: 'frozen',
          proposalExpectedProjectStatus: 'archived',
          proposalAuthorityCanApplyMutation: false,
        },
      } as any,
      {
        sessionId: 'test',
        projectId: PROJECT,
        aiSource: 'atlas',
        mutationAuthority: testAuthority(['create_task']),
        proposalApplicationId: 'prop-trusted',
        proposalClaimToken: 'token-trusted',
        proposalExpectedLifecycle: 'active',
        proposalExpectedProjectStatus: 'active',
        proposalExpectedLifecycleChangedAt: null,
        proposalAuthorityCanApplyMutation: true,
        proposalReviewProjectId: PROJECT,
      } as any,
    );

    expect(result.metadata?.createdId).toBe('task-1');
    const payload = hoisted.state.calls.taskCreate[0];
    expect(payload.proposalId).toBe('prop-trusted');
    expect(payload.proposalClaimToken).toBe('token-trusted');
    expect(payload.proposalExpectedLifecycle).toBe('active');
    expect(payload.proposalExpectedProjectStatus).toBe('active');
    expect(payload.proposalAuthorityCanApplyMutation).toBe(true);
  });

  it('keeps the ordinary create_task path free of proposal fields', async () => {
    hoisted.state.taskCreateImpl = async (payload: any) => ({
      id: 'task-ordinary',
      projectId: payload.projectId,
      title: payload.title,
    });

    const result = await toolExecutor.execute(
      { id: 'call-2', name: 'create_task', args: { projectId: PROJECT, title: 'Venjulegt verk' } } as any,
      {
        sessionId: 'test',
        projectId: PROJECT,
        aiSource: 'atlas',
        mutationAuthority: testAuthority(['create_task']),
        rawUserMessage: 'Búðu til verkþátt sem heitir "Venjulegt verk".',
      } as any,
    );

    expect(result.metadata?.createdId).toBe('task-ordinary');
    const payload = hoisted.state.calls.taskCreate[0];
    expect(payload.proposalId).toBeUndefined();
    expect(payload.proposalClaimToken).toBeUndefined();
    expect(payload.status).toBe('todo');
  });
});

describe('B3 P-9 — a decided proposal is never re-applied', () => {
  it('reports the actual terminal state without executing', async () => {
    hoisted.state.proposal = proposal({ status: 'failed', failureReason: 'previous failure' });

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('failed');
    expect(hoisted.state.calls.claim).toHaveLength(0);
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
  });
});

describe('M1 — high-impact approval guard', () => {
  it('classifies a gated tool as requiring its own approval and keeps create_task permitted', () => {
    const args = { title: TITLE, projectId: PROJECT };
    expect(meetingProposalHighImpactRefusal('delete_project', args)).toContain('high-impact');
    expect(meetingProposalHighImpactRefusal('publish_artifact', args)).toContain('high-impact');
    expect(meetingProposalHighImpactRefusal('create_task', args)).toBeNull();
  });

  it('refuses and expires a gated meeting action before claim, dispatch or execution', async () => {
    hoisted.state.proposal = proposal({
      toolName: 'delete_task',
      actionType: 'delete_task',
      toolArgs: JSON.stringify({ id: 'task-1' }),
    });

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('expired');
    expect(result.message).toContain('Nothing was changed');
    expect(hoisted.state.calls.claim).toHaveLength(0);
    expect(hoisted.state.calls.dispatch).toHaveLength(0);
    expect(hoisted.state.calls.taskCreate).toHaveLength(0);
    expect(hoisted.state.calls.expire).toHaveLength(1);
    expect(hoisted.state.calls.expire[0].expectedStatus).toBe('pending');
    expect(hoisted.state.proposal.status).toBe('expired');
  });

  it('has not changed the approved-proposal origin policy', () => {
    // The exemption is by ORIGIN; the high-impact set is a separate decision.
    expect(originRequiresHumanApproval('approved-proposal')).toBe(false);
    expect(requiresHumanApproval('create_task', { title: TITLE })).toBe(false);
    expect(requiresHumanApproval('delete_task', { id: 'task-1' })).toBe(true);
  });

  it('still applies the permitted create_task action', async () => {
    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('applied');
    expect(hoisted.state.calls.claim).toHaveLength(1);
    expect(hoisted.state.calls.dispatch).toHaveLength(1);
    expect(hoisted.state.calls.taskCreate).toHaveLength(1);
  });
});

describe('Sandbox policy — the failure names its cause', () => {
  it('marks the proposal failed and names Sandbox, not an unrelated transaction error', async () => {
    const previous = useAiSettingsStore.getState().aiTrustLevel;
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' });
    try {
      const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

      expect(result.ok).toBe(false);
      expect(result.status).toBe('failed');
      expect(result.message).toContain('Sandbox');
      expect(result.message).not.toContain('transaction did not commit');
      expect(hoisted.state.calls.taskCreate).toHaveLength(0);
      expect(hoisted.state.calls.fail).toHaveLength(1);
      expect(hoisted.state.calls.fail[0].reason).toContain('Sandbox');
      // Revision 4 §4.5 — claim, dispatch, THEN the Sandbox execution refusal.
      expect(hoisted.state.calls.claim).toHaveLength(1);
      expect(hoisted.state.calls.dispatch).toHaveLength(1);
      expect(hoisted.state.calls.expire).toHaveLength(0);
    } finally {
      useAiSettingsStore.setState({ aiTrustLevel: previous });
    }
  });
});

describe('M2 — Activity receipt', () => {
  it('records an APPLIED receipt with meeting-scoped correlation and source proposal', async () => {
    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.status).toBe('applied');
    expect(hoisted.state.activity).toHaveLength(1);
    expect(hoisted.state.activity[0]).toMatchObject({
      eventType: 'mission.action_applied',
      projectId: PROJECT,
      sourceType: 'proposal',
      sourceId: 'prop-1',
      entityType: 'task',
      entityId: 'task-1',
      occurrenceId: 'applied',
      correlationId: `meeting:${MEETING}`,
    });
  });

  it('records a FAILED receipt for a proven no-write', async () => {
    hoisted.state.taskCreateImpl = async () => {
      throw new Error('the transaction rolled back');
    };

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.status).toBe('failed');
    expect(hoisted.state.activity).toHaveLength(1);
    expect(hoisted.state.activity[0]).toMatchObject({
      eventType: 'mission.action_failed',
      sourceType: 'proposal',
      sourceId: 'prop-1',
      occurrenceId: 'failed',
      correlationId: `meeting:${MEETING}`,
    });
  });

  it('records a duplicate/existing refusal as its own occurrence', async () => {
    hoisted.state.taskList = [{ id: 'task-existing', title: TITLE, status: 'todo' }];

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.status).toBe('failed');
    expect(result.message).toContain('already represented');
    expect(hoisted.state.activity).toHaveLength(1);
    expect(hoisted.state.activity[0]).toMatchObject({
      eventType: 'mission.action_failed',
      sourceType: 'proposal',
      sourceId: 'prop-1',
      entityId: 'task-existing',
      occurrenceId: 'existing',
      correlationId: `meeting:${MEETING}`,
    });
  });

  it('never turns a committed APPLIED result into FAILED/UNKNOWN when the writer throws', async () => {
    hoisted.state.activityThrows = true;

    const result = await approveAndApplyProposal('prop-1', { reviewProjectId: PROJECT });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('applied');
    expect(result.message).toContain('Applied');
    expect(result.message).not.toContain('Nothing was changed');
    expect(hoisted.state.calls.fail).toHaveLength(0);
  });
});

