/**
 * Delivery 6 — Atlas Missions.
 *
 * The evaluator is driven through the REAL `evaluateMission` with IPC and the
 * Skill/messenger boundaries substituted, so the completion rule, the state
 * transitions, the notification discipline and the guards are the production
 * ones. The non-vacuous properties the brief requires are here: a completed
 * target completes the Mission, a Mission is not woken by another project's or
 * another RFI's change, a terminal Mission is never evaluated again, a missed
 * event is caught by the fallback sweep, and a failed analytical substep does
 * not fail the deterministic responsibility.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

let rfis: any[] = [];
let projects: any[] = [];
let skillOk = true;
const delivered: string[] = [];
const missionUpdates: Array<{
  id: string;
  status: string;
  lastStatus: string;
  lastImpact: string;
  token?: number;
}> = [];
const resolved: Array<{ id: string; outcome: string }> = [];
/** The claim token the runner must present. `null` = it lost the claim. */
let claimTokenResult: number | null = 4242;
let updateMissionResult = true;

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      list: async () => intents,
      claim: async () => claimTokenResult,
      release: async () => true,
      resolve: async (id: string, outcome: string) => { resolved.push({ id, outcome }); return true; },
      reschedule: async () => true,
      updateMission: async (
        id: string,
        status: string,
        lastStatus: string,
        lastImpact: string,
        _nextFireAt: number,
        _summary: string | undefined,
        token: number,
      ) => {
        missionUpdates.push({ id, status, lastStatus, lastImpact, token });
        return updateMissionResult;
      },
      releaseStaleClaims: async () => 0,
    },
  },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appError: () => {}, appWarn: () => {} }));

vi.mock('../lib/autonomousAgent/atlasMessenger', () => ({
  deliverAtlasMessage: async ({ text }: { text: string }) => { delivered.push(text); return { status: 'sent' }; },
}));

let skillImpact = 'material';
let skillCovered = true;

vi.mock('../lib/skills', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/skills')>();
  return {
    ...actual,
    runSkill: async (skillId: string) => {
      if (!skillOk) return { ok: false, error: 'execution_failed', detail: 'model unavailable' };
      const findings = skillCovered
        ? [{ rfiId: RFI_FOR_SKILL, label: 'RFI-031 — x', impact: skillImpact, reasons: [], affectedTaskIds: [] }]
        : [];
      return {
        ok: true,
        skillId,
        version: 1,
        output: {
          findings,
          materialCount: findings.filter((f) => f.impact === 'material').length,
          reviewSummary: { reviewedRfis: findings.length, totalUnresolved: 1, reviewedTasks: 0, totalRelevantTasks: 0 },
          truncated: false,
        },
      };
    },
  };
});

let intents: any[] = [];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'rfi:list') return rfis;
      if (channel === 'project:get') return projects.find((p) => p.id === args?.id) ?? null;
      return null;
    },
  },
}));

import { evaluateMission, runDueMissions } from '../lib/autonomousAgent/intentRunner';
import {
  matchesDomainEvent,
  resetHandledEventsForTests,
} from '../lib/autonomousAgent/eventTriggers';

const PROJECT_A = 'proj-a';
const PROJECT_B = 'proj-b';
const RFI_A = 'rfi-1';
const RFI_A2 = 'rfi-2';
/** The mock Skill must reference the SAME id the Mission watches. */
const RFI_FOR_SKILL = RFI_A;

const mission = (over: Record<string, unknown> = {}) => ({
  id: 'si_mission_1',
  projectId: PROJECT_A,
  commitmentKind: 'mission',
  triggerKind: 'mission',
  status: 'pending',
  missionKind: 'rfi_resolution',
  missionStatus: 'active',
  missionObjective: 'RFI-031 resolved before the pour',
  missionTargetType: 'rfi',
  missionTargetId: RFI_A,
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
  title: 'RFI-031 resolved before the pour',
  detail: 'Monitoring RFI-031',
  ...over,
});

const summary = () => ({ evaluated: 1, fired: 0, expired: 0, failed: 0, messages: [] as string[] });
const NOW = 1_700_000_000_000;

beforeEach(() => {
  intents = [];
  projects = [{ id: PROJECT_A }, { id: PROJECT_B }];
  rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'Steypa í varðveisluhúsi', status: 'under_review' }];
  delivered.length = 0;
  missionUpdates.length = 0;
  resolved.length = 0;
  skillOk = true;
  skillImpact = 'material';
  skillCovered = true;
  claimTokenResult = 4242;
  updateMissionResult = true;
  resetHandledEventsForTests();
});

