/**
 * Publishing's honesty contract.
 *
 * `publishArtifact` must never report success on a partial outcome: the file on
 * disk, the document row and the publication record are three writes, and the
 * announcement waits for a READ-BACK that all three landed and are linked. This
 * drives the real flow with a mocked transport, including the failure shapes.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_pub_1';
const REVISION = 'rev_pub_1';

const blocks = [
  { id: 'h1', type: 'heading', level: 1, text: 'Prework' },
  { id: 'p1', type: 'paragraph', text: 'Kanna aðstæður.' },
  { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Panta steypu', checked: false }] },
];

const reads = {
  artifact_get: () => ({
    summary: {
      id: ARTIFACT,
      projectId: PROJECT,
      title: 'Framkvæmdaáætlun — E2E',
      artifactType: 'execution_plan',
      // The mock reflects the DATABASE: before the record lands it is a draft
      // with no published document, after it is published and linked — which is
      // what makes the read-back assertion meaningful rather than decorative.
      status: publicationRecorded ? 'published' : 'draft',
      publishedDocumentId: publicationRecorded ? publicationRecorded.documentId : '',
      currentRevisionNumber: 1,
      currentRevisionId: REVISION,
      lastPublicationLabel: publicationRecorded ? publicationRecorded.documentRevision : '',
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
    publications: publicationRecorded ? [publicationRecorded] : ([] as any[]),
  }),
};

let calls: string[] = [];
let publicationRecorded: any = null;
let readBackLosesLink = false;
let writeFails = false;

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push(command);
  switch (command) {
    case 'artifact_get':
      return reads.artifact_get();
    case 'project_get':
      return { id: PROJECT, name: 'E2E Artifact Project', projectNr: '25150001' };
    case 'artifact_publication_list':
      return publicationRecorded ? [publicationRecorded] : [];
    case 'project_get_linked_knowledge_bases':
      return [{ id: 'kb_linked', name: 'Skjöl — E2E' }];
    case 'knowledgebase_write_library_file':
      if (writeFails) throw new Error('disk full');
      return { path: `library/kb_linked/${args.fileName}` };
    case 'knowledgebase_add_document':
      return { id: 'doc_1' };
    case 'artifact_publication_record': {
      publicationRecorded = {
        id: 'pub_1',
        artifactId: ARTIFACT,
        revisionId: REVISION,
        revisionNumber: 1,
        documentRevision: '01',
        documentId: 'doc_1',
        format: 'docx',
        fileName: args.data.fileName,
        libraryPath: args.data.libraryPath,
        bytes: args.data.bytes,
      };
      return publicationRecorded;
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  calls = [];
  publicationRecorded = null;
  readBackLosesLink = false;
  writeFails = false;
  invoke.mockClear();
});

describe('publishArtifact', () => {
  it('produces real bytes, files them, records the publication and verifies the link', async () => {
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });

    expect(outcome.ok).toBe(true);
    expect(outcome.publication?.documentRevision).toBe('01');
    expect(outcome.publication?.bytes).toBeGreaterThan(5000);
    expect(outcome.publication?.documentId).toBe('doc_1');
    // The order matters: bytes → disk → document row → record → read-back.
    const order = calls.filter((c) =>
      [
        'knowledgebase_write_library_file',
        'knowledgebase_add_document',
        'artifact_publication_record',
        'artifact_get',
      ].includes(c)
    );
    expect(order.indexOf('knowledgebase_write_library_file')).toBeLessThan(
      order.indexOf('artifact_publication_record')
    );
    expect(order.lastIndexOf('artifact_get')).toBeGreaterThan(order.indexOf('artifact_publication_record'));
  });

  it('a failed disk write reports failure and records NOTHING', async () => {
    writeFails = true;
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('Nothing was changed.');
    expect(publicationRecorded).toBeNull();
  });

  it('a read-back that does not show the link is a FAILURE, not a success', async () => {
    const { publishArtifact } = await import('../lib/artifacts/publish');
    // Simulate the record landing but the artifact row not reflecting it.
    const original = reads.artifact_get;
    (reads as any).artifact_get = () => ({
      ...original(),
      summary: { ...original().summary, status: 'draft', publishedDocumentId: '' },
    });
    try {
      const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
      expect(outcome.ok).toBe(false);
      expect(outcome.message).toMatch(/could not be read back/i);
    } finally {
      (reads as any).artifact_get = original;
    }
  });
});
