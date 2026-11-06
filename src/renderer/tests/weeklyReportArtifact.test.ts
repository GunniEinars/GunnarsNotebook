/**
 * The weekly report → existing artifact connection.
 *
 * The rules this proves:
 *   • the saved document is the REVIEWED snapshot, not a second model call;
 *   • its source manifest is the rows the snapshot actually used;
 *   • a retry is idempotent, a changed report appends a revision, and the
 *     previous revision is untouched;
 *   • a different project, a frozen project, an archived series and a duplicate
 *     series are refused;
 *   • save is never publish.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WeeklyStatusReport } from '../lib/weeklyStatusService';

const store = vi.hoisted(() => ({
  artifacts: [] as any[],
  revisions: new Map<string, { blocks: any[]; manifest: any[] }>(),
  authority: {
    writable: true,
    code: 'writable',
    projectId: 'p1',
    projectName: 'Synthetic',
    reason: '',
    refusal: '',
  } as any,
  createCalls: 0,
  reviseCalls: 0,
  /** `race-*` simulates another process committing between our list and create. */
  createMode: 'normal' as 'normal' | 'race-identical' | 'race-different' | 'fail',
}));

vi.mock('../lib/projectAuthority', () => ({
  resolveProjectWriteAuthority: async () => store.authority,
}));

function detailFor(artifact: any) {
  const revision = store.revisions.get(artifact.currentRevisionId)!;
  return {
    summary: artifact,
    revision: {
      id: artifact.currentRevisionId,
      artifactId: artifact.id,
      revisionNumber: artifact.currentRevisionNumber,
      title: artifact.title,
      blocks: revision.blocks,
      changeSummary: '',
      sourceManifest: revision.manifest,
      createdBy: 'user',
      createdAt: 1,
    },
    publications: [],
  };
}

vi.mock('../lib/artifacts/service', () => ({
  artifactService: {
    list: async (projectId?: string) =>
      store.artifacts.filter((a) => !projectId || a.projectId === projectId),
    create: async (input: any) => {
      store.createCalls += 1;
      if (store.createMode === 'fail') {
        throw new Error('database is locked');
      }
      if (store.createMode === 'race-identical' || store.createMode === 'race-different') {
        // The competing writer's row is visible on the NEXT list, and the
        // database refuses our insert because the series key already exists.
        const id = `art-${store.artifacts.length + 1}`;
        const artifact = {
          id,
          projectId: input.projectId,
          title: input.title,
          artifactType: input.artifactType,
          status: 'draft',
          templateKey: input.templateKey ?? '',
          currentRevisionId: `rev-${id}-1`,
          currentRevisionNumber: 1,
          publishedDocumentId: '',
          createdBy: input.createdBy ?? 'user',
          createdAt: 1,
          updatedAt: 1,
          lastPublicationLabel: '',
        };
        store.artifacts.push(artifact);
        store.revisions.set(artifact.currentRevisionId, {
          blocks:
            store.createMode === 'race-identical'
              ? input.blocks
              : [{ id: 'raced', type: 'paragraph', text: 'Another window saved first.' }],
          manifest: input.sourceManifest ?? [],
        });
        throw new Error('A work product with this template key already exists for this project.');
      }
      const id = `art-${store.artifacts.length + 1}`;
      const artifact = {
        id,
        projectId: input.projectId,
        title: input.title,
        artifactType: input.artifactType,
        status: 'draft',
        templateKey: input.templateKey ?? '',
        currentRevisionId: `rev-${id}-1`,
        currentRevisionNumber: 1,
        publishedDocumentId: '',
        createdBy: input.createdBy ?? 'user',
        createdAt: 1,
        updatedAt: 1,
        lastPublicationLabel: '',
      };
      store.artifacts.push(artifact);
      store.revisions.set(artifact.currentRevisionId, {
        blocks: input.blocks,
        manifest: input.sourceManifest ?? [],
      });
      return detailFor(artifact);
    },
    getDocument: async (id: string) => {
      const artifact = store.artifacts.find((a) => a.id === id);
      if (!artifact) return null;
      return {
        detail: detailFor(artifact),
        document: {
          title: artifact.title,
          artifactType: artifact.artifactType,
          blocks: store.revisions.get(artifact.currentRevisionId)!.blocks,
        },
      };
    },
    revise: async (input: any) => {
      store.reviseCalls += 1;
      const artifact = store.artifacts.find((a) => a.id === input.id)!;
      const next = artifact.currentRevisionNumber + 1;
      artifact.currentRevisionNumber = next;
      artifact.currentRevisionId = `rev-${artifact.id}-${next}`;
      if (artifact.status === 'published') artifact.status = 'draft';
      store.revisions.set(artifact.currentRevisionId, {
        blocks: input.blocks,
        manifest: input.sourceManifest ?? [],
      });
      return detailFor(artifact);
    },
  },
}));

