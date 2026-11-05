/**
 * RFI Resolution Control — the deterministic setup door.
 *
 * The Mission substrate (evaluator, semantic events, deadline window, Activity,
 * bounded follow-up-task proposal, approval gate, wasApplied truth) is certified
 * and untouched. These tests cover what this workflow ADDED — a way for a PM to
 * start it — and the guarantees setup must not break:
 *
 *   - canonical identity (the clicked row's id, never a name or a reference);
 *   - one active responsibility per RFI;
 *   - there is no resolution work left to own once the RFI is answered/closed/
 *     rejected/cancelled;
 *   - the deadline and the impact analysis come from the Mission contract, not
 *     from a snapshot frozen at setup time;
 *   - ZERO model involvement on the setup path.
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
  startRfiResolutionMonitoring,
  findActiveRfiResolutionMission,
  pickRfiResolutionMission,
  rfiResolutionMonitoringState,
  rfiResolutionLabel,
  isResolvableRfi,
  RFI_RESOLUTION_MISSION_KIND,
} from '../lib/autonomousAgent/rfiResolution';

const PROJECT_A = 'proj-a';
const PROJECT_B = 'proj-b';
const RFI_A = 'rfi-031-in-a';
const RFI_B = 'rfi-031-in-b';
const NOW = 1_700_000_000_000;

/** Both projects hold an "RFI-031" — the ambiguity this feature must not resolve by text. */
const rfi = (over: Record<string, unknown> = {}) => ({
  id: RFI_A,
  projectId: PROJECT_A,
  rfiNo: 'RFI-031',
  subject: 'Foundation detail clarification',
  status: 'under_review',
  responseDue: NOW + 2 * 86_400_000,
  ...over,
});

const missionRow = (over: Record<string, unknown> = {}) => ({
  id: 'si_existing',
  projectId: PROJECT_A,
  commitmentKind: 'mission',
  triggerKind: 'mission',
  status: 'pending',
  missionKind: RFI_RESOLUTION_MISSION_KIND,
  missionStatus: 'active',
  missionTargetType: 'rfi',
  missionTargetId: RFI_A,
  missionDeadlineAt: null,
  missionMonitorImpact: true,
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
  it('persists canonical identity, no frozen deadline, and the declared impact substep', async () => {
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyMonitoring).toBe(false);
    expect(created).toHaveLength(1);

    const row = created[0];
    expect(row.projectId).toBe(PROJECT_A);
    expect(row.commitmentKind).toBe('mission');
    expect(row.triggerKind).toBe('mission');
    expect(row.missionKind).toBe(RFI_RESOLUTION_MISSION_KIND);
    expect(row.missionTargetType).toBe('rfi');
    expect(row.missionTargetId).toBe(RFI_A);
    expect(row.missionStatus).toBe('active');
    expect(row.title).toBe('RFI-031 — Foundation detail clarification');
    expect(row.missionObjective).toBe('Resolve RFI-031 — Foundation detail clarification');
    // The engine derives the deadline from the row's live `responseDue`; storing
    // one would keep warning against a response date the RFI no longer has.
    expect(row.missionDeadlineAt).toBeNull();
    // The workflow's whole difference: the engine runs the bounded
    // `rfi_impact_review` substep on this Mission's own activation events.
    expect(row.missionMonitorImpact).toBe(true);
  });

  it('persists the CLICKED row\'s id when two projects hold the same reference', async () => {
    const resultB = await startRfiResolutionMonitoring({
      projectId: PROJECT_B,
      rfi: rfi({ id: RFI_B, projectId: PROJECT_B, subject: 'A different question' }),
    });
    expect(resultB.ok).toBe(true);
    expect(created[0].projectId).toBe(PROJECT_B);
    expect(created[0].missionTargetId).toBe(RFI_B);
  });

  it('refuses a missing project or target without touching the database', async () => {
    expect((await startRfiResolutionMonitoring({ projectId: '', rfi: rfi() })).ok).toBe(false);
    expect((await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi({ id: '' }) })).ok).toBe(false);
    expect(created).toHaveLength(0);
  });
});

