/**
 * RAG Service — Phase 6A: Backend-First Architecture
 *
 * Retrieval-Augmented Generation service for semantic search and context retrieval.
 * Orchestrates backend (SQLite chunk_embeddings) and frontend (in-memory vectorStore) search.
 *
 * SEARCH PRIORITY (Phase 6A):
 *   0. Resolve the allowed KNOWLEDGE-BASE SCOPE structurally (Stage 6 / kbScope.ts)
 *   1. Backend semantic search (chunk_embeddings via IPC) — for the resolved scope
 *   2. Frontend vector store as a fallback — only for an explicitly scoped query
 *
 * Stage 6 adds the scope step in front of everything: a foreign project's
 * knowledge base is never a candidate, because it is never in the resolved
 * scope. See `kbScope.ts`.
 *
 * Backend is the single source of truth for semantic search because:
 *   - It persists across app restarts (no re-indexing needed)
 *   - It handles incremental embedding updates (Phase 6B)
 *   - It provides consistent results from any chat context
 */

import { vectorStore, SearchResult } from './vectorStore';
import { documentIndexer, IndexedDocument } from './documentIndexer';
import { tokenManager } from './tokenManager';
import { ollamaService } from './ollamaService';
import { tauriAdapter } from './tauriAdapter';
import { resolveKbScope } from './kbScope';
import {
  lineageFromDocuments,
  renderRetrievedDocumentProvenance,
  resolveRetrievedDocument,
  UNRESOLVED_RETRIEVAL_PROVENANCE,
  type RetrievedDocument,
} from './evidence/retrievalProvenance';

/**
 * A backend semantic result carries the trusted identity the classification
 * step needs. `assetId` links a chunk to its owning document through the
 * document's own `metadata.assetId`; the knowledge base id scopes the lookup.
 * The in-memory vector-store shape has neither, so its provenance fails closed.
 */
export interface BackendSearchResult extends SearchResult {
  assetId?: string;
  knowledgeBaseId?: string;
}

/**
 * Map one Rust semantic-search row to a search result.
 *
 * The Rust command falls back to keyword scoring when the derived embeddings
 * are absent — which is the normal state after restoring a backup, because a
 * backup deliberately excludes them. Labelling every row `backend-semantic` put
 * "[Source: backend-semantic]" into the model's context for a hit that compared
 * no vectors at all. `match_type` is the backend's own account of what ran.
 */
export function mapBackendSemanticResult(
  r: {
    chunk_id?: string;
    asset_id?: string;
    score?: number;
    text?: string;
    page_number?: number;
    match_type?: string;
  },
  kbId: string
): BackendSearchResult {
  return {
    id: r.chunk_id || '',
    score: typeof r.score === 'number' ? r.score : 0,
    metadata: {
      chunkIndex: 0,
      contentPreview: (r.text as string)?.substring(0, 800) || '',
      page: r.page_number ?? undefined,
      source: r.match_type === 'semantic' ? 'backend-semantic' : 'backend-keyword',
    },
    // Trusted identity for CLASSIFY-BEFORE-RENDER: the chunk's owning asset
    // and its knowledge base. Both come from the backend result.
    assetId: typeof r.asset_id === 'string' ? r.asset_id : undefined,
    knowledgeBaseId: kbId,
  };
}

export interface RAGConfig {
  topK: number;
  minSimilarity: number;
  maxContextTokens: number;
  includeMetadata: boolean;
  rerankResults: boolean;
}

export interface RAGQuery {
  query: string;
  sources?: string[];
  maxResults?: number;
  /** Maximum characters to return in context text (for policy-driven budgeting) */
  maxChars?: number;
  includeContext?: boolean;
  /** Knowledge base IDs to query via backend semantic search (chunk_embeddings table).
   *  When provided, backend is searched FIRST. When omitted, auto-detected from project context. */
  kbIds?: string[];
  /** Project ID — used to auto-detect linked knowledge bases when kbIds not provided */
  projectId?: string;
  /** Cross-reference mode: returns chunks from ALL docs in project-linked KBs, not just one.
   *  Used by multiDocSynthesisService for cross-document analysis. */
  crossReference?: boolean;
  /**
   * STAGE 6 (Phase 6) — an EXPLICIT contract signal that the global/reference
   * library may be searched. Absent (or false) is the default: a missing
   * `projectId` NEVER implies global scope. Only a caller that genuinely wants
   * cross-project reference material sets this.
   */
  allowGlobalReference?: boolean;
}

