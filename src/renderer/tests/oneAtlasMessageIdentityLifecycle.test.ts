/**
 * ONE ATLAS Phase B activation blockers A1/A2 — message identity lifecycle.
 *
 * These are INTEGRATION regressions through the REAL `agentController`
 * persistence boundary and the REAL `useNotebookChatStore` bucket, not through
 * `mergeHistoryWithLocal()` alone. They replay the two defects the committed
 * Phase B native acceptance reproduced deterministically:
 *
 *   A1 — the controller persists a user turn at TURN START with a stable id,
 *        while the Notebook's optimistic user bubble stays ID-LESS until the
 *        final response arrives. Navigating away and back mid-stream lets the
 *        durable row and the optimistic row reconcile as two unrelated turns.
 *
 *   A2 — legacy rows are stamped with stable ids when `saveContext` runs, while
 *        the in-memory bucket still holds the earlier ID-LESS copies. A remount
 *        then treats the whole legacy prefix as new content and duplicates it.
 *
 * The invariant under test: ONE logical message keeps ONE stable identity
 * across optimistic display, controller persistence, the in-memory bucket, a
 * navigation/remount and the durable reload — and two genuinely different
 * messages are never conflated by identical text.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const CONV = 'nb_one_atlas_identity';
const KEY = `${CONV}::${A}`;

const state = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  modelGate: null as Promise<void> | null,
  releaseModel: null as null | (() => void),
  modelCalls: 0,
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
      case 'project:list':
        return [{ id: A, name: 'Identity Project', projectNr: 'IDENT-1' }];
      case 'project:get':
        return {
          id: A,
          name: 'Identity Project',
          projectNr: 'IDENT-1',
          status: 'active',
          lifecycle: 'active',
          metadata: {},
        };
      case 'settings:get':
        return { aiProvider: 'ollama', cloudProvider: 'openrouter' };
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
      return { response: 'GATED-ANSWER', content: 'GATED-ANSWER', model: 'local-model' };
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
      content: 'GATED-ANSWER',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
    async *streamChatResponse() {
      state.modelCalls += 1;
      if (state.modelGate) await state.modelGate;
      yield 'GATED-ANSWER';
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
import { conversationStorageId } from '../lib/conversationIdentity';
import { mergeHistoryWithLocal } from '../lib/chatHistoryMerge';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { useNotebookChatStore } from '../store/useNotebookChatStore';

function openModelGate(): () => void {
  let release!: () => void;
  state.modelGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.releaseModel = () => {
    state.modelGate = null;
    release();
  };
  return state.releaseModel;
}

async function waitFor(predicate: () => boolean, label: string, timeout = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function stored(role: 'user' | 'assistant', content: string, messageId?: string, extra?: any) {
  return {
    role,
    content,
    timestamp: new Date(),
    ...(messageId ? { messageId } : {}),
    ...(extra ?? {}),
  };
}

function liveBucket(): any[] {
  return useNotebookChatStore.getState().getMessages(KEY);
}

/**
 * The Notebook panel's own reload path: read the durable row through the REAL
 * controller, convert exactly as `messageFromHistory` does, then merge into the
 * in-memory bucket exactly as the mount effect does.
 */
async function remountNotebook(): Promise<any[]> {
  const context = await agentController.getContext(CONV, A);
  const durable = (context.history ?? []).map((message: any) => ({
    role: message.role,
    content: message.content,
    ...(typeof message.messageId === 'string' ? { messageId: message.messageId } : {}),
    ...(message.kind ? { kind: message.kind } : {}),
    ...(message.metadata ? { metadata: message.metadata } : {}),
    timestamp: new Date(),
  }));
  const store = useNotebookChatStore.getState();
  store.setMessages(KEY, mergeHistoryWithLocal(durable, store.getMessages(KEY)));
  return store.getMessages(KEY);
}

function durableMessages(): any[] {
  return state.rows.get(KEY)?.messages ?? [];
}

function saveForLegacyStamp(context: any): Promise<void> {
  return (agentController as any).saveContext(context);
}