describe('Missions — deterministic completion', () => {
  it('an RFI that becomes ANSWERED completes the Mission and notifies ONCE', async () => {
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'answered' }];
    const s = summary();
    await evaluateMission(mission() as any, NOW, s);
    expect(missionUpdates).toHaveLength(1);
    expect(missionUpdates[0].status).toBe('completed');
    // The token the runner claimed with is what it writes with.
    expect(missionUpdates[0].token).toBe(4242);
    // The lifecycle is written by the ONE Mission transition — never a second
    // generic resolve.
    expect(resolved).toHaveLength(0);
    expect(delivered.join(' ')).toMatch(/answered/i);
    expect(delivered.join(' ')).toMatch(/RFI-031/);
    expect(s.fired).toBe(1);
  });

  it('a CLOSED RFI completes it too', async () => {
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'closed' }];
    await evaluateMission(mission() as any, NOW, summary());
    expect(missionUpdates[0].status).toBe('completed');
  });

  it('a REJECTED RFI BLOCKS the Mission rather than claiming success — the objective became unreachable', async () => {
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'rejected' }];
    await evaluateMission(mission() as any, NOW, summary());
    expect(missionUpdates[0].status).toBe('blocked');
    expect(resolved).toHaveLength(0);
    expect(delivered.join(' ')).toMatch(/can no longer be met/i);
  });

  it('a still-open RFI leaves the Mission ACTIVE and says nothing', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    expect(missionUpdates[0].status).toBe('active');
    expect(resolved).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });

  it('terminal Missions are never evaluated again', async () => {
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'answered' }];
    await evaluateMission(mission({ missionStatus: 'completed' }) as any, NOW, summary());
    expect(missionUpdates).toHaveLength(0);
    expect(resolved).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });

  it('a lost claim means this activation does NOT act', async () => {
    claimTokenResult = null;
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'answered' }];
    await evaluateMission(mission() as any, NOW, summary());
    expect(missionUpdates).toHaveLength(0);
  });

  it('a refused Mission write claims no completion and notifies nobody', async () => {
    // The write is refused because the claim was replaced mid-cycle. The
    // evaluator must NOT report a completion, raise a completion Activity row or
    // send a completion notice — the newer owner's state stands.
    updateMissionResult = false;
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'answered' }];
    const s = summary();
    await evaluateMission(mission() as any, NOW, s);
    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(delivered).toHaveLength(0);
  });
});

describe('Missions — entity and project lifecycle', () => {
  it('a DELETED target blocks the Mission with the truth and never retargets a lookalike', async () => {
    rfis = [{ id: 'rfi-other', rfiNo: 'RFI-031', subject: 'Steypa í varðveisluhúsi', status: 'under_review' }];
    await evaluateMission(mission() as any, NOW, summary());
    expect(missionUpdates[0].status).toBe('blocked');
    expect(missionUpdates[0].lastStatus).toBe('');
    expect(delivered.join(' ')).toMatch(/no longer exists/i);
  });

  it('a DELETED project ends the Mission silently (nothing to tell anyone)', async () => {
    projects = [{ id: PROJECT_B }];
    await evaluateMission(mission() as any, NOW, summary());
    expect(missionUpdates[0].status).toBe('blocked');
    expect(resolved).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });

  it('an unknown Mission kind is released, never guessed at', async () => {
    await evaluateMission(mission({ missionKind: 'invented' }) as any, NOW, summary());
    expect(missionUpdates).toHaveLength(0);
  });
});

