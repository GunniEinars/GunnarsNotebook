/**
 * v3.79.20 — the formal Work Product quality gate, wired to the REAL artifact
 * publish path.
 *
 * Two halves:
 *   1. the APP-OWNED projection of a stored revision (citations, manifest,
 *      list structure) — no provider, no IPC;
 *   2. the same function driven through `publishArtifact` with the synthetic V02
 *      candidate, proving the gate controls whether a formal document may be
 *      PUBLISHED, and that a refusal commits nothing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { QualityFinding, QualityList, QualityManifestRef, QualitySource } from '../lib/artifacts/quality';

// ── V02 fixture (mirrors workProductQuality.test.ts) ────────────────────────
const SURVEY_SOURCES: QualitySource[] = [
  { id: 'src-s1', sourceType: 'rfi', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', manifestEligible: true, label: 'RFI-031' },
  { id: 'src-s2', sourceType: 'document', epistemic: 'unknown', evidenceBasis: 'reported_information', manifestEligible: true, label: 'Efnisskoðun' },
  { id: 'src-s3', sourceType: 'communication', epistemic: 'observed', evidenceBasis: 'direct_site_observation', manifestEligible: true, label: 'Vettvangur' },
  { id: 'src-s4', sourceType: 'meeting_minutes', epistemic: 'observed', evidenceBasis: 'reported_information', manifestEligible: true, openDecision: true, label: 'Fundargerð' },
];
const UNRELATED: QualitySource[] = [
  ...Array.from({ length: 13 }, (_, i): QualitySource => ({ id: `task-${i + 1}`, sourceType: 'task', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', manifestEligible: true, label: `Task ${i + 1}` })),
  ...Array.from({ length: 5 }, (_, i): QualitySource => ({ id: `email-${i + 1}`, sourceType: 'communication', epistemic: 'observed', evidenceBasis: 'reported_information', manifestEligible: true, label: `Email ${i + 1}` })),
];
const ALL_SOURCES = [...SURVEY_SOURCES, ...UNRELATED];
const LINEAGE: QualityManifestRef[] = [{ sourceType: 'project', sourceId: 'proj-1', label: 'Test project' }];

const BAD_FINDINGS: QualityFinding[] = [
  { statementId: 'stmt-wall', blockId: 'blk-wall', text: 'Veggurinn er úr málmklæðningu.', epistemic: 'confirmed', evidenceBasis: 'reported_information', sourceIds: ['src-s2'] },
  { statementId: 'stmt-photo', blockId: 'blk-photo', text: 'Ljósmynd sýnir sprungu.', epistemic: 'confirmed', evidenceBasis: 'direct_visual_record', sourceIds: [] },
  { statementId: 'stmt-old', blockId: 'blk-old', text: 'Samkvæmt fyrri skýrslu.', epistemic: 'observed', evidenceBasis: 'historical_precedent', sourceIds: ['does-not-exist'] },
  { statementId: 'stmt-mar', blockId: 'blk-mar', text: 'Framkvæmd skal hefjast í mars.' } as QualityFinding,
];
const BAD_MANIFEST: QualityManifestRef[] = [
  ...LINEAGE,
  ...ALL_SOURCES.map((s): QualityManifestRef => ({ sourceType: s.sourceType, sourceId: s.id, label: s.label })),
];
const GOOD_FINDINGS: QualityFinding[] = [
  { statementId: 'g-struct', blockId: 'g-struct', text: 'Burðarveggur er staðfestur.', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', sourceIds: ['src-s1'] },
  { statementId: 'g-material', blockId: 'g-material', text: 'Efni veggjar er ekki þekkt.', epistemic: 'unknown', evidenceBasis: 'reported_information', sourceIds: ['src-s2'] },
  { statementId: 'g-relocate', blockId: 'g-relocate', text: 'Ákvörðun er óleyst.', epistemic: 'observed', evidenceBasis: 'reported_information', sourceIds: ['src-s4'], openDecision: true },
];
function goodManifest(): QualityManifestRef[] {
  // Exactly the referenced evidence plus lineage.
  const ids = new Set(['src-s1', 'src-s2', 'src-s4']);
  return [...LINEAGE, ...ALL_SOURCES.filter((s) => ids.has(s.id)).map((s): QualityManifestRef => ({ sourceType: s.sourceType, sourceId: s.id, label: s.label }))];
}

describe('the app-owned projection of a stored revision', () => {
  it('a cited, traceable paragraph with a used manifest PASSES', async () => {
    const { runArtifactQualityGate } = await import('../lib/artifacts/qualityGate');
    const report = runArtifactQualityGate({
      blocks: [
        { id: 'p1', type: 'paragraph', text: 'Burðarveggur er staðfestur.' },
        { id: 'r1', type: 'source_reference', sourceType: 'source', sourceId: 'rfi-1' },
      ],
      sourceManifest: [{ sourceType: 'rfi', sourceId: 'rfi-1', label: 'RFI-031' }, { sourceType: 'project', sourceId: 'proj-1' }],
    });
    expect(report.issues, JSON.stringify(report.issues)).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('a revision whose PROVENANCE lists a source no finding cites still PASSES — publication is validated against the derived citation/lineage manifest', async () => {
    // 3.79.23 P-1 — this fixture IS the genuine chat-created manifest shape: the
    // revision carries the pre-inference grounding bundle (rfi-1 AND mail-9),
    // while the document cites rfi-1 only. That is legitimate provenance, not an
    // unused manifest: the gate validates the PUBLICATION manifest (cited
    // evidence + lineage), which excludes mail-9.
    const { runArtifactQualityGate } = await import('../lib/artifacts/qualityGate');
    const report = runArtifactQualityGate({
      blocks: [{ id: 'p1', type: 'paragraph', text: 'Staðfest.' }, { id: 'r1', type: 'source_reference', sourceType: 'source', sourceId: 'rfi-1' }],
      sourceManifest: [
        { sourceType: 'rfi', sourceId: 'rfi-1' },
        { sourceType: 'communication', sourceId: 'mail-9' },
        { sourceType: 'project', sourceId: 'proj-1' },
      ],
    });
    expect(report.issues, JSON.stringify(report.issues)).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('UNUSED_MANIFEST_SOURCE still fires for a PUBLICATION manifest that lists an uncited source (non-vacuous)', async () => {
    // The check is NOT downgraded: it still refuses a manifest that genuinely
    // claims evidence the document does not reference — the case the pure
    // validator exists for, now unreachable by accident from the app bridge.
    const { evaluateWorkProductQuality } = await import('../lib/artifacts/quality');
    const report = evaluateWorkProductQuality({
      findings: [
        { statementId: 's', blockId: 'b', text: 'Staðfest.', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', sourceIds: ['rfi-1'] },
      ],
      sources: [
        { id: 'rfi-1', sourceType: 'rfi', epistemic: 'confirmed', evidenceBasis: 'canonical_application_state', manifestEligible: true, label: 'RFI-031' },
        { id: 'mail-9', sourceType: 'communication', epistemic: 'observed', evidenceBasis: 'reported_information', manifestEligible: true, label: 'Mail' },
      ],
      manifest: [
        { sourceType: 'rfi', sourceId: 'rfi-1' },
        { sourceType: 'communication', sourceId: 'mail-9' },
      ],
    });
    expect(report.passed).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain('UNUSED_MANIFEST_SOURCE');
  });

  it('a citation to an untraceable id FAILS with MISSING_TRACEABILITY', async () => {
    const { runArtifactQualityGate } = await import('../lib/artifacts/qualityGate');
    const report = runArtifactQualityGate({
      blocks: [{ id: 'p1', type: 'paragraph', text: 'Byggt á gögnum.' }, { id: 'r1', type: 'source_reference', sourceType: 'source', sourceId: 'ghost' }],
      sourceManifest: [{ sourceType: 'project', sourceId: 'proj-1' }],
    });
    expect(report.passed).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain('MISSING_TRACEABILITY');
  });

  it('two adjacent one-item lists in the same role FAIL with LIST_FRAGMENTATION', async () => {
    const { runArtifactQualityGate } = await import('../lib/artifacts/qualityGate');
    const report = runArtifactQualityGate({
      blocks: [
        { id: 'h', type: 'heading', level: 2, text: 'Umfang' },
        { id: 'l1', type: 'bullet_list', items: [{ id: 'a', text: 'Eitt' }] },
        { id: 'l2', type: 'bullet_list', items: [{ id: 'b', text: 'Tvö' }] },
      ],
      sourceManifest: [{ sourceType: 'project', sourceId: 'proj-1' }],
    });
    expect(report.passed).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain('LIST_FRAGMENTATION');
  });

  it('ordinary prose with no citation is never blocked', async () => {
    const { runArtifactQualityGate } = await import('../lib/artifacts/qualityGate');
    const report = runArtifactQualityGate({
      blocks: [
        { id: 'h', type: 'heading', level: 1, text: 'Minnispunktur' },
        { id: 'p', type: 'paragraph', text: 'Hringja í verktaka á morgun.' },
      ],
      sourceManifest: [{ sourceType: 'project', sourceId: 'proj-1' }],
    });
    expect(report.passed).toBe(true);
  });
});

// ── The gate controls real publication ──────────────────────────────────────
const PROJECT = 'proj-1';
const ARTIFACT = 'art_quality_1';
const REVISION = 'rev_quality_1';

let commitCalls = 0;
let committed: any = null;
let revisionManifest: QualityManifestRef[] = [];
const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'artifact_get':
      return {
        summary: { id: ARTIFACT, projectId: PROJECT, title: 'Skjal', artifactType: 'freeform_professional', status: committed ? 'published' : 'draft', publishedDocumentId: committed ? committed.documentId : '', currentRevisionId: REVISION, currentRevisionNumber: 1, lastPublicationLabel: committed ? '01' : '' },
        revision: { id: REVISION, artifactId: ARTIFACT, revisionNumber: 1, title: 'Skjal', blocks: [{ id: 'h', type: 'heading', level: 1, text: 'Skjal' }], changeSummary: '', sourceManifest: revisionManifest },
        publications: committed ? [committed.publication] : [],
      };
    case 'project_get':
      return { id: PROJECT, name: 'Gate Project' };
    case 'artifact_publication_list':
      return committed ? [committed.publication] : [];
    case 'project_get_linked_knowledge_bases':
      return [{ id: 'kb' }];
    case 'artifact_publish_commit': {
      commitCalls += 1;
      committed = {
        documentId: 'doc_gate',
        fileName: 'Skjal 01.docx',
        libraryPath: 'C:/lib/kb/Skjal 01.docx',
        publication: { id: 'pub_gate', artifactId: ARTIFACT, revisionId: REVISION, revisionNumber: 1, documentRevision: '01', documentId: 'doc_gate', format: 'docx', fileName: 'Skjal 01.docx', bytes: 10 },
      };
      return committed;
    }
    default:
      return null;
  }
});
vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  commitCalls = 0;
  committed = null;
  revisionManifest = [];
  invoke.mockClear();
});

describe('the quality gate controls formal publication', () => {
  it('a BAD candidate is refused and NOTHING is committed', async () => {
    revisionManifest = BAD_MANIFEST;
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({
      artifactId: ARTIFACT,
      format: 'docx',
      quality: { findings: BAD_FINDINGS, sources: ALL_SOURCES, lists: [] as QualityList[] },
    });
    expect(outcome.ok).toBe(false);
    expect(commitCalls).toBe(0);
    expect(outcome.message).toMatch(/EPISTEMIC_UPGRADE/);
    // P-1: publication is validated against the derived citation/lineage
    // manifest, so an uncited GROUNDING source is no longer refused as unused —
    // the bad candidate still fails on the substantive defects below.
    expect(outcome.message).toMatch(/MISSING_TRACEABILITY|UNSUPPORTED_ASSERTION|MISSING_QUALITY_METADATA|OPEN_DECISION_UPGRADED/);
    expect(outcome.message).not.toMatch(/UNUSED_MANIFEST_SOURCE/);
    expect(outcome.message).toMatch(/Nothing was changed\.|Engu var breytt\./);
  });

  it('a GOOD candidate publishes — the manifest carries only referenced sources + lineage', async () => {
    revisionManifest = goodManifest();
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({
      artifactId: ARTIFACT,
      format: 'docx',
      quality: { findings: GOOD_FINDINGS, sources: ALL_SOURCES, lists: [] as QualityList[] },
    });
    expect(outcome.ok).toBe(true);
    expect(commitCalls).toBe(1);
    // The accepted manifest holds no unrelated task/email.
    const ids = revisionManifest.map((m) => m.sourceId);
    expect(ids.some((id) => id.startsWith('task-'))).toBe(false);
    expect(ids.some((id) => id.startsWith('email-'))).toBe(false);
  });
});
