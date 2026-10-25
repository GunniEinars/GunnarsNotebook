/**
 * Offline JARVIS transport foundation — the guarantees, not the diagram.
 *
 * These tests drive the REAL engine, planner, worker and evidence validator. The
 * cloud and local transports are fake only at the HTTP boundary, which is where
 * a provider lives; everything above it (planning, budgets, parsing, evidence
 * verification, checkpointing) runs for real.
 */
import { describe, expect, it, vi } from 'vitest';
import { JarvisEngine } from '../lib/jarvis/engine';
import {
  buildJarvisPlan,
  digestUserMessage,
  instantiateSteps,
  isExplicitOfflineRequest,
  resolveRequestedWorkerRuntime,
  validateJarvisPlan,
} from '../lib/jarvis/plan';
import { parseJarvisRuns, recoverJarvisRunsOnBoot, serializeJarvisRuns } from '../lib/jarvis/store';
import { validateWorkerFindings } from '../lib/jarvis/worker';
import { composeLocalEvidenceSummary } from '../lib/jarvis/synthesis';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import {
  JarvisTransportError,
  createLocalWorkerTransport,
  type JarvisLocalIdentity,
  type JarvisTransportPreflight,
  type JarvisTransportRequest,
  type JarvisTransportResponse,
  type JarvisWorkerTransport,
} from '../lib/jarvis/transport';
import type { JarvisPlan, JarvisRun, JarvisSource } from '../lib/jarvis/types';
import type { CloudService } from '../lib/cloudProviderFactory';
import { AI_SETTINGS_DEFAULTS } from '../store/useAiSettingsStore';
import { AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED } from '../lib/playbooks/PlaybookEngine';

const DOC_ID = 'doc-1';
const DOC_TEXT = 'The wall requires reinforcement. The lift pit detail is unresolved.';
const EVIDENCE = 'The wall requires reinforcement.';

const SOURCE: JarvisSource = {
  id: DOC_ID,
  label: 'Document: synthetic site note',
  kind: 'document',
  text: DOC_TEXT,
};

function identity(overrides: Partial<JarvisLocalIdentity> = {}): JarvisLocalIdentity {
  return {
    endpoint: 'http://127.0.0.1:8080',
    loopback: true,
    reachable: true,
    modelLoaded: true,
    expectedModel: 'qwen3.5:4b',
    expectedModelFile: 'Qwen3.5-4B-Q4_K_M.gguf',
    expectedBuild: '10453',
    reportedModels: ['qwen3.5:4b'],
    modelPath: 'C:\\Users\\goe\\Llama.cpp\\models\\Qwen3.5-4B-Q4_K_M.gguf',
    buildInfo: 'b10453-3cb7ffb1a',
    modelIdentityVerified: true,
    buildVerified: true,
    ...overrides,
  };
}

function workerReply(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    summary: 'One fact was established.',
    findings: [
      {
        claim: 'The wall requires reinforcement.',
        evidence: [{ sourceId: DOC_ID, quote: EVIDENCE }],
        confidence: 0.9,
      },
    ],
    uncertainties: [],
    contradictions: [],
    ...overrides,
  });
}

interface LocalScript {
  content?: string;
  error?: JarvisTransportError;
  delayMs?: number;
}

class FakeLocalTransport implements JarvisWorkerTransport {
  readonly kind = 'local' as const;
  calls: JarvisTransportRequest[] = [];
  preflights = 0;
  preflightResult: JarvisTransportPreflight = { ok: true, identity: identity() };
  script: LocalScript[] = [];

  constructor(script: LocalScript[] = [{ content: workerReply() }]) {
    this.script = [...script];
  }

  async preflight(): Promise<JarvisTransportPreflight> {
    this.preflights += 1;
    return this.preflightResult;
  }

  describe() {
    return { runtime: 'local' as const, provider: 'local', model: 'qwen3.5:4b' };
  }

  async chat(request: JarvisTransportRequest): Promise<JarvisTransportResponse> {
    this.calls.push(request);
    const step = this.script.shift() ?? { content: workerReply() };
    if (step.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, step.delayMs);
        request.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new JarvisTransportError('cancelled', 'The local worker was cancelled.'));
          },
          { once: true }
        );
      });
    }
    if (request.signal?.aborted) {
      throw new JarvisTransportError('cancelled', 'The local worker was cancelled.');
    }
    if (step.error) throw step.error;
    return {
      content: step.content ?? workerReply(),
      provider: 'local',
      model: 'qwen3.5:4b',
      reportedModel: 'qwen3.5:4b',
      finishReason: 'stop',
      usage: { inputTokens: 120, outputTokens: 60 },
      latencyMs: 5,
      identity: identity(),
    };
  }
}

