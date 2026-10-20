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
import '../i18n';

const invoke = vi.fn(async (_command: string, _args?: any) => []);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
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
});
