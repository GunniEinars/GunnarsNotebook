/**
 * The reasoning bound — a reasoning model is asked for its LOWEST published
 * effort, and nothing else changes.
 *
 * Measured on the live mailbox (3.68.0): `z-ai/glm-5.3-flash` publishes
 * `mandatory: true, default_effort: "max"`, so every request that said nothing
 * about reasoning thought at maximum effort. Mail analysis hit its 900-token cap
 * with no JSON left (half the analysed messages failed, twice each) and chat
 * streams returned "no content" after 45–115 s. At `effort: "low"` the same
 * request took 0.85 s with 0 reasoning tokens.
 *
 * The fixtures below are the live `/api/v1/models` records read 2026-09-24.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  __resetCatalogCache,
  boundedReasoningEffort,
  fetchCloudCatalog,
  mergeCatalogOptions,
  parseOpenRouterModel,
  parseReasoningProfile,
  prewarmReasoningProfile,
  reasoningEffortForRequest,
} from '../lib/cloudModelCatalog';

const GLM = {
  id: 'z-ai/glm-5.3-flash',
  name: 'Z.ai: GLM 5.3 Flash',
  pricing: { prompt: '0.00000015', completion: '0.0000005' },
  supported_parameters: ['include_reasoning', 'reasoning', 'reasoning_effort', 'tools', 'tool_choice'],
  reasoning: { mandatory: true, default_enabled: true, supported_efforts: ['max', 'high', 'low'], default_effort: 'max' },
};
const FLASH_LITE = {
  id: 'google/gemini-3.1-flash-lite',
  name: 'Google: Gemini 3.1 Flash-Lite',
  pricing: { prompt: '0.00000025', completion: '0.0000015' },
  supported_parameters: ['include_reasoning', 'reasoning', 'reasoning_effort', 'tools', 'tool_choice'],
  reasoning: { mandatory: false, default_enabled: true, supported_efforts: ['high', 'medium', 'low', 'minimal'], default_effort: 'minimal' },
};
const DEEPSEEK = {
  id: 'deepseek/deepseek-v4.1-flash',
  name: 'DeepSeek: DeepSeek V4.1 Flash',
  pricing: { prompt: '0.0000001', completion: '0.0000005' },
  supported_parameters: ['reasoning', 'tools'],
  reasoning: { mandatory: false, default_enabled: true, supported_efforts: ['max', 'high', 'low'], default_effort: 'high' },
};
const GEMINI_35_FLASH = {
  id: 'google/gemini-3.5-flash',
  reasoning: { mandatory: true, default_enabled: true, supported_efforts: ['high', 'medium', 'low', 'minimal'], default_effort: 'medium' },
};
/** Reasoning available but OFF unless asked (the Anthropic shape). */
const OPT_IN = {
  id: 'vendor/opt-in-thinker',
  reasoning: { mandatory: false, default_enabled: false, supported_efforts: ['high', 'medium', 'low'], default_effort: 'medium' },
};

const catalogFetcher = (models: unknown[], delayMs = 0) =>
  vi.fn(async () => {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return { ok: true, json: async () => ({ data: models }), text: async () => '' } as unknown as Response;
  });

beforeEach(() => {
  __resetCatalogCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the reasoning profile is read from the live record', () => {
  it('parses every field OpenRouter publishes', () => {
    expect(parseOpenRouterModel(GLM)?.reasoning).toEqual({
      mandatory: true,
      defaultEnabled: true,
      supportedEfforts: ['max', 'high', 'low'],
      defaultEffort: 'max',
    });
  });

  it('a record without one says so (null), and junk is not a profile', () => {
    expect(parseOpenRouterModel({ id: 'x/plain' })?.reasoning).toBeNull();
    expect(parseReasoningProfile('yes')).toBeNull();
    expect(parseReasoningProfile({ supported_efforts: 'low' })?.supportedEfforts).toEqual([]);
  });

  it('a later record without a profile never erases one already known', () => {
    const known = [parseOpenRouterModel(GLM)!];
    const bare = [parseOpenRouterModel({ id: GLM.id })!];
    expect(mergeCatalogOptions(known, bare)[0].reasoning?.defaultEffort).toBe('max');
  });
});

