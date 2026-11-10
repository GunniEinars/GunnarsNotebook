/**
 * Notebook document-context helpers shared by the existing Notebook panel and
 * the unified ATLAS surface.
 *
 * These functions were extracted verbatim from `EnhancedChatPanel` so the two
 * surfaces cannot drift into two different ideas of what "analyse the selected
 * documents" means. They keep the existing behaviour exactly:
 *   - structural `[DOCUMENT: name]` headers, with generated-document
 *     classification;
 *   - synthesis-vs-specific query budgeting and keyword windowing;
 *   - the local 4B staged map-reduce for 2+ documents;
 *   - the app-help / RAG fallback when no analysis is requested.
 *
 * Nothing here is a conversation controller: no message state, no persistence.
 */

import type { KnowledgeBaseDocument } from '@/shared/types';
import { MODELS } from './models';
import { tauriAdapter } from './tauriAdapter';
import { ollamaService } from './ollamaService';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { ragService } from './ragService';
import { getHelpByKeyword } from './appHelp';
import {
  resolveNotebookSourceScope,
  type NotebookSourceScope,
} from './notebookSourceScope';
import {
  classifyProjectDocument,
  isTrustedGeneratedProjectDoc,
  type GeneratedDocLineage,
} from './evidence/generatedProjectDocs';
import { renderSemanticTokens } from './evidence/vocabulary';
import { hasVisualSource, VISUAL_EVIDENCE_DISCIPLINE } from './vision/evidenceDiscipline';

export type NotebookQueryIntent = 'plain_chat' | 'source_grounded' | 'doc_analysis';

const ANALYSIS_KEYWORDS = [
  'analyze',
  'analyse',
  'analysis',
  'extract',
  'extraction',
  'summarize',
  'summary',
  'summarise',
  'compare',
  'comparison',
  'differences',
  'diff',
  'what changed',
  'changes between',
  'key facts',
  'key decisions',
  'action items',
  'deadlines',
  'extract tasks',
  'extract dates',
  'extract owners',
  'review document',
  'review the',
  'reviewing',
  'risks',
  'issues',
  'blockers',
  'meeting minutes',
  'decisions made',
];

/** The same intent classifier the Notebook panel has always used. */
export function classifyNotebookQueryIntent(
  query: string,
  hasSelectedDocuments: boolean
): NotebookQueryIntent {
  const lower = query.toLowerCase().trim();
  if (ANALYSIS_KEYWORDS.some((keyword) => lower.includes(keyword)) && hasSelectedDocuments) {
    return 'doc_analysis';
  }
  if (hasSelectedDocuments) return 'source_grounded';
  return 'plain_chat';
}

export function isNotebookSynthesisQuery(query: string): boolean {
  const lower = query.toLowerCase();
  return (
    lower.includes('summarize') ||
    lower.includes('summarise') ||
    lower.includes('summary') ||
    lower.includes('compare') ||
    lower.includes('comparison') ||
    lower.includes('differences') ||
    lower.includes('analyze') ||
    lower.includes('analyse') ||
    lower.includes('analysis') ||
    lower.includes('extract all') ||
    lower.includes('extract tasks') ||
    lower.includes('action items') ||
    lower.includes('meeting minutes') ||
    lower.includes('key decisions') ||
    lower.includes('key facts') ||
    lower.includes('what happened') ||
    lower.includes('overview') ||
    lower.includes('review document')
  );
}

/**
 * STAGE 6 (Phase 6) — the header a selected document gets in the model prompt.
 *
 * A trusted generated document (Digest / PROJECT_STATE) is CLASSIFIED BEFORE
 * rendering: it carries the Stage-5 semantic tokens plus `[model-generated]`, so
 * the model can never mistake a projection for project evidence. Any other
 * document keeps its plain `[DOCUMENT: name]` header unchanged.
 */
export function renderClassifiedDocHeader(
  doc: KnowledgeBaseDocument,
  lineage: GeneratedDocLineage
): string {
  const classification = classifyProjectDocument(doc, lineage);
  if (!classification.modelGenerated) return `[DOCUMENT: ${doc.name}]`;
  const semantics = renderSemanticTokens({
    sourceClass: classification.sourceClass,
    epistemic: classification.epistemic,
    evidenceBasis: classification.evidenceBasis,
    currentness: classification.currentness,
  });
  return `[DOCUMENT: ${doc.name}]${semantics}[model-generated]`;
}

