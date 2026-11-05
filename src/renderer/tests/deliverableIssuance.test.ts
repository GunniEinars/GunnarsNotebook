/**
 * Deliverable Issuance Control — the deterministic setup door.
 *
 * The engine (Mission evaluation, deadlines, Activity, proposals, approval) is
 * already certified; these tests cover the ONE thing this workflow added — a way
 * for a PM to start it — plus the guarantees that setup must not break:
 *
 *   - canonical identity (the clicked row's id, never a name);
 *   - one active responsibility per deliverable;
 *   - the deliverable's own status is the authority (nothing to monitor once it
 *     is delivered/approved/cancelled);
 *   - the deadline is DERIVED, never frozen onto the row;
 *   - ZERO model involvement.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let intents: any[] = [];
let created: any[] = [];
let createShouldThrow = false;
let listShouldThrow = false;
let projectLifecycle = 'active';
let projectStatus = 'active';
let projectReadFails = false;

vi.mock('../lib/ipc', () => ({
  ipc: {
    scheduledIntent: {
      list: async (projectId?: string) => {
        if (listShouldThrow) throw new Error('db unavailable');
        return intents.filter((i) => !projectId || i.projectId === projectId);
      },
      create: async (data: any) => {
        if (createShouldThrow) throw new Error('write refused');
        const row = {
          id: `si_${created.length + 1}`,
          status: 'pending',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          ...data,
        };
        created.push(row);
        intents.push(row);
        return row;
      },
    },
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      if (command === 'project:get') {
        if (projectReadFails) throw new Error('database is locked');
        const id = typeof args === 'string' ? args : args?.id;
        if (id !== 'proj-a' && id !== 'proj-b') return null;
        return { id, name: `Project ${id}`, lifecycle: projectLifecycle, status: projectStatus };
      }
      return null;
    },
    listen: async () => () => {},
  },
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appError: () => {}, appWarn: () => {} }));

import {
  startDeliverableIssuanceMonitoring,
  findActiveDeliverableIssuanceMission,
  pickDeliverableMission,
  deliverableMonitoringState,
  deliverableIssuanceLabel,
  DELIVERABLE_ISSUANCE_MISSION_KIND,
} from '../lib/autonomousAgent/deliverableIssuance';

const PROJECT_A = 'proj-a';
const PROJECT_B = 'proj-b';
const DEL_A = 'del-af-102-a';
const DEL_B = 'del-af-102-b';
const NOW = 1_700_000_000_000;

/** Both projects hold a deliverable coded AF-102 — the ambiguity this feature must not resolve by name. */
const deliverable = (over: Record<string, unknown> = {}) => ({
  id: DEL_A,
  projectId: PROJECT_A,
  code: 'AF-102',
  title: 'Burðarþolshönnun',
  status: 'internal_review',
  plannedDue: NOW + 2 * 86_400_000,
  ...over,
});

const missionRow = (over: Record<string, unknown> = {}) => ({
  id: 'si_existing',
  projectId: PROJECT_A,
  commitmentKind: 'mission',
  triggerKind: 'mission',
  status: 'pending',
  missionKind: DELIVERABLE_ISSUANCE_MISSION_KIND,
  missionStatus: 'active',
  missionTargetType: 'deliverable',
  missionTargetId: DEL_A,
  missionDeadlineAt: null,
  createdAt: 1,
  ...over,
});

beforeEach(() => {
  intents = [];
  created = [];
  createShouldThrow = false;
  listShouldThrow = false;
  projectLifecycle = 'active';
  projectStatus = 'active';
  projectReadFails = false;
});

