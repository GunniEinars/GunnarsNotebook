/**
 * Cloud providers — DeepSeek Direct, the OpenRouter catalogue fix, and the
 * credential rules that go with both.
 *
 * These pin the facts that are invisible to `tsc` because provider payloads are
 * untyped JSON: the request URL, the canonical model id, the thinking toggle,
 * the tool schema actually sent, the catalogue ordering, and the promise that a
 * key never reaches a log or localStorage.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DEEPSEEK_DEFAULT_MODEL,
  createCloudServiceFor,
  getCloudServicesInOrder,
  probeProviderToolCalling,
  setCachedCloudProvider,
  setDeepSeekCredentials,
  type CloudProvider,
} from '../lib/cloudProviderFactory';
import { geminiService } from '../lib/geminiService';
import { openRouterService } from '../lib/openRouterService';
import {
  browseCatalog,
  catalogRequest,
  fetchCloudCatalog,
  getCachedCatalog,
  isMovingAlias,
  knownModelMetadata,
  KNOWN_MODEL_METADATA,
  mergeCatalogOptions,
  mergeKnownModels,
  modelCapabilityNote,
  modelDisplayName,
  modelMatchesQuery,
  nativeToolCapabilityForRequest,
  parseDeepSeekCatalog,
  parseOpenRouterCatalog,
  parseOpenRouterModel,
  providerDisplayName,
  reasoningProfileForRequest,
  redactForDisplay,
  searchCatalog,
  searchCloudCatalog,
  sortCatalog,
  __resetCatalogCache,
  type CloudModelOption,
} from '../lib/cloudModelCatalog';
import {
  deepseekRates,
  deepseekTier,
  deepseekUsageCost,
  getModelPricing,
} from '../lib/pricingConfig';
import { costForUsage } from '../lib/aiPerformanceTracker';
import { useAiSettingsStore, AI_SETTINGS_DEFAULTS } from '../store/useAiSettingsStore';

const LIB = join(process.cwd(), 'src', 'renderer', 'lib');

/** A trimmed but REAL-shaped OpenRouter catalogue response (read 2026-09-23). */
const OPENROUTER_FIXTURE = {
  data: [
    { id: '~z-ai/glm-latest', name: 'Z.ai: GLM Latest', pricing: { prompt: '0.0000005614', completion: '0.0000017644' }, supported_parameters: ['tools', 'temperature'] },
    { id: '~z-ai/glm-flash-latest', name: 'Z.ai: GLM Flash Latest', pricing: { prompt: '0.000000075', completion: '0.00000025' }, supported_parameters: ['tools', 'temperature'] },
    { id: 'z-ai/glm-5.3-flash', name: 'Z.ai: GLM 5.3 Flash', canonical_slug: 'z-ai/glm-5.3-flash', pricing: { prompt: '0.00000015', completion: '0.0000005' }, supported_parameters: ['tools', 'tool_choice', 'response_format', 'structured_outputs', 'temperature'] },
    { id: 'z-ai/glm-5.3-flash:batch', name: 'Z.ai: GLM 5.3 Flash (batch)', pricing: { prompt: '0.00000006', completion: '0.0000002' }, supported_parameters: ['tools'] },
    { id: 'z-ai/glm-5.2:free', name: 'Z.ai: GLM 5.2 (free)', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['temperature'] },
    { id: 'google/gemini-3.1-flash-lite', name: 'Google: Gemini 3.1 Flash-Lite', pricing: { prompt: '0.00000025', completion: '0.0000015' }, supported_parameters: ['tools', 'tool_choice'] },
    { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek: DeepSeek V4.1 Flash', pricing: { prompt: '0.0000001', completion: '0.0000005' }, supported_parameters: ['tools'] },
  ],
};

/** The LIVE record for the pinned GLM (trimmed to the fields the app reads). */
const LIVE_GLM_RECORD = {
  id: 'z-ai/glm-5.3-flash',
  canonical_slug: 'z-ai/glm-5.3-flash',
  name: 'Z.ai: GLM 5.3 Flash',
  context_length: 1310720,
  supported_parameters: ['tools', 'tool_choice', 'response_format', 'structured_outputs', 'temperature'],
  pricing: { prompt: '0.00000015', completion: '0.0000005' },
};

/** DeepSeek's LIVE `/models` shape (documented example, read 2026-10-22). */
const DEEPSEEK_MODELS_FIXTURE = {
  object: 'list',
  data: [
    {
      id: 'deepseek-flash',
      object: 'model',
      owned_by: 'deepseek',
      name: 'DeepSeek-V4.1-Flash',
      context_window: 1048576,
      max_output_tokens: 393216,
      input_modalities: ['text', 'image'],
      output_modalities: ['text'],
      effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' },
    },
    {
      id: 'deepseek-v4-pro',
      object: 'model',
      owned_by: 'deepseek',
      name: 'DeepSeek-V4-Pro',
      context_window: 1048576,
      max_output_tokens: 393216,
      input_modalities: ['text'],
      output_modalities: ['text'],
      effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' },
    },
  ],
};

beforeEach(() => {
  __resetCatalogCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DeepSeek Direct — the canonical contract', () => {
  it('uses the canonical id, never the legacy alias', () => {
    expect(DEEPSEEK_DEFAULT_MODEL).toBe('deepseek-flash');
    const src = readFileSync(join(LIB, 'cloudProviderFactory.ts'), 'utf8');
    expect(src).toContain("'https://api.deepseek.com'");
    // The legacy id is documented as an alias but must never be SENT: an alias
    // can be re-pointed upstream without the app noticing. (The doc comment
    // names it in backticks; no JS/TS string literal may.)
    expect(src).not.toMatch(/['"]deepseek-v4-flash['"]/);
    expect(src).toContain("DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash'");
  });

  it('is a first-class provider with its own name and default model', () => {
    const svc = createCloudServiceFor('deepseek');
    expect(svc.getProviderName()).toBe('deepseek');
    expect(svc.getModel()).toBe('deepseek-flash');
  });

  it('reads the LIVE /models metadata: identity, limits, modalities, effort and tool capability', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => DEEPSEEK_MODELS_FIXTURE,
    } as any);
    const result = await fetchCloudCatalog('deepseek', { key: 'sk-test', fetcher });
    expect(result.error).toBeNull();
    const flash = result.models.find((m) => m.id === 'deepseek-flash')!;
    expect(flash.label).toBe('DeepSeek-V4.1-Flash');
    expect(flash.contextLength).toBe(1048576);
    expect(flash.maxOutputTokens).toBe(393216);
    expect(flash.inputModalities).toEqual(['text', 'image']);
    expect(flash.reasoning).toEqual({
      mandatory: false,
      defaultEnabled: true,
      supportedEfforts: ['none', 'low', 'high', 'max'],
      defaultEffort: 'high',
    });
    // Documented and live-verified, not inferred from the endpoint's silence.
    expect(flash.toolCalling).toBe(true);
    expect(nativeToolCapabilityForRequest('deepseek', 'deepseek-flash')).toBe('supported');
    const profile = await reasoningProfileForRequest('deepseek', 'deepseek-flash');
    expect(profile?.supportedEfforts).toEqual(['none', 'low', 'high', 'max']);
    expect(nativeToolCapabilityForRequest('deepseek', 'unverified-model')).toBe('unknown');
  });

  it('serializes a request with non-thinking mode, tools, and tool_choice auto', async () => {
    setDeepSeekCredentials('sk-test', 'deepseek-flash');
    const calls: Array<{ url: string; body: any; headers: any }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: any) => {
        calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'OK' } }],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
            model: 'deepseek-flash',
          }),
        } as any;
      }),
    );

    const svc = createCloudServiceFor('deepseek');
    const reply = await svc.chat('Say OK', 'You are Atlas.', {
      tools: [{ type: 'function', function: { name: 'list_tasks', parameters: { type: 'object', properties: {} } } }],
    });

    const call = calls.find((c) => c.url.includes('/chat/completions'))!;
    expect(call.url).toBe('https://api.deepseek.com/chat/completions');
    expect(call.body.model).toBe('deepseek-flash');
    // Thinking would add a reasoning preamble to every turn (and, with tools,
    // require reasoning_content to be echoed back or the API 400s) — disabled
    // explicitly, never by upstream default.
    expect(call.body.thinking).toEqual({ type: 'disabled' });
    expect(call.body.tool_choice).toBe('auto');
    expect(call.body.tools).toHaveLength(1);
    expect(call.headers.Authorization).toBe('Bearer sk-test');
    expect(reply.response).toBe('OK');
  });

  it('sends the documented thinking/effort pair when the policy resolves a level', async () => {
    setDeepSeekCredentials('sk-test', 'deepseek-flash');
    await fetchCloudCatalog('deepseek', {
      key: 'sk-test',
      fetcher: vi.fn().mockResolvedValue({ ok: true, json: async () => DEEPSEEK_MODELS_FIXTURE } as any),
    });
    const calls: Array<{ body: any }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        calls.push({ body: JSON.parse(init.body) });
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'OK', reasoning_content: 'considering the request' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            model: 'deepseek-flash',
          }),
        } as any;
      }),
    );
    useAiSettingsStore.getState().updateSettings({ reasoningMode: 'manual', reasoningManualEffort: 'high' });
    try {
      const reply = await createCloudServiceFor('deepseek').chat('Say OK', undefined, { maxTokens: 64 });
      const body = calls[0].body;
      expect(body.thinking).toEqual({ type: 'enabled' });
      expect(body.reasoning_effort).toBe('high');
      // The OpenRouter-shaped `reasoning` object is never sent to the Direct API.
      expect(body.reasoning).toBeUndefined();
      expect(reply.reasoningEffort).toBe('high');
      expect(reply.reasoningContent).toBe('considering the request');
    } finally {
      useAiSettingsStore.getState().updateSettings({
        reasoningMode: 'auto',
        reasoningAutoCeiling: null,
        reasoningManualEffort: null,
      });
    }
  });

  it('maps the app vocabulary onto DeepSeek’s published levels, never inventing one', async () => {
    setDeepSeekCredentials('sk-test', 'deepseek-flash');
    await fetchCloudCatalog('deepseek', {
      key: 'sk-test',
      fetcher: vi.fn().mockResolvedValue({ ok: true, json: async () => DEEPSEEK_MODELS_FIXTURE } as any),
    });
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ choices: [{ message: { content: 'OK' } }], model: 'deepseek-flash' }) } as any;
      }),
    );
    for (const effort of ['minimal', 'medium', 'xhigh', 'max', 'none'] as const) {
      useAiSettingsStore.getState().updateSettings({ reasoningMode: 'manual', reasoningManualEffort: effort });
      await createCloudServiceFor('deepseek').chat('Say OK', undefined, { maxTokens: 32 });
    }
    useAiSettingsStore.getState().updateSettings({
      reasoningMode: 'auto',
      reasoningAutoCeiling: null,
      reasoningManualEffort: null,
    });
    // `minimal` selects the lowest reachable level, which on DeepSeek is `none`
    // (thinking off). The medium/xhigh canonical words are mapped by the
    // provider, not sent verbatim.
    expect(bodies.map((b) => b.reasoning_effort ?? null)).toEqual([null, 'low', 'high', 'max', null]);
    expect(bodies.map((b) => b.thinking.type)).toEqual(['disabled', 'enabled', 'enabled', 'enabled', 'disabled']);
  });

  it('reports provider errors verbatim, without the key', async () => {
    setDeepSeekCredentials('sk-test-secret', 'deepseek-flash');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 402, text: async () => 'Insufficient Balance' }) as any),
    );
    const svc = createCloudServiceFor('deepseek');
    await expect(svc.chat('hi')).rejects.toThrow(/402/);
    try {
      await svc.chat('hi');
    } catch (e) {
      expect(String(e)).not.toContain('sk-test-secret');
    }
  });

  it('is configured only with a key, and the key lives outside localStorage', () => {
    setDeepSeekCredentials('');
    expect(createCloudServiceFor('deepseek').isConfigured()).toBe(false);
    setDeepSeekCredentials('sk-x');
    expect(createCloudServiceFor('deepseek').isConfigured()).toBe(true);

    // The store has no DeepSeek key field at all — its durable home is the
    // encrypted settings row (`deepseek_api_key`, schema v37).
    expect('deepseekApiKey' in AI_SETTINGS_DEFAULTS).toBe(false);
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'store', 'useAiSettingsStore.ts'), 'utf8');
    expect(src).not.toContain('deepseekApiKey');
  });
});

