/**
 * PHASE A F6 â€” the shared Notebook document-context contract.
 *
 * These are DIRECT tests of the functions both surfaces run:
 *   - `buildNotebookDocumentContext` (selected-vs-library, budgets, generated
 *     classification, load failures);
 *   - `buildNotebookTurnPrompt` (intent routing, scoped RAG, app help, cloud /
 *     local prompts, visual evidence, force-cloud);
 *   - `buildLocalMapReduceDocumentPrompt` (staged extraction, budgets,
 *     unreadable documents, cancellation).
 *
 * They also pin the production LEGACY panel's delegation: the extraction
 * helpers must live in ONE module and the panel must call them, never keep a
 * second copy.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeBaseDocument } from '@/shared/types';

const state = vi.hoisted(() => ({
  fetched: new Map<string, string | null>(),
  ragCalls: [] as any[],
  ragContext: '',
  ragDocumentNames: [] as string[],
  ollamaPrompts: [] as string[],
  ollamaReplies: [] as string[],
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string, args?: any) => {
      if (command === 'knowledgebase:getDocumentContent') {
        return state.fetched.has(String(args?.docId))
          ? { content: state.fetched.get(String(args?.docId)) }
          : { content: '' };
      }
      return null;
    }),
  },
}));

vi.mock('../lib/ragService', () => ({
  ragService: {
    isRAGEnabled: () => true,
    query: vi.fn(async (request: any) => {
      state.ragCalls.push(request);
      return state.ragContext
        ? {
            success: true,
            context: {
              contextText: state.ragContext,
              documentNames: state.ragDocumentNames,
            },
          }
        : { success: false };
    }),
    detectRAGQuery: () => false,
  },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    async *streamChatResponse(messages: Array<{ content: string }>) {
      const prompt = messages[0]?.content ?? '';
      state.ollamaPrompts.push(prompt);
      const reply = state.ollamaReplies.shift() ?? '<RESULT>SUMMARY</RESULT>';
      yield reply;
    },
  },
}));

import {
  buildLocalMapReduceDocumentPrompt,
  buildNotebookCloudDocumentPrompt,
  buildNotebookDocumentAnalysisPrompt,
  buildNotebookDocumentContext,
  buildNotebookTurnPrompt,
  classifyNotebookQueryIntent,
  extractNotebookDocumentReferences,
} from '../lib/notebookDocumentContext';

function doc(
  id: string,
  name: string,
  content: string,
  extra: Partial<KnowledgeBaseDocument> = {}
): KnowledgeBaseDocument {
  return { id, name, type: 'pdf', content, ...extra } as KnowledgeBaseDocument;
}

beforeEach(() => {
  state.fetched.clear();
  state.ragCalls.length = 0;
  state.ragContext = '';
  state.ragDocumentNames = [];
  state.ollamaPrompts.length = 0;
  state.ollamaReplies.length = 0;
});

describe('F6 â€” buildNotebookDocumentContext', () => {
  it('selected documents win over the whole library', async () => {
    const selected = doc('s1', 'Selected Source', 'Selected body sentence, with punctuation. '.repeat(20));
    const context = await buildNotebookDocumentContext({
      query: 'summarize',
      documents: [doc('l1', 'Library Only', 'Library body sentence, with punctuation. '.repeat(20)), selected],
      selectedDocuments: [selected],
    });

    expect(context).toContain('[DOCUMENT: Selected Source]');
    expect(context).toContain('Selected body sentence');
    expect(context).not.toContain('Library Only');
    expect(context).not.toContain('Library body sentence');
  });

  it('uses the whole library when nothing is selected', async () => {
    const context = await buildNotebookDocumentContext({
      query: 'summarize',
      documents: [doc('l1', 'Library One', 'FIRST LIBRARY BODY '.repeat(10)), doc('l2', 'Library Two', 'SECOND LIBRARY BODY '.repeat(10))],
      selectedDocuments: [],
    });
    expect(context).toContain('[DOCUMENT: Library One]');
    expect(context).toContain('[DOCUMENT: Library Two]');
  });

  it('continues to classify a trusted generated document before rendering it', async () => {
    const digest = doc('d1', 'Project Digest', 'DIGEST CONTENT '.repeat(10), {
      metadata: { isDigest: true },
    } as any);
    const context = await buildNotebookDocumentContext({
      query: 'summarize',
      documents: [digest],
      selectedDocuments: [digest],
    });
    expect(context).toContain('[DOCUMENT: Project Digest]');
    expect(context).toContain('[model-generated]');
  });

  it('does not mark an ordinary document as generated', async () => {
    const source = doc('s1', 'Source PDF', 'PLAIN SOURCE '.repeat(10));
    const context = await buildNotebookDocumentContext({
      query: 'summarize',
      documents: [source],
      selectedDocuments: [source],
    });
    expect(context).toContain('[DOCUMENT: Source PDF]');
    expect(context).not.toContain('[model-generated]');
  });

  it('reports an empty library and unreadable documents honestly', async () => {
    expect(
      await buildNotebookDocumentContext({ query: 'summarize', documents: [], selectedDocuments: [] })
    ).toContain('No documents found');

    expect(
      await buildNotebookDocumentContext({
        query: 'summarize',
        documents: [doc('u1', 'Unreadable', 'short')],
        selectedDocuments: [],
      })
    ).toContain('content could not be extracted');
  });

  it('honours the per-document budget and marks truncation', async () => {
    const long = 'Body sentence, with punctuation and detail. '.repeat(300);
    const context = await buildNotebookDocumentContext({
      query: 'summarize this document', // synthesis → full budget
      documents: [doc('long', 'Long Doc', long)],
      selectedDocuments: [],
    });
    // single-document budget is 7000 chars
    expect(context.length).toBeLessThan(9000);
    expect(context).toContain('...[content truncated — document continues]');
  });

  it('uses keyword windowing for a specific query', async () => {
    const paragraphs = [
      'Heading paragraph.',
      ...Array.from({ length: 300 }, (_, i) => `Unrelated paragraph number ${i}, with filler detail.`),
      'The target paragraph mentions concrete reinforcement in the lift pit.',
      ...Array.from({ length: 300 }, (_, i) => `Filler paragraph number ${i}, with filler detail.`),
    ];
    const long = paragraphs.join('\n\n');
    const context = await buildNotebookDocumentContext({
      query: 'What does the document say about reinforcement?',
      documents: [doc('long', 'Long Doc', long)],
      selectedDocuments: [],
    });
    expect(context).toContain('concrete reinforcement in the lift pit');
    expect(context).toContain('extracted relevant sections');
    expect(context).not.toContain('Unrelated paragraph number 20');
  });

  it('reports a generated reference only when the answer names it', () => {
    const documents = [doc('a', 'Alpha Drawing', ''), doc('b', 'Bravo Report', '')];
    expect(extractNotebookDocumentReferences('See Alpha Drawing for details.', documents)).toEqual([
      'Alpha Drawing',
    ]);
    expect(extractNotebookDocumentReferences('No source named here.', documents)).toEqual([]);
  });
});

describe('F6 â€” buildNotebookTurnPrompt', () => {
  it('classifies intent with the same rules the legacy panel used', () => {
    expect(classifyNotebookQueryIntent('Summarize this', true)).toBe('doc_analysis');
    expect(classifyNotebookQueryIntent('What is the date?', true)).toBe('source_grounded');
    expect(classifyNotebookQueryIntent('Summarize this', false)).toBe('plain_chat');
  });

  it('a project-level question reads every project-linked Notebook by default', async () => {
    state.ragContext = 'RAG PASSAGE ABOUT THE PROJECT';
    state.ragDocumentNames = ['Fundargerð 007', 'Verkefnalýsing rev B'];
    const result = await buildNotebookTurnPrompt({
      query: 'What is the current status?',
      knowledgeBaseId: 'kb-1',
      projectId: 'project-a',
      documents: [],
      selectedDocuments: [],
      sourceScope: 'project',
      isLocalMode: false,
    });

    expect(state.ragCalls).toHaveLength(1);
    expect(state.ragCalls[0]).toMatchObject({
      projectId: 'project-a',
      maxResults: 4,
      maxChars: 3000,
    });
    // No explicit kbIds: the canonical link table resolves every linked folder,
    // not only the Notebook that happens to be open.
    expect(state.ragCalls[0].kbIds).toBeUndefined();
    expect(result.intent).toBe('plain_chat');
    expect(result.prompt).toContain('RAG PASSAGE ABOUT THE PROJECT');
    expect(result.prompt).toContain('[RETRIEVED CONTEXT');
    // The owning document names cross the folder boundary, so the answer can
    // cite a document that is not in the open folder.
    expect(result.retrievedDocumentNames).toEqual([
      'Fundargerð 007',
      'Verkefnalýsing rev B',
    ]);
  });

  it('citations can name a document from another linked Notebook folder', () => {
    // Only the answer text and the retrieved owning names are inputs; the open
    // folder's own document list is not the citation boundary.
    const cited = extractNotebookDocumentReferences(
      'Samkvæmt Verkefnalýsing rev B er steypan C30/37, en Fundargerð 007 segir annað.',
      [
        { name: 'Steypuskjal í opnu möppunni' },
        { name: 'Fundargerð 007' },
        { name: 'Verkefnalýsing rev B' },
      ]
    );
    expect(cited).toEqual(['Fundargerð 007', 'Verkefnalýsing rev B']);
    // A retrieved name the answer did NOT mention is not a citation.
    const notMentioned = extractNotebookDocumentReferences('Aðeins Fundargerð 007.', [
      { name: 'Fundargerð 007' },
      { name: 'Verkefnalýsing rev B' },
    ]);
    expect(notMentioned).toEqual(['Fundargerð 007']);
  });

  it('the folder scope reads ONLY the open Notebook', async () => {
    state.ragContext = 'FOLDER-ONLY PASSAGE';
    await buildNotebookTurnPrompt({
      query: 'What is the current status?',
      knowledgeBaseId: 'kb-1',
      projectId: 'project-a',
      documents: [],
      selectedDocuments: [],
      sourceScope: 'folder',
      isLocalMode: false,
    });

    expect(state.ragCalls).toHaveLength(1);
    expect(state.ragCalls[0]).toMatchObject({
      kbIds: ['kb-1'],
      projectId: 'project-a',
    });
  });

  it('a project-scope turn ignores a leftover checked document', async () => {
    state.ragContext = 'PROJECT-WIDE PASSAGE';
    const checked = doc('checked', 'Checked Document', 'CHECKED BODY '.repeat(20));
    await buildNotebookTurnPrompt({
      query: 'What is the current project status?',
      knowledgeBaseId: 'kb-1',
      projectId: 'project-a',
      documents: [checked],
      selectedDocuments: [checked],
      sourceScope: 'project',
      isLocalMode: false,
    });

    expect(state.ragCalls).toHaveLength(1);
    expect(state.ragCalls[0].kbIds).toBeUndefined();
    expect(state.ragCalls[0].projectId).toBe('project-a');
  });

  it('the documents scope still uses ONLY the checked documents', async () => {
    const checked = doc(
      'checked',
      'Checked Document',
      'Checked body sentence, with punctuation. '.repeat(20)
    );
    const result = await buildNotebookTurnPrompt({
      query: 'Analyze this document',
      knowledgeBaseId: 'kb-1',
      projectId: 'project-a',
      documents: [checked],
      selectedDocuments: [checked],
      sourceScope: 'documents',
      isLocalMode: false,
    });

    expect(result.intent).toBe('doc_analysis');
    expect(result.prompt).toContain('[DOCUMENT: Checked Document]');
    expect(state.ragCalls).toHaveLength(0);
  });

  it('serves app help without a RAG read', async () => {
    const result = await buildNotebookTurnPrompt({
      query: 'How do I upload documents?',
      knowledgeBaseId: 'kb-1',
      documents: [],
      selectedDocuments: [],
      isLocalMode: false,
    });
    expect(result.prompt).toContain('[APP HELP');
    expect(result.prompt).toContain('Question: How do I upload documents?');
    expect(state.ragCalls).toHaveLength(0);
  });

  it('builds a LOCAL single-document analysis prompt and reports load failure', async () => {
    const source = doc('d1', 'Floor Plan', 'Plan content sentence, with punctuation. '.repeat(30));
    const ok = await buildNotebookTurnPrompt({
      query: 'Analyze this document',
      knowledgeBaseId: 'kb-1',
      documents: [source],
      selectedDocuments: [source],
      isLocalMode: true,
    });
    expect(ok.intent).toBe('doc_analysis');
    expect(ok.prompt).toContain('[DOCUMENT ANALYSIS MODE]');
    expect(ok.prompt).toContain('[DOCUMENT: Floor Plan]');
    expect(ok.prompt).toContain('<RESULT>');
    expect(ok.agentConversationId).toMatch(/^doc_analysis_/);

    const failed = await buildNotebookTurnPrompt({
      query: 'Analyze this document',
      knowledgeBaseId: 'kb-1',
      documents: [doc('empty', 'Empty', '')],
      selectedDocuments: [doc('empty', 'Empty', '')],
      isLocalMode: true,
    });
    expect(failed.prompt).toBe('');
    expect(failed.loadFailure).toContain('Document content could not be loaded');
  });

  it('builds a CLOUD analysis prompt that routes the answer to Results', async () => {
    const source = doc('d1', 'Floor Plan', 'Plan content sentence, with punctuation. '.repeat(30));
    const result = await buildNotebookTurnPrompt({
      query: 'Compare this with the specification',
      knowledgeBaseId: 'kb-1',
      documents: [source],
      selectedDocuments: [source],
      isLocalMode: false,
    });
    expect(result.forceCloud).toBe(true);
    expect(result.prompt).toContain('show_result');
    expect(result.prompt).toContain('[DOCUMENT: Floor Plan]');
  });

  it('runs the local map-reduce for two or more selected documents', async () => {
    state.ollamaReplies.push('<RESULT>First summary</RESULT>', '<RESULT>Second summary</RESULT>');
    const documents = [
      doc('d1', 'Doc One', 'DOC ONE CONTENT '.repeat(40)),
      doc('d2', 'Doc Two', 'DOC TWO CONTENT '.repeat(40)),
    ];
    const stages: string[] = [];
    const result = await buildNotebookTurnPrompt({
      query: 'Summarize these documents',
      knowledgeBaseId: 'kb-1',
      documents,
      selectedDocuments: documents,
      isLocalMode: true,
      onStage: (stage) => stages.push(stage.stage),
    });

    expect(state.ollamaPrompts).toHaveLength(2);
    expect(stages).toEqual(['extracting', 'extracting', 'synthesizing']);
    expect(result.prompt).toContain('Synthesize the document extractions');
    expect(result.prompt).toContain('First summary');
    expect(result.prompt).toContain('Second summary');
    expect(result.agentConversationId).toMatch(/^doc_analysis_/);
  });

  it('appends the visual evidence contract only for a visual source', async () => {
    const image = doc('i1', 'Site Photo', 'IMAGE CONTENT '.repeat(20), {
      type: 'image/jpeg',
    });
    const visual = await buildNotebookTurnPrompt({
      query: 'Analyze this photo',
      knowledgeBaseId: 'kb-1',
      documents: [image],
      selectedDocuments: [image],
      isLocalMode: false,
    });
    expect(visual.prompt).toContain('# VISUAL EVIDENCE DISCIPLINE');

    const text = doc('t1', 'Text Doc', 'TEXT CONTENT '.repeat(20));
    const plain = await buildNotebookTurnPrompt({
      query: 'Analyze this document',
      knowledgeBaseId: 'kb-1',
      documents: [text],
      selectedDocuments: [text],
      isLocalMode: false,
    });
    expect(plain.prompt).not.toContain('# VISUAL EVIDENCE DISCIPLINE');
  });

  it('keeps the shared prompt shapes intact', () => {
    const analysis = buildNotebookDocumentAnalysisPrompt({
      query: 'What changed?',
      documentNames: 'Doc One',
      documentContext: '[DOCUMENT: Doc One]\nbody',
    });
    expect(analysis).toContain('[DOCUMENT ANALYSIS MODE]');
    expect(analysis).toContain('User question: What changed?');
    expect(analysis).toContain('<RESULT>');

    const cloud = buildNotebookCloudDocumentPrompt({
      query: 'What changed?',
      documentNames: 'Doc One',
      documentCount: 1,
      documentContext: '[DOCUMENT: Doc One]\nbody',
    });
    expect(cloud).toContain('show_result');
    expect(cloud).toContain('Doc One');
  });
});

describe('F6 â€” buildLocalMapReduceDocumentPrompt', () => {
  it('summarises each document, reports progress and builds the synthesis prompt', async () => {
    state.ollamaReplies.push('<RESULT>Alpha extraction</RESULT>', '<RESULT>Bravo extraction</RESULT>');
    const documents = [
      doc('a', 'Alpha', 'ALPHA CONTENT '.repeat(40)),
      doc('b', 'Bravo', 'BRAVO CONTENT '.repeat(40)),
    ];
    const progress: Array<{ stage: string; index?: number; name?: string }> = [];
    const prompt = await buildLocalMapReduceDocumentPrompt({
      query: 'Summarize',
      selectedDocuments: documents,
      onStage: (stage) => progress.push(stage),
    });

    expect(progress).toEqual([
      { stage: 'extracting', index: 1, total: 2, name: 'Alpha' },
      { stage: 'extracting', index: 2, total: 2, name: 'Bravo' },
      { stage: 'synthesizing', docCount: 2 },
    ]);
    expect(prompt).toContain('Synthesize the document extractions');
    expect(prompt).toContain('[DOCUMENT: Alpha]');
    expect(prompt).toContain('Alpha extraction');
    expect(prompt).toContain('Bravo extraction');
    expect(prompt).toContain('### 1. Key Updates');
    expect(prompt).toContain('### 5. Next Meeting Agenda');
    expect(prompt).toContain('OUTPUT FORMAT (CRITICAL)');
  });

  it('reports unreadable documents instead of inventing a summary', async () => {
    const prompt = await buildLocalMapReduceDocumentPrompt({
      query: 'Summarize',
      selectedDocuments: [doc('x', 'Unreadable', '')],
    });
    expect(state.ollamaPrompts).toHaveLength(0);
    expect(prompt).toContain('(Content could not be extracted)');
  });

  it('stops the map stage when the turn is no longer current', async () => {
    state.ollamaReplies.push('<RESULT>Should not be used</RESULT>');
    const prompt = await buildLocalMapReduceDocumentPrompt({
      query: 'Summarize',
      selectedDocuments: [
        doc('a', 'Alpha', 'ALPHA '.repeat(20)),
        doc('b', 'Bravo', 'BRAVO '.repeat(20)),
      ],
      isStillCurrent: () => false,
    });
    expect(state.ollamaPrompts).toHaveLength(0);
    expect(prompt).toContain('You have structured extractions from 2 documents');
  });
});

describe('F6 â€” the production legacy panel delegates to the shared functions', () => {
  const panel = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'components', 'notebook', 'EnhancedChatPanel.tsx'),
    'utf8'
  );

  it('imports and calls the ONE shared document-context module', () => {
    expect(panel).toContain('from \'../../lib/notebookDocumentContext\'');
    expect(panel).toContain('buildNotebookDocumentContext(');
    expect(panel).toContain('buildLocalMapReduceDocumentPrompt(');
    expect(panel).toContain('classifyNotebookQueryIntent(');
  });

  it('no longer carries a second copy of the extraction helpers', () => {
    expect(panel).not.toContain('function renderClassifiedDocHeader(');
    expect(panel).not.toContain('const classifyQueryIntent = (');
    expect(panel).not.toContain('const extractRelevantContext = (');
  });
});
