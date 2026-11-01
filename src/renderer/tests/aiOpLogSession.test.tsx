/**
 * `ai_op_log_list` requires a SESSION ID, and Tauri maps it as `sessionId`.
 *
 * Reported live: merely opening `#/rfis` produced
 *   `ai_op_log_list invalid args 'sessionId': missing required key sessionId`
 * because the header Actions panel called it with `session_id: 'default'` — a
 * snake_case key that Tauri silently ignores plus a fabricated session.
 *
 * The panel now asks the conversation store for the REAL active conversation
 * and makes no call at all when none exists. These tests pin both halves:
 * absent session → no invocation; present session → the exact camelCase args.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import i18n from '../i18n';

let opLogRows: any[] = [];
const invoke = vi.fn(async (command: string, _args?: any) => {
  if (command === 'ai:opLogList') return opLogRows;
  if (command === 'ai:opLogUndo') return opLogRows[0] ?? {};
  if (command === 'task:update') return { id: 'task-9', title: 'Steypa', status: 'todo' };
  return [];
});

const toastCalls = { success: vi.fn(), error: vi.fn() };

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

vi.mock('../components/ui/toast', () => ({
  useToast: () => ({ ...toastCalls, info: vi.fn(), warning: vi.fn() }),
}));

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('AI operations panel — session contract', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    invoke.mockClear();
    opLogRows = [];
    toastCalls.success.mockClear();
    toastCalls.error.mockClear();
    const { useAiConversationStore } = await import('../store/useAiConversationStore');
    useAiConversationStore.setState({ activeConversationId: null });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function renderPanel() {
    const { AiActionsPanel } = await import('../components/ai/AiActionsPanel');
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(AiActionsPanel, {})));
    });
    await flush();
  }

  it('does not call ai:opLogList before a real conversation exists', async () => {
    await renderPanel();

    const calls = invoke.mock.calls.filter(([c]) => c === 'ai:opLogList');
    expect(calls).toHaveLength(0);
  });

  it('sends sessionId (camelCase) with the active conversation, never a placeholder', async () => {
    const { useAiConversationStore } = await import('../store/useAiConversationStore');
    act(() => {
      useAiConversationStore.setState({ activeConversationId: 'conv-real-42' });
    });

    await renderPanel();

    const calls = invoke.mock.calls.filter(([c]) => c === 'ai:opLogList');
    expect(calls).toHaveLength(1);
    const [, args] = calls[0];
    expect(args).toEqual({ sessionId: 'conv-real-42', limit: 20 });
    expect(args).not.toHaveProperty('session_id');
    expect(args).not.toHaveProperty('sessionId', 'default');
  });

  it('re-fetches when the active conversation changes, and never with a stale id', async () => {
    const { useAiConversationStore } = await import('../store/useAiConversationStore');
    act(() => {
      useAiConversationStore.setState({ activeConversationId: 'conv-a' });
    });
    await renderPanel();

    act(() => {
      useAiConversationStore.setState({ activeConversationId: 'conv-b' });
    });
    await flush();

    const sessions = invoke.mock.calls
      .filter(([c]) => c === 'ai:opLogList')
      .map(([, args]) => args.sessionId);
    expect(sessions).toContain('conv-a');
    expect(sessions[sessions.length - 1]).toBe('conv-b');
    expect(sessions).not.toContain('default');
  });

  it('displays the durable operation the log returns for that conversation', async () => {
    const { useAiConversationStore } = await import('../store/useAiConversationStore');
    opLogRows = [
      {
        id: 7,
        sessionId: 'conv-real-42',
        ts: Date.now(),
        toolName: 'update_task',
        entityType: 'task',
        entityId: 'task-9',
        action: 'update',
        argsJson: JSON.stringify({ id: 'task-9', title: 'Steypa' }),
        resultJson: 'Updated "Steypa" - status done.',
        undoData: JSON.stringify({
          undoAction: 'update',
          entityType: 'task',
          previousState: { id: 'task-9', title: 'Steypa', status: 'todo' },
        }),
        undone: 0,
      },
    ];
    act(() => {
      useAiConversationStore.setState({ activeConversationId: 'conv-real-42' });
    });

    await renderPanel();

    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(toggle).toBeTruthy();
    await act(async () => {
      toggle.click();
    });
    await flush();

    const text = document.body.textContent || '';
    expect(text).toContain('Steypa');
    expect(text).toContain(i18n.t('ai:actionUpdated'));
  });

  it('Undo asks for the rendered conversation, restores the row, and reports the outcome', async () => {
    const { useAiConversationStore } = await import('../store/useAiConversationStore');
    opLogRows = [
      {
        id: 7,
        sessionId: 'conv-real-42',
        ts: Date.now(),
        toolName: 'update_task',
        entityType: 'task',
        entityId: 'task-9',
        action: 'update',
        argsJson: JSON.stringify({ id: 'task-9', title: 'Steypa' }),
        resultJson: 'Updated "Steypa" - status done.',
        undoData: JSON.stringify({
          undoAction: 'update',
          entityType: 'task',
          previousState: { id: 'task-9', title: 'Steypa', status: 'todo' },
        }),
        undone: 0,
      },
    ];
    act(() => {
      useAiConversationStore.setState({ activeConversationId: 'conv-real-42' });
    });

    await renderPanel();

    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    await act(async () => {
      toggle.click();
    });
    await flush();

    const undoButton = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.getAttribute('title') === i18n.t('ai:undoThisAction')
    );
    expect(undoButton).toBeTruthy();
    await act(async () => {
      undoButton!.click();
    });
    await flush();

    // The undo lookup asked for the ACTIVE conversation, never 'default'.
    const undoLists = invoke.mock.calls.filter(
      ([c, args]) => c === 'ai:opLogList' && args?.limit === 100
    );
    expect(undoLists).toHaveLength(1);
    expect(undoLists[0][1]).toEqual({ sessionId: 'conv-real-42', limit: 100 });

    // The register was restored with the stored previous state…
    const updateCall = invoke.mock.calls.find(([c]) => c === 'task:update');
    expect(updateCall?.[1]).toEqual({
      id: 'task-9',
      data: { id: 'task-9', title: 'Steypa', status: 'todo' },
    });
    // …and the operation was marked undone with Tauri's argument name.
    const markCall = invoke.mock.calls.find(([c]) => c === 'ai:opLogUndo');
    expect(markCall?.[1]).toEqual({ operationId: 7 });

    // The outcome reached the user, not only the console.
    expect(toastCalls.success).toHaveBeenCalledTimes(1);
    expect(toastCalls.success.mock.calls[0][1]).toContain('restored previous state');
    expect(toastCalls.error).not.toHaveBeenCalled();
  });
});
