import type { KnowledgeBaseDocument } from '@/shared/types';
import { ollamaService } from './ollamaService';

export interface DocumentChunk {
  id: string;
  documentId: string;
  content: string;
  startIndex: number;
  endIndex: number;
  metadata: {
    chunkSize: number;
    overlap: number;
    wordCount: number;
    sentenceCount: number;
    relevanceScore?: number; // For query-based ranking
    embedding?: number[]; // For semantic search
    keyPhrases: string[]; // Extracted key phrases
  };
}

export interface ProcessedDocument {
  id: string;
  originalDocument: KnowledgeBaseDocument;
  chunks: DocumentChunk[];
  summary: string;
  keyTopics: string[];
  tables: Array<{ headers: string[], rows: string[][] }>;
  metadata: {
    totalChunks: number;
    avgChunkSize: number;
    processingTime: number;
    wordCount: number;
    uniqueWords: number;
  };
}

export class DocumentProcessor {
  private static readonly DEFAULT_CHUNK_SIZE = 1000; // characters
  private static readonly DEFAULT_OVERLAP = 200; // characters
  private static readonly MIN_CHUNK_SIZE = 200; // minimum meaningful chunk size
  private static readonly MAX_KEY_PHRASES = 5; // max key phrases per chunk

  /**
   * Process a document into chunks for analysis
   */
  static async processDocument(
    document: KnowledgeBaseDocument,
    options: {
      chunkSize?: number;
      overlap?: number;
      generateSummary?: boolean;
      extractTopics?: boolean;
    } = {}
  ): Promise<ProcessedDocument> {
    const startTime = Date.now();
    const {
      chunkSize = this.DEFAULT_CHUNK_SIZE,
      overlap = this.DEFAULT_OVERLAP,
      generateSummary = true,
      extractTopics = true
    } = options;

    // Clean and prepare content
    const cleanContent = this.cleanContent(document.content);

    // Generate chunks using semantic chunking
    const chunks = this.createSemanticChunks(cleanContent, document.id, chunkSize, overlap);

    // Generate summary if requested
    let summary = '';
    if (generateSummary) {
      summary = await this.generateSummary(cleanContent);
    }

    // Extract key topics if requested
    let keyTopics: string[] = [];
    if (extractTopics) {
      keyTopics = await this.extractKeyTopics(cleanContent);
    }

    // Extract tables
    const tables = this.extractTables(cleanContent);

    const processingTime = Date.now() - startTime;

    return {
      id: document.id,
      originalDocument: document,
      chunks,
      summary,
      keyTopics,
      tables,
      metadata: {
        totalChunks: chunks.length,
        avgChunkSize: chunks.reduce((sum, chunk) => sum + chunk.content.length, 0) / chunks.length,
        processingTime,
        wordCount: cleanContent.split(/\s+/).length,
        uniqueWords: new Set(cleanContent.toLowerCase().split(/\s+/)).size
      }
    };
  }

  /**
   * Process multiple documents
   */
  static async processDocuments(
    documents: KnowledgeBaseDocument[],
    options: {
      chunkSize?: number;
      overlap?: number;
      generateSummary?: boolean;
      extractTopics?: boolean;
    } = {}
  ): Promise<ProcessedDocument[]> {
    const processedDocs: ProcessedDocument[] = [];

    for (const doc of documents) {
      try {
        const processed = await this.processDocument(doc, options);
        processedDocs.push(processed);
      } catch (error) {
        console.error(`Failed to process document ${doc.id}:`, error);
        // Create a minimal processed document for failed processing
        processedDocs.push({
          id: doc.id,
          originalDocument: doc,
          chunks: [{
            id: `${doc.id}-chunk-0`,
            documentId: doc.id,
            content: doc.content.substring(0, this.DEFAULT_CHUNK_SIZE),
            startIndex: 0,
            endIndex: Math.min(this.DEFAULT_CHUNK_SIZE, doc.content.length),
            metadata: {
              chunkSize: Math.min(this.DEFAULT_CHUNK_SIZE, doc.content.length),
              overlap: 0,
              wordCount: doc.content.split(/\s+/).length,
              sentenceCount: doc.content.split(/[.!?]+/).length,
              keyPhrases: []
            }
          }],
          summary: 'Failed to generate summary',
          keyTopics: [],
          tables: [],
          metadata: {
            totalChunks: 1,
            avgChunkSize: Math.min(this.DEFAULT_CHUNK_SIZE, doc.content.length),
            processingTime: 0,
            wordCount: doc.content.split(/\s+/).length,
            uniqueWords: 0
          }
        });
      }
    }

    return processedDocs;
  }

