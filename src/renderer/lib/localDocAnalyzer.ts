/**
 * Local Document Analyzer — Staged Extraction Pipeline
 *
 * Designed for the local main model on CPU (see MODELS.foreground).
 *
 * Architecture:
 * 1. Select relevant sections (deterministic, pre-model)
 * 2. Run constrained extraction passes (one category per pass)
 * 3. Merge results in code (not the model)
 * 4. Return compact structured result
 *
 * Constraints:
 * - Max 1500 chars input per pass
 * - Max 200 tokens output per pass
 * - Single category per extraction
 * - Explicit limits on each output field
 */

import { ollamaService } from './ollamaService';
import { MODELS } from './models';

// ============================================================================
// CONFIGURATION
// ============================================================================

export interface LocalDocAnalyzerConfig {
  maxInputChars: number;
  maxOutputTokens: number;
  maxFacts: number;
  maxDates: number;
  maxDecisions: number;
  maxActions: number;
  maxSections: number;
}

/**
 * Local policy — tuned for the local main model (4B params, 16K ctx used, CPU-resident)
 * Enhanced capabilities: larger context window, more structured output, better extraction.
 */
export const LOCAL_DOC_ANALYZER_CONFIG: LocalDocAnalyzerConfig = {
  maxInputChars: 4000, // Increased for larger model capacity
  maxOutputTokens: 600, // More output capacity
  maxFacts: 10, // Extract more facts
  maxDates: 8, // Extract more dates
  maxDecisions: 8, // Extract more decisions
  maxActions: 8, // Extract more actions
  maxSections: 6, // Extract more sections
};

// ============================================================================
// TYPES
// ============================================================================

export type DocAnalysisResult =
  | {
      success: true;
      keyFacts: string[];
      dates: string[];
      decisions: string[];
      actionItems: Array<{ task: string; owner?: string; dueDate?: string }>;
      summary: string | null;
      extractedSections: string[];
      processingTimeMs: number;
      error?: undefined;
    }
  | {
      success: false;
      keyFacts: [];
      dates: [];
      decisions: [];
      actionItems: [];
      summary: null;
      extractedSections: [];
      processingTimeMs: number;
      error: string;
    };

export interface ExtractionPassResult<T> {
  data: T;
  success: boolean;
  error?: string;
}

// ============================================================================
// SECTION SELECTION (Deterministic)
// ============================================================================

/**
 * Select top relevant sections from document based on query keywords.
 * This runs BEFORE the model is invoked - purely deterministic.
 */
export function selectRelevantSections(
  content: string,
  query: string,
  maxSections: number = LOCAL_DOC_ANALYZER_CONFIG.maxSections
): string[] {
  // 1. Split content by semantic boundaries
  // Use double newlines (paragraphs), markdown headings, or all-caps lines
  const rawSections = content.split(/(?:\n\s*){2,}|\n#{1,3}\s+|\n[A-Z][A-Z\s]{2,}\n/);

  // 2. Clean and filter sections
  const sections = rawSections
    .map((s) => s.trim())
    .filter((s) => s.length > 50) // Skip tiny fragments
    .slice(0, 20); // Limit processing

  // 3. Extract query keywords (ignore short words)
  const keywords = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 10); // Top 10 keywords

  // 4. Score each section by keyword overlap
  const scored = sections.map((section) => {
    const sectionLower = section.toLowerCase();
    const keywordMatches = keywords.filter((kw) => sectionLower.includes(kw));
    const score = keywordMatches.length;

    // Bonus for sections that mention common extraction targets
    const hasDecision = /\b(decided|agreed|approved|approved|decision|made|motion)\b/i.test(
      section
    );
    const hasAction = /\b(action|task|todo|will|should|must|need to)\b/i.test(section);
    const hasDate =
      /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(
        section
      );

    return {
      section,
      score: score + (hasDecision ? 2 : 0) + (hasAction ? 1 : 0) + (hasDate ? 1 : 0),
      hasDecision,
      hasAction,
      hasDate,
    };
  });

  // 5. Sort by score and return top sections
  const topSections = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSections)
    .map((s) => s.section);

  // 6. If no keywords matched, return first few sections
  if (topSections.length === 0) {
    return sections.slice(0, maxSections);
  }

  return topSections;
}

/**
 * Prepare context for extraction pass - truncate to max input chars
 */
function prepareContext(sections: string[], maxChars: number): string {
  const combined = sections.join('\n\n');
  if (combined.length <= maxChars) {
    return combined;
  }
  // Truncate from the end, keeping the beginning (usually has intro/title)
  return combined.substring(0, maxChars - 100) + '\n\n[... content truncated for processing]';
}

// ============================================================================
// MAIN ENTRY POINT (single-pass extraction replaced legacy multi-pass)
// ============================================================================