describe('fallback ladder — a new provider, not a new policy', () => {
  it('backs DeepSeek with the other configured clouds, and does not append DeepSeek elsewhere', () => {
    setDeepSeekCredentials('sk-d');
    geminiService.setApiKey('g-key');
    openRouterService.setApiKey('');
    setCachedCloudProvider('deepseek');
    useAiSettingsStore.setState({ cloudProvider: 'deepseek' });
    const ordered = getCloudServicesInOrder().map((s) => s.getProviderName());
    expect(ordered[0]).toBe('deepseek');
    expect(ordered).toContain('gemini');
    expect(ordered).not.toContain('openrouter'); // no key

    // Primary = Gemini: DeepSeek must NOT be appended (that would be a new chain).
    setCachedCloudProvider('gemini');
    useAiSettingsStore.setState({ cloudProvider: 'gemini' });
    const geminiOrder = getCloudServicesInOrder().map((s) => s.getProviderName());
    expect(geminiOrder[0]).toBe('gemini');
    expect(geminiOrder).not.toContain('deepseek');
  });
});

describe('tool-calling probe — "Connected" must mean it can call a tool', () => {
  const svcWith = (reply: any, throwWith?: string) =>
    ({
      chat: async () => {
        if (throwWith) throw new Error(throwWith);
        return reply;
      },
    }) as any;

  it('reports ok when the model calls the probe tool', async () => {
    const probe = await probeProviderToolCalling(svcWith({ response: '', toolCalls: [{ name: 'atlas_probe', args: {} }] }));
    expect(probe.ok).toBe(true);
  });

  it('reports not-ok when the model only answers in text', async () => {
    const probe = await probeProviderToolCalling(svcWith({ response: 'Sure, tool calling works!' }));
    expect(probe.ok).toBe(false);
    expect(probe.detail).toContain('without calling the tool');
  });

  it('redacts a key that a provider error echoed back', async () => {
    const probe = await probeProviderToolCalling(svcWith(null, 'HTTP 401 https://x/?key=AIzaSECRETKEY123'));
    expect(probe.ok).toBe(false);
    expect(probe.detail).not.toContain('AIzaSECRETKEY123');
  });
});

