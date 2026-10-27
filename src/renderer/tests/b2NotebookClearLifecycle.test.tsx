/**
 * B2 NOTEBOOK CLEAR LIFECYCLE - C7 closeout.
 *
 * A durable Clear belongs to one Notebook conversation identity. While it is
 * pending:
 *   - no new turn may be dispatched into that identity (Send, Enter,
 *     programmatic auto-send and a reopened panel all obey the same boundary);
 *   - the panel says the clear is in progress;
 *   - every OTHER conversation remains available;
 *   - a completion after unmount still releases the flag and clears only its
 *     own durable row;
 *   - a pending model response cannot repopulate the cleared thread.
 *
 * These tests render the REAL `EnhancedChatPanel`, the REAL
 * `useNotebookChatStore` and the REAL `agentController` history/clear methods,
 * and hold the durable clear open with a deferred IPC call. Only the model
 * dispatch seam (`processMessageStream`), the native conversation store and the
 * provider are mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const KB = 'kb-clear-lifecycle';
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
          { id: A, name: 'Alpha Clear Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Clear Project', projectNr: 'BRAVO-2' },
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

const reasoningControl = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    gate,
    release: () => release(),
    result: {
      content: 'REASONING LATE ANSWER',
      iterations: [],
      totalIterations: 1,
      hitMaxIterations: false,
    },
  };
});

vi.mock('../lib/reasoningLoop', () => ({
  executeWithReasoningLoop: vi.fn(async () => {
    await reasoningControl.gate;
    return reasoningControl.result;
  }),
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

let dispatchCalls = 0;
let dispatchStream: () => AsyncGenerator<any> = async function* () {
  yield 'DEFAULT NOTEBOOK RESPONSE';
};
const processMessageStreamSpy = vi
  .spyOn(agentController, 'processMessageStream')
  .mockImplementation(() => {
    dispatchCalls += 1;
    return dispatchStream();
  });
void processMessageStreamSpy;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush(times = 6) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

type PanelProps = {
  projectId?: string;
  autoSendQuery?: string;
  autoSendNonce?: number;
};

function renderPanel(props: PanelProps) {
  act(() => {
    root!.render(
      createElement(EnhancedChatPanel, {
        knowledgeBaseId: KB,
        documents: [],
        projectId: props.projectId,
        autoSendQuery: props.autoSendQuery,
        autoSendNonce: props.autoSendNonce,
      })
    );
  });
}

/** A genuine fresh mount: a NEW React root and a NEW host element. */
function mount(props: PanelProps) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  renderPanel(props);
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

/** Hold the next durable write/clear for `id` until the test settles it. */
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

function deferRead(id: string) {
  const d = deferred<any>();
  pendingReads.set(id, { promise: d.promise, resolve: d.resolve });
  return d;
}

function inputElement(): HTMLTextAreaElement {
  const el = document.querySelector(
    'textarea[aria-label="Chat message input"]'
  ) as HTMLTextAreaElement | null;
  expect(el, 'notebook message input').toBeTruthy();
  return el!;
}

function setInput(text: string) {
  const el = inputElement();
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    'value'
  )!.set!;
  act(() => {
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function clickSend() {
  const button = Array.from(document.querySelectorAll('button')).find((b) => {
    const label = b.getAttribute('aria-label');
    return label === 'Send message' || label === 'Clearing conversation…';
  }) as HTMLButtonElement | undefined;
  expect(button, 'notebook Send button').toBeTruthy();
  act(() => button!.click());
}

function pressEnter(bypassDisabled = false) {
  const el = inputElement();
  // The real control is disabled while clearing, which is itself the first
  // barrier. For the adversarial case we re-enable the DOM node so the event
  // actually reaches the component's Enter handler: the handler must STILL
  // refuse to submit.
  if (bypassDisabled) el.disabled = false;
  const event = new KeyboardEvent('keypress', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    el.dispatchEvent(event);
  });
}

function clearChatButton(): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll('button')).find(
    (b) => (b.textContent ?? '').trim() === 'Clear Chat'
  ) as HTMLButtonElement | undefined;
  expect(button, 'Notebook Clear Chat button').toBeTruthy();
  return button!;
}

function clickClearChat() {
  act(() => clearChatButton().click());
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

/** Start a Clear for the currently displayed conversation. */
function startClear() {
  clickClearChat();
  clickConfirmClear();
}

function message(content: string, projectId?: string) {
  return { role: 'user', kind: 'user', content, ...(projectId ? { projectId } : {}) };
}

beforeEach(() => {
  rows.clear();
  pendingReads.clear();
  pendingWrites.clear();
  dispatchCalls = 0;
  dispatchStream = async function* () {
    yield 'DEFAULT NOTEBOOK RESPONSE';
  };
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
    messages: [message('ALPHA CLEAR HISTORY', A)],
  });
  rows.set(KEY_B, {
    projectId: B,
    messages: [message('BRAVO CLEAR HISTORY', B)],
  });
  rows.set(CONV, {
    projectId: null,
    messages: [message('PORTFOLIO CLEAR HISTORY')],
  });
});

