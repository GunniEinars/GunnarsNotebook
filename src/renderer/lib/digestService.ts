/**
 * DigestService — Knowledge Compaction Pipeline
 *
 * Turns N raw source documents into:
 *   1. A structured project digest (saved as a KB document)
 *   2. A rolling PROJECT_STATE.md (≤1200 chars — always in chat context)
 *
 * Flow:
 *   fetchDocumentTexts() → buildDigestPrompt() → streamChatResponse()
 *   → saveDigest() → extractProjectState() → saveProjectState()
 *   → optionally archiveDocuments()
 */

import { ollamaService } from './ollamaService';
import { providerUsesCloud } from './aiRouting';
import { MODELS } from './models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { isAnyCloudConfigured } from './cloudProviderFactory';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from './featureCloudConsent';
import type { TurnCloudAuthorization } from './cloudConsent';
import type { KnowledgeBaseDocument } from '@/shared/types';
import { tauriAdapter } from './tauriAdapter';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { formatDate } from './dateFormat';
import { computeSourceFingerprint, type GeneratedDocSourceDoc } from './evidence/generatedProjectDocs';

// ── Constants ─────────────────────────────────────────────────────────────────

/** Max chars to include from each document to stay within model context */
const MAX_CHARS_PER_DOC = 3000;
/** Threshold: show KBLoadIndicator warning */
const LOAD_MEDIUM_THRESHOLD = 5;
const LOAD_HIGH_THRESHOLD = 10;
/** Threshold: show "Create Digest" button */
const DIGEST_SUGGEST_THRESHOLD = 4;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface KBLoadInfo {
  totalDocs: number;
  activeDocs: number;        // non-archived, non-project-state
  digestDocs: number;        // digest documents count
  hasProjectState: boolean;
  projectStateId?: string;
  projectStateContent?: string;
  estimatedTokens: number;
  loadLevel: 'low' | 'medium' | 'high';
  staleness: number;         // active docs added after the last digest
  lastDigestDate?: Date;
  shouldSuggestDigest: boolean;
}

export interface DigestOptions {
  title?: string;
  kbName?: string;
  /** Called with step description and 0-100 progress */
  onProgress?: (step: string, pct: number) => void;
  /** Called for each streamed token during generation */
  onToken?: (token: string) => void;
  signal?: AbortSignal;
  /** `interactive` only from a UI surface; headless fails closed without a grant. */
  surface?: 'interactive' | 'headless';
  /** The project the knowledge base belongs to, when the caller knows it. */
  projectId?: string | null;
  projectName?: string;
  /** A live cloud authorization from an enclosing turn. */
  authorization?: TurnCloudAuthorization | null;
}

export interface DigestResult {
  document: KnowledgeBaseDocument;
  content: string;
  projectStateUpdated: boolean;
}

interface DocText {
  id: string;
  name: string;
  text: string;
}

// ── Prompt builder ────────────────────────────────────────────────────────────

function buildDigestPrompt(docs: DocText[], kbName: string): string {
  const docList = docs.map(d => `- ${d.name}`).join('\n');
  const docContent = docs
    .map(d => `[DOC: ${d.name}]\n${d.text}${d.text.length >= MAX_CHARS_PER_DOC ? '\n[... truncated — full text in source ...]' : ''}`)
    .join('\n\n---\n\n');

  return `${buildAtlasAgentPrompt('You are producing a structured project digest from source documents.')}

Synthesize the following ${docs.length} document(s) from "${kbName}" into a structured project digest.

RULES:
- Every claim must cite its source: (Source: DocumentName)
- Be specific and factual — do not infer or invent information
- If a section has no relevant content, write "None identified"
- Respond in the same language as the documents

---

## Overview
[2-3 sentence executive summary of what these documents collectively cover]

## Key Decisions
- [Decision made] (Source: DocumentName)

## Action Items
- [ ] [Action] — Owner: [person if named] — Due: [date if stated] (Source: DocumentName)

## Risks & Issues
- [Risk or concern] (Source: DocumentName)

## Timeline
- [Date or period]: [Event] (Source: DocumentName)

## Open Questions
- [Unresolved issue or gap] (Source: DocumentName)

## Key Entities
People: [names] | Systems: [tools/systems mentioned] | Projects: [project references]

## Potential Gaps
[What might be missing or unclear in these documents]

## Sources Included (${docs.length} documents)
${docList}

---

DOCUMENTS TO ANALYZE:

${docContent}`;
}

// ── Section extractor (for PROJECT_STATE) ────────────────────────────────────

