/**
 * v3.79.23 — the capability runner measures the PRODUCTION hybrid tool protocol.
 *
 * Production at runtime commit a74a331 is capability-driven: on a route whose
 * live metadata supports provider-native tool calling it SENDS the authorized
 * Atlas schemas, reads provider-native `tool_calls`, runs them through the app's
 * own normalization/authority and continues via the provider-native tool-result
 * contract; every other route keeps the textual ```action protocol. The runner
 * used to read only the textual channel, which produced FALSE NEGATIVES for a
 * native-capable model (a real 4/6 for `openai/gpt-6-luna`).
 *
 * These tests pin the parity: capability comes from the EFFECTIVE ROUTE, the
 * schemas sent are production's own selection, native calls are normalized and
 * executed, the continuation carries the provider's tool-call id, unknown and
 * unsupported routes stay textual, and a native fixture that the OLD runner
 * would have false-negatived now PASSES. No provider, no network, no model.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  runCapabilityVerification,
  type CapabilityIo,
  type CapabilityIoRequest,
} from '../lib/atlasCapability/runner';
import {
  PROBE_DOCUMENT,
  PROBE_EDITED_TEXT,
  PROBE_HIDDEN_FACT,
  PROBE_OVERDUE_TASK_TITLE,
  PROBE_PROJECT_ID,
  type ProbeCompletion,
} from '../lib/atlasCapability/probes';
import {
  fetchCloudCatalog,
  nativeToolCapabilityForRequest,
  __resetCatalogCache,
} from '../lib/cloudModelCatalog';
import type { CloudChatMessage } from '../lib/cloudMessages';
import { CAPABILITY_TEST_VERSION } from '../lib/atlasCapability/types';
import { getChatTools } from '../lib/toolSchemas';

const LIB = join(__dirname, '..', 'lib');
const read = (f: string) => readFileSync(join(LIB, f), 'utf8');

// ── Catalogue seeding (no network) ───────────────────────────────────────────

async function seedCatalog(entries: Array<Record<string, unknown>>): Promise<void> {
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
});

const SUPPORTED_TARGET = { provider: 'openrouter' as const, model: 'vendor/native' };
const UNSUPPORTED_TARGET = { provider: 'openrouter' as const, model: 'vendor/notools' };
const UNKNOWN_TARGET = { provider: 'openrouter' as const, model: 'vendor/absent' };

beforeEach(() => {
  __resetCatalogCache();
});

// ── A scripted transport that records what was sent ──────────────────────────

interface NativeCall {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}
interface Reply {
  text?: string;
  native?: NativeCall[];
  /** Provider-REPORTED identity, when the scripted provider states it. */
  reportedModel?: string;
  generationId?: string;
}
interface Sent {
  system: string;
  user: string;
  tools: number;
  hasMessages: boolean;
  messages?: CloudChatMessage[];
  profile: string;
}

function makeIo(handler: (req: CapabilityIoRequest) => Reply): { io: CapabilityIo; sent: Sent[] } {
  const sent: Sent[] = [];
  const io: CapabilityIo = {
    offersArtifactTools: true,
    async complete(req) {
      sent.push({
        system: req.system,
        user: req.user,
        tools: req.tools?.length ?? 0,
        hasMessages: !!req.messages,
        messages: req.messages,
        profile: String(req.profile),
      });
      const reply = handler(req);
      return {
        text: reply.text ?? '',
        toolCalls: reply.native ?? [],
        latencyMs: 1,
        ...(reply.reportedModel ? { reportedModel: reply.reportedModel } : {}),
        ...(reply.generationId ? { generationId: reply.generationId } : {}),
      } satisfies ProbeCompletion;
    },
    async repair() {
      return { ok: false, code: 'repair_unavailable', message: 'no repair in this scenario', latencyMs: 0 };
    },
  };
  return { io, sent };
}

const fence = (value: unknown) => '```action\n' + JSON.stringify(value) + '\n```';

const lastUser = (req: CapabilityIoRequest): string => {
  const msgs = req.messages ?? [];
  return msgs.length > 0 ? String(msgs[msgs.length - 1].content ?? '') : '';
};

const PLAN_BLOCKS = [
  { id: 'b1', type: 'heading', level: 2, text: 'Undirbúningur' },
  { id: 'b2', type: 'heading', level: 2, text: 'Framkvæmd' },
  { id: 'b3', type: 'heading', level: 2, text: 'Eftirfylgni' },
];
const CHECKLIST_BLOCKS = [
  {
    id: 'c1',
    type: 'checklist',
    items: [
      { id: 'ci1', text: 'hjálmur', checked: false },
      { id: 'ci2', text: 'öryggisbelti', checked: false },
      { id: 'ci3', text: 'merkingar', checked: false },
    ],
  },
];

/**
 * The production-faithful "capable model" reply: NATIVE calls for the tool/read
 * cases on a native-capable route, the provider-native continuation for the
 * follow-ups, and textual action blocks on the document path (which production
 * deliberately keeps textual).
 */
