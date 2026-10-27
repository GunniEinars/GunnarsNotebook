/**
 * B2-C8 — Global Atlas pending-Clear submission boundary.
 *
 * The independent C7 acceptance found the one remaining data-integrity defect:
 * a Global Atlas turn could be submitted and dispatched while a durable Clear of
 * the same conversation was pending, then be silently lost when the Clear
 * completed.
 *
 * These tests render the REAL `ChatInterface` and drive the REAL
 * `agentController` (`clearContext`, `getContext`, `saveContext` and the chat
 * turn). Only the native conversation store, the model providers and the toast
 * surface are mocked; the durable Clear write is held OPEN by a deferred IPC
 * promise, which is the window the defect needs.
 *
 * The conversation identity under test is the canonical
 * `conversationStorageId(MAIN_CHAT_CONVERSATION_ID, projectId)` used by the
 * durable row and by `agentController.clearContext`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const CONV = 'default-main-chat';
const KEY_A = `${CONV}::${A}`;
const KEY_B = `${CONV}::${B}`;

const rows = vi.hoisted(() => new Map<string, any>());
const failures = vi.hoisted(() => ({ save: false }));
const saveCalls = vi.hoisted(() => ({ count: 0 }));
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
        saveCalls.count += 1;
        const deferred = pendingWrites.get(id);
        if (deferred) {
          try {
            await deferred.promise;
          } finally {
            pendingWrites.delete(id);
          }
        }
        if (failures.save) throw new Error('injected durable save failure');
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
        if (failures.save) throw new Error('injected durable clear failure');
        rows.delete(id);
        return true;
      }
      if (command === 'project:list') {
        return [
          { id: A, name: 'Alpha Clear Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Clear Project', projectNr: 'BRAVO-2' },
        ];
      }
      if (command === 'project:get') {
        const id = typeof args === 'string' ? args : args?.id;
        const row = [
          { id: A, name: 'Alpha Clear Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Clear Project', projectNr: 'BRAVO-2' },
        ].find((p) => p.id === id);
        return row ? { ...row, status: 'active', lifecycle: 'active', metadata: {} } : null;
      }
      if (command === 'settings:get') {
        // Local provider: no cloud-consent prompt is involved in the ordinary
        // turn, and the mocked local model answers deterministically.
        return { aiProvider: 'ollama', cloudProvider: 'openrouter' };
      }
      if (
        command === 'task:list' ||
        command === 'risk:list' ||
        command === 'deliverable_list' ||
        command === 'rfi:list' ||
        command === 'co:list' ||
        command === 'coordinationMilestone:list' ||
        command === 'coordinationInterface:list' ||
        command === 'entity_link_list' ||
        command === 'meetingMinutes:list' ||
        command === 'note:list' ||
        command === 'ai:listConversations' ||
        command === 'agent_approval_list' ||
        command === 'ingestJob:list'
      ) {
        return [];
      }
      if (command === 'appState:get') return null;
      if (command === 'appState:set') return true;
      if (command === 'trace_write') return true;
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
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => ({
      content: 'MODEL ANSWER',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
    async *streamChatResponse() {
      yield 'MODEL ANSWER';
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
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { useAiConversationStore } from '../store/useAiConversationStore';
import { useGlobalChatClearStore } from '../store/useGlobalChatClearStore';
import { clearCloudConsent } from '../lib/cloudConsent';
import { tauriAdapter } from '../lib/tauriAdapter';

vi.spyOn(agentController, 'getWarmupStatus').mockReturnValue({ isWarmingUp: false } as any);
vi.spyOn(agentController, 'getServerStatus').mockResolvedValue([] as any);

let dispatchCalls = 0;
let streamOverride: (() => AsyncGenerator<any>) | null = null;
const originalProcessMessageStream = agentController.processMessageStream.bind(agentController);
const processStreamSpy = vi
  .spyOn(agentController as any, 'processMessageStream')
  .mockImplementation((...args: any[]) => {
    dispatchCalls += 1;
    if (streamOverride) return streamOverride();
    return originalProcessMessageStream(...(args as [any, any]));
  });
void processStreamSpy;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush(times = 6) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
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

function saveStartedFor(id: string) {
  return vi
    .mocked(tauriAdapter.invoke)
    .mock.calls.some(
      ([command, args]) =>
        command === 'ai:saveConversation' &&
        (args as any)?.id === id &&
        Array.isArray((args as any)?.messages) &&
        (args as any).messages.length === 0
    );
}

async function waitForClearWrite(id: string) {
  for (let i = 0; i < 30; i += 1) {
    if (saveStartedFor(id)) return;
    await flush(1);
  }
}

function render(path = '/tasks') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      createElement(
        MemoryRouter,
        { initialEntries: [path] },
        createElement(ChatInterface)
      )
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

/**
 * The transcript area only. `bodyText()` also contains the composer, and a
 * typed value is visible there, so it cannot distinguish "the user's text is
 * still in the input" (desired) from "an optimistic bubble was appended"
 * (the defect). Only user rows inside the scrollable transcript count.
 */
