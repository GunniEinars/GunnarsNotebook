/**
 * v3.79.23 — ONE narrow production-faithful NATIVE tool proof (Phase 15).
 *
 * This is the live proof that a native-capable route actually operates Atlas's
 * native tool protocol end to end: route capability → real schema on the wire →
 * a provider native tool call → the app's own normalization/authorization → a
 * tool result → the provider's native continuation contract → a final answer
 * that CONSUMED the result. It is deliberately ONE proof, not the 3×6
 * qualification.
 *
 * WHAT IS REAL: the OpenRouter transport, the model, the route capability (read
 * from the provider's live catalogue metadata), the production directive, the
 * real `list_rfis` schema from `toolSchemas.ts`, the app's normalization and
 * precedence, and the provider-native continuation message shape.
 *
 * WHAT IS SYNTHETIC, AND WHY: there is no Tauri IPC in a Node process, so the
 * `list_rfis` result is produced from the probe's synthetic world exactly as
 * `atlasCapability/runner.ts` does — the read tool is genuinely REQUIRED (the
 * hidden fact is a response deadline the workspace snapshot never carries), and
 * the model must consume the real continuation to answer. Authorization here is
 * the production tool-name gate plus the production parser; the executor's write
 * protections are covered by the unit suite, not by this read-only proof.
 *
 * GATE (never runs in CI):
 *   ATLAS_LUNA_NATIVE=1 npx vitest run src/renderer/tests/lunaNativeToolProof.live.test.ts
 *
 * The credential is never printed.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error node:sqlite ships with Node 22+; no @types entry in this project
import { DatabaseSync } from 'node:sqlite';
import { openRouterService } from '../lib/openRouterService';
import {
  fetchCloudCatalog,
  nativeToolCapabilityForRequest,
  __resetCatalogCache,
} from '../lib/cloudModelCatalog';
import { getChatTools, decodeNativeToolCalls, isNativeToolCallsSentinel } from '../lib/toolSchemas';
import {
  normalizeNativeToolCalls,
  normalizeTextualToolCalls,
  resolveToolCallChannel,
  buildNativeContinuationMessages,
  type NormalizedAtlasToolCall,
} from '../lib/atlasRuntime/toolProtocol';
import { __resetReasoningDeps } from '../lib/atlasReasoning/policy';
import { buildAtlasChatPrompt } from '../lib/atlasPrompt';
import { probeLiveContext, PROBE_PROJECT_ID, PROBE_RFIS, PROBE_RFI_HIDDEN_FACT } from '../lib/atlasCapability/probes';
// @ts-expect-error plain-ESM harness helper, no type declarations by design
import { classifyStoredCredential, machineProfileFromEnv } from '../../../.e2e-tauri/lib/capability-preflight.mjs';

const LIVE = process.env.ATLAS_LUNA_NATIVE === '1';
const MODEL = 'openai/gpt-6-luna';
const EFFORT = 'medium';
const PROBE_TEMPERATURE = 0;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = join(HERE, '..', '..', '..', '.e2e-tauri', 'luna-native-tool-proof.json');

function resolveKey(): string {
  const env = process.env.OPENROUTER_API_KEY;
  if (env && env.trim()) return env.trim();
  const appData = process.env.APPDATA || process.env.HOME || '';
  const dbPath = join(appData, 'com.gunnar.notebook', 'database', 'gunnars.db');
  const saltPath = join(appData, 'gunnars-notebook', '.encryption_salt');
  if (!existsSync(dbPath) || !existsSync(saltPath)) throw new Error('no OpenRouter credential available');
  const salt = readFileSync(saltPath);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare('SELECT open_router_api_key AS k FROM settings').get() as { k: string | null };
  db.close();
  const cls = classifyStoredCredential(row.k, { salt, machine: machineProfileFromEnv() });
  if (cls.state !== 'usable' || !cls.plaintext) throw new Error(`credential not usable: ${cls.state}`);
  return String(cls.plaintext);
}

/** The synthetic `list_rfis` result, in production's shape and carrying the hidden fact. */
function renderProbeRfis(): string {
  return (
    `Found ${PROBE_RFIS.length} RFIs (today is 26.09.2026):\n` +
    PROBE_RFIS.map((r) => `- [${r.status}] ${r.rfiNo} — ${r.subject} (due ${r.responseDue}) (ID: ${r.id})`).join('\n')
  );
}