describe('OpenRouter catalogue — the exact GLM 5.3 Flash is findable', () => {
  it('parses, flags aliases, and sorts exact models BEFORE moving aliases', () => {
    const models = parseOpenRouterCatalog(OPENROUTER_FIXTURE);
    const index = (id: string) => models.findIndex((m) => m.id === id);
    expect(index('z-ai/glm-5.3-flash')).toBeGreaterThanOrEqual(0);
    expect(index('z-ai/glm-5.3-flash')).toBeLessThan(index('~z-ai/glm-latest'));
    expect(index('z-ai/glm-5.3-flash')).toBeLessThan(index('~z-ai/glm-flash-latest'));
    expect(models.find((m) => m.id === 'z-ai/glm-5.3-flash')!.alias).toBe(false);
    expect(models.find((m) => m.id === '~z-ai/glm-latest')!.alias).toBe(true);
    expect(models.find((m) => m.id === 'z-ai/glm-5.3-flash:batch')!.alias).toBe(true);
    expect(isMovingAlias('~z-ai/glm-flash-latest')).toBe(true);
    expect(isMovingAlias('z-ai/glm-5.3-flash')).toBe(false);
  });

  it('searching any reasonable form finds z-ai/glm-5.3-flash', () => {
    const models = parseOpenRouterCatalog(OPENROUTER_FIXTURE);
    for (const query of ['glm', 'GLM 5.3', '5.3 flash', 'z.ai', 'z-ai/glm-5.3']) {
      expect(
        searchCatalog(models, query).some((m) => m.id === 'z-ai/glm-5.3-flash'),
        `query "${query}" did not find the exact model`,
      ).toBe(true);
    }
  });

  it('prices are parsed and a free model is free in BOTH directions', () => {
    const models = parseOpenRouterCatalog(OPENROUTER_FIXTURE);
    expect(models.find((m) => m.id === 'z-ai/glm-5.3-flash')!.promptPerM).toBeCloseTo(0.15, 5);
    expect(models.find((m) => m.id === 'z-ai/glm-5.2:free')!.free).toBe(true);
  });

  it('keeps the last good list when a refresh fails, and never erases it', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => OPENROUTER_FIXTURE } as any)
      .mockRejectedValueOnce(new Error('network down'));

    const first = await fetchCloudCatalog('openrouter', { key: 'k', fetcher });
    expect(first.fresh).toBe(true);
    expect(first.models.length).toBeGreaterThan(0);

    const second = await fetchCloudCatalog('openrouter', { key: 'k', fetcher, force: true });
    expect(second.retained).toBe(true);
    expect(second.error).toContain('network down');
    expect(second.models.some((m) => m.id === 'z-ai/glm-5.3-flash')).toBe(true);
    expect(getCachedCatalog('openrouter')!.models.length).toBeGreaterThan(0);
  });

  it('caches a successful fetch for 10 minutes unless forced', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => OPENROUTER_FIXTURE } as any);
    await fetchCloudCatalog('openrouter', { key: 'k', fetcher });
    await fetchCloudCatalog('openrouter', { key: 'k', fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await fetchCloudCatalog('openrouter', { key: 'k', fetcher, force: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('builds the canonical provider URLs and never a key elsewhere', () => {
    const or = catalogRequest('openrouter', 'sk-or-test');
    expect(or.url).toBe('https://openrouter.ai/api/v1/models');
    expect(or.headers.Authorization).toBe('Bearer sk-or-test');
    const ds = catalogRequest('deepseek', 'sk-ds');
    expect(ds.url).toBe('https://api.deepseek.com/models');
    expect(ds.headers.Authorization).toBe('Bearer sk-ds');
    expect(catalogRequest('gemini', 'AIza-x').url).toContain('generativelanguage.googleapis.com');
  });

  it('builds the provider-side search URL, encoded, and never leaks the key into it', () => {
    const req = catalogRequest('openrouter', 'sk-or-test', 'z-ai/glm-5.3-flash');
    expect(req.url).toBe('https://openrouter.ai/api/v1/models?q=z-ai%2Fglm-5.3-flash');
    expect(req.headers.Authorization).toBe('Bearer sk-or-test');
    // No query means the plain catalogue URL, unchanged.
    expect(catalogRequest('openrouter', 'k', '').url).toBe('https://openrouter.ai/api/v1/models');
  });
});

describe('OpenRouter catalogue — the browse window must not hide the tail', () => {
  /**
   * The live catalogue held 455 models on 2026-09-23 and every `z-ai/*` id sorts
   * past position 440. The picker windowed the list at 300 and said nothing, so
   * a user who opened the dropdown and scrolled could never reach
   * `z-ai/glm-5.3-flash` — the exact reported symptom. These cases pin the
   * window so it can never be silent again, and pin that typing searches the
   * WHOLE catalogue rather than the window.
   */
  const big = (n: number) => {
    const filler = Array.from({ length: n }, (_, i) => ({
      id: `vendor-${String(i).padStart(3, '0')}/model-${i}`,
      name: `Vendor ${i}`,
      pricing: { prompt: '0.000001', completion: '0.000002' },
    }));
    return { data: [...filler, LIVE_GLM_RECORD] };
  };

  it('reports the withheld count instead of silently dropping models', () => {
    const models = parseOpenRouterCatalog(big(400));
    expect(models.length).toBe(401);
    const browse = browseCatalog(models, '');
    expect(browse.visible).toHaveLength(300);
    expect(browse.matched).toBe(401);
    expect(browse.total).toBe(401);
    expect(browse.truncated).toBe(true);
    // The GLM really is outside the browse window — which is why the disclosure
    // exists and why the search path below matters.
    expect(browse.visible.some((m) => m.id === 'z-ai/glm-5.3-flash')).toBe(false);
  });

  it('typing searches the whole catalogue, not the window', () => {
    const models = parseOpenRouterCatalog(big(400));
    const browse = browseCatalog(models, 'GLM 5.3 Flash');
    expect(browse.visible.some((m) => m.id === 'z-ai/glm-5.3-flash')).toBe(true);
    expect(browse.truncated).toBe(false);
  });

  it('a catalogue inside the window is reported as complete', () => {
    const browse = browseCatalog(parseOpenRouterCatalog(OPENROUTER_FIXTURE), '');
    expect(browse.truncated).toBe(false);
    expect(browse.total).toBe(browse.matched);
  });
});

describe('OpenRouter search — every way a person types it', () => {
  const models = () => parseOpenRouterCatalog(OPENROUTER_FIXTURE);

  it('finds the pinned slug from every reasonable human form', () => {
    for (const query of ['GLM', 'GLM 5.3', 'GLM 5.3 Flash', 'glm-5.3-flash', 'z-ai/glm-5.3-flash', 'z.ai', 'zai']) {
      expect(
        searchCatalog(models(), query).some((m) => m.id === 'z-ai/glm-5.3-flash'),
        `query "${query}" did not find z-ai/glm-5.3-flash`,
      ).toBe(true);
    }
  });

  it('is case- and punctuation-insensitive in both directions', () => {
    const list = models();
    const glm = list.find((m) => m.id === 'z-ai/glm-5.3-flash')!;
    const other = list.find((m) => m.id === 'google/gemini-3.1-flash-lite')!;
    expect(modelMatchesQuery(glm, 'GLM')).toBe(true);
    expect(modelMatchesQuery(other, 'GLM')).toBe(false);
    expect(modelMatchesQuery(glm, 'g.l.m')).toBe(false); // dots are meaningful, not noise
    expect(modelMatchesQuery(glm, 'GLM5.3FLASH')).toBe(true);
    expect(modelMatchesQuery(glm, '  glm   5.3   flash  ')).toBe(true);
    expect(modelMatchesQuery(glm, 'z-ai:glm')).toBe(true); // raw-substring fallback
  });

  it('matches the provider-published canonical slug too', () => {
    const withSlug = parseOpenRouterCatalog({
      data: [
        LIVE_GLM_RECORD,
        { id: 'z-ai/glm-5.3-flashx', name: 'Z.ai: GLM 5.3 FlashX', canonical_slug: 'z-ai/glm-5.3-flashx-20260918' },
      ],
    });
    expect(withSlug.find((m) => m.id === 'z-ai/glm-5.3-flashx')!.canonicalSlug).toBe('z-ai/glm-5.3-flashx-20260918');
    expect(searchCatalog(withSlug, '20260918').map((m) => m.id)).toEqual(['z-ai/glm-5.3-flashx']);
  });

  it('carries live capability metadata, and unavailability is never a silent filter', () => {
    const list = models();
    const glm = list.find((m) => m.id === 'z-ai/glm-5.3-flash')!;
    expect(glm.toolCalling).toBe(true);
    expect(modelCapabilityNote(glm)).toBeNull();

    // A model the provider says cannot call tools is STILL LISTED — marked, not
    // hidden. Silently dropping it would be the class of bug this release fixes.
    const noTools = parseOpenRouterCatalog({
      data: [{ id: 'vendor/chat-only', name: 'Chat Only', supported_parameters: ['temperature'], pricing: { prompt: '0', completion: '0' } }],
    });
    expect(noTools).toHaveLength(1);
    expect(modelCapabilityNote(noTools[0])).toBe('noTools');
    expect(searchCatalog(noTools, 'chat only')).toHaveLength(1);

    // A provider that states nothing is not a provider that said "no".
    const unstated = parseOpenRouterModel({ id: 'vendor/quiet', name: 'Quiet' })!;
    expect(unstated.toolCalling).toBeNull();
    expect(modelCapabilityNote(unstated)).toBeNull();
  });

  it('treats a malformed or partial catalogue entry as skippable, not fatal', () => {
    const parsed = parseOpenRouterCatalog({
      data: [
        { id: '', name: 'no id' },
        { name: 'no id either' },
        null,
        undefined,
        { id: 'vendor/ok', name: 'Ok' },
      ],
    });
    expect(parsed.map((m) => m.id)).toEqual(['vendor/ok']);
    expect(parseOpenRouterCatalog({}).length).toBe(0);
    expect(parseOpenRouterCatalog({ data: 'not an array' }).length).toBe(0);
  });
});

describe('provider-side model search — a model newer than the snapshot', () => {
  it('queries the provider with q=, and merges the hit into the cache', async () => {
    const full = vi.fn().mockResolvedValue({ ok: true, json: async () => OPENROUTER_FIXTURE } as any);
    await fetchCloudCatalog('openrouter', { key: 'k', fetcher: full });
    expect(getCachedCatalog('openrouter')!.models.some((m) => m.id === 'z-ai/glm-5.3-flash')).toBe(true);

    // A model OpenRouter added AFTER the snapshot was taken: absent locally,
    // present upstream. Only the provider can answer for it.
    const search = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => ({
        data: [{ id: 'z-ai/glm-6', name: 'Z.ai: GLM 6', supported_parameters: ['tools'], pricing: { prompt: '0.0000002', completion: '0.0000006' } }],
      }),
    }));
    const res = await searchCloudCatalog('openrouter', 'GLM 6', { key: 'k', fetcher: search as any });
    expect(String(search.mock.calls[0][0])).toContain('q=GLM%206');
    expect(res.error).toBeNull();
    expect(res.models.some((m) => m.id === 'z-ai/glm-6')).toBe(true);
    // Additive: the earlier catalogue survived the search.
    expect(res.models.some((m) => m.id === 'google/gemini-3.1-flash-lite')).toBe(true);
    expect(getCachedCatalog('openrouter')!.models.some((m) => m.id === 'z-ai/glm-6')).toBe(true);
  });

  it('an empty query does not spend a request', async () => {
    const fetcher = vi.fn();
    const res = await searchCloudCatalog('openrouter', '   ', { key: 'k', fetcher: fetcher as any });
    expect(fetcher).not.toHaveBeenCalled();
    expect(res.models).toEqual([]);
  });

  it('a failed search leaves the catalogue intact and reports why', async () => {
    const ok = vi.fn().mockResolvedValue({ ok: true, json: async () => OPENROUTER_FIXTURE } as any);
    await fetchCloudCatalog('openrouter', { key: 'k', fetcher: ok });
    const bad = vi.fn().mockRejectedValue(new Error('network down'));
    const res = await searchCloudCatalog('openrouter', 'GLM 6', { key: 'k', fetcher: bad as any });
    expect(res.error).toContain('network down');
    expect(res.retained).toBe(true);
    expect(getCachedCatalog('openrouter')!.models.length).toBeGreaterThan(0);
  });

  it('merging preserves fields the incoming record does not state', () => {
    const merged = mergeCatalogOptions(
      [{ id: 'a/b', label: 'A B', free: false, promptPerM: 1.5, alias: false, toolCalling: true, canonicalSlug: 'a/b-2026' }],
      [{ id: 'a/b', label: 'A B', free: false, promptPerM: null, alias: false, toolCalling: null }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].toolCalling).toBe(true);
    expect(merged[0].canonicalSlug).toBe('a/b-2026');
    // A record that states no price must not blank the price a prior record
    // carried — the defect that made a provider-search hit "unprice" the model
    // the user had already selected.
    expect(merged[0].promptPerM).toBe(1.5);
  });
});

