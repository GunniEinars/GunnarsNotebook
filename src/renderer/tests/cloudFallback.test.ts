/**
 * Cloud-to-cloud-to-local stability chain.
 *
 * A daily free-tier cap on the configured provider (Gemini, say) used to mean
 * every request quietly downgraded straight to the local CPU model — even
 * with a second cloud provider (OpenRouter) sitting configured and unused.
 * `getCloudServiceWithFallback()` tries the configured primary, then any
 * OTHER configured cloud provider, and only lets the caller's own local
 * fallback run once every cloud candidate has failed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const openRouter = vi.hoisted(() => ({
  isConfigured: vi.fn(() => false),
  getModel: vi.fn(() => 'openrouter-model'),
  chat: vi.fn(async () => ({ response: 'from openrouter', model: 'openrouter-model' })),
  streamChat: vi.fn(async function* () {
    yield 'or-chunk-1';
    yield 'or-chunk-2';
  }),
}));

const gemini = vi.hoisted(() => ({
  isConfigured: vi.fn(() => false),
  getModel: vi.fn(() => 'gemini-model'),
  chat: vi.fn(async () => ({ response: 'from gemini', model: 'gemini-model' })),
  streamChat: vi.fn(async function* () {
    yield 'gem-chunk-1';
    yield 'gem-chunk-2';
  }),
}));

vi.mock('../lib/openRouterService', () => ({ openRouterService: openRouter }));
vi.mock('../lib/geminiService', () => ({ geminiService: gemini }));

import { getCloudServicesInOrder, getCloudServiceWithFallback } from '../lib/cloudProviderFactory';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

beforeEach(() => {
  vi.clearAllMocks();
  openRouter.isConfigured.mockReturnValue(false);
  gemini.isConfigured.mockReturnValue(false);
  openRouter.chat.mockResolvedValue({ response: 'from openrouter', model: 'openrouter-model' });
  gemini.chat.mockResolvedValue({ response: 'from gemini', model: 'gemini-model' });
  openRouter.streamChat.mockImplementation(async function* () {
    yield 'or-chunk-1';
    yield 'or-chunk-2';
  });
  gemini.streamChat.mockImplementation(async function* () {
    yield 'gem-chunk-1';
    yield 'gem-chunk-2';
  });
  useAiSettingsStore.setState({ cloudProvider: 'gemini' });
});

describe('getCloudServicesInOrder', () => {
  it('lists the configured primary first, then the other configured provider', () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    const order = getCloudServicesInOrder().map((s) => s.getProviderName());
    expect(order).toEqual(['gemini', 'openrouter']);
  });

  it('drops an unconfigured primary but keeps a configured secondary', () => {
    gemini.isConfigured.mockReturnValue(false);
    openRouter.isConfigured.mockReturnValue(true);
    const order = getCloudServicesInOrder().map((s) => s.getProviderName());
    expect(order).toEqual(['openrouter']);
  });

  it('returns just the primary when no secondary is configured', () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(false);
    const order = getCloudServicesInOrder().map((s) => s.getProviderName());
    expect(order).toEqual(['gemini']);
  });

  it('returns nothing when no cloud provider is configured at all', () => {
    expect(getCloudServicesInOrder()).toHaveLength(0);
  });

  it('flips order when the OTHER provider is primary', () => {
    useAiSettingsStore.setState({ cloudProvider: 'openrouter' });
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    const order = getCloudServicesInOrder().map((s) => s.getProviderName());
    expect(order).toEqual(['openrouter', 'gemini']);
  });
});

describe('getCloudServiceWithFallback — chat()', () => {
  it('answers from the primary and never touches the secondary when it succeeds', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);

    const res = await getCloudServiceWithFallback().chat('hi', 'sys');
    expect(res.response).toBe('from gemini');
    expect(openRouter.chat).not.toHaveBeenCalled();
  });

  it('falls back to the secondary cloud provider when the primary throws (e.g. quota exhausted)', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    gemini.chat.mockRejectedValue(new Error('429 quota exceeded'));

    const res = await getCloudServiceWithFallback().chat('hi', 'sys');
    expect(res.response).toBe('from openrouter');
    expect(gemini.chat).toHaveBeenCalledTimes(1);
    expect(openRouter.chat).toHaveBeenCalledTimes(1);
  });

  it('only rejects once EVERY configured cloud provider has failed', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    gemini.chat.mockRejectedValue(new Error('gemini down'));
    openRouter.chat.mockRejectedValue(new Error('openrouter down'));

    await expect(getCloudServiceWithFallback().chat('hi', 'sys')).rejects.toThrow('openrouter down');
    expect(gemini.chat).toHaveBeenCalledTimes(1);
    expect(openRouter.chat).toHaveBeenCalledTimes(1);
  });

  it('is a no-op wrapper when only one provider is configured', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(false);

    const res = await getCloudServiceWithFallback().chat('hi', 'sys');
    expect(res.response).toBe('from gemini');
    expect(openRouter.chat).not.toHaveBeenCalled();
  });

  // ── Phase 2: a returned response is NEVER replayed against another provider ──
  // The rule the brief restates: once a provider has produced anything — text,
  // a tool call, a tool result — a second model must not silently continue or
  // complete the turn. Replay safety beats availability.

  it('a response carrying TOOL CALLS is returned whole; the secondary is never invoked', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    gemini.chat.mockResolvedValue({
      response: '',
      model: 'gemini-model',
      toolCalls: [{ id: 't1', name: 'create_artifact', args: { title: 'X' } }],
    });

    const res = await getCloudServiceWithFallback().chat('hi', 'sys');
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls?.[0].name).toBe('create_artifact');
    // The tool call is the result of the turn — a second provider must not be
    // asked to produce another one (that is how a turn gets executed twice).
    expect(openRouter.chat).not.toHaveBeenCalled();
  });

  it('the identity on the answer is the provider that ACTUALLY answered', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    gemini.chat.mockRejectedValue(new Error('429 quota exceeded'));

    const res = await getCloudServiceWithFallback().chat('hi', 'sys');
    // Primary was gemini; the answer came from openrouter and says so. Nothing
    // may render this as "gemini answered".
    expect(res.model).toBe('openrouter-model');
    expect(getCloudServiceWithFallback().getProviderName()).toBe('gemini'); // the CONFIGURED primary, not the answerer
  });
});

describe('getCloudServiceWithFallback — streamChat()', () => {
  async function collect(gen: AsyncGenerator<string, void, unknown>): Promise<string[]> {
    const chunks: string[] = [];
    for await (const c of gen) chunks.push(c);
    return chunks;
  }

  it('streams from the primary when it works', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);

    const chunks = await collect(getCloudServiceWithFallback().streamChat([{ role: 'user', content: 'hi' }]));
    expect(chunks).toEqual(['gem-chunk-1', 'gem-chunk-2']);
    expect(openRouter.streamChat).not.toHaveBeenCalled();
  });

  it('falls back to the secondary when the primary fails BEFORE yielding anything', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    // eslint-disable-next-line require-yield -- simulates an immediate failure, no chunk ever produced
    gemini.streamChat.mockImplementation(async function* () {
      throw new Error('429 quota exceeded');
    });

    const chunks = await collect(getCloudServiceWithFallback().streamChat([{ role: 'user', content: 'hi' }]));
    expect(chunks).toEqual(['or-chunk-1', 'or-chunk-2']);
  });

  it('propagates a MID-stream failure instead of splicing in a second provider', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    gemini.streamChat.mockImplementation(async function* () {
      yield 'gem-chunk-1';
      throw new Error('connection dropped mid-stream');
    });

    const gen = getCloudServiceWithFallback().streamChat([{ role: 'user', content: 'hi' }]);
    await expect(collect(gen)).rejects.toThrow('connection dropped mid-stream');
    // Never spliced in the other provider's output after a partial answer.
    expect(openRouter.streamChat).not.toHaveBeenCalled();
  });
});

describe('getCloudServiceWithFallback — isConfigured()', () => {
  it('is true if ANY candidate is configured, not just the primary', () => {
    gemini.isConfigured.mockReturnValue(false);
    openRouter.isConfigured.mockReturnValue(true);
    expect(getCloudServiceWithFallback().isConfigured()).toBe(true);
  });

  it('is false when nothing at all is configured', () => {
    expect(getCloudServiceWithFallback().isConfigured()).toBe(false);
  });
});

/**
 * One bounded retry for a TRANSIENT provider fault.
 *
 * Reported live: a turn failed on the primary with `finish_reason=error` and on
 * the secondary with `MALFORMED_FUNCTION_CALL`, while the same request succeeded
 * moments later. With nothing emitted, retrying is safe — no text was yielded
 * and no tool call was parsed, so there is nothing to duplicate.
 */