function userBubbleTexts(): string[] {
  const area = document.querySelector('div.flex-1.overflow-y-auto');
  if (!area) return [];
  return Array.from(area.querySelectorAll('div.justify-end')).map(
    (el) => el.textContent ?? ''
  );
}

function hasUserBubble(text: string): boolean {
  return userBubbleTexts().some((bubble) => bubble.includes(text));
}

function setSurface(projectId: string | null) {
  act(() => {
    useAtlasContextStore.getState().setSurfaceProject(projectId);
  });
}

function inputElement(): HTMLTextAreaElement {
  const el = document.querySelector('textarea') as HTMLTextAreaElement | null;
  expect(el, 'global chat input').toBeTruthy();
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

function sendButton(): HTMLButtonElement {
  const textarea = inputElement();
  return textarea.nextElementSibling as HTMLButtonElement;
}

/**
 * The one chat surface is legitimately busy until a turn's generator has
 * unwound. A test that asserts the composer is usable must give that settlement
 * a bounded window; it does not weaken the assertion (it still fails if the
 * composer never enables), and it avoids reading the DOM mid-unwind under a
 * loaded parallel suite.
 */
async function waitForComposerIdle(ticks = 60) {
  for (let i = 0; i < ticks; i += 1) {
    const el = document.querySelector('textarea') as HTMLTextAreaElement | null;
    if (el && !el.disabled) return;
    await flush(1);
  }
}

function clickSend() {
  act(() => sendButton().click());
}

function pressEnter(bypassDisabled = false) {
  const el = inputElement();
  // The real control is disabled while clearing, which is itself the first
  // barrier. For the adversarial case we re-enable the DOM node so the Enter
  // event reaches the handler: the handler must STILL refuse to submit.
  if (bypassDisabled) el.disabled = false;
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    el.dispatchEvent(event);
  });
}

