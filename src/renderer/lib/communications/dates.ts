/**
 * Dates inside communications.
 *
 * "We'll send it Thursday." "Correction — Friday." "Submit by 25 Sep."
 *
 * Two rules make this module what it is:
 *
 *  1. **Resolve against the communication's own timestamp, never `now`.** An
 *     email received Monday saying "we'll send it Thursday" means THAT Thursday.
 *     Resolving against the current clock turns a year-old message into a
 *     proposal about this week, which is how a re-analysed backlog would rewrite
 *     a project's programme with stale dates.
 *
 *  2. **The app resolves; the model only quotes.** The analysis prompt asks for
 *     the phrase exactly as written and forbids computing a date. Weekday
 *     arithmetic is arithmetic, and this codebase already refuses to let a model
 *     do arithmetic that reaches a contractual record (`scheduling.ts`,
 *     `costEstimate/`). A phrase this module cannot resolve produces NO date —
 *     the finding degrades to information rather than inventing one.
 *
 * `precision` is carried out, not discarded: a month-precision phrase ("early
 * October") is information, never a proposed planned date, because "early
 * October" is not a delivery date and pretending it is would put a guess on the
 * record wearing a calendar's clothes.
 */

import { toIsoDate } from '../dateFormat';

export type DatePrecision = 'day' | 'week' | 'month';

export interface ResolvedDate {
  /** Local midnight of the resolved day. */
  ms: number;
  /** `yyyy-mm-dd` — a sort key, never a display format. */
  iso: string;
  precision: DatePrecision;
  /** The phrase that produced it, verbatim, so the UI can show its own evidence. */
  matched: string;
}

const DAY_MS = 86_400_000;

/** Local calendar parts. Deliberately field-based, never `Intl`/locale parsing. */
function partsOf(ms: number): { y: number; m: number; d: number; dow: number } {
  const dt = new Date(ms);
  return { y: dt.getFullYear(), m: dt.getMonth(), d: dt.getDate(), dow: dt.getDay() };
}

function midnight(y: number, m: number, d: number): number {
  return new Date(y, m, d, 0, 0, 0, 0).getTime();
}

function addDays(ms: number, days: number): number {
  const p = partsOf(ms);
  return midnight(p.y, p.m, p.d + days);
}

/** Build a resolved day, normalising overflow (month 12 → next January). */
function resolved(y: number, m: number, d: number, precision: DatePrecision, matched: string): ResolvedDate {
  const ms = midnight(y, m, d);
  return { ms, iso: toIsoDate(ms), precision, matched };
}

/**
 * Icelandic months are unambiguous words; English ones are not.
 *
 * "may" is an ordinary English verb ("Thursday may be optimistic" — a real
 * sentence from the product brief), so a bare English month name is only read as
 * a date when a day number sits beside it. "maí" has no such collision.
 */
interface MonthSpec {
  index: number;
  is: string[];
  en: string[];
}

const MONTHS: MonthSpec[] = [
  { index: 0, is: ['janúar', 'jan'], en: ['january', 'jan'] },
  { index: 1, is: ['febrúar', 'feb'], en: ['february', 'feb'] },
  { index: 2, is: ['mars', 'mar'], en: ['march', 'mar'] },
  { index: 3, is: ['apríl', 'apr'], en: ['april', 'apr'] },
  { index: 4, is: ['maí'], en: ['may'] },
  { index: 5, is: ['júní', 'jún'], en: ['june', 'jun'] },
  { index: 6, is: ['júlí', 'júl'], en: ['july', 'jul'] },
  { index: 7, is: ['ágúst', 'ágú'], en: ['august', 'aug'] },
  { index: 8, is: ['september', 'sept', 'sep'], en: ['september', 'sept', 'sep'] },
  { index: 9, is: ['október', 'okt'], en: ['october', 'oct'] },
  { index: 10, is: ['nóvember', 'nóv'], en: ['november', 'nov'] },
  { index: 11, is: ['desember', 'des'], en: ['december', 'dec'] },
];

const IS_MONTH_RE = new RegExp(
  `(?<!\\p{L})(${MONTHS.flatMap((m) => m.is).join('|')})\\p{L}*`,
  'iu',
);
const EN_MONTH_RE = new RegExp(
  `(?<!\\p{L})(${MONTHS.flatMap((m) => m.en).join('|')})\\p{L}*`,
  'iu',
);

