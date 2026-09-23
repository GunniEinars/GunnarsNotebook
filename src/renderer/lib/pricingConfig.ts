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
    // `deepseek-flash` = DeepSeek-V4.1-Flash. Pricing is time-of-day: off-peak
    // is half of peak, and peak is 01:00–04:00 + 06:00–10:00 UTC Mon–Fri. The
    // entries below are OFF-PEAK, so a peak-hour turn is costed at half its
    // true price — stated rather than hidden, because a single blended average
    // would be a fabricated number. Cache-hit input ($0.003/M off-peak) is not
    // requested or read by the app yet, so input is priced as a cache MISS, the
    // conservative direction.
    // Source: https://api-docs.deepseek.com/quick_start/pricing, read 2026-09-23.
    'deepseek:deepseek-flash': {
        inputPer1k: 0.00015,
        outputPer1k: 0.0006,
        currency: 'USD',
        lastUpdated: '2026-09-23'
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