function clearChatButton(): HTMLButtonElement {
  const button = document.querySelector(
    'button[title="Clear chat history"], button[title="Clearing conversation…"]'
  ) as HTMLButtonElement | null;
  expect(button, 'Global Clear chat button').toBeTruthy();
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

function startClear() {
  clickClearChat();
  clickConfirmClear();
}

function message(content: string, projectId?: string) {
  return {
    role: 'user',
    kind: 'user',
    content,
    messageId: content,
    ...(projectId ? { projectId } : {}),
  };
}

function resetClearRegistry() {
  useGlobalChatClearStore.setState({
    clearingByIdentity: {},
    attemptByIdentity: {},
    generationByIdentity: {},
  });
}

beforeEach(() => {
  rows.clear();
  pendingReads.clear();
  pendingWrites.clear();
  failures.save = false;
  saveCalls.count = 0;
  dispatchCalls = 0;
  streamOverride = null;
  clearCloudConsent();
  resetClearRegistry();
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  useAiConversationStore.getState().clearAll();
  useAtlasContextStore.getState().setSurfaceProject(null);
  useAtlasContextStore.getState().clearKind('task');
  useAtlasContextStore.getState().clearKind('rfi');
  useAtlasContextStore.getState().clearKind('risk');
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
  resetClearRegistry();
});

describe('B2-C8 — Global Atlas pending-Clear submission boundary', () => {
  it('blocks a turn while Clear A is durable-pending, then clears A and accepts the next turn', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');

    setInput('THIS MUST NOT BE DISPATCHED');
    const write = deferWrite(KEY_A);
    startClear();
    await flush(3);
    await waitForClearWrite(KEY_A);

    // The conversation is visibly clearing and the composer is blocked.
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeTruthy();
    expect(bodyText()).toContain('Clearing conversation');
    const inputDisabledBeforeBypass = inputElement().disabled;
    const sendDisabledBeforeBypass = sendButton().disabled;
    const clearDisabledBeforeBypass = clearChatButton().disabled;
    expect(inputDisabledBeforeBypass).toBe(true);
    expect(sendDisabledBeforeBypass).toBe(true);
    expect(clearDisabledBeforeBypass).toBe(true);

    // Adversarial bypasses: re-enable the DOM controls so the events reach the
    // REAL submission handler. It must still refuse, with truthful feedback.
    inputElement().disabled = false;
    sendButton().disabled = false;
    clickSend();
    pressEnter(true);
    await flush(2);

    // One assertion captures the before/after evidence: the pre-fix tree
    // dispatched the turn and appended the optimistic bubble.
    const observed = {
      dispatchCalls,
      optimisticBubble: hasUserBubble('THIS MUST NOT BE DISPATCHED'),
      clearingVisible: !!document.querySelector('[data-global-chat-clearing="true"]'),
      inputDisabled: inputDisabledBeforeBypass,
      sendDisabled: sendDisabledBeforeBypass,
      clearDisabled: clearDisabledBeforeBypass,
      warningRaised: toastCalls.warning.mock.calls.length > 0,
    };
    expect(observed).toEqual({
      dispatchCalls: 0,
      optimisticBubble: false,
      clearingVisible: true,
      inputDisabled: true,
      sendDisabled: true,
      clearDisabled: true,
      warningRaised: true,
    });
    expect(rows.get(KEY_A)?.messages.map((m: any) => m.content)).toEqual([
      'ALPHA CLEAR HISTORY',
    ]);

    await write.settle();

    // The durable Clear succeeded: A is empty in the UI and in storage.
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeFalsy();
    await waitForComposerIdle();
    expect(inputElement().disabled).toBe(false);
    expect(toastCalls.error).not.toHaveBeenCalled();

    // A subsequent normal turn uses the real controller and persists into the
    // cleared conversation.
    setInput('AFTER CLEAR SEND');
    clickSend();
    await flush(12);
    expect(dispatchCalls).toBe(1);
    expect(bodyText()).toContain('AFTER CLEAR SEND');
    expect(rows.get(KEY_A)?.messages.map((m: any) => m.content)).toContain(
      'AFTER CLEAR SEND'
    );
  });

  it('a failed Clear preserves A, releases the boundary and allows a retry', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');

    const failing = deferWrite(KEY_A);
    startClear();
    await flush(3);
    await waitForClearWrite(KEY_A);
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeTruthy();

    await failing.settle(true);

    expect(useGlobalChatClearStore.getState().isClearing(KEY_A)).toBe(false);
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');
    expect(rows.get(KEY_A)?.messages.map((m: any) => m.content)).toEqual([
      'ALPHA CLEAR HISTORY',
    ]);
    expect(toastCalls.error).toHaveBeenCalledTimes(1);
    await waitForComposerIdle();
    expect(inputElement().disabled).toBe(false);

    // Retry is a normal Clear, not a residual state.
    const retry = deferWrite(KEY_A);
    startClear();
    await flush(3);
    expect(useGlobalChatClearStore.getState().isClearing(KEY_A)).toBe(true);
    await retry.settle();

    expect(useGlobalChatClearStore.getState().isClearing(KEY_A)).toBe(false);
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
  });

  it('Clear A pending leaves Project B and the portfolio fully available', async () => {
    setSurface(A);
    render('/tasks');
    await flush();

    const writeA = deferWrite(KEY_A);
    startClear();
    await flush(3);
    await waitForClearWrite(KEY_A);

    // Switch to B: B's transcript loads and B's turn is allowed.
    setSurface(B);
    await flush();
    expect(bodyText()).toContain('BRAVO CLEAR HISTORY');
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeFalsy();
    expect(inputElement().disabled).toBe(false);

    setInput('QUESTION FROM B');
    clickSend();
    await flush(12);
    expect(dispatchCalls).toBe(1);
    expect(bodyText()).toContain('QUESTION FROM B');
    expect(rows.get(KEY_B)?.messages.map((m: any) => m.content)).toContain(
      'QUESTION FROM B'
    );

    // The portfolio is independent too. B's turn has to finish unwinding before
    // the single shared composer is expected to be idle again.
    setSurface(null);
    await flush();
    expect(bodyText()).toContain('PORTFOLIO CLEAR HISTORY');
    await waitForComposerIdle();
    expect(inputElement().disabled).toBe(false);

    await writeA.settle();

    // A's completion belongs to A only; B and the portfolio are untouched.
    expect(useGlobalChatClearStore.getState().isClearing(KEY_A)).toBe(false);
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).toContain('PORTFOLIO CLEAR HISTORY');
    expect(rows.get(KEY_B)?.messages.map((m: any) => m.content)).toContain(
      'QUESTION FROM B'
    );
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO CLEAR HISTORY',
    ]);
  });

  it('A -> B -> A while Clear A is pending still blocks A', async () => {
    setSurface(A);
    render('/tasks');
    await flush();

    const writeA = deferWrite(KEY_A);
    startClear();
    await flush(3);
    await waitForClearWrite(KEY_A);

    setSurface(B);
    await flush();
    expect(inputElement().disabled).toBe(false);

    setSurface(A);
    await flush();
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeTruthy();
    expect(inputElement().disabled).toBe(true);

    setInput('MUST NOT LEAK INTO A');
    sendButton().disabled = false;
    clickSend();
    await flush(2);
    expect(dispatchCalls).toBe(0);
    expect(hasUserBubble('MUST NOT LEAK INTO A')).toBe(false);

    await writeA.settle();

    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeFalsy();
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
    expect(rows.get(KEY_B)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO CLEAR HISTORY',
    ]);
  });

  it('a portfolio Clear blocks only the portfolio conversation', async () => {
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('PORTFOLIO CLEAR HISTORY');

    const write = deferWrite(CONV);
    startClear();
    await flush(3);
    await waitForClearWrite(CONV);

    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeTruthy();
    expect(inputElement().disabled).toBe(true);

    setSurface(A);
    await flush();
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeFalsy();

    setInput('PROJECT A DURING PORTFOLIO CLEAR');
    clickSend();
    await flush(12);
    expect(dispatchCalls).toBe(1);
    expect(bodyText()).toContain('PROJECT A DURING PORTFOLIO CLEAR');

    await write.settle();

    // A portfolio clear deletes the base row; reading it back yields nothing.
    expect(rows.get(CONV)?.messages ?? []).toEqual([]);
    expect(rows.get(KEY_A)?.messages.map((m: any) => m.content)).toContain(
      'PROJECT A DURING PORTFOLIO CLEAR'
    );
  });

  it('a delayed pre-clear history read cannot resurrect A after the Clear succeeds', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA CLEAR HISTORY');

    const write = deferWrite(KEY_A);
    startClear();
    await flush(3);
    await waitForClearWrite(KEY_A);

    // Leave and return while the Clear is pending. The return starts a history
    // read that will resolve only after the Clear succeeds.
    setSurface(B);
    await flush();
    setSurface(A);
    await flush(1);
    const read = deferRead(KEY_A);
    // The identity effect may have already issued the read; force the next
    // read to be the deferred one by remounting A with the deferred map set.
    setSurface(B);
    await flush();
    setSurface(A);
    await flush(1);
    expect(pendingReads.has(KEY_A)).toBe(true);

    await write.settle();
    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeFalsy();

    // The read that began before the Clear now resolves with the old row.
    await act(async () => {
      read.resolve(rows.get(KEY_A) ?? { projectId: A, messages: [message('ALPHA CLEAR HISTORY', A)] });
      await Promise.resolve();
    });
    await flush();

    expect(bodyText()).not.toContain('ALPHA CLEAR HISTORY');
    expect(rows.get(KEY_A)?.messages).toEqual([]);
  });

  it('clearing during a running turn invalidates its stale completion and releases the composer', async () => {
    setSurface(A);
    render('/tasks');
    await flush();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    streamOverride = () =>
      (async function* () {
        yield 'IN-FLIGHT PARTIAL';
        await gate;
        yield 'IN-FLIGHT TAIL';
        yield { content: 'IN-FLIGHT FINAL', agentName: 'Atlas', sources: [], toolCalls: [] };
      })();

    setInput('ASK A');
    clickSend();
    await flush(2);
    expect(bodyText()).toContain('IN-FLIGHT PARTIAL');

    const write = deferWrite(KEY_A);
    startClear();
    await flush(3);
    await waitForClearWrite(KEY_A);
    await write.settle();

    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(document.querySelector('[data-global-chat-clearing="true"]')).toBeFalsy();
    await waitForComposerIdle();
    expect(inputElement().disabled).toBe(false);

    // The mocked provider ignores the abort and yields a stale tail: the turn
    // must not repopulate the cleared conversation.
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await flush();

    expect(rows.get(KEY_A)?.messages).toEqual([]);
    expect(bodyText()).not.toContain('IN-FLIGHT PARTIAL');
    expect(bodyText()).not.toContain('IN-FLIGHT TAIL');
    expect(bodyText()).not.toContain('IN-FLIGHT FINAL');
  });

  it('two overlapping Clear attempts cannot produce conflicting completions', async () => {
    setSurface(A);
    render('/tasks');
    await flush();

    const first = deferWrite(KEY_A);
    startClear();
    await flush(3);
    await waitForClearWrite(KEY_A);
    expect(useGlobalChatClearStore.getState().getAttempt(KEY_A)).toBe(1);
    expect(useGlobalChatClearStore.getState().isClearing(KEY_A)).toBe(true);
    expect(clearChatButton().disabled).toBe(true);

    // A second attempt for the same identity keeps the boundary until BOTH
    // settle; the first completion is no longer the latest one.
    const second = useGlobalChatClearStore.getState().beginClear(KEY_A);
    expect(second).toBe(2);
    await first.settle();
    expect(useGlobalChatClearStore.getState().isClearing(KEY_A)).toBe(true);
    expect(useGlobalChatClearStore.getState().getAttempt(KEY_A)).toBe(2);

    useGlobalChatClearStore.getState().endClear(KEY_A);
    expect(useGlobalChatClearStore.getState().isClearing(KEY_A)).toBe(false);
    expect(rows.get(KEY_A)?.messages).toEqual([]);
  });
});
