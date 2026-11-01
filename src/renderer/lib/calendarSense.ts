/**
 * The chat-facing calendar sense — read the Outlook calendar when the user asks,
 * and sync what is missing into Dagatal as a COMPUTED difference.
 *
 * Why this exists: the autonomous calendar watcher gave the loop a forward-
 * looking sense, and chat had none at all. "Hvaða fundi á ég í dag?" could not be
 * answered from any tool, and "bættu þeim sem vantar í Dagatal" had no route by
 * which the app could even establish what was missing.
 *
 * The division of labour is the point, and it is the `scheduling.ts` /
 * `costEstimate/` rule applied to the calendar:
 *
 *   - The APP resolves a relative phrase ("yesterday", "next 3 days") to explicit
 *     epoch bounds. The model never computes a window.
 *   - The APP computes the difference: Outlook entries MINUS events already
 *     carrying the same verified occurrence identity
 *     (`events.outlook_occurrence_key`, with the legacy
 *     `events.outlook_entry_id` value as a read-only fallback). The model never
 *     counts.
 *   - The APP performs the write only after the user confirms (preview first),
 *     and re-checks identity immediately before each create so a repeated sync —
 *     or the loop running at the same time — cannot produce a duplicate.
 *   - The model narrates the numbers and asks the question.
 *
 * Association is NOT a second matcher: it is the same
 * `associateCommunication` engine the communications pipeline uses, with the
 * same four answers (`trusted`/`ambiguous`/`unresolved`/`none`). A meeting that
 * two live projects could claim is reported as ambiguous and NEVER created —
 * especially not against whatever project the user happens to be viewing.
 *
 * Reads are strictly Outlook → Gunnars Notebook. Nothing here writes to Outlook.
 */

import { tauriAdapter } from './tauriAdapter';
import { isTerminalProjectStatus } from './projectLifecycle';
import { resolveProjectWriteAuthority } from './projectAuthority';
import { appLog, appWarn } from '../store/useLogStore';
import { ipc } from './ipc';
import { formatDate, formatTime } from './dateFormat';
import { fetchCalendarBatch, type CalendarMeeting } from './calendarWatcher';
import {
  buildEventsIndex,
  matchMeetingToExistingEvent,
  occurrenceKeyForMeeting,
  outlookOccurrenceIdentity,
} from './calendarOccurrenceIdentity';
import {
  CALENDAR_PAGE_SIZE,
  MAX_CALENDAR_BATCHES_PER_POLL,
  runCalendarSync,
  type CalendarSyncOutcome,
} from './communications/sync';
import { associateCommunication } from './communications/association';
import { resolveReferencesToProjects } from './communications/entityCandidates';
import type { ProjectRef } from './projectTextMatch';

// ── Windows ──────────────────────────────────────────────────────────────────

export type CalendarRangeKind =
  | 'today'
  | 'today_so_far'
  | 'tomorrow'
  | 'yesterday'
  | 'next_days'
  | 'last_days'
  | 'explicit';

export interface CalendarWindowRequest {
  /** Default 'today'. */
  range?: CalendarRangeKind;
  /** For `next_days` / `last_days` — clamped to 1..60. */
  days?: number;
  /** `YYYY-MM-DD` for `explicit`. */
  startDate?: string;
  /** `YYYY-MM-DD` for `explicit`; defaults to the start day alone. */
  endDate?: string;
}

export interface CalendarWindow {
  startMs: number;
  endMs: number;
  /** Human date(s), e.g. `11.09.2026` or `05.09.2026–11.09.2026`. */
  label: string;
  range: CalendarRangeKind;
}

/** Bounds an explicit range so one request cannot walk a whole year of calendar. */
export const MAX_WINDOW_DAYS = 92;