class FakeCloud implements CloudService {
  calls = 0;
  fail = false;

  async chat(_prompt: string, systemPrompt?: string): Promise<any> {
    this.calls += 1;
    if (this.fail) throw new Error('cloud failure');
    const synthesis = String(systemPrompt ?? '').includes('JARVIS parent synthesis');
    return {
      response: synthesis
        ? JSON.stringify({
            answer: 'The wall requires reinforcement. [id:doc-1]',
            contradictions: [],
            uncertainties: [],
            actions: [],
          })
        : workerReply(),
      model: 'fake-cloud',
      reportedModel: 'fake-cloud',
      finishReason: 'stop',
      usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
    };
  }

  async *streamChat(): AsyncGenerator<string, void, unknown> {
    yield '';
  }

  isConfigured(): boolean {
    return true;
  }

  getModel(): string {
    return 'fake-cloud';
  }

  setApiKey(): void {}

  setModel(): void {}

  getProviderName(): any {
    return 'openai-compatible';
  }

  async ping(): Promise<boolean> {
    return true;
  }
}

function makeEngine(options: {
  local?: FakeLocalTransport;
  cloud?: FakeCloud;
  cloudThrows?: boolean;
}) {
  const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === 'knowledgebase:getDocumentContent') return { content: DOC_TEXT };
    if (command === 'task:list' || command === 'rfi:list' || command === 'risk:list') return [];
    if (command === 'project:get') return { id: String(args.id ?? ''), name: 'Synthetic project' };
    if (command === 'project:getLinkedKnowledgeBases') return [{ id: 'kb-1', name: 'Synthetic notebook' }];
    if (command === 'knowledgebase:listDocuments') return [{ id: DOC_ID, name: 'synthetic site note' }];
    if (command === 'agent_approval_list') return [];
    return null;
  });
  const engine = new JarvisEngine({
    load: async () => [],
    persist: async () => true,
    invoke,
    cloud: () => {
      if (options.cloudThrows) throw new Error('cloud must never be consulted in offline mode');
      return options.cloud ?? new FakeCloud();
    },
    cloudAllowed: () => {
      if (options.cloudThrows) throw new Error('cloud policy must never be consulted in offline mode');
      return { ok: true };
    },
    ...(options.local ? { localTransport: () => options.local! } : {}),
    executeTool: (async (call: { name: string; args: Record<string, unknown> }) => {
      executed.push(call);
      return { content: 'applied', metadata: { applied: true, id: 'written' } };
    }) as any,
    listArtifacts: async () => [],
    getArtifact: async () => null,
    listPublications: async () => [],
  });
  return { engine, executed, invoke };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('condition was not reached');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function startLocal(
  engine: JarvisEngine,
  overrides: Partial<Parameters<JarvisEngine['start']>[0]> = {},
  projectId = 'project-1'
) {
  const userMessage =
    (overrides.userMessage as string | undefined) ??
    (overrides.goal as string | undefined) ??
    'JARVIS offline: greindu skjalið og segðu mér hvað það segir.';
  return engine.start({
    userMessageTrusted: true,
    conversationId: 'synthetic-local-conversation',
    workerRuntime: 'local',
    sources: [{ id: DOC_ID }],
    projectId,
    ...overrides,
    userMessage,
    goal: userMessage,
  });
}

