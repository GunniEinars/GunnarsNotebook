/**
 * 3.79.28 — provider identity capture across the transports that can report it.
 *
 * OpenRouter is covered end-to-end in `openRouterAttribution.test.ts`. This file
 * pins the other two production transports: Gemini Direct (`modelVersion` /
 * `responseId`) and the shared OpenAI-compatible core that serves DeepSeek and
 * custom endpoints (`model` / `id`).
 *
 * The rule, repeated in every case: a provider that states no model leaves the
 * field ABSENT. The requested model is never substituted, because a capability
 * result must not claim an identity nobody confirmed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { geminiService } from '../lib/geminiService';
import { openAiStyleChat, type OpenAiStyleProfile } from '../lib/openAiStyleCore';
import { capabilityProviderIdentity, normalizeProviderModelId } from '../lib/atlasCapability/runner';

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Gemini Direct reports modelVersion / responseId', () => {
  beforeEach(() => {
    geminiService.setApiKey('AIza-test-only');
  });

  it('captures the provider model and generation id when the response states them', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          modelVersion: 'gemini-3.1-flash-lite',
          responseId: 'gemini-resp-1',
          candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1, totalTokenCount: 11 },
        }),
      ),
    );
    const result = await geminiService.chat('halló');
    expect(result.reportedModel).toBe('gemini-3.1-flash-lite');
    expect(result.generationId).toBe('gemini-resp-1');
  });

  it('leaves both fields ABSENT when the provider states nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }],
        }),
      ),
    );
    const result = await geminiService.chat('halló');
    expect(result.reportedModel).toBeUndefined();
    expect(result.generationId).toBeUndefined();
  });
});

describe('the OpenAI-compatible core reports what DeepSeek actually returned', () => {
  const profile: OpenAiStyleProfile = {
    provider: 'deepseek',
    baseUrl: () => 'https://api.deepseek.com',
    apiKey: () => 'test-key-not-real',
    model: () => 'deepseek-flash',
    extraBody: () => ({ thinking: { type: 'disabled' } }),
  };

  it('captures model and id from a non-streaming completion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          id: 'deepseek-gen-1',
          model: 'deepseek-v4.1-flash',
          choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
        }),
      ),
    );
    const result = await openAiStyleChat(profile, 'halló');
    expect(result.reportedModel).toBe('deepseek-v4.1-flash');
    expect(result.generationId).toBe('deepseek-gen-1');
    // `model` keeps its legacy fallback; identity uses only the reported value.
    expect(result.model).toBe('deepseek-v4.1-flash');
  });

  it('does not manufacture identity when the response omits it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
        }),
      ),
    );
    const result = await openAiStyleChat(profile, 'halló');
    expect(result.reportedModel).toBeUndefined();
    expect(result.generationId).toBeUndefined();
    // The legacy field still names the REQUEST; identity is explicitly absent.
    expect(result.model).toBe('deepseek-flash');
  });
});

describe('identity comparison is exact about the model, tolerant only about spelling', () => {
  it('accepts case and a Gemini models/ prefix', () => {
    expect(normalizeProviderModelId('models/Gemini-3.1-Flash-Lite')).toBe(
      'gemini-3.1-flash-lite',
    );
    expect(capabilityProviderIdentity('gemini-3.1-flash-lite', 'models/gemini-3.1-flash-lite')).toBe(
      'verified',
    );
  });

  it('reports a different model as a mismatch', () => {
    expect(capabilityProviderIdentity('deepseek-flash', 'deepseek-v4.1-flash')).toBe('mismatch');
  });

  it('reports an omitted model as unverified, never verified', () => {
    expect(capabilityProviderIdentity('deepseek-flash', undefined)).toBe('unverified');
    expect(capabilityProviderIdentity('deepseek-flash', '   ')).toBe('unverified');
    expect(capabilityProviderIdentity('', 'deepseek-flash')).toBe('unverified');
  });
});