const DAY_MS = 86_400_000;

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Local calendar-date arithmetic — DST-correct because it goes through Date. */
function addDays(ms: number, n: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/**
 * Strict `YYYY-MM-DD` → local midnight. Refuses anything else.
 *
 * EXPORTED because it is the ONE strict ISO-day parser: the communications
 * search's date bounds use it too (a third hand-rolled parser accepted
 * `2026-02-31` and silently searched from 3 March, while its own comment
 * promised a refusal).
 */
export function parseIsoDay(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const ms = new Date(y, mo - 1, d).getTime();
  const check = new Date(ms);
  if (check.getFullYear() !== y || check.getMonth() !== mo - 1 || check.getDate() !== d) return null;
  return ms;
}

function labelFor(startMs: number, endMs: number): string {
  const a = formatDate(startMs);
  const b = formatDate(endMs);
  return a === b ? a : `${a}–${b}`;
}

/**
 * Resolve a phrase to explicit bounds. Pure and testable; the model never sees
 * an epoch it had to invent.
 */
export function resolveCalendarWindow(
  request: CalendarWindowRequest = {},
  now: number = Date.now(),
): CalendarWindow {
  const range = request.range ?? 'today';
  const today = startOfLocalDay(now);
  const clampDays = (n: unknown) => Math.max(1, Math.min(60, Number(n) || 1));

  switch (range) {
    case 'today_so_far': {
      return { startMs: today, endMs: now, label: formatDate(today), range };
    }
    case 'tomorrow': {
      const start = addDays(today, 1);
      return { startMs: start, endMs: addDays(today, 2) - 1, label: formatDate(start), range };
    }
    case 'yesterday': {
      const start = addDays(today, -1);
      return { startMs: start, endMs: today - 1, label: formatDate(start), range };
    }
    case 'next_days': {
      const n = clampDays(request.days);
      const end = addDays(today, n) - 1;
      return { startMs: today, endMs: end, label: labelFor(today, end), range };
    }
    case 'last_days': {
      const n = clampDays(request.days);
      // "the last 3 days" INCLUDES today — a PM asking on Tuesday means Tue, Mon, Sun.
      const start = addDays(today, -(n - 1));
      return { startMs: start, endMs: now, label: labelFor(start, today), range };
    }
    case 'explicit': {
      const start = parseIsoDay(String(request.startDate ?? ''));
      if (start === null) {
        throw new Error('explicit range needs startDate as YYYY-MM-DD');
      }
      const end = request.endDate ? parseIsoDay(String(request.endDate)) : start;
      if (end === null) throw new Error('endDate must be YYYY-MM-DD');
      if (end < start) throw new Error('endDate is before startDate');
      const startMs = start;
      const endMs = Math.min(end + DAY_MS - 1, addDays(start, MAX_WINDOW_DAYS) - 1);
      return { startMs, endMs, label: labelFor(startMs, endMs), range };
    }
    case 'today':
    default: {
      return { startMs: today, endMs: addDays(today, 1) - 1, label: formatDate(today), range: 'today' };
    }
  }
}

// ── Read ─────────────────────────────────────────────────────────────────────

export interface CalendarReadResult {
  ok: boolean;
  reason: string;
  meetings: CalendarMeeting[];
  complete: boolean;
  truncated: boolean;
  /** Provider records returned (including ones already on the ledger). */
  scanned: number;
  /** Communications this read actually created on the ledger. */
  ingested: number;
  refreshed: number;
  failed: number;
}

/**
 * Read a bounded interval through the EXISTING reader and the EXISTING ingestion
 * path. There is deliberately no second Outlook reader here: the paging, the
 * Private/Confidential filter and the `complete` contract are the reader's, and
 * the exactly-once ledger write is `runCalendarSync`'s.
 *
 * Consequence, stated because it is a product decision: a meeting the user asks
 * about is recorded on the communications ledger, exactly as the watcher records
 * what IT reads. That is what makes chat and loop share one memory.
 */
export async function readCalendarWindow(window: CalendarWindow): Promise<CalendarReadResult> {
  const outcome: CalendarSyncOutcome = await runCalendarSync({
    fetchBatch: fetchCalendarBatch,
    window: { startMs: window.startMs, endMs: window.endMs },
    maxBatches: MAX_CALENDAR_BATCHES_PER_POLL,
    maxItemsPerBatch: CALENDAR_PAGE_SIZE,
  });
  return {
    ok: outcome.ok,
    reason: outcome.reason,
    meetings: outcome.meetings,
    complete: outcome.complete,
    truncated: outcome.truncated,
    scanned: outcome.seen,
    ingested: outcome.created,
    refreshed: outcome.refreshed,
    failed: outcome.failed,
  };
}

// ── Association (the EXISTING engine) ────────────────────────────────────────

export type MeetingAssociationState = 'trusted' | 'ambiguous' | 'unresolved';

export interface MeetingAssociation {
  state: MeetingAssociationState;
  projectId: string | null;
  projectName: string;
  /** Why — the engine's own evidence sentence, never composed here. */
  matchedOn: string;
  candidates: Array<{ projectId: string; projectName: string }>;
}

export interface AssociationContext {
  projects: ProjectRef[];
  knownContacts: Map<string, string[]>;
  /** globalId/series identity → projectId, from confirmed ledger rows. */
  threadProjects: Map<string, string>;
}

/**
 * One meeting → one of the engine's four answers. The meeting's text is the
 * subject plus the body, location and attendee line — the same fields the
 * watcher matches on — and the recurring series' GlobalAppointmentID is the
 * thread identity, so a series confirmed once is inherited by later occurrences
 * (the `communication_thread` memory, for a calendar).
 */
export function associateMeeting(
  meeting: CalendarMeeting,
  ctx: AssociationContext,
  entityProjects: Array<{ reference: string; projectId: string; projectName: string }> = [],
): MeetingAssociation {
  const result = associateCommunication({
    subject: meeting.subject,
    body: [meeting.body, meeting.location, meeting.requiredAttendees].filter(Boolean).join(' '),
    senderEmail: '',
    senderName: meeting.organizerName ?? '',
    threadId: meeting.globalId ?? '',
    projects: ctx.projects,
    knownContacts: ctx.knownContacts,
    threadProjects: ctx.threadProjects,
    entityProjects,
  });
  const winner = result.candidates.find((c) => c.projectId === result.projectId);
  return {
    state: result.state === 'trusted' ? 'trusted' : result.state === 'ambiguous' ? 'ambiguous' : 'unresolved',
    projectId: result.state === 'trusted' ? result.projectId : null,
    projectName: winner?.projectName ?? '',
    matchedOn: result.evidence,
    candidates: result.candidates.map((c) => ({ projectId: c.projectId, projectName: c.projectName })),
  };
}

// ── Diff (pure) ──────────────────────────────────────────────────────────────

export type CalendarRowState = 'in_dagatal' | 'missing' | 'blocked' | 'ambiguous' | 'unmatched';

/**
 * Whether Atlas may write to a destination project. Read FRESH by the caller —
 * `calendarSense` never caches it.
 */
export type CalendarProjectWriteAuthority =
  | { writable: true }
  | { writable: false; reason: string };

export interface CalendarDiffRow {
  meeting: CalendarMeeting;
  state: CalendarRowState;
  projectId: string | null;
  projectName: string;
  matchedOn: string;
  candidates: Array<{ projectId: string; projectName: string }>;
  /** The existing Dagatal event, when `in_dagatal`. */
  eventId?: string;
  /** Why a project-matched row cannot be written, when `state === 'blocked'`. */
  blockedReason?: string;
  /**
   * Whether the refusal is about the destination project's write authority or
   * about the PROVIDER OCCURRENCE IDENTITY. They are different facts and the
   * report must not describe an untrusted occurrence as a frozen project.
   */
  blockedKind?: 'authority' | 'identity';
}

export interface CalendarDiff {
  rows: CalendarDiffRow[];
  total: number;
  /** Rows with exactly one project (missing + blocked + already in Dagatal). */
  projectMatched: number;
  alreadyInDagatal: number;
  missing: CalendarDiffRow[];
  /**
   * Project-matched rows that cannot be written: the destination project's
   * authority refuses it, OR the provider occurrence identity is unverified.
   * `blockedKind` says which, and reporting must keep them apart.
   */
  blocked: CalendarDiffRow[];
  ambiguous: CalendarDiffRow[];
  unmatched: number;
}

/**
 * The computed difference. Pure: associations and the events index are inputs,
 * so the rule "missing = Outlook − existing provider occurrence identity" is unit-testable
 * without Outlook, IPC or a clock.
 *
 * `eventsByProject` maps projectId → (occurrenceKey → eventId). The identity is
 * the PROVIDER occurrence id, never title/time (two real meetings can share a
 * title and an hour legitimately); an event without a provider id never
 * satisfies it. A pre-v44 row contributes its `outlookEntryId` value as a legacy
 * fallback, which is exactly what the DB backfill could not prove safely.
 */
export function computeCalendarDiff(input: {
  meetings: CalendarMeeting[];
  associations: MeetingAssociation[];
  eventsByProject: Map<string, Map<string, string>>;
  /**
   * The destination authority resolved for each matched project. An entry is
   * REQUIRED to create: a project absent from this map is treated as
   * "not verified", never as writable. `analyseCalendarWindow` supplies it for
   * every sync; the read-only `check_calendar` path supplies nothing and keeps
   * its unchanged `missing` reporting.
   */
  authorityByProject?: Map<string, CalendarProjectWriteAuthority>;
  /** Restrict the result to one project's rows (never assumes it for writes). */
  projectId?: string;
}): CalendarDiff {
  const rows: CalendarDiffRow[] = [];
  const eventsFor = (projectId: string) => input.eventsByProject.get(projectId) ?? new Map<string, string>();
  const authorityFor = (projectId: string): CalendarProjectWriteAuthority | undefined =>
    input.authorityByProject?.get(projectId);

  for (let i = 0; i < input.meetings.length; i++) {
    const meeting = input.meetings[i];
    const association = input.associations[i];
    if (!meeting || !association) continue;

    let row: CalendarDiffRow;
    if (association.state === 'trusted' && association.projectId) {
      const identity = outlookOccurrenceIdentity(meeting);
      const match = matchMeetingToExistingEvent(meeting, eventsFor(association.projectId));
      // Only a provider OCCURRENCE match proves this row is already in Dagatal.
      // A legacy raw EntryID on a recurring occurrence is the series-level link
      // an older sync wrote; it cannot identify which occurrence it came from.
      const existingEventId = match.kind === 'occurrence' ? match.eventId : undefined;
      const identityBlocked =
        match.kind === 'unverified' ||
        match.kind === 'series_master' ||
        match.kind === 'legacy_series';
      const identityReason =
        match.kind === 'unverified' || match.kind === 'series_master'
          ? match.reason
          : match.kind === 'legacy_series'
            ? 'an existing Dagatal event carries this series EntryID only, so it cannot prove which occurrence it represents; review it manually before adding another'
            : '';
      const authority = authorityFor(association.projectId);
      // When a caller supplies an authority map, EVERY matched row must have an
      // answer: a missing entry is "not verified", never "writable". The only
      // caller without the map is the read-only `check_calendar` analysis,
      // which writes nothing.
      const unresolved = input.authorityByProject !== undefined && authority === undefined;
      const authorityBlocked =
        !existingEventId &&
        !identityBlocked &&
        (unresolved || (authority !== undefined && !authority.writable));
      const blocked = !existingEventId && (identityBlocked || authorityBlocked);
      row = {
        meeting,
        state: existingEventId ? 'in_dagatal' : blocked ? 'blocked' : 'missing',
        projectId: association.projectId,
        projectName: association.projectName,
        matchedOn: association.matchedOn,
        candidates: association.candidates,
        ...(existingEventId ? { eventId: existingEventId } : {}),
        ...(blocked
          ? {
              blockedReason: identityBlocked
                ? identityReason || identity.reason || 'the provider occurrence identity is unverified'
                : unresolved
                  ? 'the project write authority was not resolved'
                  : (authority as Extract<CalendarProjectWriteAuthority, { writable: false }>).reason,
              blockedKind: identityBlocked ? ('identity' as const) : ('authority' as const),
            }
          : {}),
      };
    } else if (association.state === 'ambiguous') {
      // Two real projects could claim it. Never assigned, never created — the
      // active route must not become the scope for an ambiguous row.
      row = {
        meeting,
        state: 'ambiguous',
        projectId: null,
        projectName: '',
        matchedOn: association.matchedOn,
        candidates: association.candidates,
      };
    } else {
      row = {
        meeting,
        state: 'unmatched',
        projectId: null,
        projectName: '',
        matchedOn: association.matchedOn,
        candidates: association.candidates,
      };
    }
    rows.push(row);
  }

  const scoped = input.projectId
    ? rows.filter((r) => r.projectId === input.projectId || r.state === 'ambiguous' || r.state === 'unmatched')
    : rows;

  return summarizeCalendarRows(scoped);
}

/** Aggregate a set of diff rows — the ONE definition of the counts. */
function summarizeCalendarRows(scoped: CalendarDiffRow[]): CalendarDiff {
  const missing = scoped.filter((r) => r.state === 'missing');
  const blocked = scoped.filter((r) => r.state === 'blocked');
  const ambiguous = scoped.filter((r) => r.state === 'ambiguous');
  return {
    rows: scoped,
    total: scoped.length,
    projectMatched: scoped.filter((r) => r.state === 'missing' || r.state === 'blocked' || r.state === 'in_dagatal')
      .length,
    alreadyInDagatal: scoped.filter((r) => r.state === 'in_dagatal').length,
    missing,
    blocked,
    ambiguous,
    unmatched: scoped.filter((r) => r.state === 'unmatched').length,
  };
}

/**
 * The project-scoped VIEW of an analysis. The sync computes its diff unscoped
 * internally so a reviewed occurrence that moved to another project can still
 * be accounted for (D3); the caller-facing analysis is scoped exactly as
 * before, so the preview never reports another project's rows.
 */
export function scopeCalendarAnalysis(analysis: CalendarAnalysis, projectId: string): CalendarAnalysis {
  const scoped = analysis.diff.rows.filter(
    (r) => r.projectId === projectId || r.state === 'ambiguous' || r.state === 'unmatched',
  );
  return { ...analysis, diff: summarizeCalendarRows(scoped) };
}

// ── Orchestration ────────────────────────────────────────────────────────────

/** Minimal event shape the diff needs from `event_list`. */
export interface ExistingEvent {
  id: string;
  /** Raw provider provenance (the EntryID; a series id for a recurring series). */
  outlookEntryId?: string | null;
  /** Verified occurrence identity; absent on pre-v44 rows and manual events. */
  outlookOccurrenceKey?: string | null;
}

export interface CalendarSenseDeps {
  read?: (window: CalendarWindow) => Promise<CalendarReadResult>;
  listProjects?: () => Promise<ProjectRef[]>;
  loadKnownContacts?: (projects: ProjectRef[]) => Promise<Map<string, string[]>>;
  loadThreadProjects?: () => Promise<Map<string, string>>;
  eventsForProject?: (projectId: string) => Promise<ExistingEvent[]>;
  createEvent?: (payload: Record<string, unknown>) => Promise<ExistingEvent | null>;
  resolveEntityProjects?: (
    text: string,
    projects: ProjectRef[],
  ) => Promise<Array<{ reference: string; projectId: string; projectName: string }>>;
  /**
   * Resolve whether Atlas may write to a destination project. Read FRESH per
   * call and per candidate — never cached — because the user can freeze or
   * close a project between the preview and the confirmation.
   *
   * `syncCalendarWindow` defaults this to the real `projectAuthority` check.
   * Supplying it is what makes the rule testable without IPC; omitting it in
   * `analyseCalendarWindow` means "read-only analysis, no write candidates".
   */
  authorizeProject?: (projectId: string) => Promise<CalendarProjectWriteAuthority>;
}

export interface CalendarAnalysis {
  ok: boolean;
  reason: string;
  window: CalendarWindow;
  read: CalendarReadResult;
  diff: CalendarDiff;
}

async function defaultListProjects(): Promise<ProjectRef[]> {
  try {
    const all = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
    return all
      // The association pool: a Frozen or Closed project still ACCEPTS evidence
      // (its mail is filed, its threads keep their memory) — what it does not
      // accept is management. Excluding it here would blind the ledger; the
      // management gates live in the pipeline's analysis step and in
      // `projectAuthority`, not in whether a message can be placed on a project.
      .filter((p) => !isTerminalProjectStatus(p.status))
      .map((p) => ({ id: p.id, name: p.name, projectNr: p.projectNr }));
  } catch {
    return [];
  }
}

async function defaultLoadKnownContacts(projects: ProjectRef[]): Promise<Map<string, string[]>> {
  const known = new Map<string, string[]>();
  try {
    for (const p of projects) {
      const emails =
        (await tauriAdapter.invoke<any[]>('emailIntel:list', { projectId: p.id }).catch(() => [])) || [];
      const senders = emails.map((e) => String(e.senderEmail || e.senderName || '').trim()).filter(Boolean);
      if (senders.length) known.set(p.id, senders);
    }
  } catch {
    /* correspondence history is a bonus signal, not a requirement */
  }
  return known;
}

/**
 * The series memory: a trusted MEETING communication's threadId is the Outlook
 * GlobalAppointmentID, so a recurring series confirmed once resolves by thread
 * for every later occurrence — read from the ONE ledger, not a second table.
 */
async function defaultLoadThreadProjects(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const rows = (await ipc.communication.list(undefined, 'trusted', undefined, 'meeting', 150)) ?? [];
    for (const row of rows) {
      if (row.threadId && row.projectId && !map.has(row.threadId)) {
        map.set(row.threadId, row.projectId);
      }
    }
  } catch {
    /* thread memory is an optimisation; its absence changes nothing about safety */
  }
  return map;
}

