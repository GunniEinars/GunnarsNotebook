/**
 * B2 NOTEBOOK REMOUNT + ASYNC CLEAR LIFECYCLE — independent regression suite.
 *
 * The two residual defects after the mounted-navigation Clear fix were:
 *
 *   1. Closing Notebook Atlas for Project A and reopening it for Project B
 *      displayed A's transcript as B's history, because the notebook message
 *      store was keyed by conversation id only and a fresh mount skipped the
 *      durable read whenever that shared bucket was non-empty.
 *
 *   2. A pending Clear A completion applied visible effects after the panel
 *      that started it had unmounted: it cleared the shared bucket (now B's
 *      visible thread) and, on failure, produced a toast attributed to B.
 *
 * These tests use the REAL `EnhancedChatPanel`, the REAL `useNotebookChatStore`
 * and the REAL `agentController` history/clear methods. The native conversation
 * store is deferred so the durable write can be held open across a genuine
 * unmount/remount (a new React root), which is the transition the earlier
 * rerender-only tests did not exercise.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const KB = 'kb-remount-race';
const CONV = `nb_${KB}`;
const KEY_A = `${CONV}::${A}`;
const KEY_B = `${CONV}::${B}`;

const rows = vi.hoisted(() => new Map<string, any>());
const pendingReads = vi.hoisted(
  () => new Map<string, { promise: Promise<any>; resolve: (value: any) => void }>()
);
const pendingWrites = vi.hoisted(
  () =>
    new Map<
      string,
      { promise: Promise<any>; resolve: (value: any) => void; reject: (reason?: any) => void }
    >()
);
const toastCalls = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string, args?: any) => {
      if (command === 'ai:getConversation') {
        const id = String(args);
        const deferred = pendingReads.get(id);
        if (deferred) return deferred.promise;
        return rows.get(id) ?? null;
      }
      if (command === 'ai:saveConversation') {
        const id = String(args?.id);
        const deferred = pendingWrites.get(id);
        if (deferred) {
          await deferred.promise;
          pendingWrites.delete(id);
        }
        const prev = rows.get(id);
        rows.set(id, {
          id: args?.id,
          projectId: args?.projectId ?? null,
          messages: Array.isArray(args?.messages) ? args.messages : [],
          ...(prev?.historySummary ? { historySummary: prev.historySummary } : {}),
        });
        return { success: true, id: args?.id };
      }
      if (command === 'ai:clearConversation') {
        const id = String(args);
        const deferred = pendingWrites.get(id);
        if (deferred) {
          await deferred.promise;
          pendingWrites.delete(id);
        }
        rows.delete(id);
        return true;
      }
      if (command === 'project:list') {
        return [
          { id: A, name: 'Alpha Remount Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Remount Project', projectNr: 'BRAVO-2' },
        ];
      }
      if (command === 'settings:get') {
        return { aiProvider: 'openrouter', cloudProvider: 'openrouter' };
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
    query: vi.fn(async () => ({ success: false })),
    detectRAGQuery: () => false,
  },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: false, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => ({
      content: 'local',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
    async *streamChatResponse() {
      yield 'local';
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

import '../i18n';
import { EnhancedChatPanel } from '../components/notebook/EnhancedChatPanel';
import { agentController } from '../lib/agentController';
import * as cloudConsent from '../lib/cloudConsent';
import { useNotebookChatStore } from '../store/useNotebookChatStore';

vi.spyOn(agentController, 'getWarmupStatus').mockReturnValue({ isWarmingUp: false } as any);
vi.spyOn(agentController, 'getServerStatus').mockResolvedValue([] as any);

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush(times = 6) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** A genuine fresh mount: a NEW React root and a NEW host element. */
function mount(projectId?: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(EnhancedChatPanel, {
        knowledgeBaseId: KB,
        documents: [],
        projectId,
      })
    );
  });
}

function unmount() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = '';
}

function bodyText(): string {
  return document.body.textContent ?? '';
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: any) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Hold the next durable write for `id` until the test settles it. */
function deferWrite(id: string) {
  const d = deferred<any>();
  pendingWrites.set(id, d);
  return {
    async settle(fail = false) {
      await act(async () => {
        if (fail) d.reject(new Error('injected durable save failure'));
        else d.resolve(true);
        await Promise.resolve();
      });
      await flush();
    },
  };
}

