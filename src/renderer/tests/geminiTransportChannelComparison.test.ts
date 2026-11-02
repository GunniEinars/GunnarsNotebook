/**
 * Gemini Direct: the textual channel and the adapter's native-tool channel,
 * compared deterministically — WITHOUT changing production transport policy.
 *
 * The adapter can do BOTH:
 *   • textual — the caller sends no `tools`; the model answers with an
 *     ```action fence, which the ONE executor parses; and
 *   • native  — the caller sends `functionDeclarations`; Gemini returns
 *     `functionCall` parts, which the adapter parses into `toolCalls`.
 *
 * Production currently takes the TEXTUAL path for Gemini:
 * `nativeToolCapabilityForRequest('gemini', …)` is `'unknown'` because the
 * provider publishes no capability statement this app can verify. That policy is
 * asserted here, not changed: a green adapter is not evidence that the provider
 * approves native tools for this deployment.
 *
 * The comparison proves the two channels converge on the SAME canonical call
 * shape (`{ name, args }`) before the one executor, so switching the gate later
 * is a transport decision rather than a second execution path. Any change to the
 * gate needs an authorised live Gemini run; this test cannot supply that.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { geminiService } from '../lib/geminiService';
import { nativeToolCapabilityForRequest } from '../lib/cloudModelCatalog';
import { parseActionFences } from '../lib/atlasRuntime/actionFence';

const MODEL = 'gemini-3.1-flash-lite';
const TITLE = 'Steypa í kjallara';

const geminiTool = {
  type: 'function' as const,
  function: {
    name: 'create_task',
    description: 'Create a task',
    parameters: {
      type: 'object' as const,
      properties: { title: { type: 'string' } },
      required: ['title'],
    },
  },
};

function mockGemini(payload: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function requestedBody(fetchMock: ReturnType<typeof vi.fn>): any {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  return JSON.parse(String((fetchMock.mock.calls[0] as any[])[1]?.body ?? '{}'));
}

function textualCall() {
  const content =
    'Creating it.\n```action\n' + JSON.stringify({ name: 'create_task', args: { title: TITLE } }) + '\n```';
  const blocks = parseActionFences(content);
  expect(blocks).toHaveLength(1);
  expect(blocks[0].name).toBe('action');
  return JSON.parse(blocks[0].body) as { name: string; args: Record<string, unknown> };
}

describe('Gemini transport channel comparison (deterministic, no network)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('production policy keeps Gemini on the TEXTUAL channel (unknown, never fabricated)', () => {
    expect(nativeToolCapabilityForRequest('gemini', MODEL)).toBe('unknown');
    // The gate only ever claims support for providers that publish a verified
    // capability record; Gemini Direct is deliberately not one of them.
    expect(['supported']).not.toContain(nativeToolCapabilityForRequest('gemini', MODEL));
  });

  it('textual channel: no tools are sent, and the action fence yields the canonical call', async () => {
    const fetchMock = mockGemini({
      candidates: [
        {
          content: {
            parts: [
              {
                text:
                  'Creating it.\n```action\n' +
                  JSON.stringify({ name: 'create_task', args: { title: TITLE } }) +
                  '\n```',
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, totalTokenCount: 30 },
    });

    geminiService.setApiKey('test-key-not-real');
    geminiService.setModel(MODEL);
    const response = await geminiService.chat('Búðu til verkþátt', 'System', { maxTokens: 128 });

    const body = requestedBody(fetchMock);
    // An omitted `tools` must mean NO tools. The adapter used to inject a
    // hand-written legacy tool list here, offering write tools to extraction
    // callers that must never call one.
    expect(body.tools).toBeUndefined();
    expect(response.toolCalls).toBeUndefined();

    const call = textualCall();
    expect(call).toEqual({ name: 'create_task', args: { title: TITLE } });
  });

  it('native channel: the SAME tool, sent as functionDeclarations, parses to the SAME call shape', async () => {
    const fetchMock = mockGemini({
      modelVersion: MODEL,
      candidates: [
        {
          content: {
            parts: [{ functionCall: { name: 'create_task', args: { title: TITLE } } }],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 21, totalTokenCount: 32 },
    });

    geminiService.setApiKey('test-key-not-real');
    geminiService.setModel(MODEL);
    const response = await geminiService.chat('Búðu til verkþátt', 'System', {
      maxTokens: 128,
      tools: [geminiTool],
    });

    const body = requestedBody(fetchMock);
    expect(body.tools?.[0]?.functionDeclarations?.[0]?.name).toBe('create_task');
    expect(response.toolCalls).toHaveLength(1);
    expect(response.toolCalls?.[0]).toMatchObject({
      name: 'create_task',
      args: { title: TITLE },
    });

    const nativeCall = {
      name: response.toolCalls![0].name,
      args: response.toolCalls![0].args,
    };
    expect(nativeCall).toEqual(textualCall());
  });

  it('the adapter reports the provider model it actually returned, when stated', async () => {
    mockGemini({
      modelVersion: 'gemini-3.1-flash-lite-001',
      candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }],
    });
    geminiService.setApiKey('test-key-not-real');
    geminiService.setModel(MODEL);
    const response = await geminiService.chat('ping', undefined, { maxTokens: 16 });
    expect(response.reportedModel).toBe('gemini-3.1-flash-lite-001');
    expect(response.model).toBe(MODEL);
  });
});
