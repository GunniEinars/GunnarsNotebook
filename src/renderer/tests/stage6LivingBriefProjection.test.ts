/**
 * ATLAS RUNTIME STAGE 6 — PHASE 5: LIVING BRIEF IS A TRANSIENT PROJECTION.
 *
 * FROZEN PHASE-5 CONTRACT (architecture §19, Correction 9; §31):
 *   • The living brief is TRANSIENT / ON-DEMAND / DERIVED — NOT a project truth
 *     store.
 *   • Canonical counts / phase / deadlines derive at READ TIME from canonical
 *     application state. A stale persisted `project_briefs` snapshot NEVER wins.
 *   • Generated model prose is NOT written back to `project_briefs` or
 *     localStorage. There is NO generated write path.
 *   • Legacy `project_briefs` rows remain READ-ONLY readable and are classified
 *     non-canonical / non-manifest. No ALTER TABLE, no migration, no backfill.
 *   • Moving one legacy field into the current view is impossible by default:
 *     unverifiable legacy prose fails CLOSED to `unknown`.
 *   • The brief works with NO `project_briefs` row at all.
 *
 * These tests drive the REAL `LivingProjectBrief` service (the seam the UI and
 * prompt consumers use) with IPC and the model mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

/** The legacy `project_briefs` row returned by `project_brief_load`, if any. */
let mockDbRow: unknown = null;

const invoke = vi.fn(async (command: string, _args?: unknown): Promise<unknown> => {
  if (command === 'project_brief_load') return mockDbRow;
  return undefined;
});

const executeChatRequest = vi.fn(async (_prompt: string) => ({
  content: 'OVERVIEW: generated overview\nSTATUS: generated status',
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: unknown) => invoke(command, args),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: (prompt: string) => executeChatRequest(prompt),
  },
}));

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function legacyRow(overrides: Record<string, unknown> = {}): unknown {
  const brief = {
    projectId: PROJECT,
    lastUpdated: '2020-01-01T00:00:00.000Z',
    version: 9,
    language: 'en',
    overview: 'LEGACY GENERATED OVERVIEW',
    goals: [],
    currentStatus: 'construction',
    phases: [],
    keyStakeholders: [],
    keyDecisions: [],
    risks: [],
    milestones: [],
    nextDeadlines: [],
    totalTasks: 10,
    completedTasks: 0,
    overdueTasks: 10,
    totalMeetings: 7,
    totalDecisions: 4,
    totalActions: 3,
    completedActions: 1,
    recentUpdates: [],
    ...overrides,
  };
  return { briefData: JSON.stringify(brief), updatedAt: 1 };
}

async function freshService() {
  const mod = await import('../lib/livingProjectBrief');
  return mod;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.resetModules();
  mockDbRow = null;
  executeChatRequest.mockImplementation(async () => ({
    content: 'OVERVIEW: generated overview\nSTATUS: generated status',
  }));
});

