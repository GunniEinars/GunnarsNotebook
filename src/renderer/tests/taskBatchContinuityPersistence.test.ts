/**
 * The APPROVAL turn is a real, durable turn (2026-11-06).
 *
 * A live report was exact: "Created 8 tasks." appeared in the chat panel and
 * the tasks were written, but `ai_conversations` held neither the user's
 * "Create them." nor the application's verified answer — every deterministic
 * continuity branch returned before `updateContext`. A reload or restart lost
 * the approval and the confirmation while the tasks remained created.
 *
 * These tests drive the REAL controller (`processMessageStream`) and the REAL
 * executor against an in-memory `ai_conversations`. They assert on the stored
 * rows, not on source text:
 *   • the user approval and the verified result are persisted once;
 *   • replaying the approval creates zero tasks and persists ITS truthful
 *     answer as a new turn;
 *   • a failed approval is never persisted as a success.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const CONV = 'batch-persistence-conv';

const state = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  appState: {} as Record<string, string>,
  tasks: [] as any[],
  contacts: [] as any[],
}));

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    switch (command) {
      case 'ai:getConversation':
        return state.rows.get(String(args)) ?? null;
      case 'ai:saveConversation': {
        const id = String(args?.id);
        state.rows.set(id, {
          id,
          projectId: args?.projectId ?? null,
          messages: Array.isArray(args?.messages) ? args.messages : [],
        });
        return { success: true, id };
      }
      case 'ai:clearConversation':
        state.rows.delete(String(args));
        return true;
      case 'appState:get':
        return state.appState[String(args?.key ?? '')] ?? null;
      case 'appState:set':
        state.appState[String(args?.key ?? '')] = String(args?.value ?? '');
        return true;
      case 'project:list':
        return [
          { id: PROJECT, name: 'North Harbor', status: 'active', lifecycle: 'active' },
        ];
      case 'project:get':
        return { id: PROJECT, name: 'North Harbor', status: 'active', lifecycle: 'active' };
      case 'task:list':
        return state.tasks.filter((t) => t.projectId === (args?.projectId ?? PROJECT));
      case 'contact:list':
        return state.contacts;
      case 'task:createBatch': {
        const existing = state.tasks.filter((t) => t.metadata?.batchId === args.batchId);
        if (existing.length > 0) {
          if (existing.length !== args.tasks.length) throw new Error('partial batch state');
          return { batchId: args.batchId, created: [], existing, replayed: true };
        }
        const created = args.tasks.map((task: any, index: number) => ({
          id: `task-${state.tasks.length + index + 1}`,
          projectId: args.projectId,
          status: task.status ?? 'todo',
          ...task,
          metadata: { batchId: args.batchId, batchIndex: index },
        }));
        state.tasks.push(...created);
        return { batchId: args.batchId, created, existing: [], replayed: false };
      }
      case 'ai:opLogAppend':
        return undefined;
      case 'settings:get':
        return { aiProvider: 'ollama', cloudProvider: 'openrouter' };
      case 'ai:llamacppHealth':
        return { healthy: true, backend: 'llamacpp' };
      default:
        return null;
    }
  })
);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => false,
    getModel: () => 'fixture',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async *streamChat() {
      yield 'unexpected cloud call';
    },
    async chat() {
      return { response: 'unexpected cloud call', content: 'unexpected cloud call', model: 'fixture' };
    },
  };
  return {
    getCloudService: () => service,
    getCloudServiceWithFallback: () => service,
    createCloudServiceFor: () => service,
    initCloudServicesFromDB: vi.fn(async () => undefined),
    setCachedCloudProvider: vi.fn(),
  };
});

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    async *streamChatResponse() {
      yield 'unexpected local model call';
    },
    executeChatRequest: vi.fn(async () => ({
      content: 'unexpected local model call',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
  },
}));

import { agentController } from '../lib/agentController';
import { emptyWorkflowState, recordProposalSet } from '../lib/atlasRuntime/workflowContinuity';
import { saveWorkflowState } from '../lib/assistant/workingMemory';

const ITEMS = [
  { title: 'Survey the north quay', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-01', priority: 'high' },
  { title: 'Ground investigation', assignee: 'Jón Jónsson', dueDate: '2026-12-08', priority: 'medium' },
];

/** Persist the reviewed TASK set the way the proposal handler does. */
async function seedProposalSet(items = ITEMS): Promise<string[]> {
  const { state: workflow, set } = recordProposalSet(emptyWorkflowState(), {
    kind: 'task',
    projectId: PROJECT,
    items: items.map((payload) => ({ title: payload.title, payload })),
  });
  const saved = await saveWorkflowState(CONV, workflow);
  if (!saved) throw new Error('could not seed the proposal set');
  return set.items.map((item) => item.itemId);
}

