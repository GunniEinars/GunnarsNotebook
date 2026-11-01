/**
 * An empty answer must never be silent, and a failed request must never be
 * recorded as a success.
 *
 * Reported live, four times in a row. Asked "Lokaðu RFI — Ítrekun: Breytingar á
 * samningi - JAR og BUR", Atlas produced a **completely empty chat bubble** —
 * no text, no error, no tool confirmation — while the AI requests panel showed
 * `google/gemini-3.1-flash-lite · openrouter · 0ms · - · - · Tókst`.
 *
 * Nothing had been suppressed. The token column is computed from the RAW
 * provider output before any of `agentController`'s action-block suppression,
 * so a blank token count means OpenRouter returned a 200 stream carrying **zero
 * content deltas**. Four defects turned that into an unrecoverable silence:
 *
 *  1. `openRouterService.streamChat` threw
 *     `OpenRouter model error (finish_reason=error): …` from inside a `try`
 *     whose catch re-threw only messages starting with `OpenRouter API error:`.
 *     The one check written to catch an in-stream model failure could never
 *     fire — it was swallowed into a `console.warn`.
 *  2. OpenRouter had no "stream produced nothing" guard at all.
 *     `geminiService.streamChat` has always had one, so the same provider
 *     failure was loud on Gemini and silent on OpenRouter — the default.
 *  3. `agentController` reported an empty response only when `isHeavyTier`, so
 *     an ordinary chat turn that came back empty yielded nothing and said
 *     nothing.
 *  4. `updateContext` persisted the empty answer as `content: ''`. Not a
 *     correctness bug — `getContext` filters empty messages back out when it
 *     reloads a conversation, so it was never replayed to the provider — but
 *     it consumed a `maxHistoryTurns` slot and left no trace anywhere that a
 *     turn had produced nothing at all.
 *
 * Defects 1 and 2 are the cause; 3 is why it was invisible; 4 is why there was
 * nothing in the log afterwards to look at. The four attempts were not one
 * failure latching — they were the same request failing the same way four
 * times, each time reported as a success.
 *
 * Every case below fails against the code as it stood at 3.51.0.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import { openRouterService } from '../lib/openRouterService';

const LIB = join(__dirname, '..', 'lib');
const read = (f: string) => readFileSync(join(LIB, f), 'utf8');

/**
 * Build a fetch response whose body streams the given SSE frames.
 *
 * Hand-rolled rather than a real `ReadableStream`: jsdom does not define one,
 * and the service only ever calls `body.getReader()` / `read()` /
 * `releaseLock()`.
 */
function sseResponse(frames: string[]): Response {
  const enc = new TextEncoder();
  const chunks = [...frames.map((f) => `data: ${f}\n\n`), 'data: [DONE]\n\n'].map((t) =>
    enc.encode(t)
  );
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

const delta = (content: string) =>
  JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] });

describe('openRouterService.streamChat — a failed stream must say so', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    openRouterService.setApiKey('sk-or-v1-test');
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function drain(frames: string[]): Promise<{ text: string; error: string | null }> {
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(frames)));
    let text = '';
    let error: string | null = null;
    try {
      for await (const chunk of openRouterService.streamChat([
        { role: 'user', content: 'Lokaðu RFI' },
      ])) {
        text += chunk;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    vi.unstubAllGlobals();
    return { text, error };
  }

  it('propagates finish_reason:"error" instead of warning about it', async () => {
    const { text, error } = await drain([
      JSON.stringify({
        choices: [{ delta: {}, finish_reason: 'error', error: { message: 'model failed' } }],
      }),
    ]);

    // The old code caught its own throw, logged "Failed to parse SSE line",
    // and ended the stream clean and empty.
    expect(error).toMatch(/finish_reason=error/);
    expect(text).toBe('');
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse SSE line'),
      expect.anything()
    );
  });

  it('propagates an in-stream json.error', async () => {
    const { error } = await drain([JSON.stringify({ error: { code: 429, message: 'rate limit' } })]);
    expect(error).toMatch(/OpenRouter API error/);
    expect(error).toMatch(/rate limit/);
  });

  it('treats a stream that produced nothing as a failure, not an empty answer', async () => {
    const { text, error } = await drain([
      JSON.stringify({ choices: [{ delta: {}, finish_reason: null }] }),
      JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
    ]);

    expect(text).toBe('');
    expect(error).toMatch(/no content/i);
    // The message has to be actionable — this is what the user is shown.
    expect(error).toMatch(/gemini-3\.1-flash-lite|model/i);
  });

  it('still skips a genuinely malformed SSE frame without failing the turn', async () => {
    const { text, error } = await drain(['{not json at all', delta('Halló'), delta(' Gunnar')]);
    expect(error).toBeNull();
    expect(text).toBe('Halló Gunnar');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse SSE line'),
      expect.anything()
    );
  });

  it('a normal stream is unaffected', async () => {
    const { text, error } = await drain([delta('RFI'), delta(' lokað')]);
    expect(error).toBeNull();
    expect(text).toBe('RFI lokað');
  });

  it('a tool-call-only stream is not treated as empty', async () => {
    const { text, error } = await drain([
      JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'c1', function: { name: 'update_rfi', arguments: '{"id":"x"}' } },
              ],
            },
            finish_reason: null,
          },
        ],
      }),
    ]);
    expect(error).toBeNull();
    expect(text).toContain('update_rfi');
  });
});