/**
 * The production authority check for a destination project.
 *
 * It is the SAME `projectAuthority` decision every other write uses, read fresh
 * — not a calendar-specific lifecycle test. `not-found` is a refusal here: a
 * destination that no longer exists must never receive an event.
 */
export async function defaultCalendarProjectAuthority(
  projectId: string,
): Promise<CalendarProjectWriteAuthority> {
  const authority = await resolveProjectWriteAuthority(projectId);
  if (authority.writable) return { writable: true };
  return { writable: false, reason: authority.reason };
}

async function defaultEventsForProject(projectId: string): Promise<ExistingEvent[]> {
  try {
    const events = (await tauriAdapter.invoke<any[]>('event_list', { projectId })) || [];
    return events.map((e) => ({
      id: String(e.id),
      outlookEntryId: e.outlookEntryId ?? null,
      outlookOccurrenceKey: e.outlookOccurrenceKey ?? null,
    }));
  } catch (e) {
    appWarn('[CalendarSense]', 'Could not read Dagatal for a project', { projectId, error: String(e) });
    return [];
  }
}

/**
 * Re-exported for callers that already import it from the calendar sense. The
 * implementation lives in `calendarOccurrenceIdentity.ts` so the watcher uses
 * the SAME index without importing this module (which would be a runtime cycle:
 * this module imports the watcher's reader).
 */
export { buildEventsIndex };

/**
 * Read the window, ingest it (the ONE ledger), associate with the EXISTING
 * engine, and compute the difference against Dagatal. No writes.
 *
 * `scopeProjectId`, when given, restricts the REPORTED rows to one project (plus
 * the ambiguous/unmatched rows the caller must still know about) — it never
 * re-homes a meeting, and it is the same value the sync then honours, so the
 * preview and the write always agree about what is in scope.
 */
