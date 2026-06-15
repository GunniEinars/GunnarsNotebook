/**
 * Document Notes Cache System
 *
 * Purpose: Transform document content into structured notes that the model
 * can reference across multiple turns without carrying the full document context.
 *
 * Flow:
 * 1. First query for a document → RAG retrieves chunks → Model generates structured notes
 * 2. Notes are cached keyed by (conversationId, docId, docHash)
 * 3. Subsequent queries → Inject cached notes (300-600 tokens) instead of raw chunks
 *
 * Benefits:
 * - Reduces context size from 1000+ tokens to ~400 tokens
 * - Model "remembers" document content across conversational turns
 * - No expensive re-querying of RAG for every turn
 *
 * Cache Structure:
 * {
 *   key: "convId_docId_hash",
 *   notes: {
 *     keyFacts: string[],
 *     dates: string[],
 *     decisions: string[],
 *     obligations: string[],
 *     actionItems: string[]
 *   },
 *   createdAt: timestamp,
 *   accessedAt: timestamp
 * }
 */

import { analyzeDocumentLocal } from './localDocAnalyzer';

interface DocNotes {
    keyFacts: string[];
    dates: string[];
    decisions: string[];
    obligations: string[];
    actionItems: string[];
    summary: string;
}

interface CachedDocNotes {
    notes: DocNotes;
    originalLength: number; // Length of raw chunks
    notesLength: number; // Length of generated notes
    createdAt: number;
    accessedAt: number;
    accessCount: number;
}

const CACHE_PREFIX = 'docnotes:';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Generate a cache key for document notes
 */
function generateCacheKey(conversationId: string, docId: string, contentHash?: string): string {
    const hash = contentHash || 'default';
    return `${CACHE_PREFIX}${conversationId}_${docId}_${hash}`;
}

/**
 * Generate a simple hash of content for cache invalidation
 */
function hashContent(content: string): string {
    // Simple hash: first 32 chars of content + length
    return `${content.slice(0, 32).replace(/\s/g, '_')}_${content.length}`;
}

/**
 * Check if notes exist in cache
 */
export function hasDocNotes(
    conversationId: string,
    docId: string,
    content?: string
): boolean {
    const key = generateCacheKey(conversationId, docId, content ? hashContent(content) : undefined);
    const cached = localStorage.getItem(key);
    if (!cached) return false;

    try {
        const data: CachedDocNotes = JSON.parse(cached);
        // Check TTL
        if (Date.now() - data.createdAt > CACHE_TTL_MS) {
            localStorage.removeItem(key);
            return false;
        }
        return true;
    } catch {
        return false;
    }
}

/**
 * Get cached document notes
 */
export function getDocNotes(
    conversationId: string,
    docId: string,
    content?: string
): DocNotes | null {
    const key = generateCacheKey(conversationId, docId, content ? hashContent(content) : undefined);
    const cached = localStorage.getItem(key);
    if (!cached) return null;

    try {
        const data: CachedDocNotes = JSON.parse(cached);

        // Check TTL
        if (Date.now() - data.createdAt > CACHE_TTL_MS) {
            localStorage.removeItem(key);
            return null;
        }

        // Update access stats
        data.accessedAt = Date.now();
        data.accessCount++;
        localStorage.setItem(key, JSON.stringify(data));

        return data.notes;
    } catch {
        return null;
    }
}

/**
 * Cache document notes
 */
export function setDocNotes(
    conversationId: string,
    docId: string,
    notes: DocNotes,
    originalLength: number,
    content?: string
): void {
    const key = generateCacheKey(conversationId, docId, content ? hashContent(content) : undefined);
    const cached: CachedDocNotes = {
        notes,
        originalLength,
        notesLength: JSON.stringify(notes).length,
        createdAt: Date.now(),
        accessedAt: Date.now(),
        accessCount: 1
    };
    localStorage.setItem(key, JSON.stringify(cached));
}

/**
 * Clear all doc notes cache for a conversation
 */
export function clearDocNotesCache(conversationId: string): void {
    const prefix = `${CACHE_PREFIX}${conversationId}_`;
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) {
            localStorage.removeItem(key);
        }
    }
}

