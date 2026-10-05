/**
 * Where a mutation field's value came from.
 *
 * P2-2A/2B. Confirmed on a live project: a user created a coordination gate with
 * a name, an order and a status and NO date — and the app stored a date the model
 * had invented ("today + 7"). A model parses and proposes; it must not be the
 * source of a canonical value the user never gave.
 *
 * This module decides, deterministically, whether the USER's own message carried
 * a date expression. A model-supplied date is only persisted when the user's
 * words support it (`USER_EXPLICIT`); otherwise it is dropped
 * (`MODEL_INFERRED`) unless the register defines an application-owned default.
 *
 * It is deliberately not RFI/coordination-specific: the same classifier applies
 * to every date-bearing register. New date fields should route through it rather
 * than re-deriving "did the user say a date" locally.
 */

export type FieldProvenance =
  | 'USER_EXPLICIT'
  | 'APPLICATION_DEFAULT'
  | 'MODEL_INFERRED'
  | 'DERIVED_FROM_CANONICAL_STATE';

const MONTHS_IS = [
  'janúar', 'febrúar', 'mars', 'apríl', 'maí', 'júní',
  'júlí', 'ágúst', 'september', 'október', 'nóvember', 'desember',
  'jan', 'feb', 'mar', 'apr', 'jún', 'júl', 'ágú', 'sep', 'okt', 'nóv', 'des',
];
const MONTHS_EN = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];
const WEEKDAYS = [
  'mánudag', 'þriðjudag', 'miðvikudag', 'fimmtudag', 'föstudag', 'laugardag', 'sunnudag',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
];

const MONTH_ALT = [...MONTHS_IS, ...MONTHS_EN].join('|');

/**
 * Does the user's own message contain a date, time or relative-day expression?
 *
 * English `\b` is never used for the Icelandic words: `\b` is ASCII-only and
 * does not fire after / before á é í ó ú ý þ æ ö ð, so `\böll` never matches.
 * Every Icelandic alternative is bounded with `(?<!\p{L})` … `(?!\p{L})`.
 */
export function userSuppliedDate(message: string | undefined): boolean {
  const text = String(message ?? '');
  if (!text.trim()) return false;

  // 1. ISO date (2026-10-12).
  if (/\d{4}-\d{2}-\d{2}/.test(text)) return true;

  // 2. Numeric d.m.y / d/m/y — a real separator between two numeric parts.
  //    The lookbehind stops a match inside a longer number ("RFI-004").
  if (/(?<!\d)\d{1,2}\s*[./-]\s*\d{1,2}(?:\s*[./-]\s*\d{2,4})?(?!\d)/.test(text)) return true;

  // 3. Day + month name — "12. október", "12 october".
  const dayMonth = new RegExp(`(?<!\\d)\\d{1,2}\\.?\\s*(?:${MONTH_ALT})(?!\\p{L})`, 'iu');
  if (dayMonth.test(text)) return true;

  // 4. Month name + day — "október 12".
  const monthDay = new RegExp(`(?<!\\p{L})(?:${MONTH_ALT})\\s+\\d{1,2}(?!\\d)`, 'iu');
  if (monthDay.test(text)) return true;

  // 5. Weekday, explicit ("næsta mánudag", "on Friday", "á föstudaginn").
  const weekday = new RegExp(`(?<!\\p{L})(?:${WEEKDAYS.join('|')})\\p{L}*`, 'iu');
  if (weekday.test(text)) return true;

  // 6. Relative day words.
  if (/(?<!\p{L})(á morgun|í dag|í kvöld|í nótt|hinn daginn|fyrir morgundaginn)(?!\p{L})/iu.test(text)) return true;
  if (/\b(tomorrow|today|tonight|day after tomorrow)\b/i.test(text)) return true;

  // 7. Relative spans — "eftir viku", "eftir 3 daga", "in 2 weeks", "next week".
  if (/(?<!\p{L})eftir\s+(?:\d+\s+)?(?:dag|daga|viku|vikur|mánuð|mánuði|mánaðar|ár)(?!\p{L})/iu.test(text)) return true;
  if (/\b(?:in|within)\s+\d+\s+(?:day|week|month|year)s?\b/i.test(text)) return true;
  if (/\bnext\s+(?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(text)) return true;
  if (/(?<!\p{L})n(?:æsta|æstu)\s+(?:viku|mánuð|mánuði|ár|vikum|mánuðum)(?!\p{L})/iu.test(text)) return true;

  return false;
}

/**
 * Classify a model-supplied date argument against the user's own words.
 *
 * - no value supplied → `APPLICATION_DEFAULT` (the register's own default may apply)
 * - value supplied AND the user's message carries a date → `USER_EXPLICIT`
 * - value supplied with NO date in the message → `MODEL_INFERRED` (must be dropped)
 */
export function provenanceForDateArgument(
  rawUserMessage: string | undefined,
  modelValue: unknown
): FieldProvenance {
  if (modelValue == null || modelValue === '') return 'APPLICATION_DEFAULT';
  const message = String(rawUserMessage ?? '').trim();
  // No user message at all is NOT a model invention: the autonomous loop, the
  // calendar/inbox watchers and the Telegram bridge carry a date derived from
  // their own source (an Outlook meeting's real start), not chosen by a model
  // answering a date-less request. Only a DATE-LESS user message makes a
  // supplied date MODEL_INFERRED.
  if (!message) return 'DERIVED_FROM_CANONICAL_STATE';
  return userSuppliedDate(message) ? 'USER_EXPLICIT' : 'MODEL_INFERRED';
}

/**
 * The one decision every date-bearing create/update makes: keep the model's date
 * only when the user's message supports it, or when the register owns a default.
 */
export function shouldPersistModelDate(
  rawUserMessage: string | undefined,
  modelValue: unknown,
  hasApplicationDefault = false
): boolean {
  const provenance = provenanceForDateArgument(rawUserMessage, modelValue);
  if (provenance === 'USER_EXPLICIT') return true;
  if (provenance === 'MODEL_INFERRED') return hasApplicationDefault;
  return true; // nothing supplied, or derived off-chat — the caller's default logic applies
}
