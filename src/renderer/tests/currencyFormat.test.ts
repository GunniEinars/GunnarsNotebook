/**
 * Money renders the same on every machine — asserted literally, never by shape.
 *
 * `dateFormat.test.ts` learned this the hard way: a test that checks "looks
 * like a date" green-lights the exact bug the user is staring at. So these
 * assert the literal string.
 *
 * The bug: the hand-over PDF formatted with `en-US` / `USD`, printing a
 * 486.500.000 kr. budget as `$486,500,000`. The cost-estimate panels asked for
 * `is-IS` / ISK, which is right on a full-ICU runtime and silently wrong on a
 * WebView2 with trimmed ICU data — it falls back to the machine locale without
 * throwing.
 */

import { describe, it, expect } from 'vitest';
import { formatCurrency, formatNumber, formatCurrencyCompact, APP_CURRENCY } from '../lib/currencyFormat';

describe('formatCurrency', () => {
  it('renders exactly Icelandic grouping with a trailing kr.', () => {
    expect(formatCurrency(45_000_000)).toBe('45.000.000 kr.');
    expect(formatCurrency(486_500_000)).toBe('486.500.000 kr.');
    expect(formatCurrency(13_640_000)).toBe('13.640.000 kr.');
  });

  it('never renders a dollar sign or comma grouping', () => {
    const out = formatCurrency(486_500_000);
    expect(out).not.toContain('$');
    expect(out).not.toContain(',');
    expect(out).not.toContain('USD');
  });

  it('does not depend on runtime locale data at all', () => {
    // If this ever routes through Intl again, a runtime with trimmed ICU data
    // silently returns the machine locale's format instead of throwing.
    const original = Intl.NumberFormat;
    try {
      // @ts-expect-error — deliberately break Intl for the duration of the test.
      Intl.NumberFormat = function () { throw new Error('ICU data unavailable'); };
      expect(formatCurrency(1_250_000)).toBe('1.250.000 kr.');
      expect(formatNumber(2550)).toBe('2.550');
    } finally {
      Intl.NumberFormat = original;
    }
  });

  it('groups small numbers without a separator', () => {
    expect(formatCurrency(0)).toBe('0 kr.');
    expect(formatCurrency(999)).toBe('999 kr.');
    expect(formatCurrency(1000)).toBe('1.000 kr.');
  });

  it('keeps a credit negative rather than dropping the sign', () => {
    expect(formatCurrency(-5_000_000)).toBe('-5.000.000 kr.');
  });

  it('rounds to whole krónur by default, and honours decimals when asked', () => {
    expect(formatCurrency(1234.56)).toBe('1.235 kr.');
    expect(formatCurrency(1234.56, 'ISK', '—', 2)).toBe('1.234,56 kr.');
  });

  it('puts a non-ISK currency code after the number', () => {
    expect(formatCurrency(500_000, 'EUR')).toBe('500.000 EUR');
    expect(formatCurrency(1_200, 'USD')).toBe('1.200 USD');
  });

  it('renders a dash rather than NaN for missing input', () => {
    expect(formatCurrency(null)).toBe('—');
    expect(formatCurrency(undefined)).toBe('—');
    expect(formatCurrency('')).toBe('—');
    expect(formatCurrency('not a number')).toBe('—');
  });

  it('honours a caller-supplied fallback', () => {
    expect(formatCurrency(null, 'ISK', 'Not stated')).toBe('Not stated');
  });

  it('accepts a numeric string, as the DB and form inputs produce', () => {
    expect(formatCurrency('13640000')).toBe('13.640.000 kr.');
  });
});

describe('formatNumber', () => {
  it('groups without a currency', () => {
    expect(formatNumber(2550)).toBe('2.550');
    expect(formatNumber(1_725_000)).toBe('1.725.000');
  });

  it('uses a comma for the decimal separator, as Icelandic does', () => {
    expect(formatNumber(2550.5, '—', 1)).toBe('2.550,5');
  });
});

describe('formatCurrencyCompact', () => {
  it('abbreviates in Icelandic units', () => {
    expect(formatCurrencyCompact(486_500_000)).toBe('486,5 m.kr.');
    expect(formatCurrencyCompact(2_400_000_000)).toBe('2,4 ma.kr.');
    expect(formatCurrencyCompact(45_000)).toBe('45 þ.kr.');
  });

  it('falls back to the full figure below a thousand', () => {
    expect(formatCurrencyCompact(750)).toBe('750 kr.');
  });
});

describe('one currency', () => {
  it('is ISK', () => {
    expect(APP_CURRENCY).toBe('ISK');
  });
});