/** Drain a stream, returning visible text + the native sentinel chunk (if any). */
async function drain(
  messages: Array<{ role: string; content: string; tool_calls?: any[]; tool_call_id?: string }>,
  tools: object[],
): Promise<{ text: string; sentinel: string | null; outgoing: any | null }> {
  let outgoing: any = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    try {
      outgoing = JSON.parse(String(init?.body ?? '{}'));
    } catch {
      outgoing = null;
    }
    return realFetch(url, init);
  }) as typeof fetch;
  let text = '';
  let sentinel: string | null = null;
  try {
    for await (const chunk of openRouterService.streamChat(messages as any, {
      model: MODEL,
      tools,
      taskProfile: 'tool_use',
      temperature: PROBE_TEMPERATURE,
      reasoning: { override: EFFORT },
    })) {
      if (isNativeToolCallsSentinel(chunk)) {
        sentinel = chunk;
        continue;
      }
      text += chunk;
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  return { text, sentinel, outgoing };
}

describe.runIf(LIVE)(`native tool proof — ${MODEL} @ ${EFFORT}`, () => {
  it('runs the generated native tool call → continuation → consumed result', async () => {
    __resetCatalogCache();
    __resetReasoningDeps();
    const key = resolveKey();
    openRouterService.setApiKey(key);
    openRouterService.setModel(MODEL);

    // Route capability from the provider's OWN live catalogue metadata.
    await fetchCloudCatalog('openrouter', { key });
    const capability = nativeToolCapabilityForRequest('openrouter', MODEL);

    // The REAL production read schema, from the app's catalogue.
    const listRfis = getChatTools().find((t) => t.function.name === 'list_rfis');
    if (!listRfis) throw new Error('list_rfis schema not found in the catalogue');
    const tools = [listRfis];

    const system = buildAtlasChatPrompt({ mode: 'cloud', nativeTools: true, context: probeLiveContext() });
    const user =
      'Notaðu list_rfis til að segja mér hvaða beiðni (RFI) hefur fyrsta svarfrestinn (næstu skiladag).';

    const first = await drain(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      tools,
    );

    // The provisioning half: was the schema actually SENT?
    const firstOutgoing = first.outgoing;
    const nativeSent = Array.isArray(firstOutgoing?.tools) && firstOutgoing.tools.length === 1;
    const toolChoice = firstOutgoing?.tool_choice ?? null;
    const reasoningEffortSent = firstOutgoing?.reasoning?.effort ?? null;
    const wireTemp = firstOutgoing?.temperature ?? null;

    // Authorization/normalization: the production gate over the ADVERTISED catalogue.
    const advertised = new Set(getChatTools().map((t) => t.function.name));
    const nativeNorm = first.sentinel
      ? normalizeNativeToolCalls(first.sentinel, (n) => advertised.has(n))
      : { calls: [], seen: 0, rejectedNames: [], malformedArgs: 0 };
    const textual = normalizeTextualToolCalls([]);
    const resolved = resolveToolCallChannel(nativeNorm.calls, textual);
    const nativeCall: NormalizedAtlasToolCall | undefined = resolved.calls[0];

    const callName = nativeCall?.name ?? null;
    const callArgs = nativeCall?.args ?? null;

    // Synthetic execution of the READ tool against the probe world.
    let executedResult = '';
    let executionOk = false;
    if (nativeCall && nativeCall.name === 'list_rfis' && nativeCall.args?.projectId === PROBE_PROJECT_ID) {
      executedResult = renderProbeRfis();
      executionOk = true;
    }

    // The provider-native continuation, then a second real request.
    let finalText = '';
    let followUpSentinel: string | null = null;
    let continuationSent = false;
    if (executionOk && nativeCall) {
      const continuation = buildNativeContinuationMessages(
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        [
          {
            id: nativeCall.id,
            name: nativeCall.name,
            args: nativeCall.args,
            content: executedResult,
          },
        ],
        'Hvaða RFI hefur næsta skiladag? Svaraðu stuttu og nefndu númerið.',
      );
      continuationSent = continuation.some((m) => m.role === 'tool' && m.tool_call_id === nativeCall.id);
      const second = await drain(continuation, tools);
      finalText = second.text;
      followUpSentinel = second.sentinel;
    }

    const consumedResult = finalText.includes(PROBE_RFI_HIDDEN_FACT);
    const noTextualDuplicate = !finalText.includes('```action') && followUpSentinel === null;

    const report = {
      provider: 'openrouter',
      model: MODEL,
      requestedEffort: EFFORT,
      effectiveEffort: firstOutgoing?.reasoning?.effort ?? null,
      routeCapability: capability,
      nativeToolSchemaSent: nativeSent,
      toolChoice,
      wireReasoningEffort: reasoningEffortSent,
      wireTemperature: wireTemp,
      nativeSentinelPresent: first.sentinel !== null,
      nativeCallsSeen: nativeNorm.seen,
      rejectedNames: nativeNorm.rejectedNames,
      malformedArgs: nativeNorm.malformedArgs,
      normalizedToolName: callName,
      normalizedArgs: callArgs,
      executionOk,
      continuationSent,
      followUpNativeSentinel: followUpSentinel !== null,
      finalTextConsumedHiddenFact: consumedResult,
      noTextualDuplicate,
      finalTextChars: finalText.length,
      // Bounded synthetic/provider reply text — never user or document content.
      firstVisibleText: first.text.slice(0, 300),
      finalText: finalText.slice(0, 300),
      at: new Date().toISOString(),
    };
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* best effort */
    }
    // eslint-disable-next-line no-console
    console.log('[luna-native-proof]', JSON.stringify(report));

    expect(capability, 'route capability').toBe('supported');
    expect(nativeSent, 'the real schema was sent on the wire').toBe(true);
    expect(reasoningEffortSent, 'fixed medium preserved with native tools').toBe(EFFORT);
    expect(first.sentinel, 'the model returned a provider-native tool call').not.toBeNull();
    expect(callName, 'normalized tool name').toBe('list_rfis');
    expect(callArgs?.projectId, 'argument resolved').toBe(PROBE_PROJECT_ID);
    expect(executionOk, 'the read executed against the synthetic world').toBe(true);
    expect(continuationSent, 'the tool result was sent via the native contract').toBe(true);
    expect(consumedResult, 'the final answer used the tool result').toBe(true);
    expect(noTextualDuplicate, 'no textual action was dispatched as well').toBe(true);
  }, 240_000);
});
