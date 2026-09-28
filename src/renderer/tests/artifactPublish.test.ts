/**
 * Publishing's honesty contract (3.69.1: one transactional commit).
 *
 * `publishArtifact` renders the bytes, then hands file + document row +
 * publication record + status to ONE Rust transaction
 * (`artifact_publish_commit`). The mock below mirrors that command's contract:
 * it either stores all four or throws having stored nothing. The Rust suite
 * (`commands::artifacts::tests`) proves the command itself honours it, stage by
 * injected stage; this file proves the renderer reports each outcome truthfully.
 *
 * 3.69.0's version of this file asserted that a publication whose read-back
 * failed AFTER it was recorded should say "…could not be read back. Nothing was
 * changed." — certifying a false statement about a document already filed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_pub_1';
const REVISION = 'rev_pub_1';

const blocks = [
  { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
  { id: 'p1', type: 'paragraph', text: 'Kanna aðstæður við lyftugryfju.' },
  { id: 'n1', type: 'numbered_list', items: [{ id: 'a', text: 'Rafmagnsrof' }, { id: 'b', text: 'Einangrun lagna' }] },
  { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Panta steypu', checked: false }] },
];

let calls: string[] = [];
let committed: any = null;
let commitFails: string | null = null;
let readBackLosesLink = false;
let linkedLibrary = true;
let deletedKbs: string[] = [];
let commitArgs: any = null;
let exportResult: any = { success: true, path: 'C:/Users/pm/Desktop/Gátlisti — 01.docx' };
let exportThrows: string | null = null;

const detail = () => ({
  summary: {
    id: ARTIFACT,
    projectId: PROJECT,
    title: 'Framkvæmdaáætlun — E2E',
    artifactType: 'execution_plan',
    status: committed && !readBackLosesLink ? 'published' : 'draft',
    publishedDocumentId: committed && !readBackLosesLink ? committed.documentId : '',
    currentRevisionNumber: 1,
    currentRevisionId: REVISION,
    lastPublicationLabel: committed ? '01' : '',
  },
  revision: {
    id: REVISION,
    artifactId: ARTIFACT,
    revisionNumber: 1,
    title: 'Framkvæmdaáætlun — E2E',
    blocks,
    changeSummary: 'Initial version',
    sourceManifest: [{ sourceType: 'project', sourceId: PROJECT }],
  },
  publications: committed && !readBackLosesLink ? [committed.publication] : [],
});

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push(command);
  switch (command) {
    case 'artifact_get':
      return detail();
    case 'project_get':
      return { id: PROJECT, name: 'E2E Artifact Project', projectNr: '25150001' };
    case 'artifact_publication_list':
      return committed ? [committed.publication] : [];
    case 'project_get_linked_knowledge_bases':
      return linkedLibrary ? [{ id: 'kb_linked', name: 'Skjöl — E2E' }] : [];
    case 'knowledgebase_create':
      return { id: 'kb_new' };
    case 'project_link_knowledge_base':
      return true;
    case 'knowledgebase_delete':
      deletedKbs.push(args.id);
      return true;
    case 'artifact_publish_commit': {
      commitArgs = args.data;
      if (commitFails) throw new Error(`${commitFails} Nothing was published.`);
      const fileName = `${args.data.fileStem} ${args.data.expectedDocumentRevision}.docx`;
      committed = {
        documentId: 'doc_1',
        fileName,
        libraryPath: `C:/lib/${args.data.knowledgeBaseId}/${fileName}`,
        publication: {
          id: 'pub_1',
          artifactId: ARTIFACT,
          revisionId: args.data.revisionId,
          revisionNumber: 1,
          documentRevision: args.data.expectedDocumentRevision,
          documentId: 'doc_1',
          format: 'docx',
          fileName,
          bytes: Math.floor((args.data.base64Content.length * 3) / 4),
        },
      };
      return committed;
    }
    case 'artifact_publication_export':
      if (exportThrows) throw new Error(exportThrows);
      return exportResult;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  calls = [];
  committed = null;
  commitFails = null;
  readBackLosesLink = false;
  linkedLibrary = true;
  deletedKbs = [];
  commitArgs = null;
  exportResult = { success: true, path: 'C:/Users/pm/Desktop/Gátlisti — 01.docx' };
  exportThrows = null;
  invoke.mockClear();
});

describe('publishArtifact', () => {
  it('renders real bytes, commits them in ONE call, and verifies the link', async () => {
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });

    expect(outcome.ok).toBe(true);
    expect(outcome.publication?.documentRevision).toBe('01');
    expect(outcome.publication?.bytes).toBeGreaterThan(5000);
    expect(calls.filter((c) => c === 'artifact_publish_commit')).toHaveLength(1);
    // The four-call sequence is gone: nothing writes outside the transaction.
    expect(calls).not.toContain('knowledgebase_write_library_file');
    expect(calls).not.toContain('knowledgebase_add_document');
    // The stem carries neither the label nor the extension — Rust appends both.
    expect(commitArgs.fileStem).not.toMatch(/\.docx$|\b01\b/);
    expect(commitArgs.expectedDocumentRevision).toBe('01');
    expect(commitArgs.revisionId).toBe(REVISION);
    // The filed row is searchable by what the document SAYS.
    expect(commitArgs.documentContent).toContain('Kanna aðstæður við lyftugryfju');
    expect(calls.lastIndexOf('artifact_get')).toBeGreaterThan(calls.indexOf('artifact_publish_commit'));
  });

  it('a failed commit reports failure, records NOTHING, and says so', async () => {
    commitFails = 'The document file could not be written (disk full).';
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/disk full/);
    expect(outcome.message).toMatch(/Nothing was changed\.$/);
    expect(committed).toBeNull();
  });

  it('a library created for a publication that failed does not outlive it', async () => {
    linkedLibrary = false;
    commitFails = 'The publication could not be recorded (injected).';
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(deletedKbs).toEqual(['kb_new']);
  });

  it('a read-back that does not show the link AFTER the commit tells the truth: the document IS filed', async () => {
    readBackLosesLink = true;
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(outcome.committed).toBe(true);
    expect(outcome.message).not.toMatch(/Nothing was changed/);
    expect(outcome.message).toMatch(/skjalasafn|library/);
    expect(outcome.message).toContain(outcome.publication?.fileName ?? '__missing__');
  });
});

describe('the DOCX itself', () => {
  it('numbers a numbered list and keeps a heading with its paragraph', async () => {
    const JSZip = (await import('jszip')).default;
    const { buildArtifactDocx } = await import('../lib/artifacts/publish');
    const { buildRenderModel } = await import('../lib/artifacts/renderModel');
    const model = await buildRenderModel({
      summary: detail().summary as any,
      revision: detail().revision as any,
      project: { id: PROJECT, name: 'E2E', projectNr: '1' },
      blocks: blocks as any,
      documentRevision: '01',
    });
    const blob = await buildArtifactDocx(model);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    const numbering = await zip.file('word/numbering.xml')?.async('string');
    // 3.69.0 rendered numbered lists as bullets — the sequence lost its numbers.
    expect(numbering).toMatch(/w:numFmt w:val="decimal"/);
    expect(xml).toMatch(/<w:numPr>/);
    expect(xml).toMatch(/<w:keepNext\/>/);
    // The app's date format, not ISO.
    expect(xml).toMatch(/\d{2}\.\d{2}\.\d{4}/);
  });

  it('strips characters XML cannot carry, so Word can always open the file', async () => {
    const JSZip = (await import('jszip')).default;
    const { buildArtifactDocx, xmlSafe } = await import('../lib/artifacts/publish');
    const { buildRenderModel } = await import('../lib/artifacts/renderModel');
    const hostile = `Tafla\u000B frá Word\u0007 og \uD800 stakur`;
    expect(xmlSafe(hostile)).toBe('Tafla frá Word og  stakur');
    const model = await buildRenderModel({
      summary: { ...detail().summary, title: hostile } as any,
      revision: detail().revision as any,
      project: { id: PROJECT, name: 'E2E', projectNr: '1' },
      blocks: [{ id: 'p', type: 'paragraph', text: hostile }] as any,
      documentRevision: '01',
    });
    const blob = await buildArtifactDocx(model);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    // eslint-disable-next-line no-control-regex
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expect(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror')).toHaveLength(0);
  });
});

// The download-a-copy path (the gap this closes: `artifact_publish_commit`
// files the DOCX into the app's own internal library with no UI path back
// out to it). This is read-only against the artifact — it never touches
// `artifact_publish_commit`/`artifact_get`, only the one export command.
describe('exportArtifactPublication', () => {
  it('reports the saved path on success, with the publication id it was asked for', async () => {
    const { exportArtifactPublication } = await import('../lib/artifacts/publish');
    const outcome = await exportArtifactPublication('pub_1', 'is');
    expect(outcome.ok).toBe(true);
    expect(outcome.path).toBe('C:/Users/pm/Desktop/Gátlisti — 01.docx');
    expect(calls).toEqual(['artifact_publication_export']);
    expect(invoke).toHaveBeenCalledWith('artifact_publication_export', { publicationId: 'pub_1' });
  });

  it('is not an error when the user closes the save dialog', async () => {
    exportResult = { success: false, cancelled: true };
    const { exportArtifactPublication } = await import('../lib/artifacts/publish');
    const outcome = await exportArtifactPublication('pub_1', 'is');
    expect(outcome.ok).toBe(false);
    expect(outcome.cancelled).toBe(true);
  });

  it('reports a real failure (e.g. the file missing from disk) truthfully', async () => {
    exportThrows = 'The published file is missing from disk.';
    const { exportArtifactPublication } = await import('../lib/artifacts/publish');
    const outcome = await exportArtifactPublication('pub_1', 'is');
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('missing from disk');
  });
});