/**
 * Keyword windowing: for specific queries, extract only paragraphs containing
 * query terms. Returns up to `maxChars` of relevant context, or null if no
 * keywords match (fall back to truncation).
 */
export function extractRelevantNotebookContext(
  text: string,
  query: string,
  maxChars: number
): string | null {
  const queryWords = query
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(
      (word) =>
        word.length > 3 &&
        ![
          'what',
          'when',
          'where',
          'which',
          'that',
          'this',
          'with',
          'from',
          'have',
          'does',
          'will',
          'about',
        ].includes(word)
    );
  if (queryWords.length === 0) return null;

  const paragraphs = text.split(/\n{2,}/).filter((paragraph) => paragraph.trim().length > 20);
  const matched: string[] = [];
  let total = 0;

  for (const paragraph of paragraphs) {
    const lower = paragraph.toLowerCase();
    if (queryWords.some((word) => lower.includes(word))) {
      const chunk = paragraph.trim();
      if (total + chunk.length > maxChars) break;
      matched.push(chunk);
      total += chunk.length;
    }
  }

  if (matched.length === 0) return null;
  // Always include first paragraph (usually title/header) if not already matched.
  const firstParagraph = paragraphs[0]?.trim() || '';
  if (firstParagraph && !matched.includes(firstParagraph)) {
    matched.unshift(firstParagraph);
  }
  return matched.join('\n\n');
}

/**
 * Build document context using the Ref-Tree system (extracted unchanged from
 * `EnhancedChatPanel`). Selected documents win; otherwise the whole library.
 */
export async function buildNotebookDocumentContext(params: {
  query: string;
  documents: KnowledgeBaseDocument[];
  selectedDocuments?: KnowledgeBaseDocument[];
  onLoadingContent?: () => void;
}): Promise<string> {
  const { query, documents } = params;
  const selectedDocuments = params.selectedDocuments ?? [];
  const docsToUse = selectedDocuments.length > 0 ? selectedDocuments : documents;

  if (docsToUse.length === 0) {
    return 'No documents found in the current library. Please upload some documents to analyze.';
  }

  const validDocs = docsToUse.filter((doc) => {
    const content = doc.content?.trim() || '';
    // Skip empty, too-short, or base64-binary content
    return content.length >= 30 && !/^[A-Za-z0-9+/=\s]{200,}$/.test(content.substring(0, 300));
  });

  if (validDocs.length === 0) {
    return 'Documents are present but content could not be extracted (PDFs may need OCR processing).';
  }

  params.onLoadingContent?.();

  const numDocs = validDocs.length;
  const PER_DOC_CHARS =
    numDocs === 1
      ? MODELS.NOTEBOOK.perDocChars.single
      : numDocs === 2
        ? MODELS.NOTEBOOK.perDocChars.two
        : MODELS.NOTEBOOK.perDocChars.many;

  const synthesis = isNotebookSynthesisQuery(query);
  const lineage: GeneratedDocLineage = {
    sources: documents
      .filter((doc) => !isTrustedGeneratedProjectDoc(doc))
      .map((doc) => {
        const meta = (doc.metadata ?? {}) as Record<string, unknown>;
        return {
          id: String(doc.id),
          revision: typeof meta.revision === 'string' ? meta.revision : null,
          updatedAt: Number(doc.updatedAt ?? 0) || null,
        };
      }),
  };

  const parts: string[] = [];
  for (const doc of validDocs) {
    let raw = (doc.content || '').trim();
    // For asset-pipeline PDFs, doc.content is empty — fetch from chunks via IPC.
    if (raw.length < 30) {
      try {
        const fetched = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', {
          docId: doc.id,
        });
        if (fetched?.content && fetched.content.trim().length >= 30) {
          raw = fetched.content.trim();
        }
      } catch {
        // ignored — the document will be reported as unreadable below
      }
    }
    if (raw.length < 30) continue;

    let excerpt: string;
    if (!synthesis && raw.length > PER_DOC_CHARS) {
      const windowed = extractRelevantNotebookContext(raw, query, PER_DOC_CHARS);
      if (windowed && windowed.length >= 100) {
        excerpt = windowed + '\n...[extracted relevant sections — full document available]';
      } else {
        excerpt =
          raw.substring(0, PER_DOC_CHARS) + '\n...[content truncated — document continues]';
      }
    } else {
      excerpt =
        raw.length > PER_DOC_CHARS
          ? raw.substring(0, PER_DOC_CHARS) + '\n...[content truncated — document continues]'
          : raw;
    }
    parts.push(`${renderClassifiedDocHeader(doc, lineage)}\n${excerpt}`);
  }

  if (parts.length === 0) {
    return 'Documents are present but content could not be extracted (PDFs may need more time to process).';
  }
  return parts.join('\n\n---\n\n');
}