async function approvalTurn(text = 'Create them.') {
  const chunks: any[] = [];
  for await (const chunk of agentController.processMessageStream(text, {
    userMessage: text,
    conversationId: CONV,
    projectId: PROJECT,
    conversationProjectId: PROJECT,
    cloudConsentSurface: 'interactive',
  } as any)) {
    chunks.push(chunk);
  }
  return chunks.find((c) => typeof c === 'object' && c && typeof c.content === 'string');
}

function storedMessages(): any[] {
  return Array.from(state.rows.values()).flatMap((row: any) => row?.messages ?? []);
}

beforeEach(() => {
  state.rows.clear();
  state.appState = {};
  state.tasks = [];
  state.contacts = [
    { name: 'Anna Jónsdóttir' },
    { name: 'Jón Jónsson' },
    { name: 'Jónína Sveinsdóttir' },
  ];
  invoke.mockClear();
});

describe('an approved task batch is remembered', () => {
  it('persists the user approval and the verified result exactly once', async () => {
    await seedProposalSet();
    const response = await approvalTurn('Create them.');

    expect(state.tasks).toHaveLength(2);
    expect(response?.content).toMatch(/Created 2 tasks/i);

    const messages = storedMessages();
    const userTurn = messages.filter((m) => m.role === 'user' && m.content === 'Create them.');
    const answers = messages.filter(
      (m) => m.role === 'assistant' && /Created 2 tasks/i.test(String(m.content))
    );
    expect(userTurn).toHaveLength(1);
    expect(answers).toHaveLength(1);
    // The durable assistant row carries the same identity the live surface got.
    expect(response?.metadata?.turnMessageIds?.assistantMessageId).toBeTruthy();
    expect(answers[0].messageId).toBe(response?.metadata?.turnMessageIds?.assistantMessageId);
  });

  it('a replay creates zero tasks and persists its own truthful answer', async () => {
    await seedProposalSet();
    await approvalTurn('Create them.');
    const afterFirst = state.tasks.length;

    const replay = await approvalTurn('Create them.');
    expect(state.tasks).toHaveLength(afterFirst);
    expect(replay?.content).toMatch(/nothing left to create|already been created|nothing was duplicated/i);

    const replayAnswers = storedMessages().filter(
      (m) =>
        m.role === 'assistant' &&
        /nothing left to create|already been created|nothing was duplicated/i.test(String(m.content))
    );
    expect(replayAnswers).toHaveLength(1);
  });

  it('a refused approval is never persisted as a success', async () => {
    await seedProposalSet([
      { title: 'Impossible date task', dueDate: '2026-02-31', priority: 'high' },
      { title: 'Ambiguous owner task', assignee: 'Jón', dueDate: '2026-12-02', priority: 'medium' },
    ]);
    const response = await approvalTurn('Create them.');

    expect(state.tasks).toHaveLength(0);
    expect(response?.metadata?.notApplied).toBe(true);
    expect(String(response?.content)).toMatch(/nothing was changed/i);

    const answers = storedMessages().filter((m) => m.role === 'assistant');
    expect(answers).toHaveLength(1);
    expect(String(answers[0].content)).toMatch(/nothing was changed/i);
  });
});
