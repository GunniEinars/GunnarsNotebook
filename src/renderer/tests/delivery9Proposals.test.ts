/**
 * Delivery 9 — approval-gated Mission actions.
 *
 * The authority code is the point, so the mocks here mirror the REAL contracts:
 * the proposal store enforces its UNIQUE dedupe key and its lifecycle CAS like
 * `atlas_action_proposals` does, and the executor reports `wasApplied` truth
 * rather than success-shaped text.
 *
 * Non-vacuous properties covered: a proposal creates NOTHING; approval executes
 * the FROZEN action through `toolExecutor`; a completed Mission expires its
 * proposal instead of applying it; a double approval applies once; a decline
 * mutates nothing; a `wasApplied` false is a failure, not an application; and no
 * proposal is raised by a normal, repeated, terminal or paused evaluation.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

interface ProposalRow {
  id: string;
  projectId: string | null;
  commitmentId: string;
  missionKind: string;
  sourceActivityId: string;
  actionType: string;
  toolName: string;
  toolArgs: string;
  reason: string;
  targetType: string;
  targetId: string;
  status: string;
  dedupeKey: string;
  createdAt: number;
  approvedAt: number | null;
  appliedAt: number | null;
  failedAt: number | null;
  failureReason: string;
}

let proposals: ProposalRow[] = [];
let deliverables: any[] = [];
let rfis: any[] = [];
let intents: any[] = [];
const ledger: any[] = [];
let claimResult = true;
let executeResult: any = { content: 'Created task "x".', metadata: {} };
let appliedVerdict = true;
const executedCalls: Array<{ name: string; args: any; context: any }> = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    atlasProposal: {
      create: async (data: any) => {
        const dedupeKey = data.dedupeKey ?? `${data.actionType}|${data.commitmentId}|${data.occurrenceId ?? ''}`;
        const existing = proposals.find((p) => p.dedupeKey === dedupeKey);
        if (existing) return existing;
        const row: ProposalRow = {
          id: `prop_${proposals.length + 1}`,
          projectId: data.projectId ?? null,
          commitmentId: data.commitmentId,
          missionKind: data.missionKind ?? '',
          sourceActivityId: data.sourceActivityId ?? '',
          actionType: data.actionType,
          toolName: data.toolName,
          toolArgs: typeof data.toolArgs === 'string' ? data.toolArgs : JSON.stringify(data.toolArgs ?? {}),
          reason: data.reason ?? '',
          targetType: data.targetType ?? '',
          targetId: data.targetId ?? '',
          status: 'pending',
          dedupeKey,
          createdAt: Date.now(),
          approvedAt: null, appliedAt: null, failedAt: null, failureReason: '',
        };
        proposals.push(row);
        return row;
      },
      get: async (id: string) => proposals.find((p) => p.id === id) ?? null,
      list: async () => proposals,
      claim: async (id: string) => {
        const p = proposals.find((x) => x.id === id);
        if (!claimResult || !p || p.status !== 'pending') return false;
        p.status = 'approved'; p.approvedAt = Date.now();
        return true;
      },
      markApplied: async (id: string) => {
        const p = proposals.find((x) => x.id === id);
        if (!p || p.status !== 'approved') return false;
        p.status = 'applied'; p.appliedAt = Date.now();
        return true;
      },
      markFailed: async (id: string, reason: string) => {
        const p = proposals.find((x) => x.id === id);
        if (!p || p.status !== 'approved') return false;
        p.status = 'failed'; p.failedAt = Date.now(); p.failureReason = reason;
        return true;
      },
      deny: async (id: string) => {
        const p = proposals.find((x) => x.id === id);
        if (!p || p.status !== 'pending') return false;
        p.status = 'denied';
        return true;
      },
      expire: async (id: string, reason: string) => {
        const p = proposals.find((x) => x.id === id);
        if (!p || !['pending', 'approved'].includes(p.status)) return false;
        p.status = 'expired'; p.failureReason = reason;
        return true;
      },
      expireForCommitment: async (commitmentId: string) => {
        let n = 0;
        for (const p of proposals) {
          if (p.commitmentId === commitmentId && ['pending', 'approved'].includes(p.status)) { p.status = 'expired'; n += 1; }
        }
        return n;
      },
    },
    atlasActivity: {
      create: async (data: any) => {
        const existing = ledger.find((r) => r.dedupeKey === data.dedupeKey);
        if (existing) return existing;
        const row = { ...data, id: `act_${ledger.length + 1}`, createdAt: Date.now(), resolvedAt: null };
        ledger.push(row);
        return row;
      },
      list: async () => ledger,
      attentionCount: async () => 0,
      markSeen: async () => 0,
      acknowledge: async () => true,
      resolveBySource: async (sourceId: string, eventType?: string) => {
        let n = 0;
        for (const r of ledger) {
          if (r.sourceId === sourceId && (!eventType || r.eventType === eventType) && r.requiresAttention && r.resolvedAt === null) { r.resolvedAt = Date.now(); n += 1; }
        }
        return n;
      },
    },
    scheduledIntent: {
      list: async () => intents,
      claim: async () => true,
      release: async () => true,
      resolve: async () => true,
      reschedule: async () => true,
      updateMission: async () => true,
      releaseStaleClaims: async () => 0,
    },
  },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appError: () => {}, appWarn: () => {} }));
vi.mock('../lib/autonomousAgent/atlasMessenger', () => ({ deliverAtlasMessage: async () => ({ status: 'sent' }) }));
vi.mock('../lib/skills', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/skills')>();
  return { ...actual, runSkill: async () => ({ ok: true, skillId: 's', version: 1, output: { findings: [], materialCount: 0, reviewSummary: { reviewedRfis: 0, totalUnresolved: 0, reviewedTasks: 0, totalRelevantTasks: 0 }, truncated: false } }) };
});

// The ONLY authorized execution path. If anything else tried to write, these
// spies would not see it — which is exactly what the assertions below pin.
vi.mock('../lib/toolExecutor', () => ({
  emitDataChanged: () => {},
  toolExecutor: {
    execute: async (toolCall: any, context: any) => {
      executedCalls.push({ name: toolCall.name, args: toolCall.args, context });
      return executeResult;
    },
  },
}));
vi.mock('../lib/toolOutcome', () => ({ wasApplied: () => appliedVerdict }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'rfi:list') return rfis;
      if (channel === 'deliverable_list') {
        if (!args?.projectId) throw new Error('projectId is required');
        return deliverables.filter((d) => d.projectId === args.projectId);
      }
      if (channel === 'project:get') return { id: args?.id };
      return null;
    },
  },
}));

import { evaluateMission } from '../lib/autonomousAgent/intentRunner';
import {
  approveAndApplyProposal,
  denyProposal,
  buildFollowUpTaskArgs,
  MISSION_ACTION_TYPES,
  MISSION_ACTION_CAPABILITIES,
} from '../lib/actionProposals';
import { MISSION_KINDS, missionEntry } from '../lib/autonomousAgent/missions';

const PROJECT_A = 'proj-a';
const DELIVERABLE_A = 'del-1';
const MISSION_ID = 'si_mission_1';
const NOW = 1_700_000_000_000;
const flush = () => new Promise((r) => setTimeout(r, 0));

const mission = (over: Record<string, unknown> = {}) => ({
  id: MISSION_ID,
  projectId: PROJECT_A,
  commitmentKind: 'mission',
  triggerKind: 'mission',
  status: 'pending',
  missionKind: 'deliverable_issuance',
  missionStatus: 'active',
  missionObjective: 'AF-102 issued',
  missionTargetType: 'deliverable',
  missionTargetId: DELIVERABLE_A,
  missionDeadlineAt: null,
  missionLastStatus: '',
  missionLastImpact: '',
  missionMonitorImpact: false,
  recurrenceRule: null,
  eventType: '',
  eventFilter: '{}',
  fireAt: 1_000,
  action: 'notify',
  actionPayload: '{}',
  title: 'AF-102 issued',
  detail: 'Monitoring AF-102',
  ...over,
});

const summary = () => ({ evaluated: 1, fired: 0, expired: 0, failed: 0, messages: [] as string[] });

const deliverable = (status: string, plannedDue: number | null) => ({
  id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'Burðarþolshönnun', status, plannedDue,
});

beforeEach(() => {
  proposals = [];
  deliverables = [deliverable('planned', NOW + 2 * 86_400_000)];
  rfis = [];
  // The Mission ROW exists — revalidation looks it up for real, so the fixture
  // must reflect a live pending Mission or every approval would (correctly)
  // refuse. Tests that need a stale state override this deliberately.
  intents = [mission()];
  ledger.length = 0;
  executedCalls.length = 0;
  claimResult = true;
  appliedVerdict = true;
  executeResult = { content: 'Created task "Follow up AF-102 — Burðarþolshönnun".', metadata: {} };
});

// ── CAPABILITY POLICY ───────────────────────────────────────────────────────
describe('Mission action capability is code-owned', () => {
  it('maps the semantic capability to a canonical tool, and is the only place that does', () => {
    expect(MISSION_ACTION_TYPES).toEqual(['create_follow_up_task']);
    expect(MISSION_ACTION_CAPABILITIES.create_follow_up_task.toolName).toBe('create_task');
  });

  it('Mission types declare the semantic capability, never a tool name', () => {
    for (const kind of MISSION_KINDS) {
      const entry = missionEntry(kind)!;
      expect(entry.suggestedActions).toContain('create_follow_up_task');
      expect(JSON.stringify(entry.suggestedActions)).not.toContain('create_task');
    }
  });

  it('the follow-up task fields are deterministic — title, due and priority never come from a model', () => {
    const args = buildFollowUpTaskArgs({
      targetLabel: 'AF-102 — Burðarþolshönnun', objective: 'AF-102 issued',
      reason: 'approaching its deadline', deadlineAt: NOW + 2 * 86_400_000, projectId: PROJECT_A, now: NOW,
    });
    expect(args.title).toBe('Follow up AF-102 — Burðarþolshönnun');
    expect(args.projectId).toBe(PROJECT_A);
    // The day BEFORE the deadline, so the task lands before the thing it protects.
    expect(args.dueDate).toBe(NOW + 86_400_000);
    expect(args.priority).toBe('high');
    expect(String(args.description)).toContain('AF-102 issued');
  });

  it('falls back to tomorrow when there is no deadline ahead', () => {
    const args = buildFollowUpTaskArgs({
      targetLabel: 'x', objective: 'o', reason: 'r', deadlineAt: null, projectId: PROJECT_A, now: NOW,
    });
    expect(args.dueDate).toBe(NOW + 86_400_000);
  });
});

// ── PROPOSAL CREATION ───────────────────────────────────────────────────────
describe('Mission escalation raises ONE proposal — and creates nothing', () => {
  it('records a pending proposal on the needs_attention transition, and NO task exists yet', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    expect(proposals).toHaveLength(1);
    expect(proposals[0].status).toBe('pending');
    expect(proposals[0].actionType).toBe('create_follow_up_task');
    expect(proposals[0].toolName).toBe('create_task');
    expect(proposals[0].commitmentId).toBe(MISSION_ID);
    expect(proposals[0].projectId).toBe(PROJECT_A);
    expect(proposals[0].targetId).toBe(DELIVERABLE_A);
    // THE critical assertion: proposing is not executing.
    expect(executedCalls).toHaveLength(0);
  });

  it('freezes the exact arguments at creation time', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    const args = JSON.parse(proposals[0].toolArgs);
    expect(args.title).toBe('Follow up AF-102 — Burðarþolshönnun');
    expect(args.projectId).toBe(PROJECT_A);
  });

  it('raises NO second proposal while the Mission stays in needs_attention', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    await evaluateMission(mission({ missionStatus: 'needs_attention' }) as any, NOW, summary());
    await flush();
    await evaluateMission(mission({ missionStatus: 'needs_attention' }) as any, NOW + 1000, summary());
    await flush();
    expect(proposals).toHaveLength(1);
  });

  it('raises NO proposal for a normal evaluation, a terminal Mission, or a paused one', async () => {
    deliverables = [deliverable('planned', NOW + 30 * 86_400_000)]; // deadline far away
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    expect(proposals).toHaveLength(0);

    for (const over of [{ missionStatus: 'completed' }, { missionStatus: 'blocked' }, { status: 'paused' }]) {
      deliverables = [deliverable('planned', NOW + 2 * 86_400_000)];
      await evaluateMission(mission(over) as any, NOW, summary());
      await flush();
    }
    expect(proposals).toHaveLength(0);
  });

  it('expires a still-pending proposal when the Mission completes before approval', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    expect(proposals[0].status).toBe('pending');

    // The deliverable is issued while the user is away.
    deliverables = [deliverable('delivered', null)];
    await evaluateMission(mission({ missionStatus: 'needs_attention' }) as any, NOW, summary());
    await flush();
    expect(proposals[0].status).toBe('expired');
    expect(executedCalls).toHaveLength(0);
  });

  it('expires a proposal when the reason clears (back to Monitoring)', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    // The deadline moved three weeks out.
    deliverables = [deliverable('planned', NOW + 30 * 86_400_000)];
    await evaluateMission(mission({ missionStatus: 'needs_attention' }) as any, NOW, summary());
    await flush();
    expect(proposals[0].status).toBe('expired');
  });
});

// ── APPROVAL AND EXECUTION ──────────────────────────────────────────────────
describe('Approval executes the FROZEN action through toolExecutor', () => {
  const seedProposal = async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    // The Mission is now in `needs_attention` — which is exactly the state
    // revalidation requires before an approval may execute. The fixture must
    // reflect the world the proposal was raised in.
    intents = [mission({ missionStatus: 'needs_attention' })];
    return proposals[0];
  };

  it('applies exactly once, through the canonical executor, with the stored args and canonical project', async () => {
    const proposal = await seedProposal();
    const result = await approveAndApplyProposal(proposal.id);

    expect(result.ok).toBe(true);
    expect(executedCalls).toHaveLength(1);
    expect(executedCalls[0].name).toBe('create_task');
    // The stored args, verbatim — nothing regenerated them.
    expect(executedCalls[0].args.title).toBe('Follow up AF-102 — Burðarþolshönnun');
    // Scope comes from the PROPOSAL, never from whatever page is open.
    expect(executedCalls[0].context.projectId).toBe(PROJECT_A);
    expect(proposals[0].status).toBe('applied');
  });

  it('a SECOND approval attempt applies nothing (exactly-once)', async () => {
    const proposal = await seedProposal();
    await approveAndApplyProposal(proposal.id);
    const second = await approveAndApplyProposal(proposal.id);
    expect(second.ok).toBe(false);
    expect(executedCalls).toHaveLength(1);
  });

  it('two concurrent approvals produce ONE execution (the claim CAS is the gate)', async () => {
    const proposal = await seedProposal();
    const [a, b] = await Promise.all([approveAndApplyProposal(proposal.id), approveAndApplyProposal(proposal.id)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(executedCalls).toHaveLength(1);
  });

  it('a STALE approval expires instead of applying when the Mission already completed', async () => {
    const proposal = await seedProposal();
    // The Mission finished while the approval sat pending.
    intents = [mission({ missionStatus: 'completed' })];
    const result = await approveAndApplyProposal(proposal.id);
    expect(result.ok).toBe(false);
    expect(result.status).toBe('expired');
    expect(executedCalls).toHaveLength(0);
    expect(proposals[0].status).toBe('expired');
  });

  it('a STALE approval expires when the target no longer exists', async () => {
    const proposal = await seedProposal();
    deliverables = [];
    const result = await approveAndApplyProposal(proposal.id);
    expect(result.ok).toBe(false);
    expect(result.status).toBe('expired');
    expect(executedCalls).toHaveLength(0);
  });

  it('refuses when the Mission is no longer active', async () => {
    const proposal = await seedProposal();
    intents = [mission({ status: 'cancelled' })];
    const result = await approveAndApplyProposal(proposal.id);
    expect(result.ok).toBe(false);
    expect(executedCalls).toHaveLength(0);
  });

  it('a wasApplied FALSE is a failure, never an application', async () => {
    const proposal = await seedProposal();
    appliedVerdict = false;
    executeResult = { content: 'Nothing was changed.', metadata: { notApplied: true } };
    const result = await approveAndApplyProposal(proposal.id);
    expect(result.ok).toBe(false);
    expect(result.status).toBe('failed');
    expect(proposals[0].status).toBe('failed');
    expect(proposals[0].appliedAt).toBeNull();
    // The failure is surfaced, and the Mission keeps monitoring.
    expect(ledger.find((r) => r.eventType === 'mission.action_failed')).toBeTruthy();
  });

  it('a decline mutates NOTHING and does not regenerate the proposal', async () => {
    const proposal = await seedProposal();
    await denyProposal(proposal.id);
    expect(proposals[0].status).toBe('denied');
    expect(executedCalls).toHaveLength(0);

    // A later evaluation of the SAME occurrence cannot raise it again.
    await evaluateMission(mission({ missionStatus: 'needs_attention' }) as any, NOW, summary());
    await flush();
    expect(proposals).toHaveLength(1);
  });
});
