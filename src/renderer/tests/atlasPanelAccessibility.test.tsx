/**
 * P1-04 hygiene - the Atlas header control must point at the panel it opens.
 *
 * The header button advertised `aria-controls="ai-assistant-panel"` while the
 * sidebar carried no such id, so assistive technology was told about a control
 * relationship that did not exist. The sidebar is the real controlled panel and
 * now owns that stable id.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../components/ai/AiStatusDots', () => ({ AiStatusDots: () => null }));
vi.mock('../components/ai/AiActionsPanel', () => ({ AiActionsPanel: () => null }));
vi.mock('../components/ai/PresenceToggle', () => ({ PresenceToggle: () => null }));

import i18n from '../i18n';
import { Header } from '../components/layout/Header';

const PANEL_ID = 'ai-assistant-panel';

async function renderHeader(props: { isChatOpen: boolean; onToggleChat: () => void }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <Header {...props} />
      </MemoryRouter>
    );
  });
  return { container, root };
}

describe('Atlas panel accessibility reference', () => {
  let cleanup: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanup.reverse()) await fn();
    cleanup = [];
  });

  it('the header control references the stable panel id and reflects the closed state', async () => {
    await i18n.changeLanguage('en');
    const onToggleChat = vi.fn();
    const { container, root } = await renderHeader({ isChatOpen: false, onToggleChat });
    cleanup.push(async () => {
      await act(async () => root.unmount());
      container.remove();
    });

    const button = container.querySelector(`[aria-controls="${PANEL_ID}"]`) as HTMLButtonElement | null;
    expect(button).not.toBeNull();
    expect(button!.getAttribute('aria-expanded')).toBe('false');
    expect(button!.getAttribute('aria-label')).toBeTruthy();

    await act(async () => button!.click());
    expect(onToggleChat).toHaveBeenCalledTimes(1);
  });

  it('the same control reports the open state', async () => {
    await i18n.changeLanguage('en');
    const { container, root } = await renderHeader({ isChatOpen: true, onToggleChat: vi.fn() });
    cleanup.push(async () => {
      await act(async () => root.unmount());
      container.remove();
    });

    const button = container.querySelector(`[aria-controls="${PANEL_ID}"]`) as HTMLButtonElement | null;
    expect(button).not.toBeNull();
    expect(button!.getAttribute('aria-expanded')).toBe('true');
  });

  it('the controlled sidebar element carries that exact id', () => {
    const source = readFileSync(join(process.cwd(), 'src', 'renderer', 'components', 'layout', 'Layout.tsx'), 'utf8');
    const panel = /<div\s+id="ai-assistant-panel"\s+role="complementary"[\s\S]{0,120}aria-label=\{t\('layout:atlasSidebar'\)\}/;
    expect(source).toMatch(panel);
    // Exactly one element owns the id.
    expect(source.match(/id="ai-assistant-panel"/g)).toHaveLength(1);
  });
});