/** Single / cloud document-analysis prompt (same text as the existing panel). */
export function buildNotebookDocumentAnalysisPrompt(params: {
  query: string;
  documentNames: string;
  documentContext: string;
}): string {
  const isComplexAnalysis =
    params.query.toLowerCase().includes('meeting') ||
    params.query.toLowerCase().includes('analyze') ||
    params.query.toLowerCase().includes('summary');

  const analysisInstructions = isComplexAnalysis
    ? [
        `Analyze the document and extract:`,
        `1. Key topic and purpose`,
        `2. Main findings, decisions, or facts`,
        `3. Any action items, deadlines, or owners mentioned`,
        `4. A brief summary of the overall content`,
        `Be thorough but concise. Use the document's language.`,
      ].join('\n')
    : `Answer the user's question using ONLY information from the documents. Cite the document name for each claim.`;

  return `[DOCUMENT ANALYSIS MODE]
Analyze the document content below.

Documents: ${params.documentNames}

${params.documentContext}

---

User question: ${params.query}

${analysisInstructions}

OUTPUT FORMAT (CRITICAL): Wrap your ENTIRE analysis in these XML tags:
<RESULT>
[your full markdown analysis here]
</RESULT>
Do NOT use action blocks or tool calls. Use ONLY the <RESULT> XML tags above.`;
}

/** Cloud multi/single-document prompt: asks the model to deliver via Results. */
export function buildNotebookCloudDocumentPrompt(params: {
  query: string;
  documentNames: string;
  documentCount: number;
  documentContext: string;
}): string {
  return `[DOCUMENT ANALYSIS MODE]
Documents provided (${params.documentCount}): ${params.documentNames}
Each block below is prefixed with [DOCUMENT: <name>].

---
${params.documentContext}
---

User question: ${params.query}

Produce a thorough, source-grounded analysis, then call show_result with the complete Markdown output.`;
}

export interface NotebookAnalysisStage {
  stage: 'extracting' | 'synthesizing';
  index?: number;
  total?: number;
  name?: string;
  docCount?: number;
}

/**
 * Local 4B staged map-reduce for 2+ documents (extracted unchanged).
 *
 * Stage 1 summarises each document individually with a small prompt; Stage 2
 * synthesises the summaries. Returns the full prompt the controller should run.
 */
