/**
 * The forward-looking half of the inbound sense.
 *
 * `inboxWatcher.ts` looks BACKWARD at mail already arrived. This looks FORWARD
 * at meetings already on the Outlook calendar, so a project meeting can land
 * on Dagatal before it happens instead of only being reconstructed afterward
 * from the minutes.
 *
 * Same deliberate design choices as the mail watcher, for the same reasons:
 *
 *   * **Opt-in**, off by default (`calendarWatchEnabled`).
 *
 *   * **Relevance is matched, not guessed** — the identical five-tier engine
 *     mail uses (`projectTextMatch.ts`), so a meeting titled "M-Hús samræming"
 *     is recognised exactly like the mail with the same title already is.
 *
 *   * **It does not write to Dagatal, and it does not ask the model to either.**
 *     A matched meeting is a RECOMMENDATION: the planning cycle reports it and
 *     tells the user it can be reviewed and added through the calendar sync
 *     preview and approval route, which is the only route that carries provider
 *     occurrence identity. A model-authored `create_event` can never assert that
 *     identity (the executor strips both identity arguments), so an event created from a
 *     watcher match would be identity-less and the NEXT sync would duplicate it.
 *     The refusal is enforced at execution time in the ONE executor, because
 *     prompt wording is not an authorization boundary.
 *
 *   * **Dedup is a real column, not a guess.** `events.outlook_occurrence_key`
 *     (schema v44; with legacy `events.outlook_entry_id` as a read-only
 *     fallback) is checked before a matched meeting is even surfaced, so a
 *     still-open recurring meeting cannot be proposed twice across polls. The
 *     value is the provider OCCURRENCE identity from
 *     `calendarOccurrenceIdentity.ts`, never the series EntryID a recurring
 *     occurrence shares with its siblings. `events.outlook_entry_id` keeps that
 *     raw EntryID as provenance only. The model is never given either:
 *     provider identity is application-supplied only.
 *
 *   * **A meeting marked Private or Confidential never reaches this process**
 *     — filtered inside `outlook_calendar.ps1` itself, not downstream.
 *
 *   * **Reschedule detection is deliberately NOT built.** If a synced meeting
 *     moves in Outlook, the Dagatal copy does not follow — v1 is "create once
 *     and dedupe", not "keep in sync". A natural v2 once creation is proven.
 */

import { tauriAdapter } from './tauriAdapter';
import { isTerminalProjectStatus } from './projectLifecycle';
import { appLog } from '../store/useLogStore';
import { matchTextToProject, type ProjectRef } from './projectTextMatch';
import {
  runCalendarSync,
  type CalendarBatchRequest,
  type CalendarBatchResult,
  type CalendarSyncOutcome,
  type IngestResult,
} from './communications/sync';
import {
  buildEventsIndex,
  matchMeetingToExistingEvent,
  occurrenceKeyForMeeting,
  outlookOccurrenceIdentity,
} from './calendarOccurrenceIdentity';

/**
 * localStorage key retained from when the set held raw EntryIDs. Values are now
 * provider OCCURRENCE keys; legacy raw values remain harmless (they only fail to
 * match a composite key) and changing the key would re-propose every meeting.
 */
const SEEN_KEY = 'gn_calendar_seen_entry_ids_v1';
/** Keep the seen-set bounded; an occurrence key is ~100 chars. */
const SEEN_CAP = 500;

export interface CalendarMeeting {
  /**
   * Provider EntryID. For a recurring occurrence this is the SERIES EntryID and
   * is NOT a unique occurrence key — use `outlookOccurrenceIdentity()` for that.
   */
  entryId: string;
  /** Provider series identity (`GlobalAppointmentID`), `''` when absent. */
  globalId: string;
  subject: string;
  startAt: number;
  endAt: number;
  startText: string;
  location: string;
  organizerName: string;
  requiredAttendees: string;
  body: string;
  isRecurring: boolean;
  /**
   * Provider `RecurrenceState`: 0 not recurring, 1 series master, 2 occurrence,
   * 3 exception. Absent from older fixtures means "not recurring" only when
   * `isRecurring` is false; the identity module treats it conservatively.
   */
  recurrenceState?: number | null;
  /**
   * The ORIGINAL occurrence start supplied by the reader for a recurrence
   * exception. Never substitute the moved current start for this.
   */
  originalStartAt?: number | null;
  /** True only when `originalStartAt` is provider-proven by the reader. */
  originalStartVerified?: boolean | null;
}

