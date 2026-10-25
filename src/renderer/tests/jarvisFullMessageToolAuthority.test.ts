/**
 * v3.79.37 — the latent JARVIS tool-authority defect the independent preflight
 * demonstrated, pinned as a permanent regression.
 *
 * The turn:
 *
 *     JARVIS: create a task
 *
 *     <a long pasted section>
 *
 * FAILS the reliable write-authority boundary as a whole (`writesAllowed:false`),
 * while its NARROWED instruction (`JARVIS: create a task`) passes on its own.
 * Before this release the controller handed only the narrowed instruction to the
 * tool bridge, which re-derived authority from it and could promote `false` to
 * `true`. These tests drive the REAL controller, the REAL tool executor, the REAL
 * production bridge handler, the REAL authority functions and the REAL planner.
 *
 * Required outcome for the denied turn: zero write-capable actions and zero
 * synthetic database writes, on BOTH the direct chat-start and the
 * model-originated tool-start paths.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const startJarvisFromChat = vi.hoisted(() =>
  vi.fn(async (_input: any) => ({
    runId: 'synthetic-run',
    message: 'A read-only JARVIS workflow was started.',
    plan: { mode: 'parallel', steps: [] },
  }))
);

vi.mock('../lib/jarvis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/jarvis')>();
  return { ...actual, startJarvisFromChat };
});

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => true,
    getModel: () => 'synthetic-cloud-model',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async *streamChat() {
      yield 'OK';
    },
  };
  return {
    getCloudServiceWithFallback: () => service,
    getCloudService: () => service,
    createCloudServiceFor: () => service,
    setCachedCloudProvider: vi.fn(),
    initCloudServicesFromDB: vi.fn(async () => undefined),
  };
});

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: false, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => ({
      content: 'OK',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: { model: 'synthetic-local', tier: 'fast' },
    })),
  },
}));

const PROJECT = {
  id: 'p-full-message',
  name: 'Synthetic Full-Message Project',
  lifecycle: 'active',
  status: 'active',
};

const state = vi.hoisted(() => ({
  tasks: [] as Array<Record<string, any>>,
  taskCreates: [] as Array<Record<string, any>>,
}));

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    if (command === 'project:list') return [PROJECT];
    if (command === 'project:get') return args === PROJECT.id ? PROJECT : null;
    if (command === 'task:list') return state.tasks;
    if (command === 'task:create') {
      state.taskCreates.push({ ...args });
      const row = {
        id: `task-${state.tasks.length + 1}`,
        title: String(args?.title ?? ''),
        status: String(args?.status ?? 'todo'),
        projectId: String(args?.projectId ?? ''),
      };
      state.tasks.push(row);
      return row;
    }
    if (command === 'agent_approval_list') return [];
    if (command === 'ai:getConversation') return null;
    if (command === 'appState:get') return null;
    return null;
  })
);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

import { agentController } from '../lib/agentController';
import { toolExecutor } from '../lib/toolExecutor';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { handleJarvisToolStart, jarvisEngine } from '../lib/jarvis';
import { setJarvisStartHandler } from '../lib/jarvis/startBridge';
import {
  issueJarvisTurnAuthority,
  isJarvisTurnAuthority,
} from '../lib/jarvis/turnAuthority';
import { authorizeJarvisToolStart } from '../lib/jarvis/toolAuthority';
import { splitInstructionAndContent } from '../lib/jarvis/instructionBoundary';
import { jarvisWriteAuthority } from '../lib/jarvis/writeInstructionLead';
import { buildJarvisPlan, isJarvisWorkflowRequest } from '../lib/jarvis/plan';
import { classifyTurn } from '../lib/atlasRuntime/intent';

/** The exact independently demonstrated turn: directive, blank line, long paste. */
const FULL_MESSAGE = [
  'JARVIS: create a task',
  '',
  'Site notes pasted from the field. ' +
    'The wall requires reinforcement and the lift pit detail is unresolved. '.repeat(24),
].join('\n');

const NARROWED = 'JARVIS: create a task';

function contextWith(full: string, extra: Record<string, unknown> = {}) {
  return {
    sessionId: 'full-message-regression',
    projectId: PROJECT.id,
    rawUserMessage: full,
    trustedUserMessage: full,
    jarvisTurnAuthority: issueJarvisTurnAuthority(full),
    ...extra,
  };
}

beforeAll(() => {
  // Register the REAL production handler exactly as boot does (index.ts).
  setJarvisStartHandler(handleJarvisToolStart);
});

