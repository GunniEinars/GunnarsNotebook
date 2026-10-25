/**
 * FINAL M1 follow-up — an unexpected exception during restoration must not
 * publish partially verified state.
 *
 * The sixth gate made `get`/`list`/`emit` inert until `ensureLoaded` finishes.
 * The reviewer identified the remaining LOW edge: if an exception escapes AFTER
 * runs were loaded but BEFORE every attribution/integrity check completed, the
 * catch/finally published whatever was in memory. This test injects exactly that
 * exception and asserts the unverified set is withheld, a truthful error is kept,
 * and nothing is retried.
 */
import { describe, expect, it, vi } from 'vitest';
import { JarvisEngine } from '../lib/jarvis/engine';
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
      conversationId: 'final-m1',
      projectId,
    },
    intent: classifyTurn(goal),
    sources: [SOURCE],
  });
  expect(validateJarvisPlan(plan).ok).toBe(true);
  return plan;
}

function completedWriteRun(): JarvisRun {
  const goal = 'JARVIS: create a task for the follow-up';
  const plan = planFor(goal);
  const action = plan.steps.find((step) => step.kind === 'action');
  expect(action).toBeTruthy();
  const run: JarvisRun = {
    id: 'jarvis_final_m1',
    version: 1,
    conversationId: 'final-m1',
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
  return run;
}

function makeEngine(runs: JarvisRun[], invoke: (command: string, args?: any) => Promise<any>) {
  const persisted: JarvisRun[] = [];
  const executeTool = vi.fn(async () => ({ content: 'must never run', metadata: { notApplied: true } }));
  const engine = new JarvisEngine({
    load: async () => runs,
    persist: async (next) => {
      persisted.splice(0, persisted.length, ...next);
      return true;
    },
    invoke,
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
  return { engine, executeTool, persisted };
}

describe('final M1 — unexpected restoration exception', () => {
  it('withholds every loaded run, keeps a truthful error, and never publishes a completed claim', async () => {
    const run = completedWriteRun();
    const invoke = vi.fn(async (command: string) => {
      if (command === 'agent_log_list') return null;
      return null;
    });
    const { engine, executeTool, persisted } = makeEngine([run], invoke);

    // The exception escapes AFTER the runs were put into `this.runs` and BEFORE
    // attribution finished — exactly the reviewed gap.
    let attributionAttempts = 0;
    (engine as any).revalidateRestoredWriteAttribution = async () => {
      attributionAttempts += 1;
      throw new Error('synthetic unexpected restore exception');
    };

    const snapshots: JarvisRun[][] = [];
    engine.subscribe((runs) => snapshots.push(runs));

    await engine.ensureLoaded();

    expect(attributionAttempts).toBe(1);
    expect(engine.getRestoreError()).toContain('synthetic unexpected restore exception');
    expect(engine.get(run.id)).toBeUndefined();
    expect(engine.list()).toEqual([]);
    expect(persisted).toEqual([]);
    expect(executeTool).not.toHaveBeenCalled();
    for (const snapshot of snapshots) {
      expect(snapshot).toEqual([]);
      expect(snapshot.some((r) => r.status === 'completed')).toBe(false);
      expect(snapshot.some((r) => r.actions.some((a) => a.status === 'applied'))).toBe(false);
      expect(snapshot.some((r) => /I created the task/i.test(r.synthesis?.answer ?? ''))).toBe(false);
    }

    // A retry must not re-enter restoration, re-read the store or re-run a
    // historical write. `ensureLoaded` resolves from its settled state.
    await engine.ensureLoaded();
    await engine.ensureLoaded();
    expect(attributionAttempts).toBe(1);
    expect(engine.getRestoreError()).toContain('synthetic unexpected restore exception');
    expect(engine.list()).toEqual([]);
    expect(executeTool).not.toHaveBeenCalled();
  });
});
