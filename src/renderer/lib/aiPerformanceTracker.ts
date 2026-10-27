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
 *
 * A11 (v3.79.21) — this is also the transport chokepoint that feeds the
 * credential-scoped cloud health used by the header status chip. A real 401/403
 * on an ordinary turn must flip the chip to "Credential rejected" within that
 * call, not wait for a later periodic probe (see cloudHealth.ts).
 */

import { recordProviderSuccess, recordProviderFailure } from './cloudHealth';

/** Provider names whose health the status chip reads. */
const CLOUD_PROVIDERS = new Set(['openrouter', 'gemini', 'deepseek', 'openai-compatible']);

export interface AiPerformanceData {
    model_name: string;
    provider: string;
    response_time_ms: number;
    /** TOTAL tokens (input + output). */
    tokens_used?: number;
    /**
     * INPUT tokens, stored in the table's pre-existing, previously-unused
     * `token_count` column (no migration — the column has existed since the
     * table was created and nothing has ever read or written it).
     *
     * Kept because a single total cannot be priced: this model's output rate is
     * 6x its input rate, so `tokens_used` alone can only ever produce a blended
     * guess. With the split, cost comes from the provider's real input/output
     * rates and the two are reported separately.
     */
    prompt_tokens?: number;
    cost_usd?: number;
    success: boolean;
    error_message?: string;
    request_type: string;
}

/**
 * Real usage, when the provider reported it.
 *
 * `reported: false` means the numbers were ESTIMATED from text length, which
 * cannot see the prompt at all and therefore undercounts a chat turn by an
 * order of magnitude. Callers must not present the two as equivalent.
 */
export interface ProviderUsage {
    inputTokens: number;
    outputTokens: number;
    reported: boolean;
    /**
     * Input tokens the provider served from its prompt cache, when it reports
     * the split (DeepSeek: `prompt_cache_hit_tokens`). Absent means unknown —
     * and an unknown split is priced as a cache MISS, the conservative side.
     */
    cacheHitInputTokens?: number;
    /**
     * Reasoning tokens the provider broke out of the completion total, when it
     * reports them (OpenRouter: `completion_tokens_details.reasoning_tokens`).
     * Absent means the provider did not state a split — never zero. Lets the app
     * measure reasoning cost vs visible-output cost without a second field.
     */
    reasoningTokens?: number;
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
    calculateCost?: (result: T) => number,
    /**
     * INPUT tokens. A non-streaming provider response carries the split
     * (`prompt_tokens` / `promptTokenCount`); persisting only the total left
     * every `chat()` row — including the bounded Skill inference — unable to
     * report input and output separately, while the stream path stored both.
     * Omit when the provider reported no split; the column then stays NULL,
     * which is honest: an unknown split is not zero.
     */
    calculateInputTokens?: (result: T) => number | undefined
): Promise<T> {
    const startTime = Date.now();

    try {
        const result = await operation();
        const responseTime = Date.now() - startTime;

        // Calculate metrics
        const tokensUsed = calculateTokens ? calculateTokens(result) : undefined;
        const cost = calculateCost ? calculateCost(result) : undefined;
        const inputTokens = calculateInputTokens ? calculateInputTokens(result) : undefined;

        // Record successful performance
        await recordPerformance({
            model_name: model,
            provider,
            response_time_ms: responseTime,
            tokens_used: tokensUsed,
            prompt_tokens: inputTokens,
            cost_usd: cost,
            success: true,
            request_type: requestType
        });

        // A successful real turn clears a prior credential rejection for this
        // provider — the chip may only stay red until a real request succeeds.
        if (CLOUD_PROVIDERS.has(provider)) recordProviderSuccess(provider);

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

        // A 401/403 (or any classified failure) on an ordinary turn must update
        // the credential-scoped health immediately, not wait for a probe. A
        // user-initiated abort is not a provider failure and must not turn the
        // health chip red.
        const aborted = error instanceof Error && error.name === 'AbortError';
        if (CLOUD_PROVIDERS.has(provider) && !aborted) {
            recordProviderFailure(provider, error, model);
        }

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
    /** Provider-reported usage when the transport supplied it; else undefined. */
    usage?: ProviderUsage;
    error?: unknown;
    /**
     * The consumer aborted the stream (a Stop, or a timeout that cancelled the
     * request). An abandoned stream is not a completed request, even when it
     * had already produced some text — recording it as a success is exactly the
     * false outcome the AI requests panel exists to expose.
     */
    cancelled?: boolean;
}): Promise<void> {
    const cancelled =
        input.cancelled === true ||
        (input.error instanceof Error && input.error.name === 'AbortError');
    if (cancelled) {
        // Cancellation is a real outcome, not a provider failure: the
        // credential health chip must not turn red because the user pressed
        // Stop.
        await recordPerformance({
            model_name: input.model,
            provider: input.provider,
            response_time_ms: input.responseTimeMs,
            success: false,
            error_message: 'Request cancelled by the user.',
            request_type: 'stream_chat',
        });
        return;
    }

    if (input.error) {
        if (CLOUD_PROVIDERS.has(input.provider)) recordProviderFailure(input.provider, input.error, input.model);
        await recordPerformance({
            model_name: input.model,
            provider: input.provider,
            response_time_ms: input.responseTimeMs,
            success: false,
            error_message:
                input.error instanceof Error ? input.error.message : String(input.error),
            request_type: 'stream_chat',
        });
        return;
    }

    const usage =
        input.usage ??
        // Nothing was reported: fall back to a text-length estimate, which sees
        // the OUTPUT only. Marked as estimated by construction — the caller
        // cannot mistake it for provider usage because `reported` is false.
        {
            inputTokens: 0,
            outputTokens: Math.ceil(input.responseText.length / 4),
            reported: false,
        };

    const tokens = usage.inputTokens + usage.outputTokens;
    await recordPerformance({
        model_name: input.model,
        provider: input.provider,
        response_time_ms: input.responseTimeMs,
        tokens_used: tokens || undefined,
        prompt_tokens: usage.reported ? usage.inputTokens : undefined,
        cost_usd: costForUsage(input.provider, input.model, usage) || undefined,
        success: true,
        request_type: 'stream_chat',
    });
    // A streamed turn that produced output clears a prior rejection for this
    // provider. (A provider that answered with nothing at all is recorded as a
    // failure by the callers, so it never reaches here as a success.)
    if (CLOUD_PROVIDERS.has(input.provider)) recordProviderSuccess(input.provider);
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

import { getModelPricing, calculateCost, deepseekUsageCost } from './pricingConfig';

/**
 * OpenRouter usage → a split, without inventing one where the provider gave
 * exact numbers.
 *
 * The previous code took `total_tokens` and then ASSUMED 20% input / 80% output.
 * For a chat turn that is backwards — the prompt dominates (a tool follow-up
 * measured ~8.2k input against ~200 output) — and it silently mispriced every
 * call. `prompt_tokens`/`completion_tokens` are present on OpenRouter
 * responses and were being read past.
 */
export function openRouterUsage(response: any): ProviderUsage {
    const u = response?.usage;
    const input = Number(u?.prompt_tokens) || 0;
    const output = Number(u?.completion_tokens) || 0;
    // The reasoning split, when the provider nested it in the completion detail.
    // `null` (absent) is preserved as undefined — an unknown split is not zero.
    const reasoningRaw =
        u?.completion_tokens_details?.reasoning_tokens ?? u?.reasoning_tokens;
    const reasoning = Number.isFinite(Number(reasoningRaw)) && reasoningRaw != null ? Number(reasoningRaw) : undefined;
    if (input + output > 0) {
        return {
            inputTokens: input,
            outputTokens: output,
            reported: true,
            ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {}),
        };
    }

    // Only a total was reported. Keep the real total and estimate the output
    // side; the remainder is input. Better than discarding a real number.
    const total = Number(u?.total_tokens) || 0;
    const estOutput = response?.response ? Math.ceil(String(response.response).length / 4) : 0;
    if (total > 0) {
        return { inputTokens: Math.max(0, total - estOutput), outputTokens: estOutput, reported: true };
    }
    return { inputTokens: 0, outputTokens: estOutput, reported: false };
}