describe('living brief — canonical counts derive at read time (Phase 5)', () => {
  it('1. canonical task counts come from the live task list, not a persisted snapshot', async () => {
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const res = await brief.refreshFromCurrentData(
      PROJECT,
      [
        { title: 'A', status: 'todo' },
        { title: 'B', status: 'done' },
        { title: 'C', status: 'todo', dueDate: '2000-01-01' },
      ],
      []
    );

    expect(res!.totalTasks).toBe(3);
    expect(res!.completedTasks).toBe(1);
    expect(res!.overdueTasks).toBe(1);
  });

  it('2. a stale legacy row loses to canonical application state', async () => {
    mockDbRow = legacyRow({ totalTasks: 10, overdueTasks: 10, currentStatus: 'construction' });
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const res = await brief.refreshFromCurrentData(
      PROJECT,
      [{ title: 'A', status: 'todo' }],
      []
    );

    // Canonical state (1 task, 0 overdue) wins over the legacy snapshot (10/10).
    expect(res!.totalTasks).toBe(1);
    expect(res!.completedTasks).toBe(0);
    expect(res!.overdueTasks).toBe(0);
    // The current overview is the freshly generated one, not the legacy prose.
    expect(res!.overview).toContain('generated overview');
    expect(res!.narrativeProvenance!.origin).toBe('generated');
  });

  it('3. the brief works with NO project_briefs row', async () => {
    mockDbRow = null;
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const res = await brief.refreshFromCurrentData(
      PROJECT,
      [
        { title: 'A', status: 'todo' },
        { title: 'B', status: 'done' },
      ],
      []
    );

    expect(res).not.toBeNull();
    expect(res!.projectId).toBe(PROJECT);
    expect(res!.totalTasks).toBe(2);
    expect(res!.completedTasks).toBe(1);
  });

  it('4. legacy prose is readable separately and classified non-canonical', async () => {
    mockDbRow = legacyRow();
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const legacy = await brief.loadBriefForProject(PROJECT);

    expect(legacy).not.toBeNull();
    expect(legacy!.overview).toBe('LEGACY GENERATED OVERVIEW');
    expect(legacy!.legacyPersisted).toBe(true);
    expect(legacy!.narrativeProvenance!.origin).toBe('legacy_persisted');
    // Unverifiable legacy provenance fails CLOSED, and is never manifest-eligible.
    expect(legacy!.narrativeProvenance!.sourceClass).toBe('unknown');
    expect(legacy!.narrativeProvenance!.epistemic).toBe('unknown');
    expect(legacy!.narrativeProvenance!.manifestEligible).toBe(false);
  });
});

describe('living brief — no generated write-back (Phase 5)', () => {
  it('5. no INSERT/UPSERT of project_briefs during generation', async () => {
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    await brief.initializeBrief(PROJECT, 'Menningarhúsið');
    await tick();
    invoke.mockClear();

    await brief.refreshFromCurrentData(PROJECT, [{ title: 'A', status: 'todo' }], []);
    // Every generating entry point, not just refresh.
    brief.updatePhaseProgress(PROJECT, [{ tags: [], status: 'todo' }]);
    brief.updateWithScaffold(PROJECT, { phases: [], stakeholders: [], risks: [] });
    await brief.updateWithMeeting(PROJECT, {
      summary: 's',
      decisions: [],
      actions: [],
      risks: [],
    } as any);
    await tick();

    const writes = invoke.mock.calls.filter(([command]) => command === 'project_brief_save');
    expect(writes, 'generated brief prose was written to project_briefs').toEqual([]);
  });

  it('6. refresh does not persist model output to localStorage', async () => {
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    await brief.refreshFromCurrentData(PROJECT, [{ title: 'A', status: 'todo' }], []);
    await tick();

    expect(localStorage.getItem('gunnars_notebook_briefs')).toBeNull();
  });
});

