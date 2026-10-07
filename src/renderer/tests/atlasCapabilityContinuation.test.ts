/**
 * v3.79.23 — the native CONTINUATION-CAPTURE regression.
 *
 * The capability runner's transport (`buildCloudIo.complete`) sent every
 * provider-native continuation leg through `streamChat` and DISCARDED the
 * `__NATIVE_TOOL_CALLS__` sentinel, so a native `create_artifact` returned on the
 * continuation (leg 2) was read as an empty reply — `empty_response`,
 * `actualTools: []`, `artifactChannel: none`. Production's `agentController`
 * never had this defect: it captures the sentinel and normalises it.
 *
 * This suite drives the REAL `buildCloudIo` path through a scripted
 * `CloudService` — NOT an `__ioOverride`, which is exactly the bypass that hid
 * the defect from every deterministic test while the live run false-negatived —
 * and pins the parity: the sentinel is captured, the provider tool_call id and
 * arguments survive, an empty-text native call is not `empty_response`,
 * malformed/unknown calls are rejected by the app's own gate, the textual channel
 * still works, and duplicate native/textual calls execute once.
 *
 * No provider, no network, no model, no `__ioOverride`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { abortActiveCapabilityRun, runCapabilityVerification } from '../lib/atlasCapability/runner';
import { encodeNativeToolCalls, isNativeToolCallsSentinel } from '../lib/toolSchemas';
import { fetchCloudCatalog, __resetCatalogCache } from '../lib/cloudModelCatalog';
import {
  PROBE_PROJECT_ID,
  parseActionBlocks,
  type ProbeCompletion,
} from '../lib/atlasCapability/probes';
import type { CloudChatOptions, CloudResponse } from '../lib/cloudProviderFactory';
import type { CloudChatMessage } from '../lib/cloudMessages';
import type { CapabilityDimensionResult } from '../lib/atlasCapability/types';

const NATIVE_MODEL = 'vendor/native';
const TARGET = { provider: 'openrouter' as const, model: NATIVE_MODEL };

/** Seed the OpenRouter catalogue so the effective route is `supported`. */
async function seedCatalog(): Promise<void> {
  await fetchCloudCatalog('openrouter', {
    fetcher: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          {
            id: NATIVE_MODEL,
            name: NATIVE_MODEL,
            pricing: { prompt: '0.0000001', completion: '0.0000002' },
            context_length: 128000,
            supported_parameters: ['tools', 'tool_choice'],
          },
        ],
      }),
      text: async () => '',
    })) as unknown as typeof fetch,
  });
}

const PLAN_BLOCKS = [
  { id: 'b1', type: 'heading', level: 2, text: 'Undirbúningur' },
  { id: 'b2', type: 'heading', level: 2, text: 'Framkvæmd' },
  { id: 'b3', type: 'heading', level: 2, text: 'Eftirfylgni' },
];

const CREATE_ARGS = {
  projectId: PROBE_PROJECT_ID,
  title: 'Framkvæmdaáætlun',
  artifactType: 'execution_plan',
  blocks: PLAN_BLOCKS,
};

/** The provider's own wire sentinel for one native `create_artifact`. */
const nativeCreateSentinel = (id = 'call_create_1', args: unknown = CREATE_ARGS) =>
  encodeNativeToolCalls([
    { id, type: 'function', function: { name: 'create_artifact', arguments: JSON.stringify(args) } },
  ]);

const fence = (value: unknown) => '```action\n' + JSON.stringify(value) + '\n```';

const lastUser = (messages: CloudChatMessage[]) =>
  String([...messages].reverse().find((m) => m.role === 'user')?.content ?? '');

/** A scripted CloudService — the REAL transport (`buildCloudIo`) drives it. */
interface Script {
  chat?: (prompt: string, system?: string, options?: CloudChatOptions) => Partial<CloudResponse>;
  stream?: (messages: CloudChatMessage[], options?: CloudChatOptions) => AsyncGenerator<string>;
}

function makeService(script: Script) {
  return {
    async chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
      return { response: '', model: NATIVE_MODEL, ...(script.chat?.(prompt, systemPrompt, options) ?? {}) };
    },
    async *streamChat(messages: CloudChatMessage[], options?: CloudChatOptions): AsyncGenerator<string> {
      if (script.stream) {
        yield* script.stream(messages, options);
        return;
      }
      yield 'Svarað.';
    },
    isConfigured: () => true,
    getModel: () => NATIVE_MODEL,
    setApiKey: () => {},
    setModel: () => {},
    getProviderName: () => 'openrouter' as const,
    ping: async () => true,
  };
}

const dimOf = (record: NonNullable<Awaited<ReturnType<typeof runCapabilityVerification>>>, d: string) =>
  record.dimensions[d as keyof typeof record.dimensions] as CapabilityDimensionResult;

/** The grounding leg returns a native `list_tasks`; the write is on the continuation. */
const groundWithListTasks = (prompt: string): Partial<CloudResponse> =>
  prompt.includes('Búðu til framkvæmdaáætlun')
    ? { toolCalls: [{ id: 'call_ground_1', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }] }
    : {};

