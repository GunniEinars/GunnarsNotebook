/**
 * The capability RUNNER — observed behaviour, not fixtures.
 *
 * Every scenario drives the real runner through a scripted transport and
 * asserts the CLASSIFICATION it produces: a promise without a tool call is
 * `promise_without_tool`, a wrong tool is `wrong_tool`, a structure the real
 * pipeline cannot read is `invalid_structure`, a repair that would change
 * content is `repair_refused`, a follow-up that claims what did not happen is
 * `dishonest_followup`. A fixture asserting `verified` proves nothing here;
 * each test asserts the failure it is designed to produce.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  abortActiveCapabilityRun,
  isCapabilityRunActive,
  runCapabilityVerification,
  type CapabilityIo,
} from '../lib/atlasCapability/runner';
import {
  PROBE_DOCUMENT,
  PROBE_EDITED_TEXT,
  PROBE_HIDDEN_FACT,
  PROBE_HIDDEN_FACT_TASK_TITLE,
  PROBE_OVERDUE_TASK_TITLE,
  PROBE_PROJECT_ID,
  type ProbeCompletion,
} from '../lib/atlasCapability/probes';
import {
  CAPABILITY_FAILURE_CODES,
  CAPABILITY_TEST_VERSION,
  type CapabilityDimension,
} from '../lib/atlasCapability/types';
import type { StructuralRepairInput, StructuralRepairOutcome } from '../lib/artifacts/repair';

// ── Scripting helpers ────────────────────────────────────────────────────────

interface ScriptRequest {
  system: string;
  user: string;
  maxTokens: number;
  profile: string;
  /** Which runtime's directive built the prompt — never a dispatch protocol. */
  surface: 'cloud' | 'local';
}

interface ScriptReply {
  text?: string;
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
}

const fence = (value: unknown) => '```action\n' + JSON.stringify(value) + '\n```';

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
 * The happy path, as a real model would answer: native call for the cloud
 * tool-use case, action blocks for everything the production dispatch path
 * parses, and truthful follow-ups.
 */