describe('living brief — isolation and determinism (Phase 5)', () => {
  it('7. project A data does not leak into project B', async () => {
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    await brief.initializeBrief(PROJECT, 'A');
    await brief.initializeBrief(PROJECT_B, 'B');

    await brief.refreshFromCurrentData(PROJECT, [{ title: 'a1', status: 'todo' }], []);
    const afterA = brief.getBrief(PROJECT)!;
    expect(afterA.projectId).toBe(PROJECT);
    expect(afterA.totalTasks).toBe(1);

    await brief.refreshFromCurrentData(
      PROJECT_B,
      [
        { title: 'b1', status: 'todo' },
        { title: 'b2', status: 'todo' },
      ],
      []
    );

    const a = brief.getBrief(PROJECT)!;
    const b = brief.getBrief(PROJECT_B)!;
    expect(a.projectId).toBe(PROJECT);
    expect(b.projectId).toBe(PROJECT_B);
    expect(a.totalTasks).toBe(1); // A did not absorb B's tasks
    expect(b.totalTasks).toBe(2);
  });

  it('8. deterministic projection needs no model call', async () => {
    executeChatRequest.mockRejectedValueOnce(new Error('offline — no model'));
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const res = await brief.refreshFromCurrentData(
      PROJECT,
      [
        { title: 'A', status: 'todo' },
        { title: 'B', status: 'done' },
        { title: 'C', status: 'todo', dueDate: '2000-01-01' },
      ],
      []
    );

    // Canonical counts are correct even though generation failed.
    expect(res!.totalTasks).toBe(3);
    expect(res!.completedTasks).toBe(1);
    expect(res!.overdueTasks).toBe(1);
  });

  it('9. legacy-only prose is not promoted to current truth when regeneration fails', async () => {
    mockDbRow = legacyRow({ overview: 'LEGACY PROSE', currentStatus: 'LEGACY STATUS', totalTasks: 99 });
    executeChatRequest.mockRejectedValueOnce(new Error('offline — no model'));
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const res = await brief.refreshFromCurrentData(
      PROJECT,
      [{ title: 'A', status: 'todo' }],
      []
    );

    // The legacy narrative stays readable but keeps its LEGACY classification —
    // never silently relabelled current/confirmed/observed.
    expect(res!.overview).toBe('LEGACY PROSE');
    expect(res!.narrativeProvenance!.origin).toBe('legacy_persisted');
    expect(res!.narrativeProvenance!.epistemic).toBe('unknown');
    // Canonical count (1) beats the legacy-only persisted value (99).
    expect(res!.totalTasks).toBe(1);
  });
});

describe('living brief — narrative classification (Phase 5)', () => {
  it('10. generated brief narrative is model narrative and non-manifest', async () => {
    const { GENERATED_BRIEF_NARRATIVE, LEGACY_BRIEF_NARRATIVE } = await freshService();
    const { manifestEligibleForClass } = await import('../lib/evidence/vocabulary');

    expect(GENERATED_BRIEF_NARRATIVE.sourceClass).toBe('model_narrative');
    expect(GENERATED_BRIEF_NARRATIVE.evidenceBasis).toBe('model_interpretation');
    expect(GENERATED_BRIEF_NARRATIVE.epistemic).toBe('inferred');
    expect(GENERATED_BRIEF_NARRATIVE.currentness).toBe('unknown');
    expect(GENERATED_BRIEF_NARRATIVE.modelGenerated).toBe(true);
    expect(GENERATED_BRIEF_NARRATIVE.manifestEligible).toBe(false);
    expect(manifestEligibleForClass('model_narrative')).toBe(false);

    // Legacy stays fail-closed and non-manifest.
    expect(LEGACY_BRIEF_NARRATIVE.manifestEligible).toBe(false);
    expect(LEGACY_BRIEF_NARRATIVE.sourceClass).toBe('unknown');
  });
});