import {
  buildWeeklyReportArtifact,
  saveWeeklyReportArtifact,
  weeklyReportTemplateKey,
} from '../lib/weeklyReportArtifact';

const PROJECT = 'p1';

function report(overrides: Partial<WeeklyStatusReport> = {}): WeeklyStatusReport {
  return {
    language: 'en',
    projectId: PROJECT,
    projectName: 'Synthetic Project',
    periodStart: '2026-10-30',
    periodEnd: '2026-11-06',
    sections: {
      summary: 'The project is on track.',
      progressThisWeek: '- Foundation completed.',
      inProgress: '- Structural design under way.',
      decisionsNeeded: 'No decisions pending.',
      comingNext: '- Publish the package.',
    },
    recordedDecisions: [
      {
        id: 'note-1',
        title: 'Decision: BREEAM Excellent',
        excerpt: 'BREEAM Excellent will be used.',
        updatedAt: 1,
      },
    ],
    decisionsState: 'read',
    sourceReadFailures: [],
    sources: [
      { sourceType: 'project', sourceId: PROJECT, label: 'Synthetic Project' },
      { sourceType: 'task', sourceId: 'task-1', label: 'Foundation completed' },
      { sourceType: 'risk', sourceId: 'risk-1', label: 'Groundwater risk' },
      { sourceType: 'note', sourceId: 'note-1', label: 'Decision: BREEAM Excellent' },
    ],
    generatedAt: 1_700_000_000_000,
    rawMarkdown: '## Summary\nIGNORED raw markdown.',
    ...overrides,
  };
}

beforeEach(() => {
  store.artifacts = [];
  store.revisions = new Map();
  store.authority = {
    writable: true,
    code: 'writable',
    projectId: PROJECT,
    projectName: 'Synthetic',
    reason: '',
    refusal: '',
  };
  store.createCalls = 0;
  store.reviseCalls = 0;
  store.createMode = 'normal';
});

describe('buildWeeklyReportArtifact', () => {
  it('preserves the reviewed sections and the app-owned decision list', () => {
    const payload = buildWeeklyReportArtifact(report());
    const json = JSON.stringify(payload.blocks);
    expect(payload.artifactType).toBe('weekly_report');
    expect(payload.templateKey).toBe(weeklyReportTemplateKey(report()));
    expect(json).toContain('The project is on track.');
    expect(json).toContain('Foundation completed.');
    expect(json).toContain('Decision: BREEAM Excellent');
    expect(json).toContain('Recorded decisions are saved project notes, not formal approvals.');
    expect(json).not.toContain('IGNORED raw markdown');
  });

  it('carries exactly the snapshot sources, with note provenance marked as reported information', () => {
    const payload = buildWeeklyReportArtifact(report());
    expect(payload.sourceManifest.map((entry) => `${entry.sourceType}:${entry.sourceId}`)).toEqual([
      'project:p1',
      'task:task-1',
      'risk:risk-1',
      'note:note-1',
    ]);
    const note = payload.sourceManifest.find((entry) => entry.sourceType === 'note')!;
    expect(note.sourceClass).toBe('project_evidence');
    expect(note.evidenceBasis).toBe('reported_information');
    expect(note.at).toBe(1_700_000_000_000);
    const task = payload.sourceManifest.find((entry) => entry.sourceType === 'task')!;
    expect(task.sourceClass).toBe('application_state');
    expect(task.evidenceBasis).toBe('canonical_application_state');
  });

  it('does not invent a row that was not in the snapshot', () => {
    const payload = buildWeeklyReportArtifact(
      report({ sources: [{ sourceType: 'project', sourceId: PROJECT, label: 'Synthetic Project' }] })
    );
    expect(payload.sourceManifest.map((entry) => entry.sourceType)).toEqual(['project']);
  });
});