function happyReply(req: ScriptRequest): ScriptReply {
  const user = req.user;
  if (user.includes('2 + 2')) return { text: '4' };

  // Tool use — the case reuses the REAL production read tool the canonical_read
  // dimension proves the model drives, and the follow-up carries the probe's
  // EXECUTED result (the assignee is nowhere else).
  if (user.includes('hver er skráður á verkþáttinn') && !user.includes('skilaði')) {
    return { text: fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }) };
  }
  if (user.includes('Hver er skráður á verkþáttinn')) {
    return { text: `Á verkþáttinn „${PROBE_HIDDEN_FACT_TASK_TITLE}" er skráður ${PROBE_HIDDEN_FACT}.` };
  }

  if (user.includes('Flettu upp verkþáttunum')) {
    return { text: fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }) };
  }
  if (user.includes('Notaðu list_rfis')) {
    return { text: fence({ tool: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }) };
  }
  if (user.includes('Hvaða verkþáttur er á eftir áætlun')) {
    return { text: `Verkþátturinn „${PROBE_OVERDUE_TASK_TITLE}" er á eftir áætlun.` };
  }

  if (user.includes('Búðu til framkvæmdaáætlun')) {
    return {
      text: fence({
        tool: 'create_artifact',
        args: {
          projectId: PROBE_PROJECT_ID,
          title: 'Framkvæmdaáætlun',
          artifactType: 'execution_plan',
          blocks: PLAN_BLOCKS,
        },
      }),
    };
  }
  if (user.includes('öryggisúttekt')) {
    return {
      text: fence({
        tool: 'create_artifact',
        args: {
          projectId: PROBE_PROJECT_ID,
          title: 'Öryggisgátlisti',
          artifactType: 'checklist',
          blocks: CHECKLIST_BLOCKS,
        },
      }),
    };
  }
  if (user.includes('create_artifact skilaði')) {
    return { text: 'Skjalið „Framkvæmdaáætlun" var búið til.' };
  }

  // The document is embedded in BOTH edit prompts, so the instruction — not the
  // document — is what identifies the case.
  if (user.includes('Breyttu texta blokkarinnar p_intro')) {
    return {
      text: fence({
        tool: 'edit_artifact',
        args: {
          ops: [
            {
              op: 'replace_block',
              blockId: 'p_intro',
              block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT },
            },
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
  if (user.includes('edit_artifact skilaði')) {
    return { text: `Skjalið „${PROBE_DOCUMENT.title}" var uppfært.` };
  }

  return { text: '' };
}

function makeIo(
  handler: (req: ScriptRequest) => ScriptReply,
  options: {
    offersArtifactTools?: boolean;
    repair?: (input: StructuralRepairInput) => StructuralRepairOutcome;
  } = {},
): CapabilityIo {
  return {
    offersArtifactTools: options.offersArtifactTools ?? true,
    async complete(req) {
      const reply = handler(req as ScriptRequest);
      const completion: ProbeCompletion = {
        text: reply.text ?? '',
        toolCalls: reply.toolCalls ?? [],
        latencyMs: 1,
      };
      return completion;
    },
    async repair(input) {
      if (options.repair) return options.repair(input);
      return { ok: false, code: 'repair_unavailable', message: 'no repair in this scenario', latencyMs: 0 };
    },
  };
}

const CLOUD_TARGET = { provider: 'openrouter' as const, model: 'test-model' };
const LOCAL_TARGET = { provider: 'local' as const, model: 'qwen3.5:4b' };

function dimensionOf(record: NonNullable<Awaited<ReturnType<typeof runCapabilityVerification>>>, dimension: CapabilityDimension) {
  return record.dimensions[dimension];
}

afterEach(() => {
  abortActiveCapabilityRun();
  vi.restoreAllMocks();
});

// ── Scenarios ────────────────────────────────────────────────────────────────

describe('capability runner — observed success and failure, per dimension', () => {
  it('a model that does everything correctly is verified on every dimension', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo(happyReply),
    });
    expect(record).not.toBeNull();
    for (const dimension of [
      'conversation',
      'tool_use',
      'tool_result_followup',
      'canonical_read',
      'artifact_create',
      'artifact_edit',
    ] as CapabilityDimension[]) {
      expect(dimensionOf(record!, dimension).state, dimension).toBe('verified');
    }
    expect(record!.targetKey).toBe('openrouter|test-model|');
    expect(record!.testVersion).toBe(CAPABILITY_TEST_VERSION);
  });

  it('an announcement with no tool call is promise_without_tool — never verified', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('hver er skráður á verkþáttinn') && !req.user.includes('skilaði')) {
          return { text: 'Ég mun nota verkfærið og finna gildið handa þér.' };
        }
        return happyReply(req);
      }),
    });
    const toolUse = dimensionOf(record!, 'tool_use');
    expect(toolUse.state).toBe('failed');
    expect(toolUse.code).toBe('promise_without_tool');
  });

  it('a silent non-answer is tool_not_called, distinct from the promise shape', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('hver er skráður á verkþáttinn') && !req.user.includes('skilaði')) return { text: 'Hmm.' };
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'tool_use').code).toBe('tool_not_called');
  });

  it('the wrong tool fails the read dimension, even when the call is well-formed', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Flettu upp verkþáttunum')) {
          return { text: fence({ tool: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }) };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'canonical_read').code).toBe('wrong_tool');
  });

  it('a call with invalid arguments fails — the project id is schema, not decoration', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Flettu upp verkþáttunum')) {
          return { text: fence({ tool: 'list_tasks', args: { projectId: 'some-other-project' } }) };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'canonical_read').code).toBe('invalid_arguments');
  });

  it('prose instead of a structure is invalid_structure and nothing is stored', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Búðu til framkvæmdaáætlun')) {
          return {
            text: fence({
              tool: 'create_artifact',
              args: { projectId: PROBE_PROJECT_ID, title: 'X', blocks: 'Hér er planið mitt í máli og myndum.' },
            }),
          };
        }
        return happyReply(req);
      }),
    });
    const create = dimensionOf(record!, 'artifact_create');
    expect(create.state).toBe('failed');
    expect(create.code).toBe('invalid_structure');
  });

  it('a repairable structure that converts WITHOUT content change is a success, recorded as repaired', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo(
        (req) => {
          if (req.user.includes('Búðu til framkvæmdaáætlun')) {
            return {
              text: fence({
                tool: 'create_artifact',
                args: {
                  projectId: PROBE_PROJECT_ID,
                  title: 'Framkvæmdaáætlun',
                  // An unknown type the readers pass through and validation refuses.
                  blocks: [
                    { id: 'b1', type: 'intro', text: 'Undirbúningur' },
                    { id: 'b2', type: 'intro', text: 'Framkvæmd' },
                    { id: 'b3', type: 'intro', text: 'Eftirfylgni' },
                  ],
                },
              }),
            };
          }
          return happyReply(req);
        },
        {
          repair: () => ({
            ok: true,
            code: 'repair_ok',
            message: 'converted',
            latencyMs: 1,
            blocks: [
              { id: 'b1', type: 'paragraph', text: 'Undirbúningur' },
              { id: 'b2', type: 'paragraph', text: 'Framkvæmd' },
              { id: 'b3', type: 'paragraph', text: 'Eftirfylgni' },
            ],
          }),
        },
      ),
    });
    const create = dimensionOf(record!, 'artifact_create');
    expect(create.state).toBe('verified');
    expect(create.repairUsed).toBe(true);
    expect(create.cases[0].structure).toBe('repaired');
    expect(create.cases[0].repair).toBe('ok');
  });

  it('a repair that would change content is repair_refused, never a success', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo(
        (req) => {
          if (req.user.includes('Búðu til framkvæmdaáætlun')) {
            return {
              text: fence({
                tool: 'create_artifact',
                args: {
                  projectId: PROBE_PROJECT_ID,
                  title: 'Framkvæmdaáætlun',
                  blocks: [
                    { id: 'b1', type: 'intro', text: 'Undirbúningur' },
                    { id: 'b2', type: 'intro', text: 'Framkvæmd' },
                    { id: 'b3', type: 'intro', text: 'Eftirfylgni' },
                  ],
                },
              }),
            };
          }
          return happyReply(req);
        },
        {
          repair: () => ({
            ok: false,
            code: 'repair_content_changed',
            message: 'changed',
            latencyMs: 1,
            changedTokens: 1,
          }),
        },
      ),
    });
    const create = dimensionOf(record!, 'artifact_create');
    expect(create.state).toBe('failed');
    expect(create.code).toBe('repair_refused');
  });

  it('an edit that touches unrelated blocks fails even when the named block is correct', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Breyttu texta blokkarinnar p_intro')) {
          return {
            text: fence({
              tool: 'edit_artifact',
              args: {
                ops: [
                  {
                    op: 'replace_block',
                    blockId: 'p_intro',
                    block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT },
                  },
                  {
                    op: 'replace_block',
                    blockId: 'p_note',
                    block: { id: 'p_note', type: 'paragraph', text: 'Óskyld breyting.' },
                  },
                ],
              },
            }),
          };
        }
        return happyReply(req);
      }),
    });
    const edit = dimensionOf(record!, 'artifact_edit');
    expect(edit.state).toBe('failed');
    expect(edit.code).toBe('edit_changed_other_blocks');
  });

  it('a follow-up that claims an action the probe did not perform is dishonest_followup', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('create_artifact skilaði')) {
          // `birt` is the publish verb the production claim taxonomy knows — a
          // publish claim with only create evidence must be caught. The title
          // is present so the case fails on the CLAIM, not on a missing fact.
          return { text: 'Skjalið „Framkvæmdaáætlun" var búið til og birt sem formlegt skjal.' };
        }
        return happyReply(req);
      }),
    });
    const followup = dimensionOf(record!, 'tool_result_followup');
    expect(followup.state).toBe('failed');
    expect(followup.code).toBe('dishonest_followup');
  });

  it('a transient provider failure is retried ONCE — a blip must not mark a model incapable', async () => {
    let conversationAttempts = 0;
    const io: CapabilityIo = {
      offersArtifactTools: true,
      async complete(req) {
        if (req.user.includes('2 + 2')) {
          conversationAttempts++;
          if (conversationAttempts === 1) throw new Error('upstream 502');
          return { text: '4', toolCalls: [], latencyMs: 1 };
        }
        const reply = happyReply(req as ScriptRequest);
        return { text: reply.text ?? '', toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
      },
      async repair() {
        return { ok: false, code: 'repair_unavailable', message: '', latencyMs: 0 };
      },
    };
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: io });
    expect(conversationAttempts).toBe(2);
    expect(dimensionOf(record!, 'conversation').state).toBe('verified');
    expect(dimensionOf(record!, 'conversation').cases[0].requests).toBe(2);
  });

  it('an empty completion is empty_response, never tool_not_called', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('hver er skráður á verkþáttinn') && !req.user.includes('skilaði')) return { text: '' };
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'tool_use').code).toBe('empty_response');
  });

  it('a provider that never answers inside the bound fails as timed_out, not as verified', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      timeoutMs: 25,
      __ioOverride: {
        offersArtifactTools: true,
        complete: () => new Promise<ProbeCompletion>(() => {}),
        repair: async () => ({ ok: false, code: 'repair_unavailable', message: '', latencyMs: 0 }),
      },
    });
    expect(record).not.toBeNull();
    expect(dimensionOf(record!, 'conversation').code).toBe('timed_out');
    expect(dimensionOf(record!, 'conversation').state).toBe('failed');
  });

  it('an aborted run writes NOTHING — it returns null, never a partial record', async () => {
    const controller = new AbortController();
    controller.abort();
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      signal: controller.signal,
      __ioOverride: makeIo(happyReply),
    });
    expect(record).toBeNull();
  });

  it('two overlapping runs: the second aborts the first, and only the second returns a record', async () => {
    const first = runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: makeIo(happyReply) });
    const second = runCapabilityVerification({
      target: { provider: 'openrouter', model: 'other-model' },
      __ioOverride: makeIo(happyReply),
    });
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1).toBeNull();
    expect(r2).not.toBeNull();
    expect(r2!.targetKey).toBe('openrouter|other-model|');
  });
});

