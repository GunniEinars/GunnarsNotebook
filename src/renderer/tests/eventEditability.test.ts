/**
 * Calendar event editability — one predicate, one reason.
 *
 * The Calendar list showed edit/delete on some meetings and not others with no
 * explanation. The distinction is EVENT IDENTITY, not age: a stored row is
 * editable however old, while a generated occurrence of a repeating series has
 * no row and cannot be edited on its own. These pin both halves and the base-id
 * derivation the panel and the list share.
 */

import { describe, it, expect } from 'vitest';
import { eventEditability, isEventEditable, baseEventId, isOccurrenceOf, occurrenceKey } from '../lib/eventEditability';

describe('eventEditability', () => {
  it('a stored event is editable — including a past one', () => {
    const real = { id: 'e-1', isVirtualRecurrence: undefined as boolean | undefined, startDate: Date.now() - 90 * 86_400_000 };
    const result = eventEditability(real as any);
    expect(result.editable).toBe(true);
    expect(result.code).toBe('editable');
    expect(result.targetId).toBe('e-1');
    // The predicate never looks at the date: a three-month-old meeting is a row
    // like any other, and minutes are attached to it by design.
    expect(result.reasonKey).toBeUndefined();
  });

  it('a generated occurrence of a series is read-only, with a reason', () => {
    const occurrence = { id: 'e-2-recur-3', isVirtualRecurrence: true, startDate: Date.now() };
    const result = eventEditability(occurrence as any);
    expect(result.editable).toBe(false);
    expect(result.code).toBe('recurring_occurrence');
    expect(result.isSeriesOccurrence).toBe(true);
    expect(result.reasonKey).toBe('recurringOccurrenceReadOnly');
    expect(result.targetId).toBe('e-2');
  });

  it('recognises a virtual id even when the flag is absent', () => {
    const result = eventEditability({ id: 'e-3-recur-0' } as any);
    expect(result.editable).toBe(false);
    expect(result.targetId).toBe('e-3');
  });

  it('isEventEditable agrees with the full result', () => {
    expect(isEventEditable({ id: 'e-4' } as any)).toBe(true);
    expect(isEventEditable({ id: 'e-4-recur-1', isVirtualRecurrence: true } as any)).toBe(false);
  });
});

describe('baseEventId / isOccurrenceOf', () => {
  it('strips only the recurrence suffix', () => {
    expect(baseEventId('abcd-1234_recur')).toBe('abcd-1234_recur');
    expect(baseEventId('abcd-1234-recur-9')).toBe('abcd-1234');
    expect(baseEventId('abcd-1234')).toBe('abcd-1234');
    expect(baseEventId('')).toBe('');
    expect(baseEventId(undefined)).toBe('');
  });

  it('identifies occurrences of one series without trusting the display id', () => {
    expect(isOccurrenceOf('base', 'base')).toBe(true);
    expect(isOccurrenceOf('base-recur-2', 'base')).toBe(true);
    expect(isOccurrenceOf('other-recur-2', 'base')).toBe(false);
    expect(isOccurrenceOf('baseball', 'base')).toBe(false);
  });
});

describe('occurrenceKey — a stable identity for an occurrence', () => {
  const day = (y: number, m: number, d: number) => Date.UTC(y, m, d, 9, 0, 0);

  it('a stored event keeps its own id', () => {
    expect(occurrenceKey({ id: 'e-1', startDate: day(2026, 9, 15) })).toBe('e-1');
  });

  it('a virtual occurrence derives its key from the SERIES and the DATE, not the display index', () => {
    const a = occurrenceKey({ id: 'e-2-recur-3', startDate: day(2026, 9, 15) });
    const b = occurrenceKey({ id: 'e-2-recur-9', startDate: day(2026, 9, 15) });
    // The index changed (re-expansion) but the identity did not.
    expect(a).toBe('e-2#2026-10-15');
    expect(a).toBe(b);
  });

  it('two occurrences of one series on different dates are distinct', () => {
    const t = occurrenceKey({ id: 'e-2-recur-0', startDate: day(2026, 9, 15) });
    const n = occurrenceKey({ id: 'e-2-recur-1', startDate: day(2026, 9, 22) });
    expect(t).not.toBe(n);
  });

  it('two different series on the same date are distinct', () => {
    const a = occurrenceKey({ id: 'series-a-recur-0', startDate: day(2026, 9, 15) });
    const b = occurrenceKey({ id: 'series-b-recur-0', startDate: day(2026, 9, 15) });
    expect(a).not.toBe(b);
  });
});
