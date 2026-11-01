/**
 * Outlook calendar occurrence identity — the ONE answer to "which occurrence is
 * this?", shared by the calendar sense (chat sync) and the calendar watcher.
 *
 * Why this module exists
 * ----------------------
 * `AppointmentItem.EntryID` is unique per Outlook ITEM, but an item enumerated
 * with `IncludeRecurrences = $true` is an OCCURRENCE, and Outlook returns the
 * series' EntryID for every occurrence of that series. Keying Dagatal rows by
 * `entryId` alone therefore collapsed a weekly meeting into one row: three
 * occurrences of one series share one EntryID. `readCalendarBatch` must keep all
 * three, and the diff/dedup layer must tell them apart.
 *
 * The stable provider fields, and what each one means:
 *
 *   • `GlobalAppointmentID` — the SERIES identity. One value for every occurrence
 *     of a series, and unaffected by EntryID changes (moving the item to another
 *     store). Never use it alone as an occurrence identity.
 *   • `RecurrenceState` — 0 not recurring, 1 series master, 2 occurrence,
 *     3 exception. An occurrence's current `Start` is its original start UNLESS
 *     it is an exception that was moved.
 *   • `Exception.OriginalDate` — the immutable original start of a moved
 *     exception, read by the PowerShell reader. It is the only provider field
 *     that survives a move.
 *   • `AppointmentItem.EntryID` — the item identity for a NON-recurring
 *     appointment. It can change when the item moves store, so it is used only
 *     where it is the best available identity (a single appointment) and is
 *     never treated as a series or occurrence key for a recurring item.
 *
 * The contract
 * ------------
 *   single:      occurrence key = the provider EntryID (one item, one occurrence)
 *   occurrence:  occurrence key = `occ:v1:<encoded seriesId>:<originalStartMs>`
 *   exception:   same as occurrence, using the ORIGINAL start, never the moved one
 *   master:      NOT an occurrence — `verified = false`; a raw EntryID must never
 *                be written for it, and no diff may treat it as synced.
 *   unknown:     `verified = false`. Missing or untrusted provider fields are
 *                never proof of identity.
 *
 * `verified = false` is not "create it anyway": every consumer must FAIL CLOSED.
 * A legacy Dagatal row that carries a raw recurring-series EntryID is also not
 * proof about any individual occurrence, so it blocks a write rather than
 * silently duplicating or merging.
 *
 * This module is pure and has no imports; it is safe to use from both
 * `calendarSense.ts` and `calendarWatcher.ts` (which would otherwise form a
 * cycle, because the sense imports the watcher's reader types).
 */

/** Prefix for a recurring occurrence identity. Deliberately not a raw EntryID. */
export const OUTLOOK_OCCURRENCE_KEY_PREFIX = 'occ:v1:';

/**
 * Prefix for a provider SERIES identity when one has to be represented as a
 * value. It is never stored on a Dagatal event and never accepted as an
 * occurrence key.
 */
export const OUTLOOK_SERIES_KEY_PREFIX = 'series:v1:';

export type OutlookRecurrenceKind =
  | 'single'
  | 'master'
  | 'occurrence'
  | 'exception'
  | 'unknown';

/** The structural provider fields this contract reads. */
export interface OutlookOccurrenceSource {
  /** Provider item EntryID. For a recurring occurrence this is the SERIES id. */
  entryId: string;
  /** Provider series identity (`GlobalAppointmentID`), when present. */
  globalId?: string | null;
  /** Provider `IsRecurring`. */
  isRecurring?: boolean | null;
  /** Provider `RecurrenceState` (0/1/2/3), when the reader could read it. */
  recurrenceState?: number | null;
  /** The current (possibly moved) start, epoch ms. */
  startAt: number;
  /** The ORIGINAL occurrence start, epoch ms, when the reader resolved it. */
  originalStartAt?: number | null;
  /** True only when `originalStartAt` is provider-proven (not guessed). */
  originalStartVerified?: boolean | null;
}

