/**
 * 3.79.28 — OpenRouter application attribution and provider identity.
 *
 * Two production behaviours are pinned here:
 *
 *  1. BOTH renderer generation paths (non-streaming chat and streaming) send the
 *     documented attribution headers. They carry no credential or content and
 *     must not displace `Authorization`.
 *  2. The provider's OWN response model and generation id are surfaced where the
 *     response states them, and an omitted model stays omitted. A request that
 *     names a model is never evidence that the model answered.
 *
 * No network: `fetch` is stubbed and every assertion is on the bytes that were
 * about to be sent, plus a synthetic SSE body.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  openRouterService,
  OPENROUTER_APP_NAME,
  OPENROUTER_APP_URL,
} from '../lib/openRouterService';

interface Captured {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

/** Hand-rolled SSE body: jsdom has no ReadableStream, and the service only
 * calls `getReader()` / `read()` / `releaseLock()`. */
function sseResponse(frames: unknown[]): Response {
  const payload = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  let sent = false;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (sent) return { done: true, value: undefined };
          sent = true;
          return { done: false, value: new TextEncoder().encode(payload) };
        },
        releaseLock: () => {},
      }),
    },
  } as unknown as Response;
}

function header(init: RequestInit, name: string): string | undefined {
  return (init.headers as Record<string, string>)[name];
}

describe('OpenRouter generation requests carry the documented attribution', () => {
  const captured: Captured[] = [];

  beforeEach(() => {
    captured.length = 0;
    openRouterService.setApiKey('sk-or-v1-test-only');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('non-streaming chat sends the attribution headers and keeps Authorization', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        captured.push({ url, init });
        return jsonResponse({
          id: 'gen-chat-1',
          model: 'vendor/actual-model',
          choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
        });
      }),
    );

    const result = await openRouterService.chat('halló', 'þú ert Atlas');

    expect(captured).toHaveLength(1);
    expect(header(captured[0].init, 'HTTP-Referer')).toBe(OPENROUTER_APP_URL);
    expect(header(captured[0].init, 'X-Title')).toBe(OPENROUTER_APP_NAME);
    expect(header(captured[0].init, 'X-OpenRouter-Title')).toBe(OPENROUTER_APP_NAME);
    expect(header(captured[0].init, 'Authorization')).toBe('Bearer sk-or-v1-test-only');
    // Identity is the PROVIDER's own report, not the request's model.
    expect(result.reportedModel).toBe('vendor/actual-model');
    expect(result.generationId).toBe('gen-chat-1');
  });

  it('streaming sends the same headers and reports the provider model/id from frames', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        captured.push({ url, init });
        return sseResponse([
          { id: 'gen-stream-1', model: 'vendor/actual-model', choices: [{ delta: { content: 'OK' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]);
      }),
    );

    const metadata: Array<{ model?: string; generationId?: string }> = [];
    let text = '';
    for await (const chunk of openRouterService.streamChat([{ role: 'user', content: 'halló' }], {
      onProviderMetadata: (m) => metadata.push(m),
    })) {
      text += chunk;
    }

    expect(text).toBe('OK');
    expect(header(captured[0].init, 'HTTP-Referer')).toBe(OPENROUTER_APP_URL);
    expect(header(captured[0].init, 'X-Title')).toBe(OPENROUTER_APP_NAME);
    expect(header(captured[0].init, 'X-OpenRouter-Title')).toBe(OPENROUTER_APP_NAME);
    expect(header(captured[0].init, 'Authorization')).toBe('Bearer sk-or-v1-test-only');
    expect(metadata.at(-1)).toEqual({
      model: 'vendor/actual-model',
      generationId: 'gen-stream-1',
    });
  });

  it('a stream that states no model reports NO model rather than the requested one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => sseResponse([{ choices: [{ delta: { content: 'OK' } }] }])),
    );

    const metadata: Array<{ model?: string; generationId?: string }> = [];
    const stream = openRouterService.streamChat([{ role: 'user', content: 'halló' }], {
      model: 'vendor/requested-model',
      onProviderMetadata: (m) => metadata.push(m),
    });
    while (!(await stream.next()).done) {
      // drain — the assertion is on the metadata, not the text
    }

    expect(metadata).toEqual([]);
  });
});