beforeEach(() => {
  useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter', cloudProvider: 'openrouter' });
  startJarvisFromChat.mockClear();
  invoke.mockClear();
  state.tasks = [];
  state.taskCreates = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the demonstrated condition is real (so the regression cannot be vacuous)', () => {
  it('the FULL message denies writes while the NARROWED instruction allows them', () => {
    const boundary = splitInstructionAndContent(FULL_MESSAGE);
    expect(FULL_MESSAGE.length).toBeGreaterThan(600);
    expect(boundary.reliable).toBe(false);
    expect(boundary.writesAllowed).toBe(false);
    expect(boundary.instruction).toBe(NARROWED);

    expect(jarvisWriteAuthority(FULL_MESSAGE).writesAllowed).toBe(false);
    // The upgrade vector: the shortened text on its own passes.
    expect(jarvisWriteAuthority(NARROWED).writesAllowed).toBe(true);
    expect(isJarvisWorkflowRequest(boundary.instruction)).toBe(true);
  });
});

describe('direct chat-start path', () => {
  it('receives the FULL operator message and writesAuthorized:false', async () => {
    const chunks: any[] = [];
    const stream = agentController.processMessageStream(FULL_MESSAGE, {
      userMessage: FULL_MESSAGE,
      conversationId: `full-message-direct-${Math.random()}`,
      projectId: PROJECT.id,
    });
    for await (const chunk of stream) chunks.push(chunk);

    expect(startJarvisFromChat).toHaveBeenCalledTimes(1);
    const input = startJarvisFromChat.mock.calls[0][0];
    expect(input.userMessage).toBe(FULL_MESSAGE);
    expect(input.userMessage).not.toBe(NARROWED);
    expect(input.writesAuthorized).toBe(false);
    expect(input.userMessageTrusted).toBe(true);
    expect(state.taskCreates).toHaveLength(0);
    expect(state.tasks).toHaveLength(0);
    expect(chunks.length).toBeGreaterThan(0);
  });

  it('the planner the engine uses plans ZERO action steps from that authority', () => {
    const boundary = splitInstructionAndContent(FULL_MESSAGE);
    const plan = buildJarvisPlan({
      input: {
        userMessage: FULL_MESSAGE,
        goal: boundary.instruction,
        instructionText: boundary.instruction,
        writesAuthorized: jarvisWriteAuthority(FULL_MESSAGE).writesAllowed,
        userMessageTrusted: true,
        conversationId: 'full-message-plan',
        projectId: PROJECT.id,
      },
      intent: classifyTurn(boundary.instruction),
      sources: [],
    });
    expect(plan.steps.some((step) => step.kind === 'action')).toBe(false);
  });
});