beforeEach(() => {
  state.rows.clear();
  state.modelGate = null;
  state.releaseModel = null;
  state.modelCalls = 0;
  invoke.mockClear();
  useNotebookChatStore.setState({
    messagesByConversation: {},
    isStreaming: {},
    pendingResponse: {},
    transcriptGeneration: {},
    clearingByConversation: {},
    clearAttemptByConversation: {},
    streamAbortByConversation: {},
    pendingTurnByConversation: {},
  } as any);
  try {
    localStorage.clear();
  } catch {
    /* non-browser environment */
  }
  useAiSettingsStore.getState().updateSettings({ aiProvider: 'ollama' });
});

describe('A1 — in-flight operator user-message identity', () => {
  it('gives the optimistic user turn the controller-persisted id before a mid-stream remount', async () => {
    const userText = 'A1 STREAMING TURN';
    // ChatInterface has already displayed the optimistic turn (no id yet) and a
    // streaming placeholder before the controller persists anything.
    useNotebookChatStore.getState().setMessages(KEY, [
      stored('user', userText, undefined, { metadata: { pendingTurnTag: 'turn-1' } }),
      stored('assistant', '', undefined, { metadata: { pendingTurnTag: 'turn-1' } }),
    ]);

    const release = openModelGate();
    const stream = agentController.processMessageStream(userText, {
      userMessage: userText,
      conversationId: CONV,
      projectId: A,
      conversationProjectId: A,
      signal: new AbortController().signal,
      cloudConsentSurface: 'interactive',
    });
    const consuming = (async () => {
      for await (const _chunk of stream) {
        /* drain */
      }
    })();

    // The controller persists the user turn at TURN START, while the model is
    // still gated (i.e. the response has not completed).
    await waitFor(
      () => durableMessages().some((message) => message.role === 'user'),
      'the durable user turn'
    );
    const durableUser = durableMessages().find((message) => message.role === 'user');
    expect(durableUser.messageId).toMatch(/^msg_/);
    // PROVENANCE (2026-11-09) — a durable operator turn carries the ONLY origin
    // allowed to create it and the time it was submitted. Before this, a stored
    // user message had no timestamp, so "this turn appeared at 13:39" could not
    // be correlated with any row and an automated writer left no trace.
    expect(durableUser.origin).toBe('operator');
    expect(typeof durableUser.timestamp).toBe('number');
    expect(Math.abs(durableUser.timestamp - Date.now())).toBeLessThan(120_000);

    // Every live copy of that one logical message must already carry the SAME
    // durable identity — before navigation can reconcile it.
    const beforeRemount = liveBucket();
    expect(beforeRemount.filter((message) => message.role === 'user')).toHaveLength(1);
    expect(beforeRemount.find((message) => message.role === 'user')?.messageId).toBe(
      durableUser.messageId
    );

    // Navigate away and back while the model is STILL streaming.
    const merged = await remountNotebook();
    expect(merged.filter((message) => message.role === 'user')).toHaveLength(1);
    expect(merged.find((message) => message.role === 'user')?.messageId).toBe(
      durableUser.messageId
    );

    release();
    await consuming;

    // Completion must not add a second user bubble or a second identity.
    await remountNotebook();
    const users = liveBucket().filter((message) => message.role === 'user');
    expect(users).toHaveLength(1);
    expect(users[0].messageId).toBe(durableUser.messageId);
    expect(durableMessages().filter((message) => message.role === 'user')).toHaveLength(1);
  });

  it('does not resurrect a turn cleared during that interval', async () => {
    const userText = 'A1 CLEARED MID-TURN';
    useNotebookChatStore.getState().setMessages(KEY, [
      stored('user', userText, undefined, { metadata: { pendingTurnTag: 'turn-clear' } }),
      stored('assistant', '', undefined, { metadata: { pendingTurnTag: 'turn-clear' } }),
    ]);

    const release = openModelGate();
    const stream = agentController.processMessageStream(userText, {
      userMessage: userText,
      conversationId: CONV,
      projectId: A,
      conversationProjectId: A,
      signal: new AbortController().signal,
      cloudConsentSurface: 'interactive',
    });
    const consuming = (async () => {
      for await (const _chunk of stream) {
        /* drain */
      }
    })();

    await waitFor(
      () => durableMessages().some((message) => message.role === 'user'),
      'the durable user turn'
    );

    // The real Clear: durable row emptied, generation advanced; the Notebook
    // store drops its bucket and aborts the owned stream.
    await agentController.clearContext(CONV, A);
    useNotebookChatStore.getState().recordConversationCleared(KEY);

    release();
    await consuming;
    await remountNotebook();

    expect(liveBucket()).toHaveLength(0);
    expect(durableMessages().some((message) => message.role === 'user')).toBe(false);
  });

  it('keeps two different turns with identical text, and their distinct ids, separate', async () => {
    const question = 'SAMA A1 SPURNING';
    const firstModelGate = openModelGate();
    const firstStream = agentController.processMessageStream(question, {
      userMessage: question,
      conversationId: CONV,
      projectId: A,
      conversationProjectId: A,
      signal: new AbortController().signal,
      cloudConsentSurface: 'interactive',
    });
    const first = (async () => {
      for await (const _chunk of firstStream) {
        /* drain */
      }
    })();
    await waitFor(
      () => durableMessages().filter((message) => message.role === 'user').length === 1,
      'the first durable user turn'
    );
    firstModelGate();
    await first;

    const secondModelGate = openModelGate();
    const secondStream = agentController.processMessageStream(question, {
      userMessage: question,
      conversationId: CONV,
      projectId: A,
      conversationProjectId: A,
      signal: new AbortController().signal,
      cloudConsentSurface: 'interactive',
    });
    const second = (async () => {
      for await (const _chunk of secondStream) {
        /* drain */
      }
    })();
    await waitFor(
      () => durableMessages().filter((message) => message.role === 'user').length === 2,
      'the second durable user turn'
    );
    secondModelGate();
    await second;

    // Load the durable transcript into the Notebook bucket, exactly as a remount.
    const context = await agentController.getContext(CONV, A);
    useNotebookChatStore.getState().setMessages(
      KEY,
      (context.history ?? []).map((message: any) => ({
        role: message.role,
        content: message.content,
        ...(message.messageId ? { messageId: message.messageId } : {}),
        timestamp: new Date(),
      }))
    );
    await remountNotebook();

    const liveUsers = liveBucket().filter((message) => message.role === 'user');
    expect(liveUsers).toHaveLength(2);
    expect(liveUsers.every((message) => String(message.content) === question)).toBe(true);
    expect(new Set(liveUsers.map((message) => message.messageId)).size).toBe(2);
    expect(durableMessages().filter((message) => message.role === 'user')).toHaveLength(2);
  });
});