describe('Missions — activation matching', () => {
  const evt = (over: Record<string, unknown> = {}) => ({
    eventId: 'e1', type: 'rfi.status_changed', projectId: PROJECT_A,
    entityType: 'rfi', entityId: RFI_A, occurredAt: new Date().toISOString(), ...over,
  });

  it('reacts to its own RFI in its own project, on either activation event', () => {
    expect(matchesDomainEvent(mission() as any, evt() as any)).toBe(true);
    expect(matchesDomainEvent(mission() as any, evt({ type: 'rfi.updated' }) as any)).toBe(true);
  });

  it('is NOT woken by another PROJECT', () => {
    expect(matchesDomainEvent(mission() as any, evt({ projectId: PROJECT_B }) as any)).toBe(false);
  });

  it('is NOT woken by another RFI — the canonical entity filter', () => {
    expect(matchesDomainEvent(mission() as any, evt({ entityId: RFI_A2 }) as any)).toBe(false);
  });

  it('is NOT woken by an unrelated event type or entity type', () => {
    expect(matchesDomainEvent(mission() as any, evt({ type: 'task.completed' }) as any)).toBe(false);
    expect(matchesDomainEvent(mission() as any, evt({ entityType: 'task' }) as any)).toBe(false);
  });

  it('a TERMINAL Mission is not woken at all', () => {
    expect(matchesDomainEvent(mission({ missionStatus: 'completed' }) as any, evt() as any)).toBe(false);
    expect(matchesDomainEvent(mission({ missionStatus: 'blocked' }) as any, evt() as any)).toBe(false);
    // Same row, active: it DOES match — so the terminal guard is doing the work.
    expect(matchesDomainEvent(mission({ missionStatus: 'active' }) as any, evt() as any)).toBe(true);
  });

  it('a paused Mission is not woken', () => {
    expect(matchesDomainEvent(mission({ status: 'paused' }) as any, evt() as any)).toBe(false);
  });
});

describe('Missions — needs_attention and recovery', () => {
  it('escalates to needs_attention when the analysis turns material, and notifies', async () => {
    const s = summary();
    await evaluateMission(mission({ missionMonitorImpact: true }) as any, NOW, s);
    expect(missionUpdates[0].status).toBe('needs_attention');
    expect(delivered.join(' ')).toMatch(/material/i);
    expect(missionUpdates[0].lastImpact).toBe('material');
  });

  it('does NOT re-notify while the same material finding persists', async () => {
    await evaluateMission(
      mission({ missionMonitorImpact: true, missionStatus: 'needs_attention', missionLastImpact: 'material' }) as any,
      NOW,
      summary(),
    );
    expect(delivered).toHaveLength(0);
    expect(missionUpdates[0].status).toBe('needs_attention');
  });

  it('returns to ACTIVE silently once the flag clears', async () => {
    skillImpact = 'none';
    await evaluateMission(
      mission({ missionMonitorImpact: true, missionStatus: 'needs_attention', missionLastImpact: 'material' }) as any,
      NOW,
      summary(),
    );
    expect(missionUpdates[0].status).toBe('active');
    expect(delivered).toHaveLength(0);
  });

  it('a FAILED analytical substep never fails the deterministic responsibility', async () => {
    skillOk = false;
    const s = summary();
    await evaluateMission(mission({ missionMonitorImpact: true }) as any, NOW, s);
    // Still stamped as a healthy active Mission: the RFI is open and monitored.
    expect(missionUpdates).toHaveLength(1);
    expect(missionUpdates[0].status).toBe('active');
    expect(s.failed).toBe(0);
  });

  it('warns when an optional deadline enters its window, once', async () => {
    const soon = NOW + 60 * 60 * 1000;
    const s = summary();
    await evaluateMission(mission({ missionDeadlineAt: soon }) as any, NOW, s);
    expect(missionUpdates[0].status).toBe('needs_attention');
    expect(delivered.join(' ')).toMatch(/deadline/i);

    delivered.length = 0;
    await evaluateMission(
      mission({ missionDeadlineAt: soon, missionStatus: 'needs_attention' }) as any,
      NOW,
      summary(),
    );
    expect(delivered).toHaveLength(0);
  });
});

describe('Missions — fallback sweep (missed events and restart recovery)', () => {
  it('completes a Mission whose RFI resolved while no event was delivered', async () => {
    // The event never arrived; the fallback sees the current DB state.
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'answered' }];
    intents = [mission({ fireAt: NOW - 1 })];
    const s = await runDueMissions(NOW);
    expect(s.evaluated).toBe(1);
    expect(missionUpdates[0].status).toBe('completed');
  });

  it('ignores Missions that are not due, and terminal ones', async () => {
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'answered' }];
    intents = [
      mission({ id: 'future', fireAt: NOW + 10_000 }),
      mission({ id: 'done', fireAt: NOW - 1, missionStatus: 'completed' }),
    ];
    const s = await runDueMissions(NOW);
    expect(s.evaluated).toBe(0);
    expect(missionUpdates).toHaveLength(0);
  });
});
