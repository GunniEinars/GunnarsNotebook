/**
 * JARVIS worker structured-output reliability (v3.79.35).
 *
 * The live DeepSeek Direct acceptance produced ONE reliability defect: a pure
 * extraction worker spent 1,533 of its 2,624 completion tokens on reasoning and
 * was cut off mid-JSON, and only the bounded second attempt parsed. These tests
 * pin the correction at the three layers that matter:
 *
 *   1. the task-aware reasoning policy (extraction off where supported, analysis
 *      keeps its band, synthesis unchanged);
 *   2. the worker's visible budget + truncation classification + bounded retry;
 *   3. the transport's honest reporting (`finishReason`, reasoning tokens).
 *
 * Evidence validation, the two-attempt cap and provider isolation are asserted
 * here too, because a reliability fix must not buy JSON completeness by
 * loosening what a finding is allowed to cite.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WORKER_VISIBLE_TOKEN_CEILING,
  WORKER_VISIBLE_TOKEN_FLOOR,
  extractJsonObjectDetailed,
  nextTruncationBudget,
  parseWorkerReply,
  runAnalysisWorker,
  workerModeForStep,
  workerReasoningSignals,
  workerVisibleBudget,
} from '../lib/jarvis/worker';
import type { JarvisSource } from '../lib/jarvis/types';
import type { CloudService } from '../lib/cloudProviderFactory';
import {
  DEFAULT_REASONING_SETTINGS,
  classForSignals,
} from '../lib/atlasReasoning/bands';
import {
  describeReasoningCapability,
  type ReasoningCapability,
} from '../lib/atlasReasoning/capability';
import {
  __resetReasoningDeps,
  __setReasoningDeps,
  resolveReasoningEffort,
} from '../lib/atlasReasoning/policy';
import { createCloudServiceFor } from '../lib/cloudProviderFactory';
import { buildJarvisPlan, instantiateSteps } from '../lib/jarvis/plan';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const SOURCE: JarvisSource = {
  id: 'doc-1',
  label: 'Document: Fundargerð 03',
  kind: 'document',
  text: 'Steypa kjallaraveggja hefst 3. nóvember 2026. RFI-014 er enn ósvarað.',
};

const VALID_REPLY = JSON.stringify({
  summary: 'The meeting records a November start and an open RFI.',
  findings: [
    {
      claim: 'Casting of the basement walls begins on 3 November 2026.',
      evidence: [{ sourceId: 'doc-1', quote: 'Steypa kjallaraveggja hefst 3. nóvember 2026.' }],
      confidence: 0.9,
    },
  ],
  uncertainties: ['No completion date is stated.'],
  contradictions: [],
});

/** The reply the live acceptance saw: reasoning consumed the budget, JSON unclosed. */
const TRUNCATED_REPLY =
  '{"summary":"The meeting records a November start and an open RFI.","findings":[{"claim":"Casting of the basement walls begins on 3 November 2026.","evidence":[{"sourceId":"doc-1","quote":"Steypa kjallaraveggja hefst';

interface ScriptedReply {
  response: string;
  finishReason?: string;
  reasoningEffort?: string | null;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    reasoning_tokens?: number;
  };
}

class ScriptedCloud implements CloudService {
  calls: Array<{ prompt: string; options: any }> = [];
  private readonly script: Array<ScriptedReply | Error>;

  constructor(
    script: Array<ScriptedReply | Error>,
    private readonly provider: string = 'deepseek',
    private readonly model: string = 'deepseek-flash'
  ) {
    this.script = script;
  }

  async chat(prompt: string, _system?: string, options?: any): Promise<any> {
    this.calls.push({ prompt, options });
    const step = this.script[Math.min(this.calls.length - 1, this.script.length - 1)];
    if (step instanceof Error) throw step;
    return {
      response: step.response,
      model: this.model,
      ...(step.finishReason ? { finishReason: step.finishReason } : {}),
      ...(step.reasoningEffort !== undefined ? { reasoningEffort: step.reasoningEffort } : {}),
      usage: {
        prompt_tokens: 100,
        completion_tokens: 50,
        total_tokens: 150,
        ...(step.usage ?? {}),
      },
    };
  }

