/**
 * v3.79.23 — CAPABILITY-DRIVEN HYBRID ATLAS TOOL PROTOCOL.
 *
 * The product requirement: the selected primary model must reliably operate the
 * app, using the strongest SAFE tool-control mechanism the effective route
 * supports. Provider-native tool calling was fully plumbed on the RECEIVE side
 * (the `__NATIVE_TOOL_CALLS__` sentinel → `toolExecutor`) and completely switched
 * off on the SEND side (every cloud call sent `tools: []`). This file guards the
 * hybrid: a route whose LIVE metadata says it accepts tools is sent Atlas's own
 * authorized schemas, every other route keeps the textual ```action protocol, and
 * BOTH channels converge on the SAME authorization/execution path. A
 * provider-native call is structured JSON, not permission.
 *
 * Every case here is deterministic — no provider, no network, no model. The one
 * live proof is a separate gated harness.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  nativeToolCapabilityForRequest,
  fetchCloudCatalog,
  __resetCatalogCache,
} from '../lib/cloudModelCatalog';
import {
  normalizeNativeToolCalls,
  normalizeTextualToolCalls,
  resolveToolCallChannel,
  buildNativeContinuationMessages,
  type NormalizedAtlasToolCall,
} from '../lib/atlasRuntime/toolProtocol';
import { encodeNativeToolCalls, decodeNativeToolCalls } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/writePredicate';
import { openRouterService } from '../lib/openRouterService';
import { __resetReasoningDeps } from '../lib/atlasReasoning/policy';
import { buildAtlasChatPrompt } from '../lib/atlasPrompt';
import { classifyTurn, routeCapability, renderCapabilityForPrompt } from '../lib/atlasRuntime';

const LIB = join(__dirname, '..', 'lib');
const read = (f: string) => readFileSync(join(LIB, f), 'utf8');
const ROOT = join(__dirname, '..', '..', '..');

/** Seed the OpenRouter catalogue cache without touching the network. */
async function seedCatalog(entries: any[]): Promise<void> {
  await fetchCloudCatalog('openrouter', {
    fetcher: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: entries }),
      text: async () => '',
    })) as unknown as typeof fetch,
  });
}

const model = (id: string, params: string[] | null) => ({
  id,
  name: id,
  pricing: { prompt: '0.0000001', completion: '0.0000002' },
  context_length: 128000,
  top_provider: { max_completion_tokens: 8192 },
  ...(params ? { supported_parameters: params } : {}),
  reasoning: {
    mandatory: true,
    default_enabled: true,
    supported_efforts: ['minimal', 'low', 'medium', 'high'],
    default_effort: 'medium',
  },
});

const gate = (name: string) =>
  ['list_rfis', 'list_tasks', 'update_rfi', 'create_task', 'create_rfi'].includes(name);

beforeEach(() => {
  __resetCatalogCache();
  __resetReasoningDeps();
});

// ── CAPABILITY (1–4) ─────────────────────────────────────────────────────────

describe('route native-tool capability', () => {
  it('reads support, non-support and unknown from the LIVE catalogue record', async () => {
    await seedCatalog([
      model('vendor/toolmodel', ['tools', 'tool_choice']),
      model('vendor/notools', ['temperature']),
      model('vendor/silent', null),
    ]);
    expect(nativeToolCapabilityForRequest('openrouter', 'vendor/toolmodel')).toBe('supported');
    expect(nativeToolCapabilityForRequest('openrouter', 'vendor/notools')).toBe('unsupported');
    // A model with no stated parameters is UNKNOWN, never "unsupported".
    expect(nativeToolCapabilityForRequest('openrouter', 'vendor/silent')).toBe('unknown');
  });

  it('is a property of the EFFECTIVE ROUTE — the same id differs by provider', async () => {
    await seedCatalog([model('vendor/toolmodel', ['tools'])]);
    expect(nativeToolCapabilityForRequest('openrouter', 'vendor/toolmodel')).toBe('supported');
    // A direct provider whose tools declaration this app does not read is unknown.
    expect(nativeToolCapabilityForRequest('gemini', 'vendor/toolmodel')).toBe('unknown');
    expect(nativeToolCapabilityForRequest('deepseek', 'vendor/toolmodel')).toBe('unknown');
    expect(nativeToolCapabilityForRequest('openai-compatible', 'vendor/toolmodel')).toBe('unknown');
  });

  it('never fabricates support for a model that is not in the catalogue', () => {
    expect(nativeToolCapabilityForRequest('openrouter', 'unknown/model')).toBe('unknown');
    expect(nativeToolCapabilityForRequest('openrouter', '')).toBe('unknown');
  });
});

