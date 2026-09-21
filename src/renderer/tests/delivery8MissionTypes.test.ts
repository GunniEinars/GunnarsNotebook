/**
 * Delivery 8 — second Mission type (`deliverable_issuance`).
 *
 * The point of this file is ARCHITECTURAL: the second type must run through the
 * SAME evaluator, the SAME transitions, the SAME Activity pipeline and the SAME
 * event matcher, with its only type-specific code being `evaluateTarget`. It also
 * proves the deliverable type is fully deterministic — ZERO model calls.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

let deliverables: any[] = [];
let rfis: any[] = [];
let intents: any[] = [];
let claimResult = true;
let skillCalled = 0;
const ledger: any[] = [];

vi.mock('../lib/ipc', () => ({
  ipc: {
    atlasActivity: {
      create: async (data: any) => {
        if (ledger.some((r) => r.dedupeKey === data.dedupeKey)) return ledger.find((r) => r.dedupeKey === data.dedupeKey);
        const row = { ...data, id: `act_${ledger.length + 1}`, createdAt: Date.now(), resolvedAt: null, acknowledgedAt: null };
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
          if (r.sourceId === sourceId && (!eventType || r.eventType === eventType) && r.requiresAttention && r.resolvedAt === null) {
            r.resolvedAt = Date.now(); n += 1;
          }
        }
        return n;
      },
    },
    scheduledIntent: {
      list: async () => intents,
      claim: async () => claimResult,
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
  return {
    ...actual,
    runSkill: async () => {
      skillCalled += 1;
      return { ok: true, skillId: 'rfi_impact_review', version: 1, output: { findings: [], materialCount: 0, reviewSummary: { reviewedRfis: 0, totalUnresolved: 0, reviewedTasks: 0, totalRelevantTasks: 0 }, truncated: false } };
    },
  };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'rfi:list') return rfis;
      if (channel === 'deliverable_list') {
        // Mirrors the REAL Rust command, which takes a required `project_id`.
        // The first version of this mock ignored arguments and returned every
        // deliverable, so it certified a Mission that blocked on a target it
        // could never find. A mock that disagrees with its command is worse than
        // no mock.
        if (!args?.projectId) throw new Error('projectId is required');
        return deliverables.filter((d) => !d.projectId || d.projectId === args.projectId);
      }
      if (channel === 'project:get') return { id: args?.id };
      return null;
    },
  },
}));

import { evaluateMission, runDueMissions } from '../lib/autonomousAgent/intentRunner';
import { matchesDomainEvent, resetHandledEventsForTests } from '../lib/autonomousAgent/eventTriggers';
import {
  MISSION_REGISTRY,
  MISSION_KINDS,
  missionEntry,
  missionTargetTypeOf,
  DELIVERABLE_SUCCESS_STATUSES,
  DELIVERABLE_IMPOSSIBLE_STATUSES,
} from '../lib/autonomousAgent/missions';
import { DELIVERABLE_TERMINAL_STATUSES } from '../lib/registerStatus';

const PROJECT_A = 'proj-a';
const PROJECT_B = 'proj-b';
const DELIVERABLE_A = 'del-1';
const DELIVERABLE_A2 = 'del-2';
const MISSION_ID = 'si_del_mission';
const NOW = 1_700_000_000_000;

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

beforeEach(() => {
  deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'Burðarþolshönnun', status: 'in_progress', plannedDue: NOW + 30 * 86_400_000 }];
  rfis = [];
  intents = [];
  claimResult = true;
  skillCalled = 0;
  ledger.length = 0;
  resetHandledEventsForTests();
});

// ── ARCHITECTURE ────────────────────────────────────────────────────────────
describe('Mission type registry (the architectural test)', () => {
  it('holds two code-defined types with unique ids', () => {
    expect(MISSION_KINDS).toEqual(['rfi_resolution', 'deliverable_issuance']);
    expect(new Set(MISSION_KINDS).size).toBe(MISSION_KINDS.length);
  });

  it('every type declares a target entity type, activation events and an evaluator', () => {
    for (const def of MISSION_REGISTRY) {
      expect(def.targetType).toBeTruthy();
      expect(def.activationEvents.length).toBeGreaterThan(0);
      expect(typeof def.evaluateTarget).toBe('function');
      // A type that CLAIMS impact monitoring must declare the substep, or the
      // engine would silently do nothing where the type implied analysis.
      if (def.supportsImpactMonitoring) expect(def.impactReview).toBeTruthy();
    }
  });

  it('an unknown Mission kind is refused by the registry, never evaluated', async () => {
    deliverables = [];
    await evaluateMission(mission({ missionKind: 'deliverable_issuance_v2' }) as any, NOW, summary());
    expect(ledger).toHaveLength(0);
  });

  it('the deliverable type makes ZERO model calls — the deliberate contrast to rfi_resolution', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    expect(skillCalled).toBe(0);
  });

  it('the DELIVERABLE domain vocabulary is fully classified: success ∪ impossible === terminal', () => {
    const classified = new Set([...DELIVERABLE_SUCCESS_STATUSES, ...DELIVERABLE_IMPOSSIBLE_STATUSES]);
    // Exhaustive: a newly added terminal status fails here until it is classified.
    for (const status of DELIVERABLE_TERMINAL_STATUSES) expect(classified.has(status)).toBe(true);
    // Disjoint: a status cannot mean both "achieved" and "impossible".
    expect(DELIVERABLE_SUCCESS_STATUSES.filter((s) => DELIVERABLE_IMPOSSIBLE_STATUSES.includes(s))).toEqual([]);
    expect(classified.size).toBe(DELIVERABLE_TERMINAL_STATUSES.size);
  });
});

// ── TYPE-SPECIFIC OBSERVATION ───────────────────────────────────────────────
describe('deliverable_issuance — evaluateTarget', () => {
  const evaluate = (status: string, plannedDue: number | null = null) =>
    missionEntry('deliverable_issuance')!.evaluateTarget({ id: 'd', status, plannedDue }, {}, NOW);

  it('reports completed for each real success status', () => {
    for (const status of DELIVERABLE_SUCCESS_STATUSES) {
      expect(evaluate(status).outcome).toBe('completed');
    }
  });

  it('reports blocked for the impossible status', () => {
    for (const status of DELIVERABLE_IMPOSSIBLE_STATUSES) {
      expect(evaluate(status).outcome).toBe('blocked');
    }
  });

  it('reports still_active for an open deliverable, deriving the deadline from plannedDue', () => {
    const due = NOW + 5 * 86_400_000;
    const result = evaluate('in_progress', due);
    expect(result.outcome).toBe('still_active');
    expect(result.derivedDeadlineAt).toBe(due);
  });

  it('derives NO deadline when plannedDue is absent or nonsense', () => {
    expect(evaluate('in_progress', null).derivedDeadlineAt).toBeNull();
    expect(evaluate('in_progress', 0).derivedDeadlineAt).toBeNull();
  });
});

// ── SHARED ENGINE, SECOND TYPE ──────────────────────────────────────────────
describe('deliverable_issuance — through the SHARED Mission evaluator', () => {
  it('completes when the deliverable reaches the required state, and records Activity', async () => {
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'Burðarþolshönnun', status: 'delivered', plannedDue: NOW + 86_400_000 }];
    const s = summary();
    await evaluateMission(mission() as any, NOW, s);
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger.find((r) => r.eventType === 'mission.completed')).toBeTruthy();
    expect(s.fired).toBe(1);
  });

  it('blocks (never completes) when the deliverable was cancelled', async () => {
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'x', status: 'cancelled', plannedDue: null }];
    await evaluateMission(mission() as any, NOW, summary());
    await new Promise((r) => setTimeout(r, 0));
    const blocked = ledger.find((r) => r.eventType === 'mission.blocked');
    expect(blocked).toBeTruthy();
    expect(blocked.requiresAttention).toBe(true);
  });

  it('stays active while the deliverable is open and the deadline is far away', async () => {
    const s = summary();
    await evaluateMission(mission() as any, NOW, s);
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger).toHaveLength(0);
    expect(s.fired).toBe(0);
  });

  it('escalates to needs_attention when the deliverable deadline enters the window', async () => {
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'x', status: 'in_progress', plannedDue: NOW + 86_400_000 }];
    const s = summary();
    await evaluateMission(mission() as any, NOW, s);
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger[0].eventType).toBe('mission.needs_attention');
    // ATLAS_PM_WORKFLOWS.md — the Inbox sentence must name the date, how close it
    // is, and the deliverable's real state (a raw "approaching its deadline" was
    // a dead end). Stricter than before, not looser.
    expect(ledger[0].summary).toMatch(/due tomorrow/i);
    expect(ledger[0].summary).toMatch(/still in in progress/i);
    expect(ledger[0].projectId).toBe(PROJECT_A);
    expect(ledger[0].entityId).toBe(DELIVERABLE_A);
  });

  it('a PAST deadline is needs_attention, not blocked — lateness does not make issuance impossible', async () => {
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'x', status: 'in_progress', plannedDue: NOW - 2 * 86_400_000 }];
    await evaluateMission(mission() as any, NOW, summary());
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger[0].eventType).toBe('mission.needs_attention');
    expect(ledger[0].summary).toMatch(/passed 2 days ago/i);
    expect(ledger[0].summary).toMatch(/not yet issued/i);
    expect(ledger.find((r) => r.eventType === 'mission.blocked')).toBeFalsy();
  });

  it('an explicit Mission deadline overrides the deliverable plannedDue', async () => {
    // plannedDue far away, explicit deadline inside the window → must escalate.
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'x', status: 'in_progress', plannedDue: NOW + 60 * 86_400_000 }];
    await evaluateMission(mission({ missionDeadlineAt: NOW + 86_400_000 }) as any, NOW, summary());
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger[0]?.eventType).toBe('mission.needs_attention');
  });

  it('blocks a DELETED deliverable and never retargets a lookalike', async () => {
    deliverables = [{ id: 'del-lookalike', projectId: PROJECT_A, code: 'AF-102', title: 'Burðarþolshönnun', status: 'in_progress', plannedDue: null }];
    await evaluateMission(mission() as any, NOW, summary());
    await new Promise((r) => setTimeout(r, 0));
    const blocked = ledger.find((r) => r.eventType === 'mission.blocked');
    expect(blocked).toBeTruthy();
    expect(blocked.occurrenceId).toBe('blocked:target_missing');
  });

  it('a terminal Mission is never reevaluated', async () => {
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'x', status: 'delivered', plannedDue: null }];
    await evaluateMission(mission({ missionStatus: 'completed' }) as any, NOW, summary());
    await new Promise((r) => setTimeout(r, 0));
    expect(ledger).toHaveLength(0);
  });

  it('a lost claim does not act', async () => {
    claimResult = false;
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'x', status: 'delivered', plannedDue: null }];
    await evaluateMission(mission() as any, NOW, summary());
    expect(ledger).toHaveLength(0);
  });

  it('recovers via the FALLBACK sweep when no event was delivered (missed event / restart)', async () => {
    deliverables = [{ id: DELIVERABLE_A, projectId: PROJECT_A, code: 'AF-102', title: 'x', status: 'approved', plannedDue: null }];
    intents = [mission({ fireAt: NOW - 1 })];
    const s = await runDueMissions(NOW);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.evaluated).toBe(1);
    expect(ledger.find((r) => r.eventType === 'mission.completed')).toBeTruthy();
  });
});

// ── MATCHING ────────────────────────────────────────────────────────────────
describe('deliverable_issuance — activation matching', () => {
  const evt = (over: Record<string, unknown> = {}) => ({
    eventId: 'e1', type: 'deliverable.status_changed', projectId: PROJECT_A,
    entityType: 'deliverable', entityId: DELIVERABLE_A, occurredAt: new Date().toISOString(), ...over,
  });

  it('matches its own deliverable in its own project', () => {
    expect(matchesDomainEvent(mission() as any, evt() as any)).toBe(true);
  });

  it('is NOT woken by another deliverable, another project, or another event type', () => {
    expect(matchesDomainEvent(mission() as any, evt({ entityId: DELIVERABLE_A2 }) as any)).toBe(false);
    expect(matchesDomainEvent(mission() as any, evt({ projectId: PROJECT_B }) as any)).toBe(false);
    expect(matchesDomainEvent(mission() as any, evt({ type: 'rfi.status_changed' }) as any)).toBe(false);
    expect(matchesDomainEvent(mission() as any, evt({ entityType: 'rfi' }) as any)).toBe(false);
  });

  it('does not use the RFI activation set — the type decides which events wake it', () => {
    // An RFI event for the same project must not reach a deliverable Mission.
    expect(matchesDomainEvent(mission() as any, evt({ type: 'rfi.updated', entityType: 'rfi', entityId: DELIVERABLE_A }) as any)).toBe(false);
  });

  it('a terminal Mission is not woken; the identical active one is', () => {
    expect(matchesDomainEvent(mission({ missionStatus: 'completed' }) as any, evt() as any)).toBe(false);
    expect(matchesDomainEvent(mission({ missionStatus: 'active' }) as any, evt() as any)).toBe(true);
  });

  it('the target entity type is owned by the registry, not retyped', () => {
    expect(missionTargetTypeOf('deliverable_issuance')).toBe('deliverable');
    expect(missionTargetTypeOf('rfi_resolution')).toBe('rfi');
  });
});
