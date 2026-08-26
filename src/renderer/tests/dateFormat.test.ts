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
  it('puts the day before the month', () => {
    const out = formatDate(D);
    expect(out.indexOf('15')).toBeLessThan(out.indexOf('2'));
    expect(out).toContain('2026');
    // Never the US ordering that prompted this.
    expect(out).not.toBe('2/15/2026');
  });

  it('is unambiguous on a date where both parts are valid months', () => {
    // 4 March 2026 — "3/4/2026" in en-US, "4.3.2026" here.
    expect(formatDate(new Date(2026, 2, 4)).startsWith('4')).toBe(true);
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
  it('uses a 24-hour clock', () => {
    const out = formatDateTime(D);
    expect(out).toContain('14');
    expect(out).not.toMatch(/PM|AM/i);
  });

  it('falls back like formatDate', () => {
    expect(formatDateTime(undefined)).toBe('—');
  });
});

describe('formatDateShort', () => {
  it('drops the year but keeps the day first', () => {
    const out = formatDateShort(D);
    expect(out).toContain('15');
    expect(out).not.toContain('2026');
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
