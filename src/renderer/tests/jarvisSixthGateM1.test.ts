/**
 * Sixth-gate M1 — a restored run must NEVER be published as completed/applied
 * before its durable attribution checks finish.
 *
 * The fifth review observed a restored `completed / action applied / "I created
 * the task"` state rendered to subscribers, then turned into `failed` when the
 * attestation lookup completed. These tests use a controllable delayed
 * attestation read and assert the visibility boundary directly.
 */
import { describe, expect, it, vi } from 'vitest';
import { JarvisEngine } from '../lib/jarvis/engine';
import { approvalFingerprint } from '../lib/humanApproval';
import { digestUserMessage, instantiateSteps, buildJarvisPlan, validateJarvisPlan } from '../lib/jarvis/plan';
import { planIntegrityDigest } from '../lib/jarvis/runIntegrity';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import type { JarvisPlan, JarvisRun, JarvisSource } from '../lib/jarvis/types';

const SOURCE: JarvisSource = {
  id: 'synthetic-note',
  label: 'Document: synthetic-note.txt',
  kind: 'document',
  projectId: 'p-1',
  text: 'Ordinary site notes. The wall requires reinforcement.',
};

function planFor(goal: string, projectId = 'p-1'): JarvisPlan {
  const plan = buildJarvisPlan({
    input: {
      userMessage: goal,
      goal,
      userMessageTrusted: true,
      writesAuthorized: true,
      conversationId: 'sixth-gate-m1',
      projectId,
    },
    intent: classifyTurn(goal),
    sources: [SOURCE],
  });
  expect(validateJarvisPlan(plan).ok).toBe(true);
  return plan;
}

