/**
 * Sixth-gate H1 — Notebook "Extract Tasks" must write to the SELECTED project.
 *
 * The fifth review reproduced a wrong-project write: with Project B selected in
 * the Results panel while Project A was the ambient Notebook project, a model
 * call that OMITTED projectId landed in A, and a model that supplied B's DISPLAY
 * NAME was not refused at the boundary.
 *
 * These tests drive the REAL `agentController.processMessageStream` and the REAL
 * `toolExecutor.execute`. Only IPC, the provider stream and the JARVIS entry
 * point are mocked; the synthetic `task:create` recorder is the ground truth.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const startJarvisFromChat = vi.hoisted(() => vi.fn(async () => {
  throw new Error('startJarvisFromChat must not run for a typed Notebook operation');
}));
const cloudReply = vi.hoisted(() => ({ value: 'OK' }));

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
      yield cloudReply.value;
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

const PROJECT_A = '11111111-1111-4111-8111-111111111111';
const PROJECT_B = '22222222-2222-4222-8222-222222222222';
const PROJECTS = [
  { id: PROJECT_A, name: 'Project A', lifecycle: 'active', status: 'active' },
  { id: PROJECT_B, name: 'Project B', lifecycle: 'active', status: 'active' },
];

const state = vi.hoisted(() => ({
  tasks: [] as Array<Record<string, any>>,
  taskCreates: [] as Array<Record<string, any>>,
  projectReads: [] as string[],
}));

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    if (command === 'project:list') return PROJECTS;
    if (command === 'project:get') {
      const id = String(args ?? '');
      state.projectReads.push(id);
      return PROJECTS.find((p) => p.id === id) ?? null;
    }
    if (command === 'task:list') {
      const projectId = String(args?.projectId ?? '');
      return state.tasks.filter((t) => t.projectId === projectId);
    }
    if (command === 'task:create') {
      const row = {
        id: `task-${state.tasks.length + 1}`,
        title: String(args?.title ?? ''),
        status: String(args?.status ?? 'todo'),
        projectId: String(args?.projectId ?? ''),
      };
      state.taskCreates.push({ ...args });
      state.tasks.push(row);
      return row;
    }
    if (command === 'agent_approval_list') return [];
    if (command === 'ai:getConversation') return null;
    return null;
  }),
);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

import { agentController } from '../lib/agentController';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { toolExecutor } from '../lib/toolExecutor';
import {
  bindNotebookOperationToolCall,
  buildNotebookOperationPrompt,
  notebookOperationFromAnalysis,
  notebookOperationInstruction,
} from '../lib/notebookTurnOperation';
import { seedConversationCloudConsent } from './cloudConsentTestUtils';

async function runController(message: string, options: Record<string, unknown>) {
  const stream = agentController.processMessageStream(message, options);
  const chunks: any[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

function action(tool: string, args: Record<string, unknown>): string {
  return '```action\n' + JSON.stringify({ tool, args }) + '\n```';
}

async function runOperation(modelAction: string | null) {
  const operation = notebookOperationFromAnalysis(
    'Action item: the contractor must confirm the lift-pit detail by Friday.',
    PROJECT_B,
  );
  cloudReply.value = modelAction ?? 'OK';
  const captured: Array<{ call: any; context: any }> = [];
  const realExecute = toolExecutor.execute.bind(toolExecutor);
  const spy = vi.spyOn(toolExecutor, 'execute').mockImplementation(async (call: any, context: any) => {
    captured.push({ call, context });
    return realExecute(call, context);
  });
  const chunks = await runController(buildNotebookOperationPrompt(operation), {
    userMessage: notebookOperationInstruction(operation),
    turnOperation: operation,
    conversationId: (() => {
      const cid = `sixth-gate-h1-${Math.random()}`;
      // The ambient project is A; the bound Notebook operation SELECTS B, and
      // `effectiveProjectId` is the selected project. Authorize both scopes so
      // this suite observes the Task binding, not the consent gate.
      seedConversationCloudConsent(cid, PROJECT_A);
      seedConversationCloudConsent(cid, PROJECT_B);
      return cid;
    })(),
    // The ambient Notebook project. The SELECTED project is B.
    projectId: PROJECT_A,
  });
  spy.mockRestore();
  return { chunks, captured, final: chunks[chunks.length - 1] };
}

beforeEach(() => {
  useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter', cloudProvider: 'openrouter' });
  startJarvisFromChat.mockClear();
  invoke.mockClear();
  state.tasks = [];
  state.taskCreates = [];
  state.projectReads = [];
  cloudReply.value = 'OK';
  seedConversationCloudConsent('sixth-gate-h1-frozen', PROJECT_A);
  seedConversationCloudConsent('sixth-gate-h1-frozen', PROJECT_B);
  seedConversationCloudConsent('sixth-gate-h1-malformed', PROJECT_A);
  seedConversationCloudConsent('sixth-gate-h1-malformed', PROJECT_B);
  seedConversationCloudConsent('sixth-gate-h1-missing', PROJECT_A);
  seedConversationCloudConsent('sixth-gate-h1-missing', PROJECT_B);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('H1 — selected Project B, ambient Project A', () => {
  it('A. model omits projectId → create_task in B only', async () => {
    const { captured, final } = await runOperation(
      action('create_task', { title: 'Confirm lift-pit detail', priority: 'high' }),
    );

    expect(state.taskCreates).toHaveLength(1);
    expect(state.taskCreates[0].projectId).toBe(PROJECT_B);
    expect(state.tasks.map((t) => t.projectId)).toEqual([PROJECT_B]);
    expect(captured).toHaveLength(1);

    // Authority → envelope → executor target → resulting row all agree on B.
    expect(captured[0].context.projectId).toBe(PROJECT_B);
    expect(captured[0].context.projectScope.projectId).toBe(PROJECT_B);
    expect(captured[0].context.namedProjectId).toBe(PROJECT_B);
    expect(captured[0].context.mutationAuthority.projectBinding).toBe(PROJECT_B);
    expect(captured[0].context.mutationAuthority.grants.every((g: any) => g.family === 'task')).toBe(true);
    expect([...captured[0].context.writeEnvelope.registers]).toEqual(['task']);
    expect(captured[0].call.args.projectId).toBe(PROJECT_B);
    expect(String(final?.content ?? '')).not.toContain('Nothing was changed');
  });

  it('B. model supplies canonical B id → create_task in B only', async () => {
    const { captured } = await runOperation(
      action('create_task', { title: 'Confirm lift-pit detail', projectId: PROJECT_B }),
    );

    expect(state.taskCreates).toHaveLength(1);
    expect(state.taskCreates[0].projectId).toBe(PROJECT_B);
    expect(captured[0].context.projectId).toBe(PROJECT_B);
    expect(captured[0].context.mutationAuthority.projectBinding).toBe(PROJECT_B);
  });

  it('C. model supplies canonical A id → REFUSED; zero task writes', async () => {
    const { captured, final } = await runOperation(
      action('create_task', { title: 'Wrong project', projectId: PROJECT_A }),
    );

    expect(state.taskCreates).toHaveLength(0);
    expect(state.tasks).toHaveLength(0);
    expect(captured).toHaveLength(0);
    expect(String(final?.content ?? '')).toContain('Nothing was changed');
  });

  it('D. model supplies display name "Project B" → REFUSED; zero task writes', async () => {
    const { captured, final } = await runOperation(
      action('create_task', { title: 'Name is not an id', projectId: 'Project B' }),
    );

    expect(state.taskCreates).toHaveLength(0);
    expect(captured).toHaveLength(0);
    expect(String(final?.content ?? '')).toContain('Nothing was changed');
  });

  it('E. delete_project / publish_artifact / create_event → REFUSED; zero writes', async () => {
    const forbidden = [
      action('delete_project', { id: PROJECT_A }),
      action('publish_artifact', { id: 'artifact-1' }),
      action('create_event', { title: 'Wrong register', date: '2026-10-25' }),
    ];
    for (const modelAction of forbidden) {
      state.taskCreates = [];
      state.tasks = [];
      const { captured, final } = await runOperation(modelAction);
      expect(state.taskCreates).toHaveLength(0);
      expect(state.tasks).toHaveLength(0);
      expect(captured).toHaveLength(0);
      expect(String(final?.content ?? '')).toContain('Nothing was changed');
    }
  });

  it('F. missing/deleted/inaccessible/unmanageable selected project fails before inference', async () => {
    const missing = notebookOperationFromAnalysis('Action item: x.', '33333333-3333-4333-8333-333333333333');
    cloudReply.value = action('create_task', { title: 'Should never run' });
    const start = invoke.mock.calls.length;
    const chunks = await runController(buildNotebookOperationPrompt(missing), {
      userMessage: notebookOperationInstruction(missing),
      turnOperation: missing,
      conversationId: 'sixth-gate-h1-missing',
      projectId: PROJECT_A,
    });
    // The project read happened; the model was never asked for an action.
    expect(invoke.mock.calls.length).toBe(start + 1);
    expect(state.taskCreates).toHaveLength(0);
    expect(String(chunks[chunks.length - 1]?.content ?? '')).toContain('Nothing was changed');

    // A frozen project is refused by the same pre-inference gate.
    PROJECTS[1].lifecycle = 'frozen';
    try {
      const frozen = notebookOperationFromAnalysis('Action item: y.', PROJECT_B);
      const frozenChunks = await runController(buildNotebookOperationPrompt(frozen), {
        userMessage: notebookOperationInstruction(frozen),
        turnOperation: frozen,
        conversationId: 'sixth-gate-h1-frozen',
        projectId: PROJECT_A,
      });
      expect(state.taskCreates).toHaveLength(0);
      expect(String(frozenChunks[frozenChunks.length - 1]?.content ?? '')).toMatch(/frozen|Nothing was changed/i);
    } finally {
      PROJECTS[1].lifecycle = 'active';
    }
  });

  it('G. a malformed typed operation fails closed', async () => {
    const chunks = await runController('anything', {
      userMessage: 'anything',
      turnOperation: { kind: 'extract_tasks', projectId: '   ' },
      conversationId: 'sixth-gate-h1-malformed',
      projectId: PROJECT_A,
    });
    expect(state.taskCreates).toHaveLength(0);
    expect(String(chunks[chunks.length - 1]?.content ?? '')).toContain('Nothing was changed');
  });

  it('the prompt carries no project display name or model-supplied projectId', () => {
    const operation = notebookOperationFromAnalysis('Action item: x.', PROJECT_B);
    const prompt = buildNotebookOperationPrompt(operation);
    expect(prompt).not.toContain(PROJECT_A);
    expect(prompt).not.toContain(PROJECT_B);
    expect(prompt).not.toContain('"projectId"');
    expect(prompt).toContain('Do NOT include a projectId or a project name');
  });

  it('the pure binder refuses a name and binds a missing id to the selected canonical id', () => {
    const operation = notebookOperationFromAnalysis('x', PROJECT_B);
    expect(bindNotebookOperationToolCall(operation, 'create_task', { title: 'x' })).toEqual({
      ok: true,
      args: { title: 'x', projectId: PROJECT_B },
    });
    expect(bindNotebookOperationToolCall(operation, 'create_task', { projectId: 'Project B' })).toMatchObject({
      ok: false,
    });
    expect(bindNotebookOperationToolCall(operation, 'delete_project', { id: PROJECT_A })).toMatchObject({
      ok: false,
    });
  });
});
