/**
 * Deterministic recurrence for Atlas Routines.
 *
 * ATLAS_EVOLUTION_PLAN.md Delivery 2, §6: the model must never calculate
 * "when should this run next?" — it emits structured fields
 * (`recurrenceType`/`hour`/`minute`/…), this module validates them, and this
 * module ALONE computes every occurrence. `intentRunner.ts` is the only
 * runtime caller, so there is exactly one implementation of "next
 * occurrence" in the app, never two that could drift.
 *
 * Deliberately bounded (§16): four rule shapes, no generic cron, no
 * monthly/yearly recurrence, no recurrence end date. `RecurrenceRule` in
 * `shared/types` already covers that richer ground for calendar EVENTS —
 * this is a narrower, PM-oriented sibling for Atlas commitments, named
 * differently on purpose so the two are never confused.
 *
 * Timezone contract (§5): this app has no stored per-user/per-project
 * timezone — it is a desktop app, and "8am" means 8am on the machine it
 * runs on. Every calculation here uses `Date`'s LOCAL getters/setters
 * (`getDay`, `setHours`, `setDate`), never the UTC ones, so "every Monday at
 * 08:00" means Monday morning wherever the app is running, matching how
 * every other local-time concept in this codebase already works
 * (`scheduling.ts`'s `nextWorkingDay`, `dateFormat.ts`). The persisted value
 * (`fire_at` / `ScheduledIntent.fireAt`) is a plain epoch-ms number, exactly
 * like every other timestamp in this schema — there is no separate UTC vs.
 * local storage split, because there is no second timezone to split from.
 *
 * Pure — no IPC, no ambient clock beyond what the caller passes — matching
 * `scheduling.ts`'s own contract for the same reason: every result must be
 * reproducible from its inputs alone.
 */

export type RoutineRecurrenceRule =
  | { type: 'daily'; hour: number; minute: number }
  | { type: 'weekdays'; hour: number; minute: number }
  | { type: 'weekly'; weekday: number; hour: number; minute: number } // 0=Sunday..6=Saturday
  | { type: 'interval'; days: number; hour: number; minute: number };

const MIN_INTERVAL_DAYS = 1;
const MAX_INTERVAL_DAYS = 90; // §4: bounded, not a generic scheduler — a "routine" measured in months is a Mission, not this

function isWeekday(d: Date): boolean {
  const day = d.getDay();
  return day !== 0 && day !== 6;
}

/** Same Y/M/D as `base`, but the rule's time-of-day — re-derived after every `setDate` so a DST shift on that day cannot silently move the hour. */
function atTime(base: Date, hour: number, minute: number): Date {
  const d = new Date(base);
  d.setHours(hour, minute, 0, 0);
  return d;
}

/**
 * The next epoch-ms timestamp satisfying `rule`, strictly AFTER `afterMs`.
 *
 * "Strictly after" is what makes missed occurrences self-heal (§10): if the
 * app was closed for two weeks, `afterMs` is `Date.now()` — not the stale
 * `fire_at` sitting in the database — so this always lands on the next
 * FUTURE slot and silently skips however many were missed, rather than
 * requiring a caller to walk forward one occurrence at a time.
 */
