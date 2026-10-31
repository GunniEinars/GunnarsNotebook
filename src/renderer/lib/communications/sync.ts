/**
 * Ingestion — external communication in, one durable row per real message, and
 * a cursor that is only ever advanced past mail that has PROVABLY been covered.
 *
 * The exactly-once boundary is the DATABASE (`communications`, UNIQUE on
 * `provider + externalId`), not this module: a restart, a re-poll over an
 * overlapping window, a catch-up after the app was closed for a week and a
 * duplicate provider event all collapse onto one row. This module's job is to
 * feed that boundary the right identity and to keep the cursor honest.
 *
 * ── THE CURSOR INVARIANT (load-bearing, see AUTONOMOUS_CATCH_UP tests) ───────
 *
 *   `lastInboxSyncAt` means: every message in the window at or before this
 *   boundary that the source promised to expose has been ingested, or has been
 *   explicitly accounted for as unreadable.
 *
 *   It NEVER advances because a batch cap was reached. A paged read that hits
 *   the reader's per-call limit returns `truncated: true` plus a continuation
 *   cursor; the catch-up persists that cursor, keeps the safe cursor where it
 *   was, and resumes next cycle. Only a batch that reports `complete: true`
 *   (the reader reached the window floor with no remainder) allows the safe
 *   cursor to move - and it moves to the window's fixed upper bound, never to
 *   `Date.now()` (mail arriving during the catch-up belongs to the next window).
 *
 *   A failed read, a failed row write, an incomplete enumeration or a per-cycle
 *   ceiling all leave the cursor put and record `inboxCatchUp`/lastCatchUpIncomplete
 *   so the next cycle resumes from exactly where this one stopped.
 *
 * ── WHY A PERSISTED CURSOR, WHEN DEDUP MAKES OVERLAP HARMLESS ────────────────
 *
 * The Outlook read is a COM call against a mailbox that can hold tens of
 * thousands of items, and the reader walks items newest-first to the window
 * floor. Asking for a huge window every thirty minutes is not wrong, it is just
 * wasteful — and the cursor is also the only way to answer "did the app catch up
 * after being closed" without guessing. It is a CACHE of coverage, not a record:
 * losing it costs a wider re-read (bounded to a recent window) and produces no
 * duplicates, so it lives in `app_state` rather than getting a table of its own.
 *
 * ── OVERLAP IS DELIBERATE ────────────────────────────────────────────────────
 *
 * Every window starts `CURSOR_OVERLAP_MS` before the safe cursor, so a message
 * that arrived during the previous read cannot fall into the crack between two
 * windows. Duplicate fetches are absorbed by the unique index; silently missing
 * a message is not recoverable.
 */

import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { appError, appLog, appWarn } from '../../store/useLogStore';
import type { InboxMessage } from '../inboxWatcher';
import type { CalendarMeeting } from '../calendarWatcher';
import { occurrenceKeyForMeeting } from '../calendarOccurrenceIdentity';
import type { Communication } from './types';

/** `app_state` key holding the sync cursor. Not a record, so not in a table. */
export const SYNC_STATE_KEY = 'communication_sync_state';

const HOUR_MS = 3_600_000;

/**
 * The window is never narrower than this: a message that arrived moments before a
 * poll would otherwise fall between two windows. Overlap costs nothing — the
 * unique index absorbs it.
 */
export const MIN_LOOKBACK_HOURS = 2;

/**
 * How far before the safe cursor every window starts. A message whose
 * `ReceivedTime` equals the cursor instant must be re-read rather than assumed.
 */
export const CURSOR_OVERLAP_MS = 5 * 60_000;

/**
 * Per-cycle ceilings. They bound the WORK a single tick does, never the
 * COVERAGE: reaching one leaves the continuation pending and the safe cursor
 * put, and the next tick resumes. 4 batches x 40 = up to 160 messages a cycle.
 */
export const MAX_CATCHUP_BATCHES_PER_CYCLE = 4;
export const MAX_CATCHUP_RECORDS_PER_CYCLE = 240;

/** The reader's per-call page size. Mirrors `pollInbox`'s `maxItems`. */
export const INBOX_PAGE_SIZE = 40;

/** A calendar page is larger: meetings in a fortnight are far fewer than mail. */
export const CALENDAR_PAGE_SIZE = 50;

/** Batches per calendar poll. The forward window is re-read each poll, so a
 *  ceiling here delays coverage to the next poll rather than losing anything. */
export const MAX_CALENDAR_BATCHES_PER_POLL = 4;