describe('offline JARVIS transport foundation', () => {
  it('keeps the cloud worker path unchanged and never touches the local transport', async () => {
    const local = new FakeLocalTransport();
    const cloud = new FakeCloud();
    const { engine, executed } = makeEngine({ local, cloud });

    const started = await engine.start({
      userMessageTrusted: true,
      userMessage: 'JARVIS: greindu skjalið í þremur hlutum.',
      goal: 'JARVIS: greindu skjalið í þremur hlutum.',
      conversationId: 'cloud-conversation',
      projectId: 'project-1',
      sources: [{ id: DOC_ID }],
    });

    await waitFor(() => engine.get(started.runId)?.status === 'completed');
    const run = engine.get(started.runId)!;
    expect(cloud.calls).toBeGreaterThan(0);
    expect(local.calls).toHaveLength(0);
    expect(local.preflights).toBe(0);
    expect(run.workerRuntime).toBeUndefined();
    expect(run.findings).toHaveLength(1);
    expect(run.steps.a1.provider).toBe('openai-compatible');
    expect(run.steps.a1.stages?.transport.ok).toBe(true);
    expect(executed).toHaveLength(0);
  });

  it('runs an explicitly selected local worker, composes the summary, and plans no action', async () => {
    const local = new FakeLocalTransport();
    const cloud = new FakeCloud();
    const { engine, executed } = makeEngine({ local, cloud });

    const started = await startLocal(
      engine,
      {
        // The words ask for a task; an offline run must still plan NO action.
        goal: 'JARVIS offline: greindu skjalið og búðu til verkefni.',
      },
      'project-1'
    );
    await waitFor(() => engine.get(started.runId)?.status === 'completed');
    const run = engine.get(started.runId)!;

    // One preflight at creation and one immediately before the worker.
    expect(local.preflights).toBe(2);
    expect(local.calls).toHaveLength(1);
    expect(cloud.calls).toBe(0);
    expect(run.workerRuntime).toBe('local');
    expect(run.plan.steps.filter((s) => s.kind === 'action')).toHaveLength(0);
    expect(run.status).toBe('completed');
    expect(run.steps.a1.runtime).toBe('local');
    expect(run.steps.a1.stages).toMatchObject({
      transport: {
        ok: true,
        identity: { endpoint: 'http://127.0.0.1:8080', modelIdentityVerified: true, buildVerified: true },
      },
      parse: { ok: true },
      evidence: { ok: true, acceptedFindings: 1 },
    });
    expect(run.synthesis?.provider).toBe('local');
    expect(run.synthesis?.answer).toContain('The wall requires reinforcement.');
    expect(run.synthesis?.answer).toMatch(/No action was executed|Engin aðgerð var framkvæmd/);
    expect(executed).toHaveLength(0);

    // The prompt the local model received was clipped and carried NO tools.
    expect(local.calls[0].user).toContain(DOC_ID);
    expect(local.calls[0].system).toContain('You have NO tools');
    expect(local.calls[0].maxTokens).toBeGreaterThan(0);
  });

  it('never falls back to cloud when the local runtime fails', async () => {
    const local = new FakeLocalTransport([
      { error: new JarvisTransportError('local_unavailable', 'The local runtime is unavailable.', identity({ reachable: false })) },
    ]);
    const cloud = new FakeCloud();
    const { engine, executed } = makeEngine({ local, cloud, cloudThrows: true });

    const started = await startLocal(engine);
    await waitFor(() => ['failed', 'completed'].includes(engine.get(started.runId)!.status));
    const run = engine.get(started.runId)!;

    expect(run.status).toBe('failed');
    expect(run.steps.a1.error).toContain('local runtime is unavailable');
    expect(run.steps.a1.stages?.transport.errorCode).toBe('local_unavailable');
    expect(cloud.calls).toBe(0);
    expect(executed).toHaveLength(0);
  });

  it('fails clearly before creating a run when the local runtime is unavailable', async () => {
    const local = new FakeLocalTransport();
    local.preflightResult = {
      ok: false,
      errorCode: 'local_unavailable',
      error: 'The configured local llama.cpp runtime did not answer.',
    };
    const cloud = new FakeCloud();
    const { engine } = makeEngine({ local, cloud, cloudThrows: true });

    await expect(startLocal(engine)).rejects.toThrow(/did not answer/);
    expect(local.calls).toHaveLength(0);
    expect(cloud.calls).toBe(0);
    expect(engine.list()).toHaveLength(0);
  });

  it('refuses a different model identity and never asks it to answer', async () => {
    const local = new FakeLocalTransport([
      {
        error: new JarvisTransportError(
          'local_identity_mismatch',
          'The server on the configured endpoint is not serving the expected model.',
          identity({ modelIdentityVerified: false, reportedModels: ['gemma-4-12b'] })
        ),
      },
    ]);
    const cloud = new FakeCloud();
    const { engine } = makeEngine({ local, cloud, cloudThrows: true });

    const started = await startLocal(engine);
    await waitFor(() => engine.get(started.runId)!.status === 'failed');
    const run = engine.get(started.runId)!;
    expect(run.steps.a1.error).toContain('not serving the expected model');
    expect(run.steps.a1.stages?.transport.errorCode).toBe('local_identity_mismatch');
    expect(cloud.calls).toBe(0);
  });

  it('reports a local timeout as a transport failure, not a finding', async () => {
    const local = new FakeLocalTransport([
      { error: new JarvisTransportError('local_timeout', 'The local worker did not answer within 1000 ms.') },
    ]);
    const cloud = new FakeCloud();
    const { engine } = makeEngine({ local, cloud, cloudThrows: true });

    const started = await startLocal(engine);
    await waitFor(() => engine.get(started.runId)!.status === 'failed');
    const run = engine.get(started.runId)!;
    expect(run.findings).toHaveLength(0);
    expect(run.steps.a1.stages?.transport.ok).toBe(false);
    expect(run.steps.a1.stages?.transport.errorCode).toBe('local_timeout');
    expect(cloud.calls).toBe(0);
  });

  it('cancels an in-flight local request and records nothing from it', async () => {
    const local = new FakeLocalTransport([{ delayMs: 2_000, content: workerReply() }]);
    const cloud = new FakeCloud();
    const { engine } = makeEngine({ local, cloud, cloudThrows: true });

    const started = await startLocal(engine);
    await waitFor(() => local.calls.length === 1);
    await engine.cancel(started.runId, 'cancelled by the test');
    await waitFor(() => ['cancelled', 'cancelling'].includes(engine.get(started.runId)!.status));
    await waitFor(() => engine.get(started.runId)!.status === 'cancelled');
    const run = engine.get(started.runId)!;
    expect(run.findings).toHaveLength(0);
    expect(run.status).toBe('cancelled');
    expect(local.calls).toHaveLength(1);
    expect(cloud.calls).toBe(0);
  });

  it('distinguishes transport success from parse success', async () => {
    const local = new FakeLocalTransport([{ content: 'not json at all' }]);
    const cloud = new FakeCloud();
    const { engine } = makeEngine({ local, cloud, cloudThrows: true });

    const started = await startLocal(engine);
    await waitFor(() => engine.get(started.runId)!.status === 'failed');
    const run = engine.get(started.runId)!;
    expect(run.steps.a1.stages?.transport.ok).toBe(true);
    expect(run.steps.a1.stages?.parse.ok).toBe(false);
    expect(run.steps.a1.error).toMatch(/JSON/i);
    expect(run.findings).toHaveLength(0);
  });

  it('rejects a nonexistent source reference', async () => {
    const local = new FakeLocalTransport([
      {
        content: workerReply({
          findings: [
            {
              claim: 'The wall requires reinforcement.',
              evidence: [{ sourceId: 'ghost-source', quote: EVIDENCE }],
              confidence: 0.9,
            },
          ],
        }),
      },
    ]);
    const cloud = new FakeCloud();
    const { engine } = makeEngine({ local, cloud, cloudThrows: true });

    const started = await startLocal(engine);
    await waitFor(() => engine.get(started.runId)!.status === 'failed');
    const run = engine.get(started.runId)!;
    expect(run.steps.a1.stages?.transport.ok).toBe(true);
    expect(run.steps.a1.stages?.parse.ok).toBe(true);
    expect(run.steps.a1.stages?.evidence.ok).toBe(false);
    expect(run.steps.a1.stages?.evidence.rejectedReferences).toBe(1);
    expect(run.findings).toHaveLength(0);
  });

  it('rejects a finding that asserts a completed change', async () => {
    const local = new FakeLocalTransport([
      {
        content: workerReply({
          findings: [
            {
              claim: 'Task created for the contractor.',
              evidence: [{ sourceId: DOC_ID, quote: EVIDENCE }],
              confidence: 0.9,
            },
          ],
        }),
      },
    ]);
    const cloud = new FakeCloud();
    const { engine } = makeEngine({ local, cloud, cloudThrows: true });

    const started = await startLocal(engine);
    await waitFor(() => engine.get(started.runId)!.status === 'failed');
    const run = engine.get(started.runId)!;
    expect(run.steps.a1.stages?.evidence.rejectedCompletionClaims).toBe(1);
    expect(run.steps.a1.error).toMatch(/completed change/i);
    expect(run.findings).toHaveLength(0);
  });

  it('does not confuse a source state description with a completion claim', () => {
    const reply = {
      summary: 'The register state.',
      findings: [
        {
          claim: 'The RFI is closed according to the register.',
          evidence: [{ sourceId: DOC_ID, quote: EVIDENCE }],
          confidence: 0.8,
        },
      ],
      uncertainties: [],
      contradictions: [],
    };
    const result = validateWorkerFindings(reply, { stepId: 'a1', sources: [SOURCE] });
    expect(result.ok).toBe(true);
    expect(result.rejectedCompletionClaims).toBe(0);
  });

  it('refuses cross-project evidence at validation time', () => {
    const reply = {
      summary: 'One fact.',
      findings: [
        {
          claim: 'The wall requires reinforcement.',
          evidence: [{ sourceId: 'foreign', quote: EVIDENCE }],
          confidence: 0.9,
        },
      ],
      uncertainties: [],
      contradictions: [],
    };
    const result = validateWorkerFindings(reply, {
      stepId: 'a1',
      sources: [{ id: 'foreign', label: 'Other project', kind: 'document', text: DOC_TEXT, projectId: 'other-project' }],
      projectId: 'this-project',
    });
    expect(result.ok).toBe(false);
    expect(result.rejectedReferences).toBe(1);
  });

  it('persists the runtime and stages across a checkpoint and keeps a restart honest', () => {
    const goal = 'JARVIS offline: greindu skjalið.';
    const plan: JarvisPlan = buildJarvisPlan({
      input: {
        userMessage: goal,
        goal,
        conversationId: 'restart',
        workerRuntime: 'local',
      },
      intent: classifyTurn(goal),
      sources: [SOURCE],
    });
    expect(validateJarvisPlan(plan).ok).toBe(true);
    const steps = instantiateSteps(plan);
    steps.a1 = {
      ...steps.a1,
      status: 'running',
      attempts: 1,
      runtime: 'local',
      stages: {
        transport: { ok: true, attempts: 1, latencyMs: 5, runtime: 'local' },
        parse: { ok: true, attempts: 1 },
        evidence: { ok: true, acceptedFindings: 1, rejectedReferences: 0, rejectedCompletionClaims: 0 },
      },
    };
    const run: JarvisRun = {
      id: 'jarvis_restart',
      version: 1,
      conversationId: 'restart',
      goal,
      createdAt: 1,
      updatedAt: 2,
      lastActivityAt: 2,
      status: 'running',
      workerRuntime: 'local',
      runtimeIntent: {
        requested: 'local',
        offlineRequested: true,
        userMessageDigest: digestUserMessage(goal),
        createdAt: 1,
      },
      plan,
      sources: [SOURCE],
      steps,
      findings: [],
      actions: [],
      usage: { requests: 1, inputTokens: 120, outputTokens: 60, estimatedCostUsd: 0 },
    };

    const parsed = parseJarvisRuns(serializeJarvisRuns([run]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].workerRuntime).toBe('local');
    expect(parsed[0].steps.a1.runtime).toBe('local');
    expect(parsed[0].steps.a1.stages?.transport.ok).toBe(true);

    const recovered = recoverJarvisRunsOnBoot(parsed);
    expect(recovered.runs[0].status).toBe('paused');
    expect(recovered.runs[0].pauseReason).toBe('application-restart');
    expect(recovered.runs[0].steps.a1.status).toBe('pending');
  });

  it('rejects a tampered offline plan that carries an action step', () => {
    const plan: JarvisPlan = buildJarvisPlan({
      input: {
        goal: 'JARVIS offline: greindu skjalið.',
        conversationId: 'tamper',
        workerRuntime: 'local',
      },
      intent: classifyTurn('JARVIS offline: greindu skjalið.'),
      sources: [SOURCE],
    });
    const tampered: JarvisPlan = {
      ...plan,
      steps: [
        ...plan.steps,
        {
          id: 'w1',
          kind: 'action',
          title: 'Create task',
          instruction: 'create',
          dependsOn: ['s1'],
          permittedTools: ['create_task'],
          maxAttempts: 1,
          timeoutMs: 1000,
          maxTokens: 0,
          evidenceRequirement: 'none',
          actionTool: 'create_task',
          actionArgs: { projectId: 'project-1', title: 'x' },
        },
      ],
    };
    const result = validateJarvisPlan(tampered);
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/action step/);
  });

  it('selects offline only from the user\'s own explicit words', () => {
    expect(isExplicitOfflineRequest('JARVIS offline: greindu skjalið')).toBe(true);
    expect(isExplicitOfflineRequest('JARVIS án nettengingar: greindu skjalið')).toBe(true);
    expect(isExplicitOfflineRequest('JARVIS local only, no cloud: analyse this')).toBe(true);
    expect(isExplicitOfflineRequest('JARVIS: greindu skjalið')).toBe(false);

    expect(resolveRequestedWorkerRuntime('JARVIS: greindu skjalið', 'local')).toMatchObject({
      error: expect.stringContaining('not requested by the user'),
    });
    expect(resolveRequestedWorkerRuntime('JARVIS offline: greindu skjalið', 'cloud')).toEqual({
      runtime: 'local',
    });
    expect(resolveRequestedWorkerRuntime('JARVIS: greindu skjalið', 'cloud')).toEqual({
      runtime: 'cloud',
    });
    expect(resolveRequestedWorkerRuntime('JARVIS: greindu skjalið', undefined)).toEqual({});
  });

  it('preserves the Phase A/B safety defaults', () => {
    expect(AI_SETTINGS_DEFAULTS.autonomousAgentEnabled).toBe(false);
    expect(AI_SETTINGS_DEFAULTS.inboxWatchEnabled).toBe(false);
    expect(AI_SETTINGS_DEFAULTS.calendarWatchEnabled).toBe(false);
    expect(AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED).toBe(true);
  });

  it('composes an offline summary without a model and without claiming a change', () => {
    const summary = composeLocalEvidenceSummary({
      findings: [
        {
          stepId: 'a1',
          summary: 'The wall requires reinforcement.',
          evidence: [{ sourceType: 'document', sourceId: DOC_ID, label: 'Synthetic site note', quote: EVIDENCE }],
          confidence: 0.9,
          contradictions: [],
        },
      ],
      sources: [SOURCE],
      language: 'en',
    });
    expect(summary.provider).toBe('local');
    expect(summary.answer).toContain(EVIDENCE);
    expect(summary.answer).toContain('No action was executed');
    expect(summary.verifiedEvidence).toBe(1);
  });
});

