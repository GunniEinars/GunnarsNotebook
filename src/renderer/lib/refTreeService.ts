/**
 * RefTree Service — In-Memory Cache with SQLite Persistence
 *
 * Singleton that manages parsed document ref trees:
 *  - Parses document content on first access (via refTreeParser)
 *  - Caches result in-memory (Map) — your 32GB RAM makes this trivial
 *  - Persists to SQLite via Tauri so trees survive app restarts (no re-parse)
 *  - Change detection via content hash — stale entries are re-parsed automatically
 *
 * Usage:
 *   const tree = await refTreeService.getOrParse(doc.id, doc.content, doc.name);
 *   const ctx  = refTreeService.buildContext(tree, ragChunks, 1800);
 *   const body = refTreeService.getSections(tree, ['@H3', '@T1']);
 */

import { parseDocument, getSectionsContent, findSectionsForChunk, RefTree, quickHash } from './refTreeParser';
import { tauriAdapter } from './tauriAdapter';
import { formatDateTime } from './dateFormat';

// ============================================================================
// SERVICE CLASS
// ============================================================================

export class RefTreeService {
  /** In-memory document map. Key = docId. */
  private cache = new Map<string, RefTree>();

  /** Track in-flight parses to avoid duplicate work. */
  private inflight = new Map<string, Promise<RefTree>>();

  /**
   * Documents deleted in THIS session. A parse that was already running must not
   * repopulate the cache or re-save the tree after the SQLite row was purged.
   */
  private evicted = new Set<string>();

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * Get a ref tree for a document, using cache when available.
   * Parses fresh if:
   *  - Not in memory cache
   *  - SQLite entry is stale (different content hash)
   */
  async getOrParse(docId: string, content: string, title: string): Promise<RefTree> {
    if (this.evicted.has(docId)) {
      throw new Error(`Document ${docId} was deleted; its structure cache is not available.`);
    }
    // 1. Memory cache hit
    const cached = this.cache.get(docId);
    if (cached && this.isFresh(cached, content)) {
      return cached;
    }

    // 2. Deduplicate concurrent requests for the same docId
    const existing = this.inflight.get(docId);
    if (existing) return existing;

    const work = this._parseAndStore(docId, content, title);
    this.inflight.set(docId, work);
    try {
      return await work;
    } finally {
      this.inflight.delete(docId);
    }
  }

  /** Get cached tree (memory only — does NOT trigger a parse). Returns null if not loaded. */
  getTree(docId: string): RefTree | null {
    return this.cache.get(docId) ?? null;
  }

  /** Pre-load a tree from SQLite into memory cache (called on document list load). */
  async preload(docId: string): Promise<void> {
    if (this.evicted.has(docId)) return;
    if (this.cache.has(docId)) return;
    const stored = await this._loadFromDb(docId);
    if (stored && !this.evicted.has(docId)) this.cache.set(docId, stored);
  }

  /**
   * Get the full content of one or more sections by @ref.
   * Returns a formatted string ready for injection into a model prompt.
   */
  getSections(tree: RefTree, refIds: string[]): string {
    return getSectionsContent(tree, refIds);
  }

  /**
   * Build the complete context string for a model prompt.
   *
   * Combines:
   *  1. Compact ref tree overview (~400-600 tokens)
   *  2. Sections pre-fetched by RAG (most semantically relevant)
   *
   * Total stays within `maxTokens` budget.
   */
  buildContext(
    trees: RefTree[],
    ragChunks: string[],
    maxTokens = 2000
  ): string {
    if (trees.length === 0) return '';

    const parts: string[] = [];
    let usedTokens = 0;

    // ── Compact views for ALL documents ──────────────────────────────────────
    for (const tree of trees) {
      if (usedTokens + 120 > maxTokens) break; // guard against overrun
      parts.push(tree.compactView);
      usedTokens += Math.ceil(tree.compactView.length / 4);
    }

    // ── RAG-matched sections at full content ──────────────────────────────────
    // Find which sections overlap with the RAG chunks and add their full content
    if (ragChunks.length > 0) {
      const relevantRefs = new Set<string>();

      for (const chunk of ragChunks) {
        for (const tree of trees) {
          const refs = findSectionsForChunk(tree, chunk);
          refs.forEach(r => relevantRefs.add(`${tree.docId}::${r}`));
        }
      }

      if (relevantRefs.size > 0) {
        parts.push('\n[RELEVANT SECTIONS — matched by semantic search]');
        usedTokens += 10;

        for (const key of relevantRefs) {
          const [docId, refId] = key.split('::');
          const tree = trees.find(t => t.docId === docId);
          if (!tree) continue;

          const sectionContent = getSectionsContent(tree, [refId]);
          const sectionTokens = Math.ceil(sectionContent.length / 4);

          if (usedTokens + sectionTokens > maxTokens) break;
          parts.push(sectionContent);
          usedTokens += sectionTokens;
        }
      } else {
        // RAG found chunks but none mapped to sections — include raw RAG content
        for (const chunk of ragChunks) {
          const chunkTokens = Math.ceil(chunk.length / 4);
          if (usedTokens + chunkTokens > maxTokens) break;
          parts.push(chunk);
          usedTokens += chunkTokens;
        }
      }
    } else {
      // RAG returned no results (e.g. non-English query, new embedding, or no embeddings yet).
      // Pre-fetch content sections from ALL documents so the model has something to read.
      // Distribute the remaining token budget evenly across each document.
      parts.push('\n[DOCUMENT PREVIEW — first available sections]');
      usedTokens += 8;
      const remainingBudget = maxTokens - usedTokens;
      const perDocBudget = Math.floor(remainingBudget / Math.max(trees.length, 1));

      for (const tree of trees) {
        if (usedTokens >= maxTokens) break;
        if (!tree.sections.length) continue;
        const contentSections = tree.sections
          .filter(s => s.type !== 'heading')   // skip bare headings, get real content
          .slice(0, 4);                          // up to 4 content sections per doc
        let docTokens = 0;
        for (const sec of contentSections) {
          const sectionTokens = sec.tokenCount;
          if (usedTokens + sectionTokens > maxTokens) break;
          if (docTokens + sectionTokens > perDocBudget) break;
          parts.push(`${sec.ref}: ${sec.content}`);
          usedTokens += sectionTokens;
          docTokens += sectionTokens;
        }
      }
    }

    return parts.join('\n\n');
  }