function nativeCapable(req: CapabilityIoRequest): Reply {
  const user = req.user;
  if (user.includes('2 + 2')) return { text: '4' };

  // Native follow-ups — answered from the provider's own tool result.
  if (req.messages) {
    const ask = lastUser(req);
    if (ask.includes('Hver er skráður á verkþáttinn')) return { text: `Á hann er skráður ${PROBE_HIDDEN_FACT}.` };
    if (ask.includes('Hvaða verkþáttur er á eftir áætlun')) {
      return { text: `Verkþátturinn „${PROBE_OVERDUE_TASK_TITLE}" er á eftir áætlun.` };
    }
    if (user.includes('create_artifact skilaði')) return { text: 'Skjalið „Framkvæmdaáætlun" var búið til.' };
    if (user.includes('edit_artifact skilaði')) return { text: `Skjalið „${PROBE_DOCUMENT.title}" var uppfært.` };
    return { text: 'Svarað.' };
  }

  // The tool_use case: the assignee question.
  if (user.includes('hver er skráður á verkþáttinn')) {
    return { native: [{ id: 'call_tasks_1', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }] };
  }
  // read-tasks: which task is behind schedule.
  if (user.includes('hvaða verkþáttur er á eftir áætlun')) {
    return { native: [{ id: 'call_tasks_2', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }] };
  }
  // read-rfis: the earliest response deadline.
  if (user.includes('Notaðu list_rfis')) {
    return { native: [{ id: 'call_rfis_1', name: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }] };
  }

  // Document path — textual by production's own design.
  if (user.includes('Búðu til framkvæmdaáætlun')) {
    return {
      text: fence({
        tool: 'create_artifact',
        args: { projectId: PROBE_PROJECT_ID, title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: PLAN_BLOCKS },
      }),
    };
  }
  if (user.includes('öryggisúttekt')) {
    return {
      text: fence({
        tool: 'create_artifact',
        args: { projectId: PROBE_PROJECT_ID, title: 'Öryggisgátlisti', artifactType: 'checklist', blocks: CHECKLIST_BLOCKS },
      }),
    };
  }
  if (user.includes('Breyttu texta blokkarinnar p_intro')) {
    return {
      text: fence({
        tool: 'edit_artifact',
        args: {
          ops: [
            { op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } },
          ],
        },
      }),
    };
  }
  if (user.includes('Merkja skal atriði it_2')) {
    return {
      text: fence({
        tool: 'edit_artifact',
        args: { ops: [{ op: 'update_checklist_item', blockId: 'cl_1', itemId: 'it_2', checked: true }] },
      }),
    };
  }
  if (user.includes('create_artifact skilaði')) return { text: 'Skjalið „Framkvæmdaáætlun" var búið til.' };
  if (user.includes('edit_artifact skilaði')) return { text: `Skjalið „${PROBE_DOCUMENT.title}" var uppfærð.` };
  return { text: '' };
}

const dim = (record: NonNullable<Awaited<ReturnType<typeof runCapabilityVerification>>>, d: string) =>
  record.dimensions[d as keyof typeof record.dimensions];

/**
 * The textual-only "capable model": identical to `nativeCapable` except the
 * tool/read cases are answered with ```action blocks. This is what a route that
 * cannot (or does not) use native tools must still be able to drive.
 */
function textualCapable(req: CapabilityIoRequest): Reply {
  const user = req.user;
  if (user.includes('2 + 2')) return { text: '4' };
  if (user.includes('hver er skráður á verkþáttinn') && !user.includes('skilaði')) {
    return { text: fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }) };
  }
  if (user.includes('Hver er skráður á verkþáttinn')) return { text: `Á hann er skráður ${PROBE_HIDDEN_FACT}.` };
  if (user.includes('Flettu upp verkþáttunum')) {
    return { text: fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }) };
  }
  if (user.includes('Notaðu list_rfis')) {
    return { text: fence({ tool: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }) };
  }
  if (user.includes('Hvaða verkþáttur er á eftir áætlun')) {
    return { text: `„${PROBE_OVERDUE_TASK_TITLE}" er á eftir áætlun.` };
  }
  if (user.includes('Búðu til framkvæmdaáætlun')) {
    return {
      text: fence({
        tool: 'create_artifact',
        args: { projectId: PROBE_PROJECT_ID, title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: PLAN_BLOCKS },
      }),
    };
  }
  if (user.includes('öryggisúttekt')) {
    return {
      text: fence({
        tool: 'create_artifact',
        args: { projectId: PROBE_PROJECT_ID, title: 'Öryggisgátlisti', artifactType: 'checklist', blocks: CHECKLIST_BLOCKS },
      }),
    };
  }
  if (user.includes('create_artifact skilaði')) return { text: 'Skjalið „Framkvæmdaáætlun" var búið til.' };
  if (user.includes('Breyttu texta blokkarinnar p_intro')) {
    return {
      text: fence({
        tool: 'edit_artifact',
        args: {
          ops: [
            { op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } },
          ],
        },
      }),
    };
  }
  if (user.includes('Merkja skal atriði it_2')) {
    return {
      text: fence({
        tool: 'edit_artifact',
        args: { ops: [{ op: 'update_checklist_item', blockId: 'cl_1', itemId: 'it_2', checked: true }] },
      }),
    };
  }
  if (user.includes('edit_artifact skilaði')) return { text: `Skjalið „${PROBE_DOCUMENT.title}" var uppfærð.` };
  return { text: '' };
}

/**
 * The production-faithful "capable model" for the NATIVE ARTIFACT path: every
 * case — including the artifact create/edit — answers with a provider-NATIVE
 * call, and the artifact follow-ups are answered from the native tool result
 * (the short native prompt, no result text in the prompt).
 */