  /**
   * Clean and normalize content
   */
  private static cleanContent(content: string): string {
    return content
      .replace(/\r\n/g, '\n') // Normalize line endings
      .replace(/\r/g, '\n')
      .replace(/\n{3,}/g, '\n\n') // Remove excessive line breaks
      .replace(/\t/g, ' ') // Replace tabs with spaces
      .replace(/ {2,}/g, ' ') // Remove multiple spaces
      .trim();
  }

  /**
   * Create semantically coherent chunks using intelligent boundary detection
   */
  private static createSemanticChunks(
    content: string,
    documentId: string,
    targetChunkSize: number,
    overlap: number
  ): DocumentChunk[] {
    const chunks: DocumentChunk[] = [];
    let currentIndex = 0;
    let chunkIndex = 0;

    // Pre-extract key phrases for the entire document
    const documentKeyPhrases = this.extractKeyPhrases(content);

    while (currentIndex < content.length) {
      const targetEndIndex = Math.min(currentIndex + targetChunkSize, content.length);
      const actualEndIndex = this.findSemanticBoundary(content, targetEndIndex, targetChunkSize);

      const chunkContent = content.substring(currentIndex, actualEndIndex);

      // Skip chunks that are too small
      if (chunkContent.length < this.MIN_CHUNK_SIZE && currentIndex > 0) {
        break;
      }

      // Extract key phrases specific to this chunk
      const chunkKeyPhrases = this.extractKeyPhrases(chunkContent)
        .filter(phrase => documentKeyPhrases.includes(phrase)) // Only include phrases that appear in the document
        .slice(0, this.MAX_KEY_PHRASES);

      chunks.push({
        id: `${documentId}-chunk-${chunkIndex}`,
        documentId,
        content: chunkContent,
        startIndex: currentIndex,
        endIndex: actualEndIndex,
        metadata: {
          chunkSize: chunkContent.length,
          overlap: currentIndex > 0 ? overlap : 0,
          wordCount: chunkContent.split(/\s+/).length,
          sentenceCount: chunkContent.split(/[.!?]+/).filter(s => s.trim().length > 0).length,
          keyPhrases: chunkKeyPhrases
        }
      });

      // Move to next chunk position
      currentIndex = actualEndIndex - overlap;
      chunkIndex++;

      // Prevent infinite loops
      if (currentIndex >= content.length) break;
      if (chunks.length > 100) break; // Safety limit
    }

    return chunks;
  }

  /**
   * Find a semantic boundary for chunking (sentence, paragraph, or section)
   */
  private static findSemanticBoundary(
    content: string,
    targetIndex: number,
    targetChunkSize: number
  ): number {
    // If we're near the end, just return the end
    if (targetIndex >= content.length) {
      return content.length;
    }

    // Define boundary priorities
    const boundaryPriorities = [
      { regex: /\n\s*\n\s*\n/g, weight: 3, name: 'section' },     // Triple newline (section break)
      { regex: /\n\s*\n/g, weight: 2, name: 'paragraph' },       // Double newline (paragraph break)
      { regex: /[.!?]\s+/g, weight: 1, name: 'sentence' }          // Sentence ending
    ];

    let bestBoundary = targetIndex;
    let bestScore = -1;

    // Search backwards from targetIndex
    const searchStart = Math.max(0, targetIndex - Math.floor(targetChunkSize * 0.3));
    const searchEnd = targetIndex;

    for (let i = searchEnd; i >= searchStart; i--) {
      // Check each boundary type
      for (const boundary of boundaryPriorities) {
        const testString = content.substring(Math.max(0, i - 10), i + 10);
        if (boundary.regex.test(testString)) {
          const score = boundary.weight + (i - searchStart) / (searchEnd - searchStart);
          if (score > bestScore) {
            bestScore = score;
            bestBoundary = i + 1; // Move past the boundary
          }
          break; // Only count the highest priority boundary at this position
        }
      }
    }

    // If no good boundary found, use the target index
    if (bestScore === -1) {
      bestBoundary = targetIndex;
    }

    return Math.min(bestBoundary, content.length);
  }


