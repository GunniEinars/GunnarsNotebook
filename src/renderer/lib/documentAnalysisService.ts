/**
 * Document Analysis Service
 * 
 * Provides non-blocking document analysis with:
 * - Progress callbacks for UI
 * - Caching for repeated analysis
 * - Cancellation support
 * - Integration with localDocAnalyzer
 */

import { analyzeDocumentLocal } from './localDocAnalyzer';

export interface AnalysisProgress {
    stage: 'initializing' | 'selecting' | 'extracting' | 'complete' | 'error';
    message: string;
    percent: number;
}

export interface DocumentAnalysisResult {
    keyFacts: string[];
    dates: string[];
    decisions: string[];
    actionItems: Array<{ task: string; owner?: string; dueDate?: string }>;
    cached: boolean;
    processingTimeMs: number;
}

// ============================================================================
// CACHING
// ============================================================================

const CACHE_PREFIX = 'docanalysis:';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function hashContent(content: string): string {
    // Simple hash for cache key
    return `${content.slice(0, 32).replace(/\s/g, '_')}_${content.length}`;
}

function getCacheKey(docId: string, content: string): string {
    return `${CACHE_PREFIX}${docId}_${hashContent(content)}`;
}

function getCachedResult(docId: string, content: string): DocumentAnalysisResult | null {
    const key = getCacheKey(docId, content);
    const cached = localStorage.getItem(key);
    if (!cached) return null;

    try {
        const data = JSON.parse(cached);
        if (Date.now() - data.cachedAt > CACHE_TTL_MS) {
            localStorage.removeItem(key);
            return null;
        }
        return data as DocumentAnalysisResult;
    } catch {
        return null;
    }
}

function setCachedResult(docId: string, content: string, result: DocumentAnalysisResult): void {
    const key = getCacheKey(docId, content);
    const data = {
        ...result,
        cachedAt: Date.now(),
    };
    localStorage.setItem(key, JSON.stringify(data));
}

// ============================================================================
// ANALYSIS SERVICE
// ============================================================================

/**
 * Analyze a document with progress tracking and caching.
 * 
 * @param docId - Unique document identifier
 * @param content - Document text content
 * @param onProgress - Callback for progress updates
 * @param signal - Abort signal for cancellation
 * @returns Analysis result
 */
export async function analyzeDocument(
    docId: string,
    content: string,
    onProgress: (progress: AnalysisProgress) => void,
    signal?: AbortSignal
): Promise<DocumentAnalysisResult> {

    // Check cache first
    const cached = getCachedResult(docId, content);
    if (cached) {
        console.log('[DocumentAnalysisService] Returning cached result');
        onProgress({
            stage: 'complete',
            message: 'Retrieved from cache',
            percent: 100,
        });
        return { ...cached, cached: true };
    }

    // Progress: Initializing
    onProgress({
        stage: 'initializing',
        message: 'Preparing document...',
        percent: 10,
    });

    // Check for cancellation
    if (signal?.aborted) {
        throw new DOMException('Analysis cancelled', 'AbortError');
    }

    // Progress: Selecting sections
    onProgress({
        stage: 'selecting',
        message: 'Finding relevant sections...',
        percent: 30,
    });

    // Check for cancellation
    if (signal?.aborted) {
        throw new DOMException('Analysis cancelled', 'AbortError');
    }

    // Progress: Extracting
    onProgress({
        stage: 'extracting',
        message: 'Analyzing document (this takes ~15-20 seconds)...',
        percent: 50,
    });

    // Run the analysis
    const result = await analyzeDocumentLocal(
        content,
        docId,
        undefined, // query - extract everything
        signal
    );

    // Check for cancellation
    if (signal?.aborted) {
        throw new DOMException('Analysis cancelled', 'AbortError');
    }

    // Progress: Complete
    onProgress({
        stage: 'complete',
        message: 'Analysis complete!',
        percent: 100,
    });

    // Convert to our result format
    const analysisResult: DocumentAnalysisResult = {
        keyFacts: result.keyFacts,
        dates: result.dates,
        decisions: result.decisions,
        actionItems: result.actionItems,
        cached: false,
        processingTimeMs: result.processingTimeMs,
    };

    // Cache the result
    setCachedResult(docId, content, analysisResult);

    return analysisResult;
}

/**
 * Clear analysis cache for a document
 */
export function clearAnalysisCache(docId: string): void {
    const prefix = `${CACHE_PREFIX}${docId}_`;
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) {
            localStorage.removeItem(key);
        }
    }
}

/**
 * Get cache statistics
 */
export function getAnalysisCacheStats(): { entries: number; oldestEntry: number | null } {
    let entries = 0;
    let oldest: number | null = null;

    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(CACHE_PREFIX)) {
            try {
                const data = JSON.parse(localStorage.getItem(key)!);
                entries++;
                if (!oldest || data.cachedAt < oldest) {
                    oldest = data.cachedAt;
                }
            } catch {
                // Ignore invalid entries
            }
        }
    }

    return { entries, oldestEntry: oldest };
}



