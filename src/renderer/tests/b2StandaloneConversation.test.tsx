/**
 * B2 RESIDUAL-01 — standalone-page conversation identity.
 *
 * These render the REAL `ChatInterface` against the REAL `agentController`
 * history/clear/scope methods (only model streaming and IPC are mocked). They
 * reproduce the defect the independent acceptance found: a standalone
 * `/tasks`, `/rfis` or `/risks` page publishes its open project as
 * `surfaceProjectId`, while the chat panel loaded and cleared history with the
 * absent route id — so Project B's page showed the portfolio transcript, and
 * clearing a project deleted the shared base row.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';

const rows = vi.hoisted(() => new Map<string, any>());
const failures = vi.hoisted(() => ({ save: false }));
const toastCalls = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));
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
const vision = vi.hoisted(() => ({
  allowCloud: false,
  describe: vi.fn(async () => 'a concrete wall'),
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
        // A test may hold the durable write open to reproduce a clear whose
        // completion arrives after the displayed conversation changed.
        const deferred = pendingWrites.get(id);
        if (deferred) {
          await deferred.promise;
          pendingWrites.delete(id);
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
          await deferred.promise;
          pendingWrites.delete(id);
        }
        rows.delete(id);
        return true;
      }
      if (command === 'project:list') {
        return [
          { id: A, name: 'Alpha Standalone', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Standalone', projectNr: 'BRAVO-2' },
        ];
      }
      if (command === 'settings:get') {
        return { aiProvider: 'openrouter', cloudProvider: 'openrouter' };
      }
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
  cloudNativeVisionAvailable: () => vision.allowCloud,
  describeImagesForChat: (...args: unknown[]) => vision.describe(...args),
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

vi.mock('../components/ai/JarvisWorkflowPanel', () => ({
  JarvisWorkflowPanel: () => null,
}));

import '../i18n';
import { ChatInterface } from '../components/ai/ChatInterface';
import { agentController, MAIN_CHAT_CONVERSATION_ID } from '../lib/agentController';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import {
  clearCloudConsent,
  getPendingCloudConsent,
  resolvePendingCloudConsent,
} from '../lib/cloudConsent';

const processStreamSpy = vi.spyOn(agentController as any, 'processMessageStream');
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

/** Hold the next durable write for `id` until the test settles it. */
function deferWrite(id: string) {
  let resolve!: (value: any) => void;
  let reject!: (reason?: any) => void;
  const promise = new Promise<any>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  pendingWrites.set(id, { promise, resolve, reject });
  return {
    async settle(fail = false) {
      await act(async () => {
        if (fail) reject(new Error('injected durable save failure'));
        else resolve(true);
        await Promise.resolve();
      });
      await flush();
    },
  };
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

function bodyText(): string {
  return document.body.textContent ?? '';
}

function clickButtonByTitle(title: string) {
  const button = document.querySelector(`button[title="${title}"]`) as HTMLButtonElement | null;
  expect(button, `button titled ${title}`).toBeTruthy();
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

function setSurface(projectId: string | null) {
  act(() => {
    useAtlasContextStore.getState().setSurfaceProject(projectId);
  });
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

/** The consent prompt is raised asynchronously (vision resolution first). */
async function waitForPendingConsent(conversationId: string) {
  for (let i = 0; i < 30; i += 1) {
    const pending = getPendingCloudConsent(conversationId);
    if (pending) return pending;
    await flush(2);
  }
  return getPendingCloudConsent(conversationId);
}

const CONV = MAIN_CHAT_CONVERSATION_ID;

function seedConversations() {
  rows.set(`${CONV}::${A}`, {
    projectId: A,
    messages: [
      { role: 'user', kind: 'user', content: 'ALPHA HISTORY ONLY', projectId: A },
    ],
  });
  rows.set(`${CONV}::${B}`, {
    projectId: B,
    messages: [
      { role: 'user', kind: 'user', content: 'BRAVO HISTORY ONLY', projectId: B },
    ],
  });
  rows.set(CONV, {
    projectId: null,
    messages: [{ role: 'user', kind: 'user', content: 'PORTFOLIO HISTORY ONLY' }],
  });
}

beforeEach(() => {
  clearCloudConsent();
  rows.clear();
  failures.save = false;
  toastCalls.error.mockClear();
  toastCalls.warning.mockClear();
  toastCalls.success.mockClear();
  toastCalls.info.mockClear();
  pendingReads.clear();
  pendingWrites.clear();
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  seedConversations();
  vision.allowCloud = false;
  vision.describe.mockClear();
  useAtlasContextStore.getState().setSurfaceProject(null);
  useAtlasContextStore.getState().clearKind('task');
  useAtlasContextStore.getState().clearKind('rfi');
  useAtlasContextStore.getState().clearKind('risk');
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
});

describe('B2 RESIDUAL-01 — standalone pages load their own project history', () => {
  it.each(['/tasks', '/rfis', '/risks'])(
    '%s with a Project A row selected shows Project A history',
    async (path) => {
      setSurface(A);
      render(path);
      await flush();

      expect(bodyText()).toContain('ALPHA HISTORY ONLY');
      expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
      expect(bodyText()).not.toContain('PORTFOLIO HISTORY ONLY');
    }
  );

  it("switching A → B → A never displays the other project's transcript", async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    setSurface(B);
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('PORTFOLIO HISTORY ONLY');

    setSurface(A);
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
  });

  it('a remount/reload restores the project transcript when the selection is restored', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    act(() => root?.unmount());
    root = null;
    host?.remove();
    host = null;
    document.body.innerHTML = '';

    // The page restores its selected row after the reload.
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
  });

  it('no project identity still uses the explicit portfolio conversation', async () => {
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('PORTFOLIO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
  });

  it('an unreadable explicit project refuses instead of using the portfolio conversation', async () => {
    const missing = 'dddddddd-0000-4000-8000-00000000000d';
    setSurface(missing);
    render('/tasks');
    await flush();

    // Fail closed: no portfolio transcript is shown under the project label.
    expect(bodyText()).not.toContain('PORTFOLIO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');

    const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )!.set!;
    act(() => {
      setter.call(textarea, 'What is the status?');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sendButton = textarea.nextElementSibling as HTMLButtonElement;
    act(() => sendButton.click());
    await flush();

    expect(processStreamSpy).not.toHaveBeenCalled();
  });
});

describe('B2 RESIDUAL-01 — clearing is scoped to the identified conversation', () => {
  it('clearing Project A leaves B and the portfolio intact', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush();

    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('PORTFOLIO HISTORY ONLY');

    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
    expect(rows.get(`${CONV}::${B}`)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO HISTORY ONLY',
    ]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO HISTORY ONLY',
    ]);

    setSurface(B);
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
  });

  it('a failed durable clear keeps the thread visible, reports the failure, and a retry clears (M1)', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    failures.save = true;
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush();

    // The UI did not pretend the clear happened.
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');
    expect(rows.get(`${CONV}::${A}`)?.messages).toHaveLength(1);
    expect(toastCalls.error).toHaveBeenCalledWith(
      'The chat was not cleared',
      expect.stringContaining('still here')
    );

    failures.save = false;
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush();

    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
  });

  it('clearing during a pending cloud-consent prompt cancels only that prompt and clears A', async () => {
    vision.allowCloud = true;
    setSurface(A);
    render('/tasks');
    await flush();

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'wall.png', {
      type: 'image/png',
    });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    act(() => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();

    const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )!.set!;
    act(() => {
      setter.call(textarea, 'What is in this image?');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sendButton = textarea.nextElementSibling as HTMLButtonElement;
    act(() => sendButton.click());
    await flush();

    const pending = await waitForPendingConsent(MAIN_CHAT_CONVERSATION_ID);
    expect(pending).toBeTruthy();
    expect(pending!.request.projectId).toBe(A);
    expect(pending!.request.projectName).toBe('Alpha Standalone');

    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush();

    expect(getPendingCloudConsent(MAIN_CHAT_CONVERSATION_ID)).toBeNull();
    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
    expect(rows.get(`${CONV}::${B}`)?.messages).toHaveLength(1);
    expect(rows.get(CONV)?.messages).toHaveLength(1);
  });
});

