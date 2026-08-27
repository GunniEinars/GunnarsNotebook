/**
 * All user-facing money rendering — assembled from digits, never from Intl.
 *
 * This is `dateFormat.ts`'s rule applied to money, and for exactly the same
 * reason. WebView2 can ship trimmed ICU data, and a missing locale does not
 * throw: `Intl.NumberFormat('is-IS', { style: 'currency', currency: 'ISK' })`
 * silently falls back to the machine locale, which on an en-US install renders
 * `ISK 45,000,000` — comma-grouped, symbol-first — instead of `45.000.000 kr.`.
 * Unit tests pass the whole time because Node ships full ICU.
 *
 * The hand-over PDF was worse than that: it asked for `en-US` / `USD` outright,
 * so a 486.500.000 kr. project budget printed as `$486,500,000` on a Verkís
 * contract document. Money here is contractual — change-order values, bid
 * amounts, budgets — so a figure in the wrong currency is a hazard, not a
 * cosmetic wrinkle.
 *
 * Icelandic convention: `.` groups thousands, `,` is the decimal separator,
 * and the currency follows the number (`45.000.000 kr.`).
 */

/** Kept for reference and for the few places that legitimately ask Intl. */
export const APP_CURRENCY = 'ISK';

type Amount = number | string | null | undefined;

function toNumber(value: Amount): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** `1234567.5` → `1.234.567,5` (grouping only, no currency). */
function group(n: number, decimals: number): string {
  const neg = n < 0;
  const fixed = Math.abs(n).toFixed(decimals);
  const [whole, frac] = fixed.split('.');
  let out = '';
  for (let i = 0; i < whole.length; i++) {
    if (i > 0 && (whole.length - i) % 3 === 0) out += '.';
    out += whole[i];
  }
  return `${neg ? '-' : ''}${out}${frac ? `,${frac}` : ''}`;
}

/**
 * `45.000.000 kr.` — the default rendering for any amount shown to a user.
 *
 * ISK has no minor unit in practice, so amounts are rounded to whole krónur
 * unless `decimals` is given. A non-ISK currency renders its code after the
 * number (`500.000 EUR`) rather than guessing at a symbol placement rule for a
 * locale we cannot query.
 */
export function formatCurrency(
  value: Amount,
  currency: string = APP_CURRENCY,
  fallback = '—',
  decimals = 0,
): string {
  const n = toNumber(value);
  if (n === null) return fallback;
  const body = group(n, decimals);
  return currency === 'ISK' ? `${body} kr.` : `${body} ${currency}`;
}

/**
 * `45.000.000` — grouped, no currency. For columns that carry their unit in
 * the header, and for hour/quantity figures that still need thousands marks.
 */
export function formatNumber(value: Amount, fallback = '—', decimals = 0): string {
  const n = toNumber(value);
  if (n === null) return fallback;
  return group(n, decimals);
}

/**
 * `486,5 m.kr.` — compact form for dashboards and stat tiles where the full
 * figure would not fit. Never use it on a contract document: the rounding is
 * lossy and a handover reader needs the real number.
 */
export function formatCurrencyCompact(value: Amount, currency: string = APP_CURRENCY, fallback = '—'): string {
  const n = toNumber(value);
  if (n === null) return fallback;
  const abs = Math.abs(n);
  if (currency === 'ISK') {
    if (abs >= 1_000_000_000) return `${group(n / 1_000_000_000, 1)} ma.kr.`;
    if (abs >= 1_000_000) return `${group(n / 1_000_000, 1)} m.kr.`;
    if (abs >= 1_000) return `${group(n / 1_000, 0)} þ.kr.`;
  }
  return formatCurrency(n, currency, fallback);
}
