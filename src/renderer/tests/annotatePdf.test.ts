/**
 * 2026-11-10 — the first professional file workflow: source-preserving PDF
 * annotation through the REAL executor and the ONE file worker.
 *
 * These cases prove the APP half: the chat grant exists, the source is resolved
 * through the project's linked Notebooks (never a model path), the output is
 * re-rendered before it is filed, and nothing is reported as applied until the
 * document row is read back. The FILE half is proven separately by the real
 * worker drill (`scripts/files/file_tools.py`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const SOURCE_DOC = 'doc-source';
const OUTPUT_DOC = 'doc-output';
const KB = 'kb-1';
const SOURCE_NAME = 'G9 drawing.pdf';
const OUTPUT_NAME = 'Annotated - G9 drawing.pdf';

const calls: Array<{ command: string; args: any }> = [];
let workerResult: any;
let renderImpl: () => Promise<any>;
let documentRows: any[];
let artifactRows: any[];
let artifactDetail: any;
let workerCalls = 0;
let listDocumentCalls = 0;
let dropOutputOnReadback = false;

const invoke = vi.hoisted(() => vi.fn());
const renderMock = vi.hoisted(() => vi.fn());

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

vi.mock('../lib/vision/render', () => ({
  renderPdfPages: renderMock,
}));

import { toolExecutor } from '../lib/toolExecutor';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { createSystemAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { fileSeriesKey } from '../lib/files/fileTools';
import { wasApplied } from '../lib/toolOutcome';

const EMPTY_CTX = {
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
};

const ARGS = {
  sourceDocumentId: SOURCE_DOC,
  page: 1,
  x: 60,
  y: 120,
  unit: 'pt',
  text: 'ATH: Stadfesting a burdarvegg',
  fontSize: 12,
};

function seriesKey(): string {
  return fileSeriesKey('pdf.annotate', P1, [SOURCE_DOC], [OUTPUT_NAME]);
}

beforeEach(() => {
  calls.length = 0;
  invoke.mockClear();
  renderMock.mockReset();
  workerCalls = 0;
  listDocumentCalls = 0;
  dropOutputOnReadback = false;
  documentRows = [{ id: SOURCE_DOC, name: SOURCE_NAME, knowledgeBaseId: KB }];
  artifactRows = [];
  artifactDetail = null;
  workerResult = {
    ok: true,
    operation: 'pdf.annotate',
    files: [
      {
        name: OUTPUT_NAME,
        bytes: 1200,
        sha256: 'abc',
        mime: 'application/pdf',
        base64: 'JVBERi0xLjQK',
      },
    ],
    facts: {
      page: 1,
      pageCount: 1,
      pageRect: { page: 1, width: 1190, height: 842 },
      pageSizes: [{ page: 1, width: 1190, height: 842 }],
      annotationRect: { x0: 60, y0: 120, x1: 300, y1: 145 },
      annotations: [{ kind: 'text', page: 1, rect: { x0: 60, y0: 120, x1: 300, y1: 145 }, text: ARGS.text }],
      annotationCount: 1,
    },
    checks: {
      opened: true,
      pageCountPreserved: true,
      pageSizePreserved: true,
      originalTextPreserved: true,
      annotationTextPresent: true,
      annotationInsidePage: true,
      renderChanged: true,
    },
    worker: { kind: 'bundled', packaged: true },
  };
  renderImpl = async () => ({ pages: [{ pageNumber: 1, imageBase64: 'x'.repeat(2000) }], failures: [] });
  renderMock.mockImplementation(() => renderImpl());

  invoke.mockImplementation(async (command: string, args: any) => {
    calls.push({ command, args });
    switch (command) {
      case 'project:list':
        return [{ id: P1, name: 'Alpha', lifecycle: 'active', status: 'active' }];
      case 'project:get':
        return { id: P1, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} };
      case 'project:getLinkedKnowledgeBases':
        return [{ id: KB, name: 'Docs' }];
      case 'file_tools_execute':
        workerCalls += 1;
        return workerResult;
      case 'knowledgebase:writeLibraryFile':
        return { success: true, path: `/lib/kb-1/${args?.fileName}`, fileName: args?.fileName, bytes: 1200 };
      case 'knowledgebase:addDocument':
        documentRows.push({
          id: OUTPUT_DOC,
          name: args?.name ?? OUTPUT_NAME,
          knowledgeBaseId: KB,
          metadata: {
            libraryPath: `/lib/kb-1/${args?.name ?? OUTPUT_NAME}`,
            bytes: 1200,
            format: 'pdf',
            sha256: 'abc',
          },
        });
        return { id: OUTPUT_DOC };
      case 'knowledgebase:listDocuments':
        listDocumentCalls += 1;
        if (dropOutputOnReadback && listDocumentCalls > 1) {
          return documentRows.filter((row) => row.id !== OUTPUT_DOC);
        }
        return documentRows;
      case 'artifact_list':
        return artifactRows;
      case 'artifact_get':
        return artifactDetail;
      case 'artifact_create':
        return {
          summary: { id: 'artifact-1', title: args?.data?.title, templateKey: args?.data?.templateKey },
          revision: {
            id: 'rev-1',
            revisionNumber: 1,
            sourceManifest: args?.data?.sourceManifest,
          },
          publications: [],
        };
      case 'artifact_update':
        return {
          summary: { id: args?.data?.id, title: args?.data?.title },
          revision: {
            id: 'rev-2',
            revisionNumber: 2,
            sourceManifest: args?.data?.sourceManifest,
          },
          publications: [],
        };
      default:
        return null;
    }
  });
});

function executor(args: Record<string, unknown> = ARGS) {
  return toolExecutor.execute(
    { name: 'annotate_pdf', args: { ...args } } as any,
    {
      ...EMPTY_CTX,
      mutationAuthority: createSystemAuthority({ subsystem: 'scaffold', tools: ['annotate_pdf'] }),
    } as any
  );
}

describe('annotate_pdf — the chat grant', () => {
  it('an explicit annotation request issues ONE create/annotate_pdf grant', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'Merktu teikninguna á blaðsíðu 1 við steypuna: ATH stadfesting.',
      establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
    });
    const grant = grants.find((g) => g.family === 'annotate_pdf');
    expect(grant).toBeTruthy();
    expect(grant?.operation).toBe('create');
    expect(grant?.cardinality).toBe('single');
  });

  it('a question and a no-write request issue no annotation grant', () => {
    for (const message of ['Hvað segir teikningin um steypuna?', 'Ekki merkja teikninguna.']) {
      const grants = resolveChatMutationAuthority({
        userMessage: message,
        establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
      });
      expect(grants.some((g) => g.family === 'annotate_pdf'), message).toBe(false);
    }
  });

  it('no established project issues no annotation grant', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'Merktu teikninguna á blaðsíðu 1 við steypuna.',
    });
    expect(grants.some((g) => g.family === 'annotate_pdf')).toBe(false);
  });
});

describe('annotate_pdf — placement and source are never guessed', () => {
  it('refuses a missing placement and never writes a file', async () => {
    workerResult = {
      ok: false,
      code: 'placement_required',
      reason: 'An explicit x/y placement is required; the worker never guesses a position.',
    };
    const res = await executor({ ...ARGS, x: undefined, y: undefined });
    expect(res.metadata?.notApplied).toBe(true);
    expect(String(res.content)).toMatch(/explicit x\/y/i);
    expect(calls.some((c) => c.command === 'knowledgebase:writeLibraryFile')).toBe(false);
  });

  it('refuses an unknown source document and never calls the worker', async () => {
    const res = await executor({ ...ARGS, sourceDocumentId: 'missing-doc' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(workerCalls).toBe(0);
    expect(String(res.content)).toMatch(/No project document matches/i);
  });
});

describe('annotate_pdf — the worker is the only source of the file', () => {
  it('files a verified output and reads the document row back', async () => {
    const res = await executor();
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    const workerCall = calls.find((c) => c.command === 'file_tools_execute');
    expect(workerCall?.args.data).toMatchObject({
      operation: 'pdf.annotate',
      projectId: P1,
      sourceDocumentIds: [SOURCE_DOC],
    });
    expect(workerCall?.args.data.params).toMatchObject({ page: 1, x: 60, y: 120, unit: 'pt' });
    expect(calls.some((c) => c.command === 'knowledgebase:writeLibraryFile')).toBe(true);
    expect(calls.some((c) => c.command === 'knowledgebase:addDocument')).toBe(true);
    expect(calls.some((c) => c.command === 'knowledgebase:listDocuments')).toBe(true);
    expect(res.metadata?.documentId).toBe(OUTPUT_DOC);
    expect(renderMock).toHaveBeenCalledWith('JVBERi0xLjQK', [1]);
  });

  it('links the output to a project Work Product revision, reusing the artifact service', async () => {
    const res = await executor();
    expect(res.metadata?.workProductId).toBe('artifact-1');
    expect(res.metadata?.workProductRevision).toBe(1);
    expect(res.metadata?.workProductCreated).toBe(true);
    const create = calls.find((c) => c.command === 'artifact_create');
    expect(create).toBeTruthy();
    expect(create?.args.data.artifactType).toBe('freeform_professional');
    expect(create?.args.data.templateKey).toBe(seriesKey());
    const manifest = create?.args.data.sourceManifest as Array<{ sourceId: string }>;
    expect(manifest.map((entry) => entry.sourceId)).toEqual([SOURCE_DOC, OUTPUT_DOC]);
    expect(String(res.content)).toMatch(/Work Product/i);
  });

  it('does not append a second revision when the output is already linked', async () => {
    artifactRows = [{ id: 'artifact-1', templateKey: seriesKey() }];
    artifactDetail = {
      summary: { id: 'artifact-1', templateKey: seriesKey() },
      revision: {
        id: 'rev-1',
        revisionNumber: 1,
        sourceManifest: [{ sourceType: 'source', sourceId: OUTPUT_DOC }],
      },
      publications: [],
    };
    const res = await executor();
    expect(res.metadata?.workProductId).toBe('artifact-1');
    expect(res.metadata?.workProductRevision).toBe(1);
    expect(res.metadata?.workProductCreated).toBe(false);
    expect(calls.some((c) => c.command === 'artifact_create')).toBe(false);
    expect(calls.some((c) => c.command === 'artifact_update')).toBe(false);
  });

  it('appends a revision to an existing series for a new output', async () => {
    artifactRows = [{ id: 'artifact-1', templateKey: seriesKey() }];
    artifactDetail = {
      summary: { id: 'artifact-1', templateKey: seriesKey() },
      revision: { id: 'rev-1', revisionNumber: 1, sourceManifest: [] },
      publications: [],
    };
    const res = await executor();
    expect(res.metadata?.workProductRevision).toBe(2);
    const update = calls.find((c) => c.command === 'artifact_update');
    expect(update?.args.data.baseRevisionId).toBe('rev-1');
    expect(update?.args.data.sourceManifest.map((entry: any) => entry.sourceId)).toEqual([
      SOURCE_DOC,
      OUTPUT_DOC,
    ]);
  });

  it('reports a Work Product link failure without hiding the filed file', async () => {
    artifactRows = [{ id: 'artifact-1', templateKey: seriesKey() }];
    artifactDetail = null;
    const res = await executor();
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(res.metadata?.workProductError).toMatch(/could not be read back/i);
    expect(String(res.content)).toMatch(/Work Product/i);
    expect(res.metadata?.documentId).toBe(OUTPUT_DOC);
  });

  it('does NOT save when the output cannot be rendered back', async () => {
    renderImpl = async () => ({ pages: [], failures: [{ pageNumber: 1, error: 'canvas unavailable' }] });
    const res = await executor();
    expect(res.metadata?.notApplied).toBe(true);
    expect(calls.some((c) => c.command === 'knowledgebase:writeLibraryFile')).toBe(false);
    expect(calls.some((c) => c.command === 'knowledgebase:addDocument')).toBe(false);
  });

  it('does NOT save when the worker refuses (placement outside the page)', async () => {
    workerResult = {
      ok: false,
      code: 'placement_outside_page',
      reason: 'The annotation would fall outside the page; nothing was written.',
    };
    const res = await executor();
    expect(res.metadata?.notApplied).toBe(true);
    expect(String(res.content)).toMatch(/outside the page/i);
    expect(calls.some((c) => c.command === 'knowledgebase:writeLibraryFile')).toBe(false);
  });

  it('does NOT report success when the document row is not found on read-back', async () => {
    dropOutputOnReadback = true;
    const res = await executor();
    expect(res.metadata?.notApplied).toBe(true);
    expect(String(res.content)).toMatch(/NOT confirmed/i);
  });
});