export async function buildLocalMapReduceDocumentPrompt(params: {
  query: string;
  selectedDocuments: KnowledgeBaseDocument[];
  signal?: AbortSignal;
  isStillCurrent?: () => boolean;
  onStage?: (stage: NotebookAnalysisStage) => void;
}): Promise<string> {
  const { query, selectedDocuments, signal } = params;
  const numDocs = selectedDocuments.length;
  const perDocBudget = MODELS.NOTEBOOK.perDocChars.two;
  const summaries: { name: string; summary: string }[] = [];

  const detectPromptLanguage = (q: string): string => {
    // Icelandic characters: þ, ð, æ, á, é, í, ó, ú, ý
    if (/[þðæáéíóúýÞÐÆÁÉÍÓÚÝ]/.test(q)) return 'Icelandic';
    return 'match documents';
  };
  const outputLanguage = detectPromptLanguage(query);

  for (let i = 0; i < selectedDocuments.length; i += 1) {
    if (signal?.aborted) break;
    if (params.isStillCurrent && !params.isStillCurrent()) break;

    const doc = selectedDocuments[i];
    params.onStage?.({
      stage: 'extracting',
      index: i + 1,
      total: numDocs,
      name: doc.name,
    });

    let raw = (doc.content || '').trim();
    if (raw.length < 30 && doc.id) {
      try {
        const fetched = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', {
          docId: doc.id,
        });
        if (fetched?.content && fetched.content.trim().length >= 30) {
          raw = fetched.content.trim();
        }
      } catch {
        // ignored — the document will be reported as unreadable below
      }
    }

    if (raw.length < 30) {
      summaries.push({ name: doc.name, summary: '(Content could not be extracted)' });
      continue;
    }

    const excerpt =
      raw.length > perDocBudget ? raw.substring(0, perDocBudget) + '\n...[truncated]' : raw;

    const summaryPrompt = `[DOCUMENT ANALYSIS MODE]
You MUST extract information from this document using the EXACT structure below. Fill in each section. If a section has no relevant content, write "None identified."

IMPORTANT RULES:
- Do NOT repeat the same point in multiple sections. Each point goes in exactly ONE section.
- Be FACTUAL — only extract what is explicitly stated. Do not infer or add information.
- Keep each bullet point to ONE sentence maximum.
- Status values: ✅ Done | 🔄 In Progress | ⏳ Open | 🚫 Blocked

Document: ${doc.name}

${excerpt}

---

Extract using this EXACT structure (keep each section brief):

## Topic
[1 sentence: what is this document about?]

## Key Decisions
[List up to 5 decisions made. One per line. Include responsible person if mentioned.]

## Action Items
[List tasks with owners and deadlines if mentioned. One per line. Mark status with ✅/🔄/⏳/🚫 icons.]

## Status Updates
[List key progress items or blockers. One per line. Mark status with ✅/🔄/⏳/🚫 icons.]

## Open Issues
[List unresolved questions or risks. One per line.]

LANGUAGE RULE: Write your output in the SAME LANGUAGE as the document content above. If the document is in Icelandic, write in Icelandic. If English, write in English.

<RESULT>
[your structured extraction here]
</RESULT>`;

    try {
      const summaryResult = await ollamaService.streamChatResponse(
        [{ role: 'user', content: summaryPrompt }],
        // Same model selection the existing Notebook panel used for the map stage.
        useAiSettingsStore.getState().foregroundModel || MODELS.foreground,
        signal,
        1500,
        MODELS.NOTEBOOK.ttfFloorMs,
        undefined
      );

      let summaryText = '';
      for await (const token of summaryResult) {
        if (token === '__TTF_EXCEEDED__') break;
        summaryText += token;
      }

      const resultMatch = summaryText.match(/<RESULT>([\s\S]*?)<\/RESULT>/);
      const cleanSummary = resultMatch
        ? resultMatch[1].trim()
        : summaryText.replace(/<RESULT>|<\/RESULT>/g, '').trim();

      summaries.push({
        name: doc.name,
        summary:
          cleanSummary ||
          '(Model produced empty summary — document may be too large for local analysis)',
      });
    } catch (err: any) {
      console.error(`[Notebook] Per-doc summary failed for ${doc.name}:`, err);
      summaries.push({
        name: doc.name,
        summary: `(Error summarizing: ${err?.message || 'unknown'})`,
      });
    }
  }

  params.onStage?.({ stage: 'synthesizing', docCount: summaries.length });

  const summariesText = summaries
    .map((summary) => `[DOCUMENT: ${summary.name}]\n${summary.summary}`)
    .join('\n\n---\n\n');

  const docListForPrompt = summaries.map((summary) => `"${summary.name}"`).join(', ');
  const perDocSectionHeaders = summaries
    .map((summary) => `- **${summary.name}**: (3 key updates max)`)
    .join('\n');

  const synthesisInstructions: string = [
    `You have structured extractions from ${numDocs} documents: ${docListForPrompt}.`,
    ``,
    `CRITICAL RULES:`,
    `1. You MUST cover ALL ${numDocs} documents. Do NOT skip any document.`,
    `2. In the "Key Updates" section, list EACH document separately with its name as a subheading.`,
    `3. Do NOT merge information from different documents into one bullet — keep them attributed.`,
    `4. In the Status Summary table, include rows from ALL documents.`,
    `5. If the same topic appears in multiple documents, note it in both places AND add a cross-reference row.`,
    `6. Do NOT repeat the same point multiple times. Say it ONCE, attribute it correctly.`,
    `7. Status values MUST be one of: ✅ Done | 🔄 In Progress | ⏳ Open | 🚫 Blocked`,
    `   - ✅ Done = completed, finished, approved, closed`,
    `   - 🔄 In Progress = actively being worked on, pending review, under discussion`,
    `   - ⏳ Open = not yet started, waiting for input, scheduled but not begun`,
    `   - 🚫 Blocked = stuck, delayed, waiting on external dependency, overdue without action`,
    `   NEVER use ❌ for a status unless something was explicitly cancelled or rejected.`,
    ``,
    `Required sections:`,
    ``,
    `### 1. Key Updates`,
    perDocSectionHeaders,
    ``,
    `### 2. Status Summary`,
    `| Topic | Status | Next Step |`,
    `|-------|--------|-----------|`,
    `(Include at least one row per document. Use the 4 status icons above.)`,
    ``,
    `### 3. Critical Open Items (max 5)`,
    `(What's blocking progress, what needs immediate attention)`,
    ``,
    `### 4. Progression & Changes`,
    `(If these documents cover the same project/topic over time, note what CHANGED between them: new decisions, resolved items, escalated issues. If unrelated, skip this section.)`,
    ``,
    `### 5. Next Meeting Agenda`,
    `(3-5 discussion topics, 2-3 questions to answer)`,
    ``,
    `LANGUAGE: ${outputLanguage === 'match documents' ? 'Write in the SAME LANGUAGE as the document content. If documents are in Icelandic, write in Icelandic. If English, write in English.' : 'Write your output in ' + outputLanguage + '.'}`,
    `Keep it concise — executives should be able to read this in 2 minutes.`,
  ].join('\n');

  const docNames = selectedDocuments.map((doc) => doc.name).join(', ');

  return `[DOCUMENT ANALYSIS MODE]
Synthesize the document extractions below into a unified analysis.

Documents: ${docNames}

${summariesText}

---

User question: ${query}

${synthesisInstructions}

OUTPUT FORMAT (CRITICAL): Wrap your ENTIRE analysis in these XML tags:
<RESULT>
[your full markdown analysis here]
</RESULT>
Do NOT use action blocks or tool calls. Use ONLY the <RESULT> XML tags above.`;
}

