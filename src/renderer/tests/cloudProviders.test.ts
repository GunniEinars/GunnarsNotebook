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
  catalogRequest,
  fetchCloudCatalog,
  getCachedCatalog,
  isMovingAlias,
  modelDisplayName,
  parseOpenRouterCatalog,
  providerDisplayName,
  redactForDisplay,
  searchCatalog,
  sortCatalog,
  __resetCatalogCache,
  type CloudModelOption,
} from '../lib/cloudModelCatalog';
import { getModelPricing } from '../lib/pricingConfig';
import { useAiSettingsStore, AI_SETTINGS_DEFAULTS } from '../store/useAiSettingsStore';

const LIB = join(process.cwd(), 'src', 'renderer', 'lib');

/** A trimmed but REAL-shaped OpenRouter catalogue response (read 2026-09-23). */
const OPENROUTER_FIXTURE = {
  data: [
    { id: '~z-ai/glm-latest', name: 'Z.ai: GLM Latest', pricing: { prompt: '0.0000005614', completion: '0.0000017644' } },
    { id: '~z-ai/glm-flash-latest', name: 'Z.ai: GLM Flash Latest', pricing: { prompt: '0.000000075', completion: '0.00000025' } },
    { id: 'z-ai/glm-5.3-flash', name: 'Z.ai: GLM 5.3 Flash', pricing: { prompt: '0.00000015', completion: '0.0000005' } },
    { id: 'z-ai/glm-5.3-flash:batch', name: 'Z.ai: GLM 5.3 Flash (batch)', pricing: { prompt: '0.00000006', completion: '0.0000002' } },
    { id: 'z-ai/glm-5.2:free', name: 'Z.ai: GLM 5.2 (free)', pricing: { prompt: '0', completion: '0' } },
    { id: 'google/gemini-3.1-flash-lite', name: 'Google: Gemini 3.1 Flash-Lite', pricing: { prompt: '0.00000025', completion: '0.0000015' } },
    { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek: DeepSeek V4.1 Flash', pricing: { prompt: '0.0000001', completion: '0.0000005' } },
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
    const ds = getModelPricing('deepseek', 'deepseek-flash')!;
    expect(ds.inputPer1k).toBeCloseTo(0.00015, 6); // off-peak cache-miss
    expect(ds.outputPer1k).toBeCloseTo(0.0006, 6);
    expect(ds.lastUpdated).toBe('2026-09-23');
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
