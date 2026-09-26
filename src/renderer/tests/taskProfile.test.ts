/**
 * Task profiles — the SEMANTIC task is decided by the app; the TRANSPORT maps
 * it to provider options.
 *
 * These tests drive the real adapter boundaries (a stubbed `fetch`, the real
 * request builders), because a pure policy function passing proves nothing
 * about what actually leaves the app. Three transports, three bodies, one
 * profile.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { applyTaskProfile, TASK_PROFILE_POLICY } from '../lib/atlasRuntime/taskProfile';

describe('applyTaskProfile — pure policy', () => {
  const defaults = { temperature: 0.4, maxTokens: 2000 };

  it('an absent profile leaves the caller untouched', () => {
    expect(applyTaskProfile(undefined, {}, defaults)).toEqual({ temperature: 0.4, maxTokens: 2000 });
    expect(applyTaskProfile(undefined, { temperature: 0, maxTokens: 7 }, defaults)).toEqual({
      temperature: 0,
      maxTokens: 7,
    });
  });

  it('conversation changes nothing', () => {
    expect(applyTaskProfile('conversation', { maxTokens: 100 }, defaults)).toEqual({
      temperature: 0.4,
      maxTokens: 100,
    });
  });

  it('document_generation raises a chat-sized bound to a document-sized one', () => {
    const resolved = applyTaskProfile('document_generation', { maxTokens: 4096 }, defaults);
    expect(resolved.maxTokens).toBe(TASK_PROFILE_POLICY.document_generation.minOutputTokens);
    expect(resolved.maxTokens).toBeGreaterThan(4096);
  });

  it('never LOWERS a caller bound, and caps at the ceiling', () => {
    expect(applyTaskProfile('document_generation', { maxTokens: 12_000 }, defaults).maxTokens).toBe(12_000);
    expect(applyTaskProfile('document_generation', { maxTokens: 100_000 }, defaults).maxTokens).toBe(
      TASK_PROFILE_POLICY.document_generation.maxOutputTokens,
    );
  });

  it('an explicit caller temperature always wins over the profile', () => {
    // The repair path sends 0 on purpose — a profile must not raise it.
    expect(applyTaskProfile('document_generation', { temperature: 0 }, defaults).temperature).toBe(0);
    expect(applyTaskProfile('tool_use', { temperature: 0.9 }, defaults).temperature).toBe(0.9);
    expect(applyTaskProfile('tool_use', {}, defaults).temperature).toBe(0.2);
  });
});

// ── Adapter boundaries ───────────────────────────────────────────────────────

interface CapturedRequest {
  url: string;
  body: any;
}

function stubFetch(response: unknown): { calls: CapturedRequest[] } {
  const calls: CapturedRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
      return {
        ok: true,
        status: 200,
        json: async () => response,
        text: async () => '',
      } as unknown as Response;
    }),
  );
  return { calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the transports map the profile — no model-name branching anywhere else', () => {
  it('OpenAI-compatible core: document_generation raises max_tokens', async () => {
    const { openAiStyleChat } = await import('../lib/openAiStyleCore');
    const { calls } = stubFetch({ choices: [{ message: { content: 'ok' } }], model: 'm' });
    await openAiStyleChat(
      { provider: 'probe', baseUrl: () => 'https://example.test/v1', apiKey: () => 'k', model: () => 'm' },
      'hi',
      undefined,
      { maxTokens: 100, taskProfile: 'document_generation' },
    );
    expect(calls[0].body.max_tokens).toBe(TASK_PROFILE_POLICY.document_generation.minOutputTokens);
  });

  it('OpenRouter: the document turn carries the floor; an unprofiled call is byte-identical to before', async () => {
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('test-key');
    const first = stubFetch({ choices: [{ message: { content: 'ok' } }], model: 'm' });
    await openRouterService.chat('hi', undefined, { maxTokens: 4096, taskProfile: 'document_generation' });
    expect(first.calls[0].body.max_tokens).toBe(TASK_PROFILE_POLICY.document_generation.minOutputTokens);

    vi.unstubAllGlobals();
    const second = stubFetch({ choices: [{ message: { content: 'ok' } }], model: 'm' });
    await openRouterService.chat('hi', undefined, { maxTokens: 4096 });
    // No profile: the caller's own bound goes out exactly as it always did.
    expect(second.calls[0].body.max_tokens).toBe(4096);
    expect(second.calls[0].body.temperature).toBeDefined();
  });

  it('Gemini Direct: the profile reaches generationConfig', async () => {
    const { geminiService } = await import('../lib/geminiService');
    geminiService.setApiKey('test-key');
    const { calls } = stubFetch({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    });
    await geminiService.chat('hi', undefined, { maxTokens: 100, taskProfile: 'document_generation' });
    expect(calls[0].body.generationConfig.maxOutputTokens).toBe(
      TASK_PROFILE_POLICY.document_generation.minOutputTokens,
    );
  });

  it('a reasoning-bound decision is untouched by profiles', async () => {
    // The bounded effort is applied by `applyReasoningBound`, not by the
    // profile; a profile must not add or remove it. Unknown model → no field.
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('test-key');
    const { calls } = stubFetch({ choices: [{ message: { content: 'ok' } }], model: 'm' });
    await openRouterService.chat('hi', undefined, { taskProfile: 'tool_use' });
    expect(calls[0].body.reasoning).toBeUndefined();
  });
});
