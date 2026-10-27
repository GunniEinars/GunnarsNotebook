/**
 * Date-only deadline semantics.
 *
 * The app's date pickers (`<input type="date">` through the calendar control)
 * store a chosen day as **local midnight**: `15.10.2026` becomes
 * `2026-10-15T00:00:00` in the machine's timezone. A deadline on that day is
 * therefore due for the whole of the 15th, not overdue at 00:01 on the 15th.
 *
 * The independent B2 verification reproduced the opposite: a task dated at
 * local midnight today was reported overdue from the first minute of its own
 * due day, while meeting action items used end-of-day. Two registers, two
 * answers to "is today's deadline overdue".
 *
 * This module owns the ONE rule:
 *
 *   • a value that is EXACTLY local midnight is a date-only deadline and stops
 *     being due at the end of that local day (23:59:59.999);
 *   • a value carrying a time of day is an instant deadline and is compared
 *     exactly as stored.
 *
 * The DST-safe daily boundary is `setHours(23, 59, 59, 999)` on the stored
 * local Date — `+ 86_400_000` is wrong on a 23- or 25-hour day.
 *
 * Pure: no IPC, no store, no clock of its own.
 */

/** Is this stored timestamp exactly local midnight (a date-only value)? */
export function isDateOnlyTimestamp(ms: number): boolean {
  if (!Number.isFinite(ms)) return false;
  const d = new Date(ms);
  return (
    d.getHours() === 0 &&
    d.getMinutes() === 0 &&
    d.getSeconds() === 0 &&
    d.getMilliseconds() === 0
  );
}

/**
 * The instant a stored deadline stops being due.
 *
 * Date-only values are inclusive of their whole local day; an instant value is
 * returned unchanged. A non-finite value returns NaN, which every caller's
 * existing `Number.isFinite`/comparison guard already treats as "no deadline".
 */
export function deadlineEndMs(ms: number): number {
  if (!Number.isFinite(ms)) return Number.NaN;
  if (!isDateOnlyTimestamp(ms)) return ms;
  const d = new Date(ms);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

/** Has this deadline passed? Date-only values expire at the end of their day. */
export function isPastDeadline(dueMs: number, now: number = Date.now()): boolean {
  if (!Number.isFinite(dueMs)) return false;
  const end = deadlineEndMs(dueMs);
  return Number.isFinite(end) && end < now;
}