export interface RAGContext {
  query: string;
  relevantDocuments: SearchResult[];
  contextText: string;
  totalTokens: number;
  sources: string[];
  /**
   * The owning DOCUMENT names the rendered passages came from. A retrieval may
   * span several linked Notebook folders; this is what lets the chat cite a
   * document that is not in the open folder without inventing one.
   */
  documentNames: string[];
  /** Metadata about search coverage and failures */
  metadata?: {
    fromBackend: boolean;
    partialFailures?: number;
    failedKbIds?: string[];
  };
}

export interface RAGResponse {
  success: boolean;
  context: RAGContext | null;
  error?: string;
}

const DEFAULT_CONFIG: RAGConfig = {
  topK: 6, // Balanced: notebook uses 6, dashboard uses 5
  minSimilarity: 0.3,
  // Increased from 400 → 600: foreground 4b is ~80tok/s, so extra 200 tokens costs ~2.5s
  // Dual retrieval (chunk + question embeddings) needs room for richer context
  maxContextTokens: 600,
  includeMetadata: true,
  rerankResults: true,
};

export class RAGService {
  private config: RAGConfig;
  private isEnabled: boolean = false;

  constructor(config?: Partial<RAGConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Enable/disable RAG
   */
  setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
  }

  /**
   * Check if RAG is enabled
   */
  isRAGEnabled(): boolean {
    return this.isEnabled;
  }