describe('starting monitoring — the canonical mission', () => {
  it('persists canonical identity and a DERIVED deadline (no frozen date on the row)', async () => {
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyMonitoring).toBe(false);
    expect(created).toHaveLength(1);

    const row = created[0];
    expect(row.projectId).toBe(PROJECT_A);
    expect(row.commitmentKind).toBe('mission');
    expect(row.triggerKind).toBe('mission');
    expect(row.missionKind).toBe(DELIVERABLE_ISSUANCE_MISSION_KIND);
    expect(row.missionTargetType).toBe('deliverable');
    expect(row.missionTargetId).toBe(DEL_A);
    expect(row.missionStatus).toBe('active');
    expect(row.title).toBe('AF-102 — Burðarþolshönnun');
    expect(row.missionObjective).toBe('Issue AF-102 — Burðarþolshönnun');
    // The engine derives the deadline from `plannedDue`; storing one would keep
    // warning against a date the deliverable may no longer have.
    expect(row.missionDeadlineAt).toBeNull();
  });

  it('persists the CLICKED row\'s id when two projects hold the same code', async () => {
    const resultB = await startDeliverableIssuanceMonitoring({
      projectId: PROJECT_B,
      deliverable: deliverable({ id: DEL_B, projectId: PROJECT_B }),
    });
    expect(resultB.ok).toBe(true);
    expect(created[0].projectId).toBe(PROJECT_B);
    expect(created[0].missionTargetId).toBe(DEL_B);
  });

  it('refuses a missing project or target without touching the database', async () => {
    const noProject = await startDeliverableIssuanceMonitoring({ projectId: '', deliverable: deliverable() });
    const noTarget = await startDeliverableIssuanceMonitoring({
      projectId: PROJECT_A,
      deliverable: deliverable({ id: '' }),
    });
    expect(noProject.ok).toBe(false);
    expect(noTarget.ok).toBe(false);
    expect(created).toHaveLength(0);
  });
});

describe('one responsibility per deliverable', () => {
  it('reports an existing live Mission instead of creating a second', async () => {
    intents = [missionRow()];
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyMonitoring).toBe(true);
    expect(created).toHaveLength(0);
  });

  it('a PAUSED Mission still owns the deliverable — pausing is not completion', async () => {
    intents = [missionRow({ status: 'paused' })];
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok && result.alreadyMonitoring).toBe(true);
    expect(created).toHaveLength(0);
  });

  it('a completed / blocked / cancelled-lifecycle Mission does NOT block a new one', async () => {
    for (const over of [
      { missionStatus: 'completed' },
      { missionStatus: 'blocked' },
      { status: 'cancelled' },
      { status: 'expired' },
    ]) {
      intents = [missionRow(over)];
      created = [];
      const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
      expect(result.ok, JSON.stringify(over)).toBe(true);
      expect(result.ok && result.alreadyMonitoring, JSON.stringify(over)).toBe(false);
      expect(created, JSON.stringify(over)).toHaveLength(1);
    }
  });

  it('a Mission for a DIFFERENT deliverable or a different Mission type never matches', async () => {
    intents = [
      missionRow({ missionTargetId: 'some-other-deliverable' }),
      missionRow({ missionKind: 'rfi_resolution', missionTargetType: 'rfi' }),
    ];
    expect(findActiveDeliverableIssuanceMission(intents, DEL_A)).toBeNull();
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok && result.alreadyMonitoring).toBe(false);
    expect(created).toHaveLength(1);
  });
});