function monthIndex(token: string): number | null {
  const t = token.toLowerCase();
  for (const m of MONTHS) {
    if (m.is.some((x) => t.startsWith(x)) || m.en.some((x) => t.startsWith(x))) return m.index;
  }
  return null;
}

/** Weekday stems → JS day number. Declensions trail the stem, so a prefix is enough. */
const WEEKDAYS: Array<{ dow: number; stems: string[] }> = [
  { dow: 1, stems: ['mánudag', 'monday', 'mon'] },
  { dow: 2, stems: ['þriðjudag', 'tuesday', 'tue'] },
  { dow: 3, stems: ['miðvikudag', 'wednesday', 'wed'] },
  { dow: 4, stems: ['fimmtudag', 'thursday', 'thu'] },
  { dow: 5, stems: ['föstudag', 'friday', 'fri'] },
  { dow: 6, stems: ['laugardag', 'saturday', 'sat'] },
  { dow: 0, stems: ['sunnudag', 'sunday', 'sun'] },
];

const WEEKDAY_RE = new RegExp(
  `(?<!\\p{L})(${WEEKDAYS.flatMap((w) => w.stems).join('|')})`,
  'iu',
);

const TODAY_RE = /(?<!\p{L})(?:í\s+dag|today)(?!\p{L})/iu;
const TOMORROW_RE = /(?<!\p{L})(?:á\s+morgun|tomorrow|hinn\s+dag)(?!\p{L})/iu;
const NEXT_WEEK_RE = /(?<!\p{L})(?:í\s+næstu\s+viku|næsta\s+vika|next\s+week)(?!\p{L})/iu;
const IN_DAYS_RE = /(?<!\p{L})(?:í|eftir|in)\s+(\d{1,3})\s+(?:daga|dögum|days?)(?!\p{L})/iu;

/** "early October" / "í byrjun október" / "end of March" — month precision. */
const MONTH_PART_RE = new RegExp(
  `(?<!\\p{L})(?:í\\s+byrjun|í\\s+lok|snemma\\s+í|seint\\s+í|early|mid|late|end\\s+of|beginning\\s+of|in\\s+early|in\\s+late)\\s+(?:í\\s+)?([A-Za-zÁÉÍÓÚÝÞÆÖÐáéíóúýþæöð]+)`,
  'iu',
);

/**
 * Resolve the FIRST usable date phrase in `text`, in priority order: an explicit
 * full date beats a weekday beats "tomorrow" beats an approximation. Within one
 * priority the earliest occurrence wins — a message that says "as agreed Monday,
 * now Friday" gets its Monday only if no later phrase outranks it, which is why
 * priority (not position) is the outer key.
 *
 * This is a PROJECTION of the shared scanner below, not a second parser. The
 * scanner owns the phrase patterns and their priority order; this function only
 * answers the older callers' question ("which date does this text mean?") by
 * taking the first candidate. One owner means the meeting due-date scanner and
 * the communication date resolver cannot disagree about what a phrase says.
 *
 * Two results intentionally differ from the old bespoke parser, and both are
 * correctness fixes rather than parsing regressions:
 *   • "March 12, 2027" now uses the written four-digit year; the old
 *     month-then-day pattern discarded it and returned the reference year.
 *   • "12. mars - 2026" is one day (12 March 2026), not a range: the range
 *     detector no longer reads "20" from the year as its second endpoint.
 */
export function resolveCommunicationDate(text: string, referenceMs: number): ResolvedDate | null {
  const scan = resolveCommunicationDateCandidates(text, referenceMs);
  // A date-shaped phrase the calendar rejects makes the whole text untrustworthy
  // for "which date does this mean?": picking another candidate would silently
  // answer a different question. The invalid phrase is reported by the scanner.
  if (scan.invalidDates.length > 0) return null;
  const first = scan.candidates[0];
  if (!first) return null;
  const [y, m, d] = first.iso.split('-').map(Number);
  return {
    ms: midnight(y, m - 1, d),
    iso: first.iso,
    precision: first.precision,
    matched: first.matched,
  };
}