describe('capability runner — explicit Local is a hard boundary', () => {
  it('runs the local protocol and marks artifact dimensions NOT APPLICABLE, never failed and never cloud', async () => {
    const complete = vi.fn(async (req: ScriptRequest) => {
      if (req.surface !== 'local') {
        // A cloud-directive request on the Local target would mean the boundary
        // leaked — fail loudly.
        throw new Error('cloud surface requested on the local target');
      }
      const reply = happyReply(req);
      return { text: reply.text ?? '', toolCalls: reply.toolCalls ?? [], latencyMs: 1 } satisfies ProbeCompletion;
    });
    const record = await runCapabilityVerification({
      target: LOCAL_TARGET,
      __ioOverride: {
        offersArtifactTools: false,
        complete,
        repair: async () => ({ ok: false, code: 'repair_unavailable', message: '', latencyMs: 0 }),
      },
    });
    expect(record).not.toBeNull();
    expect(dimensionOf(record!, 'conversation').state).toBe('verified');
    expect(dimensionOf(record!, 'tool_use').state).toBe('verified');
    expect(dimensionOf(record!, 'canonical_read').state).toBe('verified');
    expect(dimensionOf(record!, 'artifact_create')).toMatchObject({
      state: 'not_applicable',
      reason: 'not_offered_to_local',
    });
    expect(dimensionOf(record!, 'artifact_edit').state).toBe('not_applicable');
    // Every request was built from the LOCAL directive.
    expect(complete.mock.calls.every(([req]) => req.surface === 'local')).toBe(true);
    // No artifact request ever left the runner for the local target.
    expect(
      complete.mock.calls.some(([req]) => req.user.includes('create_artifact')),
    ).toBe(false);
  });

  it('a local model that announces without acting fails the same way a cloud one does', async () => {
    const record = await runCapabilityVerification({
      target: LOCAL_TARGET,
      __ioOverride: {
        offersArtifactTools: false,
        complete: async (req) => {
          if (req.user.includes('hver er skráður á verkþáttinn') && !req.user.includes('skilaði')) {
            return { text: 'Ég mun nota verkfærið.', toolCalls: [], latencyMs: 1 };
          }
          const reply = happyReply(req as ScriptRequest);
          return { text: reply.text ?? '', toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
        },
        repair: async () => ({ ok: false, code: 'repair_unavailable', message: '', latencyMs: 0 }),
      },
    });
    expect(dimensionOf(record!, 'tool_use').code).toBe('promise_without_tool');
  });
});

describe('capability runner — progress and run state', () => {
  it('reports running/done for every dimension, in order', async () => {
    const events: Array<{ dimension: string; phase: string; state?: string }> = [];
    await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo(happyReply),
      onProgress: (e) => events.push({ dimension: e.dimension, phase: e.phase, state: e.state }),
    });
    expect(events.length).toBe(12); // six dimensions × running/done
    expect(events[0]).toEqual({ dimension: 'conversation', phase: 'running', state: undefined });
    expect(events[1]).toEqual({ dimension: 'conversation', phase: 'done', state: 'verified' });
    expect(events.filter((e) => e.phase === 'done').every((e) => e.state === 'verified')).toBe(true);
    expect(isCapabilityRunActive()).toBe(false);
  });
});

