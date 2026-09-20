/**
 * Delivery 7 — Atlas Activity.
 *
 * Driven through the REAL Mission evaluator and the REAL `recordAtlasActivity`,
 * with IPC substituted for an in-memory ledger that ENFORCES the unique dedupe
 * key exactly as `atlas_activity` does. That is what makes the idempotency
 * proofs structural rather than a claim about caller discipline.
 *
 * Non-vacuous properties covered: one row per occurrence even if the transition
 * is processed twice; NO row for a reevaluation that changed nothing; attention
 * classification taken from the event type rather than the wording; acknowledgement
 * that mutates no project state; and auto-resolution that leaves the history alone.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

interface Row {
  id: string;
  projectId: string | null;
  category: string;
  eventType: string;
  severity: string;
  requiresAttention: boolean;
  title: string;
  summary: string;
  sourceType: string;
  sourceId: string;
  entityType: string;
  entityId: string;
  occurrenceId: string;
  dedupeKey: string;
  createdAt: number;
  seenAt: number | null;
  acknowledgedAt: number | null;
  resolvedAt: number | null;
}

let ledger: Row[] = [];
let rfis: any[] = [];
let intents: any[] = [];
let skillImpact = 'material';
let claimResult = true;
/** Records every mutation the ACTIVITY path is allowed to make to project state: none. */
const projectMutations: string[] = [];

// A real UNIQUE constraint on dedupe_key, so idempotency is enforced the way the
// database enforces it rather than by a mock that politely de-duplicates.
vi.mock('../lib/ipc', () => ({
  ipc: {
    atlasActivity: {
      create: async (data: any) => {
        const existing = ledger.find((r) => r.dedupeKey === data.dedupeKey);
        if (existing) return existing;
        const row: Row = {
          id: `act_${ledger.length + 1}`,
          projectId: data.projectId ?? null,
          category: data.category,
          eventType: data.eventType,
          severity: data.severity,
          requiresAttention: !!data.requiresAttention,
          title: data.title ?? '',
          summary: data.summary ?? '',
          sourceType: data.sourceType ?? '',
          sourceId: data.sourceId ?? '',
          entityType: data.entityType ?? '',
          entityId: data.entityId ?? '',
          occurrenceId: data.occurrenceId ?? '',
          dedupeKey: data.dedupeKey,
          createdAt: Date.now(),
          seenAt: null,
          acknowledgedAt: null,
          resolvedAt: null,
        };
        ledger.push(row);
        return row;
      },
      list: async (_p?: string, onlyAttention?: boolean, includeResolved?: boolean) =>
        ledger.filter(
          (r) => (!onlyAttention || r.requiresAttention) && (includeResolved !== false || r.resolvedAt === null),
        ),
      attentionCount: async () => ledger.filter((r) => r.requiresAttention && r.resolvedAt === null).length,
      markSeen: async () => 0,
      acknowledge: async (id: string) => {
        const row = ledger.find((r) => r.id === id);
        if (row && row.acknowledgedAt === null) row.acknowledgedAt = Date.now();
        return true;
      },
      resolveBySource: async (sourceId: string, eventType?: string) => {
        let n = 0;
        for (const r of ledger) {
          if (r.sourceId !== sourceId) continue;
          if (eventType && r.eventType !== eventType) continue;
          if (r.requiresAttention && r.resolvedAt === null) { r.resolvedAt = Date.now(); n += 1; }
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

vi.mock('../lib/autonomousAgent/atlasMessenger', () => ({
  deliverAtlasMessage: async () => ({ status: 'sent' }),
}));

vi.mock('../lib/skills', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/skills')>();
  return {
    ...actual,
    runSkill: async () => ({
      ok: true, skillId: 'rfi_impact_review', version: 1,
      output: {
        findings: [{ rfiId: 'rfi-1', label: 'x', impact: skillImpact, reasons: [], affectedTaskIds: [] }],
        materialCount: skillImpact === 'material' ? 1 : 0,
        reviewSummary: { reviewedRfis: 1, totalUnresolved: 1, reviewedTasks: 0, totalRelevantTasks: 0 },
        truncated: false,
      },
    }),
  };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args: any) => {
      if (channel === 'rfi:list') return rfis;
      if (channel === 'rfi:update' || channel === 'task:update' || channel === 'rfi:create') {
        projectMutations.push(channel);
        return null;
      }
      if (channel === 'project:get') return { id: args?.id };
      return null;
    },
  },
}));

import { evaluateMission } from '../lib/autonomousAgent/intentRunner';
import { acknowledgeActivity, resolveActivityForSource, recordAtlasActivity } from '../lib/atlasActivity';
import { ATLAS_ACTIVITY_REGISTRY } from '../lib/atlasActivity';

const PROJECT_A = 'proj-a';
const RFI_A = 'rfi-1';
const MISSION_ID = 'si_mission_1';
const NOW = 1_700_000_000_000;

const mission = (over: Record<string, unknown> = {}) => ({
  id: MISSION_ID,
  projectId: PROJECT_A,
  commitmentKind: 'mission',
  triggerKind: 'mission',
  status: 'pending',
  missionKind: 'rfi_resolution',
  missionStatus: 'active',
  missionObjective: 'RFI-031 resolved',
  missionTargetType: 'rfi',
  missionTargetId: RFI_A,
  missionDeadlineAt: null,
  missionLastStatus: '',
  missionLastImpact: '',
  missionMonitorImpact: true,
  recurrenceRule: null,
  eventType: '',
  eventFilter: '{}',
  fireAt: 1_000,
  action: 'notify',
  actionPayload: '{}',
  title: 'RFI-031 resolved',
  detail: 'Monitoring RFI-031',
  ...over,
});

const summary = () => ({ evaluated: 1, fired: 0, expired: 0, failed: 0, messages: [] as string[] });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  ledger = [];
  rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'Steypa', status: 'under_review' }];
  intents = [];
  skillImpact = 'material';
  claimResult = true;
  projectMutations.length = 0;
});