export async function analyseCalendarWindow(
  window: CalendarWindow,
  deps: CalendarSenseDeps = {},
  scopeProjectId?: string,
): Promise<CalendarAnalysis> {
  const read = await (deps.read ?? readCalendarWindow)(window);
  if (!read.ok) {
    return { ok: false, reason: read.reason || 'the Outlook calendar could not be read', window, read, diff: emptyDiff() };
  }

  const projects = await (deps.listProjects ?? defaultListProjects)();
  const knownContacts = await (deps.loadKnownContacts ?? defaultLoadKnownContacts)(projects);
  const threadProjects = await (deps.loadThreadProjects ?? defaultLoadThreadProjects)();
  const resolveEntities = deps.resolveEntityProjects ?? resolveReferencesToProjects;
  const ctx: AssociationContext = { projects, knownContacts, threadProjects };

  const associations: MeetingAssociation[] = [];
  for (const meeting of read.meetings) {
    let entityProjects: Array<{ reference: string; projectId: string; projectName: string }> = [];
    try {
      entityProjects = await resolveEntities(`${meeting.subject}\n${meeting.body}`, projects);
    } catch {
      /* a reference lookup failure degrades to the text tiers */
    }
    associations.push(associateMeeting(meeting, ctx, entityProjects));
  }

  // Only trusted rows need their project's events; that is one `event_list` per
  // matched project, not per meeting.
  const projectIds = [...new Set(associations.map((a) => a.projectId).filter((id): id is string => !!id))];
  const eventsByProject = new Map<string, Map<string, string>>();
  const loadEvents = deps.eventsForProject ?? defaultEventsForProject;
  for (const projectId of projectIds) {
    eventsByProject.set(projectId, buildEventsIndex(await loadEvents(projectId)));
  }

  // Write authority is resolved for EVERY matched project when a caller asks
  // for it (the sync preview and every confirmed run). A row whose destination
  // is frozen, closed, unknown or unreadable becomes `blocked` — it is never a
  // creation candidate. A failed check fails CLOSED.
  let authorityByProject: Map<string, CalendarProjectWriteAuthority> | undefined;
  if (deps.authorizeProject) {
    authorityByProject = new Map<string, CalendarProjectWriteAuthority>();
    for (const projectId of projectIds) {
      try {
        authorityByProject.set(projectId, await deps.authorizeProject(projectId));
      } catch (e) {
        appWarn('[CalendarSense]', 'Could not resolve a destination project authority — excluded', {
          projectId,
          error: String(e),
        });
        authorityByProject.set(projectId, {
          writable: false,
          reason: 'the project write authority could not be read',
        });
      }
    }
  }

  return {
    ok: true,
    reason: '',
    window,
    read,
    diff: computeCalendarDiff({
      meetings: read.meetings,
      associations,
      eventsByProject,
      ...(authorityByProject ? { authorityByProject } : {}),
      ...(scopeProjectId ? { projectId: scopeProjectId } : {}),
    }),
  };
}

function emptyDiff(): CalendarDiff {
  return {
    rows: [],
    total: 0,
    projectMatched: 0,
    alreadyInDagatal: 0,
    missing: [],
    blocked: [],
    ambiguous: [],
    unmatched: 0,
  };
}

// ── Creation ─────────────────────────────────────────────────────────────────

/**
 * The Dagatal payload for one Outlook occurrence. The date/time encoding is
 * EXACTLY what the `create_event` tool produces (start/end as the local instant,
 * times as `HH:MM`), so a synced meeting renders like any other event.
 */
export function eventPayloadForMeeting(meeting: CalendarMeeting, projectId: string): Record<string, unknown> {
  const occurrenceKey = occurrenceKeyForMeeting(meeting);
  const providerEntryId = String(meeting.entryId ?? '').trim();
  if (!occurrenceKey) {
    // Only a verified occurrence may be written. A caller reaching here with an
    // unverified identity has skipped the diff's fail-closed check.
    throw new Error(
      'refusing to write a Dagatal event without a verified Outlook occurrence identity',
    );
  }
  if (!providerEntryId) {
    // The occurrence key alone is not enough: the row must remain auditable back
    // to the provider item. The database refuses a key with no raw provenance.
    throw new Error(
      'refusing to write a Dagatal event without the raw Outlook provider identity',
    );
  }

  const attendees = String(meeting.requiredAttendees ?? '')
    .split(/[;,]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /<([^>]+)>/.exec(part);
      return m ? part.replace(/<[^>]+>/, '').trim() || m[1].trim() : part;
    })
    .slice(0, 20);

  return {
    title: meeting.subject || '(meeting)',
    description: meeting.body || '',
    type: 'meeting',
    startDate: meeting.startAt,
    startTime: formatTime(meeting.startAt, '09:00'),
    endDate: meeting.endAt > meeting.startAt ? meeting.endAt : meeting.startAt + 3_600_000,
    endTime: formatTime(meeting.endAt > meeting.startAt ? meeting.endAt : meeting.startAt + 3_600_000, '10:00'),
    location: meeting.location || '',
    ...(attendees.length ? { attendees } : {}),
    projectId,
    // RAW provider provenance. For a recurring occurrence this is the SERIES
    // EntryID shared by every sibling, so it must never be used as occurrence
    // uniqueness — it is kept so a row can be audited back to the provider item.
    outlookEntryId: providerEntryId,
    // The exactly-once OCCURRENCE identity (see calendarOccurrenceIdentity.ts).
    // For a single appointment this is its EntryID; for a recurring occurrence
    // it is the series id plus the ORIGINAL occurrence start. Never the shared
    // series EntryID, and never a model-supplied value.
    outlookOccurrenceKey: occurrenceKey,
  };
}

export interface CalendarSyncCreated {
  title: string;
  startAt: number;
  projectName: string;
  projectId: string;
  eventId: string;
  /**
   * The provider OCCURRENCE identity the created event carries — the
   * verification key. Named `outlookEntryId` for compatibility with the sync
   * result shape, but it is the composite occurrence key (`occ:v1:…`) for a
   * recurring occurrence, never the shared series EntryID. The stored row keeps
   * the two apart (`outlook_entry_id` raw, `outlook_occurrence_key` verified).
   */
  outlookEntryId: string;
}

export interface CalendarSyncFailure {
  title: string;
  error: string;
  /** The reviewed occurrence this failure belongs to, when it has one. */
  outlookEntryId?: string;
}

export interface CalendarSyncBlocked {
  title: string;
  projectId: string;
  projectName: string;
  reason: string;
  /** Why the refusal happened, when it is known. */
  kind?: 'authority' | 'identity';
  /** The reviewed occurrence this refusal belongs to, when it has one. */
  outlookEntryId?: string;
}

/**
 * The candidate set a PERSON approved: one destination project and the exact
 * Outlook OCCURRENCES reviewed. Confirmed writes are bounded by it, so a meeting
 * that appears between the approval and the execution is reported and NOT
 * created — no silent scope expansion.
 *
 * IMPORTANT CONTRACT CHANGE (M2-B1): `outlookEntryIds` now carries provider
 * OCCURRENCE identities:
 *   • a single appointment's value is still its EntryID (unchanged);
 *   • a recurring occurrence's value is the composite `occ:v1:…` key, because
 *     its EntryID is shared with every sibling.
 * Any approval persisted before this change that reviewed a recurring
 * occurrence therefore cannot match a current occurrence. It fails closed (no
 * write) and requires a fresh preview; the field name was kept so the approval
 * fingerprint and persisted plan shape do not change for single appointments.
 */
export interface CalendarSyncReviewedScope {
  projectId: string;
  outlookEntryIds: string[];
}

/** What happened to ONE occurrence the person reviewed. */
export type CalendarReviewedOutcomeState =
  | 'created'
  | 'already_present'
  | 'blocked_authority'
  | 'blocked_identity'
  | 'changed_project'
  | 'ambiguous'
  | 'unmatched'
  | 'not_in_window'
  | 'failed';