describe('boundedReasoningEffort — the lowest published effort, or nothing', () => {
  const bound = (m: { reasoning?: unknown }) => boundedReasoningEffort(parseReasoningProfile(m.reasoning));

  it('GLM 5.3 Flash (mandatory, default max) is asked for "low"', () => {
    expect(bound(GLM)).toBe('low');
  });

  it('DeepSeek V4.1 Flash (default high) is asked for "low"', () => {
    expect(bound(DEEPSEEK)).toBe('low');
  });

  it('Gemini 3.5 Flash (mandatory, default medium) is asked for "minimal"', () => {
    expect(bound(GEMINI_35_FLASH)).toBe('minimal');
  });

  it('Gemini 3.1 Flash-Lite is already at its floor — its request stays untouched', () => {
    // Asking it for "low" measured 114 reasoning tokens where its default spends none.
    expect(bound(FLASH_LITE)).toBeNull();
  });

  it('a model that does not reason unless asked is never asked (that would switch it ON)', () => {
    expect(bound(OPT_IN)).toBeNull();
  });

  it('no profile → nothing; mandatory with no listed efforts → "minimal" (OpenRouter maps to the nearest)', () => {
    expect(boundedReasoningEffort(null)).toBeNull();
    expect(boundedReasoningEffort({ mandatory: true, defaultEnabled: true, supportedEfforts: [], defaultEffort: null })).toBe('minimal');
  });
});

describe('request time: read the cache, never fetch implicitly', () => {
  it('answers from the catalogue cache the Settings picker filled', async () => {
    await fetchCloudCatalog('openrouter', { fetcher: catalogFetcher([GLM, FLASH_LITE]) });
    expect(await reasoningEffortForRequest(GLM.id)).toBe('low');
    expect(await reasoningEffortForRequest(FLASH_LITE.id)).toBeNull();
  });

  it('an unknown model with no lookup in flight goes out unbounded — and nothing is fetched', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await reasoningEffortForRequest(GLM.id)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a prewarm in flight is awaited, so the first request after boot is bounded', async () => {
    const fetcher = catalogFetcher([GLM], 30);
    void prewarmReasoningProfile(GLM.id, { fetcher });
    expect(await reasoningEffortForRequest(GLM.id, { waitMs: 1000 })).toBe('low');
  });

  it('a slow catalogue never holds the request hostage; the next request benefits', async () => {
    const fetcher = catalogFetcher([GLM], 80);
    const warm = prewarmReasoningProfile(GLM.id, { fetcher });
    expect(await reasoningEffortForRequest(GLM.id, { waitMs: 5 })).toBeNull();
    await warm;
    expect(await reasoningEffortForRequest(GLM.id)).toBe('low');
  });

  it('prewarm is deduplicated per model', async () => {
    const fetcher = catalogFetcher([GLM], 20);
    await Promise.all([prewarmReasoningProfile(GLM.id, { fetcher }), prewarmReasoningProfile(GLM.id, { fetcher })]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('a failed lookup is not retried on every call', async () => {
    const failing = vi.fn(async () => {
      throw new Error('offline');
    });
    await prewarmReasoningProfile(GLM.id, { fetcher: failing as unknown as typeof fetch });
    await prewarmReasoningProfile(GLM.id, { fetcher: failing as unknown as typeof fetch });
    expect(failing).toHaveBeenCalledTimes(1);
    expect(await reasoningEffortForRequest(GLM.id)).toBeNull();
  });
});

describe('openRouterService sends the bound — and no legacy tool list', () => {
  const captureBodies = () => {
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return {
          ok: true,
          json: async () => ({ model: 'm', choices: [{ message: { content: '{}' } }] }),
        } as unknown as Response;
      }),
    );
    return bodies;
  };

  it('chat(): GLM carries reasoning {effort:"low"}; an omitted `tools` sends no tools at all', async () => {
    await fetchCloudCatalog('openrouter', { fetcher: catalogFetcher([GLM, FLASH_LITE]) });
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies = captureBodies();

    await openRouterService.chat('x', 'sys', { model: GLM.id, maxTokens: 900 });
    expect(bodies[0].reasoning).toEqual({ effort: 'low' });
    // The hand-written 6-tool legacy list (create_task/create_note/…) used to be
    // injected here, offering write tools to a JSON-only extraction.
    expect(bodies[0].tools).toBeUndefined();
    expect(bodies[0].tool_choice).toBeUndefined();

    await openRouterService.chat('x', 'sys', { model: FLASH_LITE.id });
    expect(bodies[1].reasoning).toBeUndefined();
  });

  it('streamChat(): the same bound on the chat stream', async () => {
    await fetchCloudCatalog('openrouter', { fetcher: catalogFetcher([GLM]) });
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let body: any;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        body = JSON.parse(init.body);
        return { ok: false, status: 503, text: async () => 'down' } as unknown as Response;
      }),
    );
    await expect(async () => {
      for await (const _ of openRouterService.streamChat([{ role: 'user', content: 'x' }], { model: GLM.id })) {
        /* drain */
      }
    }).rejects.toThrow(/503/);
    expect(body.reasoning).toEqual({ effort: 'low' });
  });
});