afterEach(() => {
  unmount();
});

describe('B2 NOTEBOOK CLEAR LIFECYCLE - a pending Clear blocks only its own conversation', () => {
  it('blocks Send, Enter and a programmatic send while Clear A is pending, and says so', async () => {
    mount({ projectId: A });
    await flush();
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');

    setInput('THIS MUST NOT BE DISPATCHED');
    const write = deferWrite(KEY_A);
    startClear();
    await flush(2);

    // Visibly clearing.
    expect(document.querySelector('[data-notebook-clearing="true"]')).toBeTruthy();
    expect(bodyText()).toContain('Clearing conversation');
    // Send boundary disabled.
    expect(inputElement().disabled).toBe(true);
    const button = Array.from(document.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === 'Clearing conversation…'
    ) as HTMLButtonElement | undefined;
    expect(button, 'clearing Send button').toBeTruthy();
    expect(button!.disabled).toBe(true);
    // Clear Chat cannot start a second attempt.
    expect(clearChatButton().disabled).toBe(true);

    clickSend();
    // Re-enable the DOM node only, so the Enter event reaches the handler and
    // proves the handler's own guard rather than the disabled attribute.
    pressEnter(true);
    await flush(2);

    expect(dispatchCalls).toBe(0);
    expect(useNotebookChatStore.getState().getMessages(KEY_A).map((m) => m.content)).toEqual([
      'ALPHA CLEAR HISTORY',
    ]);
    expect(toastCalls.warning).not.toHaveBeenCalled();

    // A programmatic send from a REOPENED panel for the same conversation is
    // blocked by the shared clearing state, not by the closed dialog.
    unmount();
    mount({ projectId: A, autoSendQuery: 'PROGRAMMATIC BLOCKED', autoSendNonce: 1 });
    await flush();

    expect(dispatchCalls).toBe(0);
    expect(toastCalls.warning).toHaveBeenCalled();
    expect(
      useNotebookChatStore
        .getState()
        .getMessages(KEY_A)
        .some((m) => m.content === 'PROGRAMMATIC BLOCKED')
    ).toBe(false);

    await write.settle();

    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(false);
    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
  });

  it('a successful Clear leaves its own conversation empty and re-enables sending', async () => {
    mount({ projectId: A });
    await flush();

    const write = deferWrite(KEY_A);
    startClear();
    await flush(2);
    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(true);

    await write.settle();

    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(false);
    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
    expect(inputElement().disabled).toBe(false);

    setInput('AFTER CLEAR SEND');
    clickSend();
    await flush();
    expect(dispatchCalls).toBe(1);
    expect(
      useNotebookChatStore
        .getState()
        .getMessages(KEY_A)
        .some((m) => m.content === 'AFTER CLEAR SEND')
    ).toBe(true);
  });

  it('a failed Clear preserves the conversation, releases the flag, and allows a retry', async () => {
    mount({ projectId: A });
    await flush();
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');

    const failing = deferWrite(KEY_A);
    startClear();
    await flush(2);
    await failing.settle(true);

    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(false);
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');
    expect(rows.get(KEY_A)?.messages.map((m: any) => m.content)).toEqual([
      'ALPHA CLEAR HISTORY',
    ]);
    expect(toastCalls.error).toHaveBeenCalledTimes(1);

    // Retry after a failure is a normal Clear, not a residual state.
    const retry = deferWrite(KEY_A);
    startClear();
    await flush(2);
    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(true);
    await retry.settle();

    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(false);
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
  });

  it('Clear A pending leaves conversation B fully available', async () => {
    mount({ projectId: A });
    await flush();

    const writeA = deferWrite(KEY_A);
    startClear();
    await flush(2);

    unmount();
    mount({ projectId: B });
    await flush();
    expect(bodyText()).toContain('BRAVO CLEAR HISTORY');
    expect(document.querySelector('[data-notebook-clearing="true"]')).toBeFalsy();
    expect(inputElement().disabled).toBe(false);

    setInput('QUESTION FROM B');
    clickSend();
    await flush();
    expect(dispatchCalls).toBe(1);
    expect(bodyText()).toContain('QUESTION FROM B');
    expect(bodyText()).toContain('DEFAULT NOTEBOOK RESPONSE');

    await writeA.settle();

    // A's completion belongs to A only; B's turn and thread are untouched.
    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(false);
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).toContain('QUESTION FROM B');
    expect(bodyText()).toContain('DEFAULT NOTEBOOK RESPONSE');
    expect(rows.get(KEY_B)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO CLEAR HISTORY',
    ]);
  });

  it('A -> B -> A keeps A blocked while its Clear is still pending', async () => {
    mount({ projectId: A });
    await flush();

    const writeA = deferWrite(KEY_A);
    startClear();
    await flush(2);

    unmount();
    mount({ projectId: B });
    await flush();
    expect(inputElement().disabled).toBe(false);

    unmount();
    mount({ projectId: A });
    await flush();
    expect(document.querySelector('[data-notebook-clearing="true"]')).toBeTruthy();
    expect(inputElement().disabled).toBe(true);

    setInput('MUST NOT LEAK INTO A');
    clickSend();
    pressEnter();
    await flush(2);
    expect(dispatchCalls).toBe(0);

    await writeA.settle();

    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(false);
    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
    expect(rows.get(KEY_B)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO CLEAR HISTORY',
    ]);
  });

  it('two Clear attempts for one identity cannot produce conflicting completions', async () => {
    mount({ projectId: A });
    await flush();

    const first = deferWrite(KEY_A);
    startClear();
    await flush(2);
    expect(useNotebookChatStore.getState().getClearAttempt(KEY_A)).toBe(1);
    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(true);

    // The UI refuses a second attempt while the first is pending.
    expect(clearChatButton().disabled).toBe(true);

    // A second overlapping attempt (the same store primitive the panel uses)
    // keeps the identity clearing after the first settles, and the first is no
    // longer the latest completion.
    const secondAttempt = useNotebookChatStore.getState().beginConversationClear(KEY_A);
    expect(secondAttempt).toBe(2);
    await first.settle();
    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(true);
    expect(useNotebookChatStore.getState().getClearAttempt(KEY_A)).toBe(2);

    useNotebookChatStore.getState().endConversationClear(KEY_A);
    expect(useNotebookChatStore.getState().isConversationClearing(KEY_A)).toBe(false);
    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
  });

  it('a delayed pre-clear history read cannot resurrect a durably cleared conversation', async () => {
    mount({ projectId: A });
    await flush();
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');

    const write = deferWrite(KEY_A);
    startClear();
    await flush(2);

    // Reopen without a cached bucket so the panel performs the durable read
    // while the Clear is still in flight.
    unmount();
    act(() => {
      useNotebookChatStore.getState().clearMessages(KEY_A);
    });
    const read = deferRead(KEY_A);
    mount({ projectId: A });
    await flush(2);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');

    await write.settle();
    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);

    await act(async () => {
      read.resolve(rows.get(KEY_A) ?? { projectId: A, messages: [message('ALPHA CLEAR HISTORY', A)] });
      await Promise.resolve();
    });
    await flush();

    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
  });

  it('an in-flight model response cannot repopulate a durably cleared conversation', async () => {
    mount({ projectId: A });
    await flush();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    dispatchStream = async function* () {
      yield 'IN-FLIGHT PARTIAL';
      await gate;
      yield 'IN-FLIGHT TAIL';
      yield { content: 'IN-FLIGHT FINAL', agentName: 'Atlas', sources: [], toolCalls: [] };
    };

    setInput('ASK A');
    clickSend();
    await flush(2);
    expect(bodyText()).toContain('IN-FLIGHT PARTIAL');
    expect(useNotebookChatStore.getState().isStreaming[KEY_A]).toBe(true);

    const write = deferWrite(KEY_A);
    startClear();
    await flush(2);
    await write.settle();

    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(useNotebookChatStore.getState().pendingResponse[KEY_A]).toBeUndefined();
    expect(useNotebookChatStore.getState().isStreaming[KEY_A]).toBeUndefined();

    await act(async () => {
      release();
      await Promise.resolve();
    });
    await flush();

    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(useNotebookChatStore.getState().pendingResponse[KEY_A]).toBeUndefined();
    expect(bodyText()).not.toContain('IN-FLIGHT PARTIAL');
    expect(bodyText()).not.toContain('IN-FLIGHT TAIL');
    expect(bodyText()).not.toContain('IN-FLIGHT FINAL');
    expect(rows.get(KEY_A)?.messages).toEqual([]);
  });

  it('a delayed non-streaming (reasoning) response cannot repopulate a durably cleared conversation', async () => {
    mount({ projectId: A });
    await flush();

    const reasoningButton = Array.from(document.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').trim() === 'Reasoning'
    ) as HTMLButtonElement | undefined;
    expect(reasoningButton, 'Reasoning toggle').toBeTruthy();
    act(() => reasoningButton!.click());

    setInput('ASK REASONING');
    clickSend();
    await flush(3);
    expect(bodyText()).toContain('ASK REASONING');

    const write = deferWrite(KEY_A);
    startClear();
    await flush(2);
    await write.settle();

    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(rows.get(KEY_A)?.messages).toEqual([]);

    await act(async () => {
      reasoningControl.release();
      await Promise.resolve();
    });
    await flush();

    expect(useNotebookChatStore.getState().getMessages(KEY_A)).toEqual([]);
    expect(bodyText()).not.toContain('REASONING LATE ANSWER');
    expect(rows.get(KEY_A)?.messages).toEqual([]);
  });
});