export interface CalendarReviewedOutcome {
  outlookEntryId: string;
  title: string;
  state: CalendarReviewedOutcomeState;
  reason: string;
}

export interface CalendarSyncResult {
  ok: boolean;
  reason: string;
  /** True when nothing was written (the default for a first call). */
  preview: boolean;
  analysis: CalendarAnalysis;
  created: CalendarSyncCreated[];
  failed: CalendarSyncFailure[];
  /** Candidates excluded at write time because their project is not writable. */
  blocked: CalendarSyncBlocked[];
  /**
   * What happened to EVERY occurrence the person reviewed. A confirmed run never
   * drops one silently: a reviewed occurrence that moved project, vanished from
   * the window, became ambiguous or could not be written appears here with its
   * precise reason.
   */
  reviewedOutcomes: CalendarReviewedOutcome[];
  /**
   * Occurrences that are eligible NOW but were NOT part of the reviewed
   * approval. They are never created and are reported as new/unapproved, so a
   * new Outlook meeting can never be folded into an existing approval.
   */
  outsideReviewedScope: string[];
  /**
   * True when every created event was read back from Dagatal carrying its
   * Outlook identity. False with `created` non-empty means "written but not
   * verified", which the report must say out loud.
   */
  verified: boolean;
}

export interface CalendarSyncOptions extends CalendarSenseDeps {
  window: CalendarWindow;
  /** Default TRUE. Only an explicit `preview: false` after user confirmation writes. */
  preview?: boolean;
  /**
   * Restrict creation to one project. Never inferred from the active route.
   * REQUIRED for a confirmed write: one approval never authorises a write into
   * several projects.
   */
  projectId?: string;
  /** The reviewed candidate set, when this run is executing an approval. */
  reviewedScope?: CalendarSyncReviewedScope;
}

/**
 * Is a value a well-formed reviewed scope? Persisted plan JSON is NOT trusted
 * blindly, and an invalid scope is a REFUSAL — never `undefined` (which would
 * mean "unbounded"). A scope needs one real project and at least one NON-EMPTY,
 * UNIQUE Outlook occurrence id.
 */
export function isCalendarSyncReviewedScope(value: unknown): value is CalendarSyncReviewedScope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const scope = value as Record<string, unknown>;
  const projectId = scope.projectId;
  const ids = scope.outlookEntryIds;
  if (typeof projectId !== 'string' || projectId.trim().length === 0) return false;
  if (!Array.isArray(ids) || ids.length === 0) return false;
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string') return false;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) return false;
    seen.add(trimmed);
  }
  return true;
}

/**
 * The ONE shared deterministic sync operation: read → ingest → associate →
 * diff → (on confirmation) create exactly the missing, trusted rows.
 */