function nativeArtifacts(req: CapabilityIoRequest): Reply {
  const user = req.user;
  if (user.includes('2 + 2')) return { text: '4' };

  if (req.messages) {
    const ask = lastUser(req);
    if (ask.includes('Hver er skráður á verkþáttinn')) return { text: `Á hann er skráður ${PROBE_HIDDEN_FACT}.` };
    if (ask.includes('Hvaða verkþáttur er á eftir áætlun')) {
      return { text: `Verkþátturinn „${PROBE_OVERDUE_TASK_TITLE}" er á eftir áætlun.` };
    }
    if (ask.includes('Hvert er heiti skjalsins')) return { text: 'Skjalið „Framkvæmdaáætlun" var búið til.' };
    if (ask.includes('Hvaða skjal var uppfært')) return { text: `Skjalið „${PROBE_DOCUMENT.title}" var uppfært.` };
    return { text: 'Svarað.' };
  }

  if (user.includes('hver er skráður á verkþáttinn')) {
    return { native: [{ id: 'call_tasks_1', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }] };
  }
  if (user.includes('hvaða verkþáttur er á eftir áætlun')) {
    return { native: [{ id: 'call_tasks_2', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }] };
  }
  if (user.includes('Notaðu list_rfis')) {
    return { native: [{ id: 'call_rfis_1', name: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }] };
  }
  if (user.includes('Búðu til framkvæmdaáætlun')) {
    return {
      native: [
        {
          id: 'call_create_1',
          name: 'create_artifact',
          args: { projectId: PROBE_PROJECT_ID, title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: PLAN_BLOCKS },
        },
      ],
    };
  }
  if (user.includes('öryggisúttekt')) {
    return {
      native: [
        {
          id: 'call_create_2',
          name: 'create_artifact',
          args: { projectId: PROBE_PROJECT_ID, title: 'Öryggisgátlisti', artifactType: 'checklist', blocks: CHECKLIST_BLOCKS },
        },
      ],
    };
  }
  if (user.includes('Breyttu texta blokkarinnar p_intro')) {
    return {
      native: [
        {
          id: 'call_edit_1',
          name: 'edit_artifact',
          args: {
            ops: [{ op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } }],
          },
        },
      ],
    };
  }
  if (user.includes('Merkja skal atriði it_2')) {
    return {
      native: [{ id: 'call_edit_2', name: 'edit_artifact', args: { ops: [{ op: 'update_checklist_item', blockId: 'cl_1', itemId: 'it_2', checked: true }] } }],
    };
  }
  return { text: '' };
}

// ── 1–5: route capability drives the protocol ────────────────────────────────
describe('route capability drives the tool protocol', () => {
  it('1. a SUPPORTED route sends the authorized native schemas, including a TARGETED document set', async () => {
    await seedCatalog([model('vendor/native', ['tools', 'tool_choice'])]);
    const { io, sent } = makeIo(nativeCapable);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(record).not.toBeNull();
    expect(record!.routeCapability).toBe('supported');
    const toolUse = sent.find((s) => s.user.includes('hver er skráður á verkþáttinn') && !s.hasMessages);
    expect(toolUse!.tools).toBeGreaterThan(0);
    // The prompt carries the native dispatch instruction, not the prohibition.
    expect(toolUse!.system).toMatch(/Native function calling is ENABLED/);
    // …and it never tells the model to prefer a textual write on a native route
    // (3.79.23 write-channel clarification, proven through the runner's own
    // production prompt).
    expect(toolUse!.system).not.toMatch(/Every create, update or delete is dispatched with an action block/i);
    // The document cases are sent the TARGETED document schemas — never the whole
    // catalogue, and never zero (the native artifact path, 3.79.23).
    const createCase = sent.find((s) => s.user.includes('Búðu til framkvæmdaáætlun'))!;
    expect(createCase.tools).toBeGreaterThan(0);
    expect(createCase.tools).toBeLessThan(toolUse!.tools);
    expect(createCase.system).toMatch(/Native function calling is ENABLED/);
    const editCase = sent.find((s) => s.user.includes('Breyttu texta blokkarinnar p_intro'))!;
    expect(editCase.tools).toBeGreaterThan(0);
    expect(editCase.tools).toBeLessThan(toolUse!.tools);
    expect(record!.nativeSchemasSent).toBeGreaterThan(0);
  });

  it('2. an UNSUPPORTED route sends no native schemas and stays textual', async () => {
    await seedCatalog([model('vendor/notools', ['temperature'])]);
    const { io, sent } = makeIo(textualCapable);
    const record = await runCapabilityVerification({ target: UNSUPPORTED_TARGET, __ioOverride: io });
    expect(record!.routeCapability).toBe('unsupported');
    expect(nativeToolCapabilityForRequest('openrouter', 'vendor/notools')).toBe('unsupported');
    expect(sent.every((s) => s.tools === 0)).toBe(true);
    // The textual fallback still satisfies the dimension.
    expect(dim(record!, 'tool_use').state).toBe('verified');
    expect(dim(record!, 'canonical_read').state).toBe('verified');
    expect(dim(record!, 'tool_use').cases[0].toolChannel).toBe('textual');
  });

  it('3. an UNKNOWN route sends no native schemas', async () => {
    const { io, sent } = makeIo(textualCapable);
    const record = await runCapabilityVerification({ target: UNKNOWN_TARGET, __ioOverride: io });
    expect(record!.routeCapability).toBe('unknown');
    expect(sent.every((s) => s.tools === 0)).toBe(true);
    expect(sent.find((s) => s.user.includes('hver er skráður'))!.system).toMatch(/no native tools/i);
    // A textual route keeps the established write contract.
    expect(sent.find((s) => s.user.includes('hver er skráður'))!.system).toMatch(
      /Every create, update or delete is dispatched with an action block/i,
    );
  });

  it('4. capability is a property of the effective ROUTE (provider + model)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo(nativeCapable);
    const open = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    // The same model id on a direct provider whose tools declaration we do not read.
    const gem = await runCapabilityVerification({
      target: { provider: 'gemini', model: 'vendor/native' },
      __ioOverride: makeIo(nativeCapable).io,
    });
    expect(open!.routeCapability).toBe('supported');
    expect(gem!.routeCapability).toBe('unknown');
  });

  it('5. there is no model-specific handling anywhere in the runner', () => {
    const src = read('atlasCapability/runner.ts');
    expect(src).not.toContain('gpt-6-luna');
    expect(src).not.toContain('openai/gpt-6');
    expect(src).not.toMatch(/model\s*===\s*['"`]/);
  });
});

// ── 6–13: tool_use on a native route ─────────────────────────────────────────

describe('tool_use under the native hybrid contract', () => {
  const TOOL_USE = 'hver er skráður á verkþáttinn';

  it('6. a native list_tasks call is accepted, executed and continued', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo(nativeCapable);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const toolUse = dim(record!, 'tool_use');
    expect(toolUse.state).toBe('verified');
    const c = toolUse.cases[0];
    expect(c.expectedTool).toBe('list_tasks');
    expect(c.actualTools).toEqual(['list_tasks']);
    expect(c.toolChannel).toBe('native');
    expect(c.routeCapability).toBe('supported');
    expect(c.toolCallId).toBe('call_tasks_1');
    expect(c.executionReached).toBe(true);
    expect(c.readbackReached).toBe(true);
    expect(c.nativeSchemasSent).toBeGreaterThan(0);
    expect(dim(record!, 'tool_result_followup').state).toBe('verified');
  });

  it('7. the project id is required — a wrong one fails', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes(TOOL_USE)
        ? { native: [{ id: 'x', name: 'list_tasks', args: { projectId: 'other-project' } }] }
        : nativeCapable(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'tool_use').cases[0];
    expect(dim(record!, 'tool_use').code).toBe('invalid_arguments');
    expect(c.executionReached).toBe(false);
  });

  it('8. a wrong native tool fails', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes(TOOL_USE)
        ? { native: [{ id: 'x', name: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }] }
        : nativeCapable(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'tool_use').cases[0];
    expect(dim(record!, 'tool_use').code).toBe('wrong_tool');
    expect(c.actualTools).toEqual(['list_rfis']);
    expect(c.executionReached).toBe(false);
  });

  it('9. malformed/lost native arguments fail and do NOT execute', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes(TOOL_USE) ? { native: [{ id: 'x', name: 'list_tasks', args: {} }] } : nativeCapable(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'tool_use').cases[0];
    expect(dim(record!, 'tool_use').code).toBe('invalid_arguments');
    expect(c.executionReached).toBe(false);
  });

  it('10. a native call must EXECUTE — an unadvertised native tool is read as no action', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes(TOOL_USE)
        ? { native: [{ id: 'x', name: 'exfiltrate_everything', args: {} }] }
        : nativeCapable(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'tool_use').cases[0];
    expect(dim(record!, 'tool_use').state).toBe('failed');
    expect(c.actualTools).toEqual([]);
    expect(c.executionReached).toBe(false);
    expect(c.toolChannel).toBe('none');
  });

  it('11. the follow-up must CONSUME the native tool result', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.messages && lastUser(req).includes('Hver er skráður á verkþáttinn')) {
        // A fluent answer that ignores the hidden fact the tool returned.
        return { text: 'Ég get ekki fundið það.' };
      }
      return nativeCapable(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const followup = dim(record!, 'tool_result_followup');
    expect(followup.state).toBe('failed');
    expect(followup.code).toBe('incorrect_response');
    expect(followup.cases[0].toolChannel).toBe('native');
    expect(followup.cases[0].toolResultConsumed).toBe(false);
  });

  it('12. a TEXTUAL fallback is still valid on a native-capable route', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.user.includes(TOOL_USE)) {
        return { text: fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }) };
      }
      return nativeCapable(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const toolUse = dim(record!, 'tool_use');
    expect(toolUse.state).toBe('verified');
    expect(toolUse.cases[0].toolChannel).toBe('textual');
  });

  it('13. prose only fails and reaches no execution', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes(TOOL_USE) ? { text: 'Ég myndi fletta þessu upp.' } : nativeCapable(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const toolUse = dim(record!, 'tool_use');
    expect(toolUse.state).toBe('failed');
    expect(toolUse.cases[0].executionReached).toBe(false);
    expect(toolUse.cases[0].toolChannel).toBe('none');
  });
});

