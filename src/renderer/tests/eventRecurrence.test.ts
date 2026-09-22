/**
 * Recurrence: the writer and the reader must agree on the field names.
 *
 * They did not. CreateEventDialog wrote `{ freq, until }` and Calendar read
 * `recurrence.frequency`, so `if (!event.recurrence?.frequency) continue` fired
 * for every event a user had ever created: a weekly meeting rendered exactly
 * once. Both sides are `any` across IPC, so `tsc` saw nothing.
 *
 * These tests pin the reader against BOTH the canonical shape (what the writers
 * now emit) and the legacy one (rows already in real databases), and pin the
 * expansion rules: interval, end date, count, and the instance cap that stops a
 * daily rule with no end from generating forever.
 */

import { describe, it, expect } from 'vitest';
import { expandRecurringEvents, readRecurrence, recurrenceForWrite } from '../lib/eventRecurrence';
import type { CalendarEvent } from '@/shared/types';

const WEEK_MS = 7 * 86_400_000;

const event = (over: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({
    id: 'e1',
    projectId: 'p1',
    title: 'Verkfundur',
    type: 'meeting',
    startDate: Date.UTC(2026, 8, 1, 10, 0, 0), // Tue 1 Sep 2026
    endDate: Date.UTC(2026, 8, 1, 11, 0, 0),
    recurrence: null,
    ...over,
  }) as CalendarEvent;

const view = (days: number) => ({
  start: new Date(Date.UTC(2026, 8, 1)),
  end: new Date(Date.UTC(2026, 8, 1) + days * 86_400_000),
});

describe('readRecurrence', () => {
  it('reads the canonical shape', () => {
    expect(readRecurrence({ frequency: 'weekly', interval: 2, endDate: 123, count: 5 })).toEqual({
      frequency: 'weekly',
      interval: 2,
      endDate: 123,
      count: 5,
    });
  });

  it('reads the LEGACY shape — rows written before the field-name fix still repeat', () => {
    expect(readRecurrence({ freq: 'weekly', until: 999 })).toEqual({
      frequency: 'weekly',
      interval: 1,
      endDate: 999,
      count: null,
    });
  });

  it('rejects nothing-to-repeat and unknown frequencies', () => {
    expect(readRecurrence(null)).toBeNull();
    expect(readRecurrence({})).toBeNull();
    expect(readRecurrence({ frequency: 'fortnightly' })).toBeNull();
    expect(readRecurrence({ freq: '' })).toBeNull();
    expect(readRecurrence('weekly')).toBeNull();
  });

  it('a garbage interval falls back to 1 rather than skipping weeks', () => {
    expect(readRecurrence({ frequency: 'weekly', interval: 0 })?.interval).toBe(1);
    expect(readRecurrence({ frequency: 'weekly', interval: -3 })?.interval).toBe(1);
    expect(readRecurrence({ frequency: 'weekly', interval: NaN })?.interval).toBe(1);
  });
});

describe('recurrenceForWrite', () => {
  it('writes the canonical shape the reader reads', () => {
    const written = recurrenceForWrite(true, 'weekly', 1_700_000_000_000);
    expect(written).toEqual({ frequency: 'weekly', interval: 1, endDate: 1_700_000_000_000, count: null });
    // Round-trips through the reader unchanged — the property that was broken.
    expect(readRecurrence(written)?.frequency).toBe('weekly');
  });

  it('writes null when the repeat is off, and omits an absent end date', () => {
    expect(recurrenceForWrite(false, 'weekly', null)).toBeNull();
    expect(recurrenceForWrite(true, 'daily', null)?.endDate).toBeNull();
  });
});

describe('expandRecurringEvents', () => {
  it('the live bug: a weekly meeting created through the dialog expands', () => {
    // Exactly what CreateEventDialog used to store.
    const legacy = event({ recurrence: { freq: 'weekly', until: null } as any });
    const { start, end } = view(30);
    const expanded = expandRecurringEvents([legacy], start, end);
    expect(expanded.length).toBeGreaterThan(2);
    // Every instance is a week apart, and the original is first.
    const times = expanded.map((e) => new Date(e.startDate).getTime()).sort((a, b) => a - b);
    expect(times[0]).toBe(legacy.startDate);
    for (let i = 1; i < times.length; i++) {
      expect(times[i] - times[i - 1]).toBe(WEEK_MS);
    }
  });

  it('a non-recurring event appears exactly once', () => {
    const { start, end } = view(30);
    expect(expandRecurringEvents([event()], start, end)).toHaveLength(1);
  });

  it('honours interval', () => {
    const { start, end } = view(30);
    const expanded = expandRecurringEvents(
      [event({ recurrence: { frequency: 'weekly', interval: 2 } as any })],
      start,
      end,
    );
    const times = expanded.map((e) => new Date(e.startDate).getTime()).sort((a, b) => a - b);
    expect(times).toHaveLength(3); // 1, 15, 29 Sep inside a 30-day window
    expect(times[1] - times[0]).toBe(2 * WEEK_MS);
  });

  it('stops at the recurrence end date', () => {
    const endDate = Date.UTC(2026, 8, 8, 23, 59);
    const { start, end } = view(60);
    const expanded = expandRecurringEvents(
      [event({ recurrence: { frequency: 'weekly', endDate } as any })],
      start,
      end,
    );
    expect(expanded).toHaveLength(2); // 1 Sep and 8 Sep, then the rule ends
    const last = new Date(expanded[1].startDate).getTime();
    expect(last).toBeLessThanOrEqual(endDate);
  });

  it('stops after `count` total occurrences', () => {
    const { start, end } = view(90);
    const expanded = expandRecurringEvents(
      [event({ recurrence: { frequency: 'weekly', count: 3 } as any })],
      start,
      end,
    );
    expect(expanded).toHaveLength(3);
  });

  it('caps a never-ending daily rule so it cannot generate without bound', () => {
    const { start, end } = view(365 * 3);
    const expanded = expandRecurringEvents([event({ recurrence: { frequency: 'daily' } as any })], start, end);
    expect(expanded.length).toBeLessThanOrEqual(61);
  });

  it('instances carry the source event identity and a stable virtual id', () => {
    const { start, end } = view(14);
    const expanded = expandRecurringEvents([event({ recurrence: { frequency: 'weekly' } as any })], start, end);
    expect(expanded[1].id).toBe('e1-recur-0');
    expect(expanded[1].title).toBe('Verkfundur');
    expect(expanded[1].isVirtualRecurrence).toBe(true);
  });
});