  /**
   * Generate a summary of the content using LLM
   * Replaces fake "first 3 sentences" extraction with real AI summarization
   */
  private static async generateSummary(content: string, maxLength: number = 500): Promise<string> {
    // Truncate content if too long (summary should work on condensed version)
    const maxInputChars = 4000;
    const truncatedContent = content.length > maxInputChars
      ? content.substring(0, maxInputChars) + '...'
      : content;

    const summaryPrompt = `Write a concise 2-4 sentence summary of this document that captures the key points. 
Be factual and include specific details like names, dates, numbers, and decisions when present.

Document:
${truncatedContent}

Summary:`;

    try {
      const response = await ollamaService.executeChatRequest(summaryPrompt);
      const summaryText = response.content?.trim() || '';

      if (!summaryText) {
        throw new Error('Empty response from LLM');
      }

      // Enforce max length
      if (summaryText.length > maxLength) {
        return summaryText.substring(0, maxLength - 3) + '...';
      }

      return summaryText;
    } catch (error) {
      console.warn('[DocumentProcessor] LLM summary failed, falling back to extraction:', error);
      // Fallback: extract first meaningful sentences
      const sentences = content.split(/[.!?]+/).filter(s => s.trim().length > 20);
      const summarySentences = sentences.slice(0, 2).join('. ').trim();
      return summarySentences.length > 0 ? summarySentences + '.' : 'No summary available';
    }
  }

  /**
   * Extract key phrases from content using TF-IDF-like approach
   */
  private static extractKeyPhrases(content: string): string[] {
    // Clean and tokenize content
    const cleanContent = content.toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Extract phrases (1-3 words)
    const words = cleanContent.split(/\s+/);
    const phrases: string[] = [];

    // Single words
    words.forEach(word => {
      if (word.length >= 3 && !this.isStopWord(word)) {
        phrases.push(word);
      }
    });

    // Two-word phrases
    for (let i = 0; i < words.length - 1; i++) {
      const phrase = words[i] + ' ' + words[i + 1];
      if (this.isValidPhrase(phrase)) {
        phrases.push(phrase);
      }
    }

    // Three-word phrases
    for (let i = 0; i < words.length - 2; i++) {
      const phrase = words[i] + ' ' + words[i + 1] + ' ' + words[i + 2];
      if (this.isValidPhrase(phrase)) {
        phrases.push(phrase);
      }
    }

    // Calculate phrase frequency
    const phraseFrequency = new Map<string, number>();
    phrases.forEach(phrase => {
      phraseFrequency.set(phrase, (phraseFrequency.get(phrase) || 0) + 1);
    });

    // Score phrases based on frequency and length
    const scoredPhrases = Array.from(phraseFrequency.entries())
      .map(([phrase, frequency]) => {
        const wordCount = phrase.split(/\s+/).length;
        const lengthBonus = wordCount * 0.1; // Bonus for multi-word phrases
        const score = frequency + lengthBonus;
        return { phrase, score, frequency };
      })
      .filter(({ frequency }) => frequency >= 2) // Minimum frequency threshold
      .sort((a, b) => b.score - a.score)
      .slice(0, 15); // Top 15 phrases

    return scoredPhrases.map(({ phrase }) => phrase);
  }

  /**
   * Check if a word is a stop word
   */
  private static isStopWord(word: string): boolean {
    const stopWords = new Set([
      'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may', 'might', 'must', 'can', 'this', 'that', 'these', 'those', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'about', 'above', 'across', 'after', 'against', 'along', 'among', 'around', 'before', 'behind', 'below', 'beneath', 'beside', 'between', 'beyond', 'during', 'except', 'inside', 'instead', 'into', 'like', 'near', 'off', 'onto', 'outside', 'over', 'since', 'through', 'throughout', 'till', 'toward', 'under', 'until', 'up', 'upon', 'within', 'without'
    ]);
    return stopWords.has(word);
  }