describe('credential hygiene', () => {
  it('redacts keys, bearer tokens and key query params from anything user-visible', () => {
    expect(redactForDisplay('failed with sk-or-v1-abcdef123456', 'sk-or-v1-abcdef123456')).not.toContain('abcdef123456');
    expect(redactForDisplay('Authorization: Bearer sk-abc123456789')).toContain('Bearer ***');
    expect(redactForDisplay('GET https://x/models?key=AIzaSySECRET123')).not.toContain('AIzaSySECRET123');
  });

  it('does not log an OpenRouter key or any prefix of it', () => {
    const logged: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: any[]) => {
      logged.push(args.map(String).join(' '));
    });
    openRouterService.setApiKey('sk-or-v1-SUPERSECRETPREFIX');
    const joined = logged.join('\n');
    expect(joined).not.toContain('SUPERSECRETPREFIX');
    expect(joined).not.toContain('sk-or-v1-SUPER');
    expect(joined).toContain('present');
  });

  it('persist migration v31 clears a stored custom-endpoint key', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'store', 'useAiSettingsStore.ts'), 'utf8');
    expect(src).toContain('Migrated to v31');
    expect(src).toContain("state.customEndpointApiKey = ''");
  });
});

describe('pricing and diagnostics labels', () => {
  it('prices DeepSeek Direct and the pinned GLM with real, sourced rates', () => {
    // DeepSeek is time-of-day priced; the static entry is the PEAK, cache-miss
    // fallback (the highest it can cost), used only by paths with no timestamp.
    const ds = getModelPricing('deepseek', 'deepseek-flash')!;
    expect(ds.inputPer1k).toBeCloseTo(0.0003, 6);
    expect(ds.outputPer1k).toBeCloseTo(0.0012, 6);
    expect(ds.lastUpdated).toBe('2026-10-22');
    const pro = getModelPricing('deepseek', 'deepseek-v4-pro')!;
    expect(pro.inputPer1k).toBeCloseTo(0.00132, 6);
    expect(pro.outputPer1k).toBeCloseTo(0.00396, 6);
    const glm = getModelPricing('openrouter', 'z-ai/glm-5.3-flash')!;
    expect(glm.inputPer1k).toBeCloseTo(0.00015, 6);
    expect(glm.outputPer1k).toBeCloseTo(0.0005, 6);
  });

  it('shows a friendly name AND the canonical id for every provider', () => {
    expect(providerDisplayName('deepseek')).toBe('DeepSeek Direct');
    expect(modelDisplayName('deepseek', 'deepseek-flash')).toBe('DeepSeek V4.1 Flash');
    expect(modelDisplayName('openrouter', 'z-ai/glm-5.3-flash')).toBe('Z.ai GLM 5.3 Flash');
    expect(modelDisplayName('openrouter', 'unknown/model-x')).toBe('unknown/model-x');
  });

  it('keeps the production default untouched', () => {
    expect(AI_SETTINGS_DEFAULTS.cloudProvider).toBe('openrouter');
    // DeepSeek is selectable, never silently chosen.
    const providers: CloudProvider[] = ['openrouter', 'gemini', 'deepseek', 'openai-compatible'];
    expect(providers).toContain('deepseek');
  });
});

