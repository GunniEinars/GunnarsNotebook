/**
 * B3 v1 — P-12 meeting-source revalidation.
 *
 * These tests drive the REAL `revalidateProposal` / `describeProposal` /
 * `approveAndApplyProposal` functions against a mocked IPC boundary that mirrors
 * the Rust contracts:
 *
 *   • a meeting proposal asks `atlas_meeting_proposal_reconcile` for ONE row,
 *     then re-reads the authoritative proposal row;
 *   • it never reaches the Mission lookup or the generic project read;
 *   • an expired row's own `failureReason` is the failure message;
 *   • `describeProposal` names the frozen task title, not a raw action type;
 *   • the correlation id is `meeting:<meetingId>`, never an empty Mission id;
 *   • the generic approve/apply path refuses a meeting proposal BEFORE claiming,
 *     expiring or executing, even when revalidation would succeed.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AtlasActionProposal } from '../lib/bindings';

let stored: AtlasActionProposal | null = null;
let reconcileResult: any;
let reconcileCalls: Array<{ meetingId: string; proposalId?: string; cursor?: string }> = [];
let claimCalls: string[] = [];
let expireCalls: Array<{ id: string; reason: string }> = [];
let missionListCalls = 0;
let invokeCalls: Array<{ channel: string; args: any }> = [];
let executeCalls: any[] = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    atlasMeetingProposal: {
      reconcile: async (meetingId: string, proposalId?: string, cursor?: string) => {
        reconcileCalls.push({ meetingId, proposalId, cursor });
        return reconcileResult;
      },
      list: async () => ({ items: [], total: 0, limit: 50, offset: 0, truncated: false }),
      upsert: async () => ({ proposal: null, disposition: 'conflict', reason: '' }),
    },
    atlasProposal: {
      get: async (id: string) => (stored && stored.id === id ? stored : null),
      claim: async (id: string) => {
        claimCalls.push(id);
        if (stored) stored.status = 'approved';
        return true;
      },
      expire: async (id: string, reason: string) => {
        expireCalls.push({ id, reason });
        return true;
      },
      markApplied: async () => true,
      markFailed: async () => true,
      deny: async () => true,
      create: async () => null,
      list: async () => [],
      expireForCommitment: async () => 0,
    },
    scheduledIntent: {
      list: async () => {
        missionListCalls += 1;
        return [];
      },
    },
    atlasActivity: { create: async () => ({}) },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      invokeCalls.push({ channel, args });
      throw new Error(`unexpected IPC call: ${channel}`);
    },
  },
}));

vi.mock('../lib/toolExecutor', () => ({
  toolExecutor: {
    execute: async (call: any) => {
      executeCalls.push(call);
      return { content: 'created', metadata: {} };
    },
  },
  emitDataChanged: () => {},
}));

vi.mock('../lib/toolOutcome', () => ({ wasApplied: () => true }));
vi.mock('../store/useLogStore', () => ({ appError: () => {}, appLog: () => {}, appWarn: () => {} }));
vi.mock('../lib/atlasActivity', () => ({ recordAtlasActivity: () => {} }));

import {
  approveAndApplyProposal,
  describeProposal,
  MEETING_PROPOSAL_ACTION_LABEL,
  proposalCorrelationId,
  revalidateProposal,
} from '../lib/actionProposals';

const MEETING_ID = 'm1';
const PROPOSAL_ID = 'prop_1';
const TITLE = 'Steypa í kjallara';

function proposal(overrides: Partial<AtlasActionProposal> = {}): AtlasActionProposal {
  return {
    id: PROPOSAL_ID,
    projectId: 'p1',
    sourceKind: 'meeting',
    commitmentId: '',
    missionKind: '',
    sourceActivityId: '',
    sourceCommunicationId: '',
    actionType: 'create_task',
    toolName: 'create_task',
    toolArgs: JSON.stringify({ title: TITLE, projectId: 'p1' }),
    reason: '',
    evidenceText: 'steypa',
    targetType: '',
    targetId: '',
    status: 'pending',
    dedupeKey: 'dedupe',
    createdAt: 1,
    approvedAt: null,
    appliedAt: null,
    failedAt: null,
    failureReason: '',
    sourceMeetingId: MEETING_ID,
    sourceItemKey: 'id:i-1',
    sourceItemRef: 'id:i-1',
    sourceItemToken: 'id:i-1',
    sourceItemTextHash: 'a'.repeat(64),
    sourceQuote: 'steypa',
    sourceQuoteOffset: 0,
    sourceMeetingUpdatedAt: 1,
    sourceMeetingDate: '',
    sourceExtractionEngine: 'cloud',
    sourceExtractionVersion: 'b3.v1',
    valueKey: TITLE.toLowerCase(),
    supersedeKey: 'meeting|m1|a|0|create_task|create|id:i-1',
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
  };
}

function reconciliation(
  outcome: 'pending' | 'promoted' | 'expired' | 'skipped',
  reason = '',
): any {
  return {
    meetingId: MEETING_ID,
    examined: 1,
    pending: outcome === 'pending' || outcome === 'promoted' ? 1 : 0,
    promoted: outcome === 'promoted' ? 1 : 0,
    expired: outcome === 'expired' ? 1 : 0,
    skipped: outcome === 'skipped' ? 1 : 0,
    truncated: false,
    nextCursor: null,
    rows: [{ proposalId: PROPOSAL_ID, outcome, reason }],
  };
}

beforeEach(() => {
  stored = proposal();
  reconcileResult = reconciliation('pending');
  reconcileCalls = [];
  claimCalls = [];
  expireCalls = [];
  missionListCalls = 0;
  invokeCalls = [];
  executeCalls = [];
});

describe('P-12 meeting-source revalidation', () => {
  it('reconciles ONE row and re-reads the authoritative proposal', async () => {
    const verdict = await revalidateProposal(proposal());
    expect(verdict).toEqual({ ok: true, mission: null, target: null });
    expect(reconcileCalls).toEqual([
      { meetingId: MEETING_ID, proposalId: PROPOSAL_ID, cursor: undefined },
    ]);
    expect(missionListCalls).toBe(0);
    expect(invokeCalls).toEqual([]);
  });

  it('accepts the one permitted no: -> id: completion as a successful revalidation', async () => {
    reconcileResult = reconciliation('promoted', 'the item number completed to its saved id');
    const verdict = await revalidateProposal(proposal());
    expect(verdict).toEqual({ ok: true, mission: null, target: null });
  });

  it('returns the EXPIRED row own failure reason', async () => {
    const reason = 'the meeting item changed after extraction; re-extraction is required';
    reconcileResult = reconciliation('expired', reason);
    stored = proposal({ status: 'expired', failureReason: reason });

    const verdict = await revalidateProposal(proposal());
    expect(verdict).toEqual({ ok: false, reason });
  });

  it('falls back to the reconciliation row reason when the stored reason is empty', async () => {
    const reason = 'the source meeting no longer exists';
    reconcileResult = reconciliation('expired', reason);
    stored = proposal({ status: 'expired', failureReason: '' });

    const verdict = await revalidateProposal(proposal());
    expect(verdict).toEqual({ ok: false, reason });
  });

  it('fails closed when the proposal disappeared', async () => {
    stored = null;
    const verdict = await revalidateProposal(proposal());
    expect(verdict).toEqual({ ok: false, reason: 'the proposal no longer exists' });
  });

  it('never treats a meeting row as a Mission', async () => {
    stored = proposal();
    await revalidateProposal(proposal());
    expect(missionListCalls).toBe(0);
    expect(invokeCalls.some((call) => call.channel === 'project:get')).toBe(false);
  });
});

describe('P-12 display and correlation', () => {
  it('describes a meeting proposal with the frozen task title', () => {
    const label = describeProposal(proposal());
    expect(label).toContain(MEETING_PROPOSAL_ACTION_LABEL);
    expect(label).toContain(TITLE);
    expect(label).not.toBe('create_task');
  });

  it('correlates a meeting proposal to its meeting, never to an empty Mission id', () => {
    expect(proposalCorrelationId(proposal())).toBe(`meeting:${MEETING_ID}`);
    expect(proposalCorrelationId(proposal())).not.toBe('');
  });

  it('keeps the Mission and communication correlation ids unchanged', () => {
    expect(
      proposalCorrelationId(proposal({ sourceKind: 'mission', commitmentId: 'si_1' })),
    ).toBe('si_1');
    expect(
      proposalCorrelationId(
        proposal({ sourceKind: 'communication', sourceCommunicationId: 'comm_1' }),
      ),
    ).toBe('communication:comm_1');
  });
});

describe('P-12/P-9 authority boundary', () => {
  it('a meeting proposal requires its review surface before any claim or execution', async () => {
    const result = await approveAndApplyProposal(PROPOSAL_ID);

    expect(result.ok).toBe(false);
    expect(result.status).toBe('refused');
    expect(result.message).toContain('review surface');
    // P-9 exists, but a call without the live reviewed project fails closed
    // BEFORE any state transition or execution.
    expect(claimCalls).toEqual([]);
    expect(expireCalls).toEqual([]);
    expect(executeCalls).toEqual([]);
    expect(stored?.status).toBe('pending');
  });

  it('refuses even when reconciliation would return a valid source, until the review project is supplied', async () => {
    reconcileResult = reconciliation('pending');
    const result = await approveAndApplyProposal(PROPOSAL_ID);
    expect(result.ok).toBe(false);
    expect(reconcileCalls).toEqual([]);
    expect(executeCalls).toEqual([]);
  });
});
