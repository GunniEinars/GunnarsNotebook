/**
 * What the USER explicitly asked a task to carry.
 *
 * The live failure this module exists for: asked for a task with an explicit
 * assignee and deadline ("Búðu til verkþátt … ábyrgð Anna Jónsdóttir,
 * skiladagur 15.11.2026"), the model returned a `create_task` call carrying the
 * title and project and OMITTED both fields. The row was written, the answer
 * said the task had been created, and the two facts the user had stated were
 * silently gone. `mutationProvenance.ts` already prevents a model from
 * INVENTING a value; nothing prevented it from DROPPING one the user supplied.
 *
 * This module answers one deterministic question, from the user's own words:
 * "did they explicitly name an assignee or a due date?" — plus the literal
 * evidence. It never guesses: an ambiguous owner, an ambiguous/imprecise date
 * or an impossible calendar day is reported as a problem, so the caller can
 * refuse rather than write a partial row.
 *
 * It is deliberately pure. The executor compares its answer with the model's
 * tool arguments; recovery copies the user's words, it never synthesises one.
 */

import {
  resolveCommunicationDateCandidates,
  type DateCandidateScan,
} from '../communications/dates';
import { userSuppliedDate } from './mutationProvenance';

export type OwnerProblem = 'unreadable' | 'ambiguous';
export type DueDateProblem = 'invalid' | 'ambiguous' | 'imprecise' | 'missing';

export interface RequestedOwner {
  /** True only when a responsibility label was followed by a person-shaped span. */
  requested: boolean;
  /** Distinct literal name spans, in the order the user wrote them. */
  candidates: string[];
  problem?: OwnerProblem;
}

export interface RequestedDueDate {
  /** True only when a due-date label AND a date expression are both present. */
  requested: boolean;
  /** The deterministic scan of the whole message, when it was requested. */
  scan?: DateCandidateScan;
  /** The single resolved calendar day (`yyyy-mm-dd`), when exactly one exists. */
  iso?: string;
  problem?: DueDateProblem;
}

export interface RequestedTaskFields {
  owner: RequestedOwner;
  dueDate: RequestedDueDate;
}

/**
 * Labels a PM uses to name the owner. `ábyrgð` is included because that is the
 * exact word in the live request, but it is only treated as an owner request
 * when a person-shaped span follows (see `readOwnerSpan`).
 */
const OWNER_LABEL =
  /(?<!\p{L})(?:ábyrgðarmaður|ábyrgðaraðili|ábyrgð|eigandi|assignee|assigned\s+to|assign\s+to|owner|útnefndu|úthlutaðu|úthluta|ber\s+ábyrgð)(?!\p{L})/giu;

/**
 * Labels a PM uses to name the deadline. A date expression must ALSO be present
 * in the message — the label alone ("með skiladag") does not invent one.
 */
const DUE_LABEL =
  /(?<!\p{L})(?:skiladag\p{L}*|skiladeg\p{L}*|skilafrest\p{L}*|frestur|frest\p{L}*|svardag\p{L}*|svarfrest\p{L}*|deadline|due\s+(?:date|on|by)|due)(?!\p{L})/iu;

/** Words that mean "no owner", so they are not a person the user named. */
const NO_OWNER = new Set([
  'engin',
  'enginn',
  'ekkert',
  'ekki',
  'óskráð',
  'oskrad',
  'ekki tilgreint',
  'n/a',
  'na',
  'tbd',
  'none',
  'nobody',
  'unassigned',
]);

