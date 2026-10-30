/**
 * PHASE A — PRE-DISPATCH LIFECYCLE (final blocker correction).
 *
 * A manually submitted Notebook turn spends an arbitrary amount of time in
 * preparation (RAG, document-content reads, map-reduce) before the controller
 * is reached. These tests drive the REAL `ChatInterface` and the REAL
 * `agentController` history/scope surface (only IPC transports, providers and
 * the model stream are mocked) and prove:
 *
 *   - ordinary navigation/unmount during preparation does NOT abandon a
 *     submitted turn; it completes once, into its OWN Notebook/project bucket;
 *   - an explicit Stop, a durable Clear and a failed authority re-validation
 *     still refuse dispatch, and never leave an orphan bubble or an empty
 *     assistant placeholder shadowing the durable transcript;
 *   - one-shot operations stay exactly-once (F2);
 *   - the surface is usable again after a refusal.
 *
 * The PREPARATION DELAYS are real ones: `knowledgebase:getDocumentContent` (a
 * source-grounded turn) and the local per-document map-reduce stream.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { KnowledgeBaseDocument } from '@/shared/types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const KB = 'kb-predispatch';
const CONV = `nb_${KB}`;
const KEY_A = `${CONV}::${A}`;
const KEY_B = `${CONV}::${B}`;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const state = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  projects: [] as Array<{ id: string; name: string; projectNr: string }>,
  provider: 'openrouter',
  docGate: null as Promise<any> | null,
  mapGate: null as Promise<void> | null,
  ragGate: null as Promise<void> | null,
  clearCalls: [] as string[],
}));

const toastCalls = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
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
        state.clearCalls.push(String(args));
        state.rows.delete(String(args));
        return true;
      }
      if (command === 'project:list') return state.projects;
      if (command === 'settings:get') {
        return { aiProvider: state.provider, cloudProvider: 'openrouter' };
      }
      if (command === 'knowledgebase:getDocumentContent') {
        if (state.docGate) return state.docGate;
        return { content: 'DOCUMENT BODY TEXT, long enough to be usable. '.repeat(4) };
      }
      if (command === 'ai:llamacppHealth') return { healthy: false, backend: 'llamacpp' };
      if (command === 'ingestJob:list') return [];
      return null;
    }),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => true,
    getModel: () => 'synthetic-cloud-model',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async *streamChat() {
      yield 'cloud';
    },
    async chat() {
      return { response: 'cloud', content: 'cloud', model: 'synthetic-cloud-model' };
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

vi.mock('../lib/visionInput', () => ({
  cloudNativeVisionAvailable: () => false,
  describeImagesForChat: vi.fn(async () => ''),
  isImageDocument: () => false,
  resolveDocumentsForVision: vi.fn(async () => ({ images: [], skipped: 0 })),
  renderAttachedImagesForPrompt: () => '',
}));

vi.mock('../lib/ragService', () => ({
  ragService: {
    isRAGEnabled: () => false,
    query: vi.fn(async () => {
      if (state.ragGate) await state.ragGate;
      return { success: false };
    }),
    detectRAGQuery: () => false,
  },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => ({
      content: 'local',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
    async *streamChatResponse() {
      if (state.mapGate) await state.mapGate;
      yield '<RESULT>Map-stage summary</RESULT>';
    },
  },
}));

vi.mock('../lib/atlasInteractionSignal', () => ({
  notifyOperatorAtlasInteraction: vi.fn(),
}));

vi.mock('../components/ui/toast', () => ({
  useToast: () => toastCalls,
  ToastProvider: ({ children }: { children: unknown }) => children,
}));

vi.mock('../components/ai/JarvisWorkflowPanel', () => ({
  JarvisWorkflowPanel: () => null,
}));

import '../i18n';
import { ChatInterface } from '../components/ai/ChatInterface';
import { agentController } from '../lib/agentController';
import {
  notebookSurface,
  createAtlasOneShotDispatch,
  type AtlasOneShotDispatch,
  type AtlasSurfaceContext,
} from '../lib/atlasSurfaceContext';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { useGlobalChatClearStore } from '../store/useGlobalChatClearStore';
import { useNotebookChatStore } from '../store/useNotebookChatStore';

vi.spyOn(agentController, 'getWarmupStatus').mockReturnValue({ isWarmingUp: false } as any);
vi.spyOn(agentController, 'getServerStatus').mockResolvedValue([] as any);
const processStreamSpy = vi.spyOn(agentController as any, 'processMessageStream');

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush(times = 10) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function renderSurface(surface: AtlasSurfaceContext) {
  if (!root) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() => {
    root!.render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/notebook'] },
        createElement(ChatInterface, { surface })
      )
    );
  });
}

function bodyText(): string {
  return document.body.textContent ?? '';
}

function unmountSurface() {
  act(() => root?.unmount());
  root = null;
  if (host) host.remove();
  host = null;
  document.body.innerHTML = '';
}

async function typeAndSend(text: string) {
  const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value'
  )!.set!;
  act(() => {
    setter.call(textarea, text);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const sendButton = textarea.nextElementSibling as HTMLButtonElement;
  act(() => sendButton.click());
  await flush();
}

function clickSendOrStop() {
  const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
  act(() => (textarea.nextElementSibling as HTMLButtonElement).click());
}

function clickClear() {
  const button = document.querySelector(
    'button[title="Clear chat history"]'
  ) as HTMLButtonElement | null;
  expect(button, 'Clear chat history button').toBeTruthy();
  act(() => button!.click());
}

function confirmClear() {
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog).toBeTruthy();
  const button = Array.from(dialog!.querySelectorAll('button')).find(
    (candidate) => (candidate.textContent ?? '').trim() === 'Clear'
  ) as HTMLButtonElement | undefined;
  expect(button, 'Clear confirm button').toBeTruthy();
  act(() => button!.click());
}

function doc(id: string, name: string, content = ''): KnowledgeBaseDocument {
  return { id, name, type: 'pdf', content } as KnowledgeBaseDocument;
}

const LONG_CONTENT = 'Document body sentence, with punctuation. '.repeat(10);

function sourceGroundedSurface(extra: Partial<Parameters<typeof notebookSurface>[0]> = {}) {
  return notebookSurface({
    knowledgeBaseId: KB,
    projectId: A,
    documents: [doc('d1', 'Doc One')],
    selectedDocuments: [doc('d1', 'Doc One')],
    ...extra,
  });
}

beforeEach(() => {
  state.rows.clear();
  state.projects = [
    { id: A, name: 'Alpha Pre-dispatch', projectNr: 'PRE-A' },
    { id: B, name: 'Bravo Pre-dispatch', projectNr: 'PRE-B' },
  ];
  state.provider = 'openrouter';
  state.docGate = null;
  state.mapGate = null;
  state.ragGate = null;
  state.clearCalls.length = 0;
  toastCalls.error.mockClear();
  toastCalls.warning.mockClear();
  toastCalls.success.mockClear();
  toastCalls.info.mockClear();
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  useAtlasContextStore.getState().setSurfaceProject(null);
  useGlobalChatClearStore.setState({
    clearingByIdentity: {},
    attemptByIdentity: {},
    generationByIdentity: {},
  } as any);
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

  state.rows.set(KEY_A, {
    projectId: A,
    messages: [{ role: 'user', kind: 'user', content: 'DURABLE ALPHA HISTORY' }],
  });
  state.rows.set(KEY_B, {
    projectId: B,
    messages: [{ role: 'user', kind: 'user', content: 'DURABLE BRAVO HISTORY' }],
  });

  processStreamSpy.mockReset();
  processStreamSpy.mockImplementation(async function* () {
    yield 'MODEL ANSWER';
    yield { content: 'MODEL ANSWER', agentName: 'Atlas', toolCalls: [], metadata: {} };
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  if (host) host.remove();
  host = null;
  document.body.innerHTML = '';
  processStreamSpy.mockReset();
});

function storedMessages(key: string) {
  return useNotebookChatStore.getState().getMessages(key);
}

describe('Pre-dispatch lifecycle — a submitted turn survives navigation', () => {
  it('document-content preparation across leave/return dispatches exactly once, into its own bucket', async () => {
    const gate = deferred<any>();
    state.docGate = gate.promise;

    renderSurface(sourceGroundedSurface());
    await flush(6);
    expect(bodyText()).toContain('DURABLE ALPHA HISTORY');

    await typeAndSend('What does the document say?');
    // Still preparing: nothing reached the controller yet.
    expect(processStreamSpy).not.toHaveBeenCalled();

    // Ordinary navigation: the panel goes away entirely.
    unmountSurface();
    gate.resolve({ content: LONG_CONTENT });
    await flush(12);
    expect(processStreamSpy).toHaveBeenCalledTimes(1);
    const options = processStreamSpy.mock.calls[0][1] as any;
    expect(options.projectId).toBe(A);
    expect(options.knowledgeBaseId).toBe(KB);

    // Return: the turn's messages are the SAME bucket, with the answer applied.
    renderSurface(sourceGroundedSurface());
    await flush(10);

    expect(bodyText()).toContain('DURABLE ALPHA HISTORY');
    expect(bodyText()).toContain('What does the document say?');
    expect(bodyText()).toContain('MODEL ANSWER');
    expect(processStreamSpy).toHaveBeenCalledTimes(1);

    const messages = storedMessages(KEY_A);
    expect(messages.filter((m) => m.content === 'What does the document say?')).toHaveLength(1);
    expect(messages.filter((m) => m.role === 'assistant' && !m.content)).toHaveLength(0);
  });

  it('local map-reduce preparation across leave/return also dispatches exactly once', async () => {
    state.provider = 'ollama';
    const gate = deferred<void>();
    state.mapGate = gate.promise;

    const surface = notebookSurface({
      knowledgeBaseId: KB,
      projectId: A,
      documents: [doc('d1', 'Doc One', LONG_CONTENT), doc('d2', 'Doc Two', LONG_CONTENT)],
      selectedDocuments: [
        doc('d1', 'Doc One', LONG_CONTENT),
        doc('d2', 'Doc Two', LONG_CONTENT),
      ],
    });

    renderSurface(surface);
    await flush(6);
    await typeAndSend('Summarize the documents');
    expect(processStreamSpy).not.toHaveBeenCalled();

    unmountSurface();
    gate.resolve();
    await flush(16);
    expect(processStreamSpy).toHaveBeenCalledTimes(1);

    renderSurface(surface);
    await flush(10);
    expect(bodyText()).toContain('MODEL ANSWER');
    expect(bodyText()).not.toContain('DURABLE BRAVO HISTORY');
    expect(processStreamSpy).toHaveBeenCalledTimes(1);
  });

  it('project A -> B during preparation never leaks A content into B', async () => {
    const gate = deferred<any>();
    state.docGate = gate.promise;

    renderSurface(sourceGroundedSurface());
    await flush(6);
    await typeAndSend('What does the document say?');
    expect(processStreamSpy).not.toHaveBeenCalled();

    // Switch the mounted surface to project B. This is navigation, not a
    // cancellation: the operation stays pinned to the identity it resolved.
    renderSurface(
      notebookSurface({
        knowledgeBaseId: KB,
        projectId: B,
        documents: [],
        selectedDocuments: [],
      })
    );
    await flush(8);
    expect(bodyText()).toContain('DURABLE BRAVO HISTORY');
    // B's transcript is B's. (The composer keeps the same instance's draft —
    // that is not conversation content and is not stored in B's bucket.)
    expect(storedMessages(KEY_B)).toHaveLength(1);
    expect(storedMessages(KEY_B)[0].content).toBe('DURABLE BRAVO HISTORY');

    gate.resolve({ content: LONG_CONTENT });
    await flush(14);
    expect(processStreamSpy).toHaveBeenCalledTimes(1);
    expect((processStreamSpy.mock.calls[0][1] as any).projectId).toBe(A);

    // B's bucket never received A's turn or answer.
    expect(
      storedMessages(KEY_B).some((m) => m.content.includes('What does the document say?'))
    ).toBe(false);
    expect(storedMessages(KEY_B).some((m) => m.content.includes('MODEL ANSWER'))).toBe(false);
    expect(bodyText()).not.toContain('MODEL ANSWER');

    // Returning to A shows the one correct turn and its answer.
    renderSurface(sourceGroundedSurface());
    await flush(10);
    expect(bodyText()).toContain('What does the document say?');
    expect(bodyText()).toContain('MODEL ANSWER');
    expect(bodyText()).not.toContain('DURABLE BRAVO HISTORY');
    expect(processStreamSpy).toHaveBeenCalledTimes(1);
  });

  it('a one-shot operation stays exactly-once across a pre-dispatch navigation', async () => {
    // The RAG pass runs on every pre-dispatch turn, including one that starts
    // before settings finish hydrating, so it is the reliable delay here.
    const gate = deferred<void>();
    state.ragGate = gate.promise;
    const dispatch: AtlasOneShotDispatch = createAtlasOneShotDispatch();
    const surface = sourceGroundedSurface({
      oneShot: { autoSendQuery: 'What does the document say?', autoSendNonce: 1, dispatch },
    });

    renderSurface(surface);
    await flush(10);
    expect(processStreamSpy).not.toHaveBeenCalled();

    unmountSurface();
    gate.resolve();
    await flush(14);
    expect(processStreamSpy).toHaveBeenCalledTimes(1);
    expect(dispatch.isHandled(1)).toBe(true);

    renderSurface(surface);
    await flush(12);
    expect(processStreamSpy).toHaveBeenCalledTimes(1);
  });
});

describe('Pre-dispatch lifecycle — genuine cancellation still refuses dispatch', () => {
  it('Stop issued after a remount, while preparation is still running, dispatches nothing', async () => {
    const gate = deferred<any>();
    state.docGate = gate.promise;

    renderSurface(sourceGroundedSurface());
    await flush(6);
    await typeAndSend('What does the document say?');
    expect(processStreamSpy).not.toHaveBeenCalled();

    unmountSurface();
    renderSurface(sourceGroundedSurface());
    await flush(6);
    // The shared pre-dispatch owner keeps the surface busy, so Stop is reachable
    // even though the initiating component is gone.
    const control = document.querySelector('textarea')!.nextElementSibling as HTMLButtonElement;
    expect(control.getAttribute('title')).toBe('Stop generation');
    clickSendOrStop();
    await flush(4);

    gate.resolve({ content: LONG_CONTENT });
    await flush(14);

    expect(processStreamSpy).not.toHaveBeenCalled();
    expect(bodyText()).not.toContain('MODEL ANSWER');
    const messages = storedMessages(KEY_A);
    expect(messages.filter((m) => m.content === 'What does the document say?')).toHaveLength(0);
    expect(messages.filter((m) => m.role === 'assistant' && !m.content)).toHaveLength(0);
  });

  it('Clear during preparation refuses the late dispatch and keeps the cleared conversation empty', async () => {
    const gate = deferred<any>();
    state.docGate = gate.promise;

    renderSurface(sourceGroundedSurface());
    await flush(6);
    await typeAndSend('What does the document say?');
    expect(processStreamSpy).not.toHaveBeenCalled();

    unmountSurface();
    renderSurface(sourceGroundedSurface());
    await flush(6);

    clickClear();
    await flush(2);
    confirmClear();
    await flush(10);
    // A project clear writes an EMPTY durable row (never deletes another
    // project's row and never the portfolio's).
    expect(state.rows.get(KEY_A)?.messages).toEqual([]);
    expect(state.rows.get(KEY_B)?.messages).toHaveLength(1);
    expect(useNotebookChatStore.getState().getTranscriptGeneration(KEY_A)).toBeGreaterThan(0);

    gate.resolve({ content: LONG_CONTENT });
    await flush(16);

    expect(processStreamSpy).not.toHaveBeenCalled();
    expect(storedMessages(KEY_A)).toHaveLength(0);
    expect(bodyText()).not.toContain('DURABLE ALPHA HISTORY');
    expect(bodyText()).not.toContain('What does the document say?');
  });

  it('a pinned project that disappears during preparation refuses, and prior history stays visible', async () => {
    const gate = deferred<any>();
    state.docGate = gate.promise;

    renderSurface(sourceGroundedSurface());
    await flush(6);
    expect(bodyText()).toContain('DURABLE ALPHA HISTORY');
    await typeAndSend('What does the document say?');

    unmountSurface();
    // The pinned project is no longer readable when the turn tries to dispatch.
    state.projects = [{ id: B, name: 'Bravo Pre-dispatch', projectNr: 'PRE-B' }];
    gate.resolve({ content: LONG_CONTENT });
    await flush(14);

    expect(processStreamSpy).not.toHaveBeenCalled();
    expect(toastCalls.error).toHaveBeenCalled();
    const messages = storedMessages(KEY_A);
    // No orphaned submission shadowing the durable row.
    expect(messages.some((m) => m.content.includes('What does the document say?'))).toBe(false);
    expect(messages.some((m) => m.role === 'assistant' && !m.content)).toBe(false);

    // Restore authority and remount: the PRIOR durable transcript is visible.
    state.projects = [
      { id: A, name: 'Alpha Pre-dispatch', projectNr: 'PRE-A' },
      { id: B, name: 'Bravo Pre-dispatch', projectNr: 'PRE-B' },
    ];
    renderSurface(sourceGroundedSurface());
    await flush(10);
    expect(bodyText()).toContain('DURABLE ALPHA HISTORY');
    expect(bodyText()).not.toContain('MODEL ANSWER');
  });

  it('a subsequent legitimate send works after a pre-dispatch Stop', async () => {
    const gate = deferred<any>();
    state.docGate = gate.promise;

    renderSurface(sourceGroundedSurface());
    await flush(6);
    await typeAndSend('What does the document say?');
    clickSendOrStop();
    gate.resolve({ content: LONG_CONTENT });
    await flush(12);
    expect(processStreamSpy).not.toHaveBeenCalled();

    // The pre-dispatch window is released: typing and sending again dispatches.
    state.docGate = null;
    await flush(4);
    await typeAndSend('What happens next?');
    await flush(12);

    expect(processStreamSpy).toHaveBeenCalledTimes(1);
    expect(bodyText()).toContain('MODEL ANSWER');
    expect(
      storedMessages(KEY_A).filter((m) => m.content === 'What happens next?')
    ).toHaveLength(1);
  });
});