describe('one responsibility per RFI', () => {
  it('reports an existing live Mission instead of creating a second', async () => {
    intents = [missionRow()];
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyMonitoring).toBe(true);
    expect(created).toHaveLength(0);
  });

  it('a PAUSED Mission still owns the RFI — pausing is not completion', async () => {
    intents = [missionRow({ status: 'paused' })];
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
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
      const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
      expect(result.ok && result.alreadyMonitoring, JSON.stringify(over)).toBe(false);
      expect(created, JSON.stringify(over)).toHaveLength(1);
    }
  });

  it('a Mission for a DIFFERENT RFI or a different Mission type never matches', async () => {
    intents = [
      missionRow({ missionTargetId: 'some-other-rfi' }),
      missionRow({ missionKind: 'deliverable_issuance', missionTargetType: 'deliverable' }),
    ];
    expect(findActiveRfiResolutionMission(intents, RFI_A)).toBeNull();
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
    expect(result.ok && result.alreadyMonitoring).toBe(false);
    expect(created).toHaveLength(1);
  });
});

describe('the RFI status is the authority', () => {
  it.each(['answered', 'closed', 'rejected', 'cancelled'])(
    'refuses to monitor a %s RFI — there is nothing left to resolve',
    async (status) => {
      const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi({ status }) });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('not-awaiting-response');
      expect(created).toHaveLength(0);
    },
  );

  it.each(['draft', 'submitted', 'under_review'])('monitors a %s RFI', async (status) => {
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi({ status }) });
    expect(result.ok).toBe(true);
    expect(created).toHaveLength(1);
  });

  it('an UNKNOWN status counts as awaiting — losing the ability to monitor is worse', async () => {
    const result = await startRfiResolutionMonitoring({
      projectId: PROJECT_A,
      rfi: rfi({ status: 'awaiting_consultant' }),
    });
    expect(result.ok).toBe(true);
    expect(created).toHaveLength(1);
  });

  it('the door predicate is the shared `isAwaitingResponse`, not a second status list', () => {
    expect(isResolvableRfi({ id: 'x', status: 'under_review' })).toBe(true);
    expect(isResolvableRfi({ id: 'x', status: 'answered' })).toBe(false);
    expect(isResolvableRfi({ id: 'x', status: 'nonsense' })).toBe(true);
    expect(isResolvableRfi(null)).toBe(false);
  });
});

describe('failures are reported, never success-shaped', () => {
  it('a read failure creates nothing and says so', async () => {
    listShouldThrow = true;
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('read-failed');
    expect(created).toHaveLength(0);
  });

  it('a create failure creates nothing and says so', async () => {
    createShouldThrow = true;
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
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
    expect(rfiResolutionMonitoringState(missionRow({ missionStatus }), true)).toBe(expected);
  });

  it('a caller with no runtime facts gets the fail-closed `saved`, never `monitoring`', () => {
    expect(rfiResolutionMonitoringState(missionRow({ missionStatus: 'active' }))).toBe('saved');
  });

  it('a cancelled LIFECYCLE disappears while a terminal OUTCOME is still reported', () => {
    expect(rfiResolutionMonitoringState(missionRow({ status: 'cancelled', missionStatus: 'active' }))).toBeNull();
    expect(rfiResolutionMonitoringState(missionRow({ missionStatus: 'completed' }))).toBe('completed');
  });

  it('the badge prefers the Mission that needs the PM over one quietly monitoring', () => {
    const picked = pickRfiResolutionMission(
      [
        missionRow({ id: 'quiet', missionStatus: 'active', createdAt: 100 }),
        missionRow({ id: 'urgent', missionStatus: 'needs_attention', createdAt: 50 }),
      ],
      RFI_A,
    );
    expect(picked?.id).toBe('urgent');
  });

  it('labels an RFI by reference AND subject, degrading gracefully', () => {
    expect(rfiResolutionLabel(rfi())).toBe('RFI-031 — Foundation detail clarification');
    expect(rfiResolutionLabel(rfi({ subject: '' }))).toBe('RFI-031');
    expect(rfiResolutionLabel(null)).toBe('the watched RFI');
  });
});