/**
 * No-analysis prompt: app help first, then RAG context scoped to the open
 * knowledge base. Preserves the existing Notebook behaviour, including the
 * deliberate absence of ambient PROJECT_STATE injection.
 */
export async function buildNotebookRetrievedPrompt(params: {
  query: string;
  /**
   * Explicit folder ids. `undefined` means the retrieval resolves every
   * Notebook linked to `projectId` — the project-level default.
   */
  kbIds?: string[];
  projectId?: string;
  onLookingUpHelp?: () => void;
}): Promise<{ prompt: string; documentNames: string[] }> {
  const { query, kbIds, projectId } = params;
  const helpTopic = getHelpByKeyword(query.trim());
  if (helpTopic) {
    params.onLookingUpHelp?.();
    return {
      prompt: `[APP HELP - reference for this answer]\n${helpTopic.title}\n${helpTopic.content}\n\nSteps: ${helpTopic.steps?.join(' | ') || 'N/A'}\n\nQuestion: ${query.trim()}`,
      documentNames: [],
    };
  }

  let ragContext = '';
  let documentNames: string[] = [];
  try {
    if (ragService.isRAGEnabled() || projectId || (kbIds?.length ?? 0) > 0) {
      const ragResponse = await ragService.query({
        query: query.trim(),
        kbIds,
        projectId,
        maxResults: 4,
        maxChars: 3000,
      });
      if (ragResponse.success && ragResponse.context?.contextText) {
        ragContext = ragResponse.context.contextText;
        documentNames = ragResponse.context.documentNames ?? [];
      }
    }
  } catch (error) {
    console.warn('[Notebook] RAG query failed, falling back:', error);
  }

  if (ragContext) {
    return {
      prompt: `[RETRIEVED CONTEXT — relevant passages from your knowledge bases]\n${ragContext}\n\n---\n\nBased on the above context (if relevant) and your general knowledge, answer:\n\n${query.trim()}`,
      documentNames,
    };
  }

  // STAGE 6 (Phase 6): NO raw ambient PROJECT_STATE injection. Generated digest
  // documents reach a model only through a classified, explicitly-scoped path.
  return { prompt: query.trim(), documentNames: [] };
}

/** Document names mentioned in an answer, for citation badges. */
export function extractNotebookDocumentReferences(
  content: string,
  documents: Array<Pick<KnowledgeBaseDocument, 'name'>>
): string[] {
  const references: string[] = [];
  const lowerContent = content.toLowerCase();
  for (const doc of documents) {
    const name = doc.name.toLowerCase();
    if (name && lowerContent.includes(name)) references.push(doc.name);
  }
  return references.filter(Boolean);
}