describe('agentController — an empty answer speaks, on every tier', () => {
  const src = read('agentController.ts');

  it('the cloud empty-response guard is no longer gated on isHeavyTier', () => {
    expect(src).not.toContain("if (isHeavyTier && !fullContent.trim() && !signal?.aborted) {");
    expect(src).toMatch(
      /!fullContent\.trim\(\) &&\s*\n\s*!nativeToolCallsFromStream &&\s*\n\s*!signal\?\.aborted/
    );
  });

  it('the local empty-response guard is no longer gated on isHeavyTier', () => {
    expect(src).not.toContain(
      'if (isHeavyTier && !fullContent.trim() && !signal?.aborted && !ttfTimedOut) {'
    );
    expect(src).toMatch(
      /!fullContent\.trim\(\) &&\s*\n\s*!nativeToolCallsFromStream &&\s*\n\s*!signal\?\.aborted &&\s*\n\s*!ttfTimedOut/
    );
  });

  it('a native tool call is still allowed to leave fullContent empty', () => {
    // Both guards must exempt it, or a turn answered purely by function calling
    // would be reported as a provider failure.
    const exemptions = src.match(/!nativeToolCallsFromStream/g) ?? [];
    expect(exemptions.length).toBeGreaterThanOrEqual(2);
  });

  it('an empty assistant turn is never written to the conversation history', () => {
    // The assistant entry is CREATED only inside the `historyContent.trim()`
    // guard, and only that guard adds it to the turn's durable entries.
    expect(src).toMatch(
      /if \(historyContent\.trim\(\)\) \{\s*\n\s*assistantMessageId = newConversationMessageId\(\);\s*\n\s*const assistantEntry/
    );
    // `getContext` already filtered these on read, so the old push was noise
    // rather than corruption — but it burned a history slot and recorded
    // nothing about a turn that had said nothing.
    expect(src).not.toMatch(
      /\n {4}context\.history\.push\(\{\n {6}role: 'assistant',\n {6}content: historyContent,/
    );
    // ...and the occurrence is logged, which is the whole point.
    expect(src).toMatch(/appWarn\('\[Atlas\]', 'Empty answer not written to history'/);
  });
});

describe('cloudProviderFactory — a streamed request reports its real duration', () => {
  const src = read('cloudProviderFactory.ts');

  it('no adapter times a synthetic resolve any more', () => {
    // `async () => ({ response: responseText, model })` resolves instantly, so
    // every streamed turn recorded 0ms — which is why the live log showed four
    // `0ms ... Tókst` rows for four failed turns.
    expect(src).not.toContain('async () => ({ response: responseText, model })');
  });

  it('every streaming adapter measures wall-clock across the stream', () => {
    // The count is DERIVED from the record calls themselves, not hard-coded:
    // this pass added the DeepSeek and OpenAI-compatible adapters, and a guard
    // pinned to "2" would have to be edited for every new provider — which is
    // how a guard gets weakened instead of followed. The invariant: every
    // `recordStreamPerformance` call must be fed a real wall-clock measurement.
    const recordCalls = src.match(/recordStreamPerformance\(\{/g) ?? [];
    expect(recordCalls.length).toBeGreaterThanOrEqual(2);
    const started = src.match(/const startedAt = Date\.now\(\);/g) ?? [];
    expect(started.length).toBe(recordCalls.length);
    const recorded = src.match(/responseTimeMs: Date\.now\(\) - startedAt/g) ?? [];
    expect(recorded.length).toBe(recordCalls.length);
  });

  it('a stream that threw is recorded once, as a failure', () => {
    // The old shape recorded success from a `finally` and then failure from the
    // outer catch — two contradictory rows for one request. Every record call
    // carries its captured error, so a throw produces exactly one row.
    const recordCalls = src.match(/recordStreamPerformance\(\{/g) ?? [];
    const errorField = src.match(/error: failure,/g) ?? [];
    expect(errorField.length).toBe(recordCalls.length);
  });

  it('a consumer-cancelled stream is not recorded as a success', () => {
    // A Stop (or a timeout that cancels) leaves the adapter's `finally`
    // running with no error. Without this fact every abandoned stream was a
    // successful completion in the AI requests panel.
    const recordCalls = src.match(/recordStreamPerformance\(\{/g) ?? [];
    const cancelledField = src.match(/cancelled: options\?\.signal\?\.aborted === true,/g) ?? [];
    expect(cancelledField.length).toBe(recordCalls.length);
  });
});

describe('aiPerformanceTracker — the stream entry point is honest about failure', () => {
  const src = read('aiPerformanceTracker.ts');

  it('records success from the absence of an error, never assumed', () => {
    // The failure branch now returns EARLY and states its outcome outright,
    // rather than deriving success from a ternary that both branches share.
    const errorBranch = src.slice(src.indexOf('if (input.error) {'), src.indexOf('const usage ='));
    expect(errorBranch).toContain('success: false');
    expect(src).toContain('success: true,');
  });

  it('does not report tokens or cost for a failed stream', () => {
    const errorBranch = src.slice(src.indexOf('if (input.error) {'), src.indexOf('const usage ='));
    expect(errorBranch).not.toContain('tokens_used');
    expect(errorBranch).not.toContain('cost_usd');
  });

  it('cancellation is its own failure outcome and never a provider-health failure', () => {
    const cancelBranch = src.slice(
      src.indexOf('if (cancelled) {'),
      src.indexOf('if (input.error) {')
    );
    expect(cancelBranch).toContain('success: false');
    expect(cancelBranch).toContain('cancelled by the user');
    // A Stop is not a credential/provider fault; the health chip must not go red.
    expect(cancelBranch).not.toContain('recordProviderFailure');
  });
});