// ── NORMALIZATION (8–12) ─────────────────────────────────────────────────────

describe('native call normalization', () => {
  it('normalises a valid native call into the internal representation', () => {
    const sentinel = encodeNativeToolCalls([
      { id: 'call_1', function: { name: 'list_rfis', arguments: '{"projectId":"p1"}' } },
    ]);
    const res = normalizeNativeToolCalls(sentinel, gate);
    expect(res.calls).toHaveLength(1);
    expect(res.calls[0]).toMatchObject({
      id: 'call_1',
      name: 'list_rfis',
      args: { projectId: 'p1' },
      source: 'native',
    });
  });

  it('normalises JSON-string args and treats "" / "{}" as empty', () => {
    const sentinel = encodeNativeToolCalls([
      { function: { name: 'list_rfis', arguments: '{"a":1}' } },
      { function: { name: 'list_tasks', arguments: '' } },
      { function: { name: 'list_tasks', arguments: '{}' } },
    ]);
    const res = normalizeNativeToolCalls(sentinel, gate);
    expect(res.calls[0].args).toEqual({ a: 1 });
    expect(res.calls[1].args).toEqual({});
    expect(res.calls[2].args).toEqual({});
  });

  it('rejects malformed arguments instead of executing with {}', () => {
    const sentinel = encodeNativeToolCalls([
      { function: { name: 'list_rfis', arguments: '{"projectId":' } },
    ]);
    const res = normalizeNativeToolCalls(sentinel, gate);
    expect(res.calls).toHaveLength(0);
    expect(res.malformedArgs).toBe(1);
  });

  it('rejects an unadvertised tool the provider invented', () => {
    const sentinel = encodeNativeToolCalls([
      { function: { name: 'exfiltrate_everything', arguments: '{}' } },
    ]);
    const res = normalizeNativeToolCalls(sentinel, gate);
    expect(res.calls).toHaveLength(0);
    expect(res.rejectedNames).toEqual(['exfiltrate_everything']);
  });

  it('retains the native source on every normalized call', () => {
    const sentinel = encodeNativeToolCalls([
      { function: { name: 'list_rfis', arguments: '{}' } },
    ]);
    expect(normalizeNativeToolCalls(sentinel, gate).calls[0].source).toBe('native');
  });

  it('normalizes textual calls through the SAME representation, source textual', () => {
    const calls = normalizeTextualToolCalls([
      { id: 't1', name: 'list_rfis', args: { projectId: 'p' } },
    ]);
    expect(calls[0]).toMatchObject({ id: 't1', name: 'list_rfis', source: 'textual' });
  });
});

// ── PRECEDENCE (17–19) ───────────────────────────────────────────────────────

describe('native vs textual precedence', () => {
  const native: NormalizedAtlasToolCall[] = [
    { id: 'call_1', name: 'list_rfis', args: { projectId: 'p' }, source: 'native' },
  ];

  it('a native + equivalent textual action executes ONCE', () => {
    const textual = normalizeTextualToolCalls([
      { id: 't1', name: 'list_rfis', args: { projectId: 'p' } },
    ]);
    const res = resolveToolCallChannel(native, textual);
    expect(res.calls).toHaveLength(1);
    expect(res.calls[0].source).toBe('native');
    expect(res.conflict).toBe(false);
  });

  it('a native + CONFLICTING textual mutation fails safely (not executed)', () => {
    const textual = normalizeTextualToolCalls([
      { id: 't1', name: 'create_rfi', args: { subject: 'x' } },
    ]);
    const res = resolveToolCallChannel(native, textual);
    expect(res.calls).toHaveLength(1);
    expect(res.calls[0].name).toBe('list_rfis');
    expect(res.conflict).toBe(true);
    expect(res.conflictNames).toEqual(['create_rfi']);
  });

  it('textual-only still dispatches', () => {
    const textual = normalizeTextualToolCalls([
      { id: 't1', name: 'list_tasks', args: {} },
      { id: 't2', name: 'create_task', args: { title: 'x' } },
    ]);
    const res = resolveToolCallChannel([], textual);
    expect(res.calls).toHaveLength(2);
    expect(res.conflict).toBe(false);
  });

  it('a textual READ beside native calls is disregarded as noise, not a conflict', () => {
    const textual = normalizeTextualToolCalls([{ id: 't1', name: 'list_tasks', args: {} }]);
    const res = resolveToolCallChannel(native, textual);
    expect(res.conflict).toBe(false);
  });
});