export async function syncCalendarWindow(options: CalendarSyncOptions): Promise<CalendarSyncResult> {
  const preview = options.preview !== false;
  const authorizeProject = options.authorizeProject ?? defaultCalendarProjectAuthority;
  // The sync computes its diff UNSCOPED so a reviewed occurrence that moved to
  // another project can still be accounted for. The caller-facing analysis is
  // scoped below, exactly as before.
  const fullAnalysis = await analyseCalendarWindow(options.window, { ...options, authorizeProject });
  if (!fullAnalysis.ok) {
    return {
      ok: false,
      reason: fullAnalysis.reason,
      preview,
      analysis: fullAnalysis,
      created: [],
      failed: [],
      blocked: [],
      reviewedOutcomes: [],
      outsideReviewedScope: [],
      verified: false,
    };
  }
  const analysis = options.projectId
    ? scopeCalendarAnalysis(fullAnalysis, options.projectId)
    : fullAnalysis;

  // ── Confirmed writes are FAIL-CLOSED on the reviewed scope (D2) ───────────
  //
  // One approval = one project + exactly the occurrence ids the person saw.
  // An absent, malformed, empty, duplicated or cross-project scope is a
  // REFUSAL, never `undefined` (which would mean "everything"): an old pending
  // approval from before this contract must run a fresh preview.
  let reviewedScope: CalendarSyncReviewedScope | undefined;
  if (!preview) {
    if (!options.projectId) {
      return {
        ok: false,
        reason:
          'a confirmed calendar sync must name ONE project. Run the preview, then ask again with ' +
          'the project the meetings belong to. Nothing was changed.',
        preview,
        analysis,
        created: [],
        failed: [],
        blocked: [],
        reviewedOutcomes: [],
        outsideReviewedScope: [],
        verified: false,
      };
    }
    if (!options.reviewedScope || !isCalendarSyncReviewedScope(options.reviewedScope)) {
      return {
        ok: false,
        reason:
          'a confirmed calendar sync needs the exact reviewed occurrences. Run the preview again ' +
          'and approve that candidate set; this request carried no valid reviewed scope. ' +
          'Nothing was changed.',
        preview,
        analysis,
        created: [],
        failed: [],
        blocked: [],
        reviewedOutcomes: [],
        outsideReviewedScope: [],
        verified: false,
      };
    }
    if (options.reviewedScope.projectId.trim() !== options.projectId) {
      return {
        ok: false,
        reason:
          'the approved scope names a different project from this request, so nothing was written. ' +
          'Run the preview again. Nothing was changed.',
        preview,
        analysis,
        created: [],
        failed: [],
        blocked: [],
        reviewedOutcomes: [],
        outsideReviewedScope: [],
        verified: false,
      };
    }
    reviewedScope = {
      projectId: options.reviewedScope.projectId.trim(),
      outlookEntryIds: options.reviewedScope.outlookEntryIds.map((id) => id.trim()),
    };
  }

  const blockedAtWrite: CalendarSyncBlocked[] = [];
  const toBlocked = (
    row: CalendarDiffRow,
    reason: string,
    kind?: 'authority' | 'identity',
  ): CalendarSyncBlocked => {
    const blockedKind = kind ?? row.blockedKind;
    return {
      title: row.meeting.subject,
      projectId: String(row.projectId ?? ''),
      projectName: row.projectName,
      reason,
      ...(blockedKind ? { kind: blockedKind } : {}),
      outlookEntryId: occurrenceKeyForMeeting(row.meeting) || undefined,
    };
  };
  const analysisBlocked = analysis.diff.blocked.map((row) =>
    // `toBlocked` already defaults the kind from the row; the reason fallback must
    // match that kind, so an identity refusal never reads as a project refusal.
    toBlocked(
      row,
      row.blockedReason ??
        (row.blockedKind === 'identity'
          ? 'the Outlook occurrence identity could not be verified'
          : 'the project is not open for Atlas writes'),
    ),
  );

  let candidates = analysis.diff.missing;
  if (options.projectId) {
    // A scoped sync only ever creates rows the association engine itself placed
    // in that project. An ambiguous or elsewhere-matched meeting is reported,
    // never re-homed.
    candidates = candidates.filter((row) => row.projectId === options.projectId);
  }

  // A reviewed approval bounds BOTH the project and the occurrences. Nothing
  // outside it is created, and anything new is reported rather than folded in.
  let outsideReviewedScope: string[] = [];
  if (reviewedScope) {
    const allowed = new Set(reviewedScope.outlookEntryIds);
    const keyOf = (row: CalendarDiffRow) => occurrenceKeyForMeeting(row.meeting);
    outsideReviewedScope = candidates
      .filter((row) => !allowed.has(keyOf(row)))
      .map(keyOf)
      .filter(Boolean);
    candidates = candidates.filter(
      (row) =>
        allowed.has(keyOf(row)) && row.projectId === reviewedScope!.projectId,
    );
  }

  if (preview) {
    return {
      ok: true,
      reason: '',
      preview,
      analysis,
      created: [],
      failed: [],
      blocked: [...analysisBlocked],
      reviewedOutcomes: [],
      outsideReviewedScope,
      verified: true,
    };
  }

  const createEvent =
    options.createEvent ??
    ((payload: Record<string, unknown>) =>
      // NO `.catch(() => null)`: a unique-conflict must stay distinguishable
      // from "the write returned nothing". The catch below reads the row back.
      tauriAdapter.invoke<ExistingEvent>('event_create', payload));

  /**
   * Prove that a failed insert lost a race to the SAME verified occurrence in
   * the SAME project. The database's partial UNIQUE index makes exactly one
   * insert succeed; this is the loser's read-back, not an assumption.
   */
  const confirmOccurrenceAfterConflict = async (
    meeting: CalendarMeeting,
    projectId: string,
  ): Promise<string | null> => {
    try {
      const loadEvents = options.eventsForProject ?? defaultEventsForProject;
      const latest = buildEventsIndex(await loadEvents(projectId));
      const match = matchMeetingToExistingEvent(meeting, latest);
      return match.kind === 'occurrence' ? match.eventId : null;
    } catch (e) {
      appWarn('[CalendarSense]', 'Could not read Dagatal after a write conflict', {
        projectId,
        error: String(e),
      });
      return null;
    }
  };

  const created: CalendarSyncCreated[] = [];
  const failed: CalendarSyncFailure[] = [];
  const skippedAlreadyAtWrite = new Set<string>();
  const verifiedProjects = new Map<string, Map<string, string>>();

  for (const row of candidates) {
    const projectId = row.projectId;
    const occurrenceKey = occurrenceKeyForMeeting(row.meeting);
    if (!occurrenceKey) {
      // Defensive: the diff should already have blocked this. Never fall back to
      // the series EntryID here — that is the collapse this contract prevents.
      blockedAtWrite.push(
        toBlocked(
          row,
          'the provider occurrence identity is unverified, so no Dagatal event was written',
          'identity',
        ),
      );
      continue;
    }
    if (!projectId) {
      failed.push({
        title: row.meeting.subject,
        error: 'the meeting has no destination project',
        outlookEntryId: occurrenceKey,
      });
      continue;
    }

    // Identity: the destination project must be the one this run was scoped to.
    // A row that now resolves elsewhere is NOT re-homed to the approved project
    // — the candidate changed, so it is reported and skipped.
    if (options.projectId && projectId !== options.projectId) {
      blockedAtWrite.push(toBlocked(row, 'the meeting no longer belongs to the approved project'));
      continue;
    }
    if (reviewedScope && projectId !== reviewedScope.projectId) {
      blockedAtWrite.push(toBlocked(row, 'the meeting no longer belongs to the approved project'));
      continue;
    }

    // Lifecycle/write authority is re-read IMMEDIATELY before this write. A
    // project frozen after the preview — or after the approval — is refused
    // here, not trusted from the analysis above.
    const authority = await authorizeProject(projectId);
    if (!authority.writable) {
      blockedAtWrite.push(toBlocked(row, authority.reason));
      continue;
    }

    // Dedup is re-checked against a FRESH read immediately before the write:
    // a repeated confirmation, a restart in the middle, or the loop syncing the
    // same occurrence concurrently must all collapse onto one event.
    if (!verifiedProjects.has(projectId)) {
      const loadEvents = options.eventsForProject ?? defaultEventsForProject;
      verifiedProjects.set(projectId, buildEventsIndex(await loadEvents(projectId)));
    }
    const fresh = verifiedProjects.get(projectId)!;
    // Re-check the OCCURRENCE identity against a fresh read immediately before
    // the write. A legacy series-level link or an unverified occurrence is a
    // refusal, not "already there" and not "missing".
    const existing = matchMeetingToExistingEvent(row.meeting, fresh);
    if (existing.kind === 'occurrence') {
      skippedAlreadyAtWrite.add(occurrenceKey);
      appLog('[CalendarSense]', 'Already in Dagatal at write time — skipped', {
        subject: row.meeting.subject,
        projectId,
      });
      continue;
    }
    if (existing.kind !== 'none') {
      blockedAtWrite.push(
        toBlocked(
          row,
          existing.kind === 'legacy_series'
            ? 'an existing Dagatal event carries this series EntryID only, so this occurrence cannot be safely created or merged'
            : existing.reason,
          'identity',
        ),
      );
      continue;
    }

    try {
      const payload = eventPayloadForMeeting(row.meeting, projectId);
      const result = await createEvent(payload);
      if (!result?.id) {
        failed.push({
          title: row.meeting.subject,
          error: 'the event was not created',
          outlookEntryId: occurrenceKey,
        });
        continue;
      }
      fresh.set(occurrenceKey, result.id);
      created.push({
        title: row.meeting.subject,
        startAt: row.meeting.startAt,
        projectName: row.projectName,
        projectId,
        eventId: result.id,
        outlookEntryId: occurrenceKey,
      });
    } catch (e) {
      // A concurrent writer may have won the same occurrence. Only a verified
      // read-back of THIS occurrence in THIS project may be reported as
      // "already present"; any other failure remains a real failure.
      const existingId = await confirmOccurrenceAfterConflict(row.meeting, projectId);
      if (existingId) {
        fresh.set(occurrenceKey, existingId);
        skippedAlreadyAtWrite.add(occurrenceKey);
        appLog('[CalendarSense]', 'Already in Dagatal after a concurrent write — skipped', {
          subject: row.meeting.subject,
          projectId,
        });
        continue;
      }
      failed.push({
        title: row.meeting.subject,
        error: String(e),
        outlookEntryId: occurrenceKey,
      });
    }
  }

  // Verification reads the project's events back rather than trusting the create
  // return: "the write returned" and "the row is there with its identity" are
  // different facts, and the report must claim only the second.
  let verified = true;
  if (created.length > 0) {
    const loadEvents = options.eventsForProject ?? defaultEventsForProject;
    for (const projectId of new Set(created.map((c) => c.projectId))) {
      const index = buildEventsIndex(await loadEvents(projectId));
      const rows = created.filter((c) => c.projectId === projectId);
      if (!rows.every((c) => index.has(c.outlookEntryId))) {
        verified = false;
        break;
      }
    }
  }

  // ── Account for EVERY reviewed occurrence (D3) ────────────────────────────
  //
  // A reviewed id is never dropped from the outcome. A meeting that moved to
  // another project, vanished from the window, became ambiguous or could not be
  // written is named with its precise reason, so the final report cannot claim
  // "everything was already synced" unless that is true for all of them.
  const rowById = new Map<string, CalendarDiffRow>();
  for (const row of fullAnalysis.diff.rows) {
    const key = occurrenceKeyForMeeting(row.meeting);
    if (key) rowById.set(key, row);
  }
  const createdById = new Map(created.map((row) => [row.outlookEntryId, row]));
  const failedById = new Map(
    failed
      .filter((row) => row.outlookEntryId)
      .map((row) => [String(row.outlookEntryId), row]),
  );
  const blockedWriteById = new Map(
    blockedAtWrite
      .filter((row) => row.outlookEntryId)
      .map((row) => [String(row.outlookEntryId), row]),
  );

  const reviewedOutcomes: CalendarReviewedOutcome[] = (reviewedScope?.outlookEntryIds ?? []).map((id) => {
    const createdRow = createdById.get(id);
    if (createdRow) {
      return {
        outlookEntryId: id,
        title: createdRow.title,
        state: 'created',
        reason: `created as Dagatal event ${createdRow.eventId}`,
      };
    }
    const failedRow = failedById.get(id);
    if (failedRow) {
      return {
        outlookEntryId: id,
        title: failedRow.title,
        state: 'failed',
        reason: failedRow.error,
      };
    }
    const blockedRow = blockedWriteById.get(id);
    if (blockedRow) {
      return {
        outlookEntryId: id,
        title: blockedRow.title,
        state:
          rowById.get(id)?.projectId &&
          rowById.get(id)?.projectId !== reviewedScope?.projectId
            ? 'changed_project'
            : blockedRow.kind === 'identity'
              ? 'blocked_identity'
              : 'blocked_authority',
        reason: blockedRow.reason,
      };
    }
    const row = rowById.get(id);
    if (!row) {
      // A scope persisted before occurrence identity carries the raw series
      // EntryID. It cannot address any individual occurrence; say so instead of
      // calling it "not in the window" (which would read as a vanished meeting).
      const legacySeriesRow = fullAnalysis.diff.rows.find(
        (candidate) =>
          candidate.meeting.entryId === id &&
          outlookOccurrenceIdentity(candidate.meeting).kind !== 'single',
      );
      if (legacySeriesRow) {
        return {
          outlookEntryId: id,
          title: legacySeriesRow.meeting.subject,
          state: 'blocked_identity',
          reason:
            'this approval was created before Outlook occurrence identity existed; run a fresh calendar sync preview',
        };
      }
      return {
        outlookEntryId: id,
        title: id,
        state: 'not_in_window',
        reason: 'not present in the selected Outlook window',
      };
    }
    if (skippedAlreadyAtWrite.has(id)) {
      return {
        outlookEntryId: id,
        title: row.meeting.subject,
        state: 'already_present',
        reason: 'already present in Dagatal at write time',
      };
    }
    // A reviewed occurrence that now resolves to ANOTHER project is a changed
    // destination, whatever state that other project's row is in — it is never
    // silently re-homed or reported as "already synced".
    if (row.projectId && row.projectId !== reviewedScope?.projectId) {
      return {
        outlookEntryId: id,
        title: row.meeting.subject,
        state: 'changed_project',
        reason: `now belongs to ${row.projectName || row.projectId || 'another project'}`,
      };
    }
    switch (row.state) {
      case 'in_dagatal':
        return {
          outlookEntryId: id,
          title: row.meeting.subject,
          state: 'already_present',
          reason: 'already present in Dagatal',
        };
      case 'blocked':
        return {
          outlookEntryId: id,
          title: row.meeting.subject,
          state: row.blockedKind === 'identity' ? 'blocked_identity' : 'blocked_authority',
          reason:
            row.blockedReason ??
            (row.blockedKind === 'identity'
              ? 'the Outlook occurrence identity could not be verified'
              : 'the project is not open for Atlas writes'),
        };
      case 'ambiguous':
        return {
          outlookEntryId: id,
          title: row.meeting.subject,
          state: 'ambiguous',
          reason: 'could not be safely matched to one project',
        };
      case 'unmatched':
        return {
          outlookEntryId: id,
          title: row.meeting.subject,
          state: 'unmatched',
          reason: 'no project match',
        };
      case 'missing':
        if (row.projectId !== reviewedScope?.projectId) {
          return {
            outlookEntryId: id,
            title: row.meeting.subject,
            state: 'changed_project',
            reason: `now belongs to ${row.projectName || row.projectId || 'another project'}`,
          };
        }
        return {
          outlookEntryId: id,
          title: row.meeting.subject,
          state: 'failed',
          reason: 'not created — the write did not run',
        };
      default:
        return {
          outlookEntryId: id,
          title: row.meeting.subject,
          state: 'failed',
          reason: 'not created for an unrecorded reason',
        };
    }
  });

  // Every reviewed occurrence refused before or at the write is in the blocked
  // list exactly once, even when the refusal came from accounting rather than
  // the write loop — and it keeps its CAUSE, so an identity refusal is never
  // reported as a project-write refusal.
  for (const outcome of reviewedOutcomes) {
    if (outcome.state !== 'blocked_authority' && outcome.state !== 'blocked_identity') continue;
    if ([...analysisBlocked, ...blockedAtWrite].some((b) => b.outlookEntryId === outcome.outlookEntryId)) continue;
    blockedAtWrite.push({
      title: outcome.title,
      projectId: reviewedScope?.projectId ?? '',
      projectName: '',
      reason: outcome.reason,
      kind: outcome.state === 'blocked_identity' ? 'identity' : 'authority',
      outlookEntryId: outcome.outlookEntryId,
    });
  }

  if (created.length > 0) {
    appLog('[CalendarSense]', 'Calendar sync created events', {
      created: created.length,
      failed: failed.length,
      blocked: blockedAtWrite.length,
      verified,
    });
  }

  return {
    ok: true,
    reason: '',
    preview,
    analysis,
    created,
    failed,
    blocked: [...analysisBlocked, ...blockedAtWrite],
    reviewedOutcomes,
    outsideReviewedScope,
    verified,
  };
}

