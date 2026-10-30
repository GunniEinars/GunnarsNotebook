/**
 * Phase B — the durable ids of a turn reach the live surface.
 *
 * The merge can only reconcile a truncated durable answer with the complete
 * in-memory answer if the controller publishes the identity it just wrote. This
 * drives the real `updateContext` persistence boundary (only IPC is mocked) and
 * pins the contract `response.metadata.turnMessageIds` the chat reads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';

const state = vi.hoisted(() => ({
  rows: new Map<string, any>(),
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string, args?: any) => {
      if (command === 'ai:getConversation') return state.rows.get(String(args)) ?? null;
      if (command === 'ai:saveConversation') {
        state.rows.set(String(args?.id), {
          id: args?.id,
          projectId: args?.projectId ?? null,
          messages: Array.isArray(args?.messages) ? args.messages : [],
        });
        return { success: true, id: args?.id };
      }
      if (command === 'ai:clearConversation') {
        state.rows.delete(String(args));
        return true;
      }
      return null;
    }),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => false,
    getModel: () => 'local-model',
    getProvider: () => 'ollama',
    getProviderName: () => 'ollama',
    async *streamChat() {
      yield 'unused';
    },
    async chat() {
      return { response: 'unused', content: 'unused', model: 'local-model' };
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
    checkHealth: vi.fn(async () => ({ healthy: false, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => ({
      content: '',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
    async *streamChatResponse() {
      yield '';
    },
  },
}));

import { agentController } from '../lib/agentController';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

function contextFor(overrides: Record<string, any> = {}) {
  return {
    conversationId: 'nb_phase_b_identity',
    projectId: A,
    conversationProjectId: A,
    history: [{ role: 'user', kind: 'user', content: 'Q', messageId: 'u-explicit' }],
    activeUserMessageId: 'u-explicit',
    ...overrides,
  } as any;
}

function responseFor(content: string, metadata: Record<string, any> = {}) {
  return { content, agentName: 'Atlas', toolCalls: [], metadata } as any;
}

async function update(context: any, response: any, userInput = 'Q') {
  await (agentController as any).updateContext(context, userInput, response);
}

beforeEach(() => {
  state.rows.clear();
  try {
    localStorage.clear();
  } catch {
    /* non-browser environment */
  }
  useAiSettingsStore.getState().updateSettings({ aiProvider: 'ollama' });
});

describe('Phase B — durable turn identity reaches the live surface', () => {
  it('publishes the durable user and assistant message ids', async () => {
    const context = contextFor();
    const response = responseFor('THE ANSWER');
    await update(context, response);

    const ids = response.metadata.turnMessageIds;
    expect(ids.userMessageId).toBe('u-explicit');
    const assistant = context.history.find((entry: any) => entry.role === 'assistant');
    expect(assistant).toBeTruthy();
    expect(ids.assistantMessageId).toBe(assistant.messageId);
    expect(assistant.messageId).toMatch(/^msg_/);
  });

  it('publishes the separate claim-correction id and keeps the answer without it', async () => {
    const correction = '\n\n⚠️ Leiðrétting: Ekkert var gert. Nothing was changed.';
    const context = contextFor();
    const response = responseFor(`${'THE ANSWER'}${correction}`, {
      claimCorrection: correction,
      answerWithoutCorrection: 'THE ANSWER',
    });
    await update(context, response);

    const ids = response.metadata.turnMessageIds;
    const assistants = context.history.filter((entry: any) => entry.role === 'assistant');
    expect(assistants).toHaveLength(2);
    const answer = assistants.find((entry: any) => entry.kind === 'assistant');
    const correctionEntry = assistants.find((entry: any) => entry.kind === 'claim_correction');
    expect(answer.content).toBe('THE ANSWER');
    expect(correctionEntry.content).toBe(correction);
    expect(ids.assistantMessageId).toBe(answer.messageId);
    expect(ids.correctionMessageId).toBe(correctionEntry.messageId);
  });

  it('assigns an id to the operator entry when updateContext creates it', async () => {
    const context = contextFor({
      history: [],
      activeUserMessageId: undefined,
    });
    const response = responseFor('ANSWER TWO');
    await update(context, response, 'NEW QUESTION');

    const user = context.history.find((entry: any) => entry.role === 'user');
    expect(user.content).toBe('NEW QUESTION');
    expect(response.metadata.turnMessageIds.userMessageId).toBe(user.messageId);
    expect(response.metadata.turnMessageIds.userMessageId).toMatch(/^msg_/);
  });

  it('never publishes an assistant id for an empty answer', async () => {
    const context = contextFor();
    const response = responseFor(''); // an empty answer writes no assistant entry
    await update(context, response);

    const ids = response.metadata.turnMessageIds;
    expect(ids.userMessageId).toBe('u-explicit');
    expect(ids.assistantMessageId).toBeUndefined();
    expect(context.history.some((entry: any) => entry.role === 'assistant')).toBe(false);
  });
});