  /**
   * Check if a phrase is valid (not too many stop words)
   */
  private static isValidPhrase(phrase: string): boolean {
    const words = phrase.split(/\s+/);
    const stopWordCount = words.filter(word => this.isStopWord(word)).length;
    return stopWordCount < words.length * 0.5; // Less than 50% stop words
  }

  /**
   * Extract key topics from content (wrapper for key phrases)
   */
  private static async extractKeyTopics(content: string): Promise<string[]> {
    return this.extractKeyPhrases(content).slice(0, 10);
  }

  /**
   * Get chunks relevant to a specific query using advanced scoring
   */
  static getRelevantChunks(
    processedDocument: ProcessedDocument,
    query: string,
    maxChunks: number = 5
  ): DocumentChunk[] {
    const queryWords = query.toLowerCase().split(/\s+/).filter(word => word.length > 2);
    const queryPhrases = this.extractKeyPhrases(query).slice(0, 5);

    const scoredChunks = processedDocument.chunks.map(chunk => {
      const chunkText = chunk.content.toLowerCase();
      let score = 0;

      // Score based on keyword matches
      queryWords.forEach(word => {
        const wordCount = (chunkText.match(new RegExp(word, 'g')) || []).length;
        score += wordCount * 1;
      });

      // Score based on phrase matches
      queryPhrases.forEach(phrase => {
        if (chunkText.includes(phrase)) {
          score += 3; // Higher score for phrase matches
        }
      });

      // Score based on key phrase overlap
      if (chunk.metadata.keyPhrases) {
        const overlap = chunk.metadata.keyPhrases.filter(phrase =>
          queryPhrases.some(queryPhrase =>
            phrase.includes(queryPhrase) || queryPhrase.includes(phrase)
          )
        ).length;
        score += overlap * 2;
      }

      // Bonus for title matches
      if (processedDocument.originalDocument.name.toLowerCase().includes(query.toLowerCase())) {
        score += 2;
      }

      // Length penalty for very short or very long chunks
      const wordCount = chunkText.split(/\s+/).length;
      if (wordCount < 20) score *= 0.5;
      if (wordCount > 500) score *= 0.8;

      return { chunk, score };
    });

    return scoredChunks
      .sort((a, b) => b.score - a.score)
      .slice(0, maxChunks)
      .map(item => {
        // Store the relevance score in the chunk metadata
        item.chunk.metadata.relevanceScore = item.score;
        return item.chunk;
      });
  }

  /**
   * Combine multiple document summaries
   */
  static combineSummaries(processedDocuments: ProcessedDocument[]): string {
    if (processedDocuments.length === 0) return '';
    if (processedDocuments.length === 1) return processedDocuments[0].summary;

    // Simple concatenation with document names
    return processedDocuments.map(doc =>
      `**${doc.originalDocument.name}**: ${doc.summary}`
    ).join('\n\n');
  }

  /**
   * Extract common topics across multiple documents
   */
  static extractCommonTopics(processedDocuments: ProcessedDocument[]): string[] {
    if (processedDocuments.length === 0) return [];

    const allTopics = processedDocuments.flatMap(doc => doc.keyTopics);
    const topicFrequency = new Map<string, number>();

    allTopics.forEach(topic => {
      topicFrequency.set(topic, (topicFrequency.get(topic) || 0) + 1);
    });

    return Array.from(topicFrequency.entries())
      .filter(([, count]) => count > 1)
      .sort(([, a], [, b]) => b - a)
      .map(([topic]) => topic);
  }

