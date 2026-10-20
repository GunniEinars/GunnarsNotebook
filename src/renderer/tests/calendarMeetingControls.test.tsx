/**
 * Every meeting in the Calendar list must be selectable, and an edit control
 * that cannot work must SAY WHY rather than vanish.
 *
 * The reported symptom was "some meetings can be edited, others cannot": the
 * recurring-series occurrences had no buttons at all and nothing explained it.
 * This drives the real `EventList` DOM: both rows select, the real row's edit
 * button is enabled, and the virtual occurrence's is present but disabled with
 * the reason in its title/aria-label.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import '../i18n';

import { EventList } from '../components/calendar/EventList';
import { ToastProvider } from '../components/ui/toast';

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

const withToast = (node: any) => createElement(ToastProvider, null, node);

const NOW = Date.UTC(2026, 9, 15, 9, 0, 0);

describe('EventList meeting controls', () => {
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

  it('makes a past meeting selectable and its edit control usable', async () => {
    const onSelect = vi.fn();
    const event = {
      id: 'ev-past',
      title: 'Hönnunarfundur',
      type: 'meeting',
      startDate: NOW - 7 * 86_400_000,
      endDate: NOW - 7 * 86_400_000 + 3_600_000,
      startTime: 540,
      endTime: 600,
      projectId: 'p1',
      recurrence: null,
      attendees: [],
    } as any;

    await act(async () => {
      root.render(
        withToast(
          createElement(EventList as any, {
            events: [event],
            selectedDate: undefined,
            selectedEventId: null,
            onEventSelect: onSelect,
            onEventUpdated: () => {},
          }),
        ),
      );
    });
    await flush();

    const card = container.querySelector('[role="button"]') as HTMLElement;
    expect(card, 'the row must be selectable').toBeTruthy();
    card.click();
    expect(onSelect).toHaveBeenCalledTimes(1);

    // The edit control exists and is NOT disabled for a stored event.
    const editButton = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.getAttribute('aria-label') || '').includes('Edit Event'),
    ) as HTMLButtonElement;
    expect(editButton).toBeTruthy();
    expect(editButton.disabled).toBe(false);
  });

  it('keeps a series occurrence visible but explains why it cannot be edited', async () => {
    const occurrence = {
      id: 'ev-series-recur-2',
      title: 'Vikufundur',
      type: 'meeting',
      startDate: NOW,
      endDate: NOW + 3_600_000,
      startTime: 540,
      endTime: 600,
      projectId: 'p1',
      recurrence: { frequency: 'weekly', interval: 1, endDate: null, count: null },
      isVirtualRecurrence: true,
      attendees: [],
    } as any;

    await act(async () => {
      root.render(
        withToast(
          createElement(EventList as any, {
            events: [occurrence],
            selectedDate: undefined,
            selectedEventId: null,
            onEventSelect: () => {},
            onEventUpdated: () => {},
          }),
        ),
      );
    });
    await flush();

    const editButton = Array.from(container.querySelectorAll('button')).find(
      (b) => (b.getAttribute('aria-label') || '').includes('repeating'),
    ) as HTMLButtonElement;
    expect(editButton, 'the reason must be shown, not the control removed').toBeTruthy();
    expect(editButton.disabled).toBe(true);
    expect(editButton.getAttribute('title')).toBeTruthy();
  });
});
