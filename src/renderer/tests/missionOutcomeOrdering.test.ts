/**
 * M1 final corrective — a NON-TERMINAL Mission outcome must be persisted before
 * anything becomes visible, and a refused transition must produce nothing.
 *
 * The defect this replays: the `active` / `needs_attention` path recorded an
 * Activity row, delivered a notification, incremented `summary.fired` and raised
 * an action proposal BEFORE the guarded `stamp()` — and ignored a `false` result.
 * A runner that lost its claim therefore announced an outcome the durable row
 * never recorded.
 *
 * Driven through the REAL `evaluateMission`. Only IPC, the Activity writer, the
 * messenger, the proposal policy and the Skill boundary are substituted, because
 * a unit environment has no SQLite and no Tauri webview. The in-memory row below
 * models the Rust contract: an update that returns `false` writes NOTHING.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const H = vi.hoisted(() => ({
  updates: [] as Array<{ status: string; summary?: string; token: number }>,
  durable: null as null | {
    missionStatus: string;
    resultSummary: string;
    lastStatus: string;
    lastImpact: string;
    nextFireAt: number;
  },
  updateResult: true,
  /** Total ordering of the durable write and every externally visible effect. */
  events: [] as string[],
  delivered: [] as string[],
  activity: [] as any[],
  resolvedActivity: [] as string[],
  proposals: [] as any[],
  expiries: [] as string[],
  logs: [] as Array<{ kind: 'log' | 'error' | 'warn'; args: any[] }>,
}));

const initialDurable = () => ({
  missionStatus: 'active',
  resultSummary: 'Monitoring RFI-031 (under_review).',
  lastStatus: '',
  lastImpact: '',
  nextFireAt: 1_000,
});

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      claim: async () => 4242,
      release: async () => true,
      releaseStaleClaims: async () => 0,
      list: async () => [],
      updateMission: async (
        _id: string,
        status: string,
        lastStatus: string,
        lastImpact: string,
        nextFireAt: number,
        summary: string | undefined,
        token: number,
      ) => {
        H.updates.push({ status, summary, token });
        if (!H.updateResult) return false; // claim lost — the row stands
        H.events.push('persist');
        H.durable = { missionStatus: status, resultSummary: summary ?? '', lastStatus, lastImpact, nextFireAt };
        return true;
      },
    },
    task: { list: async () => [] },
  },
}));

vi.mock('../store/useLogStore', () => ({
  appLog: (...args: any[]) => H.logs.push({ kind: 'log', args }),
  appError: (...args: any[]) => H.logs.push({ kind: 'error', args }),
  appWarn: (...args: any[]) => H.logs.push({ kind: 'warn', args }),
}));

vi.mock('../lib/autonomousAgent/atlasMessenger', () => ({
  deliverAtlasMessage: async ({ text }: { text: string }) => {
    H.events.push('notify');
    H.delivered.push(text);
    return { status: 'sent' };
  },
}));

vi.mock('../lib/atlasActivity', () => ({
  recordAtlasActivity: (row: any) => {
    H.events.push('activity');
    H.activity.push(row);
  },
  resolveActivityForSource: async (id: string) => {
    H.events.push('resolve');
    H.resolvedActivity.push(id);
    return 1;
  },
}));

vi.mock('../lib/actionProposals', () => ({
  proposeMissionAction: (args: any) => {
    H.events.push('proposal');
    H.proposals.push(args);
    return 'prop-1';
  },
  expireProposalsForCommitment: async (id: string) => {
    H.events.push('expire');
    H.expiries.push(id);
    return 1;
  },
}));

vi.mock('../lib/skills', () => ({
  runSkill: async () => ({ ok: false, error: 'not_called' }),
  renderSkillResult: () => '',
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'rfi:list') {
        return [{ id: 'rfi-1', rfiNo: 'RFI-031', subject: 'Steypa', status: 'under_review' }];
      }
      if (channel === 'project:get') {
        return { id: args?.id, name: 'Project A', lifecycle: 'active', status: 'active' };
      }
      return null;
    },
  },
}));

import { evaluateMission } from '../lib/autonomousAgent/intentRunner';

const PROJECT_A = 'proj-a';
const RFI_A = 'rfi-1';
const NOW = 1_700_000_000_000;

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

const summary = () => ({ evaluated: 1, fired: 0, expired: 0, failed: 0, deferred: 0, messages: [] as string[] });
const successLog = () => H.logs.some((l) => l.kind === 'log' && l.args[1] === 'Mission evaluated');
const refusalLog = () =>
  H.logs.some((l) => l.kind === 'error' && String(l.args[2]?.error ?? '').includes('claim was lost'));