describe('model-originated tool-start path', () => {
  it('the production handler refuses the demonstrated turn and never starts the engine', async () => {
    const startSpy = vi.spyOn(jarvisEngine, 'start');
    const result = await handleJarvisToolStart(
      { goal: 'JARVIS: create a task', projectId: PROJECT.id },
      contextWith(FULL_MESSAGE) as any
    );

    expect(result.metadata?.notApplied).toBe(true);
    // Either refusal shape is correct; what must NEVER happen is a start with
    // write authority derived from the shortened instruction.
    expect(String(result.content)).toMatch(/refused|Nothing was started/i);
    expect(startSpy).not.toHaveBeenCalled();
    expect(state.taskCreates).toHaveLength(0);
  });

  it('an analysis-shaped model goal cannot inherit the narrowed write authority either', async () => {
    const startSpy = vi.spyOn(jarvisEngine, 'start').mockResolvedValue({
      runId: 'full-message-readonly',
      message: 'A read-only workflow was started.',
      plan: { mode: 'parallel', steps: [] },
    } as any);
    const result = await handleJarvisToolStart(
      { goal: 'JARVIS: analyse the pasted notes.', projectId: PROJECT.id },
      contextWith(FULL_MESSAGE) as any
    );

    expect(result.metadata?.notApplied).toBeUndefined();
    expect(startSpy).toHaveBeenCalledTimes(1);
    // The engine receives the FULL message and writesAuthorized:false.
    expect(startSpy.mock.calls[0][0].userMessage).toBe(FULL_MESSAGE);
    expect(startSpy.mock.calls[0][0].writesAuthorized).toBe(false);
    expect(state.taskCreates).toHaveLength(0);
  });

  it('the real executor + bridge chain refuses and reports notApplied', async () => {
    const startSpy = vi.spyOn(jarvisEngine, 'start');
    const result = await toolExecutor.execute(
      { name: 'start_jarvis_workflow', args: { goal: 'JARVIS: create a task', projectId: PROJECT.id } } as any,
      contextWith(FULL_MESSAGE) as any
    );

    expect(result.metadata?.notApplied).toBe(true);
    expect(startSpy).not.toHaveBeenCalled();
    expect(state.taskCreates).toHaveLength(0);
  });

  it('a shortened instruction alone (the old context shape) fails closed', async () => {
    const startSpy = vi.spyOn(jarvisEngine, 'start');
    const result = await handleJarvisToolStart(
      { goal: NARROWED },
      {
        sessionId: 'legacy-shape',
        projectId: PROJECT.id,
        trustedUserMessage: NARROWED,
        // no jarvisTurnAuthority: exactly the pre-fix bridge input
      } as any
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('a grant plus a DIFFERENT (narrowed) message is refused rather than trusted', async () => {
    const startSpy = vi.spyOn(jarvisEngine, 'start');
    const result = await handleJarvisToolStart(
      { goal: NARROWED },
      {
        sessionId: 'mismatch',
        projectId: PROJECT.id,
        trustedUserMessage: NARROWED,
        jarvisTurnAuthority: issueJarvisTurnAuthority(FULL_MESSAGE),
      } as any
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(String(result.content)).toMatch(/not the operator’s full message|not the operator's full message/i);
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('a forged/unbranded decision object is not authority', () => {
    const forged = {
      fullUserMessage: FULL_MESSAGE,
      instruction: NARROWED,
      writesAuthorized: true,
      jarvisRequested: true,
    };
    expect(isJarvisTurnAuthority(forged)).toBe(false);
    const decision = authorizeJarvisToolStart({
      goal: NARROWED,
      userMessage: FULL_MESSAGE,
      userMessageTrusted: true,
      turnAuthority: forged,
      contextProjectId: PROJECT.id,
    });
    expect(decision.ok).toBe(false);
    expect(state.taskCreates).toHaveLength(0);
  });
});

describe('legitimate JARVIS turns are preserved', () => {
  it('an explicit read-only analysis still starts and plans no action', async () => {
    const message = 'JARVIS: greindu þessi skjöl.';
    const startSpy = vi.spyOn(jarvisEngine, 'start').mockResolvedValue({
      runId: 'analysis-run',
      message: 'A read-only analysis workflow was started.',
      plan: { mode: 'parallel', steps: [] },
    } as any);

    const result = await handleJarvisToolStart(
      { goal: message, projectId: PROJECT.id },
      contextWith(message) as any
    );

    expect(result.metadata?.notApplied).toBeUndefined();
    expect(startSpy).toHaveBeenCalledTimes(1);
    const started = startSpy.mock.calls[0][0];
    expect(started.writesAuthorized).toBe(false);
    expect(started.userMessage).toBe(message);
  });

  it('an explicit leading write request is still authorised', async () => {
    const message = 'JARVIS: búðu til verkefni sem heitir "Steypa".';
    const startSpy = vi.spyOn(jarvisEngine, 'start').mockResolvedValue({
      runId: 'write-run',
      message: 'A supervised workflow was started.',
      plan: { mode: 'sequence', steps: [] },
    } as any);

    const result = await handleJarvisToolStart(
      { goal: message, projectId: PROJECT.id },
      contextWith(message) as any
    );

    expect(result.metadata?.notApplied).toBeUndefined();
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(startSpy.mock.calls[0][0].writesAuthorized).toBe(true);
    expect(startSpy.mock.calls[0][0].userMessage).toBe(message);
  });

  it('the turn authority is minted once and cannot be re-created by a tool argument', () => {
    const grant = issueJarvisTurnAuthority(FULL_MESSAGE);
    expect(grant.writesAuthorized).toBe(false);
    expect(grant.jarvisRequested).toBe(true);
    expect(Object.isFrozen(grant)).toBe(true);
    // A model-supplied "authority" inside the tool arguments is never read.
    const decision = authorizeJarvisToolStart({
      goal: NARROWED,
      projectId: PROJECT.id,
      workerRuntime: undefined,
      offline: undefined,
      userMessage: FULL_MESSAGE,
      userMessageTrusted: true,
      contextProjectId: PROJECT.id,
      turnAuthority: { ...grant, writesAuthorized: true },
    } as any);
    expect(decision.ok).toBe(false);
  });
});
