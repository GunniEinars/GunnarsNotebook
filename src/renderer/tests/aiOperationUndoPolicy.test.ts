/**
 * Undo support policy for the AI operations log.
 *
 * The Actions panel used to offer Undo for ANY logged `create`/`update`/`delete`
 * that carried undoData. Two classes of row cannot be reversed safely:
 *
 *  - `rfi` — the undo command map routes RFIs to `note:*`, but RFIs live in the
 *    `rfis` table. Undo would modify a different table (or nothing) and report
 *    success.
 *  - `delete` — undoing a delete calls `*_create`, and every create command
 *    mints a NEW uuid, so the original identity (and every dependency/link to
 *    it) is gone. The result is a duplicate row, not a restoration.
 *
 * The guard withholds the action and keeps the history. These tests drive the
 * REAL executor and the REAL panel, and pin that a supported update still works.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let opLogRows: any[] = [];
const invoke = vi.fn(async (command: string, _args?: any) => {
  if (command === 'ai:opLogList') return opLogRows;
  if (command === 'ai:opLogUndo') return opLogRows[0] ?? {};
  if (command === 'task:update') return { id: 'task-9', title: 'Steypa', status: 'todo' };
  return undefined;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

vi.mock('../components/ui/toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

vi.mock('../store/useLogStore', () => ({
  appLog: () => {},
  appWarn: () => {},
  appError: () => {},
}));

import i18n from '../i18n';
import { isUndoSupported, undoUnsupportedReason } from '../lib/aiOperationUndoPolicy';
import { toolExecutor } from '../lib/toolExecutor';

function row(overrides: Record<string, any> = {}) {
  return {
    id: 7,
    sessionId: 'conv-1',
    ts: 1,
    toolName: 'update_task',
    entityType: 'task',
    entityId: 'task-9',
    action: 'update',
    argsJson: '{"id":"task-9","title":"Steypa"}',
    resultJson: 'Updated "Steypa" — status done.',
    undoData: JSON.stringify({
      undoAction: 'update',
      entityType: 'task',
      previousState: { id: 'task-9', title: 'Steypa', status: 'todo' },
    }),
    undone: 0,
    ...overrides,
  };
}

beforeEach(() => {
  invoke.mockClear();
  opLogRows = [];
});

describe('undo support policy', () => {
  it('allows an update, which restores the SAME id from previousState', () => {
    expect(undoUnsupportedReason(row())).toBeNull();
    expect(isUndoSupported(row())).toBe(true);
  });

  it('refuses every RFI operation — the register is not the note table', () => {
    for (const action of ['create', 'update', 'delete']) {
      expect(undoUnsupportedReason(row({ entityType: 'rfi', action }))).toBe(
        'rfi_not_a_note'
      );
    }
    expect(undoUnsupportedReason(row({ entityType: 'RFI', action: 'update' }))).toBe(
      'rfi_not_a_note'
    );
  });

  it('refuses every delete — create mints a new id, so identity is unrecoverable', () => {
    for (const entityType of ['task', 'note', 'event', 'project']) {
      expect(
        undoUnsupportedReason(
          row({ entityType, action: 'delete', undoData: JSON.stringify({ undoAction: 'restore' }) })
        )
      ).toBe('deleted_identity_not_restorable');
    }
  });

  it('reports nothing for an already-undone row, which no surface offers to reverse', () => {
    expect(undoUnsupportedReason(row({ undone: 1 }))).toBeNull();
  });
});

describe('the executor refuses an unsupported reversal and keeps the history', () => {
  it('an RFI update performs no note:* command and no undo mark', async () => {
    opLogRows = [row({ entityType: 'rfi', entityId: 'rfi-31', toolName: 'update_rfi' })];

    const result = await toolExecutor.undoOperation(7, 'conv-1');

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.undoUnsupportedReason).toBe('rfi_not_a_note');
    expect(result.content).toContain('Undo is unavailable');
    expect(result.content).toContain('Nothing was changed.');
    expect(invoke.mock.calls.some(([c]) => String(c).startsWith('note:'))).toBe(false);
    expect(invoke.mock.calls.some(([c]) => c === 'ai:opLogUndo')).toBe(false);
  });

  it('a deleted task is not re-created under a new id, and is not marked undone', async () => {
    opLogRows = [row({ action: 'delete', toolName: 'delete_task', entityId: 'task-9' })];

    const result = await toolExecutor.undoOperation(7, 'conv-1');

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.undoUnsupportedReason).toBe('deleted_identity_not_restorable');
    expect(result.content).toContain('Undo is unavailable');
    expect(invoke.mock.calls.some(([c]) => c === 'task:create')).toBe(false);
    expect(invoke.mock.calls.some(([c]) => c === 'ai:opLogUndo')).toBe(false);
  });

  it('a supported update still restores the row and marks it undone afterwards', async () => {
    opLogRows = [row()];

    const result = await toolExecutor.undoOperation(7, 'conv-1');

    expect(result.metadata?.notApplied).toBeFalsy();
    const updateAt = invoke.mock.calls.findIndex(([c]) => c === 'task:update');
    const markAt = invoke.mock.calls.findIndex(([c]) => c === 'ai:opLogUndo');
    expect(updateAt).toBeGreaterThanOrEqual(0);
    expect(markAt).toBeGreaterThan(updateAt);
  });
});

describe('the Actions panel withholds Undo for unsupported rows and keeps them listed', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    const { useAiConversationStore } = await import('../store/useAiConversationStore');
    useAiConversationStore.setState({ activeConversationId: 'conv-1' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = '';
  });

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function renderExpandedPanel() {
    const { AiActionsPanel } = await import('../components/ai/AiActionsPanel');
    await act(async () => {
      root.render(createElement(MemoryRouter, null, createElement(AiActionsPanel, {})));
    });
    await flush();
    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(toggle).toBeTruthy();
    await act(async () => {
      toggle.click();
    });
    await flush();
  }

  function undoButtons(): HTMLButtonElement[] {
    return Array.from(document.body.querySelectorAll('button')).filter(
      (b) => b.getAttribute('title') === i18n.t('ai:undoThisAction')
    ) as HTMLButtonElement[];
  }

  it('shows the deleted-task row, its reason, and NO Undo control', async () => {
    opLogRows = [row({ action: 'delete', toolName: 'delete_task', undoData: JSON.stringify({ undoAction: 'restore', entityType: 'task', previousState: { id: 'task-9', title: 'Steypa' } }) })];

    await renderExpandedPanel();

    const text = document.body.textContent || '';
    expect(text).toContain('Steypa'); // history preserved and readable
    expect(text).toContain(i18n.t('ai:undoUnavailable'));
    expect(undoButtons()).toHaveLength(0);

    const badge = Array.from(document.body.querySelectorAll('[title]')).find(
      (el) => el.getAttribute('title') === i18n.t('ai:undoUnavailableDeleted')
    );
    expect(badge).toBeTruthy();
  });

  it('shows the RFI row with its own reason and no Undo control', async () => {
    opLogRows = [row({ entityType: 'rfi', entityId: 'rfi-31', toolName: 'update_rfi' })];

    await renderExpandedPanel();

    expect(document.body.textContent || '').toContain(i18n.t('ai:undoUnavailable'));
    expect(undoButtons()).toHaveLength(0);
    const badge = Array.from(document.body.querySelectorAll('[title]')).find(
      (el) => el.getAttribute('title') === i18n.t('ai:undoUnavailableRfi')
    );
    expect(badge).toBeTruthy();
  });

  it('still offers Undo for a supported update', async () => {
    opLogRows = [row()];

    await renderExpandedPanel();

    expect(undoButtons()).toHaveLength(1);
    expect(document.body.textContent || '').not.toContain(i18n.t('ai:undoUnavailable'));
  });
});
