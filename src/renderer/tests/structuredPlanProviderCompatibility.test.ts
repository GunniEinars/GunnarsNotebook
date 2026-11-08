/**
 * Provider compatibility for structured task planning (2026-11-07, Stage C).
 *
 * ONE requirement, four transports: a plan turn must yield the SAME reviewable
 * proposal whether the provider answers with a native tool call, an ```action
 * block, or ONE explicitly delimited `atlas-plan-json` block. The structured
 * route is not provider-specific — it is the second way into the SAME
 * `propose_canonical_records` handler.
 *
 * Deterministic only: no provider is contacted here. The live DeepSeek Direct
 * run is recorded separately in
 * `docs/acceptance-evidence/2026-11-07-structured-planning-live/`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { encodeNativeToolCalls, getChatTools } from '../lib/toolSchemas';
import { normalizeNativeToolCalls, normalizeTextualToolCalls } from '../lib/atlasRuntime/toolProtocol';
import {
  PROPOSAL_PLAN_FENCE,
  parseStructuredProposal,
} from '../lib/atlasRuntime/proposalIntake';
import { validateTaskBatch } from '../lib/taskBatch';
import { createCloudServiceFor, setDeepSeekCredentials } from '../lib/cloudProviderFactory';
import { nativeToolCapabilityForRequest } from '../lib/cloudModelCatalog';
import { openRouterService } from '../lib/openRouterService';

const LIB = join(__dirname, '..', 'lib');
const controllerSource = () =>
  readFileSync(join(LIB, 'agentController.ts'), 'utf8');

const ARGS = {
  register: 'task',
  objective: 'Deliver the tendered scope',
  items: [
    { title: 'Obtain planning approval', assignee: 'Anna Jónsdóttir', dueDate: '2027-03-31', priority: 'high' },
    { title: 'Issue the tender documents', priority: 'high', dependsOn: [1] },
  ],
};

function fenced(body: unknown): string {
  return '```' + PROPOSAL_PLAN_FENCE + '\n' + JSON.stringify(body) + '\n```';
}

const PROPOSAL_SCHEMA = {
  type: 'function',
  function: { name: 'propose_canonical_records', parameters: { type: 'object', properties: {} } },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('three reply shapes converge on the ONE proposal handler', () => {
  it('a native tool call and a structured block carry the same plan args', () => {
    const sentinel = encodeNativeToolCalls([
      { id: 'call_plan', function: { name: 'propose_canonical_records', arguments: JSON.stringify(ARGS) } },
    ]);
    const native = normalizeNativeToolCalls(sentinel, (name) => name === 'propose_canonical_records');
    expect(native.calls).toHaveLength(1);
    expect(native.calls[0]).toMatchObject({
      name: 'propose_canonical_records',
      source: 'native',
      args: ARGS,
    });

    const structured = parseStructuredProposal(fenced(ARGS), 'task');
    expect(structured.ok).toBe(true);
    expect(structured.args).toEqual(ARGS);

    // The textual channel is the third shape, and it already existed.
    const textual = normalizeTextualToolCalls([
      { id: 't1', name: 'propose_canonical_records', args: ARGS },
    ]);
    expect(textual).toHaveLength(1);
    expect(textual[0].args).toEqual(ARGS);
  });

  it('the structured plan is a REVIEWABLE plan, not a write', () => {
    const structured = parseStructuredProposal(fenced(ARGS), 'task');
    expect(structured.ok).toBe(true);
    const review = validateTaskBatch(structured.args!.items, {
      projectId: 'project-1',
      mode: 'approved',
    });
    expect(review.items).toHaveLength(2);
    expect(review.items[1].dependencyIndexes).toEqual([0]);
  });

  it('the proposal schema the follow-up offers really exists', () => {
    const tool = getChatTools().find((t) => t.function?.name === 'propose_canonical_records');
    expect(tool).toBeTruthy();
  });
});

describe('DeepSeek Direct — the forced follow-up shape', () => {
  it('sends tool_choice=required with thinking disabled for that ONE request', async () => {
    setDeepSeekCredentials('sk-test', 'deepseek-flash');
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'plan' } }],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
            model: 'deepseek-flash',
          }),
        } as any;
      })
    );

    await createCloudServiceFor('deepseek').chat('plan the work', 'sys', {
      maxTokens: 2400,
      tools: [PROPOSAL_SCHEMA],
      toolChoice: 'required',
      disableReasoning: true,
    });

    const body = bodies[0];
    expect(body.tool_choice).toBe('required');
    expect(body.tools).toHaveLength(1);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.reasoning_effort).toBeUndefined();
    // No reasoning reserve: the visible allowance is the whole budget.
    expect(body.max_tokens).toBe(2400);
  });

  it('keeps tool_choice=auto for every ordinary request', async () => {
    setDeepSeekCredentials('sk-test', 'deepseek-flash');
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: 'ok' } }], model: 'deepseek-flash' }),
        } as any;
      })
    );
    await createCloudServiceFor('deepseek').chat('hello', undefined, { tools: [PROPOSAL_SCHEMA] });
    expect(bodies[0].tool_choice).toBe('auto');
  });
});

describe('OpenRouter — the same options, the provider-specific body', () => {
  it('carries tool_choice=required and emits no reasoning field when disabled', async () => {
    openRouterService.setApiKey('sk-or-test');
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return {
          ok: true,
          json: async () => ({
            model: 'z-ai/glm-5.3-flash',
            choices: [{ message: { content: 'plan' } }],
          }),
        } as any;
      })
    );

    await openRouterService.chat('plan the work', 'sys', {
      maxTokens: 2400,
      tools: [PROPOSAL_SCHEMA],
      toolChoice: 'required',
      disableReasoning: true,
    });

    expect(bodies[0].tool_choice).toBe('required');
    expect(bodies[0].reasoning).toBeUndefined();
  });
});

describe('Gemini Direct and Explicit Local use the same textual intake', () => {
  it('Gemini Direct is a TEXTUAL route in this app, so the fence is the fallback', () => {
    expect(nativeToolCapabilityForRequest('gemini', 'gemini-3.1-flash-lite')).toBe('unknown');
    // The same block a textual provider returns is accepted unchanged.
    expect(parseStructuredProposal(fenced(ARGS), 'task').ok).toBe(true);
  });

  it('the local reply passes through the SAME parser (no cloud reroute)', () => {
    const source = controllerSource();
    const local = source.indexOf('const followUpLocal = await ollamaService.executeChatRequest');
    const parse = source.indexOf("parseStructuredProposal(followUpContent, 'task')");
    expect(local).toBeGreaterThan(0);
    expect(parse).toBeGreaterThan(local);
    // The structured intake decision is made from the CAPABILITY, never the provider.
    expect(source).toContain("capability.proposalRegister === 'task'");
    expect(source).not.toMatch(/structuredTaskPlanEligible\s*=[^;]*useCloud/);
  });
});