// ── Candidate scan (B3 P-10 / Revision 4 §1.7) ──────────────────────────────
//
// `resolveCommunicationDate` above answers "which date does this mean?" and is
// deliberately unchanged for its existing callers. A meeting due date needs a
// stricter question: "is there exactly ONE day here?" Two dates in one sentence
// ("Monday or Friday") must never become a single planned date, and an explicit
// range is not one due date at all.
//
// This scan reuses the SAME phrase patterns and priority order as the resolver.
// It reports every candidate it can read, plus ambiguity/range/month-only
// signals. It is pure and has no clock of its own: `referenceMs` is the saved
// meeting day, never `Date.now()`.

export interface DateCandidate {
  /** `yyyy-mm-dd` — a sort key, never a display format. */
  iso: string;
  precision: DatePrecision;
  /** The phrase that produced it, verbatim, so the caller can show its evidence. */
  matched: string;
  /** Unicode scalar offset of the phrase in the source text. */
  offset: number;
  /**
   * True when the result depended on the reference day (weekday, tomorrow,
   * year-less day/month, month/week). False for a full date.
   */
  referenceDependent: boolean;
}

export interface DateRange {
  from: string;
  to: string;
}

/** A date-SHAPED phrase whose calendar day does not exist. Never converted. */
export interface InvalidDateCandidate {
  matched: string;
  offset: number;
  reason: string;
}

export interface DateCandidateScan {
  candidates: DateCandidate[];
  /** More than one distinct DAY, or an explicit range. */
  ambiguous: boolean;
  range: DateRange | null;
  /** No day-precision candidate; only week/month precision phrases were found. */
  monthOnly: boolean;
  /** No day-precision candidate; every candidate is week precision. */
  weekOnly: boolean;
  /**
   * Explicit dates that named a day the calendar does not have (`2026-02-31`,
   * `29.02.2027`). They are reported, never normalised into a different day.
   */
  invalidDates: InvalidDateCandidate[];
}

/** True only for a real calendar day; `new Date` overflow is not accepted. */
function isValidCalendarDay(year: number, monthIndex0: number, day: number): boolean {
  if (!Number.isInteger(year) || year < 1 || year > 9999) return false;
  if (!Number.isInteger(monthIndex0) || monthIndex0 < 0 || monthIndex0 > 11) return false;
  if (!Number.isInteger(day) || day < 1) return false;
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[monthIndex0];
}

/** Unicode scalar offset of a UTF-16 code-unit index (astral-safe). */
function scalarOffsetAt(text: string, codeUnitIndex: number): number {
  return Array.from(text.slice(0, Math.max(0, codeUnitIndex))).length;
}

function makeCandidate(
  source: string,
  codeUnitIndex: number,
  resolvedDate: ResolvedDate,
  referenceDependent: boolean,
): DateCandidate {
  return {
    iso: resolvedDate.iso,
    precision: resolvedDate.precision,
    matched: resolvedDate.matched,
    offset: scalarOffsetAt(source, codeUnitIndex),
    referenceDependent,
  };
}

const MONTH_ALTERNATION = MONTHS.flatMap((m) => [...m.is, ...m.en]).join('|');
/** Dash / en dash / em dash / `til` / `to` between two day numbers. */
const RANGE_SEP = '(?:\\s*(?:[\\u2010-\\u2015\\u2212-]|til|to)\\s*)';

function buildRange(
  from: { y: number; m: number; d: number; text: string },
  to: { y: number; m: number; d: number; text: string },
): DateRange | null {
  if (
    !isValidCalendarDay(from.y, from.m, from.d) ||
    !isValidCalendarDay(to.y, to.m, to.d)
  ) {
    return null;
  }
  return {
    from: resolved(from.y, from.m, from.d, 'day', from.text).iso,
    to: resolved(to.y, to.m, to.d, 'day', to.text).iso,
  };
}

/** A range endpoint's day must not consume the first two digits of a year. */
const RANGE_DAY = '(\\d{1,2})(?!\\d)';

/**
 * Detect one explicit range. The detector is deliberately separate from the
 * candidate scan: a range remains a range even when both endpoints also appear
 * as ordinary day candidates.
 */