// ── MULTIPLE CALLS (20–21) ───────────────────────────────────────────────────

describe('multiple native calls', () => {
  it('preserves provider order and executes sequentially (no parallel semantics added)', () => {
    const sentinel = encodeNativeToolCalls([
      { id: 'a', function: { name: 'list_rfis', arguments: '{"projectId":"p"}' } },
      { id: 'b', function: { name: 'update_rfi', arguments: '{"rfiNo":"RFI-1","status":"answered"}' } },
    ]);
    const res = normalizeNativeToolCalls(sentinel, gate);
    expect(res.calls.map((c) => c.id)).toEqual(['a', 'b']);
    expect(res.calls.map((c) => c.name)).toEqual(['list_rfis', 'update_rfi']);
    // A write is classified as a write — the sequential dispatch keeps the
    // established Atlas contract; no new parallel write channel is introduced.
    expect(isWriteOperationName(res.calls[1].name)).toBe(true);
  });
});

// ── TOOL RESULT / CONTINUATION (22–24) ───────────────────────────────────────

describe('native tool-result continuation', () => {
  it('preserves the provider tool_call_id through encode/decode', () => {
    const sentinel = encodeNativeToolCalls([
      { id: 'call_abc', function: { name: 'list_rfis', arguments: '{}' } },
    ]);
    const decoded = decodeNativeToolCalls(sentinel);
    expect(decoded[0].id).toBe('call_abc');
  });

  it('builds the provider-native assistant→tool→user contract with the id preserved', () => {
    const messages = buildNativeContinuationMessages(
      [{ role: 'system', content: 'sys' }],
      [{ id: 'call_abc', name: 'list_rfis', args: { projectId: 'p' }, content: 'Found 1 RFI' }],
      'Answer now.',
    );
    const assistant = messages.find((m) => m.tool_calls);
    const tool = messages.find((m) => m.role === 'tool');
    expect(assistant?.tool_calls?.[0]).toMatchObject({
      id: 'call_abc',
      type: 'function',
      function: { name: 'list_rfis', arguments: '{"projectId":"p"}' },
    });
    expect(tool).toMatchObject({ role: 'tool', tool_call_id: 'call_abc', content: 'Found 1 RFI' });
    // The user instruction comes last, after the tool results.
    expect(messages[messages.length - 1]).toMatchObject({ role: 'user' });
    expect(messages[messages.length - 1].tool_call_id).toBeUndefined();
  });

  it('echoes DeepSeek reasoning_content on the assistant tool-call message', () => {
    const messages = buildNativeContinuationMessages(
      [{ role: 'system', content: 'sys' }],
      [{ id: 'call_ds', name: 'list_tasks', args: {}, content: '[]' }],
      'Answer now.',
      'I should look at the tasks first.',
    );
    const assistant = messages.find((m) => m.tool_calls);
    expect(assistant?.reasoning_content).toBe('I should look at the tasks first.');
    // No thinking turn ⇒ no invented field.
    const without = buildNativeContinuationMessages(
      [{ role: 'system', content: 'sys' }],
      [{ id: 'call_x', name: 'list_tasks', args: {}, content: '[]' }],
      'Answer now.',
    );
    expect(without.find((m) => m.tool_calls)?.reasoning_content).toBeUndefined();
  });
});

// ── STREAMING + REQUEST + REASONING (5, 26–32) ───────────────────────────────