export interface OutlookOccurrenceIdentity {
  /** What kind of provider item this is. */
  kind: OutlookRecurrenceKind;
  /** Provider series identity (`GlobalAppointmentID`), `''` when absent. */
  seriesId: string;
  /**
   * The provider OCCURRENCE identity used for Dagatal dedup. `''` when the
   * provider has not proven one; a caller must never substitute a title, a time
   * or the series id for it.
   */
  occurrenceKey: string;
  /** The original occurrence start (epoch ms); 0 when unknown. */
  occurrenceStartAt: number;
  /** True only when `occurrenceKey` is proven by provider fields. */
  verified: boolean;
  /** Why it is not verified; `''` when verified. */
  reason: string;
}

function trimmed(value: unknown): string {
  return String(value ?? '').trim();
}

function positiveMs(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function recurrenceKindOf(source: OutlookOccurrenceSource): OutlookRecurrenceKind {
  const raw = source.recurrenceState;
  if (raw === 0) return 'single';
  if (raw === 1) return 'master';
  if (raw === 2) return 'occurrence';
  if (raw === 3) return 'exception';
  // A state the provider did not give us. A non-recurring flag is still enough
  // to know this is a single item. A recurring flag is NOT enough to know which
  // occurrence it is.
  return source.isRecurring === true ? 'unknown' : 'single';
}

function unverified(
  kind: OutlookRecurrenceKind,
  seriesId: string,
  reason: string,
  occurrenceStartAt = 0,
): OutlookOccurrenceIdentity {
  return {
    kind,
    seriesId,
    occurrenceKey: '',
    occurrenceStartAt,
    verified: false,
    reason,
  };
}

/** The provider series identity, namespaced so it can never be mistaken for an occurrence key. */
export function outlookSeriesKey(seriesId: string): string {
  const id = trimmed(seriesId);
  return id ? `${OUTLOOK_SERIES_KEY_PREFIX}${id}` : '';
}

/**
 * The ONE occurrence identity. Pure, deterministic and total: every input shape
 * returns a value, and only provider-proven fields produce `verified: true`.
 */
export function outlookOccurrenceIdentity(
  source: OutlookOccurrenceSource,
): OutlookOccurrenceIdentity {
  const kind = recurrenceKindOf(source);
  const seriesId = trimmed(source.globalId);
  const entryId = trimmed(source.entryId);
  const currentStart = positiveMs(source.startAt);

  if (kind === 'single') {
    if (!entryId) {
      return unverified('single', seriesId, 'the provider returned no EntryID for this appointment');
    }
    return {
      kind,
      seriesId,
      occurrenceKey: entryId,
      occurrenceStartAt: currentStart,
      verified: true,
      reason: '',
    };
  }

  if (kind === 'master') {
    return unverified(
      'master',
      seriesId,
      'the provider returned a recurring series master, which is not an individual occurrence',
    );
  }

  if (kind === 'unknown') {
    return unverified(
      'unknown',
      seriesId,
      'the provider did not state the recurrence state, so this occurrence cannot be identified',
    );
  }

  // A recurring occurrence needs the series identity and a start instant. The
  // series id alone identifies the SERIES, never the occurrence.
  if (!seriesId) {
    return unverified(
      kind,
      seriesId,
      'the provider returned no GlobalAppointmentID, so the series identity is unverified',
    );
  }
  if (currentStart <= 0) {
    return unverified(kind, seriesId, 'the provider returned no occurrence start');
  }

  if (kind === 'occurrence') {
    // For an unmodified occurrence the current start IS the original start.
    return {
      kind,
      seriesId,
      occurrenceKey: `${OUTLOOK_OCCURRENCE_KEY_PREFIX}${encodeURIComponent(seriesId)}:${currentStart}`,
      occurrenceStartAt: currentStart,
      verified: true,
      reason: '',
    };
  }

  // Exception. A moved occurrence's current start is NOT its identity, so the
  // original start must be provider-proven by the reader's Exception.OriginalDate
  // lookup. Without it we fail closed rather than invent one.
  const originalStart = positiveMs(source.originalStartAt);
  if (source.originalStartVerified !== true || originalStart <= 0) {
    return unverified(
      'exception',
      seriesId,
      'the provider did not supply a verified original start for this recurrence exception',
    );
  }

  return {
    kind,
    seriesId,
    occurrenceKey: `${OUTLOOK_OCCURRENCE_KEY_PREFIX}${encodeURIComponent(seriesId)}:${originalStart}`,
    occurrenceStartAt: originalStart,
    verified: true,
    reason: '',
  };
}

/** Convenience: `''` when the occurrence identity is not verified. */
export function occurrenceKeyForMeeting(source: OutlookOccurrenceSource): string {
  return outlookOccurrenceIdentity(source).occurrenceKey;
}

/** True only for the composite recurring-occurrence namespace. */
export function isOutlookOccurrenceKey(value: unknown): boolean {
  return trimmed(value).startsWith(OUTLOOK_OCCURRENCE_KEY_PREFIX);
}

/** True for any value that is a series key in the namespaced form. */
export function isOutlookSeriesKey(value: unknown): boolean {
  return trimmed(value).startsWith(OUTLOOK_SERIES_KEY_PREFIX);
}

// ── Existing Dagatal rows ────────────────────────────────────────────────────

/** The minimal event shape the identity check needs. */
export interface ProviderIdentityEvent {
  id: string;
  /** Raw provider provenance. For a recurring occurrence this is the SERIES id. */
  outlookEntryId?: string | null;
  /**
   * Verified occurrence identity (M2-B2). For a single appointment this equals
   * the EntryID; for a recurring occurrence it is the composite `occ:v1:` key.
   * Absent on pre-v44 rows and on manual events.
   */
  outlookOccurrenceKey?: string | null;
}

/**
 * Index what Dagatal already holds by provider identity.
 *
 * The index key is the VERIFIED occurrence key when the row has one, and the
 * stored `outlook_entry_id` only as a legacy fallback:
 *   • a v44+ row carries BOTH the raw EntryID and the occurrence key. Indexing
 *     the raw EntryID too would make one synced sibling look like a series-level
 *     link and BLOCK every other sibling — the exact collapse this contract
 *     prevents — so a row contributes exactly ONE key.
 *   • a pre-v44 row has only `outlook_entry_id`, which may be a raw EntryID (a
 *     single appointment, or the legacy series-level link a recurring meeting
 *     used to get) or a composite value M2-B1 wrote.
 *
 * An empty/null value is ignored: a manual event never satisfies provider
 * identity and is never modified by this module. Duplicate stored identities
 * collapse to the last row; the legacy rows themselves are left untouched.
 */
export function buildEventsIndex(events: ReadonlyArray<ProviderIdentityEvent>): Map<string, string> {
  const index = new Map<string, string>();
  for (const event of events) {
    const providerId = trimmed(event.outlookOccurrenceKey) || trimmed(event.outlookEntryId);
    if (providerId) index.set(providerId, event.id);
  }
  return index;
}

export type CalendarEventIdentityMatch =
  | { kind: 'occurrence'; eventId: string }
  | { kind: 'legacy_series'; eventId: string }
  | { kind: 'unverified'; reason: string }
  | { kind: 'series_master'; reason: string }
  | { kind: 'none' };

/**
 * Does Dagatal already hold THIS occurrence?
 *
 * A stored occurrence key is proof. A stored raw EntryID is proof only for a
 * single appointment, where the EntryID IS the item identity. For a recurring
 * occurrence it is a legacy SERIES-level link: it cannot say which occurrence it
 * was created from, so it blocks a write instead of being counted as "already
 * there" or ignored. Both directions are silent-corruption bugs.
 */
export function matchMeetingToExistingEvent(
  source: OutlookOccurrenceSource,
  eventsByProviderId: ReadonlyMap<string, string>,
): CalendarEventIdentityMatch {
  const identity = outlookOccurrenceIdentity(source);

  if (identity.kind === 'master') {
    return { kind: 'series_master', reason: identity.reason };
  }
  if (!identity.verified) {
    return { kind: 'unverified', reason: identity.reason };
  }

  const exact = eventsByProviderId.get(identity.occurrenceKey);
  if (exact) return { kind: 'occurrence', eventId: exact };

  // A single appointment's occurrence key IS its raw EntryID, so this branch can
  // only matter for a recurring occurrence.
  const rawEntryId = trimmed(source.entryId);
  const legacy = rawEntryId ? eventsByProviderId.get(rawEntryId) : undefined;
  if (legacy) return { kind: 'legacy_series', eventId: legacy };

  return { kind: 'none' };
}