describe('one duplicate policy, two workflows', () => {
  it('RFI setup reuses the shared Mission lookup instead of re-implementing it', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'rfiResolution.ts'),
      'utf8',
    );
    expect(source).toContain('findActiveMission(');
    expect(source).toContain('missionMonitoringState(');
    // The shape the shared module owns — a workflow must not grow its own.
    expect(source).not.toMatch(/\.find\(\(i\)\s*=>\s*isActiveMission/);
  });

  it('the deliverable workflow now delegates to that same shared policy', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'deliverableIssuance.ts'),
      'utf8',
    );
    expect(source).toContain("from './missionMonitoring'");
    expect(source).not.toMatch(/\.find\(\(i\)\s*=>\s*isActiveMission/);
  });
});

describe('the workflow is deterministic — no model can be involved', () => {
  it('the module imports no model, skill or cloud surface', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'rfiResolution.ts'),
      'utf8',
    );
    for (const forbidden of ['runSkill', 'getCloudService', 'streamChat', 'executeChatRequest', 'agentController']) {
      expect(src, `${forbidden} must not appear in the deterministic setup path`).not.toContain(forbidden);
    }
  });

  it('both RFI registers DERIVE the semantic event from their own status write', () => {
    // Without this, setting an RFI to `answered` in a register is invisible to
    // the Mission watching it, and completion waits for the fallback sweep.
    for (const file of [
      ['src', 'renderer', 'components', 'project', 'RFITracker.tsx'],
      ['src', 'renderer', 'pages', 'RfiLog.tsx'],
    ]) {
      const src = readFileSync(join(process.cwd(), ...file), 'utf8');
      expect(src, `${file.join('/')} must emit the change context`).toMatch(
        /previous:\s*\{\s*status:\s*initial\.status\s*\}/,
      );
      expect(src, `${file.join('/')} must emit the resulting status`).toMatch(/current:\s*\{\s*status:/);
      expect(src, `${file.join('/')} must scope the event to a project`).toMatch(/type:\s*'rfi',\s*action:\s*'update'/);
    }
  });

  it('a bulk status change emits ONE event per row, with its own canonical id', () => {
    // The old batched `{ id: '' }` carried no identity, so a Mission watching any
    // of the rows saw nothing at all.
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'pages', 'RfiLog.tsx'), 'utf8');
    expect(src).not.toMatch(/emitDataChanged\(\{\s*type:\s*'rfi',\s*action:\s*'update',\s*id:\s*''\s*\}\)/);
    expect(src).toContain('previous: { status: byId.get(id)?.status }');
  });

  it('the RFI Mission type derives its deadline from the row, like the deliverable type', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'missions.ts'),
      'utf8',
    );
    // The RFI evaluator must report `derivedDeadlineAt` — without it the RFI
    // Mission could never deadline-escalate, only impact-escalate.
    const rfiBlock = src.slice(src.indexOf("kind: 'rfi_resolution'"), src.indexOf("kind: 'deliverable_issuance'"));
    expect(rfiBlock).toContain('derivedDeadlineAt: responseDue');
    expect(rfiBlock).toContain('responseDue');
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
      const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });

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
    projectStatus = 'archived';
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('project-not-writable');
    expect(created).toHaveLength(0);
  });

  it('an unreadable project state fails CLOSED and writes nothing', async () => {
    projectReadFails = true;
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('project-not-writable');
      expect(result.message).toMatch(/could not read the project/i);
    }
    expect(created).toHaveLength(0);
  });

  it('an ACTIVE project still arms the Mission — the gate did not break the feature', async () => {
    const result = await startRfiResolutionMonitoring({ projectId: PROJECT_A, rfi: rfi() });
    expect(result.ok).toBe(true);
    expect(created).toHaveLength(1);
  });

  it('a row that belongs to another project is never monitored through this project', async () => {
    const result = await startRfiResolutionMonitoring({
      projectId: PROJECT_A,
      rfi: rfi({ projectId: PROJECT_B }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('target-project-mismatch');
    expect(created).toHaveLength(0);
  });
});
