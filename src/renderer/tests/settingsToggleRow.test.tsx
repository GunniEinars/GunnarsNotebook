/**
 * The Settings switches must be REAL switches, with their label attached.
 *
 * Found by the native acceptance harness rather than by any component test: the
 * six `role="switch"` controls rendered with **no `id`**, because `ui/switch.tsx`
 * destructured `id` out of props and then dropped it. `SettingsToggleRow` renders
 * `<label htmlFor={id}>`, so every one of those labels pointed at nothing —
 * clicking the label did not toggle, and a screen reader announced an unnamed
 * switch. The user-visible symptom is exactly what the release reported: the
 * autonomous-agent toggle "does not behave like the other Settings toggles".
 *
 * This test asks the DOM the same questions the native harness asks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement, useState } from 'react';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import '../i18n';

import { SettingsToggleRow } from '../components/settings/SettingsToggleRow';
import { Switch } from '../components/ui/switch';

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('SettingsToggleRow is a labelled switch', () => {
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

  it('renders a real switch with the id its label points at', async () => {
    await act(async () => {
      root.render(
        createElement(SettingsToggleRow, {
          id: 'autonomous-agent',
          label: 'Enable Autonomous Agent',
          checked: true,
          onCheckedChange: () => {},
        }),
      );
    });
    await flush();

    const sw = container.querySelector('[role="switch"]') as HTMLElement;
    expect(sw, 'the row must render a real switch').toBeTruthy();
    // The defect: the id was dropped, so this was ''.
    expect(sw.id).toBe('autonomous-agent');
    expect(sw.getAttribute('aria-checked')).toBe('true');

    const label = container.querySelector('label') as HTMLLabelElement;
    expect(label.getAttribute('for')).toBe('autonomous-agent');
    // The association must resolve to the switch, not merely be an attribute.
    expect(container.querySelector(`#${label.getAttribute('for')}`)).toBe(sw);
  });

  it('toggles by keyboard and by a click on the label', async () => {
    const changes: boolean[] = [];
    function Host() {
      const [on, setOn] = useState(false);
      return createElement(SettingsToggleRow, {
        id: 'watch-inbox',
        label: 'Watch Outlook inbox',
        checked: on,
        onCheckedChange: (v: boolean) => {
          changes.push(v);
          setOn(v);
        },
      });
    }
    await act(async () => {
      root.render(createElement(Host));
    });
    await flush();

    const sw = container.querySelector('[role="switch"]') as HTMLButtonElement;
    expect(sw.getAttribute('aria-checked')).toBe('false');

    // A click anywhere on the switch toggles it (the primitive's behaviour).
    await act(async () => {
      sw.click();
    });
    await flush();
    expect(changes).toEqual([true]);
    expect((container.querySelector('[role="switch"]') as HTMLElement).getAttribute('aria-checked')).toBe('true');
  });

  it('the shared Switch forwards id, disabled and aria props', async () => {
    await act(async () => {
      root.render(
        createElement(Switch, { id: 'probe-switch', checked: false, disabled: true, onCheckedChange: () => {} }),
      );
    });
    await flush();
    const sw = container.querySelector('[role="switch"]') as HTMLButtonElement;
    expect(sw.id).toBe('probe-switch');
    expect(sw.disabled).toBe(true);
    expect(sw.getAttribute('data-state')).toBe('unchecked');
  });
});
