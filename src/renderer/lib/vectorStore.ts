/**
 * Vector Store — SQLite-backed via Tauri IPC
 * 
 * Stores document embeddings persistently in SQLite through Tauri backend.
 * In-memory Map used as hot cache for fast search.
 * Supports cosine similarity and BM25 hybrid search (MP-1).
 */

import { tauriAdapter } from './tauriAdapter';

// ============================================================================
// Types
// ============================================================================

export interface VectorEntry {
  id: string;
  embedding: number[];
  metadata: {
    source: string;
    title?: string;
    chunkIndex: number;
    page?: number;
    lineStart?: number;
    lineEnd?: number;
    contentPreview: string;
  };
  timestamp: number;
  accessCount?: number;
  lastAccessed?: number;
}

export interface SearchResult {
  id: string;
  score: number;
  metadata: VectorEntry['metadata'];
}

export interface VectorStoreConfig {
  dimension: number;
  maxElements: number;
  efConstruction: number;
  m: number;
  similarity: 'cosine' | 'dot' | 'euclidean';
}

export interface IndexStats {
  totalEntries: number;
  dimension: number;
  memoryUsage: number;
  lastUpdated: number;
}

const DEFAULT_CONFIG: VectorStoreConfig = {
  dimension: 768,
  maxElements: 10000,
  efConstruction: 100,
  m: 16,
  similarity: 'cosine',
};

// ============================================================================
// Helpers: base64 ↔ Float64Array for IPC transport
// ============================================================================

