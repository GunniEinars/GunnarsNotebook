/**
 * B2 reliability closeout — terminal cancellation reaches the transport.
 *
 * The independent native run pressed Stop, waited for the model call to finish,
 * then sent another request: llama-server received no second chat request and
 * the surface showed an empty answer after 156 s. The frontend had only stopped
 * READING tokens; nothing asked the backend to end the generation.
 *
 * These cases pin the transport half: an already-aborted turn sends nothing,
 * and an abort DURING a stream issues `ai_stream_cancel` for that stream id.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args?: any) => undefined));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke,
    listen: vi.fn(async () => () => {}),
  },
}));

import { TextAiService } from '../lib/textAiService';

beforeEach(() => {
  invoke.mockClear();
});

describe('local stream cancellation', () => {
  it('refuses to dispatch when the signal is already aborted', async () => {
    const service = new TextAiService();
    const controller = new AbortController();
    controller.abort();
    const generator = service.streamChatResponse(
      [{ role: 'user', content: 'hello' }],
      'qwen3.5:4b',
      controller.signal,
      32,
      60_000
    );
    await expect(generator.next()).rejects.toThrow(/abort/i);
    expect(invoke.mock.calls.some(([command]) => command === 'ai_stream_chat')).toBe(false);
  });

  it('asks Rust to cancel the stream when the signal aborts mid-flight', async () => {
    const service = new TextAiService();
    const controller = new AbortController();
    const generator = service.streamChatResponse(
      [{ role: 'user', content: 'hello' }],
      'qwen3.5:4b',
      controller.signal,
      32,
      60_000
    );

    const first = generator.next();
    // Let the generator register listeners and issue the request.
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    const settled = await first;
    expect(settled.done).toBe(true);

    const cancelCall = invoke.mock.calls.find(([command]) => command === 'ai_stream_cancel');
    expect(cancelCall).toBeTruthy();
    expect(cancelCall![1]).toEqual({
      streamId: expect.any(String),
      armIfAbsent: true,
    });
  });
});