describe('local prerequisites mapping (v3.79.37)', () => {
  const pinned = 'C:\\Users\\goe\\Llama.cpp\\models\\Qwen3.5-4B-Q4_K_M.gguf';

  it('carries the machine-specific path and states the free-memory probe limit', async () => {
    const transport = createLocalWorkerTransport({
      invoke: async () => ({
        ok: true,
        identity: {
          ...identity(),
          prerequisites: {
            modelPath: pinned,
            modelFilePresent: true,
            modelFileBytes: 2_500_000_000,
            expectedBuild: '10453',
            workerTimeoutMs: 300_000,
            freeMemoryProbe: 'unavailable',
            guidance: ['pinned path', 'qualified build', 'no RAM guarantee'],
          },
        },
      }),
    });

    const preflight = await transport.preflight!();
    expect(preflight.ok).toBe(true);
    expect(preflight.identity?.prerequisites?.modelPath).toBe(pinned);
    expect(preflight.identity?.prerequisites?.modelFilePresent).toBe(true);
    expect(preflight.identity?.prerequisites?.workerTimeoutMs).toBe(300_000);
    expect(preflight.identity?.prerequisites?.freeMemoryProbe).toBe('unavailable');
    expect(preflight.identity?.prerequisites?.guidance.length).toBeGreaterThanOrEqual(3);
  });

  it('never turns the advisory prerequisite block into a refusal', async () => {
    const transport = createLocalWorkerTransport({
      invoke: async () => ({
        ok: true,
        identity: {
          ...identity(),
          prerequisites: {
            modelPath: pinned,
            modelFilePresent: false,
            modelFileBytes: null,
            expectedBuild: '10453',
            workerTimeoutMs: 300_000,
            freeMemoryProbe: 'unavailable',
            guidance: [],
          },
        },
      }),
    });

    // Presence is a FACT, not a gate: the server identity still decides.
    const preflight = await transport.preflight!();
    expect(preflight.ok).toBe(true);
    expect(preflight.identity?.prerequisites?.modelFilePresent).toBe(false);
  });
});
