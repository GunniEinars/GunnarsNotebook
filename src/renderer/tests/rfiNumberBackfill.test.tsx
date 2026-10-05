/**
 * Phase 1E — the RFI numbering backfill flow is PREVIEW-FIRST.
 *
 * `rfi_backfill_numbers` is idempotent and never renumbers a non-blank number.
 * The dialog must call it with `apply = false` on open, only write after an
 * explicit confirmation, and re-preview afterwards.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { RfiNumberBackfillDialog } from '../components/registers/RfiNumberBackfillDialog';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const backfillNumbers = vi.fn();

vi.mock('../lib/ipc', () => ({
  ipc: { rfi: { backfillNumbers: (projectId: string, apply: boolean) => backfillNumbers(projectId, apply) } },
}));

let container: HTMLDivElement;
let root: Root;

const flush = async () => {
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => {
  backfillNumbers.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

const renderDialog = async (onApplied?: () => void) => {
  await act(async () => {
    root.render(
      createElement(ToastProvider, null, createElement(RfiNumberBackfillDialog, {
        open: true,
        onOpenChange: () => {},
        projectId: P1,
        onApplied,
      }))
    );
  });
  await flush();
};

const buttonByText = (text: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes(text));

const click = async (el: Element | undefined) => {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};

describe('RFI backfill dialog — preview first, apply only on confirmation', () => {
  it('previews with apply=false on open and never writes', async () => {
    backfillNumbers.mockResolvedValueOnce([{ id: 'a', subject: 'Frágangur', rfiNo: 'RFI-001' }]);
    await renderDialog();

    expect(backfillNumbers).toHaveBeenCalledWith(P1, false);
    expect(document.body.textContent).toContain('Frágangur');
    expect(document.body.textContent).toContain('RFI-001');
    // Nothing was applied: only the preview call has happened.
    expect(backfillNumbers.mock.calls.every((c) => c[1] === false)).toBe(true);
  });

  it('reports when there is nothing to number', async () => {
    backfillNumbers.mockResolvedValueOnce([]);
    await renderDialog();
    expect(document.body.textContent).toContain('already has a number');
  });

  it('applies with apply=true only after the confirmation is accepted, then re-previews', async () => {
    backfillNumbers
      .mockResolvedValueOnce([{ id: 'a', subject: 'Frágangur', rfiNo: 'RFI-001' }]) // preview
      .mockResolvedValueOnce([{ id: 'a', subject: 'Frágangur', rfiNo: 'RFI-001' }]) // apply
      .mockResolvedValueOnce([]); // re-preview
    const onApplied = vi.fn();
    await renderDialog(onApplied);

    // Open the confirmation — still no write.
    await click(buttonByText('Apply to 1 RFI(s)'));
    expect(backfillNumbers.mock.calls.every((c) => c[1] === false)).toBe(true);

    // Accept it.
    const alert = document.querySelector('[role="alertdialog"]');
    const buttons = alert ? Array.from(alert.querySelectorAll('button')) : [];
    await click(buttons[buttons.length - 1]);

    const appliedCalls = backfillNumbers.mock.calls.filter((c) => c[1] === true);
    expect(appliedCalls).toHaveLength(1);
    expect(appliedCalls[0][0]).toBe(P1);
    expect(onApplied).toHaveBeenCalledTimes(1);
    // Re-preview after apply.
    expect(backfillNumbers.mock.calls[backfillNumbers.mock.calls.length - 1][1]).toBe(false);
  });
});
