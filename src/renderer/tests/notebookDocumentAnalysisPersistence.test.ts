/**
 * PHASE A F4 — a document-analysis turn is durable under the STABLE Notebook
 * identity.
 *
 * The model may (and does) run on an ephemeral `doc_analysis_*` conversation so
 * a failed retry cannot poison the visible history. But the user-visible turn
 * must reload after navigation / a simulated restart, so the controller writes
 * it ONCE into `nb_<knowledgeBaseId>::<projectId>`:
 *
 *   - the operator's own request (never the internal analysis prompt);
 *   - the visible answer;
 *   - the document references the turn was built from.
 *
 * A cancelled turn writes nothing and can never be read back as a completed
 * analysis.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const KB = 'kb-phase-a-f4';
const VISIBLE = `nb_${KB}::${A}`;

const state = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  saves: [] as any[],
  savesFailed: false,
  ollamaCalls: 0,
  ollamaGate: null as Promise<void> | null,
}));

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    switch (command) {
      case 'ai:getConversation': {
        const id = String(args);
        return state.rows.get(id) ?? null;
      }
      case 'ai:saveConversation': {
        if (state.savesFailed) throw new Error('injected durable write failure');
        const id = String(args?.id);
        const row = {
          id,
          projectId: args?.projectId ?? null,
          messages: Array.isArray(args?.messages) ? args.messages : [],
        };
        state.rows.set(id, row);
        state.saves.push(row);
        return { success: true, id };
      }
      case 'ai:clearConversation':
        state.rows.delete(String(args));
        return true;
      case 'project:list':
        return [{ id: A, name: 'Alpha Phase A', projectNr: 'PHASE-A', status: 'active', lifecycle: 'active' }];
      case 'project:get':
        return { id: A, name: 'Alpha Phase A', projectNr: 'PHASE-A', status: 'active', lifecycle: 'active' };
      case 'settings:get':
        return { aiProvider: 'ollama', cloudProvider: 'openrouter' };
      case 'knowledgebase:getDocumentContent':
        return { content: 'DOCUMENT BODY, with punctuation. '.repeat(20) };
      case 'ai:llamacppHealth':
        return { healthy: true, backend: 'llamacpp' };
      case 'task:list':
      case 'risk:list':
      case 'rfi:list':
      case 'co:list':
      case 'deliverable_list':
      case 'meetingMinutes:list':
      case 'coordinationMilestone:list':
      case 'coordinationInterface:list':
      case 'entity_link_list':
      case 'agent_approval_list':
      case 'ingestJob:list':
        return [];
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
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => ({
      content: 'LOCAL CHAT',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
    async *streamChatResponse() {
      state.ollamaCalls += 1;
      if (state.ollamaGate) await state.ollamaGate;
      yield 'The key decision is to pour the slab on Monday. ';
      yield 'The owner is Anna.';
    },
  },
}));

vi.mock('../lib/ragService', () => ({
  ragService: {
    isRAGEnabled: () => false,
    query: vi.fn(async () => ({ success: false })),
    detectRAGQuery: () => false,
  },
}));

import { agentController } from '../lib/agentController';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import {
  buildNotebookOperationPrompt,
  notebookOperationInstruction,
  type NotebookTurnOperation,
} from '../lib/notebookTurnOperation';

function analysisPrompt(query: string): string {
  return [
    '[DOCUMENT ANALYSIS MODE]',
    'Analyze the document content below.',
    '',
    'Documents: Doc One',
    '',
    '[DOCUMENT: Doc One]',
    'DOCUMENT BODY, with punctuation. '.repeat(20),
    '',
    '---',
    '',
    `User question: ${query}`,
    '',
    'Answer using ONLY information from the documents.',
    '',
    'OUTPUT FORMAT (CRITICAL): Wrap your ENTIRE analysis in these XML tags:',
    '<RESULT>',
    '[your full markdown analysis here]',
    '</RESULT>',
  ].join('\n');
}

async function runTurn(options: {
  query: string;
  signal?: AbortSignal;
  modelConversation: string;
  onChunk?: () => void;
}): Promise<any[]> {
  const chunks: any[] = [];
  const stream = agentController.processMessageStream(analysisPrompt(options.query), {
    userMessage: options.query,
    conversationId: options.modelConversation,
    projectId: A,
    conversationProjectId: A,
    knowledgeBaseId: KB,
    documentsSelected: true,
    sourceDocuments: [{ id: 'doc-1', name: 'Doc One', type: 'pdf' }],
    // F4 — the visible identity. The model conversation stays ephemeral.
    visibleConversationId: `nb_${KB}`,
    visibleConversationProjectId: A,
    signal: options.signal,
    cloudConsentSurface: 'interactive',
    cloudConsentConversationId: `nb_${KB}`,
  });
  for await (const chunk of stream) {
    chunks.push(chunk);
    options.onChunk?.();
  }
  return chunks;
}

async function runOperationTurn(operation: NotebookTurnOperation): Promise<any[]> {
  const chunks: any[] = [];
  const prompt = buildNotebookOperationPrompt(operation);
  const stream = agentController.processMessageStream(prompt, {
    userMessage: notebookOperationInstruction(operation),
    turnOperation: operation,
    conversationId: `doc_analysis_${Date.now()}`,
    projectId: A,
    conversationProjectId: A,
    knowledgeBaseId: KB,
    documentsSelected: true,
    sourceDocuments: [{ id: 'doc-1', name: 'Doc One', type: 'pdf' }],
    visibleConversationId: `nb_${KB}`,
    visibleConversationProjectId: A,
    cloudConsentSurface: 'interactive',
    cloudConsentConversationId: `nb_${KB}`,
  });
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

beforeEach(() => {
  state.rows.clear();
  state.saves.length = 0;
  state.savesFailed = false;
  state.ollamaCalls = 0;
  state.ollamaGate = null;
  invoke.mockClear();
  try {
    localStorage.clear();
  } catch {
    /* non-browser environment */
  }
  useAtlasContextStore.getState().setSurfaceProject(null);
  useAiSettingsStore.getState().updateSettings({ aiProvider: 'ollama' });
});

