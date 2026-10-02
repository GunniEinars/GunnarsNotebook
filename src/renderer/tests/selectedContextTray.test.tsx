/**
 * The Selected Context tray must stay BOUNDED however many files are selected.
 *
 * Reported on the Ölgerðin project library: after linking several folders and
 * selecting many files, the chip wrap grew with the selection. Because the tray
 * is `shrink-0` in the sidebar column, it consumed the column and left the
 * folder/file browser with no usable height. The fix bounds the list and gives
 * it its own scroll, and adds a collapse that keeps the selection intact.
 *
 * These are DOM-level proofs of the properties the archive depends on:
 *   - the chip list is the only thing that scrolls, with a bounded height;
 *   - collapsing hides the chips but never removes a selected file;
 *   - removing a chip still calls back with the canonical id.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import '../i18n';

import { SelectedContextTray } from '../components/notebook/SelectedContextTray';
import type { SelectedFile } from '../lib/library/projectLibrary';
import type { KnowledgeBaseDocument } from '@/shared/types';

const doc = (id: string, kbId: string, name: string, type = 'pdf'): KnowledgeBaseDocument => ({
  id,
  knowledgeBaseId: kbId,
  name,
  content: `content of ${name}`,
  type,
  metadata: null,
  createdAt: 0,
  updatedAt: 0,
});

const file = (id: string, folder: string, name: string, type = 'pdf'): SelectedFile => ({
  doc: doc(id, folder, name, type),
  folderId: folder,
  folderName: folder,
  projectId: 'P',
});

function manyFiles(n: number): SelectedFile[] {
  return Array.from({ length: n }, (_, i) =>
    file(`f${i}`, i % 2 === 0 ? 'Reglur' : 'Vettvangur', `file-${i}.pdf`)
  );
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('SelectedContextTray bounded height and collapse', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = async (props: Parameters<typeof SelectedContextTray>[0]) => {
    await act(async () => {
      root.render(createElement(SelectedContextTray, props));
    });
    await flush();
  };

  it('bounds the chip list and scrolls it independently when the selection overflows', async () => {
    await render({ files: manyFiles(40), onRemove: vi.fn() });

    const scroll = container.querySelector('[data-testid="selected-context-scroll"]');
    expect(scroll).toBeTruthy();
    const cls = scroll!.className;
    expect(cls).toContain('overflow-y-auto');
    expect(cls).toMatch(/max-h-\d/);

    // Every selected file is still rendered (no arbitrary tiny cap).
    expect(container.querySelectorAll('[title*="file-"]').length).toBe(40);
  });

  it('collapsing hides the chips but keeps every selected file and the count', async () => {
    const files = manyFiles(12);
    await render({ files, onRemove: vi.fn() });

    const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      toggle.click();
    });
    await flush();

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // Chips hidden ...
    expect(container.querySelector('[data-testid="selected-context-scroll"]')).toBeNull();
    // ... but the selection is intact: the compact summary reports the count and
    // no file was removed.
    const summary = container.querySelector('[data-testid="selected-context-collapsed-summary"]');
    expect(summary?.textContent).toContain('12');
    expect(container.querySelector('[data-testid="selected-context-count"]')?.textContent).toBe('12');

    // Expanding brings every chip back — unchanged.
    await act(async () => {
      toggle.click();
    });
    await flush();
    expect(container.querySelectorAll('[title*="file-"]').length).toBe(12);
  });

  it('removing a selected item calls back with its canonical file id', async () => {
    const onRemove = vi.fn();
    await render({ files: manyFiles(3), onRemove });

    const remove = container.querySelector(
      'button[aria-label*="file-0.pdf"]'
    ) as HTMLButtonElement | null;
    expect(remove).toBeTruthy();
    await act(async () => {
      remove!.click();
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove.mock.calls[0][0]).toBe('f0');
  });
});