function detectRange(source: string, referenceMs: number): DateRange | null {
  const ref = partsOf(referenceMs);

  // 2026-03-12 – 2026-03-19
  const isoRange = new RegExp(
    `(?<!\\d)(\\d{4})-(\\d{1,2})-(\\d{1,2})${RANGE_SEP}(\\d{4})-(\\d{1,2})-(\\d{1,2})(?!\\d)`,
    'u',
  ).exec(source);
  if (isoRange) {
    return buildRange(
      { y: Number(isoRange[1]), m: Number(isoRange[2]) - 1, d: Number(isoRange[3]), text: isoRange[0] },
      { y: Number(isoRange[4]), m: Number(isoRange[5]) - 1, d: Number(isoRange[6]), text: isoRange[0] },
    );
  }

  // 12.03.2026 – 19.03.2026
  const euroRange = new RegExp(
    `(?<!\\d)(\\d{1,2})[./](\\d{1,2})[./](\\d{2,4})${RANGE_SEP}(\\d{1,2})[./](\\d{1,2})[./](\\d{2,4})(?!\\d)`,
    'u',
  ).exec(source);
  if (euroRange) {
    const year = (raw: string) => (Number(raw) < 100 ? Number(raw) + 2000 : Number(raw));
    return buildRange(
      { y: year(euroRange[3]), m: Number(euroRange[2]) - 1, d: Number(euroRange[1]), text: euroRange[0] },
      { y: year(euroRange[6]), m: Number(euroRange[5]) - 1, d: Number(euroRange[4]), text: euroRange[0] },
    );
  }

  // 12.–16. mars / 12-16 March. Each day end is `(?!\d)` so a range can never
  // consume the first two digits of a four-digit year ("12. mars - 2026").
  const dayMonthRange = new RegExp(
    `(?<!\\d)${RANGE_DAY}\\.?\\s*${RANGE_SEP}${RANGE_DAY}\\.?\\s*(${MONTH_ALTERNATION})\\p{L}*`,
    'iu',
  ).exec(source);
  if (dayMonthRange) {
    const month = monthIndex(dayMonthRange[3]);
    const fromDay = Number(dayMonthRange[1]);
    const toDay = Number(dayMonthRange[2]);
    if (month != null) {
      const year = pickYear(ref.y, month, fromDay, midnight(ref.y, ref.m, ref.d));
      const built = buildRange(
        { y: year, m: month, d: fromDay, text: dayMonthRange[0] },
        { y: year, m: month, d: toDay, text: dayMonthRange[0] },
      );
      if (built) return built;
    }
  }

  // 12. mars – 16. mars / 12 March to 16 March
  const twoMonthRange = new RegExp(
    `(?<!\\d)${RANGE_DAY}\\.?\\s*(${MONTH_ALTERNATION})\\p{L}*${RANGE_SEP}${RANGE_DAY}\\.?\\s*(${MONTH_ALTERNATION})?\\p{L}*`,
    'iu',
  ).exec(source);
  if (twoMonthRange) {
    const fromMonth = monthIndex(twoMonthRange[2]);
    const toMonth = twoMonthRange[4] ? monthIndex(twoMonthRange[4]) : fromMonth;
    const fromDay = Number(twoMonthRange[1]);
    const toDay = Number(twoMonthRange[3]);
    if (fromMonth != null && toMonth != null) {
      const fromYear = pickYear(ref.y, fromMonth, fromDay, midnight(ref.y, ref.m, ref.d));
      const toYear = pickYear(ref.y, toMonth, toDay, midnight(ref.y, ref.m, ref.d));
      const built = buildRange(
        { y: fromYear, m: fromMonth, d: fromDay, text: twoMonthRange[0] },
        { y: toYear, m: toMonth, d: toDay, text: twoMonthRange[0] },
      );
      if (built) return built;
    }
  }

  return null;
}

/**
 * Read EVERY date candidate, plus the ambiguity signals a due date needs.
 *
 * Rules (Revision 4 §1.7):
 *   • 0 day candidates           → no due date
 *   • exactly 1 distinct ISO day → usable
 *   • 2+ distinct ISO days       → `ambiguous`
 *   • an explicit range          → `range` (never one due date)
 *   • only week/month precision  → `monthOnly`, no due date
 */