export function nextOccurrence(rule: RoutineRecurrenceRule, afterMs: number): number {
  const after = new Date(afterMs);

  if (rule.type === 'daily' || rule.type === 'weekdays') {
    let candidate = atTime(after, rule.hour, rule.minute);
    if (candidate.getTime() <= afterMs) {
      candidate.setDate(candidate.getDate() + 1);
      candidate = atTime(candidate, rule.hour, rule.minute);
    }
    if (rule.type === 'weekdays') {
      while (!isWeekday(candidate)) {
        candidate.setDate(candidate.getDate() + 1);
        candidate = atTime(candidate, rule.hour, rule.minute);
      }
    }
    return candidate.getTime();
  }

  if (rule.type === 'weekly') {
    let candidate = atTime(after, rule.hour, rule.minute);
    // Bounded to at most 7 steps: advance a day at a time until BOTH the
    // weekday matches AND (for today) the time-of-day is still ahead of
    // `afterMs` — a rule due later today must fire today, not next week.
    while (candidate.getDay() !== rule.weekday || candidate.getTime() <= afterMs) {
      candidate.setDate(candidate.getDate() + 1);
      candidate = atTime(candidate, rule.hour, rule.minute);
    }
    return candidate.getTime();
  }

  // interval
  const days = Math.min(MAX_INTERVAL_DAYS, Math.max(MIN_INTERVAL_DAYS, Math.round(rule.days)));
  let candidate = atTime(after, rule.hour, rule.minute);
  if (candidate.getTime() <= afterMs) {
    candidate.setDate(candidate.getDate() + days);
    candidate = atTime(candidate, rule.hour, rule.minute);
  }
  return candidate.getTime();
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Plain-language description for the model's confirmation and the Commitments UI — never a raw JSON rule. */
export function describeRecurrence(rule: RoutineRecurrenceRule): string {
  const time = `${pad2(rule.hour)}:${pad2(rule.minute)}`;
  switch (rule.type) {
    case 'daily':
      return `every day at ${time}`;
    case 'weekdays':
      return `every weekday at ${time}`;
    case 'weekly':
      return `every ${WEEKDAY_NAMES[rule.weekday]} at ${time}`;
    case 'interval':
      return rule.days === 1 ? `every day at ${time}` : `every ${rule.days} days at ${time}`;
  }
}

export interface RecurrenceArgs {
  recurrenceType?: unknown;
  recurrenceHour?: unknown;
  recurrenceMinute?: unknown;
  recurrenceWeekday?: unknown;
  recurrenceIntervalDays?: unknown;
}

export type RecurrenceValidation =
  | { ok: true; rule: RoutineRecurrenceRule }
  | { ok: false; error: string }
  | { ok: true; rule: null }; // no recurrence requested at all — a plain deferred intent

/**
 * Validate the model's structured recurrence fields into a `RoutineRecurrenceRule`
 * — or refuse with a specific reason. §6/§16: the model supplies fields, the
 * application is the only thing that turns them into a rule or rejects them;
 * an invalid range is refused outright, never silently clamped into something
 * that looks reasonable and isn't what was asked for.
 */
export function validateRecurrenceArgs(args: RecurrenceArgs): RecurrenceValidation {
  const type = args.recurrenceType;
  if (type === undefined || type === null || type === '') return { ok: true, rule: null };
  if (typeof type !== 'string' || !['daily', 'weekdays', 'weekly', 'interval'].includes(type)) {
    return { ok: false, error: `recurrenceType must be one of daily, weekdays, weekly, interval — got "${type}"` };
  }

  const hour = Number(args.recurrenceHour ?? 8);
  const minute = Number(args.recurrenceMinute ?? 0);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return { ok: false, error: `recurrenceHour must be an integer 0-23 — got "${args.recurrenceHour}"` };
  }
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    return { ok: false, error: `recurrenceMinute must be an integer 0-59 — got "${args.recurrenceMinute}"` };
  }

  if (type === 'weekly') {
    const weekday = Number(args.recurrenceWeekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      return {
        ok: false,
        error: `recurrenceWeekday must be an integer 0-6 (0=Sunday) for a weekly routine — got "${args.recurrenceWeekday}"`,
      };
    }
    return { ok: true, rule: { type: 'weekly', weekday, hour, minute } };
  }

  if (type === 'interval') {
    const days = Number(args.recurrenceIntervalDays);
    if (!Number.isInteger(days) || days < MIN_INTERVAL_DAYS || days > MAX_INTERVAL_DAYS) {
      return {
        ok: false,
        error: `recurrenceIntervalDays must be an integer ${MIN_INTERVAL_DAYS}-${MAX_INTERVAL_DAYS} — got "${args.recurrenceIntervalDays}"`,
      };
    }
    return { ok: true, rule: { type: 'interval', days, hour, minute } };
  }

  return { ok: true, rule: { type: type as 'daily' | 'weekdays', hour, minute } };
}