function extractSection(markdown: string, sectionName: string, maxChars = 600): string {
  const regex = new RegExp(`##\\s+${sectionName}\\s*\\n([\\s\\S]*?)(?=\\n##|$)`, 'i');
  const match = markdown.match(regex);
  if (!match) return 'None identified';
  return match[1].trim().substring(0, maxChars);
}

function buildProjectStateContent(kbName: string, digestContent: string, sourceCount: number, previousState?: string): string {
  // Budgets sized so the full document lands within the 1200-char injection window.
  // Order: Overview → Phase History → Action Items → Risks (most important first).
  const overview = extractSection(digestContent, 'Overview', 250);
  const actions  = extractSection(digestContent, 'Action Items', 350);
  const risks    = extractSection(digestContent, 'Risks & Issues', 150);
  const date     = formatDate(Date.now());

  // Build rolling phase history — carry forward up to 3 one-line phase summaries
  let phaseHistoryBlock = '';
  if (previousState) {
    const prevOverview = extractSection(previousState, 'Current Overview', 80)
      .replace(/\n+/g, ' ').trim();
    const prevDate = (previousState.match(/_Last updated:\s*([^·]+)/) ?? [])[1]?.trim() ?? 'Prior phase';
    const newEntry = `- ${prevDate}: ${prevOverview}`;

    const existingHistory = extractSection(previousState, 'Phase History', 400);
    const priorLines = existingHistory !== 'None identified'
      ? existingHistory.split('\n').filter(l => l.startsWith('- '))
      : [];
    const allEntries = [...priorLines, newEntry].slice(-3);
    phaseHistoryBlock = `\n## Phase History\n${allEntries.join('\n')}\n`;
  }

  return `# Project State — ${kbName}
_Last updated: ${date} · Based on ${sourceCount} source document(s)_

## Current Overview
${overview}
${phaseHistoryBlock}
## Open Action Items
${actions}

## Risks
${risks}`.trim();
}

// ── Source lineage ────────────────────────────────────────────────────────────

/**
 * STAGE 6 (Phase 6) — the trusted lineage token a source document exposes. The
 * fingerprint is a CHANGE detector for read-time currentness, never a timestamp
 * ranking: NEWEST != CURRENT.
 */
function sourceRevisionToken(doc: KnowledgeBaseDocument): GeneratedDocSourceDoc {
  const meta = (doc.metadata ?? {}) as Record<string, unknown>;
  const revision =
    typeof meta.revision === 'string' && meta.revision.trim() ? meta.revision.trim() : null;
  return {
    id: String(doc.id),
    revision,
    updatedAt: Number(doc.updatedAt ?? 0) || null,
  };
}

// ── DigestService ─────────────────────────────────────────────────────────────

class DigestService {

  /** Compute KB load statistics from the document list */
  getKBLoadInfo(docs: KnowledgeBaseDocument[]): KBLoadInfo {
    const isArchived = (d: KnowledgeBaseDocument) => !!(d.metadata as any)?.isArchived;
    const isDigest = (d: KnowledgeBaseDocument) => !!(d.metadata as any)?.isDigest;
    const isProjectState = (d: KnowledgeBaseDocument) =>
      !!(d.metadata as any)?.isProjectState || d.type === 'project_state';

    const projectStateDoc = docs.find(isProjectState);
    const activeDocs = docs.filter(d => !isArchived(d) && !isDigest(d) && !isProjectState(d));
    const digestDocs = docs.filter(isDigest);

    // Estimate tokens: ~250 tokens per KB of text
    const totalChars = activeDocs.reduce((sum, d) => sum + (d.content?.length || 0), 0);
    const estimatedTokens = Math.round(totalChars / 4);

    const loadLevel: 'low' | 'medium' | 'high' =
      activeDocs.length >= LOAD_HIGH_THRESHOLD ? 'high' :
        activeDocs.length >= LOAD_MEDIUM_THRESHOLD ? 'medium' : 'low';

    // Staleness: active docs added after the most recent digest
    let staleness = 0;
    let lastDigestDate: Date | undefined;
    if (digestDocs.length > 0) {
      const latestDigest = digestDocs.reduce((a, b) =>
        new Date(a.updatedAt).getTime() > new Date(b.updatedAt).getTime() ? a : b
      );
      lastDigestDate = new Date(latestDigest.updatedAt || latestDigest.createdAt);
      const lastDigestTs = lastDigestDate!.getTime();
      staleness = activeDocs.filter(d => new Date(d.createdAt).getTime() > lastDigestTs).length;
    } else {
      staleness = activeDocs.length;
    }

    return {
      totalDocs: docs.length,
      activeDocs: activeDocs.length,
      digestDocs: digestDocs.length,
      hasProjectState: !!projectStateDoc,
      projectStateId: projectStateDoc?.id,
      projectStateContent: projectStateDoc?.content,
      estimatedTokens,
      loadLevel,
      staleness,
      lastDigestDate,
      shouldSuggestDigest: activeDocs.length >= DIGEST_SUGGEST_THRESHOLD,
    };
  }