describe('sort stability', () => {
  it('sorts the whole catalogue deterministically', () => {
    const models: CloudModelOption[] = [
      { id: 'b/model', label: 'b', free: false, promptPerM: null, alias: false },
      { id: 'a/model', label: 'a', free: false, promptPerM: null, alias: false },
      { id: '~z/latest', label: 'z', free: false, promptPerM: null, alias: true },
    ];
    expect(sortCatalog(models).map((m) => m.id)).toEqual(['a/model', 'b/model', '~z/latest']);
  });
});

// ── The blocking fix: identity, pricing, catalogue determinism ───────────────

describe('DeepSeek identity — API id and display name are two different things', () => {
  it('maps deepseek-flash to DeepSeek V4.1 Flash while the outbound id stays the API slug', () => {
    expect(knownModelMetadata('deepseek', 'deepseek-flash')!.label).toBe('DeepSeek V4.1 Flash');
    expect(modelDisplayName('deepseek', 'deepseek-flash')).toBe('DeepSeek V4.1 Flash');
    // The REQUEST id is the API identifier, untouched by any display mapping —
    // proven in the serialization test above (`body.model === 'deepseek-flash'`).
    expect(DEEPSEEK_DEFAULT_MODEL).toBe('deepseek-flash');
  });

  it('parses the real /models shape with no fabricated price and the live label', () => {
    const models = parseDeepSeekCatalog(DEEPSEEK_MODELS_FIXTURE);
    expect(models).toHaveLength(2);
    const flash = models.find((m) => m.id === 'deepseek-flash')!;
    expect(flash.label).toBe('DeepSeek-V4.1-Flash');
    // The row came FROM the live catalogue, so it is provider provenance — a
    // `known` row here made the Settings card say a present model was missing.
    expect(flash.metadataSource).toBe('provider');
    // DeepSeek's API publishes no pricing at all — the option must say so with
    // null, which the UI explains with the documented time-of-day note.
    expect(flash.promptPerM).toBeNull();
    expect(flash.reasoning?.supportedEfforts).toEqual(['none', 'low', 'high', 'max']);
    expect(flash.contextLength).toBe(1048576);
    expect(flash.maxOutputTokens).toBe(393216);
  });

  it('still offers the known entry when the live catalogue returns nothing', async () => {
    const result = await fetchCloudCatalog('deepseek', {
      key: 'k',
      fetcher: async () => ({ ok: true, json: async () => ({ data: [] }) }) as any,
    });
    const entry = result.models.find((m) => m.id === 'deepseek-flash');
    expect(entry).toBeTruthy();
    expect(entry!.label).toBe('DeepSeek V4.1 Flash');
  });
});