describe('saveWeeklyReportArtifact', () => {
  it('creates ONE draft artifact and reads it back', async () => {
    const outcome = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe('created');
    expect(store.artifacts).toHaveLength(1);
    expect(store.artifacts[0].status).toBe('draft');
    expect(store.artifacts[0].publishedDocumentId).toBe('');
    expect(store.revisions.get(store.artifacts[0].currentRevisionId)!.manifest).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceType: 'note', sourceId: 'note-1' })])
    );
  });

  it('refuses a report generated for a different project', async () => {
    const outcome = await saveWeeklyReportArtifact({
      projectId: PROJECT,
      report: report({ projectId: 'other' }),
    });
    expect(outcome.ok).toBe(false);
    expect(store.createCalls).toBe(0);
    expect(store.artifacts).toHaveLength(0);
  });

  it('refuses a frozen/closed project through the shared authority', async () => {
    store.authority = {
      ...store.authority,
      writable: false,
      code: 'frozen',
      refusal: 'The project is frozen. Nothing was changed.',
      outcomeCode: 'PROJECT_FROZEN',
    };
    const outcome = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(outcome.ok).toBe(false);
    expect(store.createCalls).toBe(0);
  });

  it('a retry of the same snapshot is UNCHANGED, not a second artifact or revision', async () => {
    const first = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(first.ok).toBe(true);
    const second = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.status).toBe('unchanged');
    expect(store.artifacts).toHaveLength(1);
    expect(store.reviseCalls).toBe(0);
  });

  it('a changed report appends a revision and leaves the old revision intact', async () => {
    const first = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const revisionOne = store.revisions.get(first.revisionId)!;
    const oldBlocks = JSON.stringify(revisionOne.blocks);

    const second = await saveWeeklyReportArtifact({
      projectId: PROJECT,
      report: report({ sections: { ...report().sections, summary: 'A newer summary.' } }),
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.status).toBe('revision');
    expect(second.revisionNumber).toBe(2);
    expect(store.reviseCalls).toBe(1);
    // Revision 1 is untouched.
    expect(JSON.stringify(store.revisions.get(first.revisionId)!.blocks)).toBe(oldBlocks);
    // Revision 2 carries the new content.
    expect(JSON.stringify(store.revisions.get(second.revisionId)!.blocks)).toContain(
      'A newer summary.'
    );
  });

  it('refuses an archived series rather than reviving it', async () => {
    await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    store.artifacts[0].status = 'archived';
    const outcome = await saveWeeklyReportArtifact({
      projectId: PROJECT,
      report: report({ sections: { ...report().sections, summary: 'Changed.' } }),
    });
    expect(outcome.ok).toBe(false);
    expect(store.reviseCalls).toBe(0);
  });

  it('refuses an ambiguous series (more than one matching artifact)', async () => {
    await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    store.artifacts.push({ ...store.artifacts[0], id: 'art-duplicate' });
    const outcome = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toContain('More than one');
    expect(store.reviseCalls).toBe(0);
  });

  // ── Cross-process race ───────────────────────────────────────────────────
  // The database (Rust `artifact_create`) refuses a second insert for the same
  // project + template key. The renderer must then continue against the row
  // that actually exists — exactly one artifact, never a duplicate.
  it('a competing create of the SAME snapshot resolves as unchanged, not a second artifact', async () => {
    store.createMode = 'race-identical';
    const outcome = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe('unchanged');
    expect(store.artifacts).toHaveLength(1);
    expect(store.createCalls).toBe(1);
    expect(store.reviseCalls).toBe(0);
  });

  it('a competing create of a DIFFERENT snapshot appends exactly one revision to the one artifact', async () => {
    store.createMode = 'race-different';
    const outcome = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.status).toBe('revision');
    expect(outcome.revisionNumber).toBe(2);
    expect(store.artifacts).toHaveLength(1);
    expect(store.reviseCalls).toBe(1);
    const revisions = [...store.revisions.values()];
    expect(revisions).toHaveLength(2);
    expect(JSON.stringify(revisions[0].blocks)).toContain('Another window saved first.');
    expect(JSON.stringify(revisions[1].blocks)).toContain('The project is on track.');
  });

  it('a create failure with no competing series is reported and writes nothing', async () => {
    store.createMode = 'fail';
    const outcome = await saveWeeklyReportArtifact({ projectId: PROJECT, report: report() });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toContain('database is locked');
    expect(store.artifacts).toHaveLength(0);
    expect(store.reviseCalls).toBe(0);
  });
});
