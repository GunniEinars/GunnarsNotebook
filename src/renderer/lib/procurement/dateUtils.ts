/**
 * Date helpers for the procurement register — operate on epoch-millisecond numbers
 * (or null), matching the GN wire model. Day granularity, local time.
 */

const MS_PER_DAY = 86_400_000;

/** Whole days from now until `ms` (negative = in the past). null for missing input. */
export function daysUntil(ms: number | null | undefined): number | null {
  if (ms == null) return null;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const target = new Date(ms);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - startOfToday.getTime()) / MS_PER_DAY);
}

export function isPastDate(ms: number | null | undefined): boolean {
  const d = daysUntil(ms);
  return d !== null && d < 0;
}

/** True when `ms` is in the future (or today) AND within `days` from now. */
export function isWithinDays(ms: number | null | undefined, days: number): boolean {
  const d = daysUntil(ms);
  return d !== null && d >= 0 && d <= days;
}

/** Whole days between two ms timestamps (b - a). */
export function daysBetween(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null || b == null) return 0;
  return Math.round((b - a) / MS_PER_DAY);
}
