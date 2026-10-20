/**
 * What may be edited on a calendar event — the ONE answer.
 *
 * The Calendar UI showed an edit/delete control on some meetings and not
 * others, and the reason was never shown. The split was not arbitrary (the
 * buttons were hidden exactly where a write would silently no-op), but it also
 * was not explained: a recurring meeting rendered as N rows, N-1 of which had
 * no controls at all, and a user reasonably read that as "this meeting cannot
 * be edited".
 *
 * The real distinction is EVENT IDENTITY, not age:
 *
 *   • A stored event (a real row) is editable — including one that happened
 *     last year. A meeting does not become read-only because its date passed;
 *     minutes and documents are attached to a PAST meeting by design.
 *   • A *virtual* occurrence of a recurring series is not a row. Its id is
 *     synthesised on the client (`<base>-recur-<n>`, see `eventRecurrence.ts`)
 *     and `event_update`/`event_delete` resolve only the base. Editing one would
 *     either fail or change the whole series — so it refuses, says WHY, and
 *     points at the series it actually belongs to.
 *
 * Deliberately pure: no IPC, no store. Every branch is unit-testable, and the
 * same predicate can be used by the list, the details panel and (later) an
 * Atlas guard.
 */

import type { CalendarEvent } from '@/shared/types';
import { toIsoDate } from './dateFormat';

export type EventEditabilityCode =
  /** A real stored row — edit and delete are offered. */
  | 'editable'
  /** A generated occurrence of a repeating series — editing the series is the
   *  honest action; editing "one occurrence" is not supported by the model. */
  | 'recurring_occurrence';

export interface EventEditability {
  editable: boolean;
  code: EventEditabilityCode;
  /** The id of the row a write should target (the base event for a series). */
  targetId: string;
  /** i18n key suffix the UI resolves (calendar:*), never a raw sentence. */
  reasonKey?: string;
  /** True when the caller should offer an explicit series action instead. */
  isSeriesOccurrence: boolean;
}

const VIRTUAL_SUFFIX = /-recur-\d+$/;

/** The stored event id behind a (possibly virtual) calendar-event id. */
export function baseEventId(id: string | null | undefined): string {
  const raw = String(id ?? '');
  const match = VIRTUAL_SUFFIX.exec(raw);
  return match ? raw.slice(0, match.index) : raw;
}

/**
 * Whether a virtual occurrence id belongs to the series `baseId` — used to
 * find every occurrence of a series without trusting the display id.
 */
export function isOccurrenceOf(id: string | null | undefined, baseId: string): boolean {
  const raw = String(id ?? '');
  if (raw === baseId) return true;
  const match = VIRTUAL_SUFFIX.exec(raw);
  return !!match && raw.slice(0, match.index) === baseId;
}

export function eventEditability(event: Pick<CalendarEvent, 'id' | 'isVirtualRecurrence'>): EventEditability {
  const id = String(event?.id ?? '');
  const isVirtual = event?.isVirtualRecurrence === true || VIRTUAL_SUFFIX.test(id);
  if (isVirtual) {
    return {
      editable: false,
      code: 'recurring_occurrence',
      targetId: baseEventId(id),
      reasonKey: 'recurringOccurrenceReadOnly',
      isSeriesOccurrence: true,
    };
  }
  return { editable: true, code: 'editable', targetId: id, isSeriesOccurrence: false };
}

/** Convenience for callers that only need the boolean. */
export function isEventEditable(event: Pick<CalendarEvent, 'id' | 'isVirtualRecurrence'>): boolean {
  return eventEditability(event).editable;
}

/**
 * A STABLE, deterministic identity for a calendar occurrence.
 *
 * A real event's row id is durable. A VIRTUAL occurrence's id is synthesised on
 * the client (`<base>-recur-<n>`) and that INDEX is not guaranteed to survive a
 * re-expansion of the series — so it must never be the key an attachment is
 * stored against. The occurrence DATE is stable: one recurrence rule maps a date
 * to exactly one occurrence. A virtual occurrence is therefore identified by
 * `<baseEventId>#<YYYY-MM-DD>`, reproducible from the series and the date alone.
 *
 * A stored event keeps its own id, so nothing already persisted changes and no
 * migration is required — an older minutes record that stored the raw id (or
 * nothing, for a virtual occurrence) still resolves through the existing
 * `matchMinutesForEvent` fallbacks.
 */
export function occurrenceKey(event: Pick<CalendarEvent, 'id' | 'startDate'>): string {
  const id = String(event?.id ?? '');
  if (!VIRTUAL_SUFFIX.test(id)) return id;
  const base = baseEventId(id);
  const day = event?.startDate ? toIsoDate(new Date(event.startDate)) : '';
  return day ? `${base}#${day}` : base;
}