export interface InboxCatchUpState {
  /** When this catch-up chain started (telemetry). */
  startedAt: number;
  /** Fixed upper bound of the window — the boundary the safe cursor reaches on completion. */
  targetEndMs: number;
  /** Fixed lower bound of the window (safe cursor minus overlap, or the first-sync floor). */
  lowerBoundMs: number;
  /** Continuation: strictly older than this (time, entryId) in the reader's total order. */
  cursorTimeMs: number;
  cursorEntryId: string;
  /** Batches and records consumed by this chain across every cycle so far. */
  batches: number;
  fetched: number;
}

export interface InboxIncompleteRecord {
  at: number;
  reason: string;
  batches: number;
  fetched: number;
}

export interface CommunicationSyncState {
  lastInboxSyncAt: number;
  lastCalendarSyncAt: number;
  /** How many messages the last inbox read returned, for the diagnostics line. */
  lastInboxScanned: number;
  lastCalendarScanned: number;
  /** Present while a paged catch-up has a pending continuation. */
  inboxCatchUp: InboxCatchUpState | null;
  /** The last time a catch-up could not finish, and why. Durable and surfaced. */
  lastCatchUpIncomplete: InboxIncompleteRecord | null;
  /**
   * FRESHNESS — when the provider was last ASKED, whether it answered, and why
   * not. This is what lets Atlas say "I read the mailbox 7 minutes ago" or "I
   * haven't been able to read Outlook since 08:14" from recorded state rather
   * than inferring it. The sync cursor above is a coverage boundary, not a
   * clock: with a catch-up pending it stays put for hours, so it can never
   * answer "how fresh is this".
   *
   * `lastInboxSyncAt`/`lastCalendarSyncAt` keep their existing meaning for
   * their existing readers; these are additive.
   */
  lastInboxAttemptAt: number;
  lastInboxOk: boolean;
  lastInboxReason: string;
  lastCalendarAttemptAt: number;
  lastCalendarOk: boolean;
  lastCalendarReason: string;
}

const EMPTY_STATE: CommunicationSyncState = {
  lastInboxSyncAt: 0,
  lastCalendarSyncAt: 0,
  lastInboxScanned: 0,
  lastCalendarScanned: 0,
  inboxCatchUp: null,
  lastCatchUpIncomplete: null,
  lastInboxAttemptAt: 0,
  lastInboxOk: false,
  lastInboxReason: '',
  lastCalendarAttemptAt: 0,
  lastCalendarOk: false,
  lastCalendarReason: '',
};

export async function loadSyncState(): Promise<CommunicationSyncState> {
  try {
    const raw = await tauriAdapter.invoke<string | null>('appState:get', { key: SYNC_STATE_KEY });
    if (!raw) return { ...EMPTY_STATE };
    const parsed = JSON.parse(raw);
    const catchUp = parsed?.inboxCatchUp;
    return {
      lastInboxSyncAt: Number(parsed?.lastInboxSyncAt) || 0,
      lastCalendarSyncAt: Number(parsed?.lastCalendarSyncAt) || 0,
      lastInboxScanned: Number(parsed?.lastInboxScanned) || 0,
      lastCalendarScanned: Number(parsed?.lastCalendarScanned) || 0,
      inboxCatchUp:
        catchUp && Number(catchUp.targetEndMs) > 0 && Number(catchUp.lowerBoundMs) > 0
          ? {
              startedAt: Number(catchUp.startedAt) || 0,
              targetEndMs: Number(catchUp.targetEndMs),
              lowerBoundMs: Number(catchUp.lowerBoundMs),
              cursorTimeMs: Number(catchUp.cursorTimeMs) || 0,
              cursorEntryId: String(catchUp.cursorEntryId ?? ''),
              batches: Number(catchUp.batches) || 0,
              fetched: Number(catchUp.fetched) || 0,
            }
          : null,
      lastCatchUpIncomplete:
        parsed?.lastCatchUpIncomplete && Number(parsed.lastCatchUpIncomplete.at) > 0
          ? {
              at: Number(parsed.lastCatchUpIncomplete.at),
              reason: String(parsed.lastCatchUpIncomplete.reason ?? ''),
              batches: Number(parsed.lastCatchUpIncomplete.batches) || 0,
              fetched: Number(parsed.lastCatchUpIncomplete.fetched) || 0,
            }
          : null,
      lastInboxAttemptAt: Number(parsed?.lastInboxAttemptAt) || 0,
      lastInboxOk: parsed?.lastInboxOk === true,
      lastInboxReason: String(parsed?.lastInboxReason ?? ''),
      lastCalendarAttemptAt: Number(parsed?.lastCalendarAttemptAt) || 0,
      lastCalendarOk: parsed?.lastCalendarOk === true,
      lastCalendarReason: String(parsed?.lastCalendarReason ?? ''),
    };
  } catch {
    // A missing or unreadable cursor is not an error: the next poll simply reads
    // a wider window, and the unique index keeps it idempotent.
    return { ...EMPTY_STATE };
  }
}

