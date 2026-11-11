/**
 * 2026-11-10 — the professional file toolset through the REAL executor.
 *
 * These cases prove the app half of every format: the project and every source
 * are resolved through the project's linked Notebooks, image blocks are turned
 * into authorized source indices, the worker is called with the fixed operation,
 * the output is filed and read back, and a Work Product revision is linked.
 *
 * The file bytes themselves are proven separately by the real worker drill
 * (`scripts/files/_selftest.py` and `pdfAnnotationWorker.test.ts`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const P1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const KB = 'kb-files';
const PDF_DOC = 'doc-pdf';
const DOCX_DOC = 'doc-docx';
const XLSX_DOC = 'doc-xlsx';
const IMG_DOC = 'doc-image';

const calls: Array<{ command: string; args: any }> = [];
const BASE_DOCUMENTS = [
  { id: PDF_DOC, name: 'Teikning 001.pdf', knowledgeBaseId: KB },
  { id: DOCX_DOC, name: 'Stöðuskýrsla.docx', knowledgeBaseId: KB },
  { id: XLSX_DOC, name: 'Kostnaðaráætlun.xlsx', knowledgeBaseId: KB },
  { id: IMG_DOC, name: 'Ljósmynd.png', knowledgeBaseId: KB },
];
let documents = [...BASE_DOCUMENTS];
let outputs: any[] = [];
let workerResult: any;
let workerCalls = 0;
let libraryWrites = 0;
let documentAdds = 0;
let writeNames: string[] = [];

const invoke = vi.hoisted(() => vi.fn());
const renderMock = vi.hoisted(() => vi.fn());

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

vi.mock('../lib/vision/render', () => ({ renderPdfPages: renderMock }));

import { toolExecutor } from '../lib/toolExecutor';
import { createChatMutationAuthority, createSystemAuthority } from '../lib/atlasRuntime/mutationAuthority';
import {
  buildFileOperationManifest,
  describeIncompleteFileOperations,
  detectFileToolRequests,
  fileFollowUpObligation,
} from '../lib/atlasRuntime/fileRequest';
import { describeFileFacts } from '../lib/files/fileTools';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { wasApplied } from '../lib/toolOutcome';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { checkWriteAuthority, deriveWriteEnvelope } from '../lib/atlasRuntime/writeEnvelope';
import { parseFileIntake } from '../lib/atlasRuntime/fileIntake';

const EMPTY_CTX = {
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
};

function authority(tools: string[]) {
  return createSystemAuthority({ subsystem: 'scaffold', tools });
}

function run(tool: string, args: Record<string, unknown>) {
  return toolExecutor.execute(
    { name: tool, args } as any,
    { ...EMPTY_CTX, mutationAuthority: authority([tool]) } as any
  );
}

function runWithMessage(tool: string, args: Record<string, unknown>, message: string) {
  return toolExecutor.execute(
    { name: tool, args } as any,
    {
      ...EMPTY_CTX,
      trustedUserMessage: message,
      rawUserMessage: message,
      mutationAuthority: authority([tool]),
    } as any
  );
}

function runWithContext(tool: string, args: Record<string, unknown>, extra: Record<string, unknown>) {
  return toolExecutor.execute(
    { name: tool, args } as any,
    { ...EMPTY_CTX, mutationAuthority: authority([tool]), ...extra } as any
  );
}

beforeEach(() => {
  calls.length = 0;
  documents = [...BASE_DOCUMENTS];
  workerCalls = 0;
  libraryWrites = 0;
  documentAdds = 0;
  writeNames = [];
  outputs = [];
  invoke.mockReset();
  renderMock.mockReset();
  renderMock.mockResolvedValue({
    pages: [{ pageNumber: 1, imageBase64: 'x'.repeat(2000) }],
    failures: [],
  });
  workerResult = {
    ok: true,
    files: [
      {
        name: 'output.pdf',
        bytes: 2048,
        sha256: 'sha',
        mime: 'application/pdf',
        base64: 'JVBERi0xLjQK',
      },
    ],
    facts: { pageCount: 2, pageSizes: [{ page: 1, width: 595, height: 842 }] },
    checks: { opened: true, textPresent: true },
    worker: { kind: 'bundled', packaged: true },
  };
  invoke.mockImplementation(async (command: string, args: any) => {
    calls.push({ command, args });
    switch (command) {
      case 'project:list':
        return [{ id: P1, name: 'Alpha', lifecycle: 'active', status: 'active' }];
      case 'project:get':
        return { id: P1, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} };
      case 'project:getLinkedKnowledgeBases':
        return [{ id: KB, name: 'Files' }];
      case 'knowledgebase:listDocuments':
        return [...documents, ...outputs];
      case 'file_tools_execute':
        workerCalls += 1;
        return workerResult;
      case 'knowledgebase:writeLibraryFile': {
        libraryWrites += 1;
        const stored = writeNames[libraryWrites - 1] ?? args?.fileName;
        return { success: true, path: `/lib/${KB}/${stored}`, fileName: stored, bytes: 2048 };
      }
      case 'knowledgebase:addDocument':
        documentAdds += 1;
        outputs.push({
          id: `out-${outputs.length + 1}`,
          name: args?.name,
          knowledgeBaseId: KB,
          metadata: args?.metadata,
        });
        return { id: `out-${outputs.length}` };
      case 'artifact_list':
        return [];
      case 'artifact_get':
        return null;
      case 'artifact_create':
        return {
          summary: { id: 'artifact-1', templateKey: args?.data?.templateKey },
          revision: { id: 'rev-1', revisionNumber: 1, sourceManifest: args?.data?.sourceManifest },
          publications: [],
        };
      default:
        return null;
    }
  });
});

describe('file request detection', () => {
  it('recognises a Word report, an Excel estimate and a PowerPoint deck', () => {
    expect(detectFileToolRequests('Gerðu mér Word-skýrslu um stöðuna.')[0]?.tool).toBe('create_docx');
    expect(detectFileToolRequests('Búðu til Excel-kostnaðaráætlun.')[0]?.tool).toBe('create_xlsx');
    expect(detectFileToolRequests('Búðu til PowerPoint-kynningu.')[0]?.tool).toBe('create_pptx');
  });

  it('recognises a compound Word + PDF + Excel request as separate tools', () => {
    const tools = detectFileToolRequests(
      'Gerðu Word-skýrslu, PDF afrit og Excel-samantekt og vistaðu í verkefninu.'
    ).map((request) => request.tool);
    expect(tools).toContain('create_docx');
    expect(tools).toContain('export_docx_pdf');
    expect(tools).toContain('create_xlsx');
  });

  it('recognises edit, merge, compare and annotation requests', () => {
    expect(detectFileToolRequests('Breyttu Word-skjalinu og bættu við kafla.').map((r) => r.tool)).toContain('edit_docx');
    expect(detectFileToolRequests('Sameinaðu þessi tvö PDF.').map((r) => r.tool)).toContain('merge_pdfs');
    expect(detectFileToolRequests('Berðu saman þessar tvær PDF-útgáfur.').map((r) => r.tool)).toContain('compare_pdf_revisions');
    expect(detectFileToolRequests('Merktu teikninguna á blaðsíðu 1.').map((r) => r.tool)).toContain('annotate_pdf');
  });

  it('recognises the exact live Excel and Word requests', () => {
    const excel = 'Búðu til Excel-vinnubók með kostnaðaráætlun: steypa 12 einingar á 25.000 kr. og járn 40 einingar á 3.500 kr. Notaðu formúlur fyrir línusamtölur og samtals, og vistaðu í verkefninu.';
    const word = 'Búðu til editbert Word-skjal sem heitir „Stöðuskýrsla nóvember“. Það á að hafa inngang, stutta töflu um stöðu verkþátta og eina mynd úr verkefninu. Vistaðu skjalið í verkefninu.';
    expect(detectFileToolRequests(excel).map((r) => r.tool)).toContain('create_xlsx');
    expect(detectFileToolRequests(word).map((r) => r.tool)).toContain('create_docx');
    const excelGrants = resolveChatMutationAuthority({
      userMessage: excel,
      establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
    });
    expect(excelGrants.map((g) => g.family)).toContain('xlsx');
    const wordGrants = resolveChatMutationAuthority({
      userMessage: word,
      establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
    });
    expect(wordGrants.map((g) => g.family)).toContain('docx');
    expect(wordGrants.some((g) => g.register === 'artifact' || g.family === 'artifact')).toBe(false);
    expect(excelGrants.some((g) => g.register === 'artifact' || g.family === 'artifact')).toBe(false);
    console.log('PROPOSAL_FLAGS', JSON.stringify({
      word: classifyTurn(word).proposal,
      excel: classifyTurn(excel).proposal,
      pptx: classifyTurn('Búðu til PowerPoint-kynningu um stöðu verkefnisins með þremur skyggnum: forsíðu, stöðu og næstu skref. Vistaðu í verkefninu.').proposal,
      image: classifyTurn('Merktu myndina „Ljósmynd.png“ með rauðum ramma 40 pixlum innan við jaðar hennar og textanum „ATH“ efst í vinstra horni. Vistaðu merktu myndina í verkefninu.').proposal,
      cross: classifyTurn('Gerðu Word-samantekt um stöðuna byggða á „Upprunaleg skýrsla.docx“ og „Upprunaleg kostnaðaráætlun.xlsx“, PDF-afrit af henni og Excel-töflu með kostnaðarliðunum úr „Upprunaleg kostnaðaráætlun.xlsx“. Vistaðu öll skjölin í verkefninu.').proposal,
    }));
    const excelEnvelope = deriveWriteEnvelope(excel, classifyTurn(excel));
    expect(checkWriteAuthority('create_xlsx', excelEnvelope).allowed).toBe(true);
    const wordEnvelope = deriveWriteEnvelope(word, classifyTurn(word));
    expect(checkWriteAuthority('create_docx', wordEnvelope).allowed).toBe(true);
  });

  it('treats a PDF copy of a Word deliverable as a Word export, not a second PDF', () => {
    const tools = detectFileToolRequests(
      'Gerðu Word-samantekt og PDF-afrit af henni og vistaðu í verkefninu.'
    ).map((r) => r.tool);
    expect(tools).toContain('create_docx');
    expect(tools).toContain('export_docx_pdf');
    expect(tools).not.toContain('create_pdf');
  });

  it('does not authorise a new Word document when the PDF copies a NAMED existing one', () => {
    expect(
      detectFileToolRequests('Búðu til PDF-afrit af Word-skjalinu og vistaðu í verkefninu.').map((r) => r.tool)
    ).toEqual(['export_docx_pdf']);
    expect(
      detectFileToolRequests('Búðu til PDF-afrit af „Stöðuskýrsla – samantekt.docx“ og vistaðu.').map((r) => r.tool)
    ).toEqual(['export_docx_pdf']);
    // A Word report this request asks to CREATE keeps its dependency on the copy.
    const created = detectFileToolRequests(
      'Gerðu Word-skýrslu og PDF-afrit og vistaðu í verkefninu.'
    ).map((r) => r.tool);
    expect(created).toContain('create_docx');
    expect(created).toContain('export_docx_pdf');
  });

  it('does not turn a question into a file grant', () => {
    expect(detectFileToolRequests('Hvað segir Word-skjalið?')).toEqual([]);
  });

  it('issues one grant per requested file tool', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'Gerðu Word-skýrslu, PDF afrit og Excel-samantekt.',
      establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
    });
    expect(grants.map((g) => g.family)).toEqual(
      expect.arrayContaining(['docx', 'export_docx_pdf', 'xlsx'])
    );
  });
});

describe('provider-independent file intake', () => {
  const block = (payload: unknown) => '```atlas-file-json\n' + JSON.stringify(payload) + '\n```';

  it('accepts one complete Word file block', () => {
    const result = parseFileIntake(
      block({
        tool: 'create_docx',
        args: {
          title: 'Staða',
          blocks: [
            { type: 'paragraph', text: 'Efni' },
            { type: 'image', documentId: IMG_DOC },
          ],
        },
      }),
      ['create_docx']
    );
    expect(result.ok).toBe(true);
    expect(result.tool).toBe('create_docx');
  });

  it('refuses prose around the block, an unauthorised tool, and app-owned authority', () => {
    expect(parseFileIntake('Here is the file\n' + block({ tool: 'create_docx', args: { blocks: [{ type: 'paragraph', text: 'x' }] } }), ['create_docx']).code).toBe('prose_outside');
    expect(parseFileIntake(block({ tool: 'create_xlsx', args: { sheets: [{ name: 'S', rows: [] }] } }), ['create_docx']).code).toBe('tool_not_authorized');
    expect(parseFileIntake(block({ tool: 'create_docx', args: { projectId: P1, blocks: [{ type: 'paragraph', text: 'x' }] } }), ['create_docx']).code).toBe('app_owned_authority');
    expect(parseFileIntake(block({ tool: 'create_docx', args: { outputPath: 'C:\\x.docx', blocks: [{ type: 'paragraph', text: 'x' }] } }), ['create_docx']).code).toBe('app_owned_authority');
  });

  it('refuses a file block with no content', () => {
    expect(parseFileIntake(block({ tool: 'create_docx', args: { title: 'Empty' } }), ['create_docx']).code).toBe('content_required');
  });
});

describe('the real chat grant authorises each create tool', () => {
  it('executes create_docx with the grant resolved from the live Word request', async () => {
    workerResult = {
      ok: true,
      files: [{ name: 'Stöðuskýrsla.docx', bytes: 4096, sha256: 'sha', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', base64: 'UEsDBBQ=' }],
      facts: { pageCount: 2 },
      checks: { opens: true, textPresent: true, renderVerified: true },
    };
    const message = 'Búðu til editbert Word-skjal sem heitir „Stöðuskýrsla nóvember“. Notaðu þetta efni: Inngangur — verkefnið er á framkvæmdastigi. Tafla um stöðu: verkþáttur Steypa, staða Í vinnslu, ábyrgð Anna Jónsdóttir. Setja á inn myndina „Ljósmynd.png“ úr verkefninu. Vistaðu skjalið í verkefninu.';
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
    });
    const auth = createChatMutationAuthority({ projectBinding: P1, projectBindingName: 'Alpha', grants });
    const res = await toolExecutor.execute(
      { name: 'create_docx', args: { title: 'Stöðuskýrsla', blocks: [{ type: 'paragraph', text: 'Efni' }] } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(calls.some((c) => c.command === 'file_tools_execute')).toBe(true);
  });
});

describe('the executor produces and files each format', () => {
  it('creates a Word document and resolves an embedded project image', async () => {
    workerResult = {
      ...workerResult,
      files: [{ name: 'Stöðuskýrsla.docx', bytes: 4096, sha256: 'sha', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', base64: 'UEsDBBQ=' }],
      facts: { pageCount: 2, rendering: { rendered: true, pageCount: 2, textPresent: true } },
      checks: { opens: true, textPresent: true, renderVerified: true },
    };
    const res = await run('create_docx', {
      title: 'Stöðuskýrsla',
      blocks: [
        { type: 'paragraph', text: 'Staða verkefnisins.' },
        { type: 'image', documentId: IMG_DOC, caption: 'Mynd 1' },
      ],
    });
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.operation).toBe('docx.create');
    expect(call?.args.data.sourceDocumentIds).toEqual([IMG_DOC]);
    expect(call?.args.data.params.blocks[1].sourceIndex).toBe(0);
    expect(call?.args.data.params.blocks[1].documentId).toBeUndefined();
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(res.metadata?.documentId).toBe('out-1');
    expect(res.metadata?.workProductId).toBe('artifact-1');
  });

  it('creates an Excel workbook with no source and files it in the project Notebook', async () => {
    workerResult = {
      ...workerResult,
      files: [{ name: 'Kostnaðaráætlun.xlsx', bytes: 5000, sha256: 'sha', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', base64: 'UEsDBBQ=' }],
      facts: { sheetNames: ['Kostnaður'], calculationEngine: 'Microsoft Excel' },
      checks: { opens: true, formulasValid: true, recalculated: true },
    };
    const res = await run('create_xlsx', {
      sheets: [{ name: 'Kostnaður', rows: [['Verkþáttur', 'Magn'], ['Steypa', 12]] }],
    });
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.operation).toBe('xlsx.create');
    expect(call?.args.data.sourceDocumentIds).toEqual([]);
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(String(res.content)).toMatch(/Microsoft Excel/);
  });

  it('creates a PowerPoint deck with an authorized image source', async () => {
    workerResult = {
      ...workerResult,
      files: [{ name: 'Kynning.pptx', bytes: 6000, sha256: 'sha', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', base64: 'UEsDBBQ=' }],
      facts: { slideCount: 3, rendering: { engine: 'Microsoft PowerPoint', pageCount: 3 } },
      checks: { opens: true, slideCount: 3, titleTextPresent: true, renderVerified: true },
    };
    const res = await run('create_pptx', {
      slides: [
        { title: 'Staða', bullets: ['Eitt', 'Tvö'] },
        { title: 'Mynd', image: { documentId: IMG_DOC } },
      ],
    });
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.operation).toBe('pptx.create');
    expect(call?.args.data.sourceDocumentIds).toEqual([IMG_DOC]);
    expect(call?.args.data.params.slides[1].image.sourceIndex).toBe(0);
    expect(wasApplied(res.content, res.metadata)).toBe(true);
  });

  it('edits an existing image without modifying the source', async () => {
    workerResult = {
      ...workerResult,
      files: [{ name: 'Merkt.png', bytes: 3000, sha256: 'sha', mime: 'image/png', base64: 'iVBORw0KGgo=' }],
      facts: { width: 640, height: 480, format: 'PNG' },
      checks: { opens: true, sourceUnchanged: true },
    };
    const res = await run('edit_image', {
      sourceDocumentId: IMG_DOC,
      operations: [{ kind: 'resize', width: 640, height: 480 }],
    });
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.operation).toBe('image.edit');
    expect(call?.args.data.sourceDocumentIds).toEqual([IMG_DOC]);
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(String(res.content)).toMatch(/640 × 480 px/);
  });

  it('creates a PDF with no source', async () => {
    const res = await run('create_pdf', {
      title: 'Skýrsla',
      blocks: [{ type: 'paragraph', text: 'Efni' }],
    });
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.operation).toBe('pdf.create');
    expect(call?.args.data.sourceDocumentIds).toEqual([]);
    expect(wasApplied(res.content, res.metadata)).toBe(true);
  });

  it('merges only authorized PDFs and refuses a missing one', async () => {
    workerResult = {
      ...workerResult,
      files: [{ name: 'merged.pdf', bytes: 4000, sha256: 'sha', mime: 'application/pdf', base64: 'JVBERi0xLjQK' }],
      facts: { pageCount: 4, pageSizes: [{ page: 1, width: 595, height: 842 }] },
      checks: { opened: true, pageCount: 4 },
    };
    const res = await run('merge_pdfs', { sourceDocumentIds: [PDF_DOC, DOCX_DOC] });
    // DOCX is not a PDF: the source resolver must refuse before the worker.
    expect(res.metadata?.notApplied).toBe(true);
    expect(workerCalls).toBe(0);
  });

  it('leaves the frozen project untouched', async () => {
    invoke.mockImplementationOnce(async (command: string) => {
      if (command === 'project:get') {
        return { id: P1, name: 'Alpha', lifecycle: 'frozen', status: 'active', metadata: {} };
      }
      return null;
    });
    // The lifecycle check reads the project through its own call.
    invoke.mockImplementation(async (command: string, args: any) => {
      calls.push({ command, args });
      if (command === 'project:get') {
        return { id: P1, name: 'Alpha', lifecycle: 'frozen', status: 'active', metadata: {} };
      }
      if (command === 'project:getLinkedKnowledgeBases') return [{ id: KB, name: 'Files' }];
      if (command === 'knowledgebase:listDocuments') return documents;
      return null;
    });
    const res = await run('create_docx', { blocks: [{ type: 'paragraph', text: 'X' }] });
    expect(res.metadata?.notApplied).toBe(true);
    expect(workerCalls).toBe(0);
  });
});

describe('2026-11-11 — compound file authority and revisions', () => {
  it('authorises export_docx_pdf for a PDF copy whose Word source is only in the quoted filename', () => {
    const message = 'Búðu til PDF-afrit af „Stöðuskýrsla – samantekt.docx“ og vistaðu það í verkefninu.';
    expect(detectFileToolRequests(message).map((request) => request.tool)).toEqual(['export_docx_pdf']);
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
    });
    expect(grants.map((g) => g.family)).toContain('export_docx_pdf');
    expect(grants.map((g) => g.family)).not.toContain('pdf');
    expect(grants.map((g) => g.family)).not.toContain('docx');
  });

  it('executes the PDF copy through the real chat grant resolved from that request', async () => {
    workerResult = {
      ...workerResult,
      files: [{ name: 'Stöðuskýrsla – samantekt.pdf', bytes: 4096, sha256: 'pdfsha', mime: 'application/pdf', base64: 'JVBERi0xLjQK' }],
      facts: { pageCount: 1 },
      checks: { opened: true, textPresent: true },
    };
    const message = 'Búðu til PDF-afrit af „Stöðuskýrsla – samantekt.docx“ og vistaðu það í verkefninu.';
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      establishedProjectContext: { projectId: P1, projectName: 'Alpha' },
    });
    const auth = createChatMutationAuthority({ projectBinding: P1, projectBindingName: 'Alpha', grants });
    const res = await toolExecutor.execute(
      { name: 'export_docx_pdf', args: { sourceDocumentId: DOCX_DOC, outputName: 'Stöðuskýrsla – samantekt.pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.operation).toBe('docx.to_pdf');
    expect(call?.args.data.sourceDocumentIds).toEqual([DOCX_DOC]);
  });

  it('keeps every outstanding file write in the follow-up obligation', () => {
    const message = 'Gerðu Word-skýrslu, PDF afrit og Excel-samantekt og vistaðu í verkefninu.';
    const intent = classifyTurn(message);
    const none = fileFollowUpObligation(message, intent, []);
    expect(none).toContain('create_docx');
    expect(none).toContain('export_docx_pdf');
    expect(none).toContain('create_xlsx');
    const afterWord = fileFollowUpObligation(message, intent, ['create_docx']);
    expect(afterWord).toContain('export_docx_pdf');
    expect(afterWord).toContain('create_xlsx');
    expect(afterWord).not.toContain('`create_docx`');
    expect(fileFollowUpObligation(message, intent, ['create_docx', 'export_docx_pdf', 'create_xlsx'])).toBe('');
  });

  it('adds an explicitly requested frame when the model supplied only text, and passes the request to the worker', async () => {
    workerResult = {
      ok: true,
      files: [{ name: 'Ljósmynd - merkt.png', bytes: 5000, sha256: 'imghash', mime: 'image/png', base64: 'iVBORw0KGgo=' }],
      facts: { width: 800, height: 600, changedPixels: 9856 },
      checks: {
        opens: true,
        sourceUnchanged: true,
        contentChanged: true,
        annotationApplied: true,
        regionVerified: true,
        colorVerified: true,
        frameVerified: true,
      },
      worker: { kind: 'bundled', packaged: true },
    };
    const message =
      'Merktu myndina „Ljósmynd.png“ með rauðum ramma 40 pixlum innan við jaðar hennar og textanum „ATH“ efst í vinstra horni. Vistaðu merktu myndina í verkefninu.';
    const res = await runWithMessage(
      'edit_image',
      {
        sourceDocumentId: IMG_DOC,
        outputName: 'Ljósmynd - merkt.png',
        operations: [{ kind: 'text', x: 10, y: 10, text: 'ATH', color: '#C00000' }],
      },
      message
    );
    const call = calls.find((c) => c.command === 'file_tools_execute');
    const operations = call?.args.data.params.operations as any[];
    expect(operations.some((op) => op.kind === 'frame' && op.inset === 40 && op.color === '#C00000')).toBe(true);
    expect(call?.args.data.params.augmentedRequestedFrame).toBe(true);
    expect(call?.args.data.params.requestedVisual).toMatchObject({ frameInset: 40, noText: false });
    expect(call?.args.data.params.requestedVisual.shapes).toEqual(expect.arrayContaining(['rect', 'text']));
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(String(res.content)).toMatch(/rammi á réttum stað/);
    expect(String(res.content)).toMatch(/sjáanleg breyting/);
  });

  it('does not duplicate a frame the model already supplied', async () => {
    workerResult = {
      ok: true,
      files: [{ name: 'Merkt.png', bytes: 4000, sha256: 'imghash', mime: 'image/png', base64: 'iVBORw0KGgo=' }],
      facts: { width: 800, height: 600, changedPixels: 9856 },
      checks: { opens: true, sourceUnchanged: true, contentChanged: true, frameVerified: true },
      worker: { kind: 'bundled', packaged: true },
    };
    const message = 'Merktu myndina með rauðum ramma 40 pixlum innan við jaðar hennar.';
    await runWithMessage(
      'edit_image',
      {
        sourceDocumentId: IMG_DOC,
        operations: [{ kind: 'frame', inset: 40, color: '#C00000', lineWidth: 4 }],
      },
      message
    );
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect((call?.args.data.params.operations as any[]).filter((op) => op.kind === 'frame')).toHaveLength(1);
    expect(call?.args.data.params.augmentedRequestedFrame).toBeUndefined();
  });

  it('keeps two same-display-name revisions on distinct storage paths and reuses an identical replay', async () => {
    workerResult = {
      ok: true,
      files: [{ name: 'Merkt.png', bytes: 4000, sha256: 'imghash', mime: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUg==' }],
      facts: { width: 800, height: 600, changedPixels: 100 },
      checks: { opens: true, sourceUnchanged: true, contentChanged: true },
      worker: { kind: 'bundled', packaged: true },
    };
    writeNames = ['Merkt.png', 'Merkt (2).png'];

    const first = await run('edit_image', {
      sourceDocumentId: IMG_DOC,
      outputName: 'Merkt.png',
      operations: [{ kind: 'text', x: 10, y: 10, text: 'ATH' }],
    });
    const second = await run('edit_image', {
      sourceDocumentId: IMG_DOC,
      outputName: 'Merkt.png',
      operations: [{ kind: 'frame', inset: 20, color: '#C00000' }],
    });
    expect(wasApplied(first.content, first.metadata)).toBe(true);
    expect(wasApplied(second.content, second.metadata)).toBe(true);
    expect(outputs).toHaveLength(2);
    expect(outputs[0].name).toBe('Merkt.png');
    expect(outputs[1].name).toBe('Merkt.png');
    expect(outputs[0].metadata.libraryPath).not.toBe(outputs[1].metadata.libraryPath);
    expect(outputs[0].metadata.storedFileName).toBe('Merkt.png');
    expect(outputs[1].metadata.storedFileName).toBe('Merkt (2).png');

    const writesBeforeReplay = libraryWrites;
    const addsBeforeReplay = documentAdds;
    const replay = await run('edit_image', {
      sourceDocumentId: IMG_DOC,
      outputName: 'Merkt.png',
      operations: [{ kind: 'frame', inset: 20, color: '#C00000' }],
    });
    expect(libraryWrites).toBe(writesBeforeReplay);
    expect(documentAdds).toBe(addsBeforeReplay);
    expect(replay.metadata?.idempotent).toBe(true);
    expect(String(replay.content)).toMatch(/sama beiðni/);
  });
});

describe('2026-11-11 — a dependent PDF copy is bound to the Word document this turn produced', () => {
  const compound = 'Gerðu Word-samantekt og PDF-afrit af henni og vistaðu í verkefninu.';

  it('blocks the PDF when the Word document was not created in this turn', async () => {
    const res = await runWithContext(
      'export_docx_pdf',
      { sourceDocumentId: DOCX_DOC },
      {
        trustedUserMessage: compound,
        rawUserMessage: compound,
        requestedFileTools: ['create_docx', 'export_docx_pdf'],
        turnFileOutputs: [],
      }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.code).toBe('dependency_blocked');
    expect(res.metadata?.dependencyBlocked).toBe(true);
    // Nothing was exported and no older document was substituted.
    expect(workerCalls).toBe(0);
    expect(outputs).toHaveLength(0);
    expect(String(res.content)).toMatch(/older Word document was not substituted/i);
  });

  it('binds the export to the exact Word document this turn created, ignoring an older source', async () => {
    documents.push({ id: 'created-docx', name: 'Ný skýrsla.docx', knowledgeBaseId: KB });
    workerResult = {
      ok: true,
      files: [{ name: 'Ný skýrsla.pdf', bytes: 2048, sha256: 'pdfsha', mime: 'application/pdf', base64: 'JVBERi0xLjQK' }],
      facts: { pageCount: 1 },
      checks: { rendered: true, nonBlank: true },
      sourceSha256: { 'created-docx': 'sha-new-docx' },
    };
    const res = await runWithContext(
      'export_docx_pdf',
      { sourceDocumentId: DOCX_DOC, outputName: 'Ný skýrsla.pdf' },
      {
        trustedUserMessage: compound,
        rawUserMessage: compound,
        requestedFileTools: ['create_docx', 'export_docx_pdf'],
        turnFileOutputs: [
          { tool: 'create_docx', documentId: 'created-docx', sha256: 'sha-new-docx', name: 'Ný skýrsla.docx' },
        ],
      }
    );
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.operation).toBe('docx.to_pdf');
    expect(call?.args.data.sourceDocumentIds).toEqual(['created-docx']);
    expect(res.metadata?.sourceProvenance).toMatchObject({
      sourceDocumentId: 'created-docx',
      dependencyTool: 'create_docx',
      boundByApp: true,
    });
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    // The relationship is persisted on the FILED document, not only the receipt.
    const filed = outputs.find((row) => row.name === 'Ný skýrsla.pdf');
    expect(filed?.metadata?.sourceProvenance).toMatchObject({
      sourceDocumentId: 'created-docx',
      boundByApp: true,
    });
    expect(filed?.metadata?.sourceSha256).toEqual({ 'created-docx': 'sha-new-docx' });
  });

  it('refuses when the exported PDF does not prove the bound source hash', async () => {
    documents.push({ id: 'created-docx', name: 'Ný skýrsla.docx', knowledgeBaseId: KB });
    workerResult = {
      ok: true,
      files: [{ name: 'Ný skýrsla.pdf', bytes: 2048, sha256: 'pdfsha', mime: 'application/pdf', base64: 'JVBERi0xLjQK' }],
      facts: { pageCount: 1 },
      checks: { rendered: true },
      sourceSha256: { 'created-docx': 'a-different-hash' },
    };
    const res = await runWithContext(
      'export_docx_pdf',
      { outputName: 'Ný skýrsla.pdf' },
      {
        trustedUserMessage: compound,
        rawUserMessage: compound,
        requestedFileTools: ['create_docx', 'export_docx_pdf'],
        turnFileOutputs: [
          { tool: 'create_docx', documentId: 'created-docx', sha256: 'sha-new-docx', name: 'Ný skýrsla.docx' },
        ],
      }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.code).toBe('provenance_mismatch');
    expect(outputs).toHaveLength(0);
  });

  it('still exports an existing Word document when only the PDF copy was requested', async () => {
    workerResult = {
      ok: true,
      files: [{ name: 'Stöðuskýrsla.pdf', bytes: 2048, sha256: 'pdfsha', mime: 'application/pdf', base64: 'JVBERi0xLjQK' }],
      facts: { pageCount: 1 },
      checks: { rendered: true },
    };
    const message = 'Búðu til PDF-afrit af „Stöðuskýrsla – samantekt.docx“ og vistaðu það í verkefninu.';
    const res = await runWithMessage(
      'export_docx_pdf',
      { sourceDocumentId: DOCX_DOC, outputName: 'Stöðuskýrsla.pdf' },
      message
    );
    const call = calls.find((c) => c.command === 'file_tools_execute');
    expect(call?.args.data.sourceDocumentIds).toEqual([DOCX_DOC]);
    expect(wasApplied(res.content, res.metadata)).toBe(true);
  });
});

describe('2026-11-11 — the app-owned file-operation manifest', () => {
  it('separates completed, failed and pending outputs and preserves the successful files', () => {
    const message = 'Gerðu Word-skýrslu, PDF afrit og Excel-samantekt og vistaðu í verkefninu.';
    const requests = detectFileToolRequests(message);
    const manifest = buildFileOperationManifest(requests, [
      {
        name: 'create_docx',
        resultMetadata: {
          documentId: 'doc-word',
          documentIds: ['doc-word'],
          outputName: 'Staða.docx',
          outputNames: ['Staða.docx'],
          storedFileNames: ['Staða.docx'],
          workProductId: 'wp-1',
          workProductRevision: 1,
        },
        resultContent: 'Búið til "Staða.docx". Staðfest: opnast.',
      },
      {
        name: 'export_docx_pdf',
        resultMetadata: { notApplied: true, isError: true },
        resultContent: 'The source document was not found. Nothing was changed.',
      },
    ]);
    expect(manifest.completed.map((entry) => entry.tool)).toEqual(['create_docx']);
    expect(manifest.failed.map((entry) => entry.tool)).toEqual(['export_docx_pdf']);
    expect(manifest.pending.map((entry) => entry.tool)).toEqual(['create_xlsx']);
    expect(manifest.blocked).toHaveLength(0);
    expect(manifest.artifacts).toEqual([
      { tool: 'create_docx', documentId: 'doc-word', workProductId: 'wp-1', revision: 1 },
    ]);
    const notice = describeIncompleteFileOperations(manifest, 'en');
    expect(notice).toMatch(/export_docx_pdf: failed/);
    expect(notice).toMatch(/create_xlsx: not run/);
    expect(notice).toMatch(/The files that did succeed are saved: Staða\.docx/);
    expect(notice).not.toMatch(/Everything|all requested files were completed/i);
  });

  it('says nothing when every requested output completed', () => {
    const requests = detectFileToolRequests('Gerðu Word-skýrslu og vistaðu í verkefninu.');
    const manifest = buildFileOperationManifest(requests, [
      {
        name: 'create_docx',
        resultMetadata: {
          documentId: 'doc-word',
          documentIds: ['doc-word'],
          outputNames: ['Staða.docx'],
        },
        resultContent: 'Búið til.',
      },
    ]);
    expect(manifest.failed).toHaveLength(0);
    expect(manifest.pending).toHaveLength(0);
    expect(manifest.blocked).toHaveLength(0);
    expect(describeIncompleteFileOperations(manifest, 'en')).toBe('');
  });

  it('marks a dependent PDF as BLOCKED (not completed) when its Word source was never produced', () => {
    const requests = detectFileToolRequests(
      'Gerðu Word-skýrslu, PDF afrit og Excel-samantekt og vistaðu í verkefninu.'
    );
    const manifest = buildFileOperationManifest(requests, [], {
      export_docx_pdf: 'the Word report it must copy was not created in this turn',
    });
    expect(manifest.blocked.map((entry) => entry.tool)).toEqual(['export_docx_pdf']);
    expect(manifest.pending.map((entry) => entry.tool)).toEqual(
      expect.arrayContaining(['create_docx', 'create_xlsx'])
    );
    const notice = describeIncompleteFileOperations(manifest, 'en');
    expect(notice).toMatch(/export_docx_pdf: blocked until its required earlier step completes/);
    expect(notice).not.toMatch(/export_docx_pdf: (completed|failed)/);
  });

  it('names the worker cause for a refused dependent export', () => {
    const requests = detectFileToolRequests(
      'Gerðu Word-skýrslu, PDF afrit og Excel-samantekt og vistaðu í verkefninu.'
    );
    const manifest = buildFileOperationManifest(requests, [
      {
        name: 'create_docx',
        resultMetadata: { documentIds: ['doc-word'], outputNames: ['Staða.docx'] },
        resultContent: 'Búið til.',
      },
      {
        name: 'export_docx_pdf',
        resultMetadata: {
          notApplied: true,
          code: 'render_unavailable',
          error: 'Office rendering exceeded 2s and was stopped; the generated file was kept.',
        },
      },
      {
        name: 'create_xlsx',
        resultMetadata: { documentIds: ['doc-xlsx'], outputNames: ['Staða.xlsx'] },
        resultContent: 'Búið til.',
      },
    ]);
    expect(manifest.failed.map((entry) => entry.tool)).toEqual(['export_docx_pdf']);
    expect(manifest.failed[0]?.reason).toMatch(/Office rendering exceeded 2s/);
  });

  it('reports an uncalculated but valid workbook without calling it invalid', () => {
    const facts = describeFileFacts(
      'xlsx',
      {
        verificationLevel: 'structurally_verified',
        recalculation: { state: 'render_timeout', engine: 'Microsoft Excel' },
      },
      { opens: true, formulasValid: true, recalculated: false }
    );
    expect(facts).toMatch(/formúlur vistaðar/);
    expect(facts).toMatch(/Excel endurreikningur ekki staðfestur/);
    expect(facts).not.toMatch(/ógilt: endurreiknað/);
  });

  it('reports an unrendered but structurally verified DOCX without calling it visually verified', () => {
    const facts = describeFileFacts(
      'docx',
      { pageCount: 1, verificationLevel: 'structurally_verified' },
      { opens: true, textPresent: true, renderVerified: false }
    );
    expect(facts).toMatch(/skrá og efni staðfest/);
    expect(facts).toMatch(/sjónræn frágangur ekki staðfestur/);
    expect(facts).not.toMatch(/frágangur staðfestur skoðaður/);
    expect(facts).not.toMatch(/ógilt: frágangur/);
  });
});