/** Gemini `usageMetadata` → a split. Gemini reports input and output separately. */
export function geminiUsage(response: any): ProviderUsage {
    const u = response?.usage;
    const input = Number(u?.promptTokenCount) || 0;
    const output = Number(u?.candidatesTokenCount) || 0;
    if (input + output > 0) return { inputTokens: input, outputTokens: output, reported: true };
    const estOutput = response?.response ? Math.ceil(String(response.response).length / 4) : 0;
    return { inputTokens: 0, outputTokens: estOutput, reported: false };
}

/** Price a split against the provider's own input/output rates. */
export function costForUsage(provider: string, model: string, usage: ProviderUsage): number {
    // DeepSeek Direct is time-of-day priced (peak/off-peak in UTC) and bills
    // cache hits separately, so it must not go through the single-rate table —
    // the timestamp here is the moment the request completed, which is the tier
    // under which the provider billed it.
    if (provider === 'deepseek') {
        return deepseekUsageCost(
            usage.inputTokens,
            usage.outputTokens,
            Date.now(),
            usage.reported ? usage.cacheHitInputTokens : undefined,
            model,
        ).costUsd;
    }
    const pricing = getModelPricing(provider, model);
    if (!pricing) return 0;
    return calculateCost(pricing, usage.inputTokens, usage.outputTokens);
}

/** Total tokens (input + output) for a response. */
export function calculateOpenRouterTokens(response: any): number {
    const u = openRouterUsage(response);
    return u.inputTokens + u.outputTokens;
}

/** Cost from OpenRouter response, priced with the real input/output split. */
export function calculateOpenRouterCost(response: any, model: string): number {
    return costForUsage('openrouter', model, openRouterUsage(response));
}

/** Total tokens (input + output) for a Gemini response. */
export function calculateGeminiTokens(response: any): number {
    const u = geminiUsage(response);
    return u.inputTokens + u.outputTokens;
}

/** Cost from Gemini response, priced with the real input/output split. */
export function calculateGeminiCost(response: any, model: string): number {
    return costForUsage('gemini', model, geminiUsage(response));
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