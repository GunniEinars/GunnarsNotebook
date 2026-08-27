/**
 * One place that decides how a date looks — and it does the formatting itself.
 *
 * The app rendered dates 168 different-ish ways: 85 bare `toLocaleDateString()`
 * calls (which follow the MACHINE locale — on an en-US Windows install that
 * prints 2/15/2026, month first), 65 `'en-GB'`, 6 `'en-US'`, 3 `'is-IS'`. All of
 * them now come here.
 *
 * The first version asked the runtime for `'is-IS'`. That is not reliable in
 * this app: **WebView2 can ship trimmed ICU data**, and when a locale is missing
 * `toLocaleDateString` does not throw — it silently falls back to the default
 * locale. On an en-US machine that fallback renders exactly `10/15/2026`, which
 * is what the user kept seeing while the unit tests passed, because Node has
 * full ICU and happily returned `15.10.2026`. A test that green-lights a bug the
 * user is staring at is worse than no test.
 *
 * So nothing here depends on locale data. `15.10.2026` is assembled from the
 * date's own fields; the only formatting Intl still does is the short month
 * name, and even that has a hard-coded Icelandic fallback.
 *
 * Dates in this app are contractual — ÍST 35 deadlines, RFI response dates, bid
 * validity — so an ambiguous one is a hazard, not a cosmetic wrinkle. On a day
 * like 3/4/2026 the correct reading is simply unknowable.
 */

/** Kept for reference and for the few places that legitimately ask Intl. */
export const APP_LOCALE = 'is-IS';

type DateLike = number | string | Date | null | undefined;

function toDate(value: DateLike): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Icelandic short month names — no ICU required.
 *
 * Exported because callers that build their own month label (a finance column
 * header, a calendar chip) were reaching for `toLocaleString('is-IS', { month:
 * 'short' })` and silently getting English on a trimmed-ICU WebView2.
 */
export const MONTHS_IS_SHORT = ['jan', 'feb', 'mar', 'apr', 'maí', 'jún', 'júl', 'ágú', 'sep', 'okt', 'nóv', 'des'];
const MONTHS_IS = MONTHS_IS_SHORT;

/** `15.10.2026` — day first, dot-separated, zero-padded. */
export function formatDate(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** `15.10.2026 14:30` — 24-hour, as Icelandic uses. */
export function formatDateTime(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return `${formatDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `15. okt` — for dense rows where the year is implied. */
export function formatDateShort(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return `${d.getDate()}. ${MONTHS_IS[d.getMonth()]}`;
}

/** Full month names, both languages — no ICU required. */
const MONTHS_LONG_IS = [
  'janúar', 'febrúar', 'mars', 'apríl', 'maí', 'júní',
  'júlí', 'ágúst', 'september', 'október', 'nóvember', 'desember',
];
const MONTHS_LONG_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * `15. október 2026` / `15 October 2026` — for client-facing prose where a
 * dotted numeric date reads too terse (weekly status reports, cover letters).
 *
 * The two call sites that wanted this were passing `'is-IS'`/`'en-GB'` straight
 * to `toLocaleDateString` with `{ month: 'long' }`, which is the trimmed-ICU
 * trap: on a WebView2 without the locale it silently returns the machine
 * locale's rendering instead of throwing.
 */
export function formatDateLong(value: DateLike, lang: 'is' | 'en' = 'is', fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return lang === 'is'
    ? `${d.getDate()}. ${MONTHS_LONG_IS[d.getMonth()]} ${d.getFullYear()}`
    : `${pad(d.getDate())} ${MONTHS_LONG_EN[d.getMonth()]} ${d.getFullYear()}`;
}

/** `14:30`. */
export function formatTime(value: DateLike, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * `2026-10-15` — ISO, for `<input type="date">`, filenames, sort keys and
 * anything a machine reads back. Never use this for display.
 */
export function toIsoDate(value: DateLike): string {
  const d = toDate(value);
  if (!d) return '';
  // Local-time based, so a date picker shows the day the user actually picked.
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