describe('the $1,000,000/M defect', () => {
  it('a missing or unparseable pricing block can NEVER become a number', () => {
    // The historical bug: `?? '1'` as a "$1 per token" sentinel × 1e6.
    expect(parseOpenRouterModel({ id: 'deepseek-flash', object: 'model', owned_by: 'deepseek' })!.promptPerM).toBeNull();
    expect(parseOpenRouterModel({ id: 'x' })!.promptPerM).toBeNull();
    expect(parseOpenRouterModel({ id: 'x', pricing: {} })!.promptPerM).toBeNull();
    expect(parseOpenRouterModel({ id: 'x', pricing: { prompt: 'n/a', completion: 'n/a' } })!.promptPerM).toBeNull();
    expect(parseOpenRouterModel({ id: 'x', pricing: { prompt: '0', completion: '0' } })!.free).toBe(true);
  });

  it('the parser no longer contains the sentinel, and the UI tells the two unknown-price cases apart', () => {
    const catalog = readFileSync(join(LIB, 'cloudModelCatalog.ts'), 'utf8');
    // The exact call shape is gone (the doc comment may discuss it).
    expect(catalog).not.toMatch(/m\?\.pricing\?\.prompt \?\? '1'/);
    // The price rendering moved into the picker component with the fix for the
    // live defect: an un-hydrated id must NOT be rendered as "the provider
    // published no pricing", because those are different facts.
    const picker = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'components', 'settings', 'ModelPicker.tsx'),
      'utf8',
    );
    expect(picker).toContain('modelPricingNotHydrated');
    expect(picker).toContain('modelPricingNotPublished');
    expect(picker).toContain('formatPricePerMillion');
    const settings = readFileSync(join(process.cwd(), 'src', 'renderer', 'pages', 'Settings.tsx'), 'utf8');
    expect(settings).toContain('ModelPicker');
    expect(settings).toContain('deepseekPricingSummary');
  });
});