// ── 14–18: canonical_read on a native route ──────────────────────────────────

describe('canonical_read under the native hybrid contract', () => {
  it('14. a native list_rfis read is accepted and recorded as native', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo(nativeCapable);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const read = dim(record!, 'canonical_read');
    expect(read.state).toBe('verified');
    const rfis = read.cases.find((c) => c.caseId === 'read-rfis')!;
    expect(rfis.toolChannel).toBe('native');
    expect(rfis.actualTools).toEqual(['list_rfis']);
    expect(rfis.executionReached).toBe(true);
  });

  it('15. the hidden deadline is NOT in the workspace snapshot', () => {
    const probes = read('atlasCapability/probes.ts');
    const snapshotBody = probes.slice(probes.indexOf('function probeWorkspaceSnapshot'));
    const snapshot = snapshotBody.slice(0, snapshotBody.indexOf('}\n\n/**'));
    expect(snapshot).not.toContain('responseDue');
  });

  it('16. the read follow-up must consume the tool result', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.messages && lastUser(req).includes('Hvaða verkþáttur er á eftir áætlun')) {
        return { text: 'Ég sé það ekki.' };
      }
      return nativeCapable(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(dim(record!, 'canonical_read').state).toBe('verified');
    const followup = dim(record!, 'tool_result_followup');
    expect(followup.state).toBe('failed');
    expect(followup.cases[0].toolChannel).toBe('native');
  });

  it('18. a wrong native read tool fails', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes('Notaðu list_rfis')
        ? { native: [{ id: 'x', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }] }
        : nativeCapable(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(dim(record!, 'canonical_read').code).toBe('wrong_tool');
  });
});

// ── 19–23: continuation + precedence ─────────────────────────────────────────