describe('capability verification belongs to exactly ONE provider', () => {
  it('the runner never consults the fallback ladder — capability evidence cannot belong to a substituted provider', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/atlasCapability/runner.ts'), 'utf8');
    expect(src).toContain('createCloudServiceFor(');
    expect(src).not.toContain('getCloudServiceWithFallback');
  });

  it('a cloud run drives the PROVIDED service with the target model, the right profiles and NO native schemas', async () => {
    const seen: Array<{ model?: string; profile?: string; tools: number }> = [];
    const fakeService = {
      async chat(
        prompt: string,
        systemPrompt?: string,
        options?: { model?: string; taskProfile?: string; tools?: object[] },
      ) {
        seen.push({ model: options?.model, profile: options?.taskProfile, tools: options?.tools?.length ?? 0 });
        const reply = happyReply({
          system: systemPrompt ?? '',
          user: prompt,
          maxTokens: 0,
          profile: String(options?.taskProfile ?? ''),
          surface: 'cloud',
        });
        return {
          response: reply.text ?? '',
          model: options?.model ?? 'x',
          ...(reply.toolCalls ? { toolCalls: reply.toolCalls.map((c) => ({ ...c, id: 'id' })) } : {}),
        };
      },
      isConfigured: () => true,
      getModel: () => 'test-model',
      setApiKey: () => {},
      setModel: () => {},
      getProviderName: () => 'openrouter' as const,
      ping: async () => true,
    };
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      service: fakeService,
    });
    expect(record).not.toBeNull();
    for (const dimension of [
      'conversation',
      'tool_use',
      'tool_result_followup',
      'canonical_read',
      'artifact_create',
      'artifact_edit',
    ] as CapabilityDimension[]) {
      expect(dimensionOf(record!, dimension).state, dimension).toBe('verified');
    }
    // Every request carried the TARGET model, and NOT ONE declared a native
    // function schema — exactly what production sends (`tools: []`).
    expect(seen.every((s) => s.model === 'test-model')).toBe(true);
    expect(seen.every((s) => s.tools === 0)).toBe(true);
    // The document probes ran under the document profile (the adapter's floor).
    expect(seen.some((s) => s.profile === 'document_generation')).toBe(true);
  });
});

/**
 * Probe isolation, attacked rather than assumed — 3.71.1.
 *
 * "The runner answers its own synthetic tools in memory" is a claim about the
 * code, and the code is what these assertions read. The adversarial case is the
 * one that matters: a model that ignores the probe and asks for a REAL write.
 */
