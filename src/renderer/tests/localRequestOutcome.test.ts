/**
 * B2 R2 + R3 — the local stream's timeout path.
 *
 * The reviewed code:
 *   • yielded the timeout notice but never asked the backend to stop, so the
 *     single llama-server slot stayed busy for the abandoned generation;
 *   • settled the UI as soon as the frontend stopped reading, with no fact
 *     about whether the Rust command had actually returned;
 *   • always wrote `success: true` to `ai_model_performance` from the stream's
 *     `finally`, so the AI requests panel reported timeouts, cancellations and
 *     empty answers as successful completions.
 *
 * These tests drive the REAL `TextAiService.streamChatResponse` with a
 * controllable Tauri adapter. They assert:
 *
 *   1. a TTF timeout sends `ai_stream_cancel` for THAT stream id;
 *   2. the timeout's sentinel is not yielded until the backend command settled;
 *   3. a load timeout yields a truthful, non-empty message and cancels;
 *   4. cancellation is per-stream (a second stream is untouched);
 *   5. a normal stream still works and is recorded as success;
 *   6. an empty stream is recorded as a failure;
 *   7. the next turn dispatches a NEW stream and succeeds;
 *   8. a cancelled cloud stream is recorded as a failure, not a success.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const invokes: Array<{ command: string; args: any }> = [];
  const events: string[] = [];
  const handlers = new Map<string, Set<(event: any) => void>>();
  let chatResolve: (() => void) | null = null;
  let holdChat = false;
  let chatResolveDelayMs = 0;
  let cancelFact: any = {
    cancelled: true,
    armed: false,
    pending: false,
    dispatched: true,
    responded: false,
  };

  const emit = (event: string, payload: any) => {
    for (const handler of handlers.get(event) ?? []) handler({ payload });
  };

  const invoke = vi.fn(async (command: string, args?: any) => {
    invokes.push({ command, args });
    if (command === 'ai_stream_chat') {
      if (!holdChat) return undefined;
      return new Promise<void>((resolve) => {
        chatResolve = () => {
          if (chatResolveDelayMs > 0) {
            setTimeout(() => {
              events.push('settled');
              resolve();
            }, chatResolveDelayMs);
          } else {
            events.push('settled');
            resolve();
          }
        };
      });
    }
    if (command === 'ai_stream_cancel') {
      events.push('cancel');
      const resolveChat = chatResolve;
      chatResolve = null;
      if (resolveChat) resolveChat();
      return cancelFact;
    }
    return undefined;
  });

  const listen = vi.fn(async (event: string, handler: (event: any) => void) => {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)!.add(handler);
    return () => {
      handlers.get(event)?.delete(handler);
    };
  });

  return {
    invokes,
    events,
    invoke,
    listen,
    emit,
    setHoldChat: (value: boolean) => {
      holdChat = value;
    },
    setChatResolveDelay: (value: number) => {
      chatResolveDelayMs = value;
    },
    setCancelFact: (value: any) => {
      cancelFact = value;
    },
    reset: () => {
      invokes.length = 0;
      events.length = 0;
      handlers.clear();
      chatResolve = null;
      holdChat = false;
      chatResolveDelayMs = 0;
      cancelFact = {
        cancelled: true,
        armed: false,
        pending: false,
        dispatched: true,
        responded: false,
      };
      invoke.mockClear();
      listen.mockClear();
    },
  };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: h.invoke, listen: h.listen },
}));

import { TextAiService } from '../lib/textAiService';
import { recordStreamPerformance } from '../lib/aiPerformanceTracker';

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const chatCalls = () => h.invokes.filter((call) => call.command === 'ai_stream_chat');
const cancelCalls = () => h.invokes.filter((call) => call.command === 'ai_stream_cancel');
const performanceCalls = () =>
  h.invokes.filter((call) => call.command === 'ai:performanceCreate');

async function waitFor(predicate: () => boolean, timeoutMs = 3000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await tick(10);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function start(
  options: {
    ttfDeadlineMs?: number;
    loadTimeoutOverrideMs?: number;
    signal?: AbortSignal;
  } = {}
) {
  return new TextAiService().streamChatResponse(
    [{ role: 'user', content: 'hello' }],
    'qwen3.5:4b',
    options.signal,
    32,
    options.ttfDeadlineMs,
    undefined,
    options.loadTimeoutOverrideMs
  );
}

async function drain(generator: AsyncGenerator<string, void, unknown>): Promise<string[]> {
  const chunks: string[] = [];
  for await (const chunk of generator) chunks.push(chunk);
  return chunks;
}

beforeEach(() => {
  h.reset();
});

describe('R2 — a timeout cancels the provider stream', () => {
  it('sends one cancel for the timed-out stream, and waits for the backend to settle', async () => {
    h.setHoldChat(true);
    // The Rust command returns 200 ms AFTER accepting the cancel. A UI that
    // settled on the cancel response alone would yield the sentinel ~200 ms
    // early.
    h.setChatResolveDelay(200);

    const chunks: string[] = [];
    for await (const chunk of start({ ttfDeadlineMs: 5 })) {
      if (chunk === '__TTF_EXCEEDED__') h.events.push('notice');
      chunks.push(chunk);
    }

    expect(chunks).toContain('__TTF_EXCEEDED__');
    expect(cancelCalls()).toHaveLength(1);
    expect(chatCalls()).toHaveLength(1);
    expect(cancelCalls()[0].args.streamId).toBe(chatCalls()[0].args.streamId);
    expect(cancelCalls()[0].args.armIfAbsent).toBe(true);
    // ORDER, not wall-clock: the cancel is sent, the backend command returns,
    // and only then is the timeout sentinel delivered to the UI. A slow machine
    // cannot make this pass early, and a fast-but-wrong implementation cannot
    // make it pass at all.
    expect(h.events).toEqual(['cancel', 'settled', 'notice']);
  }, 20_000);

  it('a load timeout yields a truthful, non-empty message and cancels the stream', async () => {
    const chunks = await drain(start({ loadTimeoutOverrideMs: 5 }));
    const text = chunks.join('');

    expect(text).toContain('stopped waiting');
    expect(text).toContain('stopped streaming this request');
    expect(text).toContain('may still be finishing');
    expect(text.trim().length).toBeGreaterThan(60);
    expect(cancelCalls()).toHaveLength(1);
    expect(cancelCalls()[0].args.streamId).toBe(chatCalls()[0].args.streamId);
  });

  it('does not say the backend confirmed cancellation when it did not', async () => {
    h.setHoldChat(true);
    h.setChatResolveDelay(3500);
    h.setCancelFact({ cancelled: false, armed: false, pending: false, dispatched: true, responded: false });

    const chunks = await drain(start({ loadTimeoutOverrideMs: 5 }));
    const text = chunks.join('');
    expect(text).toContain('could not confirm');
    expect(text).not.toContain('stopped streaming this request');
  }, 20_000);

  it('cancels only the intended stream', async () => {
    const ca = new AbortController();
    const cb = new AbortController();
    const aCollection = drain(start({ ttfDeadlineMs: 60_000, signal: ca.signal }));
    const bCollection = drain(start({ ttfDeadlineMs: 60_000, signal: cb.signal }));
    await waitFor(() => chatCalls().length === 2, 3000, 'both dispatches');

    const [aId, bId] = chatCalls().map((call) => call.args.streamId as string);
    expect(aId).not.toBe(bId);

    ca.abort();
    await aCollection;
    const firstCancels = cancelCalls();
    expect(firstCancels).toHaveLength(1);
    expect(firstCancels[0].args.streamId).toBe(aId);
    expect(firstCancels[0].args.streamId).not.toBe(bId);

    cb.abort();
    await bCollection;
    expect(cancelCalls()).toHaveLength(2);
    expect(cancelCalls()[1].args.streamId).toBe(bId);
  });
});

describe('R3 — request outcome accounting', () => {
  it('records a timeout as a failure, not a successful completion', async () => {
    await drain(start({ ttfDeadlineMs: 5 }));
    await waitFor(() => performanceCalls().length >= 1, 3000, 'the performance row');

    const row = performanceCalls().at(-1)!.args;
    expect(row.success).toBe(false);
    expect(row.error_message).toMatch(/first token/i);
  });

  it('records a load timeout as a failure', async () => {
    await drain(start({ loadTimeoutOverrideMs: 5 }));
    await waitFor(() => performanceCalls().length >= 1, 3000, 'the performance row');

    const row = performanceCalls().at(-1)!.args;
    expect(row.success).toBe(false);
    expect(row.error_message).toMatch(/timed out/i);
  });

  it('records an empty stream as a failure', async () => {
    const collect = drain(start({ ttfDeadlineMs: 60_000 }));
    await waitFor(() => chatCalls().length === 1, 3000, 'the dispatch');
    const { streamId } = chatCalls()[0].args;
    h.emit('ai-stream-done', { streamId, content: '', toolCalls: null });
    const chunks = await collect;
    expect(chunks).toHaveLength(0);

    await waitFor(() => performanceCalls().length >= 1, 3000, 'the performance row');
    const row = performanceCalls().at(-1)!.args;
    expect(row.success).toBe(false);
    expect(row.error_message).toMatch(/empty/i);
  });

  it('keeps a normal successful stream unchanged', async () => {
    const collect = drain(start({ ttfDeadlineMs: 60_000 }));
    await waitFor(() => chatCalls().length === 1, 3000, 'the dispatch');
    const { streamId } = chatCalls()[0].args;
    h.emit('ai-stream-token', { streamId, token: 'Hello' });
    h.emit('ai-stream-done', { streamId, content: 'Hello', toolCalls: null });

    const chunks = await collect;
    expect(chunks.join('')).toContain('Hello');
    expect(cancelCalls()).toHaveLength(0);

    await waitFor(() => performanceCalls().length >= 1, 3000, 'the performance row');
    const row = performanceCalls().at(-1)!.args;
    expect(row.success).toBe(true);
    expect(row.error_message).toBeUndefined();
  });

  it('a subsequent local turn works after a timeout', async () => {
    await drain(start({ ttfDeadlineMs: 5 }));
    const firstId = chatCalls()[0].args.streamId;

    const collect = drain(start({ ttfDeadlineMs: 60_000 }));
    await waitFor(() => chatCalls().length === 2, 3000, 'the next dispatch');
    const secondId = chatCalls()[1].args.streamId;
    expect(secondId).not.toBe(firstId);

    h.emit('ai-stream-token', { streamId: secondId, token: 'Second answer' });
    h.emit('ai-stream-done', { streamId: secondId, content: 'Second answer', toolCalls: null });
    const chunks = await collect;
    expect(chunks.join('')).toContain('Second answer');
  });

  it('records a cancelled cloud stream as a failure, not a success', async () => {
    await recordStreamPerformance({
      provider: 'openrouter',
      model: 'google/gemini-3.1-flash-lite',
      responseTimeMs: 120,
      responseText: 'partial answer',
      cancelled: true,
    });
    await waitFor(() => performanceCalls().length >= 1, 3000, 'the performance row');
    const row = performanceCalls().at(-1)!.args;
    expect(row.success).toBe(false);
    expect(row.error_message).toMatch(/cancelled/i);
  });
});