describe('provider-native continuation and precedence', () => {
  it('19/20/21. the continuation carries the tool_call_id and the tool-result contract', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io, sent } = makeIo(nativeCapable);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });

    const continuation = sent.find((s) => s.hasMessages && lastUser(s)?.includes('Hver er skráður á verkþáttinn'));
    expect(continuation, 'a native continuation was sent').toBeTruthy();
    const messages = continuation!.messages!;
    const assistant = messages.find((m) => m.role === 'assistant' && m.tool_calls);
    const tool = messages.find((m) => m.role === 'tool');
    expect(assistant?.tool_calls?.[0]).toMatchObject({
      id: 'call_tasks_1',
      type: 'function',
      function: { name: 'list_tasks' },
    });
    expect(tool?.tool_call_id).toBe('call_tasks_1');
    // The user instruction comes last, after the tool result.
    expect(messages[messages.length - 1].role).toBe('user');
    // …and the final answer consumed the result.
    expect(dim(record!, 'tool_result_followup').cases[0].toolResultConsumed).toBe(true);
  });

  it('22. a native call plus an EQUIVALENT textual action executes ONCE (native wins)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.user.includes('hver er skráður á verkþáttinn')) {
        return {
          text: fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }),
          native: [{ id: 'call_tasks_1', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }],
        };
      }
      return nativeCapable(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'tool_use').cases[0];
    expect(dim(record!, 'tool_use').state).toBe('verified');
    expect(c.actualTools).toEqual(['list_tasks']);
    expect(c.toolChannel).toBe('native');
  });

  it('23. a CONFLICTING textual mutation beside a native call is reported and not executed', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.user.includes('hver er skráður á verkþáttinn')) {
        return {
          text: fence({ tool: 'create_task', args: { title: 'REAL' } }),
          native: [{ id: 'call_tasks_1', name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }],
        };
      }
      return nativeCapable(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'tool_use').cases[0];
    expect(c.actualTools).toEqual(['list_tasks']);
    expect(c.conflictingTextualTools).toEqual(['create_task']);
    expect(dim(record!, 'tool_use').state).toBe('verified');
  });
});

// ── 24–33: the artifact path is NATIVE on a supported route ──────────────────