/**
 * Render the inline numbered markers the Notebook surface has always shown
 * (`Document Name[^1]`) from the SAME references the reference block lists.
 *
 * Presentation only: a name is marked because it is in this answer's own
 * `documentReferences`, which the controller derives from the sources the turn
 * was built from. It never adds a citation to a document the answer did not
 * mention, and it changes no text other than appending the marker.
 *
 * Shared by the legacy panel and the unified ATLAS surface so the two cannot
 * drift into different citation behaviour.
 */
export function formatDocumentCitations(content: string, references: string[]): string {
  let formattedContent = content;
  const citationMap = new Map<string, number>();

  references.forEach((ref, index) => {
    citationMap.set(ref.toLowerCase(), index + 1);
  });

  references.forEach((ref) => {
    const citationNumber = citationMap.get(ref.toLowerCase());
    if (!citationNumber) return;
    const regex = new RegExp(`\\b${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    formattedContent = formattedContent.replace(regex, (match) => {
      return `${match}[^${citationNumber}]`;
    });
  });

  return formattedContent;
}

/**
 * Source-grounded cloud turns append the selected documents directly (the
 * existing Notebook behaviour), truncated per document.
 */
async function buildSourceGroundedDocumentContext(params: {
  query: string;
  selectedDocuments: KnowledgeBaseDocument[];
  documentCount: number;
}): Promise<string> {
  const perDocChars =
    params.documentCount === 1
      ? MODELS.NOTEBOOK.perDocChars.single
      : params.documentCount === 2
        ? MODELS.NOTEBOOK.perDocChars.two
        : MODELS.NOTEBOOK.perDocChars.many;

  const docParts: string[] = [];
  for (const doc of params.selectedDocuments) {
    let raw = (doc.content || '').trim();
    if (raw.length < 30 && doc.id) {
      try {
        const fetched = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', {
          docId: doc.id,
        });
        if (fetched?.content && fetched.content.trim().length >= 30) {
          raw = fetched.content.trim();
        }
      } catch {
        // ignored — the document is simply not included
      }
    }
    if (raw.length < 30) continue;
    const truncated =
      raw.length > perDocChars
        ? raw.substring(0, perDocChars) + '\n...[content truncated]'
        : raw;
    docParts.push(`[DOCUMENT: ${doc.name}]\n${truncated}`);
  }
  return docParts.join('\n\n---\n\n');
}

export type NotebookTurnPromptStage =
  | NotebookAnalysisStage
  | { stage: 'loading-content' }
  | { stage: 'looking-up-help' };

export interface NotebookTurnPromptResult {
  prompt: string;
  intent: NotebookQueryIntent;
  forceCloud: boolean;
  documentsSelected: boolean;
  /** Ephemeral model conversation for a stateless document analysis. */
  agentConversationId?: string;
  /**
   * A LOCAL analysis whose selected documents could not be read. The existing
   * panel reports this instead of sending an empty context to the 4B; the
   * unified surface does the same.
   */
  loadFailure?: string;
  /**
   * The owning DOCUMENT names a project-scoped retrieval actually read. They
   * may span several linked Notebook folders, so the answer can cite a document
   * that is not in the open folder without inventing one.
   */
  retrievedDocumentNames?: string[];
}

/**
 * Build ONE Notebook turn's model prompt, preserving the existing panel's
 * routing exactly:
 *   - doc analysis: local map-reduce for 2+ docs, otherwise document context;
 *   - source-grounded / plain chat: app help, then scoped RAG;
 *   - cloud/hybrid analysis and source-grounded turns force cloud;
 *   - visual sources carry the same evidence discipline.
 *
 * The display conversation is always the caller's stable Notebook id. Only the
 * MODEL conversation may be ephemeral for a document analysis.
 */
export async function buildNotebookTurnPrompt(params: {
  query: string;
  knowledgeBaseId?: string;
  projectId?: string;
  documents: KnowledgeBaseDocument[];
  selectedDocuments: KnowledgeBaseDocument[];
  /**
   * What the user chose to let this turn read. Omitted preserves the legacy
   * behaviour: checked documents win, otherwise the open folder. A Notebook
   * surface always passes the resolved scope, so "all project documents"
   * cannot silently read one folder.
   */
  sourceScope?: NotebookSourceScope;
  isLocalMode: boolean;
  forceCloudOverride?: boolean;
  signal?: AbortSignal;
  onStage?: (stage: NotebookTurnPromptStage) => void;
}): Promise<NotebookTurnPromptResult> {
  const query = params.query.trim();
  const sourceResolution = resolveNotebookSourceScope({
    scope: params.sourceScope,
    knowledgeBaseId: params.knowledgeBaseId,
    projectId: params.projectId,
    selectedDocumentIds: params.selectedDocuments.map((doc) => doc.id),
  });
  /**
   * A checked document narrows the turn ONLY in the `documents` scope. A
   * project-level question must not be narrowed by a checkbox left over from
   * an earlier question — the visible scope and the retrieval scope agree.
   */
  const selectedDocuments =
    sourceResolution.scope === 'documents'
      ? params.selectedDocuments
      : [];
  const hasSelectedDocuments = selectedDocuments.length > 0;
  const intent = classifyNotebookQueryIntent(query, hasSelectedDocuments);
  const documentNames = selectedDocuments.map((doc) => doc.name).join(', ');
  let prompt = query;
  let retrievedDocumentNames: string[] = [];

  if (intent === 'doc_analysis') {
    if (params.isLocalMode && selectedDocuments.length >= 2) {
      prompt = await buildLocalMapReduceDocumentPrompt({
        query,
        selectedDocuments,
        signal: params.signal,
        onStage: (stage) => params.onStage?.(stage),
      });
    } else {
      const documentContext = await buildNotebookDocumentContext({
        query,
        documents: params.documents,
        selectedDocuments,
        onLoadingContent: () => params.onStage?.({ stage: 'loading-content' }),
      });
      const isFailedLoad =
        documentContext.includes('content could not be extracted') ||
        documentContext.includes('No documents found') ||
        documentContext.trim().length < 50;
      if (params.isLocalMode && isFailedLoad) {
        return {
          prompt: '',
          intent,
          forceCloud: false,
          documentsSelected: hasSelectedDocuments,
          retrievedDocumentNames: [],
          loadFailure: documentContext.includes('No documents found')
            ? 'No documents found in the library. Please upload documents first.'
            : 'Document content could not be loaded. The PDFs may still be processing — please wait a moment and try again, or check that Ollama is running (needed for document indexing).',
        };
      }
      prompt = params.isLocalMode
        ? buildNotebookDocumentAnalysisPrompt({
            query,
            documentNames,
            documentContext,
          })
        : buildNotebookCloudDocumentPrompt({
            query,
            documentNames,
            documentCount: selectedDocuments.length,
            documentContext,
          });
    }
  } else {
    // Project scope deliberately passes NO kbIds: `resolveKbScope` then asks
    // the canonical link table for every Notebook linked to the project. The
    // folder scope passes exactly the open folder.
    const retrieved = await buildNotebookRetrievedPrompt({
      query,
      kbIds: sourceResolution.scope === 'folder' ? sourceResolution.kbIds : undefined,
      projectId: sourceResolution.projectId,
      onLookingUpHelp: () => params.onStage?.({ stage: 'looking-up-help' }),
    });
    prompt = retrieved.prompt;
    retrievedDocumentNames = retrieved.documentNames;
  }

  const forceCloud =
    !!params.forceCloudOverride ||
    (!params.isLocalMode && (intent === 'doc_analysis' || intent === 'source_grounded'));

  if (hasSelectedDocuments && intent === 'source_grounded' && forceCloud) {
    const documentContext = await buildSourceGroundedDocumentContext({
      query,
      selectedDocuments,
      documentCount: selectedDocuments.length,
    });
    if (documentContext) {
      prompt = `${documentContext}\n\n---\n\nUser request: ${prompt}`;
    }
  }

  // Visual sources carry their own evidence contract. Appended once, for every
  // analysis branch, only when a selected source is actually visual.
  if (hasSelectedDocuments && hasVisualSource(selectedDocuments) && intent !== 'plain_chat') {
    prompt += `\n\n${VISUAL_EVIDENCE_DISCIPLINE}`;
  }

  return {
    prompt,
    intent,
    forceCloud,
    documentsSelected: hasSelectedDocuments,
    agentConversationId: intent === 'doc_analysis' ? `doc_analysis_${Date.now()}` : undefined,
    retrievedDocumentNames,
  };
}