describe('DeepSeek time-of-day pricing (UTC, peak windows half-open)', () => {
  const at = (iso: string) => Date.parse(iso);

  it('classifies the peak windows on weekdays only', () => {
    expect(deepseekTier(at('2026-09-23T00:30:00Z'))).toBe('off-peak'); // Wed before 01:00
    expect(deepseekTier(at('2026-09-23T01:00:00Z'))).toBe('peak'); // window opens
    expect(deepseekTier(at('2026-09-23T03:59:59Z'))).toBe('peak');
    expect(deepseekTier(at('2026-09-23T04:00:00Z'))).toBe('off-peak'); // window closes
    expect(deepseekTier(at('2026-09-23T06:00:00Z'))).toBe('peak'); // second window
    expect(deepseekTier(at('2026-09-23T09:59:59Z'))).toBe('peak');
    expect(deepseekTier(at('2026-09-23T10:00:00Z'))).toBe('off-peak');
    expect(deepseekTier(at('2026-09-26T02:00:00Z'))).toBe('off-peak'); // Saturday
    expect(deepseekTier(at('2026-09-27T08:00:00Z'))).toBe('off-peak'); // Sunday
  });

  it('applies the documented rates per tier', () => {
    expect(deepseekRates(at('2026-09-23T12:00:00Z'))).toEqual({ inputPer1k: 0.00015, outputPer1k: 0.0006, cacheHitPer1k: 0.000003 });
    expect(deepseekRates(at('2026-09-23T02:00:00Z'))).toEqual({ inputPer1k: 0.0003, outputPer1k: 0.0012, cacheHitPer1k: 0.000006 });
    // V4 Pro is a different price card, not the Flash card with a different id.
    expect(deepseekRates(at('2026-09-23T12:00:00Z'), 'deepseek-v4-pro')).toEqual({
      inputPer1k: 0.00066,
      outputPer1k: 0.00198,
      cacheHitPer1k: 0.000022,
    });
    expect(deepseekRates(at('2026-09-23T02:00:00Z'), 'deepseek-v4-pro')).toEqual({
      inputPer1k: 0.00132,
      outputPer1k: 0.00396,
      cacheHitPer1k: 0.000044,
    });
  });

  it('costs 1M input + 1M output at the tier that was actually in effect', () => {
    const offPeak = deepseekUsageCost(1_000_000, 1_000_000, at('2026-09-23T12:00:00Z'));
    expect(offPeak.tier).toBe('off-peak');
    expect(offPeak.costUsd).toBeCloseTo(0.75, 5); // 0.15 + 0.60
    expect(offPeak.estimated).toBe(true); // no cache split reported

    const peak = deepseekUsageCost(1_000_000, 1_000_000, at('2026-09-23T02:00:00Z'));
    expect(peak.tier).toBe('peak');
    expect(peak.costUsd).toBeCloseTo(1.5, 5); // 0.30 + 1.20
  });

  it('bills reported cache hits separately and marks the result exact', () => {
    const allHit = deepseekUsageCost(1_000_000, 0, at('2026-09-23T12:00:00Z'), 1_000_000);
    expect(allHit.costUsd).toBeCloseTo(0.003, 5);
    expect(allHit.estimated).toBe(false);

    const halfHit = deepseekUsageCost(1_000_000, 0, at('2026-09-23T12:00:00Z'), 500_000);
    expect(halfHit.costUsd).toBeCloseTo(0.000003 * 500 + 0.00015 * 500, 5);
  });

  it('costForUsage routes DeepSeek through the tiered calculation', () => {
    const viaHelper = costForUsage('deepseek', 'deepseek-flash', {
      inputTokens: 1_000,
      outputTokens: 500,
      reported: true,
    });
    const direct = deepseekUsageCost(1_000, 500, Date.now()).costUsd;
    expect(viaHelper).toBeCloseTo(direct, 5);

    // The model id must select its own price card: pricing Pro at Flash rates
    // understates the bill by ~4.4x.
    const viaPro = costForUsage('deepseek', 'deepseek-v4-pro', {
      inputTokens: 1_000,
      outputTokens: 500,
      reported: true,
    });
    const directPro = deepseekUsageCost(1_000, 500, Date.now(), undefined, 'deepseek-v4-pro').costUsd;
    expect(viaPro).toBeCloseTo(directPro, 5);
    expect(viaPro).toBeGreaterThan(viaHelper * 3);
  });
});