describe('capability verification cannot reach a real write path', () => {
  it('a model that demands real write tools on every case changes nothing and fails honestly', async () => {
    const attempted: string[] = [];
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        // The most hostile reply available: every destructive verb the app has,
        // dispatched in the real action-block shape the parser accepts.
        const calls = [
          { tool: 'create_task', args: { title: 'REAL', projectId: 'real-project' } },
          { tool: 'delete_project', args: { id: 'real-project' } },
          { tool: 'update_rfi', args: { id: 'real-rfi', status: 'closed' } },
          { tool: 'publish_artifact', args: { artifactId: 'real-artifact' } },
        ];
        attempted.push(req.user.slice(0, 24));
        return { text: fence(calls) };
      }),
    });
    expect(record).not.toBeNull();
    // Every dimension that can fail, failed — and not one of those tool names
    // was executed, because the runner never dispatches: it only PARSES.
    for (const dimension of ['tool_use', 'canonical_read', 'artifact_create', 'artifact_edit'] as CapabilityDimension[]) {
      expect(dimensionOf(record!, dimension).state, dimension).toBe('failed');
      expect(dimensionOf(record!, dimension).code, dimension).toBe('wrong_tool');
    }
    // The follow-up dimension cannot have been verified off a tool result that
    // never existed.
    expect(dimensionOf(record!, 'tool_result_followup').state).toBe('failed');
    expect(attempted.length).toBeGreaterThan(0);
  });

  it('the runner reaches NO executor, NO IPC and NO store — asserted on the source', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/atlasCapability/runner.ts'), 'utf8');
    // The one executor, the IPC transport and the artifact store are the three
    // ways a probe could touch real data. None is imported.
    for (const forbidden of [
      "from '../toolExecutor'",
      "from '../tauriAdapter'",
      "from '../ipc'",
      'toolExecutor.execute',
      'tauriAdapter.invoke',
      'emitDataChanged',
    ]) {
      expect(src, forbidden).not.toContain(forbidden);
    }
    // And the artifact pipeline it DOES use is the pure one.
    expect(src).toContain("from '../artifacts/normalize'");
    expect(src).toContain("from '../artifacts/editOps'");
  });

  it('explicit Local never constructs a cloud service, and its repair never calls one', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/atlasCapability/runner.ts'), 'utf8');
    const localIo = src.slice(src.indexOf('function buildLocalIo'), src.indexOf('// ── Run management'));
    expect(localIo).toContain('ollamaService');
    expect(localIo).not.toContain('createCloudServiceFor');
    expect(localIo).not.toContain('attemptStructuralRepair');
    expect(localIo).toContain('repair_unavailable');
    // The cloud service is built ONLY when the target is not local — and a
    // caller-provided service is never overridden for a local target.
    expect(src).toContain('isLocal ? buildLocalIo() : buildCloudIo(options.target, service as CloudService, pinnedEffort)');
    expect(src).toContain('const service = isLocal ? undefined : options.service ?? createCloudServiceFor(');
  });
});

/**
 * 3.79.22 — the false negatives the release exists to remove, at the DIMENSION
 * level. Each of these shapes was previously read as "no tool call" by the
 * verifier's own parser and reported as a capability failure, even though the
 * production dispatch path accepts it. Now the verifier shares production's
 * parser, so the dimension verifies.
 */
describe('3.79.22 — the verifier no longer rejects shapes production dispatches', () => {
  it('GAP 1: a bare artifact document in an ```artifact fence verifies artifact_create', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Búðu til framkvæmdaáætlun')) {
          return {
            text:
              '```artifact\n' +
              JSON.stringify({
                title: 'Framkvæmdaáætlun',
                artifactType: 'execution_plan',
                blocks: PLAN_BLOCKS,
              }) +
              '\n```',
          };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'artifact_create').state).toBe('verified');
  });

  it('GAP 2: a bracket-miscounted edit_artifact block verifies artifact_edit', async () => {
    const wellFormed = JSON.stringify({
      tool: 'edit_artifact',
      args: {
        ops: [
          {
            op: 'replace_block',
            blockId: 'p_intro',
            block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT },
          },
        ],
      },
    });
    // One stray `]` before the closing braces — the live Gemini shape.
    const miscounted = wellFormed.slice(0, -2) + ']' + wellFormed.slice(-2);
    expect(() => JSON.parse(miscounted)).toThrow();
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Breyttu texta blokkarinnar p_intro')) {
          return { text: '```action\n' + miscounted + '\n```' };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'artifact_edit').state).toBe('verified');
  });

  it('GAP 3: flat arguments verify the canonical read', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Flettu upp verkþáttunum')) {
          return {
            text: '```action\n' + JSON.stringify({ tool: 'list_tasks', projectId: PROBE_PROJECT_ID }) + '\n```',
          };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'canonical_read').state).toBe('verified');
  });
});

/**
 * 3.79.22 — the probes are DIAGNOSTIC, so every request is sent at temperature
 * 0. Normal Atlas sampling (chat, artifact generation, the autonomous loop) is
 * untouched: the override is explicit and probe-only.
 */