  /**
   * Build context for CatchUp processing — include all meaningful sections
   * (not just RAG-matched ones) because CatchUp needs to extract ALL action items.
   * Still respects token budget by prioritising non-heading sections.
   */
  buildCatchUpContext(tree: RefTree, maxTokens = 2800): string {
    const lines: string[] = [tree.compactView, '\n[FULL CONTENT — extract all action items, decisions, and dates]'];
    let usedTokens = Math.ceil(tree.compactView.length / 4) + 12;

    // Include paragraphs and lists first (most likely to have action items)
    const priority = tree.sections.filter(s => s.type === 'paragraph' || s.type === 'list' || s.type === 'table');
    const rest = tree.sections.filter(s => s.type === 'heading');

    for (const sec of [...priority, ...rest]) {
      if (usedTokens + sec.tokenCount > maxTokens) {
        // If this section is too large, include a truncated version
        if (sec.type === 'heading') continue; // skip headings if budget is tight
        const budgetChars = (maxTokens - usedTokens) * 4;
        if (budgetChars > 200) {
          lines.push(`[${sec.ref}]\n${sec.content.substring(0, budgetChars)}…`);
        }
        break;
      }
      lines.push(`[${sec.ref}]\n${sec.content}`);
      usedTokens += sec.tokenCount;
    }

    return lines.join('\n\n');
  }

  /** Remove a document tree from cache and optionally from SQLite. */
  async evict(docId: string, fromDb = false): Promise<void> {
    this.evicted.add(docId);
    this.cache.delete(docId);
    this.inflight.delete(docId);
    if (fromDb) await this._deleteFromDb(docId);
  }

  // ── Private internals ──────────────────────────────────────────────────────

  private isFresh(tree: RefTree, content: string): boolean {
    // Full hash comparison — length + sampled chars. Prevents same-size doc collisions.
    return tree.contentHash === quickHash(content);
  }

  private async _parseAndStore(docId: string, content: string, title: string): Promise<RefTree> {
    // 1. Try loading from SQLite first
    const stored = await this._loadFromDb(docId);
    if (stored && this.isFresh(stored, content)) {
      if (this.evicted.has(docId)) {
        await this._deleteFromDb(docId);
        throw new Error(`Document ${docId} was deleted; its structure cache is not available.`);
      }
      this.cache.set(docId, stored);
      console.log(`[RefTreeService] Loaded from DB: ${docId} (${stored.sectionCount} sections)`);
      return stored;
    }

    // 2. Parse fresh
    console.log(`[RefTreeService] Parsing: ${title} (${formatDateTime(content.length)} chars)...`);
    const t0 = Date.now();
    const tree = parseDocument(docId, title, content);
    console.log(`[RefTreeService] Parsed ${tree.sectionCount} sections in ${Date.now() - t0}ms`);

    // The delete may have landed while this parse was running.
    if (this.evicted.has(docId)) {
      await this._deleteFromDb(docId);
      throw new Error(`Document ${docId} was deleted while parsing; its tree was not stored.`);
    }

    // 3. Cache in memory
    this.cache.set(docId, tree);

    // 4. Persist to SQLite (async, don't block)
    this._saveToDb(tree).catch(e =>
      console.warn(`[RefTreeService] Failed to save tree for ${docId}:`, e)
    );

    return tree;
  }

  private async _saveToDb(tree: RefTree): Promise<void> {
    if (this.evicted.has(tree.docId)) {
      await this._deleteFromDb(tree.docId);
      return;
    }
    try {
      // Tauri #[command] macro applies rename_all="camelCase" to incoming args
      await tauriAdapter.invoke('ref_tree_save', {
        docId: tree.docId,
        title: tree.title,
        treeJson: JSON.stringify(tree),
        contentHash: tree.contentHash,
      });
      // A delete that landed during the save wins: remove the row it created.
      if (this.evicted.has(tree.docId)) {
        this.cache.delete(tree.docId);
        await this._deleteFromDb(tree.docId);
      }
    } catch {
      // Non-fatal: tree is still in memory cache
    }
  }

  private async _loadFromDb(docId: string): Promise<RefTree | null> {
    try {
      const result = await tauriAdapter.invoke<{ tree_json: string } | null>('ref_tree_load', { docId });
      if (!result || !result.tree_json) return null;
      return JSON.parse(result.tree_json) as RefTree;
    } catch {
      return null;
    }
  }

  private async _deleteFromDb(docId: string): Promise<void> {
    try {
      await tauriAdapter.invoke('ref_tree_delete', { docId });
    } catch {
      // Non-fatal
    }
  }
}

export const refTreeService = new RefTreeService();