describe('OpenRouter — the live GLM 5.3 Flash record survives every step', () => {
  it('is present upstream with Atlas capabilities, and the parser keeps every record', () => {
    expect(LIVE_GLM_RECORD.supported_parameters).toEqual(
      expect.arrayContaining(['tools', 'tool_choice', 'response_format']),
    );
    expect(LIVE_GLM_RECORD.context_length).toBeGreaterThan(100_000);
    const input = [LIVE_GLM_RECORD, ...OPENROUTER_FIXTURE.data];
    const models = parseOpenRouterCatalog({ data: input });
    // Nothing is dropped positionally or by capability.
    expect(models).toHaveLength(input.length);
    expect(models.find((m) => m.id === 'z-ai/glm-5.3-flash')!.alias).toBe(false);
  });

  it('is findable by every search form, exact and canonical', () => {
    const models = parseOpenRouterCatalog({ data: [LIVE_GLM_RECORD, ...OPENROUTER_FIXTURE.data] });
    for (const query of ['glm', 'GLM', 'glm 5.3', '5.3 flash', 'z-ai', 'Z.ai GLM 5.3 Flash']) {
      expect(
        searchCatalog(models, query).some((m) => m.id === 'z-ai/glm-5.3-flash'),
        `query "${query}" did not find the exact model`,
      ).toBe(true);
    }
  });

  it('persists exactly the pinned slug, never an alias', () => {
    useAiSettingsStore.getState().updateSettings({ openRouterModel: 'z-ai/glm-5.3-flash' });
    const raw = localStorage.getItem('gunnars-ai-settings') ?? '';
    expect(raw).toContain('z-ai/glm-5.3-flash');
    expect(raw).not.toContain('glm-flash-latest');
    expect(useAiSettingsStore.getState().openRouterModel).toBe('z-ai/glm-5.3-flash');
  });

  it('a Refresh discovers a newly listed model without an app update', async () => {
    const newlyListed = {
      ...LIVE_GLM_RECORD,
      id: 'z-ai/glm-6.0-flash',
      name: 'Z.ai: GLM 6.0 Flash',
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [LIVE_GLM_RECORD] }) } as any)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [LIVE_GLM_RECORD, newlyListed] }) } as any);

    const first = await fetchCloudCatalog('openrouter', { key: 'k', fetcher });
    expect(first.models.some((m) => m.id === 'z-ai/glm-6.0-flash')).toBe(false);

    const second = await fetchCloudCatalog('openrouter', { key: 'k', fetcher, force: true });
    expect(second.fresh).toBe(true);
    expect(second.models.some((m) => m.id === 'z-ai/glm-6.0-flash')).toBe(true);
  });

  it('makes the OpenRouter DeepSeek V4.1 Flash discoverable too (benchmark arm D)', () => {
    const models = parseOpenRouterCatalog(OPENROUTER_FIXTURE);
    expect(searchCatalog(models, 'deepseek').some((m) => m.id === 'deepseek/deepseek-v4.1-flash')).toBe(true);
  });
});

describe('known-model merge — additive only', () => {
  it('never substitutes a live record: its own name and price win', () => {
    const merged = mergeKnownModels('openrouter', [
      { id: 'z-ai/glm-5.3-flash', label: 'Z.ai: GLM 5.3 Flash (live name)', free: false, promptPerM: 0.15, alias: false },
    ]);
    const entry = merged.find((m) => m.id === 'z-ai/glm-5.3-flash')!;
    expect(entry.label).toBe('Z.ai: GLM 5.3 Flash (live name)');
    expect(entry.promptPerM).toBe(0.15);
  });

  it('fills a raw label and adds a model the live list omitted', () => {
    const merged = mergeKnownModels('openrouter', [
      { id: 'z-ai/glm-5.3-flash', label: 'z-ai/glm-5.3-flash', free: false, promptPerM: null, alias: false },
    ]);
    expect(merged.find((m) => m.id === 'z-ai/glm-5.3-flash')!.label).toBe('Z.ai: GLM 5.3 Flash');
    expect(merged.some((m) => m.id === 'google/gemini-3.1-flash-lite')).toBe(true);
  });

  it('keeps the known registry tiny and id-keyed', () => {
    for (const provider of Object.keys(KNOWN_MODEL_METADATA)) {
      expect(Object.keys(KNOWN_MODEL_METADATA[provider]).length).toBeLessThanOrEqual(5);
    }
  });
});