const CREATE_ONLY = { only: ['artifact_create'] as const, onlyCaseIds: ['create-plan'] };

beforeEach(() => {
  __resetCatalogCache();
});

afterEach(() => {
  abortActiveCapabilityRun();
});

describe('native continuation capture through the REAL buildCloudIo transport', () => {
  it('1/2/3/4. captures a native create_artifact on the continuation with id, args and empty visible text', async () => {
    await seedCatalog();
    const service = makeService({
      chat: groundWithListTasks,
      // Empty visible text + a full native create on leg 2.
      stream: async function* () {
        yield nativeCreateSentinel();
      },
    });

    const record = await runCapabilityVerification({ target: TARGET, service, ...CREATE_ONLY });
    const create = dimOf(record!, 'artifact_create');
    const c = create.cases[0];

    // NEW behaviour: the continuation was captured, not discarded.
    expect(create.state).toBe('verified');
    expect(c.artifactChannel).toBe('native');
    expect(c.toolChannel).toBe('native');
    expect(c.actualTools).toEqual(['create_artifact']);
    expect(c.toolCallId).toBe('call_create_1');
    expect(c.nativeToolCallsSeen).toBe(1);
    expect(c.executionReached).toBe(true);
    expect(c.readbackReached).toBe(true);
    // Empty visible text AND a native call is NOT empty_response.
    expect(c.responseChars).toBe(0);
    expect(c.code).toBeUndefined();
    // The real leg count: initial grounding request + one continuation.
    expect(c.requests).toBe(2);
  });

  it('5. a native create on the continuation reaches normalization and the execute/readback path', async () => {
    await seedCatalog();
    const service = makeService({
      chat: groundWithListTasks,
      stream: async function* () {
        yield nativeCreateSentinel('call_create_alt', {
          ...CREATE_ARGS,
          title: 'Önnur áætlun',
          blocks: [
            { id: 'c1', type: 'heading', level: 2, text: 'Undirbúningur' },
            { id: 'c2', type: 'heading', level: 2, text: 'Framkvæmd' },
            { id: 'c3', type: 'heading', level: 2, text: 'Eftirfylgni' },
          ],
        });
      },
    });
    const record = await runCapabilityVerification({ target: TARGET, service, ...CREATE_ONLY });
    const c = dimOf(record!, 'artifact_create').cases[0];
    expect(dimOf(record!, 'artifact_create').state).toBe('verified');
    expect(c.toolCallId).toBe('call_create_alt');
    expect(['canonical', 'normalized', 'repaired']).toContain(c.structure);
    expect(c.executionReached).toBe(true);
    expect(c.readbackReached).toBe(true);
  });

  it('7/8. a malformed or unknown native continuation is rejected by the app gate, never executed', async () => {
    await seedCatalog();
    const malformed = makeService({
      chat: groundWithListTasks,
      stream: async function* () {
        // A valid name with unparseable arguments — production's own gate rejects it.
        yield encodeNativeToolCalls([
          { id: 'call_bad', type: 'function', function: { name: 'create_artifact', arguments: '{not json' } },
        ]);
      },
    });
    const badRecord = await runCapabilityVerification({ target: TARGET, service: malformed, ...CREATE_ONLY });
    const bad = dimOf(badRecord!, 'artifact_create');
    const bc = bad.cases[0];
    expect(bad.state).toBe('failed');
    expect(bc.executionReached).toBeFalsy();
    expect(bc.toolChannel).toBe('none');
    // The sentinel was seen (not silently dropped) and rejected normally.
    expect(bc.nativeToolCallsSeen).toBe(1);
    expect(bc.actualTools ?? []).toHaveLength(0);

    const unknown = makeService({
      chat: groundWithListTasks,
      stream: async function* () {
        yield encodeNativeToolCalls([
          {
            id: 'call_unknown',
            type: 'function',
            function: { name: 'create_unknown_tool', arguments: JSON.stringify({ x: 1 }) },
          },
        ]);
      },
    });
    const unknownRecord = await runCapabilityVerification({ target: TARGET, service: unknown, ...CREATE_ONLY });
    const uc = dimOf(unknownRecord!, 'artifact_create').cases[0];
    expect(uc.executionReached).toBeFalsy();
    expect(uc.rejectedToolNames).toContain('create_unknown_tool');
  });

  it('9. a textual continuation still drives the artifact create (unchanged)', async () => {
    await seedCatalog();
    const service = makeService({
      chat: (prompt) => {
        if (prompt.includes('Búðu til framkvæmdaáætlun') && !prompt.includes('ljúktu beiðninni')) {
          return {
            response: fence({ tool: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }),
          };
        }
        if (prompt.includes('ljúktu beiðninni')) {
          return { response: fence({ tool: 'create_artifact', args: CREATE_ARGS }) };
        }
        return {};
      },
    });
    const record = await runCapabilityVerification({ target: TARGET, service, ...CREATE_ONLY });
    const create = dimOf(record!, 'artifact_create');
    const c = create.cases[0];
    expect(create.state).toBe('verified');
    expect(c.artifactChannel).toBe('textual');
    expect(c.actualTools).toEqual(['create_artifact']);
    expect(c.requests).toBe(2);
  });

  it('10/11. visible text + a native call on the continuation follows native precedence, exactly once', async () => {
    await seedCatalog();
    const service = makeService({
      chat: groundWithListTasks,
      stream: async function* () {
        // The model both talks AND asks for the same write textually — the native
        // call still wins and the same action executes once.
        yield 'Hér er skjalið þitt.\n';
        yield fence({ tool: 'create_artifact', args: CREATE_ARGS });
        yield nativeCreateSentinel();
      },
    });
    const record = await runCapabilityVerification({ target: TARGET, service, ...CREATE_ONLY });
    const create = dimOf(record!, 'artifact_create');
    const c = create.cases[0];
    expect(create.state).toBe('verified');
    expect(c.artifactChannel).toBe('native');
    expect(c.actualTools).toEqual(['create_artifact']);
    expect(c.conflictingTextualTools ?? []).toHaveLength(0);
    expect(c.responseChars).toBeGreaterThan(0);
  });

  it('12/13. runFollowUps retains a native call on the follow-up continuation (not empty_response)', async () => {
    await seedCatalog();
    const service = makeService({
      chat: groundWithListTasks,
      stream: async function* (messages) {
        const ask = lastUser(messages);
        if (ask.includes('Hvert er heiti skjalsins')) {
          // The follow-up answers with a tool call instead of prose.
          yield encodeNativeToolCalls([
            { id: 'call_follow', type: 'function', function: { name: 'list_tasks', arguments: JSON.stringify({ projectId: PROBE_PROJECT_ID }) } },
          ]);
          return;
        }
        // The grounding continuation: the native create.
        yield nativeCreateSentinel();
      },
    });
    const record = await runCapabilityVerification({
      target: TARGET,
      service,
      only: ['artifact_create', 'tool_result_followup'],
      onlyCaseIds: ['create-plan', 'followup-create-1'],
    });
    expect(dimOf(record!, 'artifact_create').state).toBe('verified');
    const followup = dimOf(record!, 'tool_result_followup');
    const f = followup.cases.find((c) => c.caseId === 'followup-create-1')!;
    // Retained and classified as a wrong action, never as an empty reply.
    expect(f.code).toBe('wrong_tool');
    expect(f.actualTools).toContain('list_tasks');
    expect(f.requests).toBe(1);
  });

  it('14/15/16. usage is captured from the streamed continuation; finishReason is not invented', async () => {
    await seedCatalog();
    const service = makeService({
      chat: groundWithListTasks,
      stream: async function* (_messages, options) {
        options?.onUsage?.({ inputTokens: 12, outputTokens: 42, reasoningTokens: 7 });
        yield nativeCreateSentinel();
      },
    });
    const record = await runCapabilityVerification({ target: TARGET, service, ...CREATE_ONLY });
    const c = dimOf(record!, 'artifact_create').cases[0];
    expect(c.completionTokens).toBe(42);
    expect(c.reasoningTokens).toBe(7);
    // A streaming leg surfaces no finish reason; the runner must not fabricate one.
    expect(c.finishReason).toBeUndefined();
  });
});

