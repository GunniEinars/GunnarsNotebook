/**
 * Atlas Project Onboarding — candidate generation and the deterministic hand-over.
 *
 * The properties that matter here are the ones the brief is strict about:
 * eligibility reuses the SAME predicates the workflow doors use, terminal rows are
 * never offered, the window matches Project Pulse rather than inventing a third
 * one, the true totals survive bounding, isolation is a property of the loader,
 * and nothing at all is created until the PM presses the button — after which every
 * row is reported honestly, including "already monitored" and refusals.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let deliverables: any[] = [];
let rfis: any[] = [];
let intents: any[] = [];
let created: any[] = [];
let projectLifecycle = 'active';

vi.mock('../lib/ipc', () => ({
  ipc: {
    rfi: { list: async () => rfis },
    scheduledIntent: {
      list: async () => intents,
      create: async (data: any) => {
        const row = { id: `si_${created.length + 1}`, status: 'pending', createdAt: created.length + 1, ...data };
        created.push(row);
        intents.push(row);
        return row;
      },
    },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'deliverable_list') return deliverables;
      if (channel === 'project:get') {
        const id = typeof args === 'string' ? args : args?.id;
        if (id !== 'proj-a' && id !== 'proj-b') return null;
        return { id, name: `Project ${id}`, lifecycle: projectLifecycle, status: 'active' };
      }
      return null;
    },
    listen: async () => () => {},
  },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appWarn: () => {}, appError: () => {} }));

import {
  loadMonitoringCandidates,
  monitorSelected,
  RECOMMENDED_WINDOW_DAYS,
  MAX_PER_GROUP,
} from '../lib/onboarding/monitoringCandidates';
import { DELIVERABLE_ISSUANCE_MISSION_KIND } from '../lib/autonomousAgent/deliverableIssuance';
import { RFI_RESOLUTION_MISSION_KIND } from '../lib/autonomousAgent/rfiResolution';

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const PROJECT = 'proj-a';
const OTHER = 'proj-b';

const mkDeliverable = (over: Record<string, unknown> = {}) => ({
  id: 'del-1', projectId: PROJECT, code: 'AF-102', title: 'Burðarþolshönnun',
  status: 'internal_review', plannedDue: NOW + 2 * DAY, ...over,
});
const mkRfi = (over: Record<string, unknown> = {}) => ({
  id: 'rfi-1', projectId: PROJECT, rfiNo: 'RFI-031', subject: 'Foundation detail clarification',
  status: 'under_review', responseDue: NOW + 2 * DAY, ...over,
});
const mkMission = (over: Record<string, unknown> = {}) => ({
  id: 'si-existing', projectId: PROJECT, commitmentKind: 'mission', triggerKind: 'mission',
  status: 'pending', missionKind: DELIVERABLE_ISSUANCE_MISSION_KIND, missionStatus: 'active',
  missionTargetType: 'deliverable', missionTargetId: 'del-1', createdAt: 1, ...over,
});

beforeEach(() => {
  deliverables = []; rfis = []; intents = []; created = [];
  projectLifecycle = 'active';
});

describe('eligibility uses the workflow predicates', () => {
  it('offers open deliverables and unresolved RFIs only', async () => {
    deliverables = [
      mkDeliverable({ id: 'd-open-1', status: 'internal_review' }),
      mkDeliverable({ id: 'd-open-2', status: 'in_progress' }),
      mkDeliverable({ id: 'd-done', status: 'delivered' }),
      mkDeliverable({ id: 'd-approved', status: 'approved' }),
      mkDeliverable({ id: 'd-cancelled', status: 'cancelled' }),
    ];
    rfis = [
      mkRfi({ id: 'r-await', status: 'under_review' }),
      mkRfi({ id: 'r-answered', status: 'answered' }),
      mkRfi({ id: 'r-closed', status: 'closed' }),
      mkRfi({ id: 'r-rejected', status: 'rejected' }),
      mkRfi({ id: 'r-cancelled', status: 'cancelled' }),
    ];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    const ids = [...c.recommended, ...c.other].map((x) => x.entityId).sort();
    expect(ids).toEqual(['d-open-1', 'd-open-2', 'r-await']);
  });

  it('never offers a row whose deliverable is already delivered, even when overdue', async () => {
    deliverables = [mkDeliverable({ status: 'delivered', plannedDue: NOW - 30 * DAY })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(c.recommended).toHaveLength(0);
    expect(c.other).toHaveLength(0);
  });
});

describe('ordering and facts are deterministic and explainable', () => {
  it('orders overdue, then due soon, then dated, then undated', async () => {
    deliverables = [];
    rfis = [
      mkRfi({ id: 'r-undated', rfiNo: 'RFI-004', responseDue: null }),
      mkRfi({ id: 'r-far', rfiNo: 'RFI-003', responseDue: NOW + 20 * DAY }),
      mkRfi({ id: 'r-soon', rfiNo: 'RFI-002', responseDue: NOW + 3 * DAY }),
      mkRfi({ id: 'r-overdue', rfiNo: 'RFI-001', responseDue: NOW - 2 * DAY }),
    ];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(c.recommended.map((x) => x.entityId)).toEqual(['r-overdue', 'r-soon']);
    expect(c.other.map((x) => x.entityId)).toEqual(['r-far', 'r-undated']);
  });

  it('states the reason as a fact, with the human status word', async () => {
    deliverables = [mkDeliverable({ status: 'internal_review', plannedDue: NOW - 2 * DAY })];
    const [c] = (await loadMonitoringCandidates(PROJECT, NOW)).recommended;
    expect(c.facts.join(' · ')).toMatch(/Issue date passed 2 days ago/);
    expect(c.facts.join(' · ')).toMatch(/Still in Internal review/);
  });

  it('uses the SAME 7-day window Project Pulse uses — no third deadline system', async () => {
    expect(RECOMMENDED_WINDOW_DAYS).toBe(7);
    rfis = [
      mkRfi({ id: 'r-inside', responseDue: NOW + 6 * DAY }),
      mkRfi({ id: 'r-outside', responseDue: NOW + 8 * DAY }),
    ];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(c.recommended.map((x) => x.entityId)).toEqual(['r-inside']);
    expect(c.other.map((x) => x.entityId)).toEqual(['r-outside']);
  });

  it('carries no score, percentage or importance', async () => {
    deliverables = [mkDeliverable()];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(JSON.stringify(c)).not.toMatch(/importance|score|percent/i);
  });
});

describe('bounds never shrink the project', () => {
  it('shows at most a screenful but reports the TRUE totals', async () => {
    deliverables = Array.from({ length: 12 }, (_, i) =>
      mkDeliverable({ id: `d-${i}`, code: `AF-${100 + i}`, plannedDue: NOW - (i + 1) * DAY }));
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(c.recommended).toHaveLength(MAX_PER_GROUP);
    expect(c.totals.recommended).toBe(12);
    expect(c.truncated).toBe(true);
  });

  it('does not claim truncation when everything fits', async () => {
    deliverables = [mkDeliverable()];
    expect((await loadMonitoringCandidates(PROJECT, NOW)).truncated).toBe(false);
  });
});

describe('already-monitored rows are shown, not selectable', () => {
  it('moves a row with a live Mission out of the selectable groups', async () => {
    deliverables = [mkDeliverable({ id: 'del-1' }), mkDeliverable({ id: 'del-2', code: 'AF-103' })];
    intents = [mkMission({ missionTargetId: 'del-1' })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(c.alreadyMonitored.map((x) => x.entityId)).toEqual(['del-1']);
    expect(c.recommended.map((x) => x.entityId)).toEqual(['del-2']);
    expect(c.totals.alreadyMonitored).toBe(1);
  });

  it('a Mission whose lifecycle ended does not count as monitoring', async () => {
    deliverables = [mkDeliverable({ id: 'del-1' })];
    intents = [mkMission({ missionTargetId: 'del-1', status: 'cancelled' })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(c.alreadyMonitored).toHaveLength(0);
    expect(c.recommended.map((x) => x.entityId)).toEqual(['del-1']);
  });

  it('an RFI Mission is matched by its own kind and target', async () => {
    rfis = [mkRfi({ id: 'rfi-1' })];
    intents = [mkMission({
      missionKind: RFI_RESOLUTION_MISSION_KIND, missionTargetType: 'rfi', missionTargetId: 'rfi-1',
    })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    expect(c.alreadyMonitored.map((x) => x.entityId)).toEqual(['rfi-1']);
  });
});

describe('project isolation', () => {
  it('never offers another project\'s identically-coded rows', async () => {
    deliverables = [
      mkDeliverable({ id: 'del-a' }),
      mkDeliverable({ id: 'del-b', projectId: OTHER, code: 'AF-102', title: 'Burðarþolshönnun', plannedDue: NOW - 9 * DAY }),
    ];
    rfis = [
      mkRfi({ id: 'rfi-a' }),
      mkRfi({ id: 'rfi-b', projectId: OTHER, rfiNo: 'RFI-031', subject: 'Foundation detail clarification' }),
    ];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    const all = [...c.recommended, ...c.other, ...c.alreadyMonitored].map((x) => x.entityId);
    expect(all).toContain('del-a');
    expect(all).toContain('rfi-a');
    expect(all).not.toContain('del-b');
    expect(all).not.toContain('rfi-b');
    expect(JSON.stringify(c)).not.toContain('del-b');
  });
});

describe('nothing is created until the PM asks', () => {
  it('loading candidates writes nothing at all', async () => {
    deliverables = [mkDeliverable()];
    rfis = [mkRfi()];
    await loadMonitoringCandidates(PROJECT, NOW);
    expect(created).toHaveLength(0);
  });
});

describe('monitorSelected reports the truth per row', () => {
  it('creates one canonical Mission per selected row, and only those', async () => {
    deliverables = [mkDeliverable({ id: 'del-1' }), mkDeliverable({ id: 'del-2', code: 'AF-103' })];
    rfis = [mkRfi({ id: 'rfi-1' })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    // Select the first deliverable and the RFI, deliberately not the second.
    const chosen = [c.recommended.find((x) => x.entityId === 'del-1')!, c.recommended.find((x) => x.entityId === 'rfi-1')!];
    const outcome = await monitorSelected(PROJECT, chosen);

    expect(outcome.applied).toHaveLength(2);
    expect(created).toHaveLength(2);
    expect(created.map((r) => r.missionTargetId).sort()).toEqual(['del-1', 'rfi-1']);
    expect(created.find((r) => r.missionTargetId === 'del-1')!.missionKind).toBe(DELIVERABLE_ISSUANCE_MISSION_KIND);
    expect(created.find((r) => r.missionTargetId === 'rfi-1')!.missionKind).toBe(RFI_RESOLUTION_MISSION_KIND);
    expect(created.every((r) => r.projectId === PROJECT)).toBe(true);
  });

  it('a row that gained a Mission after it was displayed is SKIPPED, not duplicated', async () => {
    deliverables = [mkDeliverable({ id: 'del-1' })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    const chosen = c.recommended.filter((x) => x.entityId === 'del-1');

    // The race: another supported path creates the Mission between display and apply.
    intents = [mkMission({ missionTargetId: 'del-1' })];
    const outcome = await monitorSelected(PROJECT, chosen);

    expect(created).toHaveLength(0);
    expect(outcome.applied).toHaveLength(0);
    expect(outcome.skipped).toHaveLength(1);
    expect(outcome.skipped[0].reason).toBe('already-monitored');
  });

  it('a refused row is reported as failed, and the successes are NOT rolled back', async () => {
    deliverables = [mkDeliverable({ id: 'del-1' })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    const stale = [
      ...c.recommended,
      // Simulates a row that became terminal after it was listed.
      { ...c.recommended[0], entityId: 'del-now-cancelled', row: mkDeliverable({ id: 'del-now-cancelled', status: 'cancelled' }) },
    ];
    const outcome = await monitorSelected(PROJECT, stale);
    expect(outcome.applied).toHaveLength(1);
    expect(outcome.failed).toHaveLength(1);
    expect(outcome.failed[0].reason).toBe('terminal-deliverable');
    expect(created).toHaveLength(1);
  });

  it('selecting nothing creates nothing', async () => {
    const outcome = await monitorSelected(PROJECT, []);
    expect(outcome).toEqual({ applied: [], skipped: [], failed: [] });
    expect(created).toHaveLength(0);
  });

  // ── N-01 — the onboarding bypass, replayed end to end ────────────────────
  // P1-03 reproduced this natively: a Frozen project's "Monitor selected"
  // called these functions, which wrote through `ipc.scheduledIntent.create`
  // directly. The evaluator deferred the row and the UI truthfully said
  // "Saved", but the write had already happened. A UI-disabled button is not
  // protection; the row count is the proof.
  it.each(['frozen', 'closed', 'froze'])(
    'creates NO Mission on a %s project and reports the lifecycle reason',
    async (lifecycle) => {
      projectLifecycle = lifecycle;
      deliverables = [mkDeliverable({ id: 'del-1' })];
      rfis = [mkRfi({ id: 'rfi-1' })];
      const c = await loadMonitoringCandidates(PROJECT, NOW);
      const chosen = [...c.recommended];

      const outcome = await monitorSelected(PROJECT, chosen);

      expect(created).toHaveLength(0);
      expect(intents).toHaveLength(0);
      expect(outcome.applied).toHaveLength(0);
      expect(outcome.failed.length).toBe(2);
      for (const failure of outcome.failed) {
        expect(failure.reason).toBe('project-not-writable');
        expect(failure.message).toMatch(/Nothing was changed\./);
      }
      const messages = outcome.failed.map((f) => f.message || '').join(' ');
      if (lifecycle === 'frozen') expect(messages).toMatch(/frozen/i);
      if (lifecycle === 'closed') expect(messages).toMatch(/closed/i);
      if (lifecycle === 'froze') expect(messages).toMatch(/unrecognised project state/i);
    },
  );

  it('an ACTIVE project still applies every selected row', async () => {
    deliverables = [mkDeliverable({ id: 'del-1' })];
    rfis = [mkRfi({ id: 'rfi-1' })];
    const c = await loadMonitoringCandidates(PROJECT, NOW);
    const outcome = await monitorSelected(PROJECT, [...c.recommended]);
    expect(outcome.failed).toHaveLength(0);
    expect(outcome.applied).toHaveLength(2);
    expect(created).toHaveLength(2);
  });
});

describe('the module owns no creation logic of its own', () => {
  it('routes every write through the two workflow functions', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'onboarding', 'monitoringCandidates.ts'), 'utf8');
    expect(src).toContain('startDeliverableIssuanceMonitoring');
    expect(src).toContain('startRfiResolutionMonitoring');
    // A second Mission-creation implementation is exactly what this forbids.
    expect(src).not.toContain('scheduledIntent.create');
    expect(src).not.toMatch(/missionKind:\s*'/);
  });
});