async function saveSyncState(state: CommunicationSyncState): Promise<void> {
  try {
    await tauriAdapter.invoke('appState:set', { key: SYNC_STATE_KEY, value: JSON.stringify(state) });
  } catch (e) {
    appError('[Communications]', 'Could not persist the sync cursor', { error: String(e) });
  }
}

/**
 * How far back a window reaches when there is NO usable cursor.
 *
 * A closed app is the interesting case and it is NOT handled here: when a safe
 * cursor exists the window floor is the cursor itself (minus the overlap),
 * because a gap is exactly the backlog the paged reader exists to cover, however
 * long it is. This only covers first-run / lost-cursor, where "read everything
 * in the mailbox" is not a promise a COM reader can keep honestly, so a recent
 * window is read and the cursor starts there.
 */
export function firstSyncLookbackHours(watcherLookbackHours: number | undefined): number {
  return Math.max(MIN_LOOKBACK_HOURS, Number(watcherLookbackHours) || MIN_LOOKBACK_HOURS);
}

/** The window floor for a catch-up that is starting now. */
export function catchUpFloorFor(
  lastSafeCursorMs: number,
  firstSyncHours: number,
  now: number = Date.now(),
): number {
  if (!lastSafeCursorMs || lastSafeCursorMs > now) {
    return now - Math.max(MIN_LOOKBACK_HOURS, firstSyncHours || MIN_LOOKBACK_HOURS) * HOUR_MS;
  }
  // Deliberately uncapped: the backlog is what the paged reader covers, across
  // as many bounded cycles as it takes. A cap here is how mail goes missing.
  return lastSafeCursorMs - CURSOR_OVERLAP_MS;
}

// ── The source contract ──────────────────────────────────────────────────────

/** One page request against the provider reader. */
export interface InboxBatchRequest {
  sinceMs: number;
  untilMs: number;
  maxItems: number;
  /** Continuation: return only what is strictly older than this (time, id) pair. */
  cursorTimeMs: number;
  cursorEntryId: string;
  /**
   * PROVIDER-SIDE SEARCH, when the caller is looking for something specific
   * rather than reading the window. Every word must appear (case-insensitive)
   * in the relevant fields. Omitted/empty for an ordinary read — and a reader
   * that does not implement it simply ignores it, since the filters are
   * conjunctive and an unknown field cannot make a match broader.
   */
  searchText?: string;
  fromText?: string;
  subjectText?: string;
  /** Bound on the reader's own enumeration, when a caller wants a tighter one. */
  maxScan?: number;
  /**
   * FOLDER SCOPE. Off by default: the Inbox alone is the cheap path, and an
   * ordinary window read must not pay for a wider walk. A caller that knows the
   * mail may have been filed (a deliberate search that found nothing) asks for
   * more. Deleted Items and Junk are unreachable whatever this says — the
   * reader starts at the Inbox, and those are its siblings, not its children.
   */
  includeSubfolders?: boolean;
  includeArchive?: boolean;
}

/**
 * One page from the provider reader.
 *
 * `complete` is the ONLY flag that may advance the safe cursor: it means the
 * reader reached the window floor with no remainder. `truncated` means a
 * continuation exists; `incomplete` means the reader's own safety bound stopped
 * the enumeration and the window could not be fully walked.
 */
export interface InboxBatchResult {
  ok: boolean;
  reason?: string;
  messages: InboxMessage[];
  scanned: number;
  truncated: boolean;
  incomplete: boolean;
  complete: boolean;
  cursorTimeMs: number;
  cursorEntryId: string;
  /**
   * The folders this read actually walked (v3.67.0). `['Inbox']` for an
   * ordinary poll; subfolders and archive only when a caller asked for them.
   * Reported so a search can say how far it looked — a coverage claim without
   * the folders behind it is the "50 recent emails" defect in another costume.
   */
  foldersWalked: string[];
}

export interface IngestResult {
  /** Provider records the read returned (including ones already known). */
  seen: number;
  /** Communications this call actually created. */
  created: number;
  /** Records whose provider content changed enough to re-arm the analysis. */
  refreshed: number;
  failed: number;
  /** Ids of the communications this call created — the analysis queue's input. */
  createdIds: string[];
}

const EMPTY_RESULT: IngestResult = { seen: 0, created: 0, refreshed: 0, failed: 0, createdIds: [] };