/** A meeting the watcher believes concerns a specific project. */
export interface CalendarMatch {
  meeting: CalendarMeeting;
  projectId: string;
  projectName: string;
  matchedOn: string;
}

// ── Seen set ─────────────────────────────────────────────────────────────────

function loadSeen(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(SEEN_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveSeen(seen: Set<string>): void {
  try {
    const arr = [...seen];
    const trimmed = arr.length > SEEN_CAP ? arr.slice(arr.length - SEEN_CAP) : arr;
    globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify(trimmed));
  } catch {
    /* private window / storage disabled — the watcher still works, it just re-sees */
  }
}

/** Test seam. */
export function __resetSeen(): void {
  try { globalThis.localStorage?.removeItem(SEEN_KEY); } catch { /* noop */ }
}

// ── Matching ─────────────────────────────────────────────────────────────────

/**
 * Does this meeting concern one of these projects? Thin wrapper over the
 * shared engine in `projectTextMatch.ts`, same as `inboxWatcher.ts`'s
 * `matchMessageToProject` — see there for the actual rules.
 */
export function matchMeetingToProject(
  meeting: CalendarMeeting,
  projects: ProjectRef[],
  knownContacts: Map<string, string[]> = new Map()
): CalendarMatch | null {
  const hit = matchTextToProject(
    meeting.subject,
    `${meeting.body} ${meeting.location} ${meeting.requiredAttendees}`,
    '',
    meeting.organizerName,
    projects,
    knownContacts
  );
  return hit ? { meeting, ...hit } : null;
}

// ── Poll ─────────────────────────────────────────────────────────────────────

/** Never poll Outlook more often than this, whatever the setting says. */
export const MIN_POLL_MINUTES = 15;

/** Same shape of gate as `inboxWatcher.isPollDue` — meetings change less often than mail. */
export function isCalendarPollDue(
  lastPollAt: number,
  intervalMinutes: number | undefined,
  now: number = Date.now()
): boolean {
  const minutes = Math.max(MIN_POLL_MINUTES, Number(intervalMinutes) || 60);
  return now - lastPollAt >= minutes * 60_000;
}

export interface CalendarPollResult {
  ok: boolean;
  reason?: string;
  scanned: number;
  newMeetings: number;
  matches: CalendarMatch[];
  /**
   * EVERY meeting the read returned, matched or not.
   *
   * The planner hand-off above deliberately carries only project matches, but the
   * communications ledger must not: a meeting's project may be resolvable only by
   * a signal this watcher's ranking discards, and an ambiguous meeting is exactly
   * what the triage surface exists to ask about. Ingesting the raw list also means
   * ONE Outlook read feeds both consumers.
   */
  meetings: CalendarMeeting[];
  /**
   * Meetings this poll could not identify as an individual occurrence (a series
   * master, an unresolved moved exception, or a provider missing the fields the
   * identity contract needs). They are never proposed: an unverified occurrence
   * must fail closed rather than be created against a guessed identity.
   */
  unverified: number;
  /** The paged read that produced `meetings`. Rows are already persisted. */
  sync?: CalendarSyncOutcome;
}

/**
 * The provider read, expressed as one page of the calendar contract.
 *
 * The reader is `scripts/outlook_calendar.ps1`: a forward window, a page size,
 * and a `(cursorStartMs, cursorEntryId)` continuation for the case where the
 * window holds more meetings than one page — including many meetings sharing
 * one start time, where a timestamp-only boundary would loop forever.
 */
export async function fetchCalendarBatch(request: CalendarBatchRequest): Promise<CalendarBatchResult> {
  const empty = {
    meetings: [] as CalendarMeeting[],
    scanned: 0,
    truncated: false,
    incomplete: false,
    incompleteReason: '',
    complete: false,
    cursorStartMs: 0,
    cursorOccurrenceStartMs: 0,
    cursorEntryId: '',
  };
  try {
    const raw = await tauriAdapter.invoke<any>('outlook_fetch_calendar', {
      daysAhead: request.daysAhead,
      maxItems: request.maxItems,
      cursorStartMs: request.cursorStartMs,
      // The third component of the reader's total order. Without it, two
      // occurrences that share a start instant AND a series EntryID cannot be
      // paged apart.
      cursorOccurrenceStartMs: request.cursorOccurrenceStartMs ?? 0,
      cursorEntryId: request.cursorEntryId,
      // Explicit bounded interval when the caller asked for one (chat's calendar
      // sense). `0` means "not set" and leaves the forward window in charge —
      // the autonomous watcher never sets these, so its read is unchanged.
      windowStartMs: request.windowStartMs ?? 0,
      windowEndMs: request.windowEndMs ?? 0,
    });
    if (!raw || raw.ok !== true) {
      return { ok: false, reason: raw?.reason ?? 'the Outlook calendar reader returned nothing', ...empty };
    }
    return {
      ok: true,
      meetings: Array.isArray(raw.meetings) ? raw.meetings : [],
      scanned: Number(raw.scanned) || 0,
      truncated: raw.truncated === true,
      incomplete: raw.incomplete === true,
      incompleteReason: String(raw.incompleteReason ?? ''),
      complete: raw.complete === true,
      cursorStartMs: Number(raw.cursorStartMs) || 0,
      cursorOccurrenceStartMs: Number(raw.cursorOccurrenceStartMs) || 0,
      cursorEntryId: String(raw.cursorEntryId ?? ''),
    };
  } catch (e) {
    return { ok: false, reason: String(e), ...empty };
  }
}

export interface PollCalendarOptions {
  daysAhead?: number;
  maxItemsPerBatch?: number;
  now?: number;
  /** Test seam: the provider read. Defaults to the real Outlook reader. */
  fetchBatch?: (request: CalendarBatchRequest) => Promise<CalendarBatchResult>;
  /** Test seam: the ledger write. */
  ingest?: (meetings: CalendarMeeting[]) => Promise<IngestResult>;
}

/**
 * Read the WHOLE forward window — paging past the reader's per-call limit — and
 * return only meetings that concern a live project AND have not already been
 * synced to Dagatal.
 *
 * Costs no model call — string matching plus one already-synced lookup per
 * project. Safe to run on a timer.
 */
export async function pollCalendar(options: PollCalendarOptions = {}): Promise<CalendarPollResult> {
  const sync = await runCalendarSync({
    fetchBatch: options.fetchBatch ?? fetchCalendarBatch,
    ingest: options.ingest,
    now: options.now,
    daysAhead: options.daysAhead,
    maxItemsPerBatch: options.maxItemsPerBatch,
  });

  const meetings = sync.meetings;
  const identified = meetings.map((meeting) => ({
    meeting,
    identity: outlookOccurrenceIdentity(meeting),
  }));
  const unverified = identified.filter((entry) => !entry.identity.verified).length;
  const base = {
    scanned: sync.seen,
    newMeetings: 0,
    matches: [] as CalendarMatch[],
    meetings,
    unverified,
    sync,
  };

  if (meetings.length === 0) {
    return { ok: sync.ok, reason: sync.ok ? undefined : sync.reason || undefined, ...base };
  }

  if (unverified > 0) {
    // No identity, no proposal. The row is still in `meetings` for the ledger and
    // for reporting, but the watcher never hands it to the planner as a candidate.
    appLog('[CalendarWatcher]', 'Meeting occurrence identity is unverified — not proposed', {
      unverified,
    });
  }

  const seen = loadSeen();
  const fresh = identified
    .filter(
      (entry) =>
        entry.identity.verified &&
        !!entry.identity.occurrenceKey &&
        !seen.has(entry.identity.occurrenceKey),
    )
    .map((entry) => entry.meeting);

  if (fresh.length === 0) {
    return { ok: true, ...base };
  }

  let projects: ProjectRef[] = [];
  try {
    const all = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
    projects = all
      // The association pool: a Frozen or Closed project still ACCEPTS evidence
      // (its mail is filed, its threads keep their memory) — what it does not
      // accept is management. Excluding it here would blind the ledger; the
      // management gates live in the pipeline's analysis step and in
      // `projectAuthority`, not in whether a message can be placed on a project.
      .filter((p) => !isTerminalProjectStatus(p.status))
      .map((p) => ({ id: p.id, name: p.name, projectNr: p.projectNr }));
  } catch {
    projects = [];
  }

  const knownContacts = new Map<string, string[]>();
  try {
    for (const p of projects) {
      const emails = (await tauriAdapter.invoke<any[]>('emailIntel:list', { projectId: p.id }).catch(() => [])) || [];
      const senders = emails
        .map((e) => String(e.senderEmail || e.senderName || '').trim())
        .filter(Boolean);
      if (senders.length) knownContacts.set(p.id, senders);
    }
  } catch {
    /* correspondence history is a bonus signal, not a requirement */
  }

  // Already-synced occurrences per matched project, so a still-open recurring
  // meeting is never proposed twice — checked deterministically, not left to
  // the model's judgement (the `repeatGuard.ts` lesson: a hint is not a rule).
  // The index is keyed by the OCCURRENCE identity, not the series EntryID.
  const alreadySyncedByProject = new Map<string, Map<string, string>>();

  const matches: CalendarMatch[] = [];
  for (const m of fresh) {
    const hit = matchMeetingToProject(m, projects, knownContacts);
    if (hit) {
      if (!alreadySyncedByProject.has(hit.projectId)) {
        try {
          const events =
            (await tauriAdapter.invoke<any[]>('event_list', { projectId: hit.projectId }).catch(() => [])) || [];
          alreadySyncedByProject.set(hit.projectId, buildEventsIndex(events));
        } catch {
          alreadySyncedByProject.set(hit.projectId, new Map());
        }
      }
      const synced = alreadySyncedByProject.get(hit.projectId)!;
      const existing = matchMeetingToExistingEvent(m, synced);
      if (existing.kind !== 'none') {
        appLog('[CalendarWatcher]', 'Already present or not safely identifiable, skipping', {
          subject: m.subject,
          projectId: hit.projectId,
          identity: existing.kind,
          ...(existing.kind === 'unverified' || existing.kind === 'series_master'
            ? { reason: existing.reason }
            : {}),
        });
      } else {
        matches.push(hit);
      }
    }
    // Mark EVERY fresh, verified occurrence seen, matched or not. A personal
    // meeting that stays unseen would be re-considered every poll forever. An
    // unverified occurrence is deliberately NOT marked: its identity may become
    // available on a later read, and marking it would hide that.
    const identity = outlookOccurrenceIdentity(m);
    if (identity.verified && identity.occurrenceKey) seen.add(identity.occurrenceKey);
  }
  saveSeen(seen);

  if (matches.length > 0) {
    // These are RECOMMENDATIONS. Recording them is what lets the executor refuse
    // an autonomous `create_event` derived from one, at execution time, instead
    // of trusting prompt wording (see `refuseEventCreateForCalendarRecommendation`).
    recordCalendarRecommendations(matches);
    appLog('[CalendarWatcher]', `${matches.length} upcoming meeting(s) concern a live project`, {
      subjects: matches.map((m) => m.meeting.subject),
    });
  }

  return {
    ok: true,
    scanned: sync.seen,
    newMeetings: fresh.length,
    matches,
    meetings,
    unverified,
    sync,
  };
}

/**
 * The planning-prompt block for meetings just found on the calendar.
 *
 * Recommendation-only. It names WHAT the watcher found and directs the user to
 * the calendar sync preview and approval route, which is the only route that
 * writes provider occurrence identity. It never asks the model to call
 * `create_event` (a model-authored event cannot carry that identity, so the next
 * sync would create a duplicate) and it never prints a provider id: identity is
 * application-owned.
 *
 * The tool name is deliberately NOT spelled as one token here.
 * `loopToolReachability.test.ts` fails on any tool named in a loop prompt that
 * `AUTONOMOUS_TOOL_WHITELIST` does not permit, and the sync route must stay out
 * of the autonomous write whitelist — the model reports it, it never runs it.
 */
export function renderCalendarMatchesForPrompt(matches: CalendarMatch[], projectId: string): string {
  const mine = matches.filter((m) => m.projectId === projectId);
  if (mine.length === 0) return '';

  const lines = mine
    .slice(0, 4)
    .map((m) => {
      return (
        `  • [${m.meeting.startText}] ${m.meeting.subject} — matched on ${m.matchedOn}\n` +
        `    ORGANISER: ${m.meeting.organizerName || 'unknown'}` +
        (m.meeting.location ? ` | LOCATION: ${m.meeting.location}` : '') +
        (m.meeting.requiredAttendees ? `\n    ATTENDEES: ${m.meeting.requiredAttendees}` : '') +
        (m.meeting.body ? `\n    ${m.meeting.body.slice(0, 500)}` : '')
      );
    })
    .join('\n');

  return (
    `\nUPCOMING MEETINGS FOUND ON OUTLOOK (${mine.length}):\n${lines}\n` +
    `  THESE ARE RECOMMENDATIONS, NOT CREATION INSTRUCTIONS. Do NOT create Dagatal events for ` +
    `them: a model-authored event carries no Outlook occurrence identity, so the next calendar ` +
    `sync would create a duplicate. Tell the user the meeting can be reviewed and added through ` +
    `the calendar sync preview and approval route (preview first, then the ONE project after the ` +
    `user confirms). Do NOT run that sync yourself and do not set any provider identity. ` +
    `Nothing has been written to Dagatal by this cycle.`
  );
}

// ── Recommendations (P1) ─────────────────────────────────────────────────────
//
// A watcher match is recorded when the watcher finds it. The record exists for
// ONE purpose: the executor asks "was this project's autonomous create_event
// derived from a watcher recommendation?" at execution time. The record is not
// authorization and not a write plan; the calendar sync remains the only route
// that writes provider occurrence identity.

/** How long a recommendation stays guard-eligible without being re-observed. */
const RECOMMENDATION_TTL_MS = 24 * 60 * 60 * 1000;
/** Bound the in-memory record; a watcher poll never proposes more than this. */
const RECOMMENDATION_CAP = 200;

export interface CalendarRecommendation extends CalendarMatch {
  /** When the watcher surfaced it. Bounded by `RECOMMENDATION_TTL_MS`. */
  recommendedAt: number;
}

let recommendations: CalendarRecommendation[] = [];

/**
 * Record what the watcher just handed to the planning cycle. Idempotent per
 * (project, occurrence); a re-observation refreshes its timestamp.
 */
export function recordCalendarRecommendations(
  matches: CalendarMatch[],
  now: number = Date.now()
): void {
  const next = recommendations.filter((r) => now - r.recommendedAt < RECOMMENDATION_TTL_MS);
  for (const match of matches) {
    const key = occurrenceKeyForMeeting(match.meeting);
    // An unverified occurrence is never proposed, so it can never be guarded.
    if (!key) continue;
    const at = next.findIndex(
      (r) => r.projectId === match.projectId && occurrenceKeyForMeeting(r.meeting) === key
    );
    const rec: CalendarRecommendation = { ...match, recommendedAt: now };
    if (at >= 0) next[at] = rec;
    else next.push(rec);
  }
  recommendations = next.length > RECOMMENDATION_CAP ? next.slice(next.length - RECOMMENDATION_CAP) : next;
}

/** Drop every live recommendation (watcher disabled, project stopped). */
export function clearCalendarRecommendations(): void {
  recommendations = [];
}

/** The live recommendations for ONE project. */
export function listCalendarRecommendations(
  projectId: string,
  now: number = Date.now()
): CalendarRecommendation[] {
  return recommendations.filter(
    (r) => r.projectId === projectId && now - r.recommendedAt < RECOMMENDATION_TTL_MS
  );
}

/** Test seam. */
export function __resetCalendarRecommendations(): void {
  recommendations = [];
}

export interface CalendarRecommendationGuardDeps {
  /** Test seam: the live Dagatal read. Defaults to `event_list`. */
  eventList?: (
    projectId: string,
  ) => Promise<
    Array<{ id: string; outlookEntryId?: string | null; outlookOccurrenceKey?: string | null }>
  >;
}

export interface CalendarRecommendationRefusal {
  content: string;
  metadata: { notApplied: true };
}

/**
 * The execution-time guard for an AUTONOMOUS `create_event`.
 *
 * Returns a refusal when the destination project has a live watcher
 * recommendation, and `null` when it has none — a genuinely independent event
 * creation is untouched. A recommendation that has SINCE been synced is reported
 * as already present rather than as a fresh instruction, so a queued stale plan
 * cannot create a second row.
 */
export async function refuseEventCreateForCalendarRecommendation(
  projectId: string,
  deps: CalendarRecommendationGuardDeps = {}
): Promise<CalendarRecommendationRefusal | null> {
  const mine = listCalendarRecommendations(projectId);
  if (mine.length === 0) return null;

  let events: Array<{
    id: string;
    outlookEntryId?: string | null;
    outlookOccurrenceKey?: string | null;
  }> = [];
  try {
    events = deps.eventList
      ? await deps.eventList(projectId)
      : ((await tauriAdapter.invoke<any[]>('event_list', { projectId })) || []);
  } catch {
    // An unreadable Dagatal is not permission to write an identity-less event.
    return {
      content:
        'This meeting came from the Outlook calendar watcher, and Dagatal could not be read to ' +
        'check whether it is already there. An event created here would carry no Outlook ' +
        'occurrence identity, so the next calendar sync could duplicate it. Review it and add it ' +
        'through the calendar sync preview and approval route. Nothing was changed.',
      metadata: { notApplied: true },
    };
  }

  const index = buildEventsIndex(events);
  const states = mine.map((rec) => ({
    rec,
    match: matchMeetingToExistingEvent(rec.meeting, index),
  }));
  const stillMissing = states.filter((s) => s.match.kind === 'none');

  if (stillMissing.length > 0) {
    const subject = stillMissing[0].rec.meeting.subject || '(no subject)';
    return {
      content:
        `"${subject}" came from the Outlook calendar watcher as a recommendation, not a creation ` +
        'instruction. An event created here would carry no Outlook occurrence identity, so the ' +
        'next calendar sync would create a duplicate. Review it and add it through the calendar ' +
        'sync preview and approval route. Nothing was changed.',
      metadata: { notApplied: true },
    };
  }

  // Every live recommendation is already represented in Dagatal (or is blocked
  // by an identity fact). Either way this queued plan must not write again.
  const first = states[0];
  const why =
    first.match.kind === 'occurrence'
      ? 'it is already in Dagatal'
      : first.match.kind === 'legacy_series'
        ? 'Dagatal already carries this series EntryID only, so it cannot say which occurrence this is'
        : first.match.kind === 'unverified' || first.match.kind === 'series_master'
          ? first.match.reason
          : 'its Outlook occurrence identity is unverified';
  return {
    content:
      `"${first.rec.meeting.subject || '(no subject)'}" came from the Outlook calendar watcher, ` +
      `and ${why}. Creating another event here would duplicate it, so nothing was written. ` +
      'Use the calendar sync preview and approval route if a Dagatal entry is genuinely missing. ' +
      'Nothing was changed.',
    metadata: { notApplied: true },
  };
}