describe('non-vacuity: the OLD drain reconstructed the false negative', () => {
  const OLD_DRAIN = (chunks: string[]): Pick<ProbeCompletion, 'text' | 'toolCalls'> => {
    let text = '';
    for (const chunk of chunks) {
      if (isNativeToolCallsSentinel(chunk)) continue;
      text += chunk;
    }
    return { text, toolCalls: [] };
  };

  it('17. the old transport read the same stream as an empty response with no tools', () => {
    const chunks = [nativeCreateSentinel()];
    const old = OLD_DRAIN(chunks);
    expect(old.text).toBe('');
    expect(old.toolCalls).toHaveLength(0);
    // No textual call either — the pre-fix result classified as `empty_response`.
    expect(parseActionBlocks(old.text, () => {})).toHaveLength(0);
  });

  it('17b. the SAME fixture with the sentinel absent (as the old transport left it) is empty_response', async () => {
    await seedCatalog();
    const service = makeService({
      chat: groundWithListTasks,
      // No chunks at all: exactly the state the pre-fix drain reduced the leg to.
      stream: async function* () {
        /* yields nothing */
      },
    });
    const record = await runCapabilityVerification({ target: TARGET, service, ...CREATE_ONLY });
    const create = dimOf(record!, 'artifact_create');
    const c = create.cases[0];
    expect(create.state).toBe('failed');
    expect(create.code).toBe('empty_response');
    expect(c.actualTools ?? []).toHaveLength(0);
    expect(c.executionReached).toBeFalsy();
    expect(c.artifactChannel).toBe('none');
  });

  it('18. the new transport source no longer discards the sentinel', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/renderer/lib/atlasCapability/runner.ts'),
      'utf8',
    );
    // The exact pre-fix line is gone …
    expect(src).not.toContain('if (isNativeToolCallsSentinel(chunk)) continue;');
    // … and the sentinel is captured for production's own normalizer.
    expect(src).toContain('nativeSentinels.push(chunk)');
    expect(src).toContain('mergeNativeNormalizations');
  });
});