export function resolveCommunicationDateCandidates(
  text: string,
  referenceMs: number,
): DateCandidateScan {
  const src = String(text ?? '');
  if (!src.trim()) {
    return {
      candidates: [],
      ambiguous: false,
      range: null,
      monthOnly: false,
      weekOnly: false,
      invalidDates: [],
    };
  }
  const ref = partsOf(referenceMs);
  const refMid = midnight(ref.y, ref.m, ref.d);
  const candidates: DateCandidate[] = [];
  const invalidDates: InvalidDateCandidate[] = [];
  const add = (index: number, date: ResolvedDate, referenceDependent: boolean) => {
    candidates.push(makeCandidate(src, index, date, referenceDependent));
  };
  const recordInvalid = (index: number, matched: string, reason: string) => {
    invalidDates.push({ matched, offset: scalarOffsetAt(src, index), reason });
  };

  // ── 1. Explicit numeric dates ─────────────────────────────────────────────
  // A date-SHAPED phrase that names a non-existent day is recorded as invalid
  // and never normalised: `new Date(2026, 1, 31)` would silently answer 3 March.
  for (const m of src.matchAll(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/gu)) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    if (isValidCalendarDay(y, mo, d)) {
      add(m.index ?? 0, resolved(y, mo, d, 'day', m[0]), false);
    } else {
      recordInvalid(m.index ?? 0, m[0], 'the date is not a real calendar day');
    }
  }
  for (const m of src.matchAll(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{2,4})(?!\d)/gu)) {
    const d = Number(m[1]);
    const mo = Number(m[2]) - 1;
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (isValidCalendarDay(y, mo, d)) {
      add(m.index ?? 0, resolved(y, mo, d, 'day', m[0]), false);
    } else {
      recordInvalid(m.index ?? 0, m[0], 'the date is not a real calendar day');
    }
  }

  // ── 2. Day + month name / month name + day ────────────────────────────────
  //
  // The year may follow the month directly, after a comma, or after a dash
  // ("12. mars - 2026"). That last form is why the range detector must never
  // read the first two digits of the year as a range endpoint.
  const YEAR_AFTER_MONTH = `(?:\\s+|\\s*,\\s*|\\s*[\\u2010-\\u2015\\u2212-]\\s*|(?<=\\p{L}))(\\d{4})(?!\\d)`;
  const dayMonthRe = new RegExp(
    `(?<!\\d)(\\d{1,2})\\.?\\s*([A-Za-zÁÉÍÓÚÝÞÆÖÐáéíóúýþæöð]{3,12})\\p{L}*\\.?(?:${YEAR_AFTER_MONTH})?`,
    'gu',
  );
  for (const m of src.matchAll(dayMonthRe)) {
    const month = monthIndex(m[2]);
    if (month == null) continue;
    const d = Number(m[1]);
    if (d < 1 || d > 31) continue;
    const hasYear = Boolean(m[3]);
    const year = hasYear ? Number(m[3]) : pickYear(ref.y, month, d, refMid);
    if (!isValidCalendarDay(year, month, d)) {
      recordInvalid(m.index ?? 0, m[0].trim(), 'the date is not a real calendar day');
      continue;
    }
    add(m.index ?? 0, resolved(year, month, d, 'day', m[0].trim()), !hasYear);
  }
  const monthDayRe = new RegExp(
    `(${MONTH_ALTERNATION})\\p{L}*\\s+(\\d{1,2})(?!\\d)(?:,?\\s+(\\d{4})(?!\\d))?`,
    'giu',
  );
  for (const m of src.matchAll(monthDayRe)) {
    const month = monthIndex(m[1]);
    const d = Number(m[2]);
    if (month == null || d < 1 || d > 31) continue;
    const year = m[3] ? Number(m[3]) : ref.y;
    if (!isValidCalendarDay(year, month, d)) {
      recordInvalid(m.index ?? 0, m[0].trim(), 'the date is not a real calendar day');
      continue;
    }
    add(m.index ?? 0, resolved(year, month, d, 'day', m[0].trim()), !m[3]);
  }

  // ── 3. Weekdays ───────────────────────────────────────────────────────────
  for (const m of src.matchAll(new RegExp(WEEKDAY_RE.source, 'giu'))) {
    const spec = WEEKDAYS.find((w) => w.stems.includes(m[1].toLowerCase()));
    if (!spec) continue;
    const delta = (spec.dow - ref.dow + 7) % 7;
    add(m.index ?? 0, resolved(ref.y, ref.m, ref.d + delta, 'day', m[0]), true);
  }

  // ── 4. Today / tomorrow ───────────────────────────────────────────────────
  for (const m of src.matchAll(new RegExp(TOMORROW_RE.source, 'giu'))) {
    add(m.index ?? 0, resolved(ref.y, ref.m, ref.d + 1, 'day', m[0]), true);
  }
  for (const m of src.matchAll(new RegExp(TODAY_RE.source, 'giu'))) {
    add(m.index ?? 0, resolved(ref.y, ref.m, ref.d, 'day', m[0]), true);
  }

  // ── 5. "in three days" ────────────────────────────────────────────────────
  for (const m of src.matchAll(new RegExp(IN_DAYS_RE.source, 'giu'))) {
    const n = Number(m[1]);
    if (n > 0 && n <= 120) {
      add(m.index ?? 0, resolved(ref.y, ref.m, ref.d + n, 'day', m[0]), true);
    }
  }

  // ── 6. Month part / whole month — WEEK or MONTH precision ────────────────
  for (const m of src.matchAll(new RegExp(MONTH_PART_RE.source, 'giu'))) {
    const month = monthIndex(m[1]);
    if (month == null) continue;
    const early = /byrjun|snemma|early|beginning/iu.test(m[0]);
    const day = early ? 5 : 25;
    const year = pickYear(ref.y, month, day, refMid);
    add(m.index ?? 0, resolved(year, month, day, 'month', m[0].trim()), true);
  }
  for (const m of src.matchAll(new RegExp(IS_MONTH_RE.source, 'giu'))) {
    const month = monthIndex(m[1]);
    if (month == null) continue;
    const year = pickYear(ref.y, month, 1, refMid);
    add(m.index ?? 0, resolved(year, month, 1, 'month', m[0]), true);
  }
  for (const m of src.matchAll(new RegExp(EN_MONTH_RE.source, 'giu'))) {
    const month = monthIndex(m[1]);
    if (month == null) continue;
    if (!/\d/.test(src.slice(Math.max(0, (m.index ?? 0) - 8), (m.index ?? 0) + 12))) continue;
    const year = pickYear(ref.y, month, 1, refMid);
    add(m.index ?? 0, resolved(year, month, 1, 'month', m[0]), true);
  }
  for (const m of src.matchAll(new RegExp(NEXT_WEEK_RE.source, 'giu'))) {
    const ms = addDays(refMid, 7);
    add(m.index ?? 0, { ms, iso: toIsoDate(ms), precision: 'week', matched: m[0] }, true);
  }

  // De-duplicate identical candidates produced by overlapping patterns (for
  // example a day+month phrase also matched by the month-only pattern). The
  // distinct-day count below is what ambiguity is about, so a repeated phrase
  // naming the SAME day is never ambiguous.
  const seen = new Set<string>();
  const unique = candidates.filter((candidate) => {
    const key = `${candidate.iso}\u0000${candidate.offset}\u0000${candidate.matched}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const dayCandidates = unique.filter((c) => c.precision === 'day');
  const distinctDays = new Set(dayCandidates.map((c) => c.iso));
  const range = detectRange(src, referenceMs);
  const monthOnly = dayCandidates.length === 0 && unique.length > 0;
  const weekOnly = monthOnly && unique.every((candidate) => candidate.precision === 'week');

  return {
    candidates: unique,
    ambiguous: distinctDays.size > 1 || range !== null,
    range,
    monthOnly,
    weekOnly,
    invalidDates,
  };
}

/**
 * A day/month with no year: this year unless it has clearly already passed.
 *
 * Seven days of tolerance, because a message about "3 September" received on
 * 5 September is almost always talking about the one that just happened, not
 * about next year.
 */
function pickYear(refYear: number, month: number, day: number, refMid: number): number {
  const candidate = midnight(refYear, month, day);
  return candidate < refMid - 7 * DAY_MS ? refYear + 1 : refYear;
}

/** Human note for the UI: how the phrase was read. */
export function describeResolvedDate(r: ResolvedDate): string {
  return `${r.matched} → ${r.iso} (${r.precision})`;
}