/** Split a provider recipient blob into name/email pairs, best-effort. */
function parsePeople(blob: string): Array<{ name: string; email: string }> {
  return String(blob ?? '')
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = /<([^>]+)>/.exec(part);
      if (match) return { name: part.replace(/<[^>]+>/, '').trim(), email: match[1].trim() };
      return part.includes('@') ? { name: '', email: part } : { name: part, email: '' };
    });
}

function upsertPayloadFromMessage(message: InboxMessage): Record<string, unknown> {
  const participants = [
    ...(message.senderEmail || message.senderName
      ? [{ name: message.senderName ?? '', email: message.senderEmail ?? '' }]
      : []),
    ...parsePeople((message as any).toRecipients ?? ''),
  ];
  return {
    provider: 'outlook',
    externalId: message.entryId,
    threadId: String((message as any).conversationId ?? ''),
    kind: 'email',
    subject: message.subject ?? '',
    bodyText: message.body ?? '',
    timestamp: message.receivedAt,
    senderName: message.senderName ?? '',
    senderEmail: message.senderEmail ?? '',
    participants,
    // Bounded provider detail for audit: never the full provider response, and
    // attachment NAMES only — the bytes are not fetched and must not be claimed.
    rawMetadata: {
      receivedText: message.receivedText ?? '',
      unread: !!message.unread,
      hasAttachments: !!message.hasAttachments,
      attachments: Array.isArray(message.attachments) ? message.attachments : [],
    },
  };
}

function upsertPayloadFromMeeting(meeting: CalendarMeeting): Record<string, unknown> {
  const attendees = parsePeople((meeting as any).requiredAttendees ?? '');
  const organizer = meeting.organizerName
    ? [{ name: meeting.organizerName, email: '' }]
    : [];
  return {
    provider: 'outlook',
    // DELIBERATE LEDGER LIMITATION (M2-B1): the communications ledger's
    // exactly-once key is `(provider, externalId)`, and for a recurring meeting
    // Outlook's EntryID is the SERIES id. The ledger therefore has ONE row per
    // series, not one per occurrence. Changing that key is a deliberate identity
    // contract change and is deferred; occurrence-level calendar identity lives
    // on the Dagatal event (`events.outlook_entry_id`), not here.
    externalId: meeting.entryId,
    // A recurring series shares one GlobalAppointmentID: that is the closest thing
    // a calendar has to a thread identity, and it is what lets later occurrences
    // inherit a confirmed project association.
    threadId: String((meeting as any).globalId ?? ''),
    kind: 'meeting',
    subject: meeting.subject ?? '',
    bodyText: meeting.body ?? '',
    timestamp: meeting.startAt,
    endTimestamp: meeting.endAt,
    senderName: meeting.organizerName ?? '',
    senderEmail: '',
    participants: [...organizer, ...attendees],
    rawMetadata: {
      startText: (meeting as any).startText ?? '',
      location: (meeting as any).location ?? '',
      isRecurring: !!(meeting as any).isRecurring,
      // Informational only. These do NOT participate in the ledger identity;
      // they are recorded so a future occurrence-aware ledger migration can see
      // what the reader knew at ingestion time. `null` means the provider did
      // not state it — never silently record an unknown state as "single".
      recurrenceState:
        typeof (meeting as any).recurrenceState === 'number' &&
        Number.isFinite((meeting as any).recurrenceState)
          ? (meeting as any).recurrenceState
          : null,
      originalStartAt: Number((meeting as any).originalStartAt) || 0,
      originalStartVerified: (meeting as any).originalStartVerified === true,
    },
  };
}

/**
 * Ingest one batch of provider records.
 *
 * Sequential on purpose: this runs inside the autonomous tick, and a burst of
 * parallel writes against one SQLite connection buys nothing and makes a partial
 * failure harder to describe honestly.
 */
async function ingestBatch(payloads: Array<Record<string, unknown>>): Promise<IngestResult> {
  const result: IngestResult = { ...EMPTY_RESULT, createdIds: [] };
  for (const payload of payloads) {
    result.seen += 1;
    try {
      const upsert = await ipc.communication.upsert(payload);
      if (!upsert?.record?.id) {
        result.failed += 1;
        continue;
      }
      if (upsert.created) {
        result.created += 1;
        result.createdIds.push(upsert.record.id);
      } else if (upsert.record.analysisState === 'pending' && upsert.record.analysisVersion === '') {
        // An already-known message whose provider content changed: the row was
        // re-armed for analysis. Counted, not logged as noise.
        result.refreshed += 1;
      }
    } catch (e) {
      result.failed += 1;
      appError('[Communications]', 'Could not record a communication', { error: String(e) });
    }
  }
  return result;
}

/**
 * Persist messages. Does NOT touch the cursor: coverage is the state machine's
 * decision, and a plain ingest has no idea what window it was part of.
 */