beforeEach(() => {
  H.updates.length = 0;
  H.durable = initialDurable();
  H.updateResult = true;
  H.events.length = 0;
  H.delivered.length = 0;
  H.activity.length = 0;
  H.resolvedActivity.length = 0;
  H.proposals.length = 0;
  H.expiries.length = 0;
  H.logs.length = 0;
});

describe('Mission outcome ordering — a refused guarded write is invisible', () => {
  it('needs_attention: no notification, Activity, proposal or fired count when the stamp is refused', async () => {
    H.updateResult = false;
    const s = summary();
    // A deadline inside the warning window escalates without any Skill call.
    await evaluateMission(mission({ missionDeadlineAt: NOW + 60 * 60 * 1000 }) as any, NOW, s);

    // The transition was ATTEMPTED with the token, and refused.
    expect(H.updates).toHaveLength(1);
    expect(H.updates[0].status).toBe('needs_attention');
    expect(H.updates[0].token).toBe(4242);

    expect(H.delivered).toHaveLength(0);
    expect(H.activity).toHaveLength(0);
    expect(H.proposals).toHaveLength(0);
    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);

    // Durable Mission state is unchanged: the row still holds the previous outcome.
    expect(H.durable).toEqual(initialDurable());
    expect(refusalLog()).toBe(true);
    expect(successLog()).toBe(false);
  });

  it('active: a refused monitoring stamp reports failure instead of pretending it succeeded', async () => {
    H.updateResult = false;
    const s = summary();
    await evaluateMission(mission() as any, NOW, s);

    expect(H.updates).toHaveLength(1);
    expect(H.updates[0].status).toBe('active');
    expect(H.delivered).toHaveLength(0);
    expect(H.activity).toHaveLength(0);
    expect(H.proposals).toHaveLength(0);
    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(H.durable).toEqual(initialDurable());
    expect(successLog()).toBe(false);
  });

  it('clear (needs_attention -> active): refusal resolves no Activity item and expires no proposal', async () => {
    H.updateResult = false;
    const s = summary();
    await evaluateMission(
      mission({ missionStatus: 'needs_attention', missionLastImpact: '' }) as any,
      NOW,
      s,
    );

    expect(H.updates).toHaveLength(1);
    expect(H.updates[0].status).toBe('active');
    expect(H.resolvedActivity).toHaveLength(0);
    expect(H.expiries).toHaveLength(0);
    expect(H.delivered).toHaveLength(0);
    expect(s.fired).toBe(0);
    expect(s.failed).toBe(1);
    expect(H.durable).toEqual(initialDurable());
    expect(successLog()).toBe(false);
  });
});

describe('Mission outcome ordering — a confirmed write still behaves exactly as before', () => {
  it('needs_attention: persists FIRST, then records Activity, notifies, counts and proposes', async () => {
    const s = summary();
    await evaluateMission(mission({ missionDeadlineAt: NOW + 60 * 60 * 1000 }) as any, NOW, s);

    expect(H.updates).toHaveLength(1);
    expect(H.updates[0].status).toBe('needs_attention');
    expect(H.durable?.missionStatus).toBe('needs_attention');
    expect(H.durable?.resultSummary ?? '').toMatch(/^Needs attention/);

    // ORDERING: the durable transition is the first externally observable step.
    expect(H.events[0]).toBe('persist');
    expect(H.events).toEqual(['persist', 'activity', 'notify', 'proposal']);

    expect(H.activity).toHaveLength(1);
    expect(H.activity[0].eventType).toBe('mission.needs_attention');
    expect(H.delivered).toHaveLength(1);
    expect(H.delivered[0]).toMatch(/deadline/i);
    expect(H.proposals).toHaveLength(1);
    expect(H.proposals[0].mission.id).toBe('si_mission_1');
    expect(s.fired).toBe(1);
    expect(s.failed).toBe(0);
    expect(successLog()).toBe(true);
  });

  it('clear: persists FIRST, then resolves Activity and expires the stale proposal', async () => {
    const s = summary();
    await evaluateMission(
      mission({ missionStatus: 'needs_attention', missionLastImpact: '' }) as any,
      NOW,
      s,
    );

    expect(H.updates[0].status).toBe('active');
    expect(H.durable?.missionStatus).toBe('active');

    expect(H.events[0]).toBe('persist');
    expect(H.events.filter((e) => e === 'resolve')).toHaveLength(1);
    expect(H.resolvedActivity).toEqual(['si_mission_1']);
    expect(H.expiries.length).toBeGreaterThan(0);
    expect(H.delivered).toHaveLength(0);
    expect(s.fired).toBe(0);
    expect(s.failed).toBe(0);
    expect(successLog()).toBe(true);
  });
});