describe('getCloudServiceWithFallback — one bounded retry for transient faults', () => {
  // `vi.clearAllMocks()` clears recorded calls, not queued `mockResolvedValueOnce`
  // entries — an unconsumed queue from one test would silently feed the next and
  // make a rejecting call resolve. Re-prime from scratch in this block.
  beforeEach(() => {
    openRouter.chat.mockReset();
    openRouter.streamChat.mockReset();
    gemini.chat.mockReset();
    gemini.streamChat.mockReset();
    openRouter.chat.mockImplementation(async () => ({ response: 'from openrouter', model: 'openrouter-model' }));
    gemini.chat.mockImplementation(async () => ({ response: 'from gemini', model: 'gemini-model' }));
    openRouter.streamChat.mockImplementation(async function* () {
      yield 'or-chunk-1';
      yield 'or-chunk-2';
    });
    gemini.streamChat.mockImplementation(async function* () {
      yield 'gem-chunk-1';
      yield 'gem-chunk-2';
    });
  });

  async function collect(gen: AsyncGenerator<string, void, unknown>): Promise<string[]> {
    const chunks: string[] = [];
    for await (const c of gen) chunks.push(c);
    return chunks;
  }

  it('classifies transient upstream faults as retryable and deterministic ones as not', async () => {
    const { isRetryableCloudFailure } = await import('../lib/cloudErrors');
    // The two live failures.
    expect(isRetryableCloudFailure(new Error('OpenRouter model error (finish_reason=error): "x"'))).toBe(true);
    expect(isRetryableCloudFailure(new Error('Gemini returned no content … finishReason=MALFORMED_FUNCTION_CALL'))).toBe(true);
    expect(isRetryableCloudFailure(new Error('OpenRouter API error: 429 - rate limited'))).toBe(true);
    expect(isRetryableCloudFailure(new Error('Failed to fetch'))).toBe(true);
    // Deterministic — retrying only doubles the wait.
    expect(isRetryableCloudFailure(new Error('Gemini API error: 404 - model not found'))).toBe(false);
    expect(isRetryableCloudFailure(new Error('OpenRouter API error: 401 - invalid_api_key'))).toBe(false);
    expect(isRetryableCloudFailure(new Error('Gemini API key not configured'))).toBe(false);
  });

  it('retries a transient failure and answers, without a second logical answer', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    // The primary keeps failing transiently; the secondary fails once, then works.
    gemini.chat.mockRejectedValue(new Error('Gemini returned no content … MALFORMED_FUNCTION_CALL'));
    openRouter.chat.mockRejectedValueOnce(new Error('OpenRouter model error (finish_reason=error): "unknown"'));
    openRouter.chat.mockResolvedValueOnce({ response: 'from openrouter', model: 'openrouter-model' });

    const res = await getCloudServiceWithFallback().chat('hi', 'sys');
    expect(res.response).toBe('from openrouter');
    // Attempt 1: both providers failed. Attempt 2: the secondary answered and the
    // ladder stopped — exactly one ANSWER, never two.
    expect(gemini.chat).toHaveBeenCalledTimes(2);
    expect(openRouter.chat).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry a deterministic failure', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    gemini.chat.mockRejectedValue(new Error('Gemini API error: 404 - model not found'));
    openRouter.chat.mockRejectedValue(new Error('OpenRouter API error: 404 - no endpoints found'));

    await expect(getCloudServiceWithFallback().chat('hi', 'sys')).rejects.toThrow();
    expect(gemini.chat).toHaveBeenCalledTimes(1);
    expect(openRouter.chat).toHaveBeenCalledTimes(1);
  });

  it('retries a stream that failed before yielding, and never duplicates output', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    let attempt = 0;
    gemini.streamChat.mockImplementation(async function* () {
      attempt++;
      if (attempt === 1) throw new Error('Gemini returned no content … MALFORMED_FUNCTION_CALL');
      yield 'gem-chunk-1';
      yield 'gem-chunk-2';
    });
    // A provider that fails on the REQUEST, before yielding anything — which is
    // the only shape that may fall back without splicing two providers' output
    // together. `require-yield` is wrong for this stub: the point IS that no
    // chunk is produced before the failure.
    // eslint-disable-next-line require-yield
    openRouter.streamChat.mockImplementation(async function* () {
      throw new Error('OpenRouter model error (finish_reason=error): "unknown"');
    });

    const chunks = await collect(getCloudServiceWithFallback().streamChat([{ role: 'user', content: 'hi' }]));
    expect(chunks).toEqual(['gem-chunk-1', 'gem-chunk-2']);
    // The transient stream was retried exactly once.
    expect(gemini.streamChat).toHaveBeenCalledTimes(2);
  });

  it('never retries the stream after output has been delivered', async () => {
    gemini.isConfigured.mockReturnValue(true);
    openRouter.isConfigured.mockReturnValue(true);
    gemini.streamChat.mockImplementation(async function* () {
      yield 'gem-chunk-1';
      throw new Error('OpenRouter model error (finish_reason=error): "mid"');
    });

    await expect(
      collect(getCloudServiceWithFallback().streamChat([{ role: 'user', content: 'hi' }]))
    ).rejects.toThrow();
    // Exactly one attempt: a partial answer plus a retry would duplicate output.
    expect(gemini.streamChat).toHaveBeenCalledTimes(1);
    expect(openRouter.streamChat).not.toHaveBeenCalled();
  });
});