export async function ingestInboxMessages(messages: InboxMessage[]): Promise<IngestResult> {
  return messages.length ? ingestBatch(messages.map(upsertPayloadFromMessage)) : { ...EMPTY_RESULT };
}

export async function ingestCalendarMeetings(meetings: CalendarMeeting[]): Promise<IngestResult> {
  return meetings.length ? ingestBatch(meetings.map(upsertPayloadFromMeeting)) : { ...EMPTY_RESULT };
}

// ── The catch-up state machine ───────────────────────────────────────────────

export interface InboxSyncOptions {
  fetchBatch: (request: InboxBatchRequest) => Promise<InboxBatchResult>;
  ingest?: (messages: InboxMessage[]) => Promise<IngestResult>;
  now?: number;
  /** Window floor for a FIRST sync only (no usable cursor). */
  firstSyncLookbackHours?: number;
  maxBatches?: number;
  maxRecords?: number;
  maxItemsPerBatch?: number;
}

export interface InboxSyncOutcome {
  /** False only when the provider read failed outright. */
  ok: boolean;
  reason: string;
  /** Every distinct message fetched this cycle, across batches. */
  messages: InboxMessage[];
  seen: number;
  created: number;
  refreshed: number;
  failed: number;
  createdIds: string[];
  /** Batches in THIS cycle. */
  batches: number;
  /** Records in THIS cycle. */
  fetched: number;
  /** How long a gap this catch-up chain is covering (its fixed window width). */
  gapHours: number;
  catchUpStarted: boolean;
  catchUpComplete: boolean;
  /** There is a pending continuation for the next cycle. */
  catchUpIncomplete: boolean;
  catchUpReason: string;
  /** The last batch hit the provider page cap and had a continuation. */
  truncated: boolean;
  /** The provider reader could not enumerate the whole window (its own bound). */
  scanLimitHit: boolean;
  /** The safe cursor after this cycle. Unchanged unless coverage completed. */
  safeCursorMs: number;
  /** The safe cursor before this cycle. */
  previousSafeCursorMs: number;
}

/**
 * Outcome label written to the durable state and the log when a chain has a
 * pending continuation. It is not an error: it is work deliberately deferred to
 * the next cycle.
 */
export const CATCH_UP_INCOMPLETE = 'catch_up_incomplete';