describe('living brief — provenance follows the actual prose source (Phase 5)', () => {
  it('11. an unusable model response does not relabel retained legacy prose as generated', async () => {
    // Empty, whitespace and unparseable responses are all "no prose applied".
    for (const content of ['', '   ', 'I cannot produce that.']) {
      vi.resetModules();
      mockDbRow = legacyRow({ overview: 'Legacy overview', currentStatus: 'legacy status' });
      executeChatRequest.mockResolvedValue({ content });

      const { LivingProjectBrief } = await import('../lib/livingProjectBrief');
      const brief = LivingProjectBrief.getInstance();

      const res = await brief.refreshFromCurrentData(
        PROJECT,
        [{ title: 'A', status: 'todo' }],
        []
      );

      // The legacy prose is retained AND keeps its fail-closed classification.
      expect(res!.overview).toBe('Legacy overview');
      expect(res!.narrativeProvenance!.origin).toBe('legacy_persisted');
      expect(res!.narrativeProvenance!.sourceClass).toBe('unknown');
      expect(res!.narrativeProvenance!.epistemic).toBe('unknown');
      expect(res!.legacyPersisted).toBe(true);
      // Canonical counts still recompute on the same refresh.
      expect(res!.totalTasks).toBe(1);
    }
  });

  it('12. template prose is not stamped model narrative when no generation is applied', async () => {
    mockDbRow = null;
    executeChatRequest.mockResolvedValue({ content: '   ' });
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const template = await brief.initializeBrief(PROJECT, 'Menningarhúsið');
    const templateOverview = template.overview;
    // A fresh app-authored template carries no narrative provenance.
    expect(template.narrativeProvenance).toBeNull();

    const res = await brief.refreshFromCurrentData(
      PROJECT,
      [{ title: 'A', status: 'todo' }],
      []
    );

    // The template prose is retained and MUST NOT become model narrative.
    expect(res!.overview).toBe(templateOverview);
    expect(res!.narrativeProvenance).toBeNull();
    expect(res!.legacyPersisted).toBe(false);
  });

  it('13. usable generated prose is still stamped model narrative', async () => {
    mockDbRow = null;
    executeChatRequest.mockResolvedValue({
      content: 'OVERVIEW: generated overview\nSTATUS: generated status',
    });
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const res = await brief.refreshFromCurrentData(
      PROJECT,
      [{ title: 'A', status: 'todo' }],
      []
    );

    expect(res!.overview).toBe('generated overview');
    expect(res!.currentStatus).toBe('generated status');
    expect(res!.narrativeProvenance!.origin).toBe('generated');
    expect(res!.narrativeProvenance!.modelGenerated).toBe(true);
    expect(res!.narrativeProvenance!.sourceClass).toBe('model_narrative');
  });

  it('14. canonical counts recompute on every refresh — the cache is not truth', async () => {
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const one = await brief.refreshFromCurrentData(
      PROJECT,
      [{ title: 'A', status: 'todo' }],
      []
    );
    expect(one!.totalTasks).toBe(1);

    const five = await brief.refreshFromCurrentData(
      PROJECT,
      [
        { title: 't1', status: 'todo' },
        { title: 't2', status: 'todo' },
        { title: 't3', status: 'todo' },
        { title: 't4', status: 'todo' },
        { title: 't5', status: 'todo' },
      ],
      []
    );
    expect(five!.totalTasks).toBe(5);
    expect(five!.completedTasks).toBe(0);

    // A zero transition must not leave the cached 5 behind.
    const zero = await brief.refreshFromCurrentData(PROJECT, [], []);
    expect(zero!.totalTasks).toBe(0);
    expect(zero!.completedTasks).toBe(0);
    expect(zero!.overdueTasks).toBe(0);
  });

  it('15. updateWithMeeting keeps legacy provenance when the model returns nothing', async () => {
    mockDbRow = legacyRow({ overview: 'Legacy overview', currentStatus: 'legacy status' });
    executeChatRequest.mockResolvedValue({ content: '' });
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();

    const loaded = await brief.loadBriefForProject(PROJECT);
    expect(loaded!.narrativeProvenance!.origin).toBe('legacy_persisted');

    await brief.updateWithMeeting(PROJECT, {
      summary: 'Fundur',
      decisions: [],
      actions: [],
      risks: [],
    } as any);

    const res = brief.getBrief(PROJECT)!;
    expect(res.overview).toBe('Legacy overview');
    expect(res.narrativeProvenance!.origin).toBe('legacy_persisted');
    expect(res.legacyPersisted).toBe(true);
  });

  it('16. updateWithMeeting stamps generated when the model produces prose', async () => {
    mockDbRow = null;
    executeChatRequest.mockResolvedValue({ content: 'Nýtt yfirlit úr fundi' });
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();
    await brief.initializeBrief(PROJECT, 'Menningarhúsið');

    await brief.updateWithMeeting(PROJECT, {
      summary: 's',
      decisions: [],
      actions: [],
      risks: [],
    } as any);

    const res = brief.getBrief(PROJECT)!;
    expect(res.overview).toBe('Nýtt yfirlit úr fundi');
    expect(res.narrativeProvenance!.origin).toBe('generated');
    expect(res.narrativeProvenance!.modelGenerated).toBe(true);
  });

  it('17. addDecision keeps legacy provenance when the model returns nothing', async () => {
    mockDbRow = legacyRow({ overview: 'Legacy overview', currentStatus: 'legacy status' });
    executeChatRequest.mockResolvedValue({ content: '   ' });
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();
    await brief.loadBriefForProject(PROJECT);

    await brief.addDecision(PROJECT, 'Ákvörðun');

    const res = brief.getBrief(PROJECT)!;
    expect(res.overview).toBe('Legacy overview');
    expect(res.narrativeProvenance!.origin).toBe('legacy_persisted');
  });

  it('18. an application-composed fallback is not labelled model narrative', async () => {
    mockDbRow = legacyRow({ overview: 'Legacy overview', currentStatus: 'legacy status' });
    executeChatRequest.mockRejectedValue(new Error('offline — no model'));
    const { LivingProjectBrief } = await freshService();
    const brief = LivingProjectBrief.getInstance();
    await brief.loadBriefForProject(PROJECT);

    await brief.updateWithMeeting(PROJECT, {
      summary: 'Samantekt fundar',
      decisions: [],
      actions: [],
      risks: [],
    } as any);

    const res = brief.getBrief(PROJECT)!;
    // The deterministic fallback appends the summary to the existing prose…
    expect(res.overview).toContain('Legacy overview');
    expect(res.overview).toContain('Samantekt fundar');
    // …but it is application-composed, so it must NOT be relabelled model narrative.
    expect(res.narrativeProvenance!.origin).toBe('legacy_persisted');
    expect(res.narrativeProvenance!.sourceClass).toBe('unknown');
    expect(res.narrativeProvenance!.modelGenerated).toBe(false);
  });
});