/** A fetch response whose body streams the given SSE frames. */
function sseResponse(frames: string[]): Response {
  const enc = new TextEncoder();
  const chunks = [...frames.map((f) => `data: ${f}\n\n`), 'data: [DONE]\n\n'].map((t) =>
    enc.encode(t),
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

describe('openRouterService.streamChat — native tools, fragments, reasoning', () => {
  beforeEach(() => {
    openRouterService.setApiKey('sk-or-v1-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('assembles FRAGMENTED native tool calls, preserves the id, and dispatches ONE call', async () => {
    await seedCatalog([model('vendor/probe', ['tools'])]);
    let sentBody: any = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: any, init: any) => {
        sentBody = JSON.parse(String(init?.body ?? '{}'));
        return sseResponse([
          JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: 'call_frag', function: { name: 'list_rfis', arguments: '{"pro' } },
                  ],
                },
                finish_reason: null,
              },
            ],
          }),
          JSON.stringify({
            choices: [
              {
                delta: { tool_calls: [{ index: 0, function: { arguments: 'jectId":"p1"}' } }] },
                finish_reason: 'tool_calls',
              },
            ],
          }),
        ]);
      }),
    );

    const chunks: string[] = [];
    for await (const c of openRouterService.streamChat([{ role: 'user', content: 'list rfis' }], {
      model: 'vendor/probe',
      tools: [
        {
          type: 'function',
          function: { name: 'list_rfis', description: 'x', parameters: { type: 'object', properties: {} } },
        },
      ],
      reasoning: { override: 'medium' },
    })) {
      chunks.push(c);
    }

    // The schemas were actually SENT, alongside reasoning — a native request
    // does not lose the fixed effort or the budget machinery.
    expect(sentBody.tools).toHaveLength(1);
    expect(sentBody.tool_choice).toBe('auto');
    expect(sentBody.reasoning?.effort).toBe('medium');

    // Exactly ONE sentinel token, assembled from the two fragments — a partial
    // fragment is never dispatched.
    const sentinels = chunks.filter((c) => c.startsWith('__NATIVE_TOOL_CALLS__:'));
    expect(sentinels).toHaveLength(1);
    const decoded = decodeNativeToolCalls(sentinels[0]);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].id).toBe('call_frag');
    expect(decoded[0].function.name).toBe('list_rfis');
    expect(JSON.parse(decoded[0].function.arguments)).toEqual({ projectId: 'p1' });
  });

  it('emits NO sentinel when the model answers textually — the fallback is intact', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        sseResponse([
          JSON.stringify({
            choices: [{ delta: { content: '```action\\n{"tool":"list_rfis","args":{}}\\n```' }, finish_reason: null }],
          }),
          JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
        ]),
      ),
    );
    const chunks: string[] = [];
    for await (const c of openRouterService.streamChat([{ role: 'user', content: 'x' }], {
      tools: [
        {
          type: 'function',
          function: { name: 'list_rfis', description: 'x', parameters: { type: 'object', properties: {} } },
        },
      ],
    })) {
      chunks.push(c);
    }
    expect(chunks.some((c) => c.startsWith('__NATIVE_TOOL_CALLS__:'))).toBe(false);
    expect(chunks.join('')).toContain('list_rfis');
  });
});

// ── SECURITY / AUTHORIZATION wiring (13–16, 33–35) ───────────────────────────