  /**
   * Generate document insights for Studio panel creative tools
   */
  static generateDocumentInsights(processedDocuments: ProcessedDocument[]): {
    insights: string[];
    statistics: {
      totalDocuments: number;
      totalChunks: number;
      averageChunkSize: number;
      totalWordCount: number;
      averageProcessingTime: number;
      commonTopics: string[];
      documentTypes: Record<string, number>;
    };
    creativeSuggestions: string[];
  } {
    if (processedDocuments.length === 0) {
      return {
        insights: [],
        statistics: {
          totalDocuments: 0,
          totalChunks: 0,
          averageChunkSize: 0,
          totalWordCount: 0,
          averageProcessingTime: 0,
          commonTopics: [],
          documentTypes: {}
        },
        creativeSuggestions: []
      };
    }

    // Generate insights
    const insights: string[] = [];

    // Document count insight
    if (processedDocuments.length === 1) {
      insights.push(`Single document loaded with ${processedDocuments[0].chunks.length} chunks.`);
    } else {
      insights.push(`${processedDocuments.length} documents loaded with ${processedDocuments.reduce((sum, doc) => sum + doc.chunks.length, 0)} total chunks.`);
    }

    // Common topics insight
    const commonTopics = this.extractCommonTopics(processedDocuments);
    if (commonTopics.length > 0) {
      insights.push(`Common themes found: ${commonTopics.slice(0, 5).join(', ')}${commonTopics.length > 5 ? '...' : ''}`);
    }

    // Document type insights
    const documentTypes = processedDocuments.reduce((types, doc) => {
      const extension = doc.originalDocument.name.split('.').pop()?.toLowerCase() || 'unknown';
      types[extension] = (types[extension] || 0) + 1;
      return types;
    }, {} as Record<string, number>);

    const typeSummary = Object.entries(documentTypes)
      .map(([type, count]) => `${count} ${type.toUpperCase()} file${count > 1 ? 's' : ''}`)
      .join(', ');
    insights.push(`Document types: ${typeSummary}`);

    // Calculate statistics
    const totalChunks = processedDocuments.reduce((sum, doc) => sum + doc.chunks.length, 0);
    const totalWordCount = processedDocuments.reduce((sum, doc) => sum + doc.metadata.wordCount, 0);
    const totalProcessingTime = processedDocuments.reduce((sum, doc) => sum + doc.metadata.processingTime, 0);
    const averageChunkSize = totalChunks > 0 ?
      processedDocuments.reduce((sum, doc) => sum + doc.metadata.avgChunkSize, 0) / processedDocuments.length : 0;

    const statistics = {
      totalDocuments: processedDocuments.length,
      totalChunks,
      averageChunkSize: Math.round(averageChunkSize),
      totalWordCount,
      averageProcessingTime: Math.round(totalProcessingTime / processedDocuments.length),
      commonTopics,
      documentTypes
    };

    // Generate creative suggestions
    const creativeSuggestions: string[] = [];

    if (commonTopics.length > 0) {
      creativeSuggestions.push(`Create a mind map exploring the connections between: ${commonTopics.slice(0, 3).join(', ')}`);
    }

    if (processedDocuments.length > 1) {
      creativeSuggestions.push(`Generate a comparative analysis between the ${processedDocuments.length} documents`);
    }

    if (totalWordCount > 1000) {
      creativeSuggestions.push(`Create a concise executive summary of all ${totalWordCount} words`);
    }

    creativeSuggestions.push(`Extract key insights and create a visual presentation`);
    creativeSuggestions.push(`Generate a timeline of events or concepts mentioned in the documents`);
    creativeSuggestions.push(`Create a knowledge graph showing relationships between topics`);

    return {
      insights,
      statistics,
      creativeSuggestions
    };
  }

  /**
   * Extract data tables from content
   */
  private static extractTables(content: string): Array<{ headers: string[], rows: string[][] }> {
    const tables: Array<{ headers: string[], rows: string[][] }> = [];
    const lines = content.split('\n');

    let currentTable: { headers: string[], rows: string[][] } | null = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Simple Markdown table detection (| col 1 | col 2 |)
      if (line.startsWith('|') && line.endsWith('|')) {
        const cells = line.split('|')
          .filter((_, index, array) => index > 0 && index < array.length - 1)
          .map(cell => cell.trim());

        if (!currentTable) {
          // Check if the next line is a separator (|---|---|)
          const nextLine = lines[i + 1]?.trim();
          if (nextLine && nextLine.startsWith('|') && nextLine.includes('---')) {
            currentTable = { headers: cells, rows: [] };
            i++; // Skip the separator line
          }
        } else {
          // Verify cell count matches headers
          if (cells.length === currentTable.headers.length) {
            currentTable.rows.push(cells);
          }
        }
      } else if (currentTable) {
        // Table ended
        if (currentTable.rows.length > 0) {
          tables.push(currentTable);
        }
        currentTable = null;
      }
    }

    // Add last table if exists
    if (currentTable && currentTable.rows.length > 0) {
      tables.push(currentTable);
    }

    return tables;
  }
}