// At least two characters: a trailing single-letter fragment is what a
// sentence-period cut leaves behind ("Jón G"), and treating it as a full name
// would write a truncated identity onto the row.
const NAME_TOKEN = /^[\p{Lu}][\p{L}.'’-]+$/u;
const NAME_PARTICLE = /^(?:de|van|von|der|di|da|af)$/iu;
const NAME_SPLIT = /\s*(?:,|;|\s+og\s+|\s+eða\s+|\s+or\s+|&|\/)\s*/iu;

/** Does this span look like the name(s) of one or more people? */
function looksLikePersonName(span: string): boolean {
  const tokens = span.split(/\s+/).filter(Boolean);
  if (tokens.length < 1 || tokens.length > 4) return false;
  return tokens.every(
    (token, index) =>
      NAME_TOKEN.test(token) || (index > 0 && NAME_PARTICLE.test(token))
  );
}

/**
 * Read the span following an owner label.
 *
 * A separator (`:`, `=`, `-`) or a capitalised first token opens a candidate;
 * prose that happens to contain the word ("ábyrgð á brunavörnum") does not,
 * because `á` is not a name. The span stops at punctuation, a newline or the
 * next labelled field, so "ábyrgð Anna, skiladagur …" reads as one name.
 */
function readOwnerSpan(text: string, matchEnd: number): {
  requested: boolean;
  candidates: string[];
  problem?: OwnerProblem;
} {
  // A separator directly after the label is optional; either way the name span
  // itself starts at the first non-space character.
  const after = text.slice(matchEnd);
  const separator = /^[ \t]*[:=\u2013\u2014-][ \t]*/u.exec(after);
  const rest = text
    .slice(matchEnd + (separator?.[0]?.length ?? 0))
    .replace(/^[ \t]+/, '');

  // Without a separator, only a capitalised first token can begin a person's
  // name. This is what keeps prose about responsibility from becoming a gate.
  if (!separator && !/^\p{Lu}/u.test(rest)) {
    return { requested: false, candidates: [] };
  }

  // Stop at a newline, sentence punctuation, or the next labelled field.
  const stop = rest.search(/\n|;|\.(?:\s|$)|\d{1,2}[./]\d{1,2}|skiladag|skilafrest|frestur|deadline/i);
  const raw = (stop >= 0 ? rest.slice(0, stop) : rest).trim();
  const span = raw.replace(/[.:!?]+$/u, '').trim();
  const parts = span
    .split(NAME_SPLIT)
    .map((part) => part.trim())
    .filter(Boolean);
  const candidates = Array.from(new Set(parts.filter(looksLikePersonName)));
  const noOwner = parts.some((part) => NO_OWNER.has(part.toLowerCase()));

  if (noOwner) return { requested: false, candidates: [] };
  if (candidates.length === 0) {
    // A separator with nothing name-shaped after it is an explicit request the
    // app cannot satisfy — not silence. Refusing is safer than inventing.
    return { requested: Boolean(separator) || parts.length > 0, candidates: [], problem: 'unreadable' };
  }
  if (candidates.length > 1) {
    return { requested: true, candidates, problem: 'ambiguous' };
  }
  return { requested: true, candidates };
}

function readOwner(text: string): RequestedOwner {
  for (const match of text.matchAll(OWNER_LABEL)) {
    const start = (match.index ?? 0) + match[0].length;
    const read = readOwnerSpan(text, start);
    if (read.requested) return read;
  }
  return { requested: false, candidates: [] };
}

/**
 * One CLAUSE of the user's instruction that names at least one owner.
 *
 * A responsibility label in a numbered/bulleted task list belongs to the task
 * described in the SAME clause — "1) Steypa – ábyrgð Anna Jónsdóttir; 2) Málun
 * – ábyrgð Jón Jónsson." This is what lets the app support several explicit
 * owners in one request WITHOUT treating a name mentioned anywhere in the
 * message as if it were assigned to every task.
 */
export interface RequestedOwnerAssignment {
  /** The clause the owner label appeared in, for task association. */
  text: string;
  /** Distinct names written in this clause. */
  names: string[];
  /** True when ONE label yielded several names ("Anna eða Jón"). */
  ambiguous: boolean;
}

/**
 * Read EVERY responsibility span, one clause at a time.
 *
 * Deliberately separate from `readRequestedTaskFields`: that function answers
 * "what single owner did the user state for create_task" and must keep its
 * first-span behaviour. This one answers "which people did the user name, and
 * beside which task text", for the reviewed-plan provenance.
 */
export function readOwnerAssignments(message: string | undefined): RequestedOwnerAssignment[] {
  const text = String(message ?? '');
  if (!text.trim()) return [];
  const clauses = text
    .split(/\r?\n|;/)
    .map((clause) => clause.trim())
    .filter(Boolean);
  const out: RequestedOwnerAssignment[] = [];
  for (const clause of clauses) {
    const names = new Set<string>();
    let ambiguous = false;
    for (const match of clause.matchAll(OWNER_LABEL)) {
      const read = readOwnerSpan(clause, (match.index ?? 0) + match[0].length);
      if (!read.requested) continue;
      if (read.problem === 'ambiguous') ambiguous = true;
      for (const name of read.candidates) names.add(name);
    }
    if (names.size > 0 || ambiguous) {
      out.push({ text: clause, names: [...names], ambiguous });
    }
  }
  return out;
}

function readDueDate(text: string, now: number): RequestedDueDate {
  if (!DUE_LABEL.test(text)) return { requested: false };
  if (!userSuppliedDate(text)) return { requested: false };

  const scan = resolveCommunicationDateCandidates(text, now);
  if (scan.invalidDates.length > 0) {
    return { requested: true, scan, problem: 'invalid' };
  }
  if (scan.ambiguous || scan.range) {
    return { requested: true, scan, problem: 'ambiguous' };
  }
  const days = scan.candidates.filter((candidate) => candidate.precision === 'day');
  const distinct = Array.from(new Set(days.map((candidate) => candidate.iso)));
  if (distinct.length === 1) {
    return { requested: true, scan, iso: distinct[0] };
  }
  // Only a week/month phrase ("í byrjun október") — information, never a
  // deadline. A task must not acquire a date the user did not give.
  return { requested: true, scan, problem: scan.monthOnly || scan.weekOnly ? 'imprecise' : 'missing' };
}

/**
 * Read both fields from the user's message. `now` is passed in so the weekday
 * and year-less-date arithmetic is deterministic in tests; nothing in the
 * caller's clock is read here.
 */
export function readRequestedTaskFields(
  message: string | undefined,
  now: number = Date.now()
): RequestedTaskFields {
  const text = String(message ?? '');
  if (!text.trim()) return { owner: { requested: false, candidates: [] }, dueDate: { requested: false } };
  return { owner: readOwner(text), dueDate: readDueDate(text, now) };
}

/** Local end-of-day epoch ms for a resolved `yyyy-mm-dd`, matching the task register. */
export function endOfLocalDay(iso: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 23, 59, 59, 999);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  return date.getTime();
}

/** True only for a real calendar day written as `yyyy-mm-dd` (or with a time). */
export function isRealIsoCalendarDate(value: unknown): boolean {
  const text = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  );
}
