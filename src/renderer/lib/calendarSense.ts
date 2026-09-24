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
 *     carrying the same stable Outlook identity (`events.outlook_entry_id`).
 *     The model never counts.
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
import { appLog, appWarn } from '../store/useLogStore';
import { ipc } from './ipc';
import { formatDate, formatTime } from './dateFormat';
import { fetchCalendarBatch, type CalendarMeeting } from './calendarWatcher';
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

export type CalendarRowState = 'in_dagatal' | 'missing' | 'ambiguous' | 'unmatched';

export interface CalendarDiffRow {
  meeting: CalendarMeeting;
  state: CalendarRowState;
  projectId: string | null;
  projectName: string;
  matchedOn: string;
  candidates: Array<{ projectId: string; projectName: string }>;
  /** The existing Dagatal event, when `in_dagatal`. */
  eventId?: string;
}

export interface CalendarDiff {
  rows: CalendarDiffRow[];
  total: number;
  /** Rows with exactly one project (missing + already in Dagatal). */
  projectMatched: number;
  alreadyInDagatal: number;
  missing: CalendarDiffRow[];
  ambiguous: CalendarDiffRow[];
  unmatched: number;
}

/**
 * The computed difference. Pure: associations and the events index are inputs,
 * so the rule "missing = Outlook − existing outlookEntryId" is unit-testable
 * without Outlook, IPC or a clock.
 *
 * `eventsByProject` maps projectId → (outlookEntryId → eventId). The identity is
 * the PROVIDER id, never title/time (two real meetings can share a title and an
 * hour legitimately); an event without a provider id never satisfies it.
 */