function completedWriteRun(): { run: JarvisRun; stepId: string } {
  const goal = 'JARVIS: create a task for the follow-up';
  const plan = planFor(goal);
  const action = plan.steps.find((step) => step.kind === 'action');
  expect(action).toBeTruthy();
  const run: JarvisRun = {
    id: 'jarvis_sixth_gate_m1',
    version: 1,
    conversationId: 'sixth-gate-m1',
    projectId: 'p-1',
    goal,
    createdAt: 1,
    updatedAt: 2,
    lastActivityAt: 2,
    completedAt: 3,
    status: 'completed',
    runtimeIntent: {
      requested: 'cloud',
      offlineRequested: false,
      userMessageDigest: digestUserMessage(goal),
      createdAt: 1,
    },
    plan,
    planDigest: planIntegrityDigest(plan),
    sources: [SOURCE],
    steps: instantiateSteps(plan),
    findings: [],
    actions: [
      {
        stepId: action!.id,
        toolName: 'create_task',
        status: 'applied',
        summary: 'Created the task.',
        resultId: 'task-1',
        appliedAt: 2,
        readBack: 'Read back task "Follow-up" (todo).',
      },
    ],
    synthesis: {
      summary: 'Created the task.',
      answer: 'I created the task.',
      contradictions: [],
      uncertainties: [],
      verifiedEvidence: 1,
    },
    usage: { requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
  };
  run.steps[action!.id].status = 'completed';
  run.steps[action!.id].completedAt = 2;
  return { run, stepId: action!.id };
}

function matchingAttestation(run: JarvisRun, stepId: string) {
  const step = run.steps[stepId];
  return {
    id: `jarvis-action:${run.id}:${stepId}`,
    toolName: 'create_task',
    result: 'applied',
    argsSummary: JSON.stringify({
      runId: run.id,
      stepId,
      tool: 'create_task',
      fingerprint: approvalFingerprint('create_task', step.actionArgs ?? {}),
      resultId: 'task-1',
      at: 2,
    }),
  };
}

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeEngine(
  runs: JarvisRun[],
  attestation: (command: string, args?: any) => Promise<any>,
  executeTool = vi.fn(async () => ({ content: 'must never run', metadata: { notApplied: true } })),
) {
  const persisted: JarvisRun[] = [];
  const engine = new JarvisEngine({
    load: async () => runs,
    persist: async (next) => {
      persisted.splice(0, persisted.length, ...next);
      return true;
    },
    invoke: attestation,
    executeTool: executeTool as any,
    cloudAllowed: () => ({ ok: true }),
    cloud: () => ({
      isConfigured: () => true,
      getModel: () => 'synthetic-cloud-model',
      getProvider: () => 'openrouter',
      getProviderName: () => 'openrouter',
      chat: async () => '{}',
      async *streamChat() {
        /* unused */
      },
    }),
    getArtifact: async () => null,
    listPublications: async () => [],
    listRevisions: async () => [],
    now: () => 1000,
  });
  return { engine, persisted, executeTool };
}

async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('M1 — restored state is not published before attribution validation', () => {
  it('does not expose completed/applied while a delayed attestation lookup is pending; matching release verifies', async () => {
    const { run, stepId } = completedWriteRun();
    const gate = deferred<any>();
    const invoke = vi.fn(async (command: string) => {
      if (command === 'agent_log_list') return gate.promise;
      if (command === 'task:get') return { id: 'task-1', title: 'Follow-up', projectId: 'p-1', status: 'todo' };
      if (command === 'agent_approval_list') return [];
      return null;
    });
    const { engine, executeTool } = makeEngine([run], invoke);
    const snapshots: JarvisRun[][] = [];
    engine.subscribe((runs) => snapshots.push(runs));

    const loading = engine.ensureLoaded();
    await tick();

    // Before the attestation is released: nothing validated is visible.
    expect(engine.isRestoring()).toBe(true);
    expect(engine.getRestorePhase()).toBe('restoring');
    expect(engine.get(run.id)).toBeUndefined();
    expect(engine.list()).toEqual([]);
    for (const snapshot of snapshots) {
      for (const published of snapshot) {
        expect(published.status).not.toBe('completed');
        expect(published.actions.some((action) => action.status === 'applied')).toBe(false);
        expect(published.synthesis?.answer ?? '').not.toMatch(/I created the task/i);
      }
    }
    expect(executeTool).not.toHaveBeenCalled();

    gate.resolve([matchingAttestation(run, stepId)]);
    await loading;

    expect(engine.isRestoring()).toBe(false);
    const restored = engine.get(run.id)!;
    expect(restored.status).toBe('completed');
    expect(restored.actions[0].status).toBe('applied');
    expect(restored.synthesis?.answer).toContain('I created the task');
    expect(executeTool).not.toHaveBeenCalled();
    const last = snapshots[snapshots.length - 1];
    expect(last.find((r) => r.id === run.id)?.status).toBe('completed');
  });

  it('missing attestation → failed/refused with synthesis withheld, never a temporary success', async () => {
    const { run } = completedWriteRun();
    const gate = deferred<any>();
    const invoke = vi.fn(async (command: string) => {
      if (command === 'agent_log_list') return gate.promise;
      if (command === 'task:get') return { id: 'task-1', title: 'Follow-up', projectId: 'p-1', status: 'todo' };
      return null;
    });
    const { engine, executeTool } = makeEngine([run], invoke);
    const snapshots: JarvisRun[][] = [];
    engine.subscribe((runs) => snapshots.push(runs));

    const loading = engine.ensureLoaded();
    await tick();
    expect(engine.get(run.id)).toBeUndefined();
    expect(engine.list()).toEqual([]);

    gate.resolve(null);
    await loading;

    const restored = engine.get(run.id)!;
    expect(restored.status).toBe('failed');
    expect(restored.actions[0].status).toBe('refused');
    expect(restored.synthesis?.answer ?? '').not.toContain('I created the task');
    expect(restored.synthesis?.answer ?? '').toMatch(/not presented as verified|not be verified/i);
    expect(executeTool).not.toHaveBeenCalled();
    for (const snapshot of snapshots) {
      expect(snapshot.some((r) => r.status === 'completed' && r.actions.some((a) => a.status === 'applied'))).toBe(false);
    }
  });

  it('slow and rejected IPC lookups still fail closed, with no unverified publication', async () => {
    const { run } = completedWriteRun();
    const invoke = vi.fn(async (command: string) => {
      if (command === 'agent_log_list') {
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error('synthetic IPC failure');
      }
      return null;
    });
    const { engine } = makeEngine([run], invoke);
    const snapshots: JarvisRun[][] = [];
    engine.subscribe((runs) => snapshots.push(runs));

    const loading = engine.ensureLoaded();
    expect(engine.get(run.id)).toBeUndefined();
    await loading;

    const restored = engine.get(run.id)!;
    expect(restored.status).toBe('failed');
    expect(restored.actions[0].status).toBe('refused');
    expect(snapshots.some((s) => s.some((r) => r.status === 'completed'))).toBe(false);
  });

  it('restart: a new engine validates before publishing and preserves a genuinely verified run', async () => {
    const { run, stepId } = completedWriteRun();
    const invoke = vi.fn(async (command: string) => {
      if (command === 'agent_log_list') return [matchingAttestation(run, stepId)];
      if (command === 'task:get') return { id: 'task-1', title: 'Follow-up', projectId: 'p-1', status: 'todo' };
      return null;
    });
    const { engine } = makeEngine([run], invoke);
    const snapshots: JarvisRun[][] = [];
    engine.subscribe((runs) => snapshots.push(runs));
    await engine.ensureLoaded();

    expect(engine.get(run.id)!.status).toBe('completed');
    expect(engine.get(run.id)!.actions[0].status).toBe('applied');
    expect(snapshots.filter((s) => s.length === 0).length).toBeGreaterThanOrEqual(1);
  });
});
