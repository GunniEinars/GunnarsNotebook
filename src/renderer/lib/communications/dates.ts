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
 */
export function resolveCommunicationDate(text: string, referenceMs: number): ResolvedDate | null {
  const src = String(text ?? '');
  if (!src.trim()) return null;
  const ref = partsOf(referenceMs);
  const refMid = midnight(ref.y, ref.m, ref.d);

  // ── 1. Explicit numeric dates ─────────────────────────────────────────────
  const iso = /(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(src);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]) - 1;
    const d = Number(iso[3]);
    if (m >= 0 && m <= 11 && d >= 1 && d <= 31) return resolved(y, m, d, 'day', iso[0]);
  }

  // dd.mm.yyyy / dd/mm/yyyy (this is how the app writes dates for humans).
  const euro = /(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{2,4})(?!\d)/.exec(src);
  if (euro) {
    const d = Number(euro[1]);
    const m = Number(euro[2]) - 1;
    let y = Number(euro[3]);
    if (y < 100) y += 2000;
    if (m >= 0 && m <= 11 && d >= 1 && d <= 31) return resolved(y, m, d, 'day', euro[0]);
  }

  // ── 2. Day + month name ("25. september", "September 25", "25 sep") ───────
  const dayMonth = new RegExp(
    `(?<!\\d)(\\d{1,2})\\.?\\s*([A-Za-zÁÉÍÓÚÝÞÆÖÐáéíóúýþæöð]{3,12})\\p{L}*\\.?\\s*(\\d{4})?`,
    'u',
  ).exec(src);
  if (dayMonth) {
    const month = monthIndex(dayMonth[2]);
    if (month != null) {
      const d = Number(dayMonth[1]);
      if (d >= 1 && d <= 31) {
        const year = dayMonth[3] ? Number(dayMonth[3]) : pickYear(ref.y, month, d, refMid);
        return resolved(year, month, d, 'day', dayMonth[0].trim());
      }
    }
  }
  const monthDay = new RegExp(
    `(${MONTHS.flatMap((m) => m.en).join('|')}|${MONTHS.flatMap((m) => m.is).join('|')})\\p{L}*\\s+(\\d{1,2})(?!\\d)`,
    'iu',
  ).exec(src);
  if (monthDay) {
    const month = monthIndex(monthDay[1]);
    const d = Number(monthDay[2]);
    if (month != null && d >= 1 && d <= 31) {
      return resolved(ref.y, month, d, 'day', monthDay[0].trim());
    }
  }

  // ── 3. A weekday ──────────────────────────────────────────────────────────
  //
  // Inclusive of today: said ON a Thursday, "we'll send it Thursday" most often
  // means today. The alternative (always +7) turns a same-day promise into a
  // wrong future date.
  const weekday = WEEKDAY_RE.exec(src);
  if (weekday) {
    const spec = WEEKDAYS.find((w) => w.stems.includes(weekday[1].toLowerCase()));
    if (spec) {
      const delta = (spec.dow - ref.dow + 7) % 7;
      return resolved(ref.y, ref.m, ref.d + delta, 'day', weekday[0]);
    }
  }

  // ── 4. Today / tomorrow ───────────────────────────────────────────────────
  if (TOMORROW_RE.test(src)) return resolved(ref.y, ref.m, ref.d + 1, 'day', 'tomorrow');
  if (TODAY_RE.test(src)) return resolved(ref.y, ref.m, ref.d, 'day', 'today');

  // ── 5. "in three days" ────────────────────────────────────────────────────
  const inDays = IN_DAYS_RE.exec(src);
  if (inDays) {
    const n = Number(inDays[1]);
    if (n > 0 && n <= 120) return resolved(ref.y, ref.m, ref.d + n, 'day', inDays[0]);
  }

  // ── 6. Month part / whole month — WEEK or MONTH precision ────────────────
  //
  // These never become a proposed date (see `findings.ts`): "early October" is a
  // month, not a delivery date.
  const monthPart = MONTH_PART_RE.exec(src);
  if (monthPart) {
    const month = monthIndex(monthPart[1]);
    if (month != null) {
      const early = /byrjun|snemma|early|beginning/iu.test(monthPart[0]);
      const day = early ? 5 : 25;
      const year = pickYear(ref.y, month, day, refMid);
      return resolved(year, month, day, 'month', monthPart[0].trim());
    }
  }

  const isMonth = IS_MONTH_RE.exec(src);
  if (isMonth) {
    const month = monthIndex(isMonth[1]);
    if (month != null) {
      const year = pickYear(ref.y, month, 1, refMid);
      return resolved(year, month, 1, 'month', isMonth[0]);
    }
  }
  // An English month only counts with a nearby digit (see `MONTHS` doc).
  const enMonth = EN_MONTH_RE.exec(src);
  if (enMonth) {
    const month = monthIndex(enMonth[1]);
    if (month != null && /\d/.test(src.slice(Math.max(0, enMonth.index - 8), enMonth.index + 12))) {
      const year = pickYear(ref.y, month, 1, refMid);
      return resolved(year, month, 1, 'month', enMonth[0]);
    }
  }

  if (NEXT_WEEK_RE.test(src)) {
    const ms = addDays(refMid, 7);
    return { ms, iso: toIsoDate(ms), precision: 'week', matched: 'next week' };
  }

  return null;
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
