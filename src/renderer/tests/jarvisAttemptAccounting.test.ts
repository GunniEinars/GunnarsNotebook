/**
 * Offline JARVIS pause/resume attempt accounting.
 *
 * The native acceptance caught a real budget defect: pausing during an active
 * local worker consumed one of the plan's three worker attempts, so a resumed
 * three-worker run could exhaust its ceiling before the final worker ran. These
 * tests drive the REAL engine, planner, worker and evidence validator with a
 * transport that can hold, release or fail a request at precise points.
 *
 * The invariants under test:
 *   • an actual provider request is never hidden or decremented;
 *   • a proven pre-send pause costs nothing;
 *   • a pause after dispatch consumes the bounded RECOVERY allowance, not the
 *     three-worker budget;
 *   • a completed worker is never repeated;
 *   • a late response is never committed;
 *   • recovery exhaustion fails before another request is sent;
 *   • checkpoints and restart recovery keep the ledger honest;
 *   • no cloud provider is consulted and no action is written.
 */
import { describe, expect, it, vi } from 'vitest';
import { JarvisEngine } from '../lib/jarvis/engine';
import { parseJarvisRuns, recoverJarvisRunsOnBoot, serializeJarvisRuns } from '../lib/jarvis/store';
import {
  JarvisTransportError,
  type JarvisLocalIdentity,
  type JarvisTransportPreflight,
  type JarvisTransportRequest,
  type JarvisTransportResponse,
  type JarvisWorkerTransport,
} from '../lib/jarvis/transport';
import type { JarvisRun } from '../lib/jarvis/types';

const SOURCE_IDS = ['doc-1', 'doc-2', 'doc-3'];
const SOURCE_TEXT = 'The wall requires reinforcement. The lift pit detail is unresolved.';
const EVIDENCE = 'The wall requires reinforcement.';

function identity(): JarvisLocalIdentity {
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
  };
}

function sourceIdFromPrompt(prompt: string): string {
  return /<SOURCE id="([^"]+)"/.exec(prompt)?.[1] ?? SOURCE_IDS[0];
}

function replyFor(prompt: string, claim = 'The wall requires reinforcement.'): JarvisTransportResponse {
  const id = sourceIdFromPrompt(prompt);
  return {
    content: JSON.stringify({
      summary: 'One verified fact.',
      findings: [
        {
          claim,
          evidence: [{ sourceId: id, quote: EVIDENCE }],
          confidence: 0.9,
        },
      ],
      uncertainties: [],
      contradictions: [],
    }),
    provider: 'local',
    model: 'qwen3.5:4b',
    reportedModel: 'qwen3.5:4b',
    finishReason: 'stop',
    dispatchState: 'response-received',
    usage: { inputTokens: 120, outputTokens: 60 },
    latencyMs: 5,
    identity: identity(),
  };
}

type Behavior =
  | { kind: 'reply'; claim?: string }
  | {
      kind: 'hold';
      /** Reject on the abort signal with a dispatched fact (a real in-flight request). */
      dispatched?: boolean;
    }
  | {
      kind: 'hold-after-completion';
      claim?: string;
    }
  | { kind: 'timeout' }
  | { kind: 'fail-before' };

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

class ScriptedLocalTransport implements JarvisWorkerTransport {
  readonly kind = 'local' as const;
  behaviors: Behavior[] = [];
  calls: JarvisTransportRequest[] = [];
  preflights = 0;
  holdPreflightOnCall = -1;
  private preflightGate: Deferred | null = null;
  private releaseHeld: Deferred | null = null;
  onHold?: (callIndex: number) => void;
  onReadyAfterCompletion?: (callIndex: number) => void;
  private lateResolvers: Array<() => void> = [];

  async preflight(): Promise<JarvisTransportPreflight> {
    this.preflights += 1;
    if (this.preflights === this.holdPreflightOnCall) {
      this.preflightGate = deferred();
      await this.preflightGate.promise;
    }
    return { ok: true, identity: identity() };
  }

  releasePreflight(): void {
    this.preflightGate?.resolve();
    this.preflightGate = null;
  }

  releaseHeldResponse(): void {
    this.releaseHeld?.resolve();
    this.releaseHeld = null;
  }