export async function runInboxSync(options: InboxSyncOptions): Promise<InboxSyncOutcome> {
  const now = options.now ?? Date.now();
  const fetchBatch = options.fetchBatch;
  const ingest = options.ingest ?? ingestInboxMessages;
  const maxBatches = options.maxBatches ?? MAX_CATCHUP_BATCHES_PER_CYCLE;
  const maxRecords = options.maxRecords ?? MAX_CATCHUP_RECORDS_PER_CYCLE;
  const maxItems = options.maxItemsPerBatch ?? INBOX_PAGE_SIZE;

  const state = await loadSyncState();
  const previousSafeCursorMs = state.lastInboxSyncAt;
  const catchUpStarted = !state.inboxCatchUp;

  // Resume the pending continuation, or open a new window at the safe cursor.
  let catchUp: InboxCatchUpState =
    state.inboxCatchUp ?? {
      startedAt: now,
      targetEndMs: now,
      lowerBoundMs: catchUpFloorFor(
        previousSafeCursorMs,
        options.firstSyncLookbackHours ?? MIN_LOOKBACK_HOURS,
        now,
      ),
      cursorTimeMs: 0,
      cursorEntryId: '',
      batches: 0,
      fetched: 0,
    };
  const gapHours = Math.max(0, Math.round((catchUp.targetEndMs - catchUp.lowerBoundMs) / HOUR_MS));

  const messages: InboxMessage[] = [];
  const seenIds = new Set<string>();
  const createdIds: string[] = [];
  let seen = 0;
  let created = 0;
  let refreshed = 0;
  let failed = 0;
  let batches = 0;
  let fetched = 0;
  /** The LAST batch's continuation flag: true means a remainder was proven. */
  let truncated = false;
  let scanLimitHit = false;
  let complete = false;
  let providerFailed = false;
  let reason = '';

  // One pass per batch, plus one extra pass to record the ceiling reason. Every
  // pass either breaks or consumes a batch, so the loop is bounded by the
  // per-cycle ceiling rather than by a condition that is always true.
  for (let pass = 0; pass <= maxBatches; pass++) {
    if (batches >= maxBatches) {
      reason = `catch-up paused at the per-cycle batch ceiling (${maxBatches})`;
      break;
    }
    if (fetched >= maxRecords) {
      reason = `catch-up paused at the per-cycle record ceiling (${maxRecords})`;
      break;
    }

    const requested = {
      sinceMs: catchUp.lowerBoundMs,
      untilMs: catchUp.targetEndMs,
      maxItems,
      cursorTimeMs: catchUp.cursorTimeMs,
      cursorEntryId: catchUp.cursorEntryId,
    };

    let batch: InboxBatchResult;
    try {
      batch = await fetchBatch(requested);
    } catch (e) {
      // A provider error leaves everything where it was: the window and the
      // continuation are durable, so the next cycle retries the same batch.
      providerFailed = true;
      reason = `the provider read failed (${String(e)})`;
      break;
    }

    if (!batch?.ok) {
      providerFailed = true;
      reason = batch?.reason ? String(batch.reason) : 'the provider read failed';
      break;
    }

    batches += 1;
    catchUp.batches += 1;
    truncated = batch.truncated === true;

    const page = (batch.messages ?? []).filter((m) => m && m.entryId);
    if (page.length > 0) {
      fetched += page.length;
      catchUp.fetched += page.length;
      for (const message of page) {
        if (seenIds.has(message.entryId)) continue;
        seenIds.add(message.entryId);
        messages.push(message);
      }
      const ingestResult = await ingest(page);
      seen += ingestResult.seen;
      created += ingestResult.created;
      refreshed += ingestResult.refreshed;
      failed += ingestResult.failed;
      createdIds.push(...ingestResult.createdIds);
      if (ingestResult.failed > 0) {
        // A row that could not be persisted is a possible gap. Keep the cursor
        // put and retry the batch next cycle; already-written rows dedupe.
        reason = `${ingestResult.failed} message(s) could not be persisted`;
        break;
      }
    }

    if (batch.complete) {
      complete = true;
      break;
    }

    if (batch.incomplete) {
      scanLimitHit = true;
      reason = 'the provider reader could not enumerate the whole window';
      break;
    }

    if (page.length === 0) {
      // Neither complete nor a page: the reader reported a remainder it did not
      // deliver. Never guess past it.
      reason = 'the provider reported a remainder but returned no page';
      break;
    }

    if (!batch.truncated) {
      reason = 'the provider stopped without proving the window was covered';
      break;
    }

    const nextTime = Number(batch.cursorTimeMs) || 0;
    const nextId = String(batch.cursorEntryId ?? '');
    if (nextTime === catchUp.cursorTimeMs && nextId === catchUp.cursorEntryId) {
      // A continuation that does not advance would loop forever. The invariant
      // forbids treating it as coverage.
      reason = 'the continuation cursor did not advance';
      break;
    }
    catchUp = { ...catchUp, cursorTimeMs: nextTime, cursorEntryId: nextId };
  }

  let safeCursorMs = previousSafeCursorMs;
  let lastCatchUpIncomplete: InboxIncompleteRecord | null = state.lastCatchUpIncomplete;

  if (complete) {
    // The window [lowerBound, targetEnd] is proven covered. The safe cursor
    // moves to the window's UPPER BOUND — never to `now`, because mail that
    // arrived while this chain ran was deliberately excluded from the window
    // and belongs to the next one (whose overlap picks it up).
    safeCursorMs = catchUp.targetEndMs;
    lastCatchUpIncomplete = null;
  } else {
    lastCatchUpIncomplete = {
      at: now,
      reason: reason || CATCH_UP_INCOMPLETE,
      batches: catchUp.batches,
      fetched: catchUp.fetched,
    };
    // The state comment has always said "durable and surfaced"; the durable half
    // was true and the surfaced half was not — nothing in the UI reads the flag,
    // so a persistent mail-coverage gap was invisible outside this file. It now
    // reaches the in-app log with its reason, which is where the user is told
    // about every other background failure.
    appError('[Communications]', 'Mail catch-up did not finish; it will resume', {
      reason: lastCatchUpIncomplete.reason,
      batches: lastCatchUpIncomplete.batches,
      fetched: lastCatchUpIncomplete.fetched,
    });
  }

  await saveSyncState({
    ...state,
    lastInboxSyncAt: safeCursorMs,
    lastInboxScanned: fetched,
    inboxCatchUp: complete ? null : catchUp,
    lastCatchUpIncomplete,
    // Freshness is recorded even when the read FAILED: "I could not read
    // Outlook" is exactly the fact the assistant must be able to state, and a
    // stale cursor must never be presented as a fresh read.
    lastInboxAttemptAt: now,
    lastInboxOk: !providerFailed,
    lastInboxReason: providerFailed ? reason : '',
  });

  // Operational telemetry — no message content, no Activity rows for polling.
  if (catchUpStarted || !complete || created > 0 || failed > 0) {
    appLog('[Communications]', complete ? 'Inbox catch-up complete' : 'Inbox catch-up incomplete', {
      gapHours,
      batches,
      fetched,
      created,
      refreshed,
      failed,
      truncated,
      scanLimitHit,
      cursorAdvanced: safeCursorMs !== previousSafeCursorMs,
      continuationPending: !complete,
      reason: complete ? undefined : reason,
    });
  }
  if (!complete && scanLimitHit) {
    appWarn('[Communications]', 'Inbox reader could not enumerate the window', {
      gapHours,
      batches: catchUp.batches,
      fetched: catchUp.fetched,
    });
  }

  return {
    ok: !providerFailed,
    reason,
    messages,
    seen,
    created,
    refreshed,
    failed,
    createdIds,
    batches,
    fetched,
    gapHours,
    catchUpStarted,
    catchUpComplete: complete,
    catchUpIncomplete: !complete,
    catchUpReason: complete ? '' : reason,
    truncated,
    scanLimitHit,
    safeCursorMs,
    previousSafeCursorMs,
  };
}

