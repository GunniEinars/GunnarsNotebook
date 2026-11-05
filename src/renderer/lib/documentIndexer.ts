/**
 * Document Indexer
 * 
 * Processes documents into chunks and generates embeddings for RAG.
 * Supports PDF, TXT, MD, and other text-based formats.
 */

import { vectorStore, VectorEntry } from './vectorStore';
import { tokenManager } from './tokenManager';
import { ollamaService } from './ollamaService';

export interface IndexingConfig {
  chunkSize: number; // tokens per chunk
  chunkOverlap: number; // tokens overlap between chunks
  minChunkSize: number; // minimum tokens for a valid chunk
  maxChunkSize: number; // maximum tokens per chunk
  extractImages: boolean;
  extractTables: boolean;
}

export interface IndexingProgress {
  source: string;
  status: 'pending' | 'processing' | 'chunking' | 'embedding' | 'complete' | 'error';
  totalChunks: number;
  processedChunks: number;
  currentChunk: number;
  error?: string;
}

export interface IndexedDocument {
  source: string;
  title: string;
  totalChunks: number;
  indexedAt: number;
  metadata: {
    fileType: string;
    fileSize: number;
    wordCount: number;
  };
}

const DEFAULT_CONFIG: IndexingConfig = {
  chunkSize: 512,
  chunkOverlap: 50,
  minChunkSize: 100,
  maxChunkSize: 1024,
  extractImages: false,
  extractTables: false,
};

export class DocumentIndexer {
  private config: IndexingConfig;
  private progressCallbacks: Map<string, (progress: IndexingProgress) => void> = new Map();
  private indexedDocuments: Map<string, IndexedDocument> = new Map();
  /**
   * Documents deleted in THIS session. An upload's indexing is fire-and-forget;
   * a delete that lands after the renderer index was cleared but before a late
   * `indexDocument` finishes would otherwise re-insert `document_embeddings`
   * and survive restart. The tombstone is checked before AND after the batch
   * write; a revoked index is deleted again and the call rejects.
   */
  private deletedSources: Set<string> = new Set();

  constructor(config?: Partial<IndexingConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.loadIndexedDocuments();
  }

  private loadIndexedDocuments(): void {
    try {
      const stored = localStorage.getItem('indexed_documents');
      if (stored) {
        const docs = JSON.parse(stored);
        this.indexedDocuments = new Map(Object.entries(docs));
      }
    } catch {
      console.warn('[DocumentIndexer] Could not load indexed documents');
    }
  }

  private saveIndexedDocuments(): void {
    try {
      const docs: Record<string, IndexedDocument> = {};
      this.indexedDocuments.forEach((v, k) => { docs[k] = v; });
      localStorage.setItem('indexed_documents', JSON.stringify(docs));
    } catch {
      console.warn('[DocumentIndexer] Could not save indexed documents');
    }
  }

  /**
   * Index a document from text content
   */
  async indexDocument(
    source: string,
    content: string,
    metadata: { title?: string; fileType?: string; fileSize?: number } = {}
  ): Promise<IndexedDocument> {
    const sourceId = source;

    // A deleted source must not be re-indexed by a late upload turn.
    if (this.deletedSources.has(sourceId)) {
      throw new Error(`Document ${sourceId} was deleted; refusing to re-index it.`);
    }

    // Delete existing index for this source
    await vectorStore.deleteBySource(sourceId);

    // Update progress
    this.updateProgress(sourceId, {
      source,
      status: 'chunking',
      totalChunks: 0,
      processedChunks: 0,
      currentChunk: 0,
    });

    // Split into chunks
    const chunks = this.splitIntoChunks(content);

    // Update progress with total
    this.updateProgress(sourceId, {
      source,
      status: 'embedding',
      totalChunks: chunks.length,
      processedChunks: 0,
      currentChunk: 0,
    });

    // Generate embeddings and store
    const entries: Omit<VectorEntry, 'id' | 'timestamp'>[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];

      this.updateProgress(sourceId, {
        source,
        status: 'embedding',
        totalChunks: chunks.length,
        processedChunks: i,
        currentChunk: i + 1,
      });

      // Generate embedding (placeholder - would call embedding model in production)
      const embedding = await this.generateEmbedding(chunk);

      entries.push({
        embedding,
        metadata: {
          source: sourceId,
          title: metadata.title || source,
          chunkIndex: i,
          contentPreview: chunk.slice(0, 500),
        },
      });
    }

    // Batch add to vector store
    if (this.deletedSources.has(sourceId)) {
      throw new Error(`Document ${sourceId} was deleted; refusing to write its index.`);
    }
    await vectorStore.addBatch(entries);

    // The delete may have landed while the batch was being persisted. Revoke it.
    if (this.deletedSources.has(sourceId)) {
      await vectorStore.deleteBySource(sourceId);
      throw new Error(`Document ${sourceId} was deleted while indexing; the index was removed.`);
    }

    // Update progress to complete
    this.updateProgress(sourceId, {
      source,
      status: 'complete',
      totalChunks: chunks.length,
      processedChunks: chunks.length,
      currentChunk: chunks.length,
    });