function deferRead(id: string) {
  const d = deferred<any>();
  pendingReads.set(id, { promise: d.promise, resolve: d.resolve });
  return d;
}

function clickClearChat() {
  const button = Array.from(document.querySelectorAll('button')).find(
    (b) => (b.textContent ?? '').trim() === 'Clear Chat'
  ) as HTMLButtonElement | undefined;
  expect(button, 'Notebook Clear Chat button').toBeTruthy();
  act(() => button!.click());
}

function clickConfirmClear() {
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog).toBeTruthy();
  const button = Array.from(dialog!.querySelectorAll('button')).find(
    (b) => (b.textContent ?? '').trim() === 'Clear'
  ) as HTMLButtonElement | undefined;
  expect(button, 'Clear confirm button').toBeTruthy();
  act(() => button!.click());
}

function message(content: string, projectId?: string) {
  return { role: 'user', kind: 'user', content, ...(projectId ? { projectId } : {}) };
}

function storeKey(projectId?: string) {
  return projectId ? `${CONV}::${projectId}` : CONV;
}

beforeEach(() => {
  rows.clear();
  pendingReads.clear();
  pendingWrites.clear();
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  useNotebookChatStore.setState({
    messagesByConversation: {},
    isStreaming: {},
    pendingResponse: {},
    // Present after the correction; harmless to merge on older code.
    transcriptGeneration: {},
  } as any);
  toastCalls.error.mockClear();
  toastCalls.warning.mockClear();
  toastCalls.success.mockClear();
  toastCalls.info.mockClear();

  rows.set(KEY_A, {
    projectId: A,
    messages: [message('ALPHA REMOUNT HISTORY', A)],
  });
  rows.set(KEY_B, {
    projectId: B,
    messages: [message('BRAVO REMOUNT HISTORY', B)],
  });
  rows.set(CONV, {
    projectId: null,
    messages: [message('PORTFOLIO REMOUNT HISTORY')],
  });
});

afterEach(() => {
  unmount();
});

describe('B2 NOTEBOOK REMOUNT — transcript identity survives a fresh mount', () => {
  it('Case A: A history is never shown as B and B loads its own durable history', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');

    unmount();

    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');
  });

  it('a delayed B history read is never pre-filled with A transcript', async () => {
    const readB = deferRead(KEY_B);

    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');

    unmount();
    mount(B);
    await flush(2);
    // B's read is still in flight: A must not stand in for it.
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');

    await act(async () => {
      readB.resolve(rows.get(KEY_B));
      await Promise.resolve();
    });
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');
  });

  it('portfolio and project transcripts stay separate across remounts', async () => {
    mount(undefined);
    await flush();
    expect(bodyText()).toContain('PORTFOLIO REMOUNT HISTORY');

    unmount();
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');
    expect(bodyText()).not.toContain('PORTFOLIO REMOUNT HISTORY');

    unmount();
    mount(undefined);
    await flush();
    expect(bodyText()).toContain('PORTFOLIO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');
  });

  it('A -> B -> A remounts preserve each individual transcript', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');

    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');

    unmount();
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');
    expect(bodyText()).not.toContain('BRAVO REMOUNT HISTORY');
  });

  it('an in-flight stream for A cannot appear in B and survives returning to A', async () => {
    mount(A);
    await flush();

    const keyA = storeKey(A);
    act(() => {
      useNotebookChatStore.getState().appendMessage(keyA, {
        role: 'assistant',
        content: '',
        timestamp: new Date(),
      });
    });

    let emit!: () => void;
    const gate = new Promise<void>((resolve) => {
      emit = resolve;
    });
    const stream = (async function* () {
      yield 'ALPHA STREAM PARTIAL';
      await gate;
      yield 'ALPHA STREAM DONE';
    })();

    act(() => {
      useNotebookChatStore.getState().startStream(keyA, stream);
    });
    await flush(2);
    expect(bodyText()).toContain('ALPHA STREAM PARTIAL');

    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA STREAM PARTIAL');

    await act(async () => {
      emit();
      await Promise.resolve();
    });
    await flush();
    expect(bodyText()).not.toContain('ALPHA STREAM PARTIAL');
    expect(bodyText()).not.toContain('ALPHA STREAM DONE');

    unmount();
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA STREAM PARTIAL');
    expect(bodyText()).not.toContain('BRAVO REMOUNT HISTORY');
  });
});

