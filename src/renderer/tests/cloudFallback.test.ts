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