// ── Calendar ─────────────────────────────────────────────────────────────────

export interface CalendarBatchRequest {
  daysAhead: number;
  maxItems: number;
  cursorStartMs: number;
  /**
   * Third component of the reader's total order. A recurring occurrence can share
   * both its current start AND its series EntryID with a sibling; the ORIGINAL
   * occurrence start is what separates them at a page boundary.
   */
  cursorOccurrenceStartMs?: number;
  cursorEntryId: string;
  /**
   * EXPLICIT BOUNDED INTERVAL, when the caller asked for one (chat's calendar
   * sense: "yesterday", "today so far", an explicit range). Both bounds are
   * epoch ms; 0/undefined means the forward `daysAhead` window the autonomous
   * watcher uses, unchanged. The renderer resolves relative phrases to these
   * bounds deterministically — the provider script never interprets a date.
   */
  windowStartMs?: number;
  windowEndMs?: number;
}

export interface CalendarBatchResult {
  ok: boolean;
  reason?: string;
  meetings: CalendarMeeting[];
  scanned: number;
  truncated: boolean;
  incomplete: boolean;
  /** Why the reader could not enumerate the whole window, when it could not. */
  incompleteReason?: string;
  complete: boolean;
  cursorStartMs: number;
  cursorOccurrenceStartMs?: number;
  cursorEntryId: string;
}

export interface CalendarSyncOptions {
  fetchBatch: (request: CalendarBatchRequest) => Promise<CalendarBatchResult>;
  ingest?: (meetings: CalendarMeeting[]) => Promise<IngestResult>;
  now?: number;
  daysAhead?: number;
  maxBatches?: number;
  maxItemsPerBatch?: number;
  /**
   * An explicit bounded interval instead of the forward window. Used by the
   * chat-facing calendar sense ("today", "yesterday", an explicit range). The
   * autonomous watcher never passes this, so its behaviour is unchanged.
   */
  window?: { startMs: number; endMs: number };
}

export interface CalendarSyncOutcome {
  ok: boolean;
  reason: string;
  meetings: CalendarMeeting[];
  seen: number;
  created: number;
  refreshed: number;
  failed: number;
  createdIds: string[];
  batches: number;
  complete: boolean;
  truncated: boolean;
}

/**
 * Read the whole forward window, a page at a time.
 *
 * There is deliberately NO persisted calendar cursor: the window starts at
 * "now" on every poll, so a truncated read is retried by the next poll rather
 * than skipped. Paging within one poll is what makes "many meetings, one start
 * time" safe — a single capped read would return the same page forever.
 */