// ── Reporting ────────────────────────────────────────────────────────────────

/** The numbers an approval card shows for ONE destination project. */
export interface CalendarSyncScopeSummary {
  projectId: string;
  projectName: string;
  eligible: number;
  blocked: number;
  /**
   * The exclusions split by CAUSE. They are different facts: a project-write
   * refusal is about authority, an unverified occurrence is about the provider
   * identity. The preflight must not describe one as the other.
   */
  blockedAuthority: number;
  blockedIdentity: number;
  /** The first exclusion reason for this project, so the card can state WHY. */
  blockedReason: string;
  /** The first PROJECT-AUTHORITY reason for this project, when there is one. */
  blockedAuthorityReason: string;
  already: number;
  windowLabel: string;
}

export function summarizeCalendarSyncScope(
  analysis: CalendarAnalysis,
  projectId: string,
): CalendarSyncScopeSummary {
  const { diff, window } = analysis;
  const nameOf = (rows: CalendarDiffRow[]): string =>
    rows.find((row) => row.projectId === projectId)?.projectName ?? '';
  const blockedForProject = diff.blocked.filter((row) => row.projectId === projectId);
  const blockedAuthorities = blockedForProject.filter((row) => row.blockedKind !== 'identity');
  const blockedIdentities = blockedForProject.filter((row) => row.blockedKind === 'identity');
  const firstReason = (rows: CalendarDiffRow[]): string =>
    rows.find((row) => row.blockedReason)?.blockedReason ?? '';
  return {
    projectId,
    projectName: nameOf(diff.missing) || nameOf(diff.blocked),
    eligible: diff.missing.filter((row) => row.projectId === projectId).length,
    blocked: blockedForProject.length,
    blockedAuthority: blockedAuthorities.length,
    blockedIdentity: blockedIdentities.length,
    blockedReason: firstReason(blockedForProject),
    blockedAuthorityReason: firstReason(blockedAuthorities),
    already: diff.rows.filter((row) => row.projectId === projectId && row.state === 'in_dagatal').length,
    windowLabel: window.label,
  };
}

function timeRange(meeting: CalendarMeeting): string {
  const a = formatTime(meeting.startAt, '—');
  const b = formatTime(meeting.endAt, '');
  return b && b !== a ? `${a}–${b}` : a;
}

function metricsLine(diff: CalendarDiff): string {
  const parts = [
    `${diff.total} found`,
    `${diff.projectMatched} project-related`,
    `${diff.alreadyInDagatal} already in Dagatal`,
    `${diff.missing.length} missing`,
  ];
  if (diff.blocked.length > 0) {
    // Two different facts, never one label: a project-write refusal is about
    // authority, an unverified occurrence is about the provider identity.
    const identity = diff.blocked.filter((row) => row.blockedKind === 'identity').length;
    const authority = diff.blocked.length - identity;
    const causes = [
      authority > 0 ? `${authority} by project write authority` : '',
      identity > 0 ? `${identity} by unverified occurrence identity` : '',
    ].filter(Boolean);
    parts.push(`${diff.blocked.length} excluded (${causes.join(', ')})`);
  }
  if (diff.ambiguous.length > 0) parts.push(`${diff.ambiguous.length} could not be safely matched to one project`);
  if (diff.unmatched > 0) parts.push(`${diff.unmatched} with no project match`);
  return `${parts.join('; ')}.`;
}