describe('native calls share the ONE authorization/execution path', () => {
  const src = read('agentController.ts');

  it('converges both channels through one normalized list before dispatch', () => {
    expect(src).toContain('normalizeNativeToolCalls(nativeToolCallsFromStream');
    expect(src).toContain('normalizeTextualToolCalls(');
    expect(src).toContain('const resolution = resolveToolCallChannel(');
    expect(src).toContain('allToolCalls = resolution.calls;');
  });

  it('passes the native channel through the same tool-name gate as the textual one', () => {
    expect(src).toMatch(/normalizeNativeToolCalls\(nativeToolCallsFromStream, \(name\) =>\s*this\.isValidToolName\(name\)/);
  });

  it('does not special-case a model name anywhere in the protocol', () => {
    // No hardcoded model id and no `model === '...'` branch: capability is read
    // from the route, never assumed from a name.
    expect(src).not.toContain('gpt-6-luna');
    expect(src).not.toContain('openai/gpt-6');
    expect(src).not.toMatch(/model\s*===\s*['"`]/);
  });

  it('routes native results into the provider continuation, keyed by tool-call id', () => {
    expect(src).toContain("effectiveToolCall.source === 'native'");
    expect(src).toContain('buildNativeContinuationMessages(');
    expect(src).toContain('providerToolResults.push(');
  });

  it('sends schemas only from the capability gate, never a hardcoded []', () => {
    expect(src).toContain('nativeToolCapabilityForRequest(');
    expect(src).toContain("const nativeRouteCapability: NativeToolCapability");
    expect(src).toContain('const cloudNativeTools: ToolSchema[]');
  });
});

// ── WRITE CHANNEL (v3.79.23) ─────────────────────────────────────────────────

/**
 * The confirmed ambiguity this release removes: on a native-capable route the
 * assembled prompt used to carry BOTH "native tools are available" and the
 * unconditional "every write is dispatched with an action block", and the live
 * edit proof elected the textual fallback. The write contract now follows the
 * EFFECTIVE ROUTE's capability — generic, no model name.
 */
describe('the write channel is unambiguous on a native-capable route', () => {
  const ctx = {
    today: '2026-09-26',
    dayOfWeek: 'laugardagur',
    tomorrow: '2026-09-27',
    time: '09:00',
    nextDays: '',
  };
  const OPEN = { artifactId: 'a1', artifactType: 'execution_plan' as const };
  const editDecision = () =>
    routeCapability('Uppfærðu kafla 2 í áætluninni.', classifyTurn('Uppfærðu kafla 2 í áætluninni.'), OPEN);

  it('1/5/20. a native cloud prompt never presents the action block as the write contract', () => {
    const prompt = buildAtlasChatPrompt({ mode: 'cloud', nativeTools: true, context: ctx });
    expect(prompt).toMatch(/Native function calling is ENABLED/i);
    // The unconditional surface statement is gone for native routes…
    expect(prompt).not.toMatch(/Every create, update or delete is dispatched with an action block/i);
    // …and the block survives ONLY as the explicitly-labelled fallback.
    expect(prompt).toMatch(/textual ```action block remains a valid fallback/i);
    // The native write instruction is explicit about CALLING the tool.
    expect(prompt).toMatch(/CALL the relevant native tool/i);
  });

  it('2/3. an unsupported/unknown cloud route keeps the textual write contract', () => {
    const prompt = buildAtlasChatPrompt({ mode: 'cloud', nativeTools: false, context: ctx });
    expect(prompt).toMatch(/Every create, update or delete is dispatched with an action block/i);
    expect(prompt).toMatch(/no native tools/i);
    // The native-first write sentence is never sent on a textual route.
    expect(prompt).not.toMatch(/CALL the relevant native tool/i);
  });

  it('4/5. the live-context capability line is route-aware for an artifact edit', () => {
    const decision = editDecision();
    expect(decision.target).toBe('edit_artifact');
    const textual = renderCapabilityForPrompt(decision, 'cloud', false);
    expect(textual).toMatch(/action block/i);
    const native = renderCapabilityForPrompt(decision, 'cloud', true);
    expect(native).toContain('`edit_artifact`');
    expect(native).not.toMatch(/action block/i);
  });

  it('6. a read turn is unaffected — the write contract is unchanged for reads', () => {
    const read = routeCapability('Hvað er klukkan?', classifyTurn('Hvað er klukkan?'), {});
    expect(renderCapabilityForPrompt(read, 'cloud', true)).toBe('');
    expect(renderCapabilityForPrompt(read, 'cloud', false)).toBe('');
  });

  it('7. tool_choice defaults to auto; only the PROPOSAL follow-up may require a call', () => {
    for (const f of ['openRouterService.ts', 'openAiStyleCore.ts']) {
      const src = read(f);
      // The transports carry no hard-coded forced choice and no named tool:
      // they take the caller's choice, defaulting to `auto`.
      expect(src).not.toMatch(/tool_choice\s*[:=]\s*['"`]required/);
      expect(src).not.toMatch(/tool_choice\s*[:=]\s*['"`]create_artifact/);
      expect(src).not.toMatch(/tool_choice\s*[:=]\s*['"`]edit_artifact/);
      expect(src).toContain("options?.toolChoice ?? 'auto'");
    }
    // The ONE place a non-auto choice is minted is the proposal follow-up, and
    // it is `required` — never a hand-named tool — with only the proposal schema
    // offered. Measured live: DeepSeek rejects a named choice in thinking mode,
    // so the request also disables reasoning.
    const loop = read('atlasRuntime/toolLoop.ts');
    expect(loop).toMatch(/return 'required';/);
    expect(loop).toContain("capabilityTarget !== 'propose_canonical_records'");
    const controller = read('agentController.ts');
    expect(controller).toContain('disableReasoning: followUpToolChoice !== undefined');
  });

  it('8/9. the textual parser/executor and the fallback remain wired', () => {
    const src = read('agentController.ts');
    expect(src).toContain('normalizeTextualToolCalls(');
    expect(src).toContain('resolveToolCallChannel(');
    expect(src).toContain('parseActionBlockToolCalls(');
  });

  it('10/11/12. native wins, an equivalent duplicate executes once, a conflict fails safely', () => {
    const artifactGate = (name: string) => ['create_artifact', 'edit_artifact'].includes(name);
    const native = normalizeNativeToolCalls(
      encodeNativeToolCalls([{ id: 'c1', function: { name: 'edit_artifact', arguments: '{"ops":[]}' } }]),
      artifactGate,
    ).calls;
    const equivalent = normalizeTextualToolCalls([
      { id: 't1', name: 'edit_artifact', args: { ops: [] } },
    ]);
    const dup = resolveToolCallChannel(native, equivalent);
    expect(dup.calls).toHaveLength(1);
    expect(dup.calls[0].source).toBe('native');
    expect(dup.conflict).toBe(false);
    const conflicting = normalizeTextualToolCalls([
      { id: 't2', name: 'create_artifact', args: { title: 'x' } },
    ]);
    const conf = resolveToolCallChannel(native, conflicting);
    expect(conf.calls).toHaveLength(1);
    expect(conf.calls[0].name).toBe('edit_artifact');
    expect(conf.conflict).toBe(true);
  });

  it('15. no model-specific logic in the write-channel modules', () => {
    for (const f of [
      'atlasPrompt.ts',
      'atlasRuntime/capability.ts',
      'atlasRuntime/documentWriteTurn.ts',
    ]) {
      const src = read(f);
      expect(src).not.toContain('gpt-6-luna');
      expect(src).not.toMatch(/model\s*===\s*['"`]/);
    }
  });
});

// ── REGRESSION (39–42) ───────────────────────────────────────────────────────

describe('regression — non-native routes and one identity are untouched', () => {
  it('the transports keep their textual/native dual behaviour for Gemini and DeepSeek', () => {
    const gem = read('geminiService.ts');
    const core = read('openAiStyleCore.ts');
    // Tools are still sent only when the caller provides them.
    expect(gem).toContain('const tools = options?.tools ?? [];');
    expect(core).toContain("if (options?.tools?.length) {");
  });

  it('the capability gate keeps local and custom routes on the textual protocol', () => {
    const catalog = read('cloudModelCatalog.ts');
    expect(catalog).toMatch(/if \(provider !== 'openrouter' && provider !== 'deepseek'\) return 'unknown';/);
  });

  it('Test Model still probes a real native round trip', () => {
    const factory = read('cloudProviderFactory.ts');
    expect(factory).toContain('probeProviderToolCalling');
    expect(factory).toContain("name: 'atlas_probe'");
  });
});

// ── PROBE DESIGN (36–38) ─────────────────────────────────────────────────────

describe('corrected textual baseline probe', () => {
  it('the read-rfis case now requires a field the workspace snapshot never carries', () => {
    const probes = read('atlasCapability/probes.ts');
    // The hidden fact is a DEADLINE, not a count the snapshot already states.
    expect(probes).toContain('PROBE_RFI_HIDDEN_FACT');
    expect(probes).toMatch(/fyrsta svarfrestinn/);
    // The snapshot renders number/subject/status only — never responseDue.
    const snapshotBody = probes.slice(probes.indexOf('function probeWorkspaceSnapshot'));
    const snapshot = snapshotBody.slice(0, snapshotBody.indexOf('}\n\n/**'));
    expect(snapshot).not.toContain('responseDue');
  });

  it('the narrow live proof pins temperature 0 and writes an attempt-scoped report', () => {
    const test = readFileSync(
      join(ROOT, 'src', 'renderer', 'tests', 'lunaNarrowBudgetProof.live.test.ts'),
      'utf8',
    );
    expect(test).toContain('const PROBE_TEMPERATURE = 0;');
    expect(test).toContain('temperature: PROBE_TEMPERATURE');
    // Attempt identity in the path — a fixed path would let attempt 2 clobber 1.
    expect(test).toContain('luna-narrow-budget-proof-${ATTEMPT_ID}.json');
    expect(test).toContain('ATLAS_LUNA_PROOF_ATTEMPT');
  });

  it('the probe test version was bumped so prior records go stale, not silently reused', () => {
    const types = read('atlasCapability/types.ts');
    // 7 → 8 in the production-parity correction (project resolution + loop
    // depth); 8 → 9 when the document probes adopted production's documentTurn.
    expect(types).toContain('export const CAPABILITY_TEST_VERSION = 9;');
  });
});