export async function runCalendarSync(options: CalendarSyncOptions): Promise<CalendarSyncOutcome> {
  const daysAhead = options.daysAhead ?? 14;
  const maxBatches = options.maxBatches ?? MAX_CALENDAR_BATCHES_PER_POLL;
  const maxItems = options.maxItemsPerBatch ?? CALENDAR_PAGE_SIZE;
  const ingest = options.ingest ?? ingestCalendarMeetings;

  const meetings: CalendarMeeting[] = [];
  /**
   * Keys are provider OCCURRENCE identities, not EntryIDs. Three occurrences of
   * one series share an EntryID; using it here would drop two of them before
   * either the watcher or the calendar diff could see them.
   */
  const seenIds = new Set<string>();
  /**
   * The communications ledger stays SERIES-level: at most one representative
   * per EntryID per poll, even when several occurrences of that series appear
   * on different pages. This preserves the existing identity contract exactly.
   */
  const ledgerSeriesSeen = new Set<string>();
  const createdIds: string[] = [];
  let seen = 0;
  let created = 0;
  let refreshed = 0;
  let failed = 0;
  let batches = 0;
  let cursorStartMs = 0;
  let cursorOccurrenceStartMs = 0;
  let cursorEntryId = '';
  let complete = false;
  let truncated = false;
  let providerFailed = false;
  let reason = '';

  while (batches < maxBatches) {
    let batch: CalendarBatchResult;
    try {
      batch = await options.fetchBatch({
        daysAhead,
        maxItems,
        cursorStartMs,
        cursorOccurrenceStartMs,
        cursorEntryId,
        windowStartMs: options.window?.startMs,
        windowEndMs: options.window?.endMs,
      });
    } catch (e) {
      providerFailed = true;
      reason = `the calendar read failed (${String(e)})`;
      break;
    }
    if (!batch?.ok) {
      providerFailed = true;
      reason = batch?.reason ? String(batch.reason) : 'the calendar read failed';
      break;
    }
    batches += 1;

    const page = (batch.meetings ?? []).filter((m) => m && m.entryId);
    if (page.length > 0) {
      for (const meeting of page) {
        // Occurrence identity, with a deterministic intra-poll fallback ONLY for
        // an unverified row so it cannot appear twice in one page chain. The
        // fallback is never written to Dagatal and never used for dedup there.
        const key =
          occurrenceKeyForMeeting(meeting) ||
          `unverified:${meeting.entryId}:${Number(meeting.startAt) || 0}`;
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        meetings.push(meeting);
      }
      // The communications ledger is SERIES-level (see `upsertPayloadFromMeeting`).
      // It keeps one representative per EntryID, while `meetings` above retains
      // every occurrence for the calendar consumer. This preserves the existing
      // ledger identity instead of silently redefining it.
      const forLedger = page.filter((meeting) => {
        const id = String(meeting.entryId ?? '').trim();
        if (!id || ledgerSeriesSeen.has(id)) return false;
        ledgerSeriesSeen.add(id);
        return true;
      });
      const ingestResult = await ingest(forLedger);
      // `seen` is provider records READ, not rows written: the ledger collapsing
      // a series must not make the reader look like it returned one occurrence.
      seen += page.length;
      created += ingestResult.created;
      refreshed += ingestResult.refreshed;
      failed += ingestResult.failed;
      createdIds.push(...ingestResult.createdIds);
    }

    if (batch.complete) {
      complete = true;
      break;
    }
    truncated = true;
    if (batch.incomplete) {
      reason =
        String(batch.incompleteReason ?? '').trim() ||
        'the calendar reader could not enumerate the whole window';
      break;
    }
    if (page.length === 0 || !batch.truncated) {
      reason = 'the calendar reader stopped without proving the window was covered';
      break;
    }
    const nextStart = Number(batch.cursorStartMs) || 0;
    const nextOccurrenceStart = Number(batch.cursorOccurrenceStartMs) || 0;
    const nextId = String(batch.cursorEntryId ?? '');
    if (
      nextStart === cursorStartMs &&
      nextOccurrenceStart === cursorOccurrenceStartMs &&
      nextId === cursorEntryId
    ) {
      reason = 'the calendar continuation cursor did not advance';
      break;
    }
    cursorStartMs = nextStart;
    cursorOccurrenceStartMs = nextOccurrenceStart;
    cursorEntryId = nextId;
  }

  if (!complete && batches >= maxBatches && !reason) {
    reason = `calendar catch-up paused at the per-poll batch ceiling (${maxBatches})`;
  }

  // Diagnostic only: the calendar window has no advancing cursor to protect.
  const state = await loadSyncState();
  const readAt = options.now ?? Date.now();
  await saveSyncState({
    ...state,
    lastCalendarSyncAt: readAt,
    lastCalendarScanned: seen,
    lastCalendarAttemptAt: readAt,
    lastCalendarOk: !providerFailed,
    lastCalendarReason: providerFailed ? reason : '',
  });

  if (batches > 1 || !complete || created > 0) {
    appLog('[Communications]', complete ? 'Calendar window read' : 'Calendar window read incomplete', {
      batches,
      seen,
      created,
      complete,
      reason: complete ? undefined : reason,
    });
  }

  return {
    ok: !providerFailed,
    reason,
    meetings,
    seen,
    created,
    refreshed,
    failed,
    createdIds,
    batches,
    complete,
    truncated,
  };
}

/** Communications this project already has on record, newest first. */
export async function listProjectCommunications(projectId: string, limit = 50): Promise<Communication[]> {
  try {
    return (await ipc.communication.list(projectId, undefined, undefined, undefined, limit)) ?? [];
  } catch (e) {
    appError('[Communications]', 'Could not list project communications', { projectId, error: String(e) });
    return [];
  }
}