  /** Fetch full text for each document via IPC */
  async fetchDocumentTexts(docIds: string[]): Promise<DocText[]> {
    const results: DocText[] = [];
    for (const id of docIds) {
      try {
        const result = await tauriAdapter.invoke('knowledgebase:getDocumentContent', { docId: id }) as any;
        if (result?.content) {
          results.push({
            id,
            name: result.name || 'Untitled',
            text: result.content.substring(0, MAX_CHARS_PER_DOC),
          });
        }
      } catch (e) {
        console.warn(`[DigestService] Failed to fetch text for doc ${id}:`, e);
      }
    }
    return results;
  }

  /** Generate a digest from selected documents, streaming tokens to onToken callback */
  async generateDigest(
    kbId: string,
    docIds: string[],
    docs: KnowledgeBaseDocument[],
    options: DigestOptions = {}
  ): Promise<DigestResult> {
    const { onProgress, onToken, signal, kbName = 'Knowledge Base' } = options;

    // Step 1 — Fetch source texts
    onProgress?.('Fetching document content...', 10);
    const docTexts = await this.fetchDocumentTexts(docIds);
    if (docTexts.length === 0) {
      throw new Error('No document content could be retrieved');
    }

    // Step 2 — Build prompt
    onProgress?.('Building analysis prompt...', 20);
    const prompt = buildDigestPrompt(docTexts, kbName);

    // Step 3 — Stream AI response
    onProgress?.('Generating digest...', 30);

    // Get AI provider setting and route accordingly
    const { aiProvider, foregroundModel } = useAiSettingsStore.getState();
    const localModel = foregroundModel || MODELS.foreground;
    const useCloud = providerUsesCloud(aiProvider) && isAnyCloudConfigured();

    console.log(`[DigestService] Routing: provider=${aiProvider} useCloud=${useCloud} localModel=${localModel}`);

    let fullContent = '';
    const messages = [
      {
        role: 'system',
        content: buildAtlasAgentPrompt(
          'You are producing a project digest. Be thorough, precise, and always cite sources.'
        ),
      },
      { role: 'user', content: prompt },
    ];

    try {
      if (useCloud) {
        // Use cloud service, but only under the ONE consent authority (P1-02).
        const gate = await authorizeFeatureCloudDispatch({
          feature: 'digest',
          subjectId: kbId,
          projectId: options.projectId ?? null,
          projectName: options.projectName,
          surface: options.surface ?? 'headless',
          content: prompt,
          payload: messages.map((m) => ({ role: m.role, content: m.content })),
          documentIds: docIds,
          documentNames: docs.map((d) => String((d as any)?.title ?? (d as any)?.name ?? d?.id ?? '')),
          signal,
          authorization: options.authorization,
        });
        if (!gate.allowed) throw new Error(gate.notice);
        const cloudService = featureCloudService(gate);
        console.log(`[DigestService] Using cloud: ${cloudService.getProviderName()}`);
        const stream = cloudService.streamChat(messages, { maxTokens: 4096 });
        for await (const chunk of stream) {
          if (signal?.aborted) throw new Error('Aborted');
          fullContent += chunk;
          onToken?.(chunk);
        }
      } else {
        // Use local Ollama
        console.log(`[DigestService] Using local: ${localModel}`);
        const stream = ollamaService.streamChatResponse(messages, localModel, signal, 4096);
        for await (const token of stream) {
          if (signal?.aborted) throw new Error('Aborted');
          fullContent += token;
          onToken?.(token);
        }
      }
    } catch (e: any) {
      if (e?.message === 'Aborted' || signal?.aborted) {
        throw new Error('Generation cancelled');
      }
      throw e;
    }

    if (!fullContent.trim()) {
      throw new Error('AI returned empty response');
    }

    // Step 4 — Save digest document
    onProgress?.('Saving digest...', 85);
    const dateStr = formatDate(Date.now());
    const titleStr = options.title || `${kbName} Digest — ${dateStr}`;

    // Stage 6: record trusted source lineage so read-time currentness can be
    // derived later — never a timestamp, an actual fingerprint of the sources.
    const digestFingerprint = computeSourceFingerprint(
      docs.filter((d) => docIds.includes(String(d.id))).map(sourceRevisionToken)
    );

    const savedDoc = await tauriAdapter.invoke('knowledgebase:addDocument', {
      data: {
        knowledgeBaseId: kbId,
        name: titleStr,
        content: fullContent,
        type: 'text/markdown',
        metadata: {
          isDigest: true,
          sourceDocIds: docIds,
          sourceFingerprint: digestFingerprint,
          sourceCount: docTexts.length,
          generatedAt: Date.now(),
        },
      },
    }) as KnowledgeBaseDocument;

    // Step 5 — Update PROJECT_STATE
    onProgress?.('Updating project memory...', 93);
    let projectStateUpdated = false;
    try {
      await this.updateProjectState(kbId, kbName, fullContent, docTexts.length, docs, docIds, digestFingerprint);
      projectStateUpdated = true;
    } catch (e) {
      console.warn('[DigestService] PROJECT_STATE update failed (non-fatal):', e);
    }

    onProgress?.('Done', 100);
    return { document: savedDoc, content: fullContent, projectStateUpdated };
  }