  describe() {
    return { runtime: 'local' as const, provider: 'local', model: 'qwen3.5:4b' };
  }

  async chat(request: JarvisTransportRequest): Promise<JarvisTransportResponse> {
    const index = this.calls.length;
    this.calls.push(request);
    const behavior = this.behaviors[index] ?? { kind: 'reply' };
    if (behavior.kind === 'fail-before') {
      throw new JarvisTransportError(
        'local_unavailable',
        'The configured local runtime refused the request before dispatch.',
        identity(),
        'not-dispatched'
      );
    }
    if (behavior.kind === 'timeout') {
      throw new JarvisTransportError(
        'local_timeout',
        'The local worker did not answer within the test deadline.',
        identity(),
        'dispatched'
      );
    }
    if (behavior.kind === 'hold') {
      this.onHold?.(index);
      await new Promise<never>((_, reject) => {
        const onAbort = () =>
          reject(
            new JarvisTransportError(
              'cancelled',
              'The local worker was cancelled.',
              identity(),
              behavior.dispatched === false ? 'not-dispatched' : 'dispatched'
            )
          );
        if (request.signal?.aborted) {
          onAbort();
          return;
        }
        request.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    if (behavior.kind === 'hold-after-completion') {
      // The provider has produced a response, but the engine has not committed
      // it yet. The caller pauses, then releases it: this is the narrow window
      // between provider completion and checkpoint commit.
      this.onReadyAfterCompletion?.(index);
      this.releaseHeld = deferred();
      await this.releaseHeld.promise;
      return replyFor(request.user, behavior.claim ?? 'The wall requires reinforcement.');
    }
    return replyFor(request.user, behavior.claim);
  }
}

function makeEngine(options: {
  local: ScriptedLocalTransport;
  persisted?: JarvisRun[][];
  initialRuns?: JarvisRun[];
  persistGate?: (runs: JarvisRun[]) => Promise<void> | undefined;
}) {
  const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
  const persisted = options.persisted ?? [];
  const engine = new JarvisEngine({
    load: async () =>
      options.initialRuns ? JSON.parse(JSON.stringify(options.initialRuns)) : [],
    persist: async (runs) => {
      const gate = options.persistGate?.(runs as JarvisRun[]);
      if (gate) await gate;
      persisted.push(JSON.parse(JSON.stringify(runs)));
      return true;
    },
    invoke: vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
      if (command === 'knowledgebase:getDocumentContent') {
        return { content: SOURCE_TEXT };
      }
      if (command === 'knowledgebase:listDocuments') {
        return SOURCE_IDS.map((id) => ({ id, name: `Synthetic ${id}` }));
      }
      if (command === 'project:getLinkedKnowledgeBases') {
        return [{ id: 'kb-1', name: 'Synthetic notebook' }];
      }
      if (command === 'task:list' || command === 'rfi:list' || command === 'risk:list') return [];
      if (command === 'project:get') return { id: String(args.id ?? ''), name: 'Synthetic project' };
      return null;
    }),
    cloud: () => {
      throw new Error('cloud must never be consulted in offline mode');
    },
    cloudAllowed: () => {
      throw new Error('cloud policy must never be consulted in offline mode');
    },
    localTransport: () => options.local,
    executeTool: (async (call: { name: string; args: Record<string, unknown> }) => {
      executed.push(call);
      return { content: 'applied', metadata: { applied: true } };
    }) as any,
    listArtifacts: async () => [],
    getArtifact: async () => null,
    listPublications: async () => [],
  });
  return { engine, executed, persisted };
}

async function waitFor(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('condition was not reached');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function startLocal(engine: JarvisEngine, sourceIds: string[] = SOURCE_IDS) {
  return engine.start({
    userMessageTrusted: true,
    conversationId: 'attempt-accounting',
    workerRuntime: 'local',
    projectId: 'project-1',
    sources: sourceIds.map((id) => ({ id })),
    userMessage: 'JARVIS offline: greindu skjölin.',
    goal: 'JARVIS offline: greindu skjölin.',
  });
}

function ledger(run: JarvisRun) {
  return run.usage.attemptLedger ?? [];
}

describe('offline JARVIS pause/resume attempt accounting', () => {
  it('1. pause before dispatch costs no provider attempt', async () => {
    const local = new ScriptedLocalTransport();
    local.holdPreflightOnCall = 2; // per-worker preflight (call 1 is start/resume)
    local.behaviors = [{ kind: 'reply' }, { kind: 'reply' }, { kind: 'reply' }];
    const { engine, executed } = makeEngine({ local });
    const started = await startLocal(engine);
    await waitFor(() => local.preflights === 2);

    await engine.pause(started.runId);
    local.releasePreflight();
    await waitFor(() => engine.get(started.runId)?.status === 'paused');

    const run = engine.get(started.runId)!;
    expect(run.usage.attempts).toBe(0);
    expect(run.usage.providerAttempts).toBe(0);
    expect(run.usage.workerBudgetAttempts).toBe(0);
    expect(run.usage.recoveryAttempts).toBe(0);
    expect(run.steps.a1.attempts).toBe(0);
    expect(local.calls).toHaveLength(0);
    expect(executed).toHaveLength(0);

    await engine.resume(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'completed');
    const completed = engine.get(started.runId)!;
    expect(completed.usage.providerAttempts).toBe(3);
    expect(completed.usage.recoveryAttempts).toBe(0);
    expect(completed.usage.workerBudgetAttempts).toBe(3);
  });

  it('1b. pause after reservation but before dispatch is recorded as an invocation, never a provider attempt', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'reply' }, { kind: 'reply' }, { kind: 'reply' }];
    let gateStarted = false;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const { engine } = makeEngine({
      local,
      persistGate: (runs) => {
        const pending = runs
          .flatMap((run) => run.usage.attemptLedger ?? [])
          .find((record) => record.disposition === 'pending');
        if (!pending || gateStarted) return undefined;
        gateStarted = true;
        return gate;
      },
    });
    const started = await startLocal(engine);
    await waitFor(() => gateStarted);

    const pausePromise = engine.pause(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'paused');
    releaseGate();
    await pausePromise;
    const paused = engine.get(started.runId)!;
    expect(paused.usage.attempts).toBe(1); // the invocation is recorded
    expect(paused.usage.providerAttempts).toBe(0); // but nothing was sent
    expect(paused.usage.workerBudgetAttempts).toBe(0);
    expect(paused.usage.recoveryAttempts).toBe(0);
    expect(paused.usage.preDispatchCancellations).toBe(1);
    expect(paused.steps.a1.attempts).toBe(1);
    expect(ledger(paused)[0]).toMatchObject({
      disposition: 'paused-before-dispatch',
      dispatched: false,
      charge: 'none',
    });
    expect(local.calls).toHaveLength(0);

    await engine.resume(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'completed');
    const completed = engine.get(started.runId)!;
    expect(completed.usage.providerAttempts).toBe(3);
    expect(completed.usage.workerBudgetAttempts).toBe(3);
    expect(completed.usage.recoveryAttempts).toBe(0);
    expect(completed.steps.a1.attempts).toBe(2);
  });

