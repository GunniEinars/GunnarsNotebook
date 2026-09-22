/**
 * Event recurrence — ONE reader for two live shapes.
 *
 * The writers and the reader disagreed about the field names, and nothing
 * noticed because both sides are `any` over IPC:
 *
 *   written (CreateEventDialog / EditEventDialog): { freq: 'weekly', until: ms }
 *   read    (Calendar.expandRecurringEvents):      { frequency, interval, endDate, count }
 *
 * `if (!event.recurrence?.frequency) continue` therefore fired for EVERY row a
 * user had ever created through the UI, and a weekly meeting rendered exactly
 * once — no error, no warning, just a calendar that quietly disagreed with the
 * person who set up the repeat. The `RecurrenceRule` interface in
 * `shared/types` declares the reader's shape, so the writers now emit that; the
 * legacy keys stay readable here because rows written before the fix are real
 * user data and must keep repeating.
 *
 * `expandRecurringEvents` lives here too, so the rules can be tested without
 * mounting a calendar: an instance every `interval` periods, never past
 * `endDate`/`count`, capped so a daily rule with no end cannot fill memory.
 */

import type { CalendarEvent } from '@/shared/types';

export interface NormalizedRecurrence {
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  endDate: number | null;
  count: number | null;
}

const FREQUENCIES = new Set(['daily', 'weekly', 'monthly', 'yearly']);

/** Accepts both the canonical shape and the legacy `{freq, until}` one. */
export function readRecurrence(raw: unknown): NormalizedRecurrence | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const frequency = (r.frequency ?? r.freq) as string | undefined;
  if (!frequency || !FREQUENCIES.has(frequency)) return null;

  const interval = Number(r.interval);
  const endRaw = r.endDate ?? r.until;
  const count = Number(r.count);

  return {
    frequency: frequency as NormalizedRecurrence['frequency'],
    interval: Number.isFinite(interval) && interval > 0 ? Math.floor(interval) : 1,
    endDate: typeof endRaw === 'number' && Number.isFinite(endRaw) ? endRaw : null,
    count: Number.isFinite(count) && count > 0 ? Math.floor(count) : null,
  };
}

/** What a writer should store. One shape, whatever the dialog's state is called. */
export function recurrenceForWrite(
  enabled: boolean,
  frequency: string,
  untilMs: number | null,
): NormalizedRecurrence | null {
  if (!enabled) return null;
  const normalized = readRecurrence({ frequency, endDate: untilMs });
  return normalized;
}

const MAX_INSTANCES = 60;

/** Generate virtual recurring instances for display within [viewStart, viewEnd]. */
export function expandRecurringEvents(
  events: CalendarEvent[],
  viewStart: Date,
  viewEnd: Date,
): CalendarEvent[] {
  const result: CalendarEvent[] = [];
  for (const event of events) {
    result.push(event);
    const rule = readRecurrence(event.recurrence);
    if (!rule) continue;
    const { frequency, interval, endDate: ruleEnd, count } = rule;
    const until = ruleEnd !== null ? new Date(ruleEnd) : viewEnd;
    const effectiveEnd = until < viewEnd ? until : viewEnd;
    const originStart = new Date(event.startDate).getTime();
    const originEnd = new Date(event.endDate).getTime();
    const duration = originEnd - originStart;
    let current = new Date(event.startDate);
    let generated = 0;
    while (generated < MAX_INSTANCES) {
      const next = new Date(current);
      if (frequency === 'daily') next.setDate(next.getDate() + interval);
      else if (frequency === 'weekly') next.setDate(next.getDate() + 7 * interval);
      else if (frequency === 'monthly') next.setMonth(next.getMonth() + interval);
      else if (frequency === 'yearly') next.setFullYear(next.getFullYear() + interval);
      else break;
      if (next > effectiveEnd) break;
      if (count !== null && generated + 1 >= count) break;
      if (next >= viewStart) {
        result.push({
          ...event,
          id: `${event.id}-recur-${generated}`,
          startDate: next.getTime(),
          endDate: next.getTime() + duration,
          isVirtualRecurrence: true,
        });
      }
      current = next;
      generated++;
    }
  }
  return result.sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
}