describe('B2 NOTEBOOK ASYNC CLEAR — completion is bound to its own identity and instance', () => {
  it('Case B: successful Clear A after unmount leaves B intact, clears A durably and reopens empty', async () => {
    const consentSpy = vi.spyOn(cloudConsent, 'clearCloudConsentForConversation');

    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');

    const write = deferWrite(KEY_A);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    // Genuine unmount, then B in a brand new component instance.
    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');

    await write.settle();

    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');
    expect(toastCalls.error).not.toHaveBeenCalled();
    expect(consentSpy).toHaveBeenCalledWith(CONV, A);
    expect(consentSpy).not.toHaveBeenCalledWith(CONV, B);

    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(rows.get(KEY_B)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO REMOUNT HISTORY',
    ]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO REMOUNT HISTORY',
    ]);
    expect(JSON.parse(localStorage.getItem(`conversation_${KEY_A}`)!).history).toEqual([]);
    consentSpy.mockRestore();

    unmount();
    mount(A);
    await flush();
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');
    expect(bodyText()).not.toContain('BRAVO REMOUNT HISTORY');
  });

  it('Case C: failed Clear A after unmount leaves B intact, reports nothing, and preserves A history', async () => {
    localStorage.setItem(
      `conversation_${KEY_A}`,
      JSON.stringify({
        history: [message('LOCAL ALPHA MIRROR', A)],
        projectId: A,
      })
    );

    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');

    const write = deferWrite(KEY_A);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');

    await write.settle(true);

    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');
    expect(toastCalls.error).not.toHaveBeenCalled();
    expect(rows.get(KEY_A)?.messages.map((m: any) => m.content)).toEqual([
      'ALPHA REMOUNT HISTORY',
    ]);
    expect(
      JSON.parse(localStorage.getItem(`conversation_${KEY_A}`)!).history.map(
        (m: any) => m.content
      )
    ).toEqual(['LOCAL ALPHA MIRROR']);

    unmount();
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');
    expect(bodyText()).not.toContain('BRAVO REMOUNT HISTORY');
  });

  it('A -> B -> A while Clear A is pending shows the cleared conversation, not a stale pre-clear read', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');

    const write = deferWrite(KEY_A);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');

    unmount();
    mount(A);
    await flush();
    // The old row is still readable while the clear is in flight.
    expect(bodyText()).toContain('ALPHA REMOUNT HISTORY');

    await write.settle();

    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');
    expect(bodyText()).not.toContain('BRAVO REMOUNT HISTORY');
    expect(rows.get(KEY_A)?.messages).toEqual([]);
  });

  it('two near-simultaneous remount clears each affect only their own identity', async () => {
    mount(A);
    await flush();

    const writeA = deferWrite(KEY_A);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');

    const writeB = deferWrite(KEY_B);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    await writeA.settle();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');

    await writeB.settle();
    expect(bodyText()).not.toContain('BRAVO REMOUNT HISTORY');
    expect(bodyText()).not.toContain('ALPHA REMOUNT HISTORY');

    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(rows.get(KEY_B)?.messages).toEqual([]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO REMOUNT HISTORY',
    ]);
  });

  it('a stale completion does not close or alter another mounted instance dialog or thread', async () => {
    mount(A);
    await flush();

    const writeA = deferWrite(KEY_A);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');

    // B opens its own Clear confirmation and does NOT confirm it.
    clickClearChat();
    await flush(2);
    expect(document.querySelector('[role="alertdialog"]')).toBeTruthy();

    await writeA.settle();

    // A's completion belongs to an unmounted instance: B's dialog and thread
    // must be exactly as the user left them.
    expect(document.querySelector('[role="alertdialog"]')).toBeTruthy();
    expect(bodyText()).toContain('BRAVO REMOUNT HISTORY');
    expect(toastCalls.error).not.toHaveBeenCalled();
  });
});
