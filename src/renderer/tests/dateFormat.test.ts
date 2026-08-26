/**
 * Dates render Icelandic — day first — everywhere.
 *
 * The app had 85 bare `toLocaleDateString()` calls, which follow the MACHINE
 * locale: on an en-US Windows install a task due on the 15th of February showed
 * as 2/15/2026. Plus 65 `'en-GB'`, 6 `'en-US'` and 3 `'is-IS'`. Dates here are
 * contractual — ÍST 35 deadlines, RFI response dates, bid validity — so an
 * ambiguous one is a hazard, and on a day like 3/4/2026 it is simply unreadable.
 */

import { describe, it, expect } from 'vitest';
import { formatDate, formatDateTime, formatDateShort, toIsoDate, APP_LOCALE } from '../lib/dateFormat';

// 15 February 2026, 14:30 local.
const D = new Date(2026, 1, 15, 14, 30);

describe('formatDate', () => {
  /**
   * Exact strings, not shapes. The first version of these tests checked
   * "day comes before month", which PASSED under Node's full ICU while the
   * packaged app — whose WebView2 can ship trimmed ICU — silently fell back to
   * en-US and rendered 10/15/2026 on screen. Assert the literal output so the
   * suite cannot green-light a bug the user is looking at.
   */
  it('renders exactly dd.MM.yyyy', () => {
    expect(formatDate(D)).toBe('15.02.2026');
    expect(formatDate(new Date(2026, 9, 15))).toBe('15.10.2026');
  });

  it('is unambiguous on a date where both parts are valid months', () => {
    // 4 March 2026 — "3/4/2026" in en-US, "04.03.2026" here.
    expect(formatDate(new Date(2026, 2, 4))).toBe('04.03.2026');
  });

  it('does not depend on runtime locale data at all', () => {
    // If this ever routes through toLocaleDateString again, a runtime without
    // Icelandic ICU returns the en-US fallback and this fails.
    expect(formatDate(new Date(2026, 9, 15))).not.toBe('10/15/2026');
    expect(formatDate(new Date(2026, 9, 15))).not.toContain('/');
  });

  it('accepts epoch ms, ISO strings and Date objects alike', () => {
    const expected = formatDate(D);
    expect(formatDate(D.getTime())).toBe(expected);
    expect(formatDate(D.toISOString())).toBe(expected);
  });

  it('renders a dash rather than "Invalid Date" for missing input', () => {
    for (const empty of [null, undefined, '', 'not a date', NaN]) {
      expect(formatDate(empty as never)).toBe('—');
    }
  });

  it('honours a caller-supplied fallback', () => {
    expect(formatDate(null, 'not set')).toBe('not set');
  });
});

describe('formatDateTime', () => {
  it('renders exactly dd.MM.yyyy HH:mm', () => {
    expect(formatDateTime(D)).toBe('15.02.2026 14:30');
    expect(formatDateTime(D)).not.toMatch(/PM|AM/i);
  });

  it('falls back like formatDate', () => {
    expect(formatDateTime(undefined)).toBe('—');
  });
});

describe('formatDateShort', () => {
  it('drops the year, keeps the day first, and names the month in Icelandic', () => {
    expect(formatDateShort(D)).toBe('15. feb');
    expect(formatDateShort(new Date(2026, 9, 15))).toBe('15. okt');
    expect(formatDateShort(D)).not.toContain('2026');
  });
});

describe('toIsoDate', () => {
  it('is machine-readable and local-time based', () => {
    // Must be the day the user picked, not a UTC-shifted neighbour.
    expect(toIsoDate(D)).toBe('2026-02-15');
    expect(toIsoDate(new Date(2026, 0, 1))).toBe('2026-01-01');
  });

  it('returns an empty string for missing input, never a fake date', () => {
    expect(toIsoDate(null)).toBe('');
  });
});

describe('one locale', () => {
  it('is Icelandic', () => {
    expect(APP_LOCALE).toBe('is-IS');
  });
});