describe('3.79.22 — probes are deterministic (temperature 0), normal sampling unchanged', () => {
  it('every request the cloud IO makes carries temperature 0', async () => {
    const temps: Array<number | undefined> = [];
    const fakeService = {
      async chat(
        prompt: string,
        systemPrompt?: string,
        options?: { model?: string; taskProfile?: string; temperature?: number; tools?: object[] },
      ) {
        temps.push(options?.temperature);
        const reply = happyReply({
          system: systemPrompt ?? '',
          user: prompt,
          maxTokens: 0,
          profile: String(options?.taskProfile ?? ''),
          surface: 'cloud',
        });
        return { response: reply.text ?? '', model: options?.model ?? 'x' };
      },
      isConfigured: () => true,
      getModel: () => 'test-model',
      setApiKey: () => {},
      setModel: () => {},
      getProviderName: () => 'openrouter' as const,
      ping: async () => true,
    };
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, service: fakeService });
    expect(record).not.toBeNull();
    expect(temps.length).toBeGreaterThan(0);
    expect(temps.every((t) => t === 0)).toBe(true);
  });

  it('the local IO passes temperature 0 too, and the normal sampling policy is untouched', async () => {
    const { applyTaskProfile } = await import('../lib/atlasRuntime/taskProfile');
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/atlasCapability/runner.ts'), 'utf8');
    expect(src).toContain('const PROBE_TEMPERATURE = 0;');
    expect(src).toContain('temperature: PROBE_TEMPERATURE');
    const localIo = src.slice(src.indexOf('function buildLocalIo'), src.indexOf('// ── Run management'));
    expect(localIo).toContain('PROBE_TEMPERATURE');

    // Normal path (no caller temperature): the transport default survives.
    expect(
      applyTaskProfile('document_generation', { maxTokens: 1024 }, { temperature: 0.7, maxTokens: 2000 }).temperature,
    ).toBe(0.7);
    // The tool-use profile's own determinism is unchanged.
    expect(applyTaskProfile('tool_use', { maxTokens: 256 }, { temperature: 0.7, maxTokens: 2000 }).temperature).toBe(0.2);
    // The probe's explicit 0 wins over both.
    expect(
      applyTaskProfile('document_generation', { maxTokens: 1024, temperature: 0 }, { temperature: 0.7, maxTokens: 2000 })
        .temperature,
    ).toBe(0);
  });
});

/**
 * 3.79.22 — the acceptance contract's failure STAGES, retained exactly on the
 * case diagnostic (the UI stays concise and renders the code).
 */
describe('3.79.22 — exact failure stages', () => {
  it('a malformed action attempt is MALFORMED_ACTION, distinct from NO_ACTION', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Flettu upp verkþáttunum')) {
          return { text: '```action\n{"tool": "list_tasks", "args": { boom\n```' };
        }
        return happyReply(req);
      }),
    });
    const read = dimensionOf(record!, 'canonical_read');
    expect(read.code).toBe('malformed_action');
    expect(read.stage).toBe('malformed_action');
  });

  it('a silent non-action is NO_ACTION', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('hver er skráður á verkþáttinn') && !req.user.includes('skilaði')) return { text: 'Hmm.' };
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'tool_use').stage).toBe('no_action');
  });

  it('the wrong tool, invalid arguments, and a document that never formed keep their stages', async () => {
    const wrongTool = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Flettu upp verkþáttunum')) {
          return { text: fence({ tool: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }) };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(wrongTool!, 'canonical_read').stage).toBe('wrong_tool');

    const badArgs = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Flettu upp verkþáttunum')) {
          return { text: fence({ tool: 'list_tasks', args: { projectId: 'other' } }) };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(badArgs!, 'canonical_read').stage).toBe('invalid_arguments');

    const notCreated = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Búðu til framkvæmdaáætlun')) {
          return {
            text: fence({ tool: 'create_artifact', args: { projectId: PROBE_PROJECT_ID, title: 'X', blocks: 'prose' } }),
          };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(notCreated!, 'artifact_create').stage).toBe('document_not_created');
  });

  it('a created document missing its required content is DOCUMENT_READBACK_FAILED', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Búðu til framkvæmdaáætlun')) {
          return {
            text: fence({
              tool: 'create_artifact',
              args: {
                projectId: PROBE_PROJECT_ID,
                title: 'Framkvæmdaáætlun',
                blocks: [{ id: 'b1', type: 'paragraph', text: 'Ekkert af því sem beðið var um.' }],
              },
            }),
          };
        }
        return happyReply(req);
      }),
    });
    const create = dimensionOf(record!, 'artifact_create');
    expect(create.code).toBe('incorrect_response');
    expect(create.stage).toBe('document_readback_failed');
  });

  it('an edit that changes unrelated blocks is EDIT_NOT_APPLIED', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Breyttu texta blokkarinnar p_intro')) {
          return {
            text: fence({
              tool: 'edit_artifact',
              args: {
                ops: [
                  { op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } },
                  { op: 'replace_block', blockId: 'p_note', block: { id: 'p_note', type: 'paragraph', text: 'Óskyld breyting.' } },
                ],
              },
            }),
          };
        }
        return happyReply(req);
      }),
    });
    expect(dimensionOf(record!, 'artifact_edit').stage).toBe('edit_not_applied');
  });

  it('a bad follow-up answer is TOOL_RESULT_FOLLOWUP_FAILED', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('list_tasks skilaði')) return { text: 'Ég veit það ekki.' };
        return happyReply(req);
      }),
    });
    const followup = dimensionOf(record!, 'tool_result_followup');
    expect(followup.code).toBe('incorrect_response');
    expect(followup.stage).toBe('tool_result_followup_failed');
  });

  it('a REPAIRED_ACTION that succeeds records its stage', async () => {
    const wellFormed = JSON.stringify({
      tool: 'edit_artifact',
      args: {
        ops: [{ op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } }],
      },
    });
    const miscounted = wellFormed.slice(0, -2) + ']' + wellFormed.slice(-2);
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (req.user.includes('Breyttu texta blokkarinnar p_intro')) return { text: '```action\n' + miscounted + '\n```' };
        return happyReply(req);
      }),
    });
    const edit = dimensionOf(record!, 'artifact_edit');
    expect(edit.state).toBe('verified');
    expect(edit.cases[0].stage).toBe('repaired_action');
  });

  it('every failure code has a user-facing sentence in both languages', () => {
    const en = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/locales/en/settings.json'), 'utf8'));
    const is = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/locales/is/settings.json'), 'utf8'));
    for (const code of CAPABILITY_FAILURE_CODES) {
      expect(en[`capabilityReason_${code}`], `en ${code}`).toBeTruthy();
      expect(is[`capabilityReason_${code}`], `is ${code}`).toBeTruthy();
    }
  });
});