  /** Create or update the rolling PROJECT_STATE doc for this KB */
  async updateProjectState(
    kbId: string,
    kbName: string,
    digestContent: string,
    sourceCount: number,
    existingDocs: KnowledgeBaseDocument[],
    sourceDocIds: string[] = [],
    sourceFingerprint: string = ''
  ): Promise<void> {
    const isProjectState = (d: KnowledgeBaseDocument) =>
      !!(d.metadata as any)?.isProjectState || d.type === 'project_state';

    const existing = existingDocs.find(isProjectState);
    const stateContent = buildProjectStateContent(kbName, digestContent, sourceCount, existing?.content);

    // Stage 6: PROJECT_STATE is derived from the SAME digest, so it carries the
    // digest's trusted lineage (source ids + fingerprint) rather than dropping
    // it. This is the provenance read-time currentness needs; it is NOT a new
    // store and NOT speculative.
    const lineageMetadata = {
      sourceDocIds,
      sourceFingerprint,
    };

    if (existing) {
      await tauriAdapter.invoke('knowledgebase:updateDocument', {
        id: existing.id,
        data: {
          content: stateContent,
          metadata: { isProjectState: true, lastUpdated: Date.now(), ...lineageMetadata },
        },
      });
    } else {
      await tauriAdapter.invoke('knowledgebase:addDocument', {
        data: {
          knowledgeBaseId: kbId,
          name: 'Project State',
          content: stateContent,
          type: 'project_state',
          metadata: { isProjectState: true, lastUpdated: Date.now(), ...lineageMetadata },
        },
      });
    }
  }

  /** Mark documents as archived (sets metadata.isArchived = true) */
  async archiveDocuments(docs: KnowledgeBaseDocument[]): Promise<void> {
    for (const doc of docs) {
      try {
        const currentMeta = (doc.metadata as any) || {};
        await tauriAdapter.invoke('knowledgebase:updateDocument', {
          id: doc.id,
          data: {
            content: doc.content || '',
            metadata: { ...currentMeta, isArchived: true, archivedAt: Date.now() },
          },
        });
      } catch (e) {
        console.warn(`[DigestService] Failed to archive doc ${doc.id}:`, e);
      }
    }
  }

  /** Unarchive a document */
  async unarchiveDocument(doc: KnowledgeBaseDocument): Promise<void> {
    const currentMeta = (doc.metadata as any) || {};
    const { isArchived: _removed, archivedAt: _removed2, ...cleanMeta } = currentMeta;
    await tauriAdapter.invoke('knowledgebase:updateDocument', {
      id: doc.id,
      data: {
        content: doc.content || '',
        metadata: cleanMeta,
      },
    });
  }

  /**
   * Raw PROJECT_STATE text extractor (first 1200 chars), UNCLASSIFIED.
   *
   * STAGE 6 (Phase 6): this is NOT a prompt-injection helper. Raw PROJECT_STATE
   * must never be injected as ambient context — it is model narrative, and only
   * reaches a model through a classified, explicitly-scoped retrieval path. If a
   * caller needs the text, it MUST classify it first (see
   * `evidence/generatedProjectDocs.ts`) and label it model-generated.
   */
  getProjectStateContent(docs: KnowledgeBaseDocument[]): string | null {
    const isProjectState = (d: KnowledgeBaseDocument) =>
      !!(d.metadata as any)?.isProjectState || d.type === 'project_state';
    const stateDoc = docs.find(isProjectState);
    if (!stateDoc?.content?.trim()) return null;
    // Limit to 1200 chars for chat context efficiency
    return stateDoc.content.substring(0, 1200);
  }
}

export const digestService = new DigestService();



