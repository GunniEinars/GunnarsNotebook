/**
 * Project Pulse — the deterministic cross-register snapshot, the bounded cloud
 * synthesis, and the read-only guarantee.
 *
 * The brief's load-bearing properties for this workflow are all asserted here:
 * project isolation, preserved counts when the candidate packet is bounded, one
 * combined item per canonical record, no health score, reference validation that
 * cannot survive an invented id, a truthful deterministic fallback, and the
 * absence of any write on the review path.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let tasks: any[] = [];
let rfis: any[] = [];
let deliverables: any[] = [];
let risks: any[] = [];
let events: any[] = [];
let missions: any[] = [];
let activity: any[] = [];
let project: any = { id: 'proj-a', name: 'Hafnarbakki' };
let cloudAvailableValue = false;
let cloudChatImpl: (prompt: string, system?: string, opts?: any) => Promise<any> = async () => ({ response: '', model: 'fake' });
let chatCalls = 0;

vi.mock('../lib/ipc', () => ({
  ipc: {
    task: { list: async () => tasks },
    rfi: { list: async () => rfis },
    scheduledIntent: { list: async () => missions },
    atlasActivity: { list: async () => activity },
  },
}));

const runtimeState = vi.hoisted(() => ({
  snapshot: {
    monitoringEnabled: false,
    loopState: 'stopped',
    pauseReason: null as string | null,
    eventTriggersRunning: false,
    commitmentRuntimeRunning: false,
    projectLifecycleKnown: true,
    manageableProjectIds: new Set<string>(),
    unrecognisedProjectIds: new Set<string>(),
  },
}));

vi.mock('../lib/autonomousAgent/commitmentStatus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/autonomousAgent/commitmentStatus')>();
  return {
    ...actual,
    readCommitmentRuntimeSnapshot: async () => runtimeState.snapshot,
  };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string) => {
      if (channel === 'project:get') return project;
      if (channel === 'deliverable_list') return deliverables;
      if (channel === 'risk:list') return risks;
      if (channel === 'event:list') return events;
      return null;
    },
  },
}));

vi.mock('../lib/aiRouting', () => ({ cloudAvailable: () => cloudAvailableValue }));

vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudServiceWithFallback: () => ({
    chat: (prompt: string, system?: string, opts?: any) => {
      chatCalls += 1;
      return cloudChatImpl(prompt, system, opts);
    },
  }),
}));

vi.mock('../store/useLogStore', () => ({ appLog: () => {}, appWarn: () => {}, appError: () => {} }));

// P1-02: the consent gate has its own suite. Here the cloud leg must be
// allowed so the synthesis/reference-validation contract is what is measured.
vi.mock('../lib/featureCloudConsent', () => ({
  authorizeFeatureCloudDispatch: async () => ({
    allowed: true,
    basis: 'operation-authorization',
    authorization: {
      grantId: 'test',
      scope: 'request',
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'fake',
      projectId: null,
      recipients: [{ provider: 'openrouter', model: 'fake', endpoint: 'openrouter' }],
    },
    recipients: [{ provider: 'openrouter', model: 'fake', endpoint: 'openrouter' }],
  }),
  featureCloudService: () => ({
    chat: (prompt: string, system?: string, opts?: any) => {
      chatCalls += 1;
      return cloudChatImpl(prompt, system, opts);
    },
  }),
}));

import {
  buildPulseSnapshot,
  planDeterministicPulse,
  renderPulseEvidence,
  projectPulseSkill,
} from '../lib/skills/projectPulse';
import { renderSkillResult, getSkill, PROJECT_PULSE_SKILL_ID } from '../lib/skills';

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const PROJECT_A = 'proj-a';
const PROJECT_B = 'proj-b';

const mkTask = (over: Record<string, unknown> = {}) => ({
  id: 'task-1', projectId: PROJECT_A, title: 'Steypuvinna', status: 'todo',
  dueDate: NOW - 2 * DAY, completedAt: null, updatedAt: NOW, ...over,
});
const mkRfi = (over: Record<string, unknown> = {}) => ({
  id: 'rfi-1', projectId: PROJECT_A, rfiNo: 'RFI-031', subject: 'Foundation detail clarification',
  status: 'under_review', responseDue: NOW + 2 * DAY, answeredAt: null, updatedAt: NOW, ...over,
});
const mkDeliverable = (over: Record<string, unknown> = {}) => ({
  id: 'del-1', projectId: PROJECT_A, code: 'AF-102', title: 'Burðarþolshönnun',
  status: 'internal_review', plannedDue: NOW + DAY, actualCompletedAt: null, updatedAt: NOW, ...over,
});
const mkRisk = (over: Record<string, unknown> = {}) => ({
  id: 'risk-1', projectId: PROJECT_A, title: 'Veður', status: 'open', riskScore: 16, ...over,
});
const mkMission = (over: Record<string, unknown> = {}) => ({
  id: 'si-1', projectId: PROJECT_A, commitmentKind: 'mission', triggerKind: 'mission',
  status: 'pending', missionKind: 'rfi_resolution', missionStatus: 'needs_attention',
  missionTargetType: 'rfi', missionTargetId: 'rfi-1', missionLastImpact: null,
  createdAt: 1, updatedAt: NOW, ...over,
});
const mkAttention = (over: Record<string, unknown> = {}) => ({
  id: 'act-1', projectId: PROJECT_A, eventType: 'mission.needs_attention', requiresAttention: true,
  resolvedAt: null, entityType: 'rfi', entityId: 'rfi-1', sourceId: 'si-1', createdAt: NOW, ...over,
});

beforeEach(() => {
  tasks = []; rfis = []; deliverables = []; risks = []; events = []; missions = []; activity = [];
  project = { id: PROJECT_A, name: 'Hafnarbakki' };
  cloudAvailableValue = false;
  chatCalls = 0;
  cloudChatImpl = async () => ({ response: '', model: 'fake' });
  runtimeState.snapshot = {
    monitoringEnabled: false,
    loopState: 'stopped',
    pauseReason: null,
    eventTriggersRunning: false,
    commitmentRuntimeRunning: false,
    projectLifecycleKnown: true,
    manageableProjectIds: new Set<string>(),
    unrecognisedProjectIds: new Set<string>(),
  };
});

describe('P1-03 runtime truth in the snapshot', () => {
  it('a PAUSED loop is reported as paused, never as "off"', async () => {
    project = { id: PROJECT_A, name: 'Hafnarbakki', lifecycle: 'active', status: 'active' };
    runtimeState.snapshot = {
      ...runtimeState.snapshot,
      monitoringEnabled: true,
      loopState: 'paused',
    };
    const snapshot = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snapshot.atlasMonitoringActive).toBe(false);
    expect(snapshot.atlasMonitoringPaused).toBe(true);
  });

  it('a Frozen project is not live even when the loop is running', async () => {
    project = { id: PROJECT_A, name: 'Hafnarbakki', lifecycle: 'frozen', status: 'active' };
    runtimeState.snapshot = {
      ...runtimeState.snapshot,
      monitoringEnabled: true,
      loopState: 'idle',
      eventTriggersRunning: true,
    };
    const snapshot = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snapshot.atlasMonitoringActive).toBe(false);
  });
});

describe('the snapshot is project-scoped', () => {
  it('never lets another project\'s facts in', async () => {
    tasks = [
      mkTask(),
      mkTask({ id: 'task-b', projectId: PROJECT_B, title: 'Decoy task', dueDate: NOW - 9 * DAY }),
    ];
    rfis = [
      mkRfi(),
      mkRfi({ id: 'rfi-b', projectId: PROJECT_B, rfiNo: 'RFI-031', subject: 'Decoy RFI' }),
    ];
    deliverables = [
      mkDeliverable(),
      mkDeliverable({ id: 'del-b', projectId: PROJECT_B, code: 'AF-102', plannedDue: NOW - 5 * DAY }),
    ];
    risks = [mkRisk(), mkRisk({ id: 'risk-b', projectId: PROJECT_B, riskScore: 25 })];
    missions = [mkMission(), mkMission({ id: 'si-b', projectId: PROJECT_B, missionTargetId: 'rfi-b' })];
    activity = [mkAttention(), mkAttention({ id: 'act-b', projectId: PROJECT_B, entityId: 'rfi-b' })];

    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    const ids = new Set(snap.candidates.map((c) => c.entityId));
    const serialized = JSON.stringify(snap);

    expect(serialized).not.toContain('task-b');
    expect(serialized).not.toContain('rfi-b');
    expect(serialized).not.toContain('del-b');
    expect(serialized).not.toContain('risk-b');
    expect(serialized).not.toContain('si-b');
    expect(ids.has('task-1')).toBe(true);
    expect(snap.counts.risks.critical).toBe(1);
  });
});

describe('counts are preserved when the candidate packet is bounded', () => {
  it('reports every overdue task even though only the most relevant become candidates', async () => {
    tasks = Array.from({ length: 25 }, (_, i) =>
      mkTask({ id: `task-${i}`, title: `Overdue ${i}`, dueDate: NOW - (i + 1) * DAY }),
    );
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snap.counts.tasks.overdue).toBe(25);
    expect(snap.candidates.length).toBe(18);
    expect(snap.truncated).toBe(true);
    expect(snap.candidates.length).toBeLessThan(25);
  });

  it('does not claim truncation when the whole project fits', async () => {
    tasks = [mkTask()];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snap.truncated).toBe(false);
  });
});

describe('the shared status predicates are the authority', () => {
  it('does not count archived work as open or overdue, and does not call it progress', async () => {
    tasks = [
      mkTask({ id: 'archived-1', status: 'archived', dueDate: NOW - 10 * DAY, completedAt: NOW - DAY }),
      mkTask({ id: 'done-1', status: 'done', dueDate: NOW - 10 * DAY, completedAt: NOW - DAY }),
    ];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snap.counts.tasks.overdue).toBe(0);
    expect(snap.counts.tasks.open).toBe(0);
    expect(snap.counts.tasks.completedThisWindow).toBe(1);
    expect(snap.candidates.some((c) => c.entityId === 'archived-1')).toBe(false);
  });

  it('an answered RFI is not awaiting a response and counts as progress', async () => {
    rfis = [mkRfi({ id: 'answered-1', status: 'answered', answeredAt: NOW - DAY })];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snap.counts.rfis.awaiting).toBe(0);
    expect(snap.counts.rfis.answeredThisWindow).toBe(1);
    expect(snap.candidates[0].suggested).toBe('progress');
  });

  it('a risk under active mitigation still counts as open — and as high/critical by band', async () => {
    risks = [mkRisk({ status: 'mitigating', riskScore: 12 }), mkRisk({ id: 'r-2', status: 'occurred', riskScore: 20 })];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snap.counts.risks.open).toBe(2);
    expect(snap.counts.risks.high).toBe(1);
    expect(snap.counts.risks.critical).toBe(1);
  });

  it('a delivered deliverable is progress, not open work', async () => {
    deliverables = [
      mkDeliverable({ id: 'del-done', status: 'delivered', actualCompletedAt: NOW - DAY, plannedDue: NOW - DAY }),
      mkDeliverable({ id: 'del-cancelled', status: 'cancelled' }),
    ];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    expect(snap.counts.deliverables.open).toBe(0);
    expect(snap.counts.deliverables.issuedThisWindow).toBe(1);
  });
});

describe('one problem is one item', () => {
  it('an overdue RFI that also has an escalated Mission reads as ONE candidate with both facts', async () => {
    rfis = [mkRfi({ responseDue: NOW - DAY })];
    missions = [mkMission()];
    activity = [mkAttention()];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    const rfiCandidates = snap.candidates.filter((c) => c.entityId === 'rfi-1');
    expect(rfiCandidates).toHaveLength(1);
    expect(rfiCandidates[0].facts.join(' ')).toMatch(/response overdue/i);
    // P1-03 — this fixture runs with the fail-closed default, so the persisted
    // Mission is a SAVED responsibility, never "Atlas is monitoring".
    expect(rfiCandidates[0].facts.join(' ')).toMatch(/saved responsibility/i);
    expect(rfiCandidates[0].facts.join(' ')).not.toMatch(/Atlas is monitoring/i);
    expect(rfiCandidates[0].suggested).toBe('priority');
  });

  it('an attention item with no other fact about the row does not become its own phantom item', async () => {
    rfis = [mkRfi({ status: 'under_review', responseDue: null })];
    activity = [mkAttention()];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    // The RFI is a watch item on its own merits; the alert only annotates it.
    const rfiCandidates = snap.candidates.filter((c) => c.entityId === 'rfi-1');
    expect(rfiCandidates).toHaveLength(1);
    expect(rfiCandidates[0].facts.join(' ')).toMatch(/needs your attention/i);
  });
});

describe('no false precision', () => {
  it('the output carries counts and items — never a health score or a percentage', async () => {
    tasks = [mkTask()];
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'interactive', now: NOW });
    const serialized = JSON.stringify(out);
    expect(serialized).not.toMatch(/healthScore/i);
    expect(serialized).not.toMatch(/urgencyScore/i);
    expect(serialized).not.toMatch(/\d+\s*%/);
  });

  it('the module computes no health or urgency score at all', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'skills', 'projectPulse.ts'), 'utf8');
    expect(src).not.toContain('calculateHealthScore');
    expect(src).not.toMatch(/health\s*[:=]/i);
  });
});

describe('a healthy project invents no urgency', () => {
  it('reports no candidates and says so plainly', async () => {
    tasks = [mkTask({ id: 'done-1', status: 'done', dueDate: null, completedAt: NOW - DAY })];
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'interactive', now: NOW });
    expect(out.priorities).toHaveLength(0);
    expect(out.watchItems).toHaveLength(0);
    expect(out.headline).toBe('No urgent project issues were found in the current review window.');
    expect(out.synthesis).toBe('deterministic');
    // Progress is still reported — a review that only lists problems is noise.
    expect(out.progress).toHaveLength(1);
  });
});

describe('cloud synthesis is bounded and reference-validated', () => {
  const candidates = () => {
    tasks = [mkTask({ id: 'task-1', title: 'Steypuvinna', dueDate: NOW - 2 * DAY })];
    rfis = [mkRfi({ id: 'rfi-1', responseDue: NOW + DAY })];
  };

  it('accepts a grounded pick and NEVER lets the model rename the record', async () => {
    candidates();
    cloudAvailableValue = true;
    cloudChatImpl = async () => ({
      response: JSON.stringify({
        headline: 'Slab work is under pressure.',
        priorities: [{ key: 'task:task-1', reason: 'Overdue and blocking the pour.' }],
        watch: [{ key: 'rfi:rfi-1', reason: 'Answer needed before the pour.' }],
        progress: [],
      }),
      model: 'fake',
    });
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'interactive', now: NOW });
    expect(out.synthesis).toBe('model');
    expect(out.priorities).toHaveLength(1);
    expect(out.priorities[0].label).toBe('Steypuvinna');
    expect(out.priorities[0].reason).toBe('Overdue and blocking the pour.');
    expect(out.priorities[0].entityType).toBe('task');
    expect(out.priorities[0].entityId).toBe('task-1');
  });

  it('rejects an invented reference — twice — and falls back truthfully', async () => {
    candidates();
    cloudAvailableValue = true;
    cloudChatImpl = async () => ({
      response: JSON.stringify({
        headline: 'x',
        priorities: [{ key: 'task:does-not-exist', reason: 'made up' }],
        watch: [],
        progress: [],
      }),
      model: 'fake',
    });
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'interactive', now: NOW });
    expect(out.synthesis).toBe('deterministic');
    expect(chatCalls).toBe(2); // one bounded retry, reused unchanged
    expect(out.priorities.every((p) => p.entityId !== 'does-not-exist')).toBe(true);
    expect(out.priorities[0].entityId).toBe('task-1');
  });

  it('rejects a reference to ANOTHER project even when the id looks plausible', async () => {
    candidates();
    cloudAvailableValue = true;
    cloudChatImpl = async () => ({
      response: JSON.stringify({
        headline: 'x',
        priorities: [{ key: 'task:task-from-project-b', reason: 'not in this review' }],
        watch: [],
        progress: [],
      }),
      model: 'fake',
    });
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'interactive', now: NOW });
    expect(out.synthesis).toBe('deterministic');
    // The fallback note names its cause, and that cause legitimately quotes the
    // rejected key. What must never happen is the foreign id becoming an ITEM.
    expect(JSON.stringify([...out.priorities, ...out.watchItems, ...out.progress]))
      .not.toContain('task-from-project-b');
    expect(out.priorities.every((p) => p.entityId !== 'task-from-project-b')).toBe(true);
  });

  it('never calls the model when there is nothing to review', async () => {
    cloudAvailableValue = true;
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'interactive', now: NOW });
    expect(chatCalls).toBe(0);
    expect(out.synthesis).toBe('deterministic');
  });

  it('keeps the deterministic review when the cloud call itself fails', async () => {
    candidates();
    cloudAvailableValue = true;
    cloudChatImpl = async () => {
      throw new Error('rate limit');
    };
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'interactive', now: NOW });
    expect(out.synthesis).toBe('deterministic');
    expect(out.priorities.length).toBeGreaterThan(0);
    expect(out.counts.tasks.overdue).toBe(1);
  });
});

describe('the evidence packet is bounded', () => {
  it('carries the whole-project counts and only the bounded candidates', async () => {
    tasks = Array.from({ length: 40 }, (_, i) => mkTask({ id: `t-${i}`, title: `Task ${i}`, dueDate: NOW - DAY }));
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    const packet = renderPulseEvidence(snap);
    expect(packet).toContain('40 overdue');
    expect(packet.split('\n').filter((l) => l.startsWith('- key: ')).length).toBe(snap.candidates.length);
    expect(packet.split('\n').length).toBeLessThan(50);
  });
});

describe('registration and rendering', () => {
  it('is registered as a project-scoped bounded-inference Skill with its own phrasings', () => {
    const def = getSkill(PROJECT_PULSE_SKILL_ID);
    expect(def).toBeTruthy();
    expect(def!.scope).toBe('project');
    expect(def!.execution).toBe('bounded_inference');
    expect(def!.routingHints.some((h) => /project pulse/i.test(h))).toBe(true);
    expect(def!.routingHints.some((h) => /stöðuyfirferð/i.test(h))).toBe(true);
  });

  it('a Pulse with nothing to act on stays silent for the weekly routine', async () => {
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'routine', now: NOW });
    const rendered = renderSkillResult(PROJECT_PULSE_SKILL_ID, out);
    expect(rendered.hasFindings).toBe(false);
  });

  it('a Pulse with priorities is worth telling the user about', async () => {
    tasks = [mkTask()];
    const out = await projectPulseSkill.execute({ lookaheadDays: 7 }, { projectId: PROJECT_A, source: 'routine', now: NOW });
    const rendered = renderSkillResult(PROJECT_PULSE_SKILL_ID, out);
    expect(rendered.hasFindings).toBe(true);
    expect(rendered.text).toContain('Top priorities');
    expect(rendered.text).toContain('Atlas responsibilities');
  });

  it('renders counts and the deterministic selection in the fallback path', async () => {
    tasks = [mkTask()];
    const snap = await buildPulseSnapshot(PROJECT_A, NOW, 7);
    const planned = planDeterministicPulse(snap);
    expect(planned.priorities[0].label).toBe('Steypuvinna');
    expect(planned.priorities[0].reason).toMatch(/overdue by 2 days/i);
  });
});

describe('the review is READ-ONLY', () => {
  it('the Skill module performs no write of any kind', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'skills', 'projectPulse.ts'), 'utf8');
    for (const forbidden of [
      "from '../toolExecutor'",
      'emitDataChanged(',
      'scheduledIntent.create',
      'recordAtlasActivity(',
      'proposeMissionAction(',
      'requestApproval(',
      "invoke('task:create'",
      "invoke('rfi:update'",
    ]) {
      expect(src, `${forbidden} must not appear on the review path`).not.toContain(forbidden);
    }
  });
});