describe('the deliverable status is the authority', () => {
  it.each(['delivered', 'approved', 'cancelled'])('refuses to monitor a %s deliverable', async (status) => {
    const result = await startDeliverableIssuanceMonitoring({
      projectId: PROJECT_A,
      deliverable: deliverable({ status }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('terminal-deliverable');
    expect(created).toHaveLength(0);
  });

  it('an UNKNOWN status counts as open — losing the ability to monitor is worse', async () => {
    const result = await startDeliverableIssuanceMonitoring({
      projectId: PROJECT_A,
      deliverable: deliverable({ status: 'some_future_status' }),
    });
    expect(result.ok).toBe(true);
    expect(created).toHaveLength(1);
  });
});

describe('failures are reported, never success-shaped', () => {
  it('a read failure creates nothing and says so', async () => {
    listShouldThrow = true;
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('read-failed');
    expect(created).toHaveLength(0);
  });

  it('a create failure creates nothing and says so', async () => {
    createShouldThrow = true;
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('create-failed');
    expect(created).toHaveLength(0);
  });
});

describe('register display state', () => {
  it.each([
    ['active', 'monitoring'],
    ['needs_attention', 'needs_attention'],
    ['completed', 'completed'],
    ['blocked', 'blocked'],
    ['', null],
  ])('missionStatus %s renders as %s', (missionStatus, expected) => {
    expect(deliverableMonitoringState(missionRow({ missionStatus }), true)).toBe(expected);
  });

  it('a caller with no runtime facts gets the fail-closed `saved`, never `monitoring`', () => {
    expect(deliverableMonitoringState(missionRow({ missionStatus: 'active' }))).toBe('saved');
  });

  it('a cancelled LIFECYCLE disappears (the user stopped it) while a terminal OUTCOME is still reported', () => {
    expect(deliverableMonitoringState(missionRow({ status: 'cancelled', missionStatus: 'active' }))).toBeNull();
    expect(deliverableMonitoringState(missionRow({ missionStatus: 'completed' }))).toBe('completed');
  });

  it('the badge prefers the Mission that needs the PM over one quietly monitoring', () => {
    const picked = pickDeliverableMission(
      [
        missionRow({ id: 'quiet', missionStatus: 'active', createdAt: 100 }),
        missionRow({ id: 'urgent', missionStatus: 'needs_attention', createdAt: 50 }),
      ],
      DEL_A,
    );
    expect(picked?.id).toBe('urgent');
  });

  it('a deliverable with no Mission produces no badge', () => {
    expect(pickDeliverableMission([], DEL_A)).toBeNull();
  });

  it('labels a deliverable by reference AND title, degrading gracefully', () => {
    expect(deliverableIssuanceLabel(deliverable())).toBe('AF-102 — Burðarþolshönnun');
    expect(deliverableIssuanceLabel(deliverable({ title: '' }))).toBe('AF-102');
    expect(deliverableIssuanceLabel(null)).toBe('the deliverable');
  });
});

describe('the workflow is deterministic — no model can be involved', () => {
  it('the module imports no model, skill or cloud surface', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'deliverableIssuance.ts'),
      'utf8',
    );
    for (const forbidden of ['runSkill', 'getCloudService', 'streamChat', 'executeChatRequest', 'agentController']) {
      expect(src, `${forbidden} must not appear in the deterministic setup path`).not.toContain(forbidden);
    }
  });

  it('the register DERIVES the semantic event from its own status write', () => {
    // Without this, setting a deliverable to `delivered` in the register is
    // invisible to the Mission watching it, and completion waits for the
    // fallback sweep. Source-level because the wiring is what regressed.
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'components', 'project', 'DeliverablesTracker.tsx'),
      'utf8',
    );
    expect(src).toContain('emitDataChanged(');
    expect(src).toMatch(/previous:\s*\{\s*status: selectedDeliverable\.status\s*\}/);
    expect(src).toMatch(/current:\s*\{\s*status:/);
  });
});

// ── N-01: the deterministic door is lifecycle-gated too ─────────────────────
//
// This module calls `ipc.scheduledIntent.create` DIRECTLY, not the tool
// executor, so before N-01 a frozen/closed project could still have a Mission
// persisted through onboarding. The evaluator deferred it and every UI surface
// said "Saved", but the write had already happened. These cases replay that
// bypass against the REAL function: the row count after a refusal is the proof.
describe('project lifecycle authority on the deterministic monitoring door (N-01)', () => {
  it.each(['frozen', 'closed', 'froze'])(
    'refuses to arm a Mission on a %s project, before any row is written',
    async (lifecycle) => {
      projectLifecycle = lifecycle;
      const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toBe('project-not-writable');
      expect(result.message).toMatch(/Nothing was changed\./);
      if (lifecycle === 'frozen') expect(result.message).toMatch(/frozen/i);
      if (lifecycle === 'closed') expect(result.message).toMatch(/closed/i);
      if (lifecycle === 'froze') expect(result.message).toMatch(/unrecognised project state/i);
      expect(created).toHaveLength(0);
      expect(intents).toHaveLength(0);
    },
  );

  it('a finished project status is refused too — the same authority the tool gate uses', async () => {
    projectStatus = 'cancelled';
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('project-not-writable');
    expect(created).toHaveLength(0);
  });

  it('an unreadable project state fails CLOSED and writes nothing', async () => {
    projectReadFails = true;
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('project-not-writable');
      expect(result.message).toMatch(/could not read the project/i);
    }
    expect(created).toHaveLength(0);
  });

  it('an ACTIVE project still arms the Mission — the gate did not break the feature', async () => {
    const result = await startDeliverableIssuanceMonitoring({ projectId: PROJECT_A, deliverable: deliverable() });
    expect(result.ok).toBe(true);
    expect(created).toHaveLength(1);
  });

  it('a row that belongs to another project is never monitored through this project', async () => {
    const result = await startDeliverableIssuanceMonitoring({
      projectId: PROJECT_A,
      deliverable: deliverable({ projectId: PROJECT_B }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('target-project-mismatch');
    expect(created).toHaveLength(0);
  });
});