describe('Activity — recording from verified outcomes', () => {
  it('records mission.needs_attention when the analysis turns material', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    expect(ledger).toHaveLength(1);
    expect(ledger[0].eventType).toBe('mission.needs_attention');
    expect(ledger[0].projectId).toBe(PROJECT_A);
    expect(ledger[0].category).toBe('mission');
    expect(ledger[0].sourceId).toBe(MISSION_ID);
    expect(ledger[0].entityId).toBe(RFI_A);
  });

  it('records mission.completed once, and auto-resolves the earlier attention item', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    expect(ledger[0].resolvedAt).toBeNull();

    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'Steypa', status: 'answered' }];
    await evaluateMission(mission({ missionStatus: 'needs_attention', missionLastImpact: 'material' }) as any, NOW, summary());
    await flush();

    const completed = ledger.find((r) => r.eventType === 'mission.completed');
    expect(completed).toBeTruthy();
    expect(completed!.requiresAttention).toBe(false);
    // The historical row is NOT deleted or rewritten — only marked resolved.
    expect(ledger[0].eventType).toBe('mission.needs_attention');
    expect(ledger[0].resolvedAt).not.toBeNull();
  });

  it('records mission.blocked for a rejected RFI and resolves the attention item', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'Steypa', status: 'rejected' }];
    await evaluateMission(mission({ missionStatus: 'needs_attention' }) as any, NOW, summary());
    await flush();
    const blocked = ledger.find((r) => r.eventType === 'mission.blocked');
    expect(blocked).toBeTruthy();
    expect(blocked!.requiresAttention).toBe(true);
    expect(ledger[0].resolvedAt).not.toBeNull();
  });
});

describe('Activity — noise suppression', () => {
  it('records NOTHING for a Mission reevaluation that changed no state', async () => {
    skillImpact = 'none';
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    expect(ledger).toHaveLength(0);
  });

  it('records NOTHING for a still-open RFI with impact monitoring off', async () => {
    await evaluateMission(mission({ missionMonitorImpact: false }) as any, NOW, summary());
    await flush();
    expect(ledger).toHaveLength(0);
  });

  it('records NOTHING when a Mission returns to Monitoring after the flag clears', async () => {
    skillImpact = 'none';
    await evaluateMission(
      mission({ missionStatus: 'needs_attention', missionLastImpact: 'material' }) as any,
      NOW,
      summary(),
    );
    await flush();
    expect(ledger).toHaveLength(0); // silent recovery: no "everything is fine" noise
  });

  it('a terminal Mission records nothing further', async () => {
    rfis = [{ id: RFI_A, rfiNo: 'RFI-031', subject: 'x', status: 'answered' }];
    await evaluateMission(mission({ missionStatus: 'completed' }) as any, NOW, summary());
    await flush();
    expect(ledger).toHaveLength(0);
  });

  it('the registry — not the wording — decides attention', () => {
    // A calm-sounding event can require attention, and a loud-sounding one need not.
    const completed = ATLAS_ACTIVITY_REGISTRY.find((e) => e.eventType === 'mission.completed')!;
    const attention = ATLAS_ACTIVITY_REGISTRY.find((e) => e.eventType === 'mission.needs_attention')!;
    expect(completed.requiresAttention).toBe(false);
    expect(attention.requiresAttention).toBe(true);
    expect(attention.severity).toBe('attention');
    // An unknown type is REFUSED, never silently stored.
    recordAtlasActivity({ eventType: 'task.created', title: 'should not be recorded' });
    expect(ledger).toHaveLength(0);
  });
});