describe('F4 — document-analysis persistence under the stable Notebook identity', () => {
  it('persists the visible request, answer and references ONCE under nb_<kb>', async () => {
    const query = 'What are the key decisions?';
    await runTurn({ query, modelConversation: `doc_analysis_${Date.now()}` });

    const ephemeralSaves = state.saves.filter((row) => String(row.id).startsWith('doc_analysis_'));
    expect(ephemeralSaves).toHaveLength(0);

    const visibleSaves = state.saves.filter((row) => row.id === VISIBLE);
    expect(visibleSaves).toHaveLength(1);
    const messages = visibleSaves[0].messages;
    const user = messages.find((message: any) => message.role === 'user');
    const assistant = messages.find((message: any) => message.role === 'assistant');
    expect(messages.filter((message: any) => message.role === 'user')).toHaveLength(1);
    expect(user.content).toBe(query);
    // The internal analysis prompt is NEVER an ordinary user message.
    expect(user.content).not.toContain('[DOCUMENT ANALYSIS MODE]');
    expect(user.content).not.toContain('OUTPUT FORMAT');
    expect(assistant.content).toBeTruthy();
    expect(assistant.content).not.toContain('[DOCUMENT ANALYSIS MODE]');
    expect(assistant.documentReferences).toEqual(['Doc One']);
    expect(visibleSaves[0].projectId).toBe(A);
  });

  it('a typed operation persists the operator instruction ONCE, never the composed prompt', async () => {
    const operation: NotebookTurnOperation = {
      kind: 'extract_tasks',
      projectId: A,
      analysisContent:
        'Action item: pour the slab on Monday. Owner: Anna. Action item: order rebar.',
    };
    await runOperationTurn(operation);

    const visibleSaves = state.saves.filter((row) => row.id === VISIBLE);
    expect(visibleSaves).toHaveLength(1);
    const messages = visibleSaves[0].messages;
    const userMessages = messages.filter((message: any) => message.role === 'user');
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0].content).toBe(notebookOperationInstruction(operation));
    // The model prompt carries the internal action-format instructions. It is
    // DATA for the model, never a second visible user message.
    expect(userMessages[0].content).not.toContain('For each action item found');
  });

  it('never adds the composed model prompt as a second visible user message', async () => {
    const instruction = 'Búðu til verkþætti úr greiningunni.';
    const context: any = {
      conversationId: 'doc_analysis_phase_b',
      projectId: A,
      history: [
        { role: 'user', kind: 'user', content: instruction, messageId: 'operator-entry' },
      ],
      // The native one-shot path proved this can differ from the pushed entry.
      activeUserMessageId: 'a-different-id',
      visibleConversationId: `nb_${KB}`,
      visibleConversationProjectId: A,
      visibleConversationClearEpoch: 0,
    };
    await (agentController as any).updateContext(
      context,
      `${instruction}\n\nFor each action item found, use this EXACT format: ...`,
      { content: 'ANSWER', agentName: 'Atlas', toolCalls: [], metadata: {} }
    );

    const userMessages = context.history.filter((entry: any) => entry.role === 'user');
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0].content).toBe(instruction);
  });

  it('reloads the finished turn after navigation (a fresh readable context)', async () => {
    const query = 'What are the key decisions?';
    await runTurn({ query, modelConversation: `doc_analysis_${Date.now()}` });

    // Simulated restart: a fresh read of the STABLE identity, exactly what the
    // Notebook panel does when it remounts.
    const context = await agentController.getContext(`nb_${KB}`, A);
    const contents = context.history.map((message) => message.content);
    expect(contents).toContain(query);
    expect(contents.some((content) => content.includes('key decision'))).toBe(true);
    expect(contents.join('\n')).not.toContain('[DOCUMENT ANALYSIS MODE]');
  });

  it('a cancelled turn writes nothing and is not represented as a completed analysis', async () => {
    const controller = new AbortController();
    const query = 'Summarize this document.';
    await runTurn({
      query,
      modelConversation: `doc_analysis_${Date.now()}`,
      signal: controller.signal,
      onChunk: () => controller.abort(),
    });

    const visibleSaves = state.saves.filter((row) => row.id === VISIBLE);
    expect(visibleSaves).toHaveLength(0);
    const context = await agentController.getContext(`nb_${KB}`, A);
    expect(context.history.map((message) => message.content)).not.toContain(query);
  });

  it('a Clear during the analysis refuses the stale visible save', async () => {
    const query = 'Summarize this document.';
    const saveVisibleSpy = vi.spyOn(agentController as any, 'appendTurnEntries');
    let release!: () => void;
    state.ollamaGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const turn = runTurn({ query, modelConversation: `doc_analysis_${Date.now()}` });
    // Wait until the model is actually answering, then clear the visible row.
    while (state.ollamaCalls === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await agentController.clearContext(`nb_${KB}`, A);
    release();
    await turn;

    // The completion really reached the visible-persistence boundary; the
    // clear generation is what refused the write (not an absent code path).
    expect(saveVisibleSpy).toHaveBeenCalledTimes(1);
    saveVisibleSpy.mockRestore();
    const row = state.rows.get(VISIBLE);
    expect(row?.messages ?? []).toEqual([]);
    expect(
      state.saves
        .filter((saved) => saved.id === VISIBLE)
        .some((saved) => saved.messages.some((message: any) => message.content === query))
    ).toBe(false);
  });

  it('a remount/reload neither writes nor duplicates the finished turn', async () => {
    const query = 'What are the key decisions?';
    await runTurn({ query, modelConversation: `doc_analysis_${Date.now()}` });
    const first = state.saves.filter((row) => row.id === VISIBLE);
    expect(first).toHaveLength(1);
    expect(first[0].messages.filter((message: any) => message.role === 'user')).toHaveLength(1);

    const savesBefore = state.saves.length;
    // A remount reads; it does not write.
    await agentController.getContext(`nb_${KB}`, A);
    expect(state.saves.length).toBe(savesBefore);

    const after = state.saves.filter((row) => row.id === VISIBLE);
    expect(after).toHaveLength(1);
    expect(after[0].messages.filter((message: any) => message.role === 'user')).toHaveLength(1);
  });
});