describe('B2 RESIDUAL-01 — asynchronous and in-flight identity safety', () => {
  it('an out-of-order history response cannot overwrite the newly selected project', async () => {
    const deferredA = (() => {
      let resolve!: (value: any) => void;
      const promise = new Promise((r) => {
        resolve = r;
      });
      return { promise, resolve };
    })();
    const deferredB = (() => {
      let resolve!: (value: any) => void;
      const promise = new Promise((r) => {
        resolve = r;
      });
      return { promise, resolve };
    })();
    pendingReads.set(`${CONV}::${A}`, deferredA);
    pendingReads.set(`${CONV}::${B}`, deferredB);

    setSurface(A);
    render('/tasks');
    await flush();
    expect(pendingReads.has(`${CONV}::${A}`)).toBe(true);

    setSurface(B);
    await flush();

    // B answers first and becomes the visible conversation.
    await act(async () => {
      deferredB.resolve(rows.get(`${CONV}::${B}`));
      await Promise.resolve();
    });
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');

    // A's slow response arrives later and must be discarded.
    await act(async () => {
      deferredA.resolve(rows.get(`${CONV}::${A}`));
      await Promise.resolve();
    });
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
  });

  it('navigating to Project B during a pending inference discards the old answer', async () => {
    let sawAbort = false;
    processStreamSpy.mockImplementation((_message: string, options: any) =>
      (async function* () {
        yield 'OLD PROJECT PARTIAL';
        await new Promise<void>((resolve) => {
          options.signal?.addEventListener(
            'abort',
            () => {
              sawAbort = true;
              resolve();
            },
            { once: true }
          );
        });
        yield { content: 'OLD PROJECT FINAL', agentName: 'Atlas', toolCalls: [], metadata: {} };
      })()
    );

    setSurface(A);
    render('/tasks');
    await flush();

    const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )!.set!;
    act(() => {
      setter.call(textarea, 'What changed?');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sendButton = textarea.nextElementSibling as HTMLButtonElement;
    act(() => sendButton.click());
    await flush();

    expect(processStreamSpy).toHaveBeenCalledTimes(1);
    expect((processStreamSpy.mock.calls[0][1] as any).projectId).toBe(A);
    expect(bodyText()).toContain('OLD PROJECT PARTIAL');

    setSurface(B);
    await flush();

    expect(sawAbort).toBe(true);
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('OLD PROJECT PARTIAL');
    expect(bodyText()).not.toContain('OLD PROJECT FINAL');
  });

  it('pins the displayed conversation identity for a project turn (M2)', async () => {
    setSurface(A);
    render('/tasks');
    await flush();

    await typeAndSend('What changed?');

    expect(processStreamSpy).toHaveBeenCalledTimes(1);
    const options = processStreamSpy.mock.calls[0][1] as any;
    expect(options.projectId).toBe(A);
    expect(options.conversationProjectId).toBe(A);
  });

  it('pins the explicit portfolio conversation when no project is displayed (M2)', async () => {
    render('/tasks');
    await flush();

    await typeAndSend('What changed?');

    expect(processStreamSpy).toHaveBeenCalledTimes(1);
    const options = processStreamSpy.mock.calls[0][1] as any;
    expect(options.projectId).toBeUndefined();
    expect(options.conversationProjectId).toBeNull();
  });

  it('the vision pre-pass asks for authorization on the resolved project, not the portfolio', async () => {
    vision.allowCloud = true;
    setSurface(A);
    render('/tasks');
    await flush();

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'wall.png', {
      type: 'image/png',
    });
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    act(() => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();

    const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )!.set!;
    act(() => {
      setter.call(textarea, 'What is in this image?');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sendButton = textarea.nextElementSibling as HTMLButtonElement;
    act(() => sendButton.click());
    await flush();

    const pending = await waitForPendingConsent(MAIN_CHAT_CONVERSATION_ID);
    expect(pending).toBeTruthy();
    expect(pending!.request.projectId).toBe(A);
    expect(pending!.request.projectName).toBe('Alpha Standalone');
    expect(pending!.request.trigger).toBe('vision');

    // Resolve closed so the turn finishes without sending image bytes.
    act(() => {
      resolvePendingCloudConsent(MAIN_CHAT_CONVERSATION_ID, 'deny');
    });
    await flush();
  });
});

describe('B2 CLEAR-IDENTITY-RACE — a pending clear may only affect the conversation it targeted', () => {
  it('a successful Clear A that completes after switching to B leaves B displayed and clears only A', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    const write = deferWrite(`${CONV}::${A}`);
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush(2);

    // The user switches to B while A's durable clear is still in flight.
    setSurface(B);
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');

    await write.settle();

    // B's visible transcript is untouched, and no failure was reported.
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(toastCalls.error).not.toHaveBeenCalled();

    // A's durable clear still succeeded, and no other conversation moved.
    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
    expect(rows.get(`${CONV}::${B}`)?.messages.map((m: any) => m.content)).toEqual([
      'BRAVO HISTORY ONLY',
    ]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO HISTORY ONLY',
    ]);
    expect(JSON.parse(localStorage.getItem(`conversation_${CONV}::${A}`)!).history).toEqual([]);

    // Returning to A shows the cleared conversation.
    setSurface(A);
    await flush();
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
  });

  it('a failed Clear A after switching to B neither replaces B nor reports B as failed', async () => {
    localStorage.setItem(
      `conversation_${CONV}::${A}`,
      JSON.stringify({
        history: [{ role: 'user', content: 'LOCAL ALPHA MIRROR', projectId: A }],
        projectId: A,
      })
    );
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    const write = deferWrite(`${CONV}::${A}`);
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush(2);

    setSurface(B);
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');

    await write.settle(true);

    // B is still B, and the failure was not attributed to it.
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(toastCalls.error).not.toHaveBeenCalled();
    // A's stored conversation (durable and local) is preserved.
    expect(rows.get(`${CONV}::${A}`)?.messages.map((m: any) => m.content)).toEqual([
      'ALPHA HISTORY ONLY',
    ]);
    expect(
      JSON.parse(localStorage.getItem(`conversation_${CONV}::${A}`)!).history.map(
        (m: any) => m.content
      )
    ).toEqual(['LOCAL ALPHA MIRROR']);

    setSurface(A);
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');
  });

  it('A → B → A before Clear A settles shows the cleared conversation, not a stale pre-clear read', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    const write = deferWrite(`${CONV}::${A}`);
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush(2);

    setSurface(B);
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');

    // Back to A while the clear is still pending: the old row is readable.
    setSurface(A);
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    await write.settle();

    // A completion that targeted A may clear A, and must not leave the stale
    // pre-clear read on screen.
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
  });

  it('a portfolio Clear that completes after moving to Project A leaves A displayed and clears only the base row', async () => {
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('PORTFOLIO HISTORY ONLY');

    const write = deferWrite(CONV);
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush(2);

    setSurface(A);
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    await write.settle();

    expect(bodyText()).toContain('ALPHA HISTORY ONLY');
    expect(bodyText()).not.toContain('PORTFOLIO HISTORY ONLY');
    expect(rows.has(CONV)).toBe(false);
    expect(rows.get(`${CONV}::${A}`)?.messages).toHaveLength(1);
    expect(rows.get(`${CONV}::${B}`)?.messages).toHaveLength(1);

    setSurface(null);
    await flush();
    expect(bodyText()).not.toContain('PORTFOLIO HISTORY ONLY');
  });

  it('two near-simultaneous clears each affect only their own identity', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    const aWrite = deferWrite(`${CONV}::${A}`);
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush(2);

    setSurface(B);
    await flush();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');

    const bWrite = deferWrite(`${CONV}::${B}`);
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush(2);

    await aWrite.settle();
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');

    await bWrite.settle();
    expect(bodyText()).not.toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');

    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
    expect(rows.get(`${CONV}::${B}`)?.messages).toEqual([]);
    expect(rows.get(CONV)?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO HISTORY ONLY',
    ]);
  });

  it('a clear followed by a reload keeps the conversation cleared', async () => {
    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush();
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');

    act(() => root?.unmount());
    root = null;
    host?.remove();
    host = null;
    document.body.innerHTML = '';

    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(rows.get(`${CONV}::${A}`)?.messages).toEqual([]);
  });

  it('a stale asynchronous completion after the identity changed cannot replace the new transcript', async () => {
    let resolveB!: (value: any) => void;
    const bRead = new Promise<any>((resolve) => {
      resolveB = resolve;
    });
    pendingReads.set(`${CONV}::${B}`, { promise: bRead, resolve: resolveB });

    setSurface(A);
    render('/tasks');
    await flush();
    expect(bodyText()).toContain('ALPHA HISTORY ONLY');

    const write = deferWrite(`${CONV}::${A}`);
    clickButtonByTitle('Clear chat history');
    await flush(2);
    clickConfirmClear();
    await flush(2);

    // B's history read is deliberately still in flight when A's clear lands.
    setSurface(B);
    await flush(2);
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');

    await write.settle();
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
    expect(toastCalls.error).not.toHaveBeenCalled();

    await act(async () => {
      resolveB(rows.get(`${CONV}::${B}`));
      await Promise.resolve();
    });
    await flush();

    // The clear completion did not invalidate B's own read.
    expect(bodyText()).toContain('BRAVO HISTORY ONLY');
    expect(bodyText()).not.toContain('ALPHA HISTORY ONLY');
  });
});