describe('A2 — legacy durable-id stamping versus the live store', () => {
  const LEGACY_USER = 'LEGACY REPEATED USER';
  const LEGACY_ANSWER = 'LEGACY REPEATED ANSWER';

  function seedLegacy(): void {
    state.rows.set(KEY, {
      id: KEY,
      projectId: A,
      messages: [
        stored('user', LEGACY_USER, undefined, { kind: 'user' }),
        stored('assistant', LEGACY_ANSWER, undefined, { kind: 'assistant' }),
        stored('user', LEGACY_USER, undefined, { kind: 'user' }),
        stored('assistant', LEGACY_ANSWER, undefined, { kind: 'assistant' }),
      ],
    });
  }

  it('reflects the stamped durable ids onto the in-memory legacy copies before a remount', async () => {
    seedLegacy();
    const context = await agentController.getContext(CONV, A);
    expect(context.history).toHaveLength(4);
    expect(context.history.every((message: any) => !message.messageId)).toBe(true);
    useNotebookChatStore.getState().setMessages(
      KEY,
      context.history.map((message: any) => ({
        role: message.role,
        content: message.content,
        ...(message.kind ? { kind: message.kind } : {}),
        timestamp: new Date(),
      }))
    );

    // The real persistence boundary stamps every legacy row once.
    await saveForLegacyStamp(context);

    const durable = durableMessages();
    expect(durable).toHaveLength(4);
    expect(durable.every((message) => typeof message.messageId === 'string')).toBe(true);
    expect(new Set(durable.map((message) => message.messageId)).size).toBe(4);

    // The in-memory transcript must carry the SAME ids, position for position,
    // with the repeated legacy text preserved rather than collapsed.
    const live = liveBucket();
    expect(live).toHaveLength(4);
    expect(live.map((message) => message.messageId)).toEqual(
      durable.map((message) => message.messageId)
    );
    expect(live.map((message) => message.content)).toEqual([
      LEGACY_USER,
      LEGACY_ANSWER,
      LEGACY_USER,
      LEGACY_ANSWER,
    ]);

    // Remount: the durable and live copies are ONE turn each.
    const merged = await remountNotebook();
    expect(merged).toHaveLength(4);
    expect(merged.map((message) => message.content)).toEqual([
      LEGACY_USER,
      LEGACY_ANSWER,
      LEGACY_USER,
      LEGACY_ANSWER,
    ]);
    expect(merged.map((message) => message.messageId)).toEqual(
      durable.map((message) => message.messageId)
    );
  });

  it('is idempotent across a second stamp/save and remount', async () => {
    seedLegacy();
    const context = await agentController.getContext(CONV, A);
    useNotebookChatStore.getState().setMessages(
      KEY,
      context.history.map((message: any) => ({
        role: message.role,
        content: message.content,
        timestamp: new Date(),
      }))
    );
    await saveForLegacyStamp(context);
    const firstIds = durableMessages().map((message) => message.messageId);

    const reloaded = await agentController.getContext(CONV, A);
    await saveForLegacyStamp(reloaded);
    const secondIds = durableMessages().map((message) => message.messageId);

    expect(secondIds).toEqual(firstIds);

    const merged = await remountNotebook();
    expect(merged).toHaveLength(4);
    expect(merged.map((message) => message.messageId)).toEqual(firstIds);
    expect(merged.filter((message) => message.role === 'user')).toHaveLength(2);
    expect(merged.filter((message) => message.role === 'assistant')).toHaveLength(2);
  });

  it('does not silently delete legacy ID-less repeated content', async () => {
    seedLegacy();
    const context = await agentController.getContext(CONV, A);
    useNotebookChatStore.getState().setMessages(
      KEY,
      context.history.map((message: any) => ({
        role: message.role,
        content: message.content,
        timestamp: new Date(),
      }))
    );
    await saveForLegacyStamp(context);
    const merged = await remountNotebook();

    expect(merged.filter((message) => message.content === LEGACY_USER)).toHaveLength(2);
    expect(merged.filter((message) => message.content === LEGACY_ANSWER)).toHaveLength(2);
  });

  it('never conflates two different messages that happen to share text', async () => {
    // Same text at DIFFERENT positions with distinct durable ids must remain
    // separate; the live bucket's ID-less copy may only adopt the id at its own
    // position, never a match found by text elsewhere.
    state.rows.set(KEY, {
      id: KEY,
      projectId: A,
      messages: [
        { role: 'user', content: 'SAME TEXT', messageId: 'u-first' },
        { role: 'assistant', content: 'FIRST ANSWER', messageId: 'a-first' },
        { role: 'user', content: 'OTHER', messageId: 'u-other' },
        { role: 'assistant', content: 'SAME TEXT', messageId: 'a-other' },
      ],
    });
    useNotebookChatStore.getState().setMessages(KEY, [
      stored('user', 'SAME TEXT'),
      stored('assistant', 'LIVE FIRST ANSWER'),
      stored('user', 'OTHER'),
      stored('assistant', 'SAME TEXT'),
    ]);

    // The real persistence boundary stamps nothing new here (the durable rows
    // already have ids), but it still reflects them positionally.
    const context = await agentController.getContext(CONV, A);
    await saveForLegacyStamp(context);

    const live = liveBucket();
    expect(live).toHaveLength(4);
    // Position 0 is the SAME message, so it adopts its own durable id.
    expect(live[0].messageId).toBe('u-first');
    // The live answer differs from the durable copy at its own position, so the
    // positional walk stops there and NEVER attaches a later message's id by
    // identical text.
    expect(live[1].messageId).toBeUndefined();
    expect(live[2].messageId).toBeUndefined();
    expect(live[3].messageId).toBeUndefined();
    for (const message of live) {
      expect(message.messageId).not.toBe('a-other');
      expect(message.messageId).not.toBe('a-first');
      expect(message.messageId).not.toBe('u-other');
    }
  });
});
