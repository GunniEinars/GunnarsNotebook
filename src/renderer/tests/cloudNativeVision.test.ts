/**
 * Cloud native vision — the selected images must reach the provider as PIXELS.
 *
 * The gap this pins: the Notebook handed Atlas only the ingested TEXT of an
 * image (OCR/caption/vision summary), and the streaming transports had no image
 * support at all — so a cloud provider capable of native multimodal inspection
 * never saw the image. These tests inspect the ACTUAL outbound request bodies,
 * not the plausibility of an answer.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { openRouterService } from '../lib/openRouterService';
import { geminiService } from '../lib/geminiService';
import { attachImagesToLastUser } from '../lib/openAiStyleCore';

const IMG_A = 'data:image/jpeg;base64,AAAA';
const IMG_B = 'data:image/png;base64,BBBB';

function sseResponse(frames: string[], url = ''): Response {
  const enc = new TextEncoder();
  const isGemini = url.includes('gemini');
  const chunks = [
    ...frames.map((f) => `data: ${f}\n\n`),
    ...(isGemini ? [] : ['data: [DONE]\n\n']),
  ].map((t) => enc.encode(t));
  let i = 0;
  const body = {
    getReader: () => ({
      read: async () =>
        i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined },
      releaseLock: () => {},
    }),
  };
  return { ok: true, status: 200, body } as unknown as Response;
}

async function drain<T>(gen: AsyncGenerator<string>): Promise<string> {
  let text = '';
  for await (const chunk of gen) text += chunk;
  return text;
}

describe('attachImagesToLastUser', () => {
  it('is a no-op without images', () => {
    const messages = [{ role: 'user', content: 'hello' }];
    expect(attachImagesToLastUser(messages, undefined)).toBe(messages);
    expect(attachImagesToLastUser(messages, [])).toBe(messages);
  });

  it('attaches every image to the LAST user message, text first', () => {
    const out = attachImagesToLastUser(
      [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: 'look at these' },
      ],
      [IMG_A, IMG_B]
    );
    expect(out[1].content).toBe('first'); // earlier user untouched
    const last = out[3].content as any[];
    expect(last[0]).toEqual({ type: 'text', text: 'look at these' });
    expect(last[1]).toEqual({ type: 'image_url', image_url: { url: IMG_A } });
    expect(last[2]).toEqual({ type: 'image_url', image_url: { url: IMG_B } });
  });
});

describe('the outbound request carries real image parts', () => {
  let bodies: any[];
  beforeEach(() => {
    bodies = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('OpenRouter streaming sends image_url parts for both images', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return sseResponse([JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })], String(url));
      })
    );
    openRouterService.setApiKey('sk-or-v1-test');
    await drain(
      openRouterService.streamChat([{ role: 'user', content: 'hvað sést?' }], {
        images: [IMG_A, IMG_B],
      } as any)
    );
    const parts = bodies[0].messages[bodies[0].messages.length - 1].content;
    expect(Array.isArray(parts)).toBe(true);
    expect(parts.filter((p: any) => p.type === 'image_url')).toHaveLength(2);
    expect(parts[0]).toEqual({ type: 'text', text: 'hvað sést?' });
  });

  it('OpenRouter without images sends plain string content (unchanged)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return sseResponse([JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })], String(url));
      })
    );
    openRouterService.setApiKey('sk-or-v1-test');
    await drain(openRouterService.streamChat([{ role: 'user', content: 'halló' }]));
    expect(bodies[0].messages[bodies[0].messages.length - 1].content).toBe('halló');
  });

  it('Gemini streaming sends inlineData parts for both images', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return sseResponse(
          [JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })],
          String(url)
        );
      })
    );
    geminiService.setApiKey('test-key');
    geminiService.setModel('gemini-3.1-flash-lite');
    await drain(
      geminiService.streamChat([{ role: 'user', content: 'hvað sést?' }], {
        images: [IMG_A, IMG_B],
      } as any)
    );
    const contents = bodies[0].contents;
    const userTurn = contents[contents.length - 1];
    const inline = userTurn.parts.filter((p: any) => p.inlineData);
    expect(inline).toHaveLength(2);
    expect(inline[0].inlineData).toEqual({ mimeType: 'image/jpeg', data: 'AAAA' });
    expect(inline[1].inlineData).toEqual({ mimeType: 'image/png', data: 'BBBB' });
    // The text part is preserved alongside the pixels.
    expect(userTurn.parts.some((p: any) => p.text === 'hvað sést?')).toBe(true);
  });
});