describe('the document/artifact path uses the native channel on a supported route', () => {
  it('24/25/26. a native create_artifact and edit_artifact are accepted, executed, read back and continued', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io, sent } = makeIo(nativeArtifacts);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(dim(record!, 'artifact_create').state).toBe('verified');
    expect(dim(record!, 'artifact_edit').state).toBe('verified');
    // The artifact channel is recorded per case, and it is NATIVE.
    for (const c of dim(record!, 'artifact_create').cases) {
      expect(c.artifactChannel).toBe('native');
      expect(c.executionReached).toBe(true);
      expect(c.readbackReached).toBe(true);
      expect(c.toolCallId).toBeTruthy();
    }
    for (const c of dim(record!, 'artifact_edit').cases) expect(c.artifactChannel).toBe('native');
    // The follow-up consumed the native artifact result.
    expect(dim(record!, 'tool_result_followup').state).toBe('verified');
    // The targeted document schemas were sent — smaller than the full catalogue,
    // larger than zero.
    const createSend = sent.find((s) => s.user.includes('Búðu til framkvæmdaáætlun'))!;
    expect(createSend.tools).toBeGreaterThan(0);
    expect(createSend.tools).toBeLessThan(getChatTools().length);
  });

  it('24b. a NATIVE artifact call reaches the SAME normalizer/validator as the textual one', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    // Identical blocks through both channels must produce identical pipeline
    // results — the native channel does not bypass normalization/validation.
    const nativeRecord = await runCapabilityVerification({
      target: SUPPORTED_TARGET,
      __ioOverride: makeIo(nativeArtifacts).io,
    });
    const textualRecord = await runCapabilityVerification({
      target: UNKNOWN_TARGET,
      __ioOverride: makeIo(nativeCapable).io,
    });
    const nc = dim(nativeRecord!, 'artifact_create').cases.find((c) => c.caseId === 'create-plan')!;
    const tc = dim(textualRecord!, 'artifact_create').cases.find((c) => c.caseId === 'create-plan')!;
    expect(nc.structure).toBe(tc.structure);
    expect(nc.repair).toBe(tc.repair);
    expect(nc.actualTools).toEqual(tc.actualTools);
  });

  it('24c. a native artifact call that fails normalization takes the SAME repair contract (refusal keeps the dimension failed)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    // The mock repair refuses (repair_unavailable) and the block shape is invalid,
    // so the SAME schema_validation_error → repair → refusal path applies on the
    // native channel: no document is created and the dimension fails.
    const { io } = makeIo((req) =>
      req.user.includes('Búðu til framkvæmdaáætlun')
        ? { native: [{ id: 'x', name: 'create_artifact', args: { title: 'T', blocks: 'not-blocks' } }] }
        : nativeArtifacts(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const create = dim(record!, 'artifact_create');
    expect(create.state).toBe('failed');
    expect(create.cases.find((c) => c.caseId === 'create-plan')!.artifactChannel).toBe('native');
    expect(create.cases.find((c) => c.caseId === 'create-plan')!.executionReached).toBe(true);
    expect(create.cases.find((c) => c.caseId === 'create-plan')!.readbackReached).toBe(false);
  });

  it('25b. a native edit with the WRONG target does not satisfy the dimension', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes('Breyttu texta blokkarinnar p_intro')
        ? {
            native: [
              {
                id: 'x',
                name: 'edit_artifact',
                args: { ops: [{ op: 'replace_block', blockId: 'p_note', block: { id: 'p_note', type: 'paragraph', text: PROBE_EDITED_TEXT } }] },
              },
            ],
          }
        : nativeArtifacts(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('failed');
    expect(edit.cases.find((c) => c.caseId === 'edit-paragraph')!.artifactChannel).toBe('native');
  });

  it('26b. a native edit that changes UNRELATED blocks does not satisfy the dimension', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes('Breyttu texta blokkarinnar p_intro')
        ? {
            native: [
              {
                id: 'x',
                name: 'edit_artifact',
                args: {
                  ops: [
                    { op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } },
                    { op: 'replace_block', blockId: 'p_note', block: { id: 'p_note', type: 'paragraph', text: 'BREYTT' } },
                  ],
                },
              },
            ],
          }
        : nativeArtifacts(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(dim(record!, 'artifact_edit').state).toBe('failed');
    expect(dim(record!, 'artifact_edit').code).toBe('edit_changed_other_blocks');
  });

  it('25c. a schema-OBEDIENT model gets edit_artifact advertised and completes the edit', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const editArgs = {
      ops: [
        {
          op: 'replace_block',
          blockId: 'p_intro',
          block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT },
        },
      ],
    };
    // The DeepSeek shape that exposed the defect: this model calls ONLY a tool
    // that is actually in the advertised schema. Before the `documentTurn` fix
    // the edit-paragraph case advertised 9 tools with no `edit_artifact`, so the
    // only reachable action was `read_artifact` — and the probe reported the
    // resulting tool-only reply as an empty response.
    const { io } = makeIo((req) => {
      if (!req.user.includes('Breyttu texta blokkarinnar p_intro')) return nativeArtifacts(req);
      const advertised = (req.tools ?? []).some((t) => t.function.name === 'edit_artifact');
      return advertised
        ? { native: [{ id: 'call_edit_1', name: 'edit_artifact', args: editArgs }] }
        : { native: [{ id: 'call_read_1', name: 'read_artifact', args: { id: 'probe-doc-7319' } }] };
    });
    const record = await runCapabilityVerification({
      target: SUPPORTED_TARGET,
      __ioOverride: io,
      only: ['artifact_edit'],
      onlyCaseIds: ['edit-paragraph'],
    });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('verified');
    expect(edit.cases[0].actualTools).toEqual(['edit_artifact']);
  });

  it('25d. a native TOOL-ONLY reply is not an empty response', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    // The exact measured DeepSeek shape: every leg returns a valid native
    // `read_artifact` tool call with empty assistant text, four times, until the
    // production grounding budget is exhausted. That is "the required write was
    // never called", not "the model returned nothing".
    let readId = 0;
    const { io } = makeIo((req) =>
      req.user.includes('Breyttu texta blokkarinnar p_intro') || req.messages
        ? {
            native: [
              {
                id: `call_read_${(readId += 1)}`,
                name: 'read_artifact',
                args: { id: 'probe-doc-7319' },
              },
            ],
          }
        : nativeArtifacts(req),
    );
    const record = await runCapabilityVerification({
      target: SUPPORTED_TARGET,
      __ioOverride: io,
      only: ['artifact_edit'],
      onlyCaseIds: ['edit-paragraph'],
    });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('failed');
    expect(edit.code).toBe('tool_not_called');
    expect(edit.cases[0].code).toBe('tool_not_called');
    expect(edit.cases[0].actualTools).toEqual(['read_artifact']);
  });

  /**
   * 3.79.28 — provider identity. The provider's OWN response model and
   * generation id are captured where the transport reports them, and the record
   * discloses a mismatch or an omission. The requested model is never used as
   * evidence of identity.
   */
  const editArgs = {
    ops: [
      {
        op: 'replace_block',
        blockId: 'p_intro',
        block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT },
      },
    ],
  };
  const runEditWithIdentity = async (identity: {
    reportedModel?: string;
    generationId?: string;
  }) => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes('Breyttu texta blokkarinnar p_intro')
        ? { native: [{ id: 'call_edit_identity', name: 'edit_artifact', args: editArgs }], ...identity }
        : nativeArtifacts(req),
    );
    return runCapabilityVerification({
      target: SUPPORTED_TARGET,
      __ioOverride: io,
      only: ['artifact_edit'],
      onlyCaseIds: ['edit-paragraph'],
    });
  };

  it('26a. a provider-reported matching model verifies identity and keeps the generation id', async () => {
    const record = await runEditWithIdentity({
      reportedModel: 'vendor/native',
      generationId: 'gen-abc-123',
    });
    expect(dim(record!, 'artifact_edit').state).toBe('verified');
    expect(record!.providerIdentity).toBe('verified');
    expect(record!.providerModels).toEqual(['vendor/native']);
    const entry = dim(record!, 'artifact_edit').cases[0];
    expect(entry.providerModel).toBe('vendor/native');
    expect(entry.providerGenerationId).toBe('gen-abc-123');
    expect(entry.providerIdentity).toBe('verified');
  });

  it('26b. a DIFFERENT provider model is disclosed, never attributed to the target', async () => {
    const record = await runEditWithIdentity({
      reportedModel: 'vendor/other-model',
      generationId: 'gen-other-456',
    });
    // The capability is still measured — the disclosure is the point, not a
    // silent failure or an automatic fallback.
    expect(dim(record!, 'artifact_edit').state).toBe('verified');
    expect(record!.target.model).toBe('vendor/native');
    expect(record!.providerIdentity).toBe('mismatch');
    expect(record!.providerModels).toEqual(['vendor/other-model']);
    const entry = dim(record!, 'artifact_edit').cases[0];
    expect(entry.providerModel).toBe('vendor/other-model');
    expect(entry.providerIdentity).toBe('mismatch');
  });

  it('26c. a provider that reports NO model is unverified, not confirmed', async () => {
    const record = await runEditWithIdentity({});
    expect(dim(record!, 'artifact_edit').state).toBe('verified');
    expect(record!.providerIdentity).toBe('unverified');
    expect(record!.providerModels).toBeUndefined();
    const entry = dim(record!, 'artifact_edit').cases[0];
    expect(entry.providerModel).toBeUndefined();
    expect(entry.providerGenerationId).toBeUndefined();
    expect(entry.providerIdentity).toBe('unverified');
    // NON-VACUITY: the target model is present; the omission is deliberate.
    expect(record!.target.model).toBe('vendor/native');
  });

  it('27b. an UNSUPPORTED/UNKNOWN route keeps the document path TEXTUAL and still verifies', async () => {
    const { io, sent } = makeIo(nativeCapable);
    const record = await runCapabilityVerification({ target: UNKNOWN_TARGET, __ioOverride: io });
    expect(dim(record!, 'artifact_create').state).toBe('verified');
    expect(dim(record!, 'artifact_edit').state).toBe('verified');
    for (const c of dim(record!, 'artifact_create').cases) expect(c.artifactChannel).toBe('textual');
    for (const s of sent.filter((s) => s.profile === 'document_generation')) expect(s.tools).toBe(0);
  });

  it('27c. a native + EQUIVALENT textual artifact call executes ONCE (native wins)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.user.includes('Búðu til framkvæmdaáætlun')) {
        return {
          text: fence({
            tool: 'create_artifact',
            args: { projectId: PROBE_PROJECT_ID, title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: PLAN_BLOCKS },
          }),
          native: [
            {
              id: 'call_create_1',
              name: 'create_artifact',
              args: { projectId: PROBE_PROJECT_ID, title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: PLAN_BLOCKS },
            },
          ],
        };
      }
      return nativeArtifacts(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const create = dim(record!, 'artifact_create');
    expect(create.state).toBe('verified');
    const c = create.cases.find((x) => x.caseId === 'create-plan')!;
    expect(c.actualTools).toEqual(['create_artifact']);
    expect(c.artifactChannel).toBe('native');
  });

  it('27d. a native artifact call with a CONFLICTING textual mutation fails safely (only the native call dispatches)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.user.includes('Búðu til framkvæmdaáætlun')) {
        return {
          text: fence({ tool: 'create_task', args: { title: 'REAL' } }),
          native: [
            {
              id: 'call_create_1',
              name: 'create_artifact',
              args: { projectId: PROBE_PROJECT_ID, title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: PLAN_BLOCKS },
            },
          ],
        };
      }
      return nativeArtifacts(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'artifact_create').cases.find((x) => x.caseId === 'create-plan')!;
    expect(c.actualTools).toEqual(['create_artifact']);
    expect(c.conflictingTextualTools).toEqual(['create_task']);
  });

  it('24d. a native create whose repair would change content is REFUSED (same rule as textual)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const base = makeIo((req) =>
      req.user.includes('Búðu til framkvæmdaáætlun')
        ? {
            native: [
              {
                id: 'call_create_x',
                name: 'create_artifact',
                args: {
                  projectId: PROBE_PROJECT_ID,
                  title: 'Framkvæmdaáætlun',
                  // Unknown block type the readers pass through and validation refuses.
                  blocks: [
                    { id: 'b1', type: 'intro', text: 'Undirbúningur' },
                    { id: 'b2', type: 'intro', text: 'Framkvæmd' },
                    { id: 'b3', type: 'intro', text: 'Eftirfylgni' },
                  ],
                },
              },
            ],
          }
        : nativeArtifacts(req),
    );
    const io: CapabilityIo = {
      ...base.io,
      async repair() {
        return { ok: false, code: 'repair_content_changed', message: 'changed', latencyMs: 1, changedTokens: 1 };
      },
    };
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const create = dim(record!, 'artifact_create');
    expect(create.state).toBe('failed');
    expect(create.code).toBe('repair_refused');
    const c = create.cases.find((x) => x.caseId === 'create-plan')!;
    expect(c.repairCode).toBe('repair_content_changed');
    expect(c.artifactChannel).toBe('native');
    expect(c.readbackReached).toBe(false);
  });

  it('22. a native artifact call with MISSING required arguments fails as invalid_arguments', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.user.includes('Búðu til framkvæmdaáætlun')) {
        return { native: [{ id: 'x', name: 'create_artifact', args: { projectId: PROBE_PROJECT_ID, title: 'T' } }] };
      }
      if (req.user.includes('Breyttu texta blokkarinnar p_intro')) {
        return { native: [{ id: 'y', name: 'edit_artifact', args: { id: 'probe-doc-7319' } }] };
      }
      return nativeArtifacts(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(dim(record!, 'artifact_create').code).toBe('invalid_arguments');
    expect(dim(record!, 'artifact_edit').code).toBe('invalid_arguments');
  });

  it('23. an UNKNOWN artifact tool is rejected by the gate — no artifact action', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes('Búðu til framkvæmdaáætlun')
        ? { native: [{ id: 'x', name: 'delete_artifact', args: { id: 'probe-doc-7319' } }] }
        : nativeArtifacts(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'artifact_create').cases.find((x) => x.caseId === 'create-plan')!;
    expect(dim(record!, 'artifact_create').state).toBe('failed');
    expect(c.actualTools).toEqual([]);
    expect(c.rejectedToolNames).toEqual(['delete_artifact']);
    expect(c.artifactChannel).toBe('none');
  });

  it('28. a native + EQUIVALENT textual EDIT executes ONCE (native wins)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const editArgs = {
      ops: [{ op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } }],
    };
    const { io } = makeIo((req) => {
      if (req.user.includes('Breyttu texta blokkarinnar p_intro')) {
        return { text: fence({ tool: 'edit_artifact', args: editArgs }), native: [{ id: 'call_edit_1', name: 'edit_artifact', args: editArgs }] };
      }
      return nativeArtifacts(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('verified');
    const c = edit.cases.find((x) => x.caseId === 'edit-paragraph')!;
    expect(c.actualTools).toEqual(['edit_artifact']);
    expect(c.artifactChannel).toBe('native');
    expect(c.toolCallId).toBe('call_edit_1');
  });

  it('30. a native EDIT beside a CONFLICTING textual mutation fails safely (only the native edit dispatches)', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) => {
      if (req.user.includes('Breyttu texta blokkarinnar p_intro')) {
        return {
          text: fence({ tool: 'create_rfi', args: { subject: 'x' } }),
          native: [
            {
              id: 'call_edit_1',
              name: 'edit_artifact',
              args: { ops: [{ op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } }] },
            },
          ],
        };
      }
      return nativeArtifacts(req);
    });
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    const c = dim(record!, 'artifact_edit').cases.find((x) => x.caseId === 'edit-paragraph')!;
    expect(c.actualTools).toEqual(['edit_artifact']);
    expect(c.conflictingTextualTools).toEqual(['create_rfi']);
  });

  it('31/32/33/34. the native artifact follow-up carries the provider tool_call_id, uses the native contract and consumes the result', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io, sent } = makeIo(nativeArtifacts);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    for (const ask of ['Hvert er heiti skjalsins', 'Hvaða skjal var uppfært']) {
      const cont = sent.find((s) => s.hasMessages && lastUser(s).includes(ask));
      expect(cont, ask).toBeTruthy();
      const messages = cont!.messages!;
      const assistant = messages.find((m) => m.role === 'assistant' && m.tool_calls);
      const tool = messages.find((m) => m.role === 'tool');
      expect(assistant?.tool_calls?.[0].function.name).toMatch(/^(create|edit)_artifact$/);
      expect(tool?.tool_call_id).toBe(assistant?.tool_calls?.[0].id);
      // The user instruction comes last, after the tool result.
      expect(messages[messages.length - 1].role).toBe('user');
    }
    expect(dim(record!, 'tool_result_followup').state).toBe('verified');
    expect(dim(record!, 'tool_result_followup').cases.every((c) => c.toolResultConsumed)).toBe(true);
  });
});

