/**
 * One place that decides how a date looks.
 *
 * The app rendered dates 168 different-ish ways: 85 bare `toLocaleDateString()`
 * calls (which follow the MACHINE locale — on this en-US Windows install that
 * prints 2/15/2026, month first), 65 `'en-GB'`, 6 `'en-US'`, and 3 `'is-IS'`.
 * A construction PM reading 2/15/2026 in an Icelandic register has to stop and
 * work out which number is the month; on a day like 3/4/2026 the answer is
 * unknowable. Dates in this app are contractual — ÍST 35 deadlines, RFI response
 * dates, bid validity — so an ambiguous one is a real hazard, not a cosmetic
 * wrinkle.
 *
 * `is-IS` renders 15.2.2026: day first, dot-separated, which is the Icelandic
 * standard. Everything user-facing goes through here.
 */

/** The one locale for user-facing dates. */
export const APP_LOCALE = 'is-IS';

type DateLike = number | string | Date | null | undefined;

function toDate(value: DateLike): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `15.2.2026`. Empty input renders the dash, never "Invalid Date". */
export function formatDate(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  return d ? d.toLocaleDateString(APP_LOCALE) : fallback;
}

/** `15.2.2026, 14:30` — 24-hour, as Icelandic uses. */
export function formatDateTime(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return d.toLocaleString(APP_LOCALE, {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** `15. feb.` — for dense rows where the year is implied. */
export function formatDateShort(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return d.toLocaleDateString(APP_LOCALE, { day: 'numeric', month: 'short' });
}

/** `14:30`. */
export function formatTime(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return d.toLocaleTimeString(APP_LOCALE, { hour: '2-digit', minute: '2-digit' });
}

/**
 * `2026-02-15` — ISO, for `<input type="date">`, filenames, sort keys and
 * anything a machine reads back. Never use this for display.
 */
export function toIsoDate(value: DateLike): string {
  const d = toDate(value);
  if (!d) return '';
  // Local-time based, so a date picker shows the day the user actually picked.
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