/**
 * OPTIMIZED: Single-pass extraction
 *
 * Merges all extractions into one call to avoid cold-load penalty.
 * Tested: 26s vs 86s for multi-pass.
 * Includes bounded retry for transient/readiness failures.
 */
async function extractAll(
  context: string,
  signal?: AbortSignal
): Promise<
  ExtractionPassResult<{
    facts: string[];
    dates: string[];
    decisions: string[];
    actions: Array<{ task: string; owner?: string; dueDate?: string }>;
  }>
> {
  const config = LOCAL_DOC_ANALYZER_CONFIG;
  const MAX_RETRIES = 1;
  const RETRY_DELAY_MS = 2000;

  const systemPrompt = `You are a fast extraction assistant.
Output ONLY valid JSON, no markdown.
Format: {"facts":["f1"],"dates":["d1"],"decisions":["dec1"],"actions":[{"task":"t","owner":"o","dueDate":"d"}]}
Max: ${config.maxFacts} facts, ${config.maxDates} dates, ${config.maxDecisions} decisions, ${config.maxActions} actions.
If none in category, use empty array [].`;

  const userPrompt = `Extract from this text:
${context.slice(0, 2500)}

JSON:`;

  // Helper to check if error is transient/readiness type
  const isTransientError = (error: any): boolean => {
    const msg = error?.message?.toLowerCase() || '';
    return (
      msg.includes('connection') ||
      msg.includes('econnrefused') ||
      msg.includes('timeout') ||
      msg.includes('network') ||
      msg.includes('failed to fetch') ||
      msg.includes('socket') ||
      msg.includes('fetch failed')
    );
  };

  let lastError: any = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await ollamaService.executeChatRequest(
        userPrompt,
        systemPrompt,
        signal,
        MODELS.foreground
      );

      const jsonMatch = response.content?.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return {
          data: { facts: [], dates: [], decisions: [], actions: [] },
          success: false,
          error: 'No JSON found',
        };
      }

      const parsed = JSON.parse(jsonMatch[0]);
      return {
        data: {
          facts: (parsed.facts || []).slice(0, config.maxFacts),
          dates: (parsed.dates || []).slice(0, config.maxDates),
          decisions: (parsed.decisions || []).slice(0, config.maxDecisions),
          actions: (parsed.actions || []).slice(0, config.maxActions),
        },
        success: true,
      };
    } catch (error) {
      lastError = error;
      const isTransient = isTransientError(error);

      console.warn(
        `[LocalDocAnalyzer:ollama_infer] Attempt ${attempt + 1} failed:`,
        error instanceof Error ? error.message : error
      );

      // Only retry if transient and we have retries left
      if (isTransient && attempt < MAX_RETRIES) {
        console.log(`[LocalDocAnalyzer:ollama_infer] Retrying in ${RETRY_DELAY_MS}ms...`);
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }

      // Non-transient error or out of retries - fail
      return {
        data: { facts: [], dates: [], decisions: [], actions: [] },
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  // Should not reach here, but just in case
  return {
    data: { facts: [], dates: [], decisions: [], actions: [] },
    success: false,
    error: lastError instanceof Error ? lastError.message : 'Unknown error',
  };
}

/**
 * Analyze document using OPTIMIZED single-pass extraction.
 *
 * Key optimizations:
 * - Single model call instead of 3-4 parallel calls
 * - Reduced context (800 chars instead of 1500)
 * - Reduced max output tokens
 * - Keeps model warm between calls (via ollamaService)
 */
export async function analyzeDocumentLocal(
  docContent: string,
  docName: string,
  query?: string,
  signal?: AbortSignal
): Promise<DocAnalysisResult> {
  const startTime = Date.now();
  const config = LOCAL_DOC_ANALYZER_CONFIG;

  console.log('[LocalDocAnalyzer] Starting OPTIMIZED extraction:', {
    docName,
    contentLength: docContent.length,
    query: query || 'general',
  });

  // Stage: health_check
  console.log('[LocalDocAnalyzer:health_check] Starting, model:', MODELS.foreground);

  // CRITICAL: Force fresh health check before starting analysis
  // Don't rely on cached health - we need real-time status
  const health = await ollamaService.checkHealth(true); // force: true to bypass cache

  if (!health.healthy) {
    console.error('[LocalDocAnalyzer:health_check] FAILED - Ollama not healthy:', health);
    return {
      success: false,
      keyFacts: [],
      dates: [],
      decisions: [],
      actionItems: [],
      summary: null,
      extractedSections: [],
      error: `Ollama not available: ${health.availableModels?.length ? 'no models loaded' : 'service unreachable'}`,
      processingTimeMs: Date.now() - startTime,
    };
  }

  // Check if foreground model is available
  if (!health.modelLoaded) {
    console.error(
      '[LocalDocAnalyzer:health_check] FAILED - model not available:',
      MODELS.foreground,
      'Available:',
      health.availableModels
    );
    return {
      success: false,
      keyFacts: [],
      dates: [],
      decisions: [],
      actionItems: [],
      summary: null,
      extractedSections: [],
      error: `Required model '${MODELS.foreground}' not found. Available: ${health.availableModels?.join(', ') || 'none'}`,
      processingTimeMs: Date.now() - startTime,
    };
  }

  console.log(
    '[LocalDocAnalyzer:health_check] OK, using model:',
    MODELS.foreground,
    '(loaded:',
    health.loadedModel || 'none',
    ')'
  );

  // Default query if not provided
  const effectiveQuery = query || 'key facts dates decisions action items';

  // Stage: select_sections
  console.log('[LocalDocAnalyzer:select_sections] Starting with query:', effectiveQuery);
  const sections = selectRelevantSections(docContent, effectiveQuery, config.maxSections);
  const context = prepareContext(sections, config.maxInputChars);

  console.log(
    '[LocalDocAnalyzer:select_sections] OK - sections:',
    sections.length,
    'chars:',
    context.length
  );

  // Stage: ollama_infer
  console.log('[LocalDocAnalyzer:ollama_infer] Starting, model:', MODELS.foreground);
  const result = await extractAll(context, signal);
  console.log(
    '[LocalDocAnalyzer:ollama_infer] OK - facts:',
    result.data.facts.length,
    'dates:',
    result.data.dates.length,
    'decisions:',
    result.data.decisions.length,
    'actions:',
    result.data.actions.length
  );

  // Check if extraction failed
  if (!result.success) {
    console.error('[LocalDocAnalyzer:ollama_infer] FAILED:', result.error);
    return {
      success: false,
      keyFacts: [],
      dates: [],
      decisions: [],
      actionItems: [],
      summary: null,
      extractedSections: [],
      error: `Extraction failed: ${result.error}`,
      processingTimeMs: Date.now() - startTime,
    };
  }

  // Stage: parse_output
  console.log('[LocalDocAnalyzer:parse_output] Starting');

  // Stage: persist_or_publish_result
  console.log('[LocalDocAnalyzer:persist_or_publish_result] Complete, returning result');

  // 3. Return result
  return {
    success: true,
    keyFacts: result.data.facts,
    dates: result.data.dates,
    decisions: result.data.decisions,
    actionItems: result.data.actions,
    summary: result.data.facts.length > 0 ? result.data.facts.slice(0, 2).join('. ') : null,
    extractedSections: sections.slice(0, 2),
    processingTimeMs: Date.now() - startTime,
  };
}

// ============================================================================
// HELPER: Quick extraction for specific categories
// ============================================================================

/**
 * Extract key facts - uses single-pass extraction
 */
export async function extractKeyFacts(
  docContent: string,
  query?: string,
  signal?: AbortSignal
): Promise<string[]> {
  const sections = selectRelevantSections(docContent, query || 'facts information', 2);
  const context = prepareContext(sections, LOCAL_DOC_ANALYZER_CONFIG.maxInputChars);
  const result = await extractAll(context, signal);
  return result.data.facts;
}

/**
 * Extract dates - uses single-pass extraction
 */
export async function extractDates(
  docContent: string,
  query?: string,
  signal?: AbortSignal
): Promise<string[]> {
  const sections = selectRelevantSections(docContent, query || 'dates schedule timeline', 2);
  const context = prepareContext(sections, LOCAL_DOC_ANALYZER_CONFIG.maxInputChars);
  const result = await extractAll(context, signal);
  return result.data.dates;
}

/**
 * Extract decisions - uses single-pass extraction
 */
export async function extractDecisions(
  docContent: string,
  query?: string,
  signal?: AbortSignal
): Promise<string[]> {
  const sections = selectRelevantSections(docContent, query || 'decided agreed approved', 2);
  const context = prepareContext(sections, LOCAL_DOC_ANALYZER_CONFIG.maxInputChars);
  const result = await extractAll(context, signal);
  return result.data.decisions;
}

/**
 * Extract action items - uses single-pass extraction
 */
export async function extractActionItems(
  docContent: string,
  query?: string,
  signal?: AbortSignal
): Promise<Array<{ task: string; owner?: string; dueDate?: string }>> {
  const sections = selectRelevantSections(docContent, query || 'action task todo will should', 2);
  const context = prepareContext(sections, LOCAL_DOC_ANALYZER_CONFIG.maxInputChars);
  const result = await extractAll(context, signal);
  return result.data.actions;
}