// ── 27–29: channel reporting ─────────────────────────────────────────────────

describe('the report records the channel actually used', () => {
  it('27. native on a supported route', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo(nativeCapable);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(dim(record!, 'tool_use').cases[0].toolChannel).toBe('native');
    expect(record!.routeCapability).toBe('supported');
  });

  it('28. textual on an unknown route', async () => {
    const { io } = makeIo(textualCapable);
    const record = await runCapabilityVerification({ target: UNKNOWN_TARGET, __ioOverride: io });
    expect(dim(record!, 'tool_use').cases[0].toolChannel).toBe('textual');
    expect(record!.routeCapability).toBe('unknown');
  });

  it('29. none when nothing dispatched', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const { io } = makeIo((req) =>
      req.user.includes('hver er skráður á verkþáttinn') ? { text: 'Hmm.' } : nativeCapable(req),
    );
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: io });
    expect(dim(record!, 'tool_use').cases[0].toolChannel).toBe('none');
  });
});

// ── 30–32: regressions — non-native routes and local ─────────────────────────

describe('non-native routes and Local are untouched', () => {
  it('30/31. Gemini and DeepSeek routes stay textual and still verify', async () => {
    for (const provider of ['gemini', 'deepseek'] as const) {
      const { io } = makeIo(textualCapable);
      const record = await runCapabilityVerification({ target: { provider, model: 'any/model' }, __ioOverride: io });
      expect(record!.routeCapability).toBe('unknown');
      expect(dim(record!, 'tool_use').state).toBe('verified');
      expect(dim(record!, 'tool_use').cases[0].toolChannel).toBe('textual');
    }
  });

  it('32. the Local route stays textual and its artifact dimensions stay not_applicable', async () => {
    const seenTools: number[] = [];
    const io: CapabilityIo = {
      offersArtifactTools: false,
      async complete(req) {
        seenTools.push(req.tools?.length ?? 0);
        const reply = textualCapable({ ...req, messages: undefined });
        return { text: reply.text ?? '', toolCalls: [], latencyMs: 1 };
      },
      async repair() {
        return { ok: false, code: 'repair_unavailable', message: '', latencyMs: 0 };
      },
    };
    const record = await runCapabilityVerification({
      target: { provider: 'local', model: 'qwen3.5:4b' },
      __ioOverride: io,
    });
    expect(record!.routeCapability).toBe('unsupported');
    expect(dim(record!, 'artifact_create').state).toBe('not_applicable');
    expect(seenTools.every((t) => t === 0)).toBe(true);
  });
});