  it('2. pause during inference records one real attempt and one recovery, and completes on resume', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'hold' }, { kind: 'reply' }, { kind: 'reply' }, { kind: 'reply' }];
    const { engine, executed } = makeEngine({ local });
    const started = await startLocal(engine);
    await waitFor(() => local.calls.length === 1);

    await engine.pause(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'paused');
    const paused = engine.get(started.runId)!;
    expect(paused.usage.attempts).toBe(1);
    expect(paused.usage.providerAttempts).toBe(1);
    expect(paused.usage.workerBudgetAttempts).toBe(0);
    expect(paused.usage.recoveryAttempts).toBe(1);
    expect(paused.steps.a1.attempts).toBe(1);
    expect(ledger(paused)[0]).toMatchObject({
      disposition: 'paused-after-dispatch',
      dispatched: true,
      charge: 'recovery-allowance',
      committed: false,
    });
    expect(paused.findings).toHaveLength(0);
    expect(executed).toHaveLength(0);

    await engine.resume(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'completed');
    const completed = engine.get(started.runId)!;
    expect(completed.steps.a1.status).toBe('completed');
    expect(completed.steps.a2.status).toBe('completed');
    expect(completed.steps.a3.status).toBe('completed');
    expect(completed.steps.a1.attempts).toBe(2);
    expect(completed.usage.providerAttempts).toBe(4); // 1 paused + 3 completed
    expect(completed.usage.workerBudgetAttempts).toBe(3);
    expect(completed.usage.recoveryAttempts).toBe(1);
    expect(completed.usage.requests).toBe(3);
    expect(completed.findings).toHaveLength(3);
    expect(executed).toHaveLength(0);
  });

  it('3. pause after provider completion but before commit: usage is kept, the late response is not committed', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [
      { kind: 'hold-after-completion', claim: 'LATE RESPONSE MUST NOT BE COMMITTED.' },
      { kind: 'reply', claim: 'Committed retry claim.' },
      { kind: 'reply' },
      { kind: 'reply' },
    ];
    let ready = false;
    local.onReadyAfterCompletion = () => {
      ready = true;
    };
    const { engine } = makeEngine({ local });
    const started = await startLocal(engine);
    await waitFor(() => ready);

    await engine.pause(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'paused');
    local.releaseHeldResponse();
    await new Promise((resolve) => setTimeout(resolve, 30));

    const paused = engine.get(started.runId)!;
    expect(paused.usage.attempts).toBe(1);
    expect(paused.usage.providerAttempts).toBe(1);
    expect(paused.usage.workerBudgetAttempts).toBe(0);
    expect(paused.usage.recoveryAttempts).toBe(1);
    expect(paused.usage.requests).toBe(1); // the response really arrived
    expect(paused.steps.a1.usage?.inputTokens).toBe(120); // and its usage is kept
    expect(paused.findings).toHaveLength(0); // but nothing was committed
    expect(ledger(paused)[0]).toMatchObject({
      disposition: 'paused-after-dispatch',
      dispatched: true,
      usageMeasured: true,
      committed: false,
      charge: 'recovery-allowance',
    });

    await engine.resume(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'completed');
    const completed = engine.get(started.runId)!;
    expect(completed.findings.map((f) => f.summary)).not.toContain(
      'LATE RESPONSE MUST NOT BE COMMITTED.'
    );
    expect(completed.findings).toHaveLength(3);
    expect(completed.usage.providerAttempts).toBe(4);
    expect(completed.usage.recoveryAttempts).toBe(1);
  });

  it('4. pause/resume across a process restart keeps the ledger and does not repeat completed work', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'hold' }, { kind: 'reply' }, { kind: 'reply' }, { kind: 'reply' }];
    const persisted: JarvisRun[][] = [];
    const first = makeEngine({ local, persisted });
    const started = await startLocal(first.engine);
    await waitFor(() => local.calls.length === 1);

    // Capture the durable checkpoint written when the attempt was reserved.
    const snapshot = persisted[persisted.length - 1];
    expect(snapshot).toBeTruthy();
    const pending = snapshot[0].usage.attemptLedger?.find((r) => r.disposition === 'pending');
    expect(pending).toBeTruthy();
    expect(snapshot[0].usage.providerAttempts).toBe(0); // not charged before proof

    // Stop the first engine's request; the snapshot is the durable truth.
    await first.engine.cancel(started.runId);

    const secondLocal = new ScriptedLocalTransport();
    secondLocal.behaviors = [{ kind: 'reply' }, { kind: 'reply' }, { kind: 'reply' }];
    // Use the PRODUCTION restore path, not a raw JSON parse: normalizeRun
    // revalidation is where a paused local run's synthesis step is kept pending
    // for the resumed workers instead of being failed before they run.
    const second = makeEngine({
      local: secondLocal,
      initialRuns: parseJarvisRuns(serializeJarvisRuns(snapshot)),
    });
    await second.engine.ensureLoaded();
    const recovered = second.engine.get(started.runId)!;
    expect(recovered.status).toBe('paused');
    expect(recovered.pauseReason).toBe('application-restart');
    expect(
      Object.values(recovered.steps).find((step) => step.kind === 'synthesis')?.status
    ).toBe('pending');
    expect(recovered.usage.attempts).toBe(1);
    expect(recovered.usage.providerAttempts).toBe(1); // conservative: it may have been sent
    expect(recovered.usage.recoveryAttempts).toBe(1);
    expect(recovered.usage.workerBudgetAttempts).toBe(0);
    expect(recovered.steps.a1.attempts).toBe(1);
    expect(ledger(recovered)[0]).toMatchObject({
      disposition: 'restart-after-dispatch',
      dispatched: true,
      charge: 'recovery-allowance',
    });

    await second.engine.resume(started.runId);
    await waitFor(() => second.engine.get(started.runId)?.status === 'completed');
    const completed = second.engine.get(started.runId)!;
    expect(completed.steps.a1.attempts).toBe(2);
    expect(completed.usage.providerAttempts).toBe(4);
    expect(completed.usage.workerBudgetAttempts).toBe(3);
    expect(completed.usage.recoveryAttempts).toBe(1);
    expect(completed.findings).toHaveLength(3);
  });

  it('5. repeated pauses consume the bounded recovery allowance and then fail before another request', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'hold' }, { kind: 'hold' }, { kind: 'hold' }, { kind: 'reply' }];
    const { engine } = makeEngine({ local });
    const started = await startLocal(engine);

    for (let pauseIndex = 0; pauseIndex < 3; pauseIndex += 1) {
      await waitFor(() => local.calls.length === pauseIndex + 1);
      await engine.pause(started.runId);
      await waitFor(() => engine.get(started.runId)?.status === 'paused');
      if (pauseIndex < 2) {
        await engine.resume(started.runId);
        await waitFor(() => engine.get(started.runId)?.status === 'running');
      }
    }

    const exhausted = engine.get(started.runId)!;
    expect(exhausted.usage.providerAttempts).toBe(3);
    expect(exhausted.usage.recoveryAttempts).toBe(3);
    expect(exhausted.usage.workerBudgetAttempts).toBe(0);
    expect(ledger(exhausted).filter((r) => r.disposition === 'paused-after-dispatch')).toHaveLength(3);

    const resumed = await engine.resume(started.runId);
    expect(resumed).toBe(false);
    const failed = engine.get(started.runId)!;
    expect(failed.status).toBe('failed');
    expect(failed.error || '').toMatch(/recovery allowance/i);
    expect(local.calls).toHaveLength(3); // no fourth provider request
    expect(failed.usage.providerAttempts).toBe(3);
  });

  it('6. a true timeout is a real provider attempt and is not treated as a pause', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'timeout' }];
    const { engine } = makeEngine({ local });
    const started = await startLocal(engine, [SOURCE_IDS[0]]);
    await waitFor(() => ['failed', 'completed'].includes(engine.get(started.runId)!.status));
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('failed');
    expect(run.usage.attempts).toBe(1);
    expect(run.usage.providerAttempts).toBe(1);
    expect(run.usage.workerBudgetAttempts).toBe(1);
    expect(run.usage.recoveryAttempts).toBe(0);
    expect(run.steps.a1.attempts).toBe(1);
    expect(ledger(run)[0]).toMatchObject({
      disposition: 'timeout',
      dispatched: true,
      charge: 'worker-budget',
    });
    expect(local.calls).toHaveLength(1); // no local retry
  });

  it('7. a transport failure before dispatch is recorded without consuming the provider budget', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'fail-before' }];
    const { engine } = makeEngine({ local });
    const started = await startLocal(engine, [SOURCE_IDS[0]]);
    await waitFor(() => ['failed', 'completed'].includes(engine.get(started.runId)!.status));
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('failed');
    expect(run.usage.attempts).toBe(1);
    expect(run.usage.providerAttempts).toBe(0);
    expect(run.usage.workerBudgetAttempts).toBe(0);
    expect(run.usage.recoveryAttempts).toBe(0);
    expect(run.steps.a1.attempts).toBe(1);
    expect(ledger(run)[0]).toMatchObject({
      disposition: 'transport-failed',
      dispatched: false,
      charge: 'none',
    });
    expect(local.calls).toHaveLength(1);
  });

  it('8. cancel after dispatch is terminal and charged to the worker budget, never to recovery', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'hold' }];
    const { engine } = makeEngine({ local });
    const started = await startLocal(engine);
    await waitFor(() => local.calls.length === 1);

    await engine.cancel(started.runId, 'cancelled by the test');
    await waitFor(() => engine.get(started.runId)?.status === 'cancelled');
    const run = engine.get(started.runId)!;
    expect(run.usage.attempts).toBe(1);
    expect(run.usage.providerAttempts).toBe(1);
    expect(run.usage.workerBudgetAttempts).toBe(1);
    expect(run.usage.recoveryAttempts).toBe(0);
    expect(run.findings).toHaveLength(0);
    expect(ledger(run)[0]).toMatchObject({
      disposition: 'cancelled-after-dispatch',
      dispatched: true,
      charge: 'worker-budget',
    });
    expect(local.calls).toHaveLength(1);
  });

  it('9. the final worker completes after an earlier interrupted worker', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'hold' }, { kind: 'reply' }, { kind: 'reply' }, { kind: 'reply' }];
    const { engine } = makeEngine({ local });
    const started = await startLocal(engine);
    await waitFor(() => local.calls.length === 1);
    await engine.pause(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'paused');
    await engine.resume(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'completed');

    const run = engine.get(started.runId)!;
    expect(run.steps.a3.status).toBe('completed');
    expect(run.steps.a1.status).toBe('completed');
    expect(run.usage.providerAttempts).toBe(4);
    expect(run.usage.workerBudgetAttempts).toBe(3);
    expect(run.usage.recoveryAttempts).toBe(1);
    expect(run.usage.attempts).toBe(4);
    expect(run.findings).toHaveLength(3);
  });

  it('10. provider attempts, recovery and token accounting stay truthful and never exceed the ceilings', async () => {
    const local = new ScriptedLocalTransport();
    local.behaviors = [{ kind: 'hold' }, { kind: 'reply' }, { kind: 'reply' }, { kind: 'reply' }];
    const persisted: JarvisRun[][] = [];
    const { engine } = makeEngine({ local, persisted });
    const started = await startLocal(engine);
    await waitFor(() => local.calls.length === 1);
    await engine.pause(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'paused');
    await engine.resume(started.runId);
    await waitFor(() => engine.get(started.runId)?.status === 'completed');

    const run = engine.get(started.runId)!;
    const limits = run.plan.budget;
    expect(run.usage.providerAttempts).toBe(4);
    expect(run.usage.providerAttempts).toBeLessThanOrEqual(
      (limits.maxLocalWorkerCalls ?? 3) + (limits.maxLocalRecoveryAttempts ?? 3)
    );
    expect(run.usage.workerBudgetAttempts).toBe(3);
    expect(run.usage.workerBudgetAttempts).toBeLessThanOrEqual(limits.maxLocalWorkerCalls ?? 3);
    expect(run.usage.recoveryAttempts).toBe(1);
    expect(run.usage.recoveryAttempts).toBeLessThanOrEqual(limits.maxLocalRecoveryAttempts ?? 3);
    // Measured tokens come only from the three completed responses. The paused
    // attempt's estimate is preserved separately and is never called measured.
    expect(run.usage.requests).toBe(3);
    expect(run.usage.inputTokens).toBe(360);
    expect(run.usage.outputTokens).toBe(180);
    expect(run.usage.estimatedPromptTokens ?? 0).toBeGreaterThan(0);
    expect(run.usage.estimatedCompletionTokens ?? 0).toBeGreaterThan(0);
    const pausedRecord = ledger(run).find((r) => r.disposition === 'paused-after-dispatch');
    expect(pausedRecord?.usageMeasured).toBe(false);
    expect(pausedRecord?.estimatedPromptTokens ?? 0).toBeGreaterThan(0);

    // Every persisted checkpoint parses back with the same counters; a restore
    // can never lower a consumed provider budget.
    const restored = parseJarvisRuns(serializeJarvisRuns([run]))[0];
    expect(restored.usage.providerAttempts).toBe(4);
    expect(restored.usage.workerBudgetAttempts).toBe(3);
    expect(restored.usage.recoveryAttempts).toBe(1);
    expect(restored.usage.attempts).toBe(4);

    // Boot recovery must not invent an extra attempt when no record is pending.
    const booted = recoverJarvisRunsOnBoot([JSON.parse(JSON.stringify(run))]).runs[0];
    expect(booted.status).toBe('completed');
    expect(booted.usage.providerAttempts).toBe(4);
    expect(booted.usage.recoveryAttempts).toBe(1);
  });
});