    // Save indexed document info
    const indexedDoc: IndexedDocument = {
      source: sourceId,
      title: metadata.title || source,
      totalChunks: chunks.length,
      indexedAt: Date.now(),
      metadata: {
        fileType: metadata.fileType || 'text',
        fileSize: metadata.fileSize || content.length,
        wordCount: content.split(/\s+/).length,
      },
    };

    this.indexedDocuments.set(sourceId, indexedDoc);
    this.saveIndexedDocuments();

    return indexedDoc;
  }

  /**
   * Index from file (handles different file types)
   */
  async indexFile(file: File): Promise<IndexedDocument> {
    const content = await this.extractText(file);

    return this.indexDocument(
      file.name,
      content,
      {
        title: file.name,
        fileType: file.type,
        fileSize: file.size,
      }
    );
  }

  /**
   * Extract text from file based on type
   */
  private async extractText(file: File): Promise<string> {
    const fileType = file.type;
    const fileName = file.name.toLowerCase();

    // PDF files — dynamically import pdfExtractor to keep pdfjs out of the initial bundle
    if (fileType === 'application/pdf' || fileName.endsWith('.pdf')) {
      try {
        const { extractTextFromFile } = await import('./pdfExtractor');
        return await extractTextFromFile(file);
      } catch (error) {
        console.error('[DocumentIndexer] PDF extraction failed:', error);
        return await file.text(); // Fallback to raw text
      }
    }

    // Text files
    if (fileType === 'text/plain' || fileName.endsWith('.txt')) {
      return await file.text();
    }

    // Markdown files
    if (fileType === 'text/markdown' || fileName.endsWith('.md') || fileName.endsWith('.markdown')) {
      return await file.text();
    }

    // HTML files
    if (fileType === 'text/html' || fileName.endsWith('.html') || fileName.endsWith('.htm')) {
      const html = await file.text();
      return this.stripHtml(html);
    }

    // Word documents (placeholder - would need mammoth.js or similar)
    if (fileName.endsWith('.docx') || fileName.endsWith('.doc')) {
      console.warn('[DocumentIndexer] DOCX extraction requires additional library');
      return await file.text(); // Basic fallback
    }

    // Default: try as text
    try {
      return await file.text();
    } catch {
      throw new Error(`Cannot extract text from: ${file.name}`);
    }
  }

  /**
   * Strip HTML tags from content
   */
  private stripHtml(html: string): string {
    return html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Split content into overlapping chunks with section awareness
   * Preserves heading context for better retrieval
   */
  private splitIntoChunks(content: string): string[] {
    const chunks: string[] = [];
    const words = content.split(/\s+/);

    let currentChunk: string[] = [];
    let currentTokens = 0;
    let currentSection = '';

    // Detect heading pattern
    const headingPattern = /^(#{1,6}\s+|\d+\.\s+|[A-Z][A-Za-z\s]+:$)/;

    for (const word of words) {
      // Check if this word is a heading
      if (headingPattern.test(word)) {
        // If we have content, save current chunk before changing section
        if (currentChunk.length > 0) {
          const chunkText = currentChunk.join(' ');
          if (tokenManager.estimateTokens(chunkText) >= this.config.minChunkSize) {
            // Prepend section heading if we have one
            const finalChunk = currentSection ? `[${currentSection}] ${chunkText}` : chunkText;
            chunks.push(finalChunk);
          }
          // Start new chunk after heading
          currentChunk = [];
          currentTokens = 0;
        }
        // Track current section
        currentSection = word.replace(/^[#\s]+|[\s:]+$/g, '').trim();
      }

      const wordTokens = tokenManager.estimateTokens(word);

      // Check if adding this word would exceed chunk size
      if (currentTokens + wordTokens > this.config.chunkSize) {
        // Save current chunk
        if (currentChunk.length > 0) {
          const chunkText = currentChunk.join(' ');
          if (tokenManager.estimateTokens(chunkText) >= this.config.minChunkSize) {
            // Prepend section heading if we have one
            const finalChunk = currentSection ? `[${currentSection}] ${chunkText}` : chunkText;
            chunks.push(finalChunk);
          }
        }

        // Start new chunk with overlap
        const overlapSize = this.calculateOverlapTokens();
        const overlapWords = this.extractOverlapWords(currentChunk, overlapSize);
        currentChunk = overlapWords;
        currentTokens = tokenManager.estimateTokens(currentChunk.join(' '));
        // Clear section on new chunk (unless it's a continuation)
        if (overlapWords.length < 3) {
          currentSection = '';
        }
      }

      currentChunk.push(word);
      currentTokens += wordTokens;
    }

    // Add final chunk
    if (currentChunk.length > 0) {
      const chunkText = currentChunk.join(' ');
      if (tokenManager.estimateTokens(chunkText) >= this.config.minChunkSize) {
        const finalChunk = currentSection ? `[${currentSection}] ${chunkText}` : chunkText;
        chunks.push(finalChunk);
      }
    }

    return chunks;
  }

  /**
   * Calculate overlap size in tokens
   */
  private calculateOverlapTokens(): number {
    return Math.min(this.config.chunkOverlap, Math.floor(this.config.chunkSize * 0.2));
  }

  /**
   * Extract overlap words from end of chunk
   */
  private extractOverlapWords(chunk: string[], targetTokens: number): string[] {
    const result: string[] = [];
    let tokens = 0;

    for (let i = chunk.length - 1; i >= 0; i--) {
      const wordTokens = tokenManager.estimateTokens(chunk[i]);
      if (tokens + wordTokens > targetTokens) break;
      result.unshift(chunk[i]);
      tokens += wordTokens;
    }

    return result;
  }

  /**
   * Generate embedding for text via Ollama nomic-embed-text
   */
  private async generateEmbedding(text: string): Promise<number[]> {
    try {
      return await ollamaService.generateEmbedding(text);
    } catch (error) {
      console.warn('[DocumentIndexer] Ollama embedding failed, using fallback:', error);
      return this.fallbackEmbedding(text);
    }
  }

  /**
   * Fallback embedding when Ollama/nomic-embed-text is unavailable.
   * Produces deterministic but semantically meaningless vectors.
   */
  private fallbackEmbedding(text: string): number[] {
    const dimension = 768;
    const embedding: number[] = [];
    const hash = this.simpleHash(text);
    for (let i = 0; i < dimension; i++) {
      const pseudoRandom = Math.sin(hash * (i + 1) * 12.9898) * 43758.5453;
      embedding.push((pseudoRandom - Math.floor(pseudoRandom)) * 2 - 1);
    }
    const norm = Math.sqrt(embedding.reduce((sum, x) => sum + x * x, 0));
    return embedding.map(x => x / norm);
  }

  private simpleHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return hash;
  }

  /**
   * Register progress callback
   */
  onProgress(source: string, callback: (progress: IndexingProgress) => void): void {
    this.progressCallbacks.set(source, callback);
  }

  /**
   * Update progress and notify callback
   */
  private updateProgress(source: string, progress: IndexingProgress): void {
    const callback = this.progressCallbacks.get(source);
    if (callback) {
      callback(progress);
    }
  }

  /**
   * Get list of indexed documents
   */
  getIndexedDocuments(): IndexedDocument[] {
    return Array.from(this.indexedDocuments.values());
  }

  /**
   * Get indexed document by source
   */
  getIndexedDocument(source: string): IndexedDocument | undefined {
    return this.indexedDocuments.get(source);
  }

  /**
   * Remove document from index
   */
  async removeDocument(source: string): Promise<boolean> {
    // Tombstone FIRST: an in-flight indexDocument checks this before/after its
    // batch write, so a delete is never undone by a late indexing turn.
    this.deletedSources.add(source);
    const existed = this.indexedDocuments.has(source);
    await vectorStore.deleteBySource(source);
    this.indexedDocuments.delete(source);
    this.saveIndexedDocuments();
    return existed;
  }

  /**
   * Clear all indexed documents
   */
  async clearAll(): Promise<void> {
    await vectorStore.clear();
    this.indexedDocuments.clear();
    this.saveIndexedDocuments();
  }

  /**
   * Get index statistics
   */
  getStats(): { documents: number; totalChunks: number; memoryUsage: number } {
    const vectorStats = vectorStore.getStats();
    let totalChunks = 0;

    for (const doc of this.indexedDocuments.values()) {
      totalChunks += doc.totalChunks;
    }

    return {
      documents: this.indexedDocuments.size,
      totalChunks,
      memoryUsage: vectorStats.memoryUsage,
    };
  }

  /**
   * Configure indexing settings
   */
  configure(config: Partial<IndexingConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  getConfig(): IndexingConfig {
    return { ...this.config };
  }

  /**
   * Re-index all documents with real embeddings.
   * Use this to migrate from placeholder hash embeddings to nomic-embed-text.
   */
  async reindexAll(
    onProgress?: (source: string, current: number, total: number) => void
  ): Promise<number> {
    const docs = Array.from(this.indexedDocuments.values());
    if (docs.length === 0) return 0;

    let reindexed = 0;

    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      onProgress?.(doc.source, i + 1, docs.length);

      // Get existing chunks from vector store to re-embed
      const existingEntries = vectorStore.getBySource(doc.source);
      if (existingEntries.length === 0) continue;

      // Delete old entries
      await vectorStore.deleteBySource(doc.source);

      // Re-generate embeddings for each chunk
      const newEntries: Omit<VectorEntry, 'id' | 'timestamp'>[] = [];
      for (const entry of existingEntries) {
        const text = entry.metadata.contentPreview;
        const embedding = await this.generateEmbedding(text);
        newEntries.push({
          embedding,
          metadata: entry.metadata,
        });
      }

      await vectorStore.addBatch(newEntries);
      reindexed++;
    }

    console.log(`[DocumentIndexer] Re-indexed ${reindexed} documents with real embeddings`);
    return reindexed;
  }
}

// Export singleton
export const documentIndexer = new DocumentIndexer();