export function computeCalendarDiff(input: {
  meetings: CalendarMeeting[];
  associations: MeetingAssociation[];
  eventsByProject: Map<string, Map<string, string>>;
  /** Restrict the result to one project's rows (never assumes it for writes). */
  projectId?: string;
}): CalendarDiff {
  const rows: CalendarDiffRow[] = [];
  const eventsFor = (projectId: string) => input.eventsByProject.get(projectId) ?? new Map<string, string>();

  for (let i = 0; i < input.meetings.length; i++) {
    const meeting = input.meetings[i];
    const association = input.associations[i];
    if (!meeting || !association) continue;

    let row: CalendarDiffRow;
    if (association.state === 'trusted' && association.projectId) {
      const existingEventId = eventsFor(association.projectId).get(meeting.entryId);
      row = {
        meeting,
        state: existingEventId ? 'in_dagatal' : 'missing',
        projectId: association.projectId,
        projectName: association.projectName,
        matchedOn: association.matchedOn,
        candidates: association.candidates,
        ...(existingEventId ? { eventId: existingEventId } : {}),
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

  const missing = scoped.filter((r) => r.state === 'missing');
  const ambiguous = scoped.filter((r) => r.state === 'ambiguous');
  return {
    rows: scoped,
    total: scoped.length,
    projectMatched: scoped.filter((r) => r.state === 'missing' || r.state === 'in_dagatal').length,
    alreadyInDagatal: scoped.filter((r) => r.state === 'in_dagatal').length,
    missing,
    ambiguous,
    unmatched: scoped.filter((r) => r.state === 'unmatched').length,
  };
}

// ── Orchestration ────────────────────────────────────────────────────────────

/** Minimal event shape the diff needs from `event_list`. */
export interface ExistingEvent {
  id: string;
  outlookEntryId?: string | null;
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

async function defaultEventsForProject(projectId: string): Promise<ExistingEvent[]> {
  try {
    const events = (await tauriAdapter.invoke<any[]>('event_list', { projectId })) || [];
    return events.map((e) => ({ id: String(e.id), outlookEntryId: e.outlookEntryId ?? null }));
  } catch (e) {
    appWarn('[CalendarSense]', 'Could not read Dagatal for a project', { projectId, error: String(e) });
    return [];
  }
}

export function buildEventsIndex(events: ExistingEvent[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const event of events) {
    const providerId = String(event.outlookEntryId ?? '').trim();
    // An event with no provider identity can never satisfy the identity check.
    // Falling back to title/time here is exactly the duplicate this exists to
    // prevent.
    if (providerId) index.set(providerId, event.id);
  }
  return index;
}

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

  return {
    ok: true,
    reason: '',
    window,
    read,
    diff: computeCalendarDiff({
      meetings: read.meetings,
      associations,
      eventsByProject,
      ...(scopeProjectId ? { projectId: scopeProjectId } : {}),
    }),
  };
}

function emptyDiff(): CalendarDiff {
  return { rows: [], total: 0, projectMatched: 0, alreadyInDagatal: 0, missing: [], ambiguous: [], unmatched: 0 };
}

// ── Creation ─────────────────────────────────────────────────────────────────

/**
 * The Dagatal payload for one Outlook occurrence. The date/time encoding is
 * EXACTLY what the `create_event` tool produces (start/end as the local instant,
 * times as `HH:MM`), so a synced meeting renders like any other event.
 */
export function eventPayloadForMeeting(meeting: CalendarMeeting, projectId: string): Record<string, unknown> {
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
    // The exactly-once identity. Also the dedup key the watcher checks.
    outlookEntryId: meeting.entryId,
  };
}

export interface CalendarSyncCreated {
  title: string;
  startAt: number;
  projectName: string;
  projectId: string;
  eventId: string;
  /** The provider identity the created event carries — the verification key. */
  outlookEntryId: string;
}

export interface CalendarSyncFailure {
  title: string;
  error: string;
}

export interface CalendarSyncResult {
  ok: boolean;
  reason: string;
  /** True when nothing was written (the default for a first call). */
  preview: boolean;
  analysis: CalendarAnalysis;
  created: CalendarSyncCreated[];
  failed: CalendarSyncFailure[];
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
  /** Restrict creation to one project. Never inferred from the active route. */
  projectId?: string;
}

/**
 * The ONE shared deterministic sync operation: read → ingest → associate →
 * diff → (on confirmation) create exactly the missing, trusted rows.
 */
export async function syncCalendarWindow(options: CalendarSyncOptions): Promise<CalendarSyncResult> {
  const preview = options.preview !== false;
  const analysis = await analyseCalendarWindow(options.window, options, options.projectId);
  if (!analysis.ok) {
    return { ok: false, reason: analysis.reason, preview, analysis, created: [], failed: [], verified: false };
  }

  let candidates = analysis.diff.missing;
  if (options.projectId) {
    // A scoped sync only ever creates rows the association engine itself placed
    // in that project. An ambiguous or elsewhere-matched meeting is reported,
    // never re-homed.
    candidates = candidates.filter((row) => row.projectId === options.projectId);
  }

  if (preview || candidates.length === 0) {
    return { ok: true, reason: '', preview, analysis, created: [], failed: [], verified: true };
  }

  const createEvent =
    options.createEvent ??
    ((payload: Record<string, unknown>) =>
      tauriAdapter.invoke<ExistingEvent>('event_create', payload).catch(() => null));

  const created: CalendarSyncCreated[] = [];
  const failed: CalendarSyncFailure[] = [];
  const verifiedProjects = new Map<string, Map<string, string>>();

  for (const row of candidates) {
    const projectId = row.projectId;
    if (!projectId) continue;

    // Identity is re-checked against a FRESH read immediately before the write:
    // a repeated confirmation, a restart in the middle, or the loop syncing the
    // same occurrence concurrently must all collapse onto one event.
    if (!verifiedProjects.has(projectId)) {
      const loadEvents = options.eventsForProject ?? defaultEventsForProject;
      verifiedProjects.set(projectId, buildEventsIndex(await loadEvents(projectId)));
    }
    const fresh = verifiedProjects.get(projectId)!;
    if (fresh.has(row.meeting.entryId)) {
      appLog('[CalendarSense]', 'Already in Dagatal at write time — skipped', {
        subject: row.meeting.subject,
        projectId,
      });
      continue;
    }

    try {
      const payload = eventPayloadForMeeting(row.meeting, projectId);
      const result = await createEvent(payload);
      if (!result?.id) {
        failed.push({ title: row.meeting.subject, error: 'the event was not created' });
        continue;
      }
      fresh.set(row.meeting.entryId, result.id);
      created.push({
        title: row.meeting.subject,
        startAt: row.meeting.startAt,
        projectName: row.projectName,
        projectId,
        eventId: result.id,
        outlookEntryId: row.meeting.entryId,
      });
    } catch (e) {
      failed.push({ title: row.meeting.subject, error: String(e) });
    }
  }

  // Verification reads the project's events back rather than trusting the create
  // return: "the write returned" and "the row is there with its identity" are
  // different facts, and the report must claim only the second.
  let verified = created.length > 0;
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

  if (created.length > 0) {
    appLog('[CalendarSense]', 'Calendar sync created events', {
      created: created.length,
      failed: failed.length,
      verified,
    });
  }

  return { ok: true, reason: '', preview, analysis, created, failed, verified };
}

// ── Reporting ────────────────────────────────────────────────────────────────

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
  if (diff.ambiguous.length > 0) parts.push(`${diff.ambiguous.length} could not be safely matched to one project`);
  if (diff.unmatched > 0) parts.push(`${diff.unmatched} with no project match`);
  return `${parts.join('; ')}.`;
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
      lines.push('Nothing is missing — Dagatal already matches Outlook for this window. Nothing was changed.');
      return lines.join('\n');
    }
    lines.push(`Would create ${diff.missing.length} event(s):`);
    for (const row of diff.missing.slice(0, 10)) {
      lines.push(
        `• ${row.meeting.subject} — ${formatDate(row.meeting.startAt)} ${formatTime(row.meeting.startAt)} ` +
          `(project: ${row.projectName})`,
      );
    }
    lines.push('Nothing has been created yet. Ask the user to confirm, then call sync_calendar again with preview=false.');
    return lines.join('\n');
  }

  if (result.created.length === 0 && result.failed.length === 0) {
    lines.push('Nothing was created — every missing event had already been synced. Nothing was changed.');
    return lines.join('\n');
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
  for (const failure of result.failed.slice(0, 5)) {
    lines.push(`• FAILED: ${failure.title} — ${failure.error}`);
  }
  return lines.join('\n');
}
