/**
 * B2 CLEAR-IDENTITY-RACE - the Notebook Atlas surface.
 *
 * A pending Clear belongs to the conversation identity that was displayed when
 * it started. These tests render the REAL `EnhancedChatPanel` against the REAL
 * `agentController` history/clear methods (only the native conversation store,
 * provider and streaming seams are mocked) and hold the durable write open with
 * a deferred IPC call.
 *
 * Before the correction the notebook store (keyed by conversation id, shared by
 * every project in the same notebook) was cleared unconditionally when the
 * write settled, so switching A -> B during Clear A replaced B's transcript
 * with the welcome message. A failure after the switch also produced a toast
 * that read as if B had failed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const KB = 'kb-clear-race';
const CONV = `nb_${KB}`;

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
          { id: A, name: 'Alpha Notebook Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Notebook Project', projectNr: 'BRAVO-2' },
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

function mount(projectId?: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  renderPanel(projectId);
}

function renderPanel(projectId?: string) {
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

function bodyText(): string {
  return document.body.textContent ?? '';
}

function unmount() {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = '';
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
  });
  toastCalls.error.mockClear();
  toastCalls.warning.mockClear();
  toastCalls.success.mockClear();
  toastCalls.info.mockClear();

  rows.set(`${CONV}::${A}`, {
    projectId: A,
    messages: [message('ALPHA NOTEBOOK HISTORY', A)],
  });
  rows.set(`${CONV}::${B}`, {
    projectId: B,
    messages: [message('BRAVO NOTEBOOK HISTORY', B)],
  });
  rows.set(CONV, {
    projectId: null,
    messages: [message('PORTFOLIO NOTEBOOK HISTORY')],
  });
});

afterEach(() => {
  unmount();
});

describe('B2 CLEAR-IDENTITY-RACE - Notebook Atlas pending clear identity', () => {
  it('a successful Clear A that completes after switching to B leaves B displayed and clears only A', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    const write = deferWrite(`${CONV}::${A}`);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    renderPanel(B);
    await flush();
    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');

    await write.settle();

    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');
    expect(toastCalls.error).not.toHaveBeenCalled();

    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
    expect(rows.get(`${CONV}::${B}`)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO NOTEBOOK HISTORY',
    ]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO NOTEBOOK HISTORY',
    ]);
    expect(JSON.parse(localStorage.getItem(`conversation_${CONV}::${A}`)!).history).toEqual([]);

    renderPanel(A);
    await flush();
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('BRAVO NOTEBOOK HISTORY');
  });

  it('a failed Clear A after switching to B neither replaces B nor reports B as failed', async () => {
    localStorage.setItem(
      `conversation_${CONV}::${A}`,
      JSON.stringify({
        history: [message('LOCAL NOTEBOOK MIRROR', A)],
        projectId: A,
      })
    );
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    const write = deferWrite(`${CONV}::${A}`);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    renderPanel(B);
    await flush();
    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');

    await write.settle(true);

    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');
    expect(toastCalls.error).not.toHaveBeenCalled();
    expect(rows.get(`${CONV}::${A}`)?.messages.map((m: any) => m.content)).toEqual([
      'ALPHA NOTEBOOK HISTORY',
    ]);
    expect(
      JSON.parse(localStorage.getItem(`conversation_${CONV}::${A}`)!).history.map(
        (m: any) => m.content
      )
    ).toEqual(['LOCAL NOTEBOOK MIRROR']);

    renderPanel(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');
  });

  it('A -> B -> A before Clear A settles shows the cleared conversation, not a stale pre-clear read', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    const write = deferWrite(`${CONV}::${A}`);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    renderPanel(B);
    await flush();
    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');

    renderPanel(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    await write.settle();

    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('BRAVO NOTEBOOK HISTORY');
    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
  });

  it('a portfolio Clear that completes after moving to Project A leaves A displayed and clears only the base row', async () => {
    mount(undefined);
    await flush();
    expect(bodyText()).toContain('PORTFOLIO NOTEBOOK HISTORY');

    const write = deferWrite(CONV);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    renderPanel(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    await write.settle();

    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('PORTFOLIO NOTEBOOK HISTORY');
    expect(rows.has(CONV)).toBe(false);
    expect(rows.get(`${CONV}::${A}`)?.messages).toHaveLength(1);
    expect(rows.get(`${CONV}::${B}`)?.messages).toHaveLength(1);

    renderPanel(undefined);
    await flush();
    expect(bodyText()).not.toContain('PORTFOLIO NOTEBOOK HISTORY');
  });

  it('two near-simultaneous clears each affect only their own identity', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    const aWrite = deferWrite(`${CONV}::${A}`);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    renderPanel(B);
    await flush();
    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');

    const bWrite = deferWrite(`${CONV}::${B}`);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    await aWrite.settle();
    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');

    await bWrite.settle();
    expect(bodyText()).not.toContain('BRAVO NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');

    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
    expect(rows.get(`${CONV}::${B}`)?.messages).toEqual([]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO NOTEBOOK HISTORY',
    ]);
  });

  it('a clear followed by a reload keeps the conversation cleared', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush();
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');

    unmount();
    mount(A);
    await flush();
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');
    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
  });

  it('a stale asynchronous completion after the identity changed cannot replace the new transcript', async () => {
    let resolveB!: (value: any) => void;
    const bRead = new Promise<any>((resolve) => {
      resolveB = resolve;
    });
    pendingReads.set(`${CONV}::${B}`, { promise: bRead, resolve: resolveB });

    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA NOTEBOOK HISTORY');

    const write = deferWrite(`${CONV}::${A}`);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    // B's history read is deliberately still in flight when A's clear lands.
    renderPanel(B);
    await flush(2);
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');

    await write.settle();
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');
    expect(toastCalls.error).not.toHaveBeenCalled();

    await act(async () => {
      resolveB(rows.get(`${CONV}::${B}`));
      await Promise.resolve();
    });
    await flush();

    expect(bodyText()).toContain('BRAVO NOTEBOOK HISTORY');
    expect(bodyText()).not.toContain('ALPHA NOTEBOOK HISTORY');
  });
});
