/**
 * B2 final remediation — the PRE-DISPATCH cancellation race (F3).
 *
 * The independent review delayed `tauriAdapter.listen()`, aborted while the four
 * registrations were still in flight, and observed `ai_stream_chat` invoked
 * afterwards: the one-shot cancel had reached Rust before the stream registered,
 * answered `cancelled:false`, and the provider request started after the UI had
 * already reported cancellation.
 *
 * These tests drive the REAL `TextAiService.streamChatResponse` with a
 * controllable listener mock. They assert the lifecycle boundary, not a helper:
 *
 *   • zero `ai_stream_chat` dispatches for a pre-dispatch Stop;
 *   • no `ai_stream_cancel` is even needed for a turn that never dispatched;
 *   • every registration is disposed exactly once;
 *   • a post-dispatch Stop cancels that stream exactly once (repeated Stop is
 *     idempotent) and does not leak a later request from the cancelled turn;
 *   • an immediate next request dispatches with a NEW stream id.
 *
 * Rust's side of the ordering contract (`armIfAbsent` → pre-cancel consumed at
 * registration) is covered by `commands::ai::stream_cancel_tests`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const invokes: Array<{ command: string; args: any }> = [];
  const invoke = vi.fn((command: string, args?: any) => {
    invokes.push({ command, args });
    return Promise.resolve(undefined);
  });
  return {
    manual: false,
    listenEvents: [] as string[],
    pending: [] as Array<() => void>,
    unlisteners: [] as Array<ReturnType<typeof vi.fn>>,
    invokes,
    invoke,
  };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: h.invoke,
    listen: (event: string) => {
      h.listenEvents.push(event);
      const unlisten = vi.fn();
      h.unlisteners.push(unlisten);
      if (!h.manual) return Promise.resolve(unlisten);
      return new Promise<() => void>((resolve) => {
        h.pending.push(() => resolve(unlisten));
      });
    },
  },
}));

import { TextAiService } from '../lib/textAiService';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const chatCalls = () => h.invokes.filter((call) => call.command === 'ai_stream_chat');
const cancelCalls = () => h.invokes.filter((call) => call.command === 'ai_stream_cancel');

async function releaseNextListen(): Promise<void> {
  for (let i = 0; i < 100 && h.pending.length === 0; i++) await Promise.resolve();
  const release = h.pending.shift();
  if (!release) throw new Error('no pending listen registration');
  release();
  await tick();
}

async function waitForChatDispatch(count: number): Promise<void> {
  for (let i = 0; i < 200 && chatCalls().length < count; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
  expect(chatCalls().length).toBeGreaterThanOrEqual(count);
}

function start(signal?: AbortSignal) {
  const service = new TextAiService();
  return service.streamChatResponse(
    [{ role: 'user', content: 'hello' }],
    'qwen3.5:4b',
    signal,
    32,
    60_000
  );
}

beforeEach(() => {
  h.manual = false;
  h.listenEvents = [];
  h.pending = [];
  h.unlisteners = [];
  h.invokes.length = 0;
  h.invoke.mockClear();
});

describe('F3 — Stop before dispatch', () => {
  it('aborts during the four listener registrations and sends NOTHING', async () => {
    h.manual = true;
    const controller = new AbortController();
    const generator = start(controller.signal);
    const first = generator.next();
    // Attach a handler immediately: the rejection can land inside a later
    // `releaseNextListen()` tick, before the assertion below awaits it.
    first.catch(() => {});

    // All four registrations have been ISSUED; the fourth is still pending.
    await releaseNextListen();
    await releaseNextListen();
    await releaseNextListen();
    expect(h.listenEvents).toHaveLength(4);
    expect(h.pending).toHaveLength(1);

    controller.abort();
    await releaseNextListen();

    await expect(first).rejects.toMatchObject({ name: 'AbortError' });

    // The provider was never asked for a token.
    expect(chatCalls()).toHaveLength(0);
    // No cancel was needed: no request was ever dispatched.
    expect(cancelCalls()).toHaveLength(0);
    // Each of the four listeners was disposed exactly once.
    expect(h.listenEvents).toHaveLength(4);
    for (const unlisten of h.unlisteners) {
      expect(unlisten).toHaveBeenCalledTimes(1);
    }
  });

  it('aborts in the last-registration window before the pre-dispatch check', async () => {
    h.manual = true;
    const controller = new AbortController();
    const generator = start(controller.signal);
    const first = generator.next();
    first.catch(() => {});

    await releaseNextListen();
    await releaseNextListen();
    await releaseNextListen();
    // Resolve the fourth and abort in the SAME synchronous turn, before the
    // generator's continuation is allowed to run.
    const releaseFourth = h.pending.shift();
    expect(releaseFourth).toBeTruthy();
    releaseFourth!();
    controller.abort();

    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(chatCalls()).toHaveLength(0);
    expect(cancelCalls()).toHaveLength(0);
    for (const unlisten of h.unlisteners) {
      expect(unlisten).toHaveBeenCalledTimes(1);
    }
  });

  it('a pre-dispatch abort leaves no active stream and no later request', async () => {
    h.manual = true;
    const controller = new AbortController();
    const generator = start(controller.signal);
    const first = generator.next();
    first.catch(() => {});
    await releaseNextListen();
    controller.abort();
    await releaseNextListen();
    await releaseNextListen();
    await releaseNextListen();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });

    await tick();
    await tick();
    expect(chatCalls()).toHaveLength(0);
    expect(cancelCalls()).toHaveLength(0);
  });
});

describe('F3 — Stop after dispatch, and the next Send', () => {
  it('cancels a dispatched stream once, then a new request dispatches with a new id', async () => {
    const controller = new AbortController();
    const generator = start(controller.signal);
    const first = generator.next();
    await waitForChatDispatch(1);

    const firstId = chatCalls()[0].args.streamId as string;
    expect(firstId).toBeTruthy();

    controller.abort();
    const settled = await first;
    expect(settled.done).toBe(true);

    const firstCancels = cancelCalls().filter((call) => call.args?.streamId === firstId);
    expect(firstCancels).toHaveLength(1);
    expect(firstCancels[0].args).toEqual({ streamId: firstId, armIfAbsent: true });

    // No later request may come from the cancelled turn.
    await tick();
    await tick();
    expect(chatCalls()).toHaveLength(1);

    // The immediate next request is a new stream and dispatches normally.
    const controller2 = new AbortController();
    const generator2 = start(controller2.signal);
    const next = generator2.next();
    await waitForChatDispatch(2);
    const secondId = chatCalls()[1].args.streamId as string;
    expect(secondId).not.toBe(firstId);
    expect(chatCalls()).toHaveLength(2);

    controller2.abort();
    await next;
    expect(cancelCalls().some((call) => call.args?.streamId === secondId)).toBe(true);
  });

  it('repeated Stop sends exactly one cancel for that stream', async () => {
    const controller = new AbortController();
    const generator = start(controller.signal);
    const first = generator.next();
    await waitForChatDispatch(1);
    const id = chatCalls()[0].args.streamId as string;

    controller.abort();
    controller.abort();
    controller.abort();
    await first;

    expect(cancelCalls().filter((call) => call.args?.streamId === id)).toHaveLength(1);
  });

  it('an aborted turn never emits a stale tool-call sentinel', async () => {
    const controller = new AbortController();
    const generator = start(controller.signal);
    const first = generator.next();
    await waitForChatDispatch(1);
    controller.abort();
    const settled = await first;
    // No value may be produced after cancellation settled.
    expect(settled.done).toBe(true);
    expect(settled.value).toBeUndefined();
  });
});
