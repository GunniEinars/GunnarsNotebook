/**
 * Phase 3.77 UI deduplication — ONE Actions launcher.
 *
 * The product exposed two AI-action entry points: the top-banner `Actions`
 * control (`AiActionsPanel`) and a floating bottom-right `AI Actions` launcher
 * (`AiAuditPanel`). The requirement is ONE canonical entry point — the TOP
 * banner — with the removed launcher's functionality (rows Atlas created
 * outside chat, their per-item undo, the unseen indicator and the clear action)
 * preserved inside the top menu.
 *
 * These tests ask the DOM the same questions the native harness asks, and they
 * hold the removal to its rule: the duplicate is gone at the RENDER level — not
 * hidden by CSS — and nothing in the tree re-creates a bottom launcher.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import i18n from '../i18n';

const invoke = vi.fn(async (command: string, _args?: any) => {
  if (command === 'ai:opLogList') return [];
  if (command === 'task:delete') return 1;
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

// The panel reports an undo's real outcome through the shared toast; these
// tests exercise the launcher's structure, not toast rendering.
vi.mock('../components/ui/toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const entry = (over: Record<string, any> = {}) => ({
  auditId: 'audit-1',
  entityType: 'task' as const,
  entityId: 'task-1',
  entityTitle: 'Steypa gólf í sal 2',
  source: 'CatchUp',
  createdAt: Date.now(),
  undone: false,
  ...over,
});

describe('ONE Actions launcher: the header control, and only it', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    invoke.mockClear();
    const { useAiAuditStore } = await import('../store/useAiAuditStore');
    useAiAuditStore.setState({ entries: [], unseenCount: 0 });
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
      root.render(
        createElement(MemoryRouter, null, createElement(AiActionsPanel, {}))
      );
    });
    await flush();
  }

  it('renders exactly ONE launcher, in the header control shape', async () => {
    await renderPanel();
    const { useAiAuditStore } = await import('../store/useAiAuditStore');
    act(() => {
      useAiAuditStore.setState({ entries: [entry()], unseenCount: 1 });
    });
    await flush();

    const launchers = document.querySelectorAll(`[aria-label="${i18n.t('ai:actionsLabel')}"]`);
    expect(launchers).toHaveLength(1);
    expect(launchers[0].getAttribute('aria-expanded')).toBe('false');
    // The removed launcher was a fixed bottom-right pill — nothing on screen
    // may look like it any more.
    const fixedBottom = [...document.querySelectorAll('button')].filter((el) =>
      (el.className || '').includes('fixed')
    );
    expect(fixedBottom).toHaveLength(0);
  });

  it('the top menu opens and carries the audit entries with their undo', async () => {
    const { useAiAuditStore } = await import('../store/useAiAuditStore');
    act(() => {
      useAiAuditStore.setState({ entries: [entry()], unseenCount: 1 });
    });
    await renderPanel();

    const button = document.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('ai:actionsLabel')}"]`)!;
    await act(async () => {
      button.click();
    });
    await flush();
    expect(button.getAttribute('aria-expanded')).toBe('true');

    // The audit section (the removed launcher's content) is IN the menu.
    const bodyText = document.body.textContent ?? '';
    expect(bodyText).toContain(i18n.t('ai:aiActionsTitle'));
    expect(bodyText).toContain('Steypa gólf í sal 2');
    const undoButton = document.querySelector<HTMLButtonElement>(
      `[aria-label="${i18n.t('ai:undoThisAiAction')}"]`
    );
    expect(undoButton, 'the per-item undo must be preserved in the top menu').toBeTruthy();
  });

  it('undo from the top menu deletes through the real command and marks the row', async () => {
    const { useAiAuditStore } = await import('../store/useAiAuditStore');
    act(() => {
      useAiAuditStore.setState({ entries: [entry()], unseenCount: 1 });
    });
    await renderPanel();
    const button = document.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('ai:actionsLabel')}"]`)!;
    await act(async () => {
      button.click();
    });
    await flush();

    const undoButton = document.querySelector<HTMLButtonElement>(
      `[aria-label="${i18n.t('ai:undoThisAiAction')}"]`
    )!;
    await act(async () => {
      undoButton.click();
    });
    await flush();

    expect(invoke.mock.calls.some(([c, a]) => c === 'task:delete' && a === 'task-1')).toBe(true);
    const state = useAiAuditStore.getState();
    expect(state.entries[0].undone).toBe(true);
  });

  it('clear empties the local audit list from the top menu', async () => {
    const { useAiAuditStore } = await import('../store/useAiAuditStore');
    act(() => {
      useAiAuditStore.setState({ entries: [entry()], unseenCount: 2 });
    });
    await renderPanel();
    const button = document.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('ai:actionsLabel')}"]`)!;
    await act(async () => {
      button.click();
    });
    await flush();

    const clearButton = document.querySelector<HTMLButtonElement>(
      `[aria-label="${i18n.t('ai:clearAllActions')}"]`
    )!;
    expect(clearButton, 'the clear action must be preserved in the top menu').toBeTruthy();
    await act(async () => {
      clearButton.click();
    });
    await flush();
    expect(useAiAuditStore.getState().entries).toHaveLength(0);
  });

  it('opening the menu acknowledges the unseen count (the badge moves to the header)', async () => {
    const { useAiAuditStore } = await import('../store/useAiAuditStore');
    act(() => {
      useAiAuditStore.setState({ entries: [entry()], unseenCount: 3 });
    });
    await renderPanel();
    const button = document.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('ai:actionsLabel')}"]`)!;
    expect(button.textContent).toContain('3');
    await act(async () => {
      button.click();
    });
    await flush();
    expect(useAiAuditStore.getState().unseenCount).toBe(0);
  });
});

describe('the duplicate launcher is removed at the render level, not hidden', () => {
  const COMPONENTS = join(process.cwd(), 'src', 'renderer', 'components');

  function walk(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) out.push(...walk(path));
      else if (/\.(tsx?|jsx?)$/.test(name)) out.push(path);
    }
    return out;
  }

  it('AiAuditPanel.tsx does not exist', () => {
    expect(existsSync(join(COMPONENTS, 'ai', 'AiAuditPanel.tsx'))).toBe(false);
  });

  it('the Layout renders no bottom AI Actions launcher', () => {
    const layout = readFileSync(join(COMPONENTS, 'layout', 'Layout.tsx'), 'utf8');
    expect(layout).not.toContain('AiAuditPanel');
    // The removal is at render level: no hidden-but-present variant either.
    expect(layout).not.toMatch(/AI Actions/);
  });

  it('no component combines the floating bottom-right shape with the AI Actions label', () => {
    const suspects: string[] = [];
    for (const file of walk(COMPONENTS)) {
      const src = readFileSync(file, 'utf8');
      const hasBottomFixed = /fixed\s+bottom-\d/.test(src);
      const hasLauncherLabel = src.includes("ai:aiActionsTitle");
      if (hasBottomFixed && hasLauncherLabel) suspects.push(file);
    }
    expect(suspects).toEqual([]);
  });
});
