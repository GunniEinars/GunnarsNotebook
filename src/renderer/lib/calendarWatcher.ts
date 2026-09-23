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
 *   * **It does not write to Dagatal by itself.** It hands a matched meeting
 *     to the planning cycle, which decides whether to `create_event` — same
 *     separation as mail deciding whether to `log_email`.
 *
 *   * **Dedup is a real column, not a guess.** `events.outlook_entry_id`
 *     (schema v30) is checked before a matched meeting is even surfaced, so a
 *     still-open recurring meeting cannot be proposed twice across polls.
 *     `create_event` is told to set it, closing the loop.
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

const SEEN_KEY = 'gn_calendar_seen_entry_ids_v1';
/** Keep the seen-set bounded; an EntryID is ~70 chars. */
const SEEN_CAP = 500;

export interface CalendarMeeting {
  entryId: string;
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
    complete: false,
    cursorStartMs: 0,
    cursorEntryId: '',
  };
  try {
    const raw = await tauriAdapter.invoke<any>('outlook_fetch_calendar', {
      daysAhead: request.daysAhead,
      maxItems: request.maxItems,
      cursorStartMs: request.cursorStartMs,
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
      complete: raw.complete === true,
      cursorStartMs: Number(raw.cursorStartMs) || 0,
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
  const base = { scanned: sync.seen, newMeetings: 0, matches: [] as CalendarMatch[], meetings, sync };

  if (meetings.length === 0) {
    return { ok: sync.ok, reason: sync.ok ? undefined : sync.reason || undefined, ...base };
  }

  const seen = loadSeen();
  const fresh = meetings.filter((m) => m.entryId && !seen.has(m.entryId));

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

  // Already-synced entry ids per matched project, so a still-open recurring
  // meeting is never proposed twice — checked deterministically, not left to
  // the model's judgement (the `repeatGuard.ts` lesson: a hint is not a rule).
  const alreadySyncedByProject = new Map<string, Set<string>>();

  const matches: CalendarMatch[] = [];
  for (const m of fresh) {
    const hit = matchMeetingToProject(m, projects, knownContacts);
    if (hit) {
      if (!alreadySyncedByProject.has(hit.projectId)) {
        try {
          const events =
            (await tauriAdapter.invoke<any[]>('event_list', { projectId: hit.projectId }).catch(() => [])) || [];
          alreadySyncedByProject.set(
            hit.projectId,
            new Set(events.map((e) => e.outlookEntryId).filter(Boolean))
          );
        } catch {
          alreadySyncedByProject.set(hit.projectId, new Set());
        }
      }
      const synced = alreadySyncedByProject.get(hit.projectId)!;
      if (synced.has(m.entryId)) {
        appLog('[CalendarWatcher]', 'Already synced, skipping', { subject: m.subject, projectId: hit.projectId });
      } else {
        matches.push(hit);
      }
    }
    // Mark EVERY fresh meeting seen, matched or not. A personal meeting that
    // stays unseen would be re-considered every poll forever.
    seen.add(m.entryId);
  }
  saveSeen(seen);

  if (matches.length > 0) {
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
    sync,
  };
}

/**
 * The planning-prompt block for meetings just found on the calendar.
 */
export function renderCalendarMatchesForPrompt(matches: CalendarMatch[], projectId: string): string {
  const mine = matches.filter((m) => m.projectId === projectId);
  if (mine.length === 0) return '';

  const lines = mine
    .slice(0, 4)
    .map((m) => {
      return (
        `  • [${m.meeting.startText}] ${m.meeting.subject} — matched on ${m.matchedOn}\n` +
        `    OUTLOOK_ENTRY_ID: ${m.meeting.entryId}\n` +
        `    ORGANISER: ${m.meeting.organizerName || 'unknown'}` +
        (m.meeting.location ? ` | LOCATION: ${m.meeting.location}` : '') +
        (m.meeting.requiredAttendees ? `\n    ATTENDEES: ${m.meeting.requiredAttendees}` : '') +
        (m.meeting.body ? `\n    ${m.meeting.body.slice(0, 500)}` : '')
      );
    })
    .join('\n');

  return (
    `\nUPCOMING MEETINGS FOUND ON OUTLOOK (${mine.length}):\n${lines}\n` +
    `  ACTION: Call create_event for this project with outlookEntryId set to the exact ` +
    `OUTLOOK_ENTRY_ID value above (this is how it stays deduped across polls — do not omit it ` +
    `and do not invent one). These meetings have not been synced to Dagatal yet.`
  );
}