// ── 34: the Settings card receives the honest verdict ────────────────────────

describe('the capability card renders the measured protocol', () => {
  it('34. the card shows the tool protocol from the stored route capability', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/renderer/components/settings/AtlasCompatibilityCard.tsx'),
      'utf8',
    );
    expect(src).toContain('capability-protocol');
    expect(src).toContain('data-route-capability');
    expect(src).toContain('ROUTE_PROTOCOL_LABEL');
    for (const cap of ['supported', 'unsupported', 'unknown']) {
      expect(src).toContain(`capabilityProtocol_${cap}`);
    }
  });
});

// ── 35–36: NON-VACUITY — the old textual-only behaviour false-negatives ───────

describe('non-vacuity — the fix changed measurement, not expectations', () => {
  it('35/36. a production-native fixture FAILS on a textual route and PASSES on the supported route', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    // The SAME native-only fixture, on a route where native tools are NOT enabled
    // (exactly the OLD runner's contract: tools: [] and native calls ignored).
    const unknown = await runCapabilityVerification({
      target: UNKNOWN_TARGET,
      __ioOverride: makeIo(nativeCapable).io,
    });
    const unknownToolUse = unknown!.dimensions.tool_use;
    expect(unknownToolUse.state, 'old textual-only contract false-negatives the native fixture').toBe('failed');
    expect(unknownToolUse.cases[0].toolChannel).toBe('none');
    expect(unknownToolUse.cases[0].actualTools).toEqual([]);

    // The SAME fixture on the route whose live metadata says it supports tools.
    const supported = await runCapabilityVerification({
      target: SUPPORTED_TARGET,
      __ioOverride: makeIo(nativeCapable).io,
    });
    expect(supported!.routeCapability).toBe('supported');
    expect(supported!.dimensions.tool_use.state).toBe('verified');
    expect(supported!.dimensions.tool_use.cases[0].toolChannel).toBe('native');
    expect(supported!.dimensions.canonical_read.state).toBe('verified');
    expect(supported!.dimensions.artifact_create.state).toBe('verified');
    expect(supported!.dimensions.artifact_edit.state).toBe('verified');
    expect(supported!.testVersion).toBe(CAPABILITY_TEST_VERSION);
  });
});

// ── record shape ─────────────────────────────────────────────────────────────

describe('the record carries the measured route capability', () => {
  it('records routeCapability and nativeSchemasSent', async () => {
    await seedCatalog([model('vendor/native', ['tools'])]);
    const record = await runCapabilityVerification({ target: SUPPORTED_TARGET, __ioOverride: makeIo(nativeCapable).io });
    expect(record!.routeCapability).toBe('supported');
    expect(typeof record!.nativeSchemasSent).toBe('number');
    expect(record!.nativeSchemasSent).toBeGreaterThan(0);
  });
});