/** The distinct projects a set of diff rows would write to, in first-seen order. */
function projectsOf(rows: CalendarDiffRow[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const row of rows) {
    if (!row.projectId || seen.has(row.projectId)) continue;
    seen.add(row.projectId);
    names.push(row.projectName || row.projectId);
  }
  return names;
}

/** "ONE project (X)" or "3 projects (X, Y, Z)" — never an implicit multi-scope. */
function describeProjects(rows: CalendarDiffRow[]): string {
  const projects = projectsOf(rows);
  if (projects.length === 0) return 'no project';
  if (projects.length === 1) return `ONE project (${projects[0]})`;
  return `${projects.length} projects (${projects.join(', ')})`;
}

function blockedLines(rows: CalendarDiffRow[]): string[] {
  return rows.map(
    (row) =>
      `• ${row.meeting.subject} — project ${row.projectName || row.projectId || '(unknown)'}` +
      `${row.blockedKind === 'identity' ? ' (occurrence identity)' : ''}: ` +
      `${row.blockedReason ?? (row.blockedKind === 'identity' ? 'the Outlook occurrence identity could not be verified' : 'the project is not open for Atlas writes')}`,
  );
}

/** One line per meeting, with what the diff decided and why. */
export function renderCalendarAnalysis(analysis: CalendarAnalysis): string {
  const { window, read, diff } = analysis;
  const header =
    `Outlook calendar — ${window.label}: ${metricsLine(diff)}` +
    (read.complete ? '' : ' The reader did NOT prove the whole window was covered, so treat these counts as incomplete.');
  if (diff.rows.length === 0) return `${header}\nNo meetings in this window.`;

  const lines = diff.rows.slice(0, 20).map((row) => {
    const m = row.meeting;
    const who = [
      m.organizerName ? `organiser: ${m.organizerName}` : '',
      m.location ? `location: ${m.location}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    let state: string;
    if (row.state === 'in_dagatal') state = `already in Dagatal (event id ${row.eventId})`;
    else if (row.state === 'missing') state = 'NOT in Dagatal';
    else if (row.state === 'blocked') state = `NOT in Dagatal — excluded: ${row.blockedReason ?? (row.blockedKind === 'identity' ? 'the Outlook occurrence identity could not be verified' : 'the project is not open for Atlas writes')}`;
    else if (row.state === 'ambiguous')
      state = `could belong to: ${row.candidates.map((c) => c.projectName).join(' / ')} — not matched to any project`;
    else state = 'no project match';
    const project = row.projectName ? ` [project: ${row.projectName}]` : '';
    return (
      `• ${timeRange(m)} ${m.subject || '(no subject)'}${project} — ${state}` +
      (row.state === 'missing' && row.matchedOn ? ` (matched on ${row.matchedOn})` : '') +
      (who ? `\n    ${who}` : '')
    );
  });

  const more = diff.rows.length > 20 ? `\n… and ${diff.rows.length - 20} more.` : '';
  return `${header}\n${lines.join('\n')}${more}`;
}

/** The preview / result text for a sync. Numbers come from the diff, never prose. */
export function renderCalendarSync(result: CalendarSyncResult): string {
  const { analysis } = result;
  const { window, read, diff } = analysis;
  const header =
    `Outlook calendar — ${window.label}: ${metricsLine(diff)}` +
    (read.complete ? '' : ' (The reader did not prove full coverage of the window.)');

  const lines: string[] = [header];

  if (result.preview && diff.missing.length > 0) {
    lines.push(`Scope: this preview covers ${describeProjects(diff.missing)}. Window: ${window.label}.`);
  }

  if (result.preview && diff.blocked.length > 0) {
    lines.push(
      `NOT created — excluded for a project-write-authority or occurrence-identity reason ` +
        `(${diff.blocked.length} meeting(s)):`,
      ...blockedLines(diff.blocked).slice(0, 5),
    );
  }

  if (diff.ambiguous.length > 0) {
    lines.push(
      `Not created — could not be safely matched to one project: ` +
        diff.ambiguous
          .slice(0, 3)
          .map((r) => `${r.meeting.subject} (${r.candidates.map((c) => c.projectName).join(' / ')})`)
          .join('; ') +
        '.',
    );
  }

  if (result.preview) {
    if (diff.missing.length === 0) {
      lines.push(
        diff.blocked.length > 0
          ? 'No meeting can be created — the rest are already in Dagatal, and the meeting(s) above are excluded. Nothing was changed.'
          : 'Nothing is missing — Dagatal already matches Outlook for this window. Nothing was changed.',
      );
      return lines.join('\n');
    }
    lines.push(`Would create ${diff.missing.length} event(s) in ${describeProjects(diff.missing)}:`);
    for (const row of diff.missing.slice(0, 10)) {
      lines.push(
        `• ${row.meeting.subject} — ${formatDate(row.meeting.startAt)} ${formatTime(row.meeting.startAt)} ` +
          `(project: ${row.projectName})`,
      );
    }
    lines.push(
      'Nothing has been created yet. A confirmed sync writes to ONE project: after the user confirms, ' +
        'call sync_calendar again with preview=false AND that project\'s id.',
    );
    return lines.join('\n');
  }

  if (result.outsideReviewedScope.length > 0) {
    lines.push(
      `${result.outsideReviewedScope.length} meeting(s) are NOT part of this approval (new or re-matched ` +
        'since it was reviewed) and were NOT created: ' +
        result.outsideReviewedScope.slice(0, 8).join(', ') +
        (result.outsideReviewedScope.length > 8 ? ', …' : '') +
        '. Run the preview again to review them.',
    );
  }

  const reviewed = result.reviewedOutcomes;
  const uncreatedReviewed = reviewed.filter((outcome) => outcome.state !== 'created');

  if (
    result.created.length === 0 &&
    result.failed.length === 0 &&
    result.blocked.length === 0 &&
    result.outsideReviewedScope.length === 0
  ) {
    if (reviewed.length === 0) {
      lines.push('Nothing was created — every missing event had already been synced. Nothing was changed.');
      return lines.join('\n');
    }
    if (uncreatedReviewed.every((outcome) => outcome.state === 'already_present')) {
      lines.push(
        'Nothing was created — every reviewed occurrence is already in Dagatal. Nothing was changed.',
      );
      return lines.join('\n');
    }
    lines.push('Nothing was created. Nothing was changed.');
  }

  if (result.created.length > 0) {
    lines.push(`Created ${result.created.length} event(s):`);
    for (const row of result.created) {
      lines.push(
        `• ${row.title} — ${formatDate(row.startAt)} ${formatTime(row.startAt)} (project: ${row.projectName}, ` +
          `Dagatal event id ${row.eventId})`,
      );
    }
    lines.push(
      result.verified
        ? 'Verified: each created event is in Dagatal carrying its Outlook identity, so it will never be created twice.'
        : 'Note: the event(s) were written but could not be read back for verification.',
    );
  }

  if (result.blocked.length > 0) {
    lines.push(`NOT created at write time — excluded (${result.blocked.length}):`);
    for (const row of result.blocked.slice(0, 5)) {
      lines.push(
        `• ${row.title} — project ${row.projectName || row.projectId || '(unknown)'}` +
          `${row.kind === 'identity' ? ' (occurrence identity)' : ''}: ${row.reason}`,
      );
    }
  }

  for (const failure of result.failed.slice(0, 5)) {
    lines.push(`• FAILED: ${failure.title} — ${failure.error}`);
  }

  if (uncreatedReviewed.length > 0) {
    lines.push(`Reviewed occurrences NOT created (${uncreatedReviewed.length}), with their exact reason:`);
    for (const outcome of uncreatedReviewed.slice(0, 10)) {
      lines.push(
        `• [${outcome.outlookEntryId}] ${outcome.title} — ${outcome.reason} (${outcome.state})`,
      );
    }
    if (uncreatedReviewed.length > 10) {
      lines.push(`… and ${uncreatedReviewed.length - 10} more reviewed occurrence(s) not created.`);
    }
  }
  return lines.join('\n');
}
