/**
 * AI Model Pricing Configuration
 *
 * Centralized pricing data for all supported AI models across providers.
 * Updated regularly to reflect current pricing from providers.
 *
 * Sources:
 * - OpenRouter: https://openrouter.ai/models
 * - Google Gemini: https://ai.google.dev/pricing
 * - Anthropic: Via OpenRouter
 */

export interface ModelPricing {
    inputPer1k: number;    // Cost per 1,000 input tokens
    outputPer1k: number;   // Cost per 1,000 output tokens
    currency: 'USD';
    lastUpdated: string;   // ISO date string
}

/**
 * Comprehensive pricing lookup table
 * Key format: "provider:model_name"
 */
export const MODEL_PRICING: Record<string, ModelPricing> = {
    // OpenRouter Models
    'openrouter:anthropic/claude-3.5-sonnet': {
        inputPer1k: 0.003,
        outputPer1k: 0.015,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:anthropic/claude-3-haiku': {
        inputPer1k: 0.00025,
        outputPer1k: 0.00125,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:google/gemini-2.0-flash-exp': {
        inputPer1k: 0.0001,
        outputPer1k: 0.0004,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:google/gemini-pro-1.5': {
        inputPer1k: 0.00125,
        outputPer1k: 0.005,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:google/gemini-flash-1.5': {
        inputPer1k: 0.000075,
        outputPer1k: 0.0003,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:meta-llama/llama-3.1-405b-instruct': {
        inputPer1k: 0.0027,
        outputPer1k: 0.0027,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:meta-llama/llama-3.1-70b-instruct': {
        inputPer1k: 0.00265,
        outputPer1k: 0.0035,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:mistralai/mistral-7b-instruct': {
        inputPer1k: 0.00013,
        outputPer1k: 0.00039,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'openrouter:mistralai/mixtral-8x7b-instruct': {
        inputPer1k: 0.00054,
        outputPer1k: 0.00054,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },

    // ── Gemini 3.x on OpenRouter — the models this app actually ships ────────
    //
    // These were ABSENT, so `getModelPricing('openrouter', 'google/gemini-3.1-
    // flash-lite')` fell through to the provider-wide "cheapest option" fallback
    // and priced the live Atlas model at google/gemini-flash-1.5's 2024 rate:
    // $0.000075/1k in + $0.0003/1k out. The real Flash-Lite rate is 3.3x the
    // input and 5x the output, so every reported cost was a large undercount and
    // any Flash-Lite vs 3.8 comparison built on it was meaningless.
    //
    // Source: https://openrouter.ai/api/v1/models (public, no auth), read
    // 2026-09-21. Rates are per 1k tokens and kept SEPARATE — a single blended
    // rate cannot represent a model whose output is 6x its input.
    'openrouter:google/gemini-3.1-flash-lite': {
        inputPer1k: 0.00025,
        outputPer1k: 0.0015,
        currency: 'USD',
        lastUpdated: '2026-09-21'
    },
    'openrouter:google/gemini-3.8-flash': {
        inputPer1k: 0.00075,
        outputPer1k: 0.00375,
        currency: 'USD',
        lastUpdated: '2026-09-21'
    },
    'openrouter:google/gemini-3.5-flash': {
        inputPer1k: 0.0015,
        outputPer1k: 0.009,
        currency: 'USD',
        lastUpdated: '2026-09-21'
    },

    // Gemini Direct Models
    'gemini:gemini-3.1-flash-lite': {
        inputPer1k: 0.00025,
        outputPer1k: 0.0015,
        currency: 'USD',
        lastUpdated: '2026-09-21'
    },
    'gemini:gemini-3.8-flash': {
        inputPer1k: 0.00075,
        outputPer1k: 0.00375,
        currency: 'USD',
        lastUpdated: '2026-09-21'
    },
    'gemini:gemini-3.5-flash': {
        inputPer1k: 0.0015,
        outputPer1k: 0.009,
        currency: 'USD',
        lastUpdated: '2026-09-21'
    },
    'gemini:gemini-2.0-flash-exp': {
        inputPer1k: 0.0001,
        outputPer1k: 0.0004,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'gemini:gemini-1.5-pro': {
        inputPer1k: 0.00125,
        outputPer1k: 0.005,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'gemini:gemini-1.5-flash': {
        inputPer1k: 0.000075,
        outputPer1k: 0.0003,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'gemini:gemini-pro': {
        inputPer1k: 0.0005,
        outputPer1k: 0.0015,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },

    // ── DeepSeek Direct ──────────────────────────────────────────────────────
    //
    // `deepseek-flash` = DeepSeek-V4.1-Flash. Pricing is TIME-OF-DAY, so the
    // authoritative calculation is `deepseekUsageCost()` below (peak/off-peak
    // chosen from the request timestamp, cache hits billed separately). This
    // static entry is the fallback for any code path that has no timestamp, and
    // it carries the PEAK, CACHE-MISS rates — the highest the model can cost,
    // so an un-timestamped estimate can only ever be an over-estimate.
    //
    // Source: https://api-docs.deepseek.com/quick_start/pricing, read 2026-10-22.
    'deepseek:deepseek-flash': {
        inputPer1k: 0.0003,   // peak, cache miss
        outputPer1k: 0.0012,  // peak
        currency: 'USD',
        lastUpdated: '2026-10-22'
    },
    // DeepSeek-V4-Pro-0813. Same time-of-day split and the same cache-hit
    // treatment; this static entry carries the PEAK, CACHE-MISS rates (the
    // highest possible cost) for callers with no timestamp.
    'deepseek:deepseek-v4-pro': {
        inputPer1k: 0.00132,  // peak, cache miss
        outputPer1k: 0.00396, // peak
        currency: 'USD',
        lastUpdated: '2026-10-22'
    },

    // ── Z.ai GLM on OpenRouter ───────────────────────────────────────────────
    //
    // The exact PINNED benchmark model. The sibling ids are NOT the same thing:
    // `~z-ai/glm-flash-latest` is a moving alias and `z-ai/glm-5.3-flash:batch`
    // is a routing variant. Source:
    // https://openrouter.ai/api/v1/models, read 2026-09-23.
    'openrouter:z-ai/glm-5.3-flash': {
        inputPer1k: 0.00015,
        outputPer1k: 0.0005,
        currency: 'USD',
        lastUpdated: '2026-09-23'
    },
    // DeepSeek V4.1 Flash as served BY OpenRouter (the host-difference arm of
    // the benchmark). Note the OpenRouter id is `deepseek/deepseek-v4.1-flash`;
    // there is no `deepseek/deepseek-flash` on OpenRouter.
    'openrouter:deepseek/deepseek-v4.1-flash': {
        inputPer1k: 0.0001,
        outputPer1k: 0.0005,
        currency: 'USD',
        lastUpdated: '2026-09-23'
    },

    // Ollama Models (Free - no cost)
    // Local main model (llama-server, not Ollama — but keyed under the local provider
    // so cost tracking resolves it explicitly rather than via the cheapest-match fallback).
    'ollama:qwen3.5:4b': {
        inputPer1k: 0,
        outputPer1k: 0,
        currency: 'USD',
        lastUpdated: '2026-08-19'
    },
    'ollama:qwen2.5:7b-instruct': {
        inputPer1k: 0,
        outputPer1k: 0,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'ollama:qwen3:4b': {
        inputPer1k: 0,
        outputPer1k: 0,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'ollama:qwen2.5:1.5b': {
        inputPer1k: 0,
        outputPer1k: 0,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'ollama:qwen3-vl:4b': {
        inputPer1k: 0,
        outputPer1k: 0,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    },
    'ollama:nomic-embed-text': {
        inputPer1k: 0,
        outputPer1k: 0,
        currency: 'USD',
        lastUpdated: '2024-12-26'
    }
};

/**
 * Get pricing for a specific model
 */
export function getModelPricing(provider: string, model: string): ModelPricing | null {
    const key = `${provider}:${model}`;

    // Try exact match first
    if (MODEL_PRICING[key]) {
        return MODEL_PRICING[key];
    }

    // Try provider-only match (for unknown models from same provider)
    const providerKey = `${provider}:`;
    const providerPricing = Object.keys(MODEL_PRICING)
        .filter(k => k.startsWith(providerKey))
        .map(k => MODEL_PRICING[k]);

    if (providerPricing.length > 0) {
        // Return the cheapest option as fallback (most conservative estimate)
        return providerPricing.reduce((cheapest, current) =>
            (current.inputPer1k + current.outputPer1k) < (cheapest.inputPer1k + cheapest.outputPer1k)
                ? current : cheapest
        );
    }

    return null;
}

/**
 * Calculate cost for token usage
 */
export function calculateCost(
    pricing: ModelPricing,
    inputTokens: number,
    outputTokens: number
): number {
    const inputCost = (inputTokens / 1000) * pricing.inputPer1k;
    const outputCost = (outputTokens / 1000) * pricing.outputPer1k;
    return Math.round((inputCost + outputCost) * 100000) / 100000; // Round to 5 decimal places
}

// ── DeepSeek Direct — time-of-day pricing ────────────────────────────────────
//
// DeepSeek publishes PEAK / OFF-PEAK rates, not one price. Peak is 01:00–04:00
// and 06:00–10:00 UTC, Monday–Friday (Chinese public holidays are off-peak);
// everything else — including all weekend — is off-peak at half the peak rate.
// Cache-hit input is its own rate. Both current models have the same shape:
//
//                   flash off-peak / peak      v4-pro off-peak / peak
//   cache-hit input  $0.003 / $0.006           $0.022 / $0.044
//   cache-miss input $0.15  / $0.30            $0.66  / $1.32
//   output           $0.60  / $1.20            $1.98  / $3.96
//                 (per 1M tokens, USD)
//
// Source: https://api-docs.deepseek.com/quick_start/pricing, read 2026-10-22.
// A single fixed rate would be a false statement about one half of every week.

export interface DeepSeekRates {
    /** USD per 1k input tokens that MISS the cache. */
    inputPer1k: number;
    outputPer1k: number;
    cacheHitPer1k: number;
}

/** `peak` | `off-peak`, decided in UTC from the request timestamp. */
export function deepseekTier(atMs: number): 'peak' | 'off-peak' {
    const d = new Date(atMs);
    const day = d.getUTCDay(); // 0 Sun … 6 Sat
    if (day === 0 || day === 6) return 'off-peak';
    const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
    // Windows are half-open: 01:00:00 is peak, 04:00:00 is off-peak again.
    const inWindow = (startMin: number, endMin: number) => minutes >= startMin && minutes < endMin;
    return inWindow(60, 240) || inWindow(360, 600) ? 'peak' : 'off-peak';
}

/** The canonical priced models. An unrecognised id is refused, never guessed. */
export function isDeepSeekProModel(model: string | undefined | null): boolean {
    return String(model ?? '').trim() === 'deepseek-v4-pro';
}

export function deepseekRates(atMs: number, model: string = 'deepseek-flash'): DeepSeekRates {
    const peak = deepseekTier(atMs) === 'peak';
    if (isDeepSeekProModel(model)) {
        return peak
            ? { inputPer1k: 0.00132, outputPer1k: 0.00396, cacheHitPer1k: 0.000044 }
            : { inputPer1k: 0.00066, outputPer1k: 0.00198, cacheHitPer1k: 0.000022 };
    }
    return peak
        ? { inputPer1k: 0.0003, outputPer1k: 0.0012, cacheHitPer1k: 0.000006 }
        : { inputPer1k: 0.00015, outputPer1k: 0.0006, cacheHitPer1k: 0.000003 };
}

export interface DeepSeekCostBreakdown {
    costUsd: number;
    tier: 'peak' | 'off-peak';
    /**
     * True when the provider did not report the cache composition, so ALL input
     * was billed as a cache miss — the honest, conservative direction. Never
     * present an estimated split as exact.
     */
    estimated: boolean;
}

/**
 * The one cost calculation for DeepSeek Direct. `cacheHitInputTokens` comes
 * from the provider's own usage payload (`prompt_cache_hit_tokens`) when it is
 * present; when it is absent the whole prompt is priced as a miss.
 */
export function deepseekUsageCost(
    inputTokens: number,
    outputTokens: number,
    atMs: number,
    cacheHitInputTokens?: number,
    model: string = 'deepseek-flash',
): DeepSeekCostBreakdown {
    const rates = deepseekRates(atMs, model);
    const input = Math.max(0, Number(inputTokens) || 0);
    const output = Math.max(0, Number(outputTokens) || 0);
    const hasCacheInfo = Number.isFinite(cacheHitInputTokens as number);
    const hit = hasCacheInfo ? Math.max(0, Math.min(Number(cacheHitInputTokens), input)) : 0;
    const miss = input - hit;
    const cost =
        (miss / 1000) * rates.inputPer1k +
        (hit / 1000) * rates.cacheHitPer1k +
        (output / 1000) * rates.outputPer1k;
    return {
        costUsd: Math.round(cost * 100000) / 100000,
        tier: deepseekTier(atMs),
        estimated: !hasCacheInfo,
    };
}

/**
 * Format cost as currency string
 */
export function formatCost(cost: number, currency: string = 'USD'): string {
    if (cost === 0) return 'Free';

    if (cost < 0.0001) {
        return `<${currency}0.0001`;
    }

    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 5
    }).format(cost);
}

/**
 * Check if pricing data is stale (older than 30 days)
 */
export function isPricingStale(pricing: ModelPricing): boolean {
    const lastUpdated = new Date(pricing.lastUpdated);
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    return lastUpdated < thirtyDaysAgo;
}

/**
 * Get all pricing data for a provider
 */
export function getProviderPricing(provider: string): Record<string, ModelPricing> {
    const providerKey = `${provider}:`;
    return Object.keys(MODEL_PRICING)
        .filter(key => key.startsWith(providerKey))
        .reduce((result, key) => {
            result[key.replace(providerKey, '')] = MODEL_PRICING[key];
            return result;
        }, {} as Record<string, ModelPricing>);
}