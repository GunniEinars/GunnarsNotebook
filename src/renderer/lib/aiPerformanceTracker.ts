/**
 * AI Performance Tracker — Records AI service performance metrics
 *
 * Tracks response times, costs, token usage, and success rates for all AI providers.
 * Automatically records metrics for each AI request/response cycle.
 *
 * Usage:
 *   import { trackAiPerformance } from './aiPerformanceTracker';
 *
 *   const result = await trackAiPerformance('openrouter', 'gpt-4', 'chat', async () => {
 *     return await makeApiCall();
 *   });
 */

export interface AiPerformanceData {
    model_name: string;
    provider: string;
    response_time_ms: number;
    tokens_used?: number;
    cost_usd?: number;
    success: boolean;
    error_message?: string;
    request_type: string;
}

/**
 * Track AI performance for a given operation
 */
export async function trackAiPerformance<T>(
    provider: string,
    model: string,
    requestType: string,
    operation: () => Promise<T>,
    calculateTokens?: (result: T) => number,
    calculateCost?: (result: T) => number
): Promise<T> {
    const startTime = Date.now();

    try {
        const result = await operation();
        const responseTime = Date.now() - startTime;

        // Calculate metrics
        const tokensUsed = calculateTokens ? calculateTokens(result) : undefined;
        const cost = calculateCost ? calculateCost(result) : undefined;

        // Record successful performance
        await recordPerformance({
            model_name: model,
            provider,
            response_time_ms: responseTime,
            tokens_used: tokensUsed,
            cost_usd: cost,
            success: true,
            request_type: requestType
        });

        return result;

    } catch (error) {
        const responseTime = Date.now() - startTime;

        // Record failed performance
        await recordPerformance({
            model_name: model,
            provider,
            response_time_ms: responseTime,
            success: false,
            error_message: error instanceof Error ? error.message : String(error),
            request_type: requestType
        });

        throw error;
    }
}

/**
 * Record ONE streamed request, with its real duration and real outcome.
 *
 * `trackAiPerformance` times the operation it is given, which is the right
 * shape for a blocking call and the wrong one for a stream: both cloud
 * adapters called it from a `finally` block wrapping
 * `async () => ({ response, model })` — an operation that resolves instantly —
 * so **every streamed turn recorded `0ms`, and recorded `success` even when
 * the stream had just thrown**, adding a second contradictory failure row
 * from the outer catch.
 *
 * That made the AI requests panel actively misleading on exactly the failure
 * it exists to diagnose: four empty Atlas answers showed as four `0ms`
 * successes, and the only usable signal left was that the token count was
 * blank.
 */
export async function recordStreamPerformance(input: {
    provider: string;
    model: string;
    responseTimeMs: number;
    responseText: string;
    tokens: number;
    costUsd: number;
    error?: unknown;
}): Promise<void> {
    await recordPerformance({
        model_name: input.model,
        provider: input.provider,
        response_time_ms: input.responseTimeMs,
        tokens_used: input.error ? undefined : input.tokens,
        cost_usd: input.error ? undefined : input.costUsd,
        success: !input.error,
        error_message: input.error
            ? (input.error instanceof Error ? input.error.message : String(input.error))
            : undefined,
        request_type: 'stream_chat',
    });
}

/**
 * Record performance data to the backend
 */
async function recordPerformance(data: AiPerformanceData): Promise<void> {
    try {
        const { tauriAdapter } = await import('./tauriAdapter');
        await tauriAdapter.invoke('ai:performanceCreate', data);
    } catch (error) {
        console.warn('[AiPerformanceTracker] Failed to record performance:', error);
        // Don't throw - performance tracking should not break the main flow
    }
}

import { getModelPricing, calculateCost } from './pricingConfig';

/**
 * Calculate token usage from OpenRouter response
 */
export function calculateOpenRouterTokens(response: any): number {
    if (response.usage?.total_tokens) {
        return response.usage.total_tokens;
    }
    // Estimate based on text length if no usage data
    if (response.response) {
        return Math.ceil(response.response.length / 4); // Rough estimate
    }
    return 0;
}

/**
 * Calculate cost from OpenRouter response
 */
export function calculateOpenRouterCost(response: any, model: string): number {
    const tokens = calculateOpenRouterTokens(response);
    if (tokens === 0) return 0;

    // Try exact model match first, then provider fallback
    const pricing = getModelPricing('openrouter', model);
    if (pricing) {
        // OpenRouter provides total tokens, assume 20% input / 80% output split
        const inputTokens = Math.round(tokens * 0.2);
        const outputTokens = tokens - inputTokens;
        return calculateCost(pricing, inputTokens, outputTokens);
    }

    return 0;
}

/**
 * Calculate token usage from Gemini response
 */
export function calculateGeminiTokens(response: any): number {
    if (response.usage?.totalTokenCount) {
        return response.usage.totalTokenCount;
    }
    // Estimate based on text length if no usage data
    if (response.response) {
        return Math.ceil(response.response.length / 4); // Rough estimate
    }
    return 0;
}

/**
 * Calculate cost from Gemini response
 */
export function calculateGeminiCost(response: any, model: string): number {
    const tokens = calculateGeminiTokens(response);
    if (tokens === 0) return 0;

    const pricing = getModelPricing('gemini', model);
    if (pricing && response.usage) {
        // Gemini provides separate input/output token counts
        const inputTokens = response.usage.promptTokenCount || 0;
        const outputTokens = response.usage.candidatesTokenCount || 0;
        return calculateCost(pricing, inputTokens, outputTokens);
    } else if (pricing) {
        // Fallback: assume 20% input / 80% output split
        const inputTokens = Math.round(tokens * 0.2);
        const outputTokens = tokens - inputTokens;
        return calculateCost(pricing, inputTokens, outputTokens);
    }

    return 0;
}

/**
 * Calculate token usage from Ollama response
 */
export function calculateOllamaTokens(response: any): number {
    // Ollama doesn't provide token counts in a standard way
    // Estimate based on text length - this is approximate
    if (response.response) {
        return Math.ceil(response.response.length / 4);
    }
    return 0;
}