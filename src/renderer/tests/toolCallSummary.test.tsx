/**
 * Phase 7C — the user-facing tool summary is compact and inspectable.
 * The full result still reaches the model; the chat shows one header line with
 * the details one click away.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import '../i18n';
import { ToolCallSummary } from '../components/ai/ToolCallSummary';

let container: HTMLDivElement;
let root: Root;

const flush = async () => {
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

const render = async (calls: any[]) => {
  await act(async () => {
    root.render(createElement(ToolCallSummary, { calls }));
  });
  await flush();
};

const button = () => document.querySelector('button[aria-expanded]') as HTMLButtonElement | null;

describe('ToolCallSummary', () => {
  it('renders a compact header and hides details until expanded', async () => {
    await render([
      { name: 'list_rfis', args: { projectId: 'p1' } },
      { name: 'update_rfi', args: { id: 'r1' } },
      { name: 'send_telegram_message', args: {} },
    ]);
    expect(button()?.textContent).toContain('+2');
    // Details are collapsed: the raw row args are not in the DOM yet.
    expect(document.body.textContent).not.toContain('projectId');
    expect(button()?.getAttribute('aria-expanded')).toBe('false');

    await act(async () => { button()!.click(); });
    await flush();
    expect(button()?.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.textContent).toContain('list_rfis');
    expect(document.body.textContent).toContain('update_rfi');
    expect(document.body.textContent).toContain('projectId');
  });

  it('renders nothing for an empty call list', async () => {
    await render([]);
    expect(document.body.textContent ?? '').not.toContain('+');
    expect(button()).toBeNull();
  });
});
