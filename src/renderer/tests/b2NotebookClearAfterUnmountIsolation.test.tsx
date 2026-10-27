/**
 * B2 NOTEBOOK CLEAR-AFTER-UNMOUNT ISOLATION - C7 controlled before/after.
 *
 * C6's own before/after ran against the pre-C6 code, where BOTH the message
 * store keying and the Clear completion were wrong. That did not isolate the
 * Clear-after-unmount defect: the remount-history failure alone made every case
 * red. This suite keeps C6's corrected identity-keyed store intact and targets
 * ONLY the Clear UI completion.
 *
 * Old completion behaviour (the three lines shipped before C6):
 *
 *     await agentController.clearContext(conversationId);
 *     clearMessages(conversationId);      // the pre-C6 wide conversation key
 *     setShowClearConfirm(false);
 *
 * with an unconditional failure toast. Against the identity-keyed store that
 * wide key is the BASE/PORTFOLIO bucket, which is why the controlled
 * reproduction displays the portfolio conversation after the unmount. A
 * project->project wildcard wipe cannot recur once the store is keyed by
 * identity - that is the store half of C6, deliberately preserved here - so
 * this suite does not pretend to reproduce it.
 *
 * Both tests below FAIL with the old completion restored and PASS with the
 * corrected completion (evidence: clear-after-unmount-before/after.txt).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const KB = 'kb-clear-isolation';
const CONV = `nb_${KB}`;
const KEY_A = `${CONV}::${A}`;
const KEY_B = `${CONV}::${B}`;

const rows = vi.hoisted(() => new Map<string, any>());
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
        return rows.get(String(args)) ?? null;
      }
      if (command === 'ai:saveConversation') {
        const id = String(args?.id);
        const deferred = pendingWrites.get(id);
        if (deferred) {
          try {
            await deferred.promise;
          } finally {
            pendingWrites.delete(id);
          }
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
          try {
            await deferred.promise;
          } finally {
            pendingWrites.delete(id);
          }
        }
        rows.delete(id);
        return true;
      }
      if (command === 'project:list') {
        return [
          { id: A, name: 'Alpha Isolation Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Isolation Project', projectNr: 'BRAVO-2' },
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
vi.spyOn(agentController, 'processMessageStream').mockImplementation(() =>
  (async function* () {
    yield 'unused';
  })()
);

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

function deferWrite(id: string) {
  const d = deferred<any>();
  pendingWrites.set(id, d);
  return {
    async settle(fail = false) {
      await act(async () => {
        if (fail) d.reject(new Error('injected durable clear failure'));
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
    transcriptGeneration: {},
    clearingByConversation: {},
    clearAttemptByConversation: {},
  } as any);
  toastCalls.error.mockClear();
  toastCalls.warning.mockClear();
  toastCalls.success.mockClear();
  toastCalls.info.mockClear();

  rows.set(KEY_A, {
    projectId: A,
    messages: [message('ALPHA ISOLATION HISTORY', A)],
  });
  rows.set(KEY_B, {
    projectId: B,
    messages: [message('BRAVO ISOLATION HISTORY', B)],
  });
  rows.set(CONV, {
    projectId: null,
    messages: [message('PORTFOLIO ISOLATION HISTORY')],
  });
});

afterEach(() => {
  unmount();
});

describe('B2 CLEAR-AFTER-UNMOUNT ISOLATION - only the Clear completion', () => {
  it('a successful Clear of project A after unmount does not clear the conversation now displayed', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA ISOLATION HISTORY');

    const write = deferWrite(KEY_A);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    // Genuine unmount, then the portfolio conversation in a brand-new instance.
    unmount();
    mount(undefined);
    await flush();
    expect(bodyText()).toContain('PORTFOLIO ISOLATION HISTORY');

    await write.settle();

    // The Clear was of A. The conversation on screen must be untouched.
    expect(bodyText()).toContain('PORTFOLIO ISOLATION HISTORY');
    expect(bodyText()).not.toContain('ALPHA ISOLATION HISTORY');
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO ISOLATION HISTORY',
    ]);
    expect(toastCalls.error).not.toHaveBeenCalled();
  });

  it('a failed Clear of project A after unmount does not report failure against the conversation now displayed', async () => {
    mount(A);
    await flush();
    expect(bodyText()).toContain('ALPHA ISOLATION HISTORY');

    const write = deferWrite(KEY_A);
    clickClearChat();
    await flush(2);
    clickConfirmClear();
    await flush(2);

    unmount();
    mount(B);
    await flush();
    expect(bodyText()).toContain('BRAVO ISOLATION HISTORY');

    await write.settle(true);

    // Nothing on screen belongs to the clear that failed; no toast on B.
    expect(bodyText()).toContain('BRAVO ISOLATION HISTORY');
    expect(bodyText()).not.toContain('ALPHA ISOLATION HISTORY');
    expect(toastCalls.error).not.toHaveBeenCalled();
    expect(rows.get(KEY_A)?.messages.map((m: any) => m.content)).toEqual([
      'ALPHA ISOLATION HISTORY',
    ]);
    expect(rows.get(KEY_B)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO ISOLATION HISTORY',
    ]);
  });
});
