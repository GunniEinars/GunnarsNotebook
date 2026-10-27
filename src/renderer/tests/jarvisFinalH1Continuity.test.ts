/**
 * FINAL H1 follow-up — a typed Notebook "Extract Tasks" operation must take
 * precedence over an unrelated workflow proposal set in the same conversation.
 *
 * The focused reviewer reproduced a MEDIUM functional failure: with a proposal
 * set already recorded, `decideContinuityTurn` classified the app-owned
 * operation instruction ("Búðu til verkþætti úr greiningunni.") as an `apply`,
 * so `apply_workflow_proposals` was refused and NO task was created. The typed
 * operation is a complete instruction and must run the controlled create-task
 * path in the selected canonical project only.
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

const PROJECT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECTS = [
  { id: PROJECT_A, name: 'Ambient Project', lifecycle: 'active', status: 'active' },
  { id: PROJECT_B, name: 'Selected Project', lifecycle: 'active', status: 'active' },
];

const state = vi.hoisted(() => ({
  tasks: [] as Array<Record<string, any>>,
  taskCreates: [] as Array<Record<string, any>>,
}));

/** The conversation already carries a proposal set from an earlier turn. */
const PROPOSAL_SET = {
  setId: 'P1',
  kind: 'rfi',
  createdAt: Date.now() - 60_000,
  projectId: PROJECT_B,
  version: 1,
  items: [
    {
      itemId: 'P1.1',
      kind: 'rfi',
      title: 'Synthetic earlier proposal',
      payload: { subject: 'Synthetic earlier proposal' },
      state: 'proposed',
    },
  ],
};

const CONVERSATION_ID = 'h1-final-continuity';

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    if (command === 'project:list') return PROJECTS;
    if (command === 'project:get') return PROJECTS.find((p) => p.id === String(args ?? '')) ?? null;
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
    if (command === 'appState:get') {
      const key = String(args?.key ?? '');
      if (!key.startsWith('assistant_focus_v1:')) return null;
      return JSON.stringify({
        conversationId: CONVERSATION_ID,
        updatedAt: Date.now(),
        entities: [],
        source: 'user',
        workflow: {
          version: 1,
          updatedAt: Date.now() - 60_000,
          projectId: PROJECT_B,
          activeProposalSetId: 'P1',
          nextId: 2,
          referents: [],
          proposalSets: [PROPOSAL_SET],
        },
      });
    }
    if (command === 'appState:set') return true;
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
  buildNotebookOperationPrompt,
  notebookOperationFromAnalysis,
  notebookOperationInstruction,
} from '../lib/notebookTurnOperation';
import { decideContinuityTurn } from '../lib/atlasRuntime/continuityTurn';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { emptyWorkflowState, recordProposalSet } from '../lib/atlasRuntime/workflowContinuity';
import { seedConversationCloudConsent } from './cloudConsentTestUtils';

function action(tool: string, args: Record<string, unknown>): string {
  return '```action\n' + JSON.stringify({ tool, args }) + '\n```';
}

async function runOperation(modelAction: string | null) {
  const operation = notebookOperationFromAnalysis(
    'Action item: the contractor must confirm the lift-pit detail by Friday.',
    PROJECT_B,
  );
  cloudReply.value = modelAction ?? 'OK';
  const executed: string[] = [];
  const realExecute = toolExecutor.execute.bind(toolExecutor);
  const spy = vi.spyOn(toolExecutor, 'execute').mockImplementation(async (call: any, context: any) => {
    executed.push(String(call?.name ?? ''));
    return realExecute(call, context);
  });
  try {
    const stream = agentController.processMessageStream(buildNotebookOperationPrompt(operation), {
      userMessage: notebookOperationInstruction(operation),
      turnOperation: operation,
      conversationId: CONVERSATION_ID,
      // The ambient Notebook project. The SELECTED project is B.
      projectId: PROJECT_A,
    });
    const chunks: any[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    return { chunks, executed, final: chunks[chunks.length - 1] };
  } finally {
    spy.mockRestore();
  }
}

beforeEach(() => {
  useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter', cloudProvider: 'openrouter' });
  startJarvisFromChat.mockClear();
  invoke.mockClear();
  state.tasks = [];
  state.taskCreates = [];
  cloudReply.value = 'OK';
  // The suite's subject is the Extract-Tasks project binding, not consent.
  // The ambient project is A and the bound operation selects B.
  seedConversationCloudConsent(CONVERSATION_ID, PROJECT_A);
  seedConversationCloudConsent(CONVERSATION_ID, PROJECT_B);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('final H1 — Extract Tasks beats an unrelated continuity proposal set', () => {
  it('creates tasks in the SELECTED project and never applies the proposal set', async () => {
    const { executed, final } = await runOperation(
      action('create_task', { title: 'Confirm lift-pit detail', priority: 'high' }),
    );

    expect(executed).not.toContain('apply_workflow_proposals');
    expect(state.taskCreates).toHaveLength(1);
    expect(state.taskCreates[0].projectId).toBe(PROJECT_B);
    expect(state.tasks.map((t) => t.projectId)).toEqual([PROJECT_B]);
    expect(String(final?.content ?? '')).not.toContain('Nothing was changed');
  });

  it('still refuses any operation beyond creating tasks in the selected project', async () => {
    const { executed } = await runOperation(action('delete_project', { id: PROJECT_A }));

    expect(executed).not.toContain('apply_workflow_proposals');
    expect(executed).not.toContain('delete_project');
    expect(state.taskCreates).toHaveLength(0);
  });

  it('normal continuity for an ordinary user message is unchanged', () => {
    const now = Date.now();
    const withSet = recordProposalSet(emptyWorkflowState(now), {
      kind: 'rfi',
      projectId: PROJECT_B,
      objective: 'Earlier proposals',
      items: [
        { kind: 'rfi', title: 'Earlier proposal', payload: { subject: 'Earlier proposal' } },
      ],
      now,
    }).state;
    const decision = decideContinuityTurn({
      message: 'Búðu til þau.',
      intent: classifyTurn('Búðu til þau.'),
      state: withSet,
      activeProjectId: PROJECT_B,
    });
    expect(decision.mode).toBe('apply');
  });
});