function float64ArrayToBase64(arr: number[]): string {
  const buf = new Float64Array(arr);
  const bytes = new Uint8Array(buf.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToFloat64Array(b64: string): number[] {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return Array.from(new Float64Array(bytes.buffer));
}

// ============================================================================
// VectorStore
// ============================================================================

export class VectorStore {
  private config: VectorStoreConfig;
  private entries: Map<string, VectorEntry> = new Map();
  private index: Map<number, number[]> = new Map();
  private loaded = false;
  private loadPromise: Promise<void> | null = null;
  private saveQueue: VectorEntry[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Sources deleted in THIS session. `deleteBySource` tombstones FIRST, and
   * `flushSaveQueue` filters against it before AND after the durable write:
   * a debounced save that was already queued (or an upsert already in flight)
   * must never put a deleted document's embeddings back.
   */
  private tombstonedSources: Set<string> = new Set();
  private isTauri = false;

  constructor(config?: Partial<VectorStoreConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.isTauri = typeof (window as any).__TAURI__ !== 'undefined';
    // 2b-3B0-N3B-2B1A-R2 — module evaluation must be inert. The backend load is
    // NOT started here; it is triggered by the first authorized `ensureLoaded()`
    // call (NORMAL startup / an explicit read), so importing this module issues
    // no `embedding_get_all` IPC.
  }

  // --------------------------------------------------------------------------
  // Persistence: SQLite via Tauri IPC (with localStorage fallback)
  // --------------------------------------------------------------------------

  /**
   * Load all embeddings from SQLite into memory cache
   */
  private async loadFromBackend(): Promise<void> {
    if (this.loaded) return;

    try {
      if (this.isTauri) {
        const rows = await tauriAdapter.invoke('embedding_get_all', {}) as any[];
        this.entries.clear();

        for (const row of rows) {
          const entry: VectorEntry = {
            id: row.id,
            embedding: base64ToFloat64Array(row.embedding),
            metadata: {
              source: row.source,
              title: row.title || undefined,
              chunkIndex: row.chunkIndex || 0,
              page: row.page || undefined,
              lineStart: row.lineStart || undefined,
              lineEnd: row.lineEnd || undefined,
              contentPreview: row.contentPreview || '',
            },
            timestamp: row.createdAt || Date.now(),
            accessCount: row.accessCount ?? 0,
            lastAccessed: row.lastAccessed ?? undefined,
          };
          this.entries.set(entry.id, entry);
        }

        console.log(`[VectorStore] Loaded ${this.entries.size} entries from SQLite (with access tracking)`);
      } else {
        // Fallback: localStorage (for browser-only dev)
        this.loadFromLocalStorage();
      }
    } catch (error) {
      console.warn('[VectorStore] Backend load failed, falling back to localStorage:', error);
      this.loadFromLocalStorage();
    }

    this.loaded = true;
    this.buildIndex();
  }

  private loadFromLocalStorage(): void {
    try {
      const stored = localStorage.getItem('vector_store_index');
      if (stored) {
        const data = JSON.parse(stored);
        this.entries.clear();
        for (const entry of data.entries) {
          this.entries.set(entry.id, entry);
        }
      }
    } catch {
      // Silent fail
    }
  }

  /**
   * Persist entries to SQLite (debounced batch write)
   */
  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSaveQueue(), 500);
  }

  private async flushSaveQueue(): Promise<void> {
    this.saveTimer = null;
    if (this.saveQueue.length === 0) return;

    // Drop anything deleted before this flush. The queue is a pending write to
    // a durable index, not a cache: a tombstoned source is never written.
    const batch = this.saveQueue.filter(
      (entry) => !this.tombstonedSources.has(entry.metadata.source)
    );
    this.saveQueue = [];
    if (batch.length === 0) return;

    try {
      if (this.isTauri) {
        const ipcEntries = batch.map(e => ({
          id: e.id,
          source: e.metadata.source,
          title: e.metadata.title || '',
          chunkIndex: e.metadata.chunkIndex,
          contentPreview: e.metadata.contentPreview,
          embedding: float64ArrayToBase64(e.embedding),
          page: e.metadata.page ?? null,
          lineStart: e.metadata.lineStart ?? null,
          lineEnd: e.metadata.lineEnd ?? null,
        }));

        await tauriAdapter.invoke('embedding_upsert_batch', { entries: ipcEntries });

        // A delete may have landed while this upsert was in flight. Its own
        // `embedding_delete_by_source` ran BEFORE this write committed, so the
        // rows are back — remove them again. (The Rust writer also refuses a
        // deleted source, so a killed process cannot leave them behind either.)
        const deletedDuringFlush = new Set(
          batch
            .map((entry) => entry.metadata.source)
            .filter((source) => this.tombstonedSources.has(source))
        );
        for (const source of deletedDuringFlush) {
          try {
            await tauriAdapter.invoke('embedding_delete_by_source', { source });
          } catch (error) {
            console.warn(`[VectorStore] Post-write delete failed for ${source}:`, error);
          }
        }

        console.log(`[VectorStore] Saved ${batch.length} entries to SQLite`);
      } else {
        // Fallback: localStorage
        const data = {
          entries: Array.from(this.entries.values()),
          config: this.config,
        };
        localStorage.setItem('vector_store_index', JSON.stringify(data));
      }
    } catch (error) {
      console.warn('[VectorStore] Save failed:', error);
    }
  }

  // --------------------------------------------------------------------------
  // CRUD Operations
  // --------------------------------------------------------------------------

  async add(entry: Omit<VectorEntry, 'timestamp'>): Promise<string> {
    await this.ensureLoaded();
    if (this.tombstonedSources.has(entry.metadata.source)) {
      throw new Error(`Source ${entry.metadata.source} was deleted; refusing to index it.`);
    }
    const id = entry.id || this.generateId();

    const fullEntry: VectorEntry = {
      ...entry,
      id,
      timestamp: Date.now(),
      accessCount: 0,
      lastAccessed: undefined,
    };

    this.entries.set(id, fullEntry);
    this.saveQueue.push(fullEntry);
    this.buildIndex();
    this.scheduleSave();

    return id;
  }

  async addBatch(entries: Omit<VectorEntry, 'id' | 'timestamp'>[]): Promise<string[]> {
    await this.ensureLoaded();
    const ids: string[] = [];

    for (const entry of entries) {
      // A deleted source is never re-indexed, even by a stale batch.
      if (this.tombstonedSources.has(entry.metadata.source)) continue;
      const fullEntry: VectorEntry = {
        ...entry,
        id: this.generateId(),
        timestamp: Date.now(),
        accessCount: 0,
        lastAccessed: undefined,
      };

      this.entries.set(fullEntry.id, fullEntry);
      this.saveQueue.push(fullEntry);
      ids.push(fullEntry.id);
    }

    this.buildIndex();
    this.scheduleSave();

    return ids;
  }

  async delete(id: string): Promise<boolean> {
    await this.ensureLoaded();
    if (!this.entries.has(id)) return false;

    const entry = this.entries.get(id)!;
    this.entries.delete(id);
    // Never let a queued save re-create the row we are removing.
    this.saveQueue = this.saveQueue.filter((queued) => queued.id !== id);
    this.buildIndex();

    if (this.isTauri) {
      try {
        // Delete individual entry by deleting source and re-adding remaining
        // For single deletes, just mark and let the source-level delete handle it
        await tauriAdapter.invoke('embedding_delete_by_source', { source: entry.metadata.source });
        // Re-save remaining entries from same source
        const remaining = this.getBySource(entry.metadata.source);
        if (remaining.length > 0) {
          this.saveQueue.push(...remaining);
          this.scheduleSave();
        }
      } catch (error) {
        console.warn('[VectorStore] Delete failed:', error);
      }
    }

    return true;
  }

  async deleteBySource(source: string): Promise<number> {
    // Tombstone FIRST. A debounced save that is already queued, or an upsert
    // already in flight, must not write this source back after the delete.
    this.tombstonedSources.add(source);
    this.saveQueue = this.saveQueue.filter((entry) => entry.metadata.source !== source);

    await this.ensureLoaded();
    const toDelete: string[] = [];

    for (const [id, entry] of this.entries) {
      if (entry.metadata.source === source) {
        toDelete.push(id);
      }
    }

    for (const id of toDelete) {
      this.entries.delete(id);
    }

    if (toDelete.length > 0) {
      this.buildIndex();

      if (this.isTauri) {
        try {
          await tauriAdapter.invoke('embedding_delete_by_source', { source });
        } catch (error) {
          console.warn('[VectorStore] deleteBySource failed:', error);
        }
      }
    }

    return toDelete.length;
  }

  async clear(): Promise<void> {
    this.entries.clear();
    this.index.clear();
    // A pending save must not repopulate the index after it was cleared.
    this.saveQueue = [];
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    if (this.isTauri) {
      try {
        await tauriAdapter.invoke('embedding_clear_all', {});
      } catch (error) {
        console.warn('[VectorStore] clear failed:', error);
      }
    } else {
      localStorage.removeItem('vector_store_index');
    }
  }

  // --------------------------------------------------------------------------
  // Search: Vector (Cosine) + BM25 Hybrid (MP-1)
  // --------------------------------------------------------------------------

  /**
   * Standard cosine similarity search
   */
  async search(queryEmbedding: number[], topK: number = 5, minScore: number = 0.5): Promise<SearchResult[]> {
    await this.ensureLoaded();
    const results: SearchResult[] = [];

    for (const entry of this.entries.values()) {
      const score = VectorStore.cosineSimilarity(queryEmbedding, entry.embedding);

      if (score >= minScore) {
        results.push({
          id: entry.id,
          score,
          metadata: entry.metadata,
        });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  /**
   * Hybrid search: cosine (55%) + BM25 (20%) + recency (15%) + access frequency (10%).
   * Recency decays with a 30-day half-life; frequency saturates at ~100 accesses.
   */
  async hybridSearch(
    queryEmbedding: number[],
    queryText: string,
    topK: number = 5,
    minScore: number = 0.3,
    vectorWeight: number = 0.55,
    keywordWeight: number = 0.20
  ): Promise<SearchResult[]> {
    await this.ensureLoaded();

    const entries = Array.from(this.entries.values());
    if (entries.length === 0) return [];

    const bm25Scores = VectorStore.bm25ScoreAll(queryText, entries);
    const maxBm25 = Math.max(...bm25Scores, 1);
    const now = Date.now();

    const results: SearchResult[] = [];
    let maxHybridScore = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const cosineScore = VectorStore.cosineSimilarity(queryEmbedding, entry.embedding);
      const normalizedBm25 = bm25Scores[i] / maxBm25;

      // Recency: exponential decay, half-life 30 days
      const daysSinceCreation = (now - (entry.timestamp || now)) / 86_400_000;
      const recencyScore = Math.exp(-daysSinceCreation / 30);

      // Access frequency: log scale, saturates at 100 accesses
      const accessFreqScore = Math.log1p(entry.accessCount ?? 0) / Math.log1p(100);

      const hybridScore =
        vectorWeight * cosineScore +
        keywordWeight * normalizedBm25 +
        0.15 * recencyScore +
        0.10 * accessFreqScore;

      maxHybridScore = Math.max(maxHybridScore, hybridScore);

      if (hybridScore >= minScore) {
        results.push({ id: entry.id, score: hybridScore, metadata: entry.metadata });
      }
    }

    results.sort((a, b) => b.score - a.score);
    const finalResults = results.slice(0, topK);

    if (finalResults.length === 0) {
      console.log(`[VectorStore] Hybrid search: no results >= ${minScore}. Max score: ${maxHybridScore.toFixed(4)}`);
    } else {
      console.log(`[VectorStore] Hybrid search: ${finalResults.length} results, top score: ${finalResults[0].score.toFixed(4)}`);
    }

    return finalResults;
  }

  /**
   * Hybrid search with source filtering — uses same 4-component scoring as hybridSearch.
   */
  async hybridSearchBySource(
    queryEmbedding: number[],
    queryText: string,
    sources: string[],
    topK: number = 5,
    minScore: number = 0.3,
    vectorWeight: number = 0.55,
    keywordWeight: number = 0.20
  ): Promise<SearchResult[]> {
    await this.ensureLoaded();

    const entries = Array.from(this.entries.values()).filter(e =>
      sources.includes(e.metadata.source)
    );

    if (entries.length === 0) return [];

    const bm25Scores = VectorStore.bm25ScoreAll(queryText, entries);
    const maxBm25 = Math.max(...bm25Scores, 1);
    const now = Date.now();

    const results: SearchResult[] = [];
    let maxHybridScore = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const cosineScore = VectorStore.cosineSimilarity(queryEmbedding, entry.embedding);
      const normalizedBm25 = bm25Scores[i] / maxBm25;

      const daysSinceCreation = (now - (entry.timestamp || now)) / 86_400_000;
      const recencyScore = Math.exp(-daysSinceCreation / 30);
      const accessFreqScore = Math.log1p(entry.accessCount ?? 0) / Math.log1p(100);

      const hybridScore =
        vectorWeight * cosineScore +
        keywordWeight * normalizedBm25 +
        0.15 * recencyScore +
        0.10 * accessFreqScore;

      maxHybridScore = Math.max(maxHybridScore, hybridScore);

      if (hybridScore >= minScore) {
        results.push({ id: entry.id, score: hybridScore, metadata: entry.metadata });
      }
    }

    results.sort((a, b) => b.score - a.score);
    const finalResults = results.slice(0, topK);

    if (finalResults.length === 0) {
      console.log(`[VectorStore] Hybrid search by source: no results >= ${minScore}. Max score: ${maxHybridScore.toFixed(4)}`);
    } else {
      console.log(`[VectorStore] Hybrid search by source: ${finalResults.length} results`);
    }

    return finalResults;
  }

  /**
   * Search with filtering by source
   */
  async searchBySource(
    queryEmbedding: number[],
    sources: string[],
    topK: number = 5
  ): Promise<SearchResult[]> {
    await this.ensureLoaded();
    const results: SearchResult[] = [];

    for (const entry of this.entries.values()) {
      if (!sources.includes(entry.metadata.source)) continue;

      const score = VectorStore.cosineSimilarity(queryEmbedding, entry.embedding);
      results.push({
        id: entry.id,
        score,
        metadata: entry.metadata,
      });
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, topK);
  }

  // --------------------------------------------------------------------------
  // Getters & Stats
  // --------------------------------------------------------------------------

  get(id: string): VectorEntry | undefined {
    return this.entries.get(id);
  }

  getBySource(source: string): VectorEntry[] {
    const results: VectorEntry[] = [];
    for (const entry of this.entries.values()) {
      if (entry.metadata.source === source) {
        results.push(entry);
      }
    }
    return results;
  }

  getStats(): IndexStats {
    let memoryUsage = 0;

    for (const entry of this.entries.values()) {
      memoryUsage += entry.embedding.length * 8;
      memoryUsage += JSON.stringify(entry.metadata).length;
    }

    return {
      totalEntries: this.entries.size,
      dimension: this.config.dimension,
      memoryUsage: Math.round(memoryUsage / 1024 / 1024),
      lastUpdated: Date.now(),
    };
  }

  // --------------------------------------------------------------------------
  // Export / Import
  // --------------------------------------------------------------------------

  exportData(): string {
    const data = {
      entries: Array.from(this.entries.values()),
      config: this.config,
      exportedAt: Date.now(),
    };
    return JSON.stringify(data, null, 2);
  }

  async importData(jsonData: string): Promise<{ success: boolean; entriesImported: number }> {
    try {
      const data = JSON.parse(jsonData);

      if (!data.entries || !Array.isArray(data.entries)) {
        return { success: false, entriesImported: 0 };
      }

      await this.clear();

      // Batch add entries for performance
      const BATCH_SIZE = 100;
      for (let i = 0; i < data.entries.length; i += BATCH_SIZE) {
        const batch = data.entries.slice(i, i + BATCH_SIZE);
        await this.addBatch(batch);
      }

      return { success: true, entriesImported: data.entries.length };
    } catch (error) {
      console.warn('[VectorStore] Import failed:', error);
      return { success: false, entriesImported: 0 };
    }
  }

  configure(config: Partial<VectorStoreConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): VectorStoreConfig {
    return { ...this.config };
  }

  // --------------------------------------------------------------------------
  // Static Scoring Functions
  // --------------------------------------------------------------------------

  static cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) return 0;

    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < a.length; i++) {
      dotProduct += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }

    if (normA === 0 || normB === 0) return 0;

    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  /**
   * BM25 scoring for keyword-based relevance (MP-1)
   * k1 = term frequency saturation, b = document length normalization
   */
  static bm25ScoreAll(query: string, entries: VectorEntry[], k1 = 1.5, b = 0.75): number[] {
    const queryTerms = query.toLowerCase().split(/\s+/).filter(t => t.length > 1);
    if (queryTerms.length === 0) return entries.map(() => 0);

    const N = entries.length;
    const docs = entries.map(e => e.metadata.contentPreview.toLowerCase());
    const avgDl = docs.reduce((sum, d) => sum + d.split(/\s+/).length, 0) / Math.max(N, 1);

    // Document frequency for each query term - support partial matching
    const df: Record<string, number> = {};
    for (const term of queryTerms) {
      // Count documents that contain the term as a whole word OR as a substring
      df[term] = docs.filter(d => {
        // Check for exact word match
        const words = d.split(/\s+/);
        if (words.includes(term)) return true;
        // Check for substring match (handles compound words like "meetingminutes" vs "meeting minutes")
        if (d.includes(term)) return true;
        // Check for prefix match (handles partial queries)
        if (words.some(w => w.startsWith(term) || term.startsWith(w))) return true;
        return false;
      }).length;
    }

    return docs.map(doc => {
      const words = doc.split(/\s+/);
      const dl = words.length;
      let score = 0;

      for (const term of queryTerms) {
        // Count term frequency with flexible matching
        let tf = 0;
        for (const w of words) {
          if (w.includes(term) || term.includes(w)) {
            tf++;
          }
        }
        const idf = Math.log((N - df[term] + 0.5) / (df[term] + 0.5) + 1);
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgDl))));
      }

      return score;
    });
  }

  // --------------------------------------------------------------------------
  // Internal
  // --------------------------------------------------------------------------

  /**
   * Ensure the persisted embeddings are loaded into the in-memory cache.
   *
   * Public and single-flight (2b-3B0-N3B-2B1A-R2): the first authorized caller
   * performs the one `embedding_get_all` IPC read; every later or concurrent
   * caller shares the SAME promise, so a duplicate load can never run. Importing
   * this module does NOT call it — the caller (NORMAL startup or an explicit
   * read/write below) does.
   */
  ensureLoaded(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    if (!this.loadPromise) {
      this.loadPromise = this.loadFromBackend().finally(() => {
        this.loadPromise = null;
      });
    }
    return this.loadPromise;
  }

  private buildIndex(): void {
    this.index.clear();
    const entries = Array.from(this.entries.values());
    const chunkSize = Math.ceil(entries.length / this.config.m);

    for (let i = 0; i < entries.length; i++) {
      const layer = Math.floor(i / chunkSize);
      if (!this.index.has(layer)) {
        this.index.set(layer, []);
      }
      this.index.get(layer)!.push(i);
    }
  }

  private generateId(): string {
    return `vec_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}

// Export singleton
export const vectorStore = new VectorStore();

// Utility functions
export function normalizeEmbedding(embedding: number[]): number[] {
  const norm = Math.sqrt(embedding.reduce((sum, x) => sum + x * x, 0));
  if (norm === 0) return embedding;
  return embedding.map(x => x / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  return VectorStore.cosineSimilarity(a, b);
}



