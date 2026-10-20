/**
 * v3.79.23 P-1 — publishing a chat-created artifact without weakening provenance.
 *
 * A chat-created revision stores the COMPLETE pre-inference grounding bundle
 * (the project row, the RFI and a task) as its `sourceManifest`, while the
 * document itself cites the RFI only. The publish quality gate used to read
 * that same bundle as if it were the PUBLICATION manifest and refused with
 * `UNUSED_MANIFEST_SOURCE` — the primary product flow could not publish.
 *
 * The correction: the revision keeps its full provenance; publication is
 * validated against the DERIVED citation/lineage manifest. The checks that
 * matter are preserved and proven non-vacuous here:
 *   • a valid chat-created artifact publishes, exactly once, and its historical
 *     revision provenance is untouched;
 *   • an invalid citation is refused;
 *   • a citation absent from the recorded provenance is refused;
 *   • a missing required-lineage entry is refused;
 *   • a failed publish commits nothing and says so.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_prov_1';
const REVISION = 'rev_prov_1';
const RFI = 'rfi-1';
const TASK = 'task-1';

let commitCalls = 0;
let committed: any = null;
// The revision manifest the mock returns: the FULL grounding bundle.
let groundingBundle: Array<Record<string, unknown>> = [];
// The blocks the document carries.
let blocks: Array<Record<string, unknown>> = [];

const detail = () => ({
  summary: {
    id: ARTIFACT,
    projectId: PROJECT,
    title: 'Vikuskýrsla',
    artifactType: 'weekly_report',
    status: committed ? 'published' : 'draft',
    publishedDocumentId: committed ? committed.documentId : '',
    currentRevisionNumber: 1,
    currentRevisionId: REVISION,
    lastPublicationLabel: committed ? '01' : '',
  },
  revision: {
    id: REVISION,
    artifactId: ARTIFACT,
    revisionNumber: 1,
    title: 'Vikuskýrsla',
    blocks,
    changeSummary: 'Initial version',
    sourceManifest: groundingBundle,
  },
  publications: committed ? [committed.publication] : [],
});

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'artifact_get':
      return detail();
    case 'project_get':
      return { id: PROJECT, name: 'Provenance Project', projectNr: '25150001' };
    case 'artifact_publication_list':
      return committed ? [committed.publication] : [];
    case 'project_get_linked_knowledge_bases':
      return [{ id: 'kb_linked' }];
    case 'artifact_publish_commit': {
      commitCalls += 1;
      const fileName = `${args.data.fileStem} ${args.data.expectedDocumentRevision}.docx`;
      committed = {
        documentId: 'doc_prov',
        fileName,
        libraryPath: `C:/lib/${args.data.knowledgeBaseId}/${fileName}`,
        publication: {
          id: 'pub_prov',
          artifactId: ARTIFACT,
          revisionId: REVISION,
          revisionNumber: 1,
          documentRevision: args.data.expectedDocumentRevision,
          documentId: 'doc_prov',
          format: 'docx',
          fileName,
          bytes: Math.floor((args.data.base64Content.length * 3) / 4),
        },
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
  groundingBundle = [
    { sourceType: 'project', sourceId: PROJECT, label: 'Provenance Project' },
    { sourceType: 'rfi', sourceId: RFI, label: 'RFI-031' },
    { sourceType: 'task', sourceId: TASK, label: 'Task 1' },
  ];
  // The document cites the RFI only — the task is grounding the document did
  // not use. This is the genuine chat-created shape.
  blocks = [
    { id: 'h', type: 'heading', level: 1, text: 'Vikuskýrsla' },
    { id: 'p', type: 'paragraph', text: 'Framvinda er á áætlun.' },
    { id: 'r', type: 'source_reference', sourceType: 'rfi', sourceId: RFI },
  ];
  invoke.mockClear();
});

describe('P-1 — a chat-created artifact publishes with its full provenance intact', () => {
  it('publishes, committing exactly once, with the grounding bundle untouched', async () => {
    const before = JSON.stringify(groundingBundle);
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok, outcome.message).toBe(true);
    expect(commitCalls).toBe(1);
    // The historical revision provenance is preserved whole — no source record
    // was removed to force a PASS.
    expect(JSON.stringify(groundingBundle)).toBe(before);
    expect(groundingBundle.map((m) => m.sourceId)).toEqual([PROJECT, RFI, TASK]);
  });

  it('a citation the document does not use never blocks publication', async () => {
    // Only the RFI is cited; the project (lineage) and the task (grounding) are
    // both uncited. Neither is an error.
    const { runArtifactQualityGate } = await import('../lib/artifacts/qualityGate');
    const report = runArtifactQualityGate({ blocks, sourceManifest: groundingBundle });
    expect(report.issues, JSON.stringify(report.issues)).toEqual([]);
  });
});

describe('P-1 — the substantive guards still refuse', () => {
  it('an INVALID citation is refused, committing nothing', async () => {
    blocks = [
      { id: 'p', type: 'paragraph', text: 'Byggt á gögnum.' },
      { id: 'r', type: 'source_reference', sourceType: 'rfi', sourceId: 'ghost' },
    ];
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(commitCalls).toBe(0);
    expect(outcome.message).toMatch(/MISSING_TRACEABILITY/);
    expect(outcome.message).toMatch(/Nothing was changed\.|Engu var breytt\./);
  });

  it('a citation ABSENT from the recorded provenance is refused', async () => {
    // The document cites a task the grounding bundle never contained.
    blocks = [
      { id: 'p', type: 'paragraph', text: 'Verkþáttur er á áætlun.' },
      { id: 'r', type: 'source_reference', sourceType: 'task', sourceId: 'task-never-shown' },
    ];
    const { runArtifactQualityGate } = await import('../lib/artifacts/qualityGate');
    const report = runArtifactQualityGate({ blocks, sourceManifest: groundingBundle });
    expect(report.passed).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain('MISSING_TRACEABILITY');
  });

  it('a MISSING required-lineage entry is refused (pure validator)', async () => {
    const { evaluateWorkProductQuality } = await import('../lib/artifacts/quality');
    const report = evaluateWorkProductQuality({
      findings: [],
      sources: [],
      manifest: [],
      requiredLineage: [{ sourceType: 'project', sourceId: PROJECT, label: 'Provenance Project' }],
    });
    expect(report.passed).toBe(false);
    expect(report.issues.map((i) => i.code)).toContain('MISSING_TRACEABILITY');
  });

  it('a failed commit (§disk) reports failure and records NOTHING', async () => {
    invoke.mockImplementationOnce(async (command: string, args: any) => {
      if (command === 'artifact_get') return detail();
      return null;
    });
    // Fail the commit by making the command throw once.
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'artifact_get') return detail();
      if (command === 'project_get') return { id: PROJECT, name: 'Provenance Project' };
      if (command === 'artifact_publication_list') return [];
      if (command === 'project_get_linked_knowledge_bases') return [{ id: 'kb_linked' }];
      if (command === 'artifact_publish_commit') throw new Error('disk full. Nothing was published.');
      return null;
    });
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/disk full/i);
    expect(committed).toBeNull();
  });
});