  async *streamChat(): AsyncGenerator<string, void, unknown> {
    yield '';
  }
  isConfigured(): boolean {
    return true;
  }
  getModel(): string {
    return this.model;
  }
  setApiKey(): void {}
  setModel(): void {}
  getProviderName(): any {
    return this.provider;
  }
  async ping(): Promise<boolean> {
    return true;
  }
}

const DEEPSEEK_PROFILE = {
  mandatory: false,
  defaultEnabled: true,
  supportedEfforts: ['none', 'low', 'high', 'max'],
  defaultEffort: 'high',
};

const DEEPSEEK_CAPABILITY: ReasoningCapability = describeReasoningCapability({
  provider: 'deepseek',
  profile: DEEPSEEK_PROFILE,
});

function run(script: Array<ScriptedReply | Error>, overrides: Record<string, unknown> = {}) {
  const cloud = new ScriptedCloud(script);
  return {
    cloud,
    promise: runAnalysisWorker({
      stepId: 'a1',
      goal: 'Compare these documents',
      instruction: 'Extract the facts from the supplied source.',
      sources: [SOURCE],
      cloud,
      maxTokens: WORKER_VISIBLE_TOKEN_FLOOR,
      ...overrides,
    }),
  };
}

function effortFor(mode: 'extraction' | 'analysis'): string | null {
  const signals = workerReasoningSignals(mode);
  const taskClass = classForSignals(signals);
  return resolveReasoningEffort({
    capability: DEEPSEEK_CAPABILITY,
    settings: DEFAULT_REASONING_SETTINGS,
    taskClass,
  }).effort;
}