describe('living brief — source guards (Phase 5)', () => {
  const ROOT = process.cwd();
  const LIVING_BRIEF = join(ROOT, 'src', 'renderer', 'lib', 'livingProjectBrief.ts');
  const OBSERVATION = join(
    ROOT,
    'src',
    'renderer',
    'lib',
    'autonomousAgent',
    'observationLayer.ts'
  );

  it('no generated write path remains in the living-brief service', () => {
    const src = readFileSync(LIVING_BRIEF, 'utf8');
    expect(src).not.toContain('project_brief_save');
    expect(src).not.toContain('localStorage.setItem');
    expect(src).not.toContain('gunnars_notebook_briefs');
  });

  it('the loop observation derives phase from canonical state, not legacy brief prose', () => {
    const src = readFileSync(OBSERVATION, 'utf8');
    // The legacy read may record existence, but may not set the phase from the
    // row's persisted `currentStatus` prose.
    expect(src).not.toContain('parsedBrief?.currentStatus');
  });

  it('isLegacyBriefNarrative flags only legacy provenance (M2)', async () => {
    const { isLegacyBriefNarrative } = await freshService();
    expect(isLegacyBriefNarrative(null)).toBe(false);
    expect(isLegacyBriefNarrative(undefined)).toBe(false);
    expect(isLegacyBriefNarrative({ legacyPersisted: true } as any)).toBe(true);
    expect(
      isLegacyBriefNarrative({ narrativeProvenance: { origin: 'legacy_persisted' } } as any)
    ).toBe(true);
    expect(
      isLegacyBriefNarrative({
        legacyPersisted: false,
        narrativeProvenance: { origin: 'generated' },
      } as any)
    ).toBe(false);
    expect(
      isLegacyBriefNarrative({ legacyPersisted: false, narrativeProvenance: null } as any)
    ).toBe(false);
  });

  it('model-context consumers qualify legacy brief prose (M2)', () => {
    const TOOL_EXECUTOR = join(ROOT, 'src', 'renderer', 'lib', 'toolExecutor.ts');
    const MEETING_PACK = join(ROOT, 'src', 'renderer', 'lib', 'meetingPackGenerator.ts');
    // Both prompt consumers must mark legacy prose as historical, not current.
    expect(readFileSync(TOOL_EXECUTOR, 'utf8')).toContain('isLegacyBriefNarrative');
    expect(readFileSync(MEETING_PACK, 'utf8')).toContain('isLegacyBriefNarrative');
  });
});