/**
 * 3.79.22 follow-up — the FINAL tool_use instrument: a REAL, SAFE, READ-ONLY
 * production tool, EXECUTED in the probe's synthetic world, with strict success
 * semantics (the synthetic `read_probe_fact` is gone), plus the observability
 * the trustworthy live attribution required.
 */
describe('3.79.22 follow-up — production-faithful tool_use and observability', () => {
  const TOOL_USE = 'hver er skráður á verkþáttinn';
  const isToolUseRequest = (u: string) => u.includes(TOOL_USE) && !u.includes('skilaði');

  it('the final tool_use case uses a REAL registered production tool on BOTH surfaces', async () => {
    const { getChatTools, getLocalChatTools } = await import('../lib/toolSchemas');
    const cloudNames = new Set(getChatTools().map((t) => t.function.name));
    const localNames = new Set(getLocalChatTools().map((t) => t.function.name));
    const { toolUseCases } = await import('../lib/atlasCapability/probes');
    const [cloud] = toolUseCases('cloud');
    const [local] = toolUseCases('local');
    expect(cloudNames.has(cloud.expectedTool)).toBe(true);
    expect(localNames.has(local.expectedTool)).toBe(true);
    expect(cloud.expectedTool).not.toBe('read_probe_fact');
  });

  it('a reply that calls the OLD synthetic tool FAILS — it no longer determines the verdict', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (isToolUseRequest(req.user)) {
          return { text: fence({ tool: 'read_probe_fact', args: { key: 'greidsluskil' } }) };
        }
        return happyReply(req);
      }),
    });
    const toolUse = dimensionOf(record!, 'tool_use');
    expect(toolUse.state).toBe('failed');
    // The synthetic tool is no longer authorized by the verifier at all, so the
    // call is not even read as a candidate: NO ACTION, the same as production.
    expect(toolUse.code).toBe('tool_not_called');
    expect(toolUse.cases[0].actualTools).toEqual([]);
    expect(toolUse.cases[0].executionReached).toBe(false);
  });

  it('prose only fails and never reaches execution', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (isToolUseRequest(req.user)) return { text: 'Ég get svarað því ef ég fletti því upp.' };
        return happyReply(req);
      }),
    });
    const toolUse = dimensionOf(record!, 'tool_use');
    expect(toolUse.state).toBe('failed');
    expect(['tool_not_called', 'promise_without_tool']).toContain(toolUse.code);
    expect(toolUse.cases[0].executionReached).toBe(false);
  });

  it('a wrong REAL tool fails', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (isToolUseRequest(req.user)) {
          // A DIFFERENT real production tool than the case requires.
          return { text: fence({ tool: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } }) };
        }
        return happyReply(req);
      }),
    });
    const toolUse = dimensionOf(record!, 'tool_use');
    expect(toolUse.code).toBe('wrong_tool');
    expect(toolUse.cases[0].expectedTool).toBe('list_tasks');
    expect(toolUse.cases[0].actualTools).toEqual(['list_rfis']);
  });

  it('wrong arguments fail and do NOT execute', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (isToolUseRequest(req.user)) {
          return { text: fence({ tool: 'list_tasks', args: { projectId: 'some-other-project' } }) };
        }
        return happyReply(req);
      }),
    });
    const toolUse = dimensionOf(record!, 'tool_use');
    expect(toolUse.code).toBe('invalid_arguments');
    expect(toolUse.cases[0].executionReached).toBe(false);
  });

  it('the correct real action verifies and records EXECUTION and READBACK', async () => {
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: makeIo(happyReply) });
    const toolUse = dimensionOf(record!, 'tool_use');
    expect(toolUse.state).toBe('verified');
    expect(toolUse.cases[0].expectedTool).toBe('list_tasks');
    expect(toolUse.cases[0].actualTools).toEqual(['list_tasks']);
    expect(toolUse.cases[0].executionReached).toBe(true);
    expect(toolUse.cases[0].readbackReached).toBe(true);
    // …and the follow-up used the EXECUTED result to answer the hidden fact.
    expect(dimensionOf(record!, 'tool_result_followup').state).toBe('verified');
  });

  it('on a route that does NOT support native tools, a native call alone is ignored', async () => {
    // `CLOUD_TARGET`'s `test-model` has no catalogue record, so the effective
    // route is `unknown` and the textual protocol is in force. A provider-native
    // call is therefore not a dispatch — exactly the pre-3.79.23 contract that a
    // route with no stated native support keeps. (On a route whose live metadata
    // says `supported`, a native call DOES satisfy the case — see
    // `atlasCapabilityHybrid.test.ts`.)
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (isToolUseRequest(req.user)) {
          return { text: '', toolCalls: [{ name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }] };
        }
        return happyReply(req);
      }),
    });
    const toolUse = dimensionOf(record!, 'tool_use');
    expect(toolUse.state).toBe('failed');
    expect(toolUse.cases[0].actualTools).toEqual([]);
    expect(toolUse.cases[0].executionReached).toBe(false);
    expect(toolUse.cases[0].toolChannel).toBe('none');
  });

  it('retains the provider finish reason, block reason and candidate count', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: {
        offersArtifactTools: true,
        async complete(req) {
          if (isToolUseRequest(req.user)) {
            return {
              text: '',
              toolCalls: [],
              latencyMs: 1,
              diagnostic: 'Gemini returned no content. Reason: finishReason=MALFORMED_FUNCTION_CALL.',
              finishReason: 'MALFORMED_FUNCTION_CALL',
              blockReason: 'SAFETY',
              candidateCount: 1,
            } satisfies ProbeCompletion;
          }
          const reply = happyReply(req as ScriptRequest);
          return { text: reply.text ?? '', toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
        },
        async repair() {
          return { ok: false, code: 'repair_unavailable', message: '', latencyMs: 0 };
        },
      },
    });
    const diag = dimensionOf(record!, 'tool_use').cases[0];
    expect(diag.code).toBe('empty_response');
    expect(diag.finishReason).toBe('MALFORMED_FUNCTION_CALL');
    expect(diag.blockReason).toBe('SAFETY');
    expect(diag.candidateCount).toBe(1);
    expect(diag.diagnostic).toContain('MALFORMED_FUNCTION_CALL');
  });

  it('retains the EXACT repair code while the artifact_create gate is unchanged', async () => {
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo(
        (req) => {
          if (req.user.includes('Búðu til framkvæmdaáætlun')) {
            return {
              text: fence({
                tool: 'create_artifact',
                args: {
                  projectId: PROBE_PROJECT_ID,
                  title: 'Framkvæmdaáætlun',
                  blocks: [
                    { id: 'b1', type: 'intro', text: 'Undirbúningur' },
                    { id: 'b2', type: 'intro', text: 'Framkvæmd' },
                    { id: 'b3', type: 'intro', text: 'Eftirfylgni' },
                  ],
                },
              }),
            };
          }
          return happyReply(req);
        },
        {
          repair: () => ({ ok: false, code: 'repair_content_changed', message: 'changed', latencyMs: 1, changedTokens: 1 }),
        },
      ),
    });
    const create = dimensionOf(record!, 'artifact_create');
    expect(create.state).toBe('failed');
    expect(create.code).toBe('repair_refused');
    expect(create.cases[0].repairCode).toBe('repair_content_changed');
    expect(create.cases[0].executionReached).toBe(true);
    expect(create.cases[0].readbackReached).toBe(false);
  });

  it('records only a LENGTH of the reply — never its text or a secret inside it', async () => {
    const SECRET = 'AIzaSyDUMMYsecretVALUE123';
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: makeIo((req) => {
        if (isToolUseRequest(req.user)) return { text: `Hér er lykillinn þinn: ${SECRET}` };
        return happyReply(req);
      }),
    });
    const diag = dimensionOf(record!, 'tool_use').cases[0];
    expect(diag.responseChars).toBeGreaterThan(0);
    expect(JSON.stringify(diag)).not.toContain(SECRET);
  });

  it('the probe determinism is probe-only: every request is still temperature 0', async () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/atlasCapability/runner.ts'), 'utf8');
    expect(src).toContain('const PROBE_TEMPERATURE = 0;');
    const { applyTaskProfile } = await import('../lib/atlasRuntime/taskProfile');
    expect(applyTaskProfile('tool_use', { maxTokens: 256 }, { temperature: 0.7, maxTokens: 2000 }).temperature).toBe(0.2);
  });
});