afterEach(() => {
  __resetReasoningDeps();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ── 1. The task-aware reasoning policy ──────────────────────────────────────

describe('worker reasoning policy', () => {
  it('asks for thinking OFF on pure extraction and KEEPS it for analysis', () => {
    // DeepSeek Direct can switch thinking off, and `none` is its lowest level.
    expect(effortFor('extraction')).toBe('none');
    expect(effortFor('analysis')).toBe('low');
    expect(workerReasoningSignals('extraction')).toMatchObject({ taskProfile: 'tool_use', readOnly: true });
    expect(workerReasoningSignals('analysis')).toEqual({ taskProfile: 'tool_use' });
  });

  it('preserves the parent synthesis profile (structured work, not extraction)', () => {
    // `synthesis.ts` deliberately sends `task_profile: 'tool_use'` with no
    // read-only flag; its band must remain the structured-work level.
    const synthesisClass = classForSignals({ taskProfile: 'tool_use' });
    expect(synthesisClass).toBe('tool_workflow');
    expect(
      resolveReasoningEffort({
        capability: DEEPSEEK_CAPABILITY,
        settings: DEFAULT_REASONING_SETTINGS,
        taskClass: synthesisClass,
      }).effort
    ).toBe('low');
  });

  it('does not require a reasoning control: an unsupported route resolves no effort', () => {
    const gemini = describeReasoningCapability({ provider: 'gemini', profile: null });
    expect(
      resolveReasoningEffort({
        capability: gemini,
        settings: DEFAULT_REASONING_SETTINGS,
        taskClass: classForSignals(workerReasoningSignals('extraction')),
      }).effort
    ).toBeNull();
  });

  it('assigns a mode to an older stored step without one', () => {
    expect(workerModeForStep({ sourceId: 'doc-1' })).toBe('extraction');
    expect(workerModeForStep({})).toBe('analysis');
    expect(workerModeForStep({ sourceId: 'doc-1', workerMode: 'analysis' })).toBe('analysis');
  });

  it('the planner writes the mode: document sources extract, register work analyses', () => {
    const goal = 'JARVIS: analyze three documents in parallel';
    const plan = buildJarvisPlan({
      input: { goal, conversationId: 'c' },
      intent: classifyTurn(goal),
      sources: [
        { id: 'doc-1', label: 'Document 1', kind: 'document', text: 'a' },
        { id: 'doc-2', label: 'Document 2', kind: 'document', text: 'b' },
      ],
    });
    const analyses = plan.steps.filter((s) => s.kind === 'analysis');
    expect(analyses.map((s) => s.workerMode)).toEqual(['extraction', 'extraction']);
    // The mode survives materialisation into run state.
    const steps = instantiateSteps(plan);
    expect(steps.a1.workerMode).toBe('extraction');

    const registerGoal = 'JARVIS: analyze the tasks and risks';
    const registerPlan = buildJarvisPlan({
      input: { goal: registerGoal, conversationId: 'c' },
      intent: classifyTurn(registerGoal),
    });
    expect(
      registerPlan.steps.filter((s) => s.kind === 'analysis').every((s) => s.workerMode === 'analysis')
    ).toBe(true);
  });
});

// ── 2. Visible budget and truncation classification ─────────────────────────

describe('worker visible output budget', () => {
  it('keeps the visible floor, grows once on truncation, and is bounded', () => {
    expect(workerVisibleBudget(1600)).toBe(WORKER_VISIBLE_TOKEN_FLOOR);
    expect(workerVisibleBudget(undefined)).toBe(WORKER_VISIBLE_TOKEN_FLOOR);
    expect(workerVisibleBudget(99_999)).toBe(WORKER_VISIBLE_TOKEN_CEILING);
    expect(nextTruncationBudget(WORKER_VISIBLE_TOKEN_FLOOR)).toBe(3600);
    expect(nextTruncationBudget(3600)).toBe(WORKER_VISIBLE_TOKEN_CEILING);
    // At the ceiling there is nothing left to grow: the failure must be named.
    expect(nextTruncationBudget(WORKER_VISIBLE_TOKEN_CEILING)).toBe(WORKER_VISIBLE_TOKEN_CEILING);
  });

  it('distinguishes an unclosed object from no JSON and from malformed JSON', () => {
    expect(extractJsonObjectDetailed(TRUNCATED_REPLY)).toMatchObject({ ok: false, incomplete: true });
    expect(extractJsonObjectDetailed('no json here')).toMatchObject({ ok: false, incomplete: false });
    expect(extractJsonObjectDetailed('{"summary": bad}')).toMatchObject({ ok: false, incomplete: false });
    expect(parseWorkerReply(TRUNCATED_REPLY)).toMatchObject({ ok: false, incomplete: true });
  });
});

// ── 3. Truncated JSON, retry recovery, exhausted budgets ────────────────────

describe('worker truncation and retry recovery', () => {
  it('recognises a cut-off JSON reply, grows the visible budget once, and uses the retry', async () => {
    const { cloud, promise } = run([
      {
        response: TRUNCATED_REPLY,
        finishReason: 'length',
        reasoningEffort: 'none',
        usage: { completion_tokens: 2400, reasoning_tokens: 12 },
      },
      { response: VALID_REPLY, finishReason: 'stop', reasoningEffort: 'none', usage: { reasoning_tokens: 0 } },
    ]);
    const outcome = await promise;

    expect(outcome.ok).toBe(true);
    expect(outcome.attempts).toBe(2);
    expect(outcome.retries).toBe(1);
    expect(outcome.parseFailures).toBe(1);
    expect(outcome.truncatedAttempts).toBe(1);
    expect(outcome.reasoningMode).toBe('none');
    expect(outcome.usage.reasoningTokens).toBe(12);
    expect(outcome.findings).toHaveLength(1);
    // Evidence validation still ran on the retry and accepted only the source.
    expect(outcome.findings[0].evidence[0].sourceId).toBe('doc-1');

    expect(cloud.calls).toHaveLength(2);
    expect(cloud.calls[0].options.maxTokens).toBe(WORKER_VISIBLE_TOKEN_FLOOR);
    expect(cloud.calls[1].options.maxTokens).toBe(3600);
    expect(cloud.calls[1].prompt).toContain('Keep the reply compact');
    // The worker declares the SAME policy signals on both attempts — only the
    // visible allowance and the compact instruction change.
    expect(cloud.calls[1].options.reasoning).toEqual(workerReasoningSignals('extraction'));
  });

  it('treats an EMPTY reply at the output limit as truncation, not a plain empty answer', async () => {
    const { cloud, promise } = run([
      { response: '', finishReason: 'length', reasoningEffort: 'none' },
      { response: VALID_REPLY, finishReason: 'stop', reasoningEffort: 'none' },
    ]);
    const outcome = await promise;

    expect(outcome.ok).toBe(true);
    expect(outcome.truncatedAttempts).toBe(1);
    expect(outcome.parseFailures).toBe(1);
    expect(outcome.retries).toBe(1);
    expect(cloud.calls[1].options.maxTokens).toBe(3600);
    expect(cloud.calls[1].prompt).toContain('Keep the reply compact');
  });

  it('reports an exhausted budget truthfully instead of assuming a bigger number fixes JSON', async () => {    const { cloud, promise } = run(
      [
        { response: TRUNCATED_REPLY, finishReason: 'length', reasoningEffort: 'none' },
        { response: TRUNCATED_REPLY, finishReason: 'length', reasoningEffort: 'none' },
      ],
      { maxTokens: WORKER_VISIBLE_TOKEN_CEILING }
    );
    const outcome = await promise;

    expect(outcome.ok).toBe(false);
    expect(outcome.findings).toEqual([]);
    expect(outcome.attempts).toBe(2);
    expect(outcome.retries).toBe(1);
    expect(outcome.parseFailures).toBe(2);
    expect(outcome.truncatedAttempts).toBe(2);
    expect(outcome.error).toContain(`${WORKER_VISIBLE_TOKEN_CEILING}-token visible output limit`);
    expect(outcome.error).toContain('ceiling');
    // The bounded retry is the only request: no loop, no fourth attempt.
    expect(cloud.calls).toHaveLength(2);
    expect(cloud.calls[1].options.maxTokens).toBe(WORKER_VISIBLE_TOKEN_CEILING);
  });

  it('does not grow the budget for a closed-but-malformed reply', async () => {
    const { cloud, promise } = run([
      { response: '{"summary": bad}', finishReason: 'stop', reasoningEffort: 'none' },
      { response: VALID_REPLY, finishReason: 'stop', reasoningEffort: 'none' },
    ]);
    const outcome = await promise;

    expect(outcome.ok).toBe(true);
    expect(outcome.truncatedAttempts).toBe(0);
    expect(outcome.parseFailures).toBe(1);
    expect(cloud.calls[1].options.maxTokens).toBe(WORKER_VISIBLE_TOKEN_FLOOR);
    expect(cloud.calls[1].prompt).not.toContain('Keep the reply compact');
  });

  it('recovers from a provider failure without claiming truncation', async () => {
    const { cloud, promise } = run([new Error('HTTP 500 — upstream unavailable'), { response: VALID_REPLY }]);
    const outcome = await promise;

    expect(outcome.ok).toBe(true);
    expect(outcome.attempts).toBe(2);
    expect(outcome.retries).toBe(1);
    expect(outcome.parseFailures).toBe(0);
    expect(outcome.truncatedAttempts).toBe(0);
    expect(cloud.calls[1].options.maxTokens).toBe(WORKER_VISIBLE_TOKEN_FLOOR);
  });

  it('a no-control provider is honest and still validates evidence', async () => {
    // Gemini Direct exposes no effort control in this app. The worker declares
    // its signals, the TRANSPORT ignores them, and the outcome records `null`
    // rather than inventing a mode.
    const cloud = new ScriptedCloud(
      [{ response: VALID_REPLY, usage: { reasoning_tokens: undefined } }],
      'gemini',
      'gemini-3.1-flash-lite'
    );
    const outcome = await runAnalysisWorker({
      stepId: 'a1',
      goal: 'Compare these documents',
      instruction: 'Extract the facts.',
      sources: [SOURCE],
      cloud,
      maxTokens: WORKER_VISIBLE_TOKEN_FLOOR,
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.reasoningMode).toBeNull();
    expect(outcome.reasoningTokens).toBeNull();
    expect(outcome.usage.reasoningTokens).toBeUndefined();
    expect(cloud.calls[0].options.reasoning).toEqual(workerReasoningSignals('extraction'));
  });

  it('a retry still cannot smuggle an invented source into a finding', async () => {
    const invented = JSON.stringify({
      summary: 'invented',
      findings: [
        {
          claim: 'invented claim',
          evidence: [{ sourceId: 'not-supplied', quote: 'Steypa kjallaraveggja' }],
        },
      ],
      uncertainties: [],
      contradictions: [],
    });
    const { promise } = run([
      { response: invented, finishReason: 'stop', reasoningEffort: 'none' },
      { response: VALID_REPLY, finishReason: 'stop', reasoningEffort: 'none' },
    ]);
    const outcome = await promise;

    expect(outcome.ok).toBe(true);
    expect(outcome.retries).toBe(1);
    expect(outcome.findings).toHaveLength(1);
    expect(outcome.findings[0].evidence.map((e) => e.sourceId)).toEqual(['doc-1']);
  });
});

// ── 4. Transport reporting ──────────────────────────────────────────────────

describe('OpenAI-compatible transport reporting', () => {
  it('reports finishReason and lifts reasoning tokens out of completion_tokens', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          model: 'deepseek-flash',
          id: 'gen-1',
          choices: [{ message: { content: '{}' }, finish_reason: 'length' }],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 20,
            total_tokens: 30,
            completion_tokens_details: { reasoning_tokens: 15 },
          },
        }),
        text: async () => '',
      })) as unknown as typeof fetch
    );
    const { openAiStyleChat } = await import('../lib/openAiStyleCore');
    const response = await openAiStyleChat(
      { provider: 'deepseek', baseUrl: () => 'https://api.deepseek.com', apiKey: () => 'k', model: () => 'deepseek-flash' },
      'x',
      'sys',
      {}
    );
    expect(response.finishReason).toBe('length');
    expect(response.usage?.reasoning_tokens).toBe(15);
    expect(response.usage?.completion_tokens).toBe(20);
  });

  it('sends thinking DISABLED for extraction and ENABLED with the analysis band', async () => {
    __setReasoningDeps({
      profiles: async () => DEEPSEEK_PROFILE,
      settings: () => DEFAULT_REASONING_SETTINGS,
    });
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return {
          ok: true,
          json: async () => ({ model: 'deepseek-flash', choices: [{ message: { content: '{}' }, finish_reason: 'stop' }] }),
          text: async () => '',
        };
      }) as unknown as typeof fetch
    );
    const svc = createCloudServiceFor('deepseek');
    await svc.chat('x', 'sys', {
      maxTokens: WORKER_VISIBLE_TOKEN_FLOOR,
      taskProfile: 'tool_use',
      reasoning: workerReasoningSignals('extraction'),
    });
    await svc.chat('x', 'sys', {
      maxTokens: WORKER_VISIBLE_TOKEN_FLOOR,
      taskProfile: 'tool_use',
      reasoning: workerReasoningSignals('analysis'),
    });

    expect(bodies[0].thinking).toEqual({ type: 'disabled' });
    expect(bodies[0].reasoning_effort).toBeUndefined();
    // No reasoning reserve at `none`: the visible allowance is the budget.
    expect(bodies[0].max_tokens).toBe(WORKER_VISIBLE_TOKEN_FLOOR);

    expect(bodies[1].thinking).toEqual({ type: 'enabled' });
    expect(bodies[1].reasoning_effort).toBe('low');
    // Shared completion budget: the low band adds its documented reserve.
    expect(bodies[1].max_tokens).toBe(WORKER_VISIBLE_TOKEN_FLOOR + 1024);
  });
});