  /**
   * Detect if a query is a RAG query.
   *
   * Every pattern here was English-only, in an app whose sources are Icelandic
   * tender documents, specifications and minutes. So "hvað segir útboðsskjalið um
   * steypu?" retrieved nothing, and because no knowledge-search TOOL was
   * advertised either (see `toolSchemas.ts`), Atlas had neither retrieved context
   * nor a way to go and get it — it answered a document question with no document
   * in front of it, which is the one failure mode this codebase treats as
   * unacceptable. The tool is the real fix; these patterns are the cheap path that
   * still has to work in both languages.
   *
   * Icelandic notes: `skjal` declines (skjal/skjals/skjali/skjöl/skjölum) and
   * compounds freely (útboðsskjal, verkskjal, fundargerð), so the stems are
   * matched with a loose suffix rather than a fixed word. `\p{L}` is required
   * instead of `\b` for the same reason it is in `smartRouter` — `\b` is
   * ASCII-only and never fires after ð/á/ö.
   */
  detectRAGQuery(query: string): boolean {
    const ragPatterns = [
      // ── Icelandic ────────────────────────────────────────────────────────
      // "hvað segir/stendur í skjalinu/útboðsskjalinu/teikningunum ..."
      /hvað\s+(?:segir|stendur|kemur\s+fram)/i,
      // "leitaðu í skjölunum", "finndu í gögnunum", "flettu upp"
      /(?:leita(?:ðu|ð)?|finndu|finna|flettu\s+upp)\s+(?:í|að|upp\s+í)?\s*(?:\p{L}*(?:skjal|skjöl|gögn|gagna|teikning|fundargerð|útboð|verkskrá))/iu,
      // Any inflection/compound of the document stems, mentioned at all
      /\p{L}*(?:skjal(?:i|s|inu|sins|anna)?|skjöl(?:in|um|unum)?)\p{L}*/iu,
      /\p{L}*(?:útboðsskjal|útboðsgögn|verkskrá|fundargerð|fundargerðir|teikning(?:ar|um|unum|una)?)\p{L}*/iu,
      // "samkvæmt skjalinu/gögnunum" — "according to the document"
      /samkvæmt\s+(?:\p{L}+\s+)?(?:skjal|gögn|teikning|fundargerð)/iu,
      // "greindu/dragðu saman/samantekt á skjalinu"
      /(?:greindu|greina|dragðu\s+saman|samantekt|yfirlit)\s+(?:á|um|úr|yfir)?\s*(?:\p{L}*(?:skjal|skjöl|gögn|teikning|fundargerð|pdf))/iu,
      // "í gögnunum", "úr gögnunum okkar". The possessive TRAILS the noun in
      // Icelandic ("gögnunum okkar", never "okkar gögnunum"), so it is not a
      // prefix to match — and the definite dative is `gögnunum`, not `gögnum`,
      // which is why matching the bare indefinite form missed the real phrasing.
      /(?:í|úr|af)\s+gögnu(?:m|num)/iu,
      // ── English ──────────────────────────────────────────────────────────
      // "Which source documents support …?" / "what documents say …" — the
      // explicit provenance question. Measured 2026-11-07: the fresh-conversation
      // request "Which source documents support the tender dates and unresolved
      // piling issue?" matched NONE of these patterns, so retrieval never ran and
      // the answer could not name a source.
      /(?:which|what)\s+(?:source\s+|supporting\s+)?(?:documents?|files?|sources?)\b/i,
      /\b(?:source|supporting)\s+(?:documents?|files?)\b/i,
      // "Review the requirements in this project's documents" — the plan
      // request measured live 2026-11-07. The previous pattern required a
      // bare "the documents", so a possessive phrase never entered retrieval
      // and the model proposed a plan without the requirements in front of it.
      /(?:this|the|my|our)\s+(?:project['’]?s?\s+)?(?:documents?|files?|pdfs?|sources?)\b/i,
      /\bproject['’]?s?\s+(?:documents?|files?|sources?)\b/i,
      /search\s+(?:my\s+)?(?:documents?|knowledge|notes|papers)/i,
      /find\s+(?:information|details?|content)\s+about/i,
      /what\s+(?:does|is|are)\s+(?:my|the|this)\s+\w+\s+(?:say|contain|show)/i,
      /based\s+on\s+(?:my|the)\s+(?:documents?|notes)/i,
      /in\s+(?:my|the)\s+(?:docs?|notes|papers)/i,
      /remember\s+(?:when|from)\s+\w+/i,
      /my\s+(?:previous|earlier)\s+\w+/i,
      // Document analysis patterns - these trigger RAG context
      /extract\s+(?:meeting\s+minutes|details?|content|information)/i,
      /analyze\s+(?:the\s+)?(?:documents?|pdf|file)/i,
      /summarize\s+(?:the\s+)?(?:documents?|pdf|file|meeting)/i,
      /what\s+is\s+(?:in|inside)\s+(?:the\s+)?(?:document|pdf)/i,
      /read\s+(?:the\s+)?(?:documents?|pdf)/i,
      /get\s+(?:the\s+)?(?:meeting\s+)?(?:minutes|notes|details)/i,
      // More general patterns
      /meeting\s+minutes/i,
      /from\s+(?:the\s+)?(?:documents?|pdf|files)/i,
      /in\s+(?:these|those)\s+docs?/i,
      /the\s+(?:pdf|document|file)s?/i,
      /docs?\s+you\s+(?:have|know)/i,
    ];

    return ragPatterns.some((pattern) => pattern.test(query));
  }

  /**
   * Execute RAG query — Backend-First Architecture (Phase 6A).
   *
   * Search priority:
   *   1. Backend semantic search (chunk_embeddings) — when kbIds are available or auto-detected
   *   2. Frontend vector store as fallback — only when backend returns insufficient results
   *   3. Auto-detect kbIds from project context when none provided
   *
   * Backend is preferred because it persists across restarts, handles incremental
   * updates (Phase 6B), and provides consistent results from any chat context.
   */
  async query(query: string): Promise<RAGResponse>;
  async query(options: RAGQuery): Promise<RAGResponse>;
  async query(queryOrOptions: string | RAGQuery): Promise<RAGResponse> {
    const query = typeof queryOrOptions === 'string' ? { query: queryOrOptions } : queryOrOptions;

    try {
      // ── Step 1: RESOLVE SCOPE STRUCTURALLY — before any retrieval/ranking ──
      // No project + no explicit selection + no explicit global intent = no
      // candidates at all. There is deliberately no "search everything" fallback.
      const scope = await resolveKbScope({
        projectId: query.projectId,
        kbIds: query.kbIds,
        allowGlobalReference: query.allowGlobalReference === true,
      });
      const kbIds = scope.kbIds;

      if (scope.kind === 'none') {
        return {
          success: false,
          context: null,
          error: 'No scoped knowledge base available for this query',
        };
      }

      const stats = documentIndexer.getStats();
      const hasLocalDocs = stats.documents > 0;
      const hasKbIds = kbIds.length > 0;

      if (!hasLocalDocs && !hasKbIds) {
        return { success: false, context: null, error: 'No documents indexed' };
      }

      let results: SearchResult[] = [];
      const failures: { source: string; reason: string }[] = [];
      const topK = query.maxResults || this.config.topK;
      let usedBackend = false;

      // ── Step 2: BACKEND-FIRST — search chunk_embeddings via IPC ──────────────
      if (hasKbIds) {
        const searchPromises = kbIds.map((kbId) =>
          this.backendSemanticSearch(kbId, query.query, topK)
        );

        const searchResults = await Promise.allSettled(searchPromises);

        searchResults.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            results.push(...result.value);
            console.log(
              `[RAGService] Backend search for kbId ${kbIds[index]} succeeded, ${result.value.length} results`
            );
          } else {
            const reason =
              result.reason instanceof Error ? result.reason.message : String(result.reason);
            failures.push({ source: kbIds[index], reason });
            console.warn(`[RAGService] Backend search for kbId ${kbIds[index]} failed:`, reason);
          }
        });

        usedBackend = true;

        if (failures.length > 0) {
          console.warn(
            `[RAGService] Partial RAG failure: ${failures.length}/${kbIds.length} backend searches failed`,
            failures.map((f) => `${f.source}: ${f.reason}`)
          );
        }
      }

      // ── Step 3: FRONTEND FALLBACK — supplement only if backend returned insufficient results ──
      // The in-memory vector store is a FLAT, shared index: an entry carries a
      // source label but no project identity, so it cannot be structurally
      // restricted to a project. It is therefore used ONLY for an explicitly
      // scoped query — an explicit source selection (`sources`) or an explicit
      // global/reference scope. Under a project scope with no explicit sources it
      // is skipped, so an unscoped local chunk can never enter a project result.
      const frontendScoped =
        (query.sources?.length ?? 0) > 0 || scope.kind === 'explicit_global_reference';
      const backendInsufficient = results.length < Math.ceil(topK / 2);
      if (hasLocalDocs && frontendScoped && (!hasKbIds || backendInsufficient)) {
        try {
          const embedding = await this.generateQueryEmbedding(query.query);
          const localResults = await this.search(embedding, query);
          console.log(`[RAGService] Local fallback search returned ${localResults.length} results`);
          results.push(...localResults);
        } catch (e) {
          console.warn('[RAGService] Local fallback search failed:', e);
          // Non-fatal — backend results (if any) are still valid
        }
      }

      // ── Step 4: Merge, deduplicate, and sort by score ─────────────────────────
      // Deduplicate by content similarity (not just ID) to avoid near-duplicate chunks
      results.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      const seen = new Set<string>();
      results = results
        .filter((r) => {
          // Deduplicate by ID first
          if (seen.has(r.id)) return false;
          seen.add(r.id);
          return true;
        })
        .slice(0, topK);

      if (results.length === 0) {
        const errorMsg =
          failures.length > 0
            ? `No results found (${failures.length} backend searches failed)`
            : 'No relevant documents found';
        return { success: false, context: null, error: errorMsg };
      }

      // Track access on top-3 results (fire-and-forget) so future searches rank them higher
      results.slice(0, 3).forEach((r) => {
        const src = r.metadata?.source;
        if (src) {
          tauriAdapter.invoke('embedding_track_access', { source: src }).catch(() => {});
        }
      });

      const context = await this.buildContext(results, query);
      // Add search coverage metadata to indicate backend-first path and any failures
      if (context) {
        context.metadata = {
          fromBackend: usedBackend,
          partialFailures: failures.length > 0 ? failures.length : undefined,
          failedKbIds: failures.length > 0 ? failures.map((f) => f.source) : undefined,
        };
      }
      return { success: true, context };
    } catch (error) {
      console.error('[RAGService] Query failed:', error);
      return {
        success: false,
        context: null,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  // NOTE (Stage 6, Phase 6): the previous `autoDetectKbIds` fell back to
  // `knowledgebase:list` (EVERY knowledge base) whenever the caller had no
  // project, which is the implicit cross-project search this phase removes.
  // Scope resolution now lives in `kbScope.ts` and fails CLOSED: no project +
  // no explicit selection = no candidates.
  private async backendSemanticSearch(
    kbId: string,
    query: string,
    limit: number
  ): Promise<SearchResult[]> {
    try {
      const semanticResults: Array<{
        chunk_id: string;
        asset_id?: string;
        score: number;
        text?: string;
        page_number?: number;
        section_title?: string;
        match_type?: string;
      }> =
        (await tauriAdapter.invoke('knowledgebase:semanticSearch', {
          kbId,
          query,
          limit: limit * 2,
        })) || [];

      return semanticResults.map((r) => mapBackendSemanticResult(r, kbId));
    } catch (error) {
      console.error(`[RAGService] Backend semantic search failed for kbId ${kbId}:`, error);
      throw error;
    }
  }

  /**
   * Search for relevant documents
   */
  async search(embedding: number[], query: RAGQuery): Promise<SearchResult[]> {
    const topK = query.maxResults || this.config.topK;
    const queryText = query.query;

    // If specific sources are requested
    if (query.sources && query.sources.length > 0) {
      if (this.config.rerankResults) {
        console.log(
          `[RAGService] Performing hybrid search with source filtering for: "${queryText}"`
        );
        const results = await vectorStore.hybridSearchBySource(
          embedding,
          queryText,
          query.sources,
          topK,
          this.config.minSimilarity,
          0.7,
          0.3
        );
        console.log(
          `[RAGService] Hybrid search with source filter returned ${results.length} results`
        );
        return results;
      }
      const results = await vectorStore.searchBySource(embedding, query.sources, topK);
      console.log(
        `[RAGService] Vector search with source filter returned ${results.length} results`
      );
      return results;
    }

    if (this.config.rerankResults) {
      console.log(
        `[RAGService] Performing hybrid search for: "${queryText}" (minScore=${this.config.minSimilarity})`
      );
      const results = await vectorStore.hybridSearch(
        embedding,
        queryText,
        topK,
        this.config.minSimilarity,
        0.7, // vector weight
        0.3 // keyword weight
      );
      console.log(`[RAGService] Hybrid search returned ${results.length} results`);
      return results;
    }

    const results = await vectorStore.search(embedding, topK, this.config.minSimilarity);
    console.log(`[RAGService] Vector search returned ${results.length} results`);
    return results;
  }

  /**
   * Generate embedding for query via Ollama nomic-embed-text.
   * Throws if Ollama is unavailable — caller's try/catch returns { success: false }.
   */
  private async generateQueryEmbedding(query: string): Promise<number[]> {
    return await ollamaService.generateEmbedding(query);
  }

  /**
   * Build context text from search results.
   * Handles both local vectorStore entries AND backend semantic search results.
   * Backend results (from CEO+Lib chunk_embeddings) carry their text in
   * result.metadata.contentPreview — they have no vectorStore entry.
   */
  private async buildContext(results: SearchResult[], query: RAGQuery): Promise<RAGContext> {
    let contextText = '';
    const sources: string[] = [];
    const documentNames: string[] = [];
    const uniqueSources = new Set<string>();
    const uniqueDocumentNames = new Set<string>();

    // CLASSIFY BEFORE RENDER (architecture §23). A semantic result is a CHUNK,
    // not a document, so the owning document is resolved inside the SAME scoped
    // knowledge base and run through the canonical Phase-6 classifier. Document
    // lists are read once per KB. An unresolvable result renders an explicit
    // fail-closed `unknown` cluster — never unlabelled prose.
    const kbDocsCache = new Map<string, RetrievedDocument[]>();
    const lineageCache = new Map<string, ReturnType<typeof lineageFromDocuments>>();
    const loadKbDocs = async (kbId: string): Promise<RetrievedDocument[]> => {
      const cached = kbDocsCache.get(kbId);
      if (cached) return cached;
      let docs: RetrievedDocument[] = [];
      try {
        const rows = await tauriAdapter.invoke<RetrievedDocument[]>('knowledgebase:listDocuments', {
          id: kbId,
        });
        if (Array.isArray(rows)) docs = rows;
      } catch {
        docs = [];
      }
      kbDocsCache.set(kbId, docs);
      lineageCache.set(kbId, lineageFromDocuments(docs));
      return docs;
    };

    for (const result of results) {
      const entry = vectorStore.get(result.id);
      const backendMeta = (result as any).metadata as Record<string, any> | undefined;

      // Resolve content — local vectorStore entry takes precedence.
      // Backend semantic results have no vectorStore entry; their text is in
      // result.metadata.contentPreview (set during query() IPC bridge).
      const contentPreview: string =
        entry?.metadata.contentPreview || backendMeta?.contentPreview || '';

      if (!contentPreview) continue;

      const source: string = entry?.metadata.source || backendMeta?.source || 'knowledge-base';

      const title: string | undefined = entry?.metadata.title;
      const page: number | undefined = entry?.metadata.page;
      const sectionTitle: string | undefined = backendMeta?.sectionTitle;

      // Add to unique source list
      if (!uniqueSources.has(source)) {
        uniqueSources.add(source);
        sources.push(source);
      }

      // Provenance: classify the OWNING document before its text is rendered.
      const backendResult = result as BackendSearchResult;
      let provenance = UNRESOLVED_RETRIEVAL_PROVENANCE;
      // The owning document's NAME is the identity the user asks about; the
      // section title alone is not a source. Measured live 2026-11-07: the
      // answer could not name a document because nothing rendered one.
      let owningDocumentName: string | null = null;
      if (backendResult.knowledgeBaseId) {
        const docs = await loadKbDocs(backendResult.knowledgeBaseId);
        const owning = resolveRetrievedDocument(docs, { assetId: backendResult.assetId });
        if (owning?.name && String(owning.name).trim()) {
          owningDocumentName = String(owning.name).trim();
          if (!uniqueDocumentNames.has(owningDocumentName)) {
            uniqueDocumentNames.add(owningDocumentName);
            documentNames.push(owningDocumentName);
          }
        }
        provenance = renderRetrievedDocumentProvenance(
          owning,
          lineageCache.get(backendResult.knowledgeBaseId) ?? null
        );
      }

      // Build context segment
      let segment = `[Source: ${source}`;
      if (title) segment += ` - ${title}`;
      else if (sectionTitle) segment += ` - ${sectionTitle}`;
      if (owningDocumentName) segment += ` | document: ${owningDocumentName}`;
      if (page) segment += ` (Page ${page})`;
      segment += ']\n';

      segment += `${provenance}\n`;
      segment += contentPreview;
      segment += '\n---\n';

      // Check token limit
      const segmentTokens = tokenManager.estimateTokens(segment);
      const currentTokens = tokenManager.estimateTokens(contextText);

      if (currentTokens + segmentTokens > this.config.maxContextTokens) {
        break;
      }

      // Check character limit if specified (policy-driven budget)
      if (query.maxChars && contextText.length + segment.length > query.maxChars) {
        const remainingChars = query.maxChars - contextText.length;
        if (remainingChars > 100) {
          contextText += segment.substring(0, remainingChars) + '...[truncated]\n';
        }
        break;
      }

      contextText += segment;
    }

    // When the answer is grounded in retrieved documents, the source must be
    // nameable. App-authored, and it names only what the [Source: …] lines
    // already carry — it can never create a citation the retrieval did not find.
    if (contextText.trim() && sources.length > 0) {
      contextText +=
        '\nWhen you answer from these sources, name the document shown on each [Source: …] line ' +
        'exactly as stored. Never invent a document. A project register row is not a source document: ' +
        'cite a document only from these lines.\n';
    }

    return {
      query: query.query,
      relevantDocuments: results,
      contextText: contextText.trim(),
      totalTokens: tokenManager.estimateTokens(contextText),
      sources,
      documentNames,
    };
  }

  /**
   * Index a document for RAG
   */
  async indexDocument(
    source: string,
    content: string,
    metadata?: { title?: string }
  ): Promise<IndexedDocument> {
    return await documentIndexer.indexDocument(source, content, metadata);
  }

  /**
   * Index a file for RAG
   */
  async indexFile(file: File): Promise<IndexedDocument> {
    return await documentIndexer.indexFile(file);
  }

  /**
   * Remove a document from RAG index
   */
  async removeDocument(source: string): Promise<boolean> {
    return await documentIndexer.removeDocument(source);
  }

  /**
   * Clear all RAG documents
   */
  async clearAll(): Promise<void> {
    await documentIndexer.clearAll();
  }

  /**
   * Get list of indexed documents
   */
  getIndexedDocuments(): IndexedDocument[] {
    return documentIndexer.getIndexedDocuments();
  }

  /**
   * Get RAG statistics
   */
  getStats(): {
    enabled: boolean;
    documents: number;
    totalChunks: number;
    memoryUsage: number;
  } {
    const docStats = documentIndexer.getStats();
    return {
      enabled: this.isEnabled,
      documents: docStats.documents,
      totalChunks: docStats.totalChunks,
      memoryUsage: docStats.memoryUsage,
    };
  }

  /**
   * Configure RAG settings
   */
  configure(config: Partial<RAGConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  getConfig(): RAGConfig {
    return { ...this.config };
  }

  /**
   * Select relevant sections from document content based on query.
   * This is deterministic (no AI) and runs before model invocation.
   *
   * Used by local document analysis to select only relevant sections,
   * reducing context size and improving extraction quality.
   */
  selectRelevantSections(content: string, query: string, maxSections: number = 3): string[] {
    // Split content by semantic boundaries
    const rawSections = content.split(/(?:\n\s*){2,}|\n#{1,3}\s+|\n[A-Z][A-Z\s]{2,}\n/);

    // Clean and filter sections
    const sections = rawSections
      .map((s) => s.trim())
      .filter((s) => s.length > 50)
      .slice(0, 20);

    // Extract query keywords
    const keywords = query
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 2)
      .slice(0, 10);

    // Score each section
    const scored = sections.map((section) => {
      const sectionLower = section.toLowerCase();
      const score = keywords.filter((kw) => sectionLower.includes(kw)).length;
      return { section, score };
    });

    // Return top sections
    const topSections = scored
      .sort((a, b) => b.score - a.score)
      .slice(0, maxSections)
      .map((s) => s.section);

    return topSections.length > 0 ? topSections : sections.slice(0, maxSections);
  }

  /**
   * Export RAG index
   */
  exportIndex(): string {
    return vectorStore.exportData();
  }

  /**
   * Import RAG index
   */
  async importIndex(jsonData: string): Promise<{ success: boolean; documentsImported: number }> {
    // First clear existing
    await this.clearAll();

    // Import vector store
    const result = await vectorStore.importData(jsonData);

    return {
      success: result.success,
      documentsImported: result.entriesImported,
    };
  }
}

// Export singleton
export const ragService = new RAGService();

// Utility functions
export function createRAGPrompt(query: string, context: RAGContext): string {
  if (!context.contextText) {
    return query;
  }

  return `
## Task
Answer the user's question based on the provided context.

## Context
${context.contextText}

## User Question
${query}

## Instructions
- Base your answer primarily on the context provided
- Cite sources when possible
- If the context doesn't contain relevant information, say so
- Provide a clear, concise answer

## Answer
`.trim();
}