describe('Activity — idempotency (structural, not textual)', () => {
  it('the SAME transition processed twice produces ONE row', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    await evaluateMission(mission({ missionStatus: 'active' }) as any, NOW, summary());
    await flush();
    expect(ledger).toHaveLength(1);
  });

  it('the same dedupe key inserted twice collapses even with DIFFERENT wording', async () => {
    recordAtlasActivity({
      eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'first wording',
      sourceId: MISSION_ID, occurrenceId: 'active->needs_attention:material',
    });
    await flush();
    recordAtlasActivity({
      eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'completely different wording',
      sourceId: MISSION_ID, occurrenceId: 'active->needs_attention:material',
    });
    await flush();
    expect(ledger).toHaveLength(1);
    expect(ledger[0].title).toBe('first wording');
  });

  it('a DIFFERENT occurrence is a new row', async () => {
    recordAtlasActivity({
      eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'first',
      sourceId: MISSION_ID, occurrenceId: 'active->needs_attention:material',
    });
    recordAtlasActivity({
      eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'second',
      sourceId: MISSION_ID, occurrenceId: 'active->needs_attention:watch',
    });
    await flush();
    expect(ledger).toHaveLength(2);
  });

  it('another project produces its own row — the key includes the source, not just the type', async () => {
    recordAtlasActivity({
      eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'A',
      sourceId: MISSION_ID, occurrenceId: 'x',
    });
    recordAtlasActivity({
      eventType: 'mission.needs_attention', projectId: 'proj-b', title: 'B',
      sourceId: 'si_other', occurrenceId: 'x',
    });
    await flush();
    expect(ledger).toHaveLength(2);
    expect(ledger.map((r) => r.projectId).sort()).toEqual([PROJECT_A, 'proj-b']);
  });
});

describe('Activity — acknowledgement vs resolution', () => {
  it('acknowledging changes NO project state and keeps the item in history', async () => {
    await evaluateMission(mission() as any, NOW, summary());
    await flush();
    const id = ledger[0].id;

    await acknowledgeActivity(id);

    expect(ledger[0].acknowledgedAt).not.toBeNull();
    // Still present, still historically true, still unresolved.
    expect(ledger).toHaveLength(1);
    expect(ledger[0].resolvedAt).toBeNull();
    // Nothing wrote to the project: no RFI/task/event mutation happened.
    expect(projectMutations).toHaveLength(0);
  });

  it('acknowledgement does NOT resolve, and resolution is independent of it', async () => {
    recordAtlasActivity({
      eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'x',
      sourceId: MISSION_ID, occurrenceId: 'o1',
    });
    await flush();
    await acknowledgeActivity(ledger[0].id);
    expect(ledger[0].resolvedAt).toBeNull();

    await resolveActivityForSource(MISSION_ID, 'mission.needs_attention');
    expect(ledger[0].resolvedAt).not.toBeNull();
  });

  it('auto-resolution only touches items that REQUIRE attention, and only the named source', async () => {
    recordAtlasActivity({ eventType: 'mission.completed', projectId: PROJECT_A, title: 'info', sourceId: MISSION_ID, occurrenceId: 'c1' });
    recordAtlasActivity({ eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'attn', sourceId: MISSION_ID, occurrenceId: 'n1' });
    recordAtlasActivity({ eventType: 'mission.needs_attention', projectId: PROJECT_A, title: 'other source', sourceId: 'si_other', occurrenceId: 'n2' });
    await flush();

    const resolved = await resolveActivityForSource(MISSION_ID, 'mission.needs_attention');
    expect(resolved).toBe(1);
    expect(ledger.find((r) => r.occurrenceId === 'n1')!.resolvedAt).not.toBeNull();
    expect(ledger.find((r) => r.occurrenceId === 'n2')!.resolvedAt).toBeNull();
    // Informational history is never auto-resolved — it was never an issue.
    expect(ledger.find((r) => r.occurrenceId === 'c1')!.resolvedAt).toBeNull();
  });
});