/**
 * Generate structured notes from document content using staged local extraction
 * 
 * Uses the local document analyzer which:
 * 1. Selects relevant sections (deterministic)
 * 2. Runs constrained extraction passes (one category per pass)
 * 3. Merges results in code
 * 4. Returns compact structured result
 * 
 * This replaces the old one-shot synthesis approach which failed on 4B CPU model.
 */
export async function generateDocNotes(
    docContent: string,
    docName: string,
    signal?: AbortSignal
): Promise<DocNotes> {
    console.log('[DocNotesCache] Using staged local extraction for:', docName);

    try {
        // Use the new staged local analyzer
        const result = await analyzeDocumentLocal(
            docContent,
            docName,
            'key facts dates decisions action items',  // Focus query
            signal
        );

        // Convert to DocNotes format (actionItems need string conversion)
        return {
            keyFacts: result.keyFacts,
            dates: result.dates,
            decisions: result.decisions,
            obligations: [],  // Not extracted in new pipeline (too expensive for local)
            actionItems: result.actionItems.map(a =>
                a.owner ? `${a.task} (${a.owner})` : a.task
            ),
            summary: result.summary || 'Document content cached'
        };
    } catch (error) {
        console.error('[DocNotesCache] Staged extraction failed, trying fallback:', error);

        // Fallback: return empty structure (don't try one-shot again)
        return {
            keyFacts: [],
            dates: [],
            decisions: [],
            obligations: [],
            actionItems: [],
            summary: 'Document content cached (extraction failed)'
        };
    }
}

/**
 * Format doc notes for inclusion in prompt
 * Returns a compact string representation (~300-500 tokens)
 */
export function formatDocNotes(notes: DocNotes): string {
    const parts: string[] = [];

    if (notes.summary) {
        parts.push(`## Summary\n${notes.summary}`);
    }

    if (notes.keyFacts?.length > 0) {
        parts.push(`## Key Facts\n${notes.keyFacts.map(f => `- ${f}`).join('\n')}`);
    }

    if (notes.dates?.length > 0) {
        parts.push(`## Important Dates\n${notes.dates.map(d => `- ${d}`).join('\n')}`);
    }

    if (notes.decisions?.length > 0) {
        parts.push(`## Decisions\n${notes.decisions.map(d => `- ${d}`).join('\n')}`);
    }

    if (notes.actionItems?.length > 0) {
        parts.push(`## Action Items\n${notes.actionItems.map(a => `- ${a}`).join('\n')}`);
    }

    if (notes.obligations?.length > 0) {
        parts.push(`## Obligations\n${notes.obligations.map(o => `- ${o}`).join('\n')}`);
    }

    return parts.join('\n\n');
}

/**
 * Get or generate doc notes
 * Returns formatted notes ready for prompt injection
 */
export async function getOrGenerateDocNotes(
    conversationId: string,
    docId: string,
    docContent: string,
    docName: string,
    signal?: AbortSignal
): Promise<{ notes: string; fromCache: boolean }> {
    // Check cache first
    const cached = getDocNotes(conversationId, docId, docContent);
    if (cached) {
        return {
            notes: formatDocNotes(cached),
            fromCache: true
        };
    }

    // Generate fresh notes
    const notes = await generateDocNotes(docContent, docName, signal);

    // Cache the result
    setDocNotes(conversationId, docId, notes, docContent.length, docContent);

    return {
        notes: formatDocNotes(notes),
        fromCache: false
    };
}

/**
 * Get cache statistics for debugging
 */
export function getDocNotesCacheStats(): {
    totalEntries: number;
    totalSize: number;
    avgCompression: number;
} {
    let entries = 0;
    let totalSize = 0;
    let totalOriginalSize = 0;

    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(CACHE_PREFIX)) {
            const cached = localStorage.getItem(key);
            if (cached) {
                try {
                    const data: CachedDocNotes = JSON.parse(cached);
                    entries++;
                    totalSize += data.notesLength;
                    totalOriginalSize += data.originalLength;
                } catch {
                    // Ignore invalid entries
                }
            }
        }
    }

    const avgCompression = totalOriginalSize > 0
        ? ((totalOriginalSize - totalSize) / totalOriginalSize) * 100
        : 0;

    return {
        totalEntries: entries,
        totalSize,
        avgCompression
    };
}



