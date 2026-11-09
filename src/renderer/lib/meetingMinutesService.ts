/**
 * Meeting-minute attachments — the ONE way a document becomes the minutes of a
 * meeting, used by BOTH the Calendar UI and Atlas.
 *
 * Before this existed the app had no association between a calendar meeting and
 * its minutes at all: the details panel guessed by `projectId` + date, and
 * "attach the PDF minutes" was impossible — `meeting_minutes.data.attachments`
 * was a free-text field ("Fylgiskjöl") that only ever held a sentence. A user
 * who returned to last week's meeting to file the signed minutes had nowhere to
 * put them, and Atlas had no tool that could.
 *
 * The design keeps three things separate on purpose:
 *
 *   • the MEETING (calendar event) — date, time, attendees, status. Attaching a
 *     file must never touch any of these.
 *   • the MINUTES record (`meeting_minutes`) — the structured record, linked to
 *     the event by `sourceEventId` when it was started from one.
 *   • the FILE — bytes copied into the app's managed attachment folder, with a
 *     durable association stored in the minutes record's `data` JSON (no new
 *     table, no migration).
 *
 * Every write READS BACK what it wrote before reporting success (`wasApplied`
 * rule). Both surfaces call these functions, so there is one persistence path,
 * not two.
 */

import { tauriAdapter } from './tauriAdapter';
import { blockMutationForProjectId } from './projectAuthority';
import { toIsoDate } from './dateFormat';
import { encodeEvidenceValue } from './evidence/serialize';
import { occurrenceKey } from './eventEditability';
import {
  coerceMeeting,
  meetingNoteTitle,
  recordToMeeting,
  type MeetingFile,
  type MeetingMinutesData,
} from '../components/meetings/meetingMinutesTypes';
import type { MeetingMinutes as MeetingMinutesRecord } from './bindings';
import type { CalendarEvent, Project } from '@/shared/types';

// ── Pure helpers (no IPC) ─────────────────────────────────────────────────────

/**
 * Normalise a stored day value to `YYYY-MM-DD` WITHOUT a timezone shift, or ''
 * when it is absent/unusable.
 *
 * A date-only string is taken at face value — `new Date('2026-10-06')` is UTC
 * midnight and would render as 5 October on a machine behind UTC, which is
 * exactly the "minutes saved" marker appearing on the wrong day. Numbers are ms
 * epochs and ISO timestamps are reduced through the LOCAL calendar day.
 */
function normaliseDayKey(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return '';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : toIsoDate(d);
  }
  const s = String(value).trim();
  if (!s) return '';
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly) return isValidDayKey(s) ? s : '';
  // An ISO timestamp or any parseable string → its LOCAL calendar day.
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : toIsoDate(d);
}

/** True when `YYYY-MM-DD` is a real calendar date (rejects 2026-02-31, 2026-13-01). */
function isValidDayKey(key: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return false;
  const y = Number(m[1]); const mo = Number(m[2]); const da = Number(m[3]);
  const d = new Date(y, mo - 1, da);
  return d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === da;
}

/** The RAW stored blob of a record, parsed — free-form/legacy shapes included. */
function rawData(rec: Pick<MeetingMinutesRecord, 'data'>): any {
  let d: any = rec.data;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { return null; }
  }
  return d && typeof d === 'object' ? d : null;
}

/**
 * The genuine MEETING day (`YYYY-MM-DD`) a minutes record belongs to, or '' when
 * it has none.
 *
 * This NEVER substitutes the created/saved date: a record whose meeting date is
 * unknown contributes no marker, and the calendar must not claim minutes were
 * kept for a day nobody met. It reads the flattened `meetingDate` column first
 * (written from `data.date`), then the raw blob's `date`, then the legacy
 * `data.meetingDate` (a ms epoch). `createdAt` is deliberately never consulted.
 */
export function minutesMarkerDay(
  rec: Pick<MeetingMinutesRecord, 'data' | 'meetingDate'>,
): string {
  const column = normaliseDayKey((rec as any).meetingDate);
  if (column) return column;
  const d = rawData(rec);
  if (!d) return '';
  const date = normaliseDayKey(d.date);
  if (date) return date;
  return normaliseDayKey(d.meetingDate);
}

/**
 * The meeting day (YYYY-MM-DD) a minutes record belongs to, or '' when unknown.
 * The single owner of "which day is this minutes record about" — the matcher and
 * the calendar marker both ask it, so the two can never drift.
 */
export function minutesDay(
  rec: Pick<MeetingMinutesRecord, 'data' | 'meetingDate'>,
): string {
  return minutesMarkerDay(rec);
}

/** A `YYYY-MM-DD` key → a LOCAL Date at noon, so DayPicker's local-day match is
 *  exact and DST can never move it to the previous/next day. */
export function localDayFromKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The calendar's "minutes saved" marker dates — one per DISTINCT genuine meeting
 * day. Built from `minutesMarkerDay`, so the marker always shows on the day the
 * meeting happened and never on the day the minutes were created, analysed,
 * edited or saved. Several records on one day collapse to a single marker.
 */
export function meetingMinutesMarkerDates(
  records: Array<Pick<MeetingMinutesRecord, 'data' | 'meetingDate'>>,
): Date[] {
  const seen = new Set<string>();
  const out: Date[] = [];
  for (const rec of records) {
    const key = minutesMarkerDay(rec);
    if (!key || seen.has(key)) continue;
    const d = localDayFromKey(key);
    if (!d) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

export function recordFiles(rec: Pick<MeetingMinutesRecord, 'data'>): MeetingFile[] {
  try {
    return coerceMeeting(rec.data ?? {}).files ?? [];
  } catch {
    return [];
  }
}

/** The calendar-event id a minutes record is explicitly linked to, if any. */
export function recordSourceEventId(rec: Pick<MeetingMinutesRecord, 'data'>): string | undefined {
  try {
    return coerceMeeting(rec.data ?? {}).sourceEventId;
  } catch {
    return undefined;
  }
}

export type MinutesMatchKind = 'exact' | 'heuristic' | 'ambiguous' | 'none';

export interface MinutesMatch {
  kind: MinutesMatchKind;
  /** The record to attach to (exact or a single heuristic candidate). */
  record?: MeetingMinutesRecord;
  /** All candidates that matched — non-empty for `ambiguous`. */
  candidates: MeetingMinutesRecord[];
}

/**
 * Which minutes record (if any) belongs to this meeting.
 *
 * Exact `sourceEventId` beats any heuristic. A single same-project/same-day
 * record is used as a fallback so pre-association rows keep working, but TWO or
 * more same-day candidates are `ambiguous` and the caller must ask — attaching
 * to the wrong meeting's minutes is exactly the kind of silent wrong-row write
 * this codebase refuses elsewhere.
 */
export function matchMinutesForEvent(
  records: MeetingMinutesRecord[],
  event: Pick<CalendarEvent, 'id' | 'startDate' | 'projectId'>,
): MinutesMatch {
  // The EXACT link first, against the stable occurrence key (a real event's own
  // id, or `<series>#<day>` for a virtual occurrence whose display id is
  // regenerated per expansion). An older record that stored the raw display id
  // for a virtual occurrence cannot match this, and falls through to the
  // same-project/same-day heuristic below.
  const key = occurrenceKey(event);
  const exact = records.filter((r) => recordSourceEventId(r) === key);
  if (exact.length === 1) return { kind: 'exact', record: exact[0], candidates: exact };
  if (exact.length > 1) return { kind: 'ambiguous', candidates: exact };

  // Same-project/same-day fallback — for records created BEFORE the exact
  // association existed, which carry NO `sourceEventId`. A record that IS
  // explicitly linked (to another occurrence of the same series, or to a
  // different series on the same day) is NOT a heuristic candidate: claiming it
  // here is precisely how "add minutes to this occurrence" would silently land
  // on another meeting that happens to share the date.
  const day = toIsoDate(new Date(event.startDate));
  const heuristic = records.filter(
    (r) =>
      !recordSourceEventId(r) &&
      (r.projectId ?? '') === (event.projectId ?? '') &&
      minutesDay(r) === day,
  );
  if (heuristic.length === 1) return { kind: 'heuristic', record: heuristic[0], candidates: heuristic };
  if (heuristic.length > 1) return { kind: 'ambiguous', candidates: heuristic };
  return { kind: 'none', candidates: [] };
}

/** New minutes seeded from a calendar event — the meeting's own facts, once. */
export function seedMinutesFromEvent(
  event: Pick<CalendarEvent, 'title' | 'startDate' | 'startTime' | 'endTime' | 'location' | 'attendees'>,
  project: Pick<Project, 'name'> & { projectNr?: string } | undefined,
  lang: 'is' | 'en' = 'is',
): MeetingMinutesData {
  const startDate = new Date(event.startDate);
  const pad = (n: number) => String(n).padStart(2, '0');
  const asTime = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  return {
    ...coerceMeeting({ language: lang }),
    meetingTitle: event.title || (lang === 'is' ? 'Fundur' : 'Meeting'),
    date: toIsoDate(startDate),
    projectName: project?.name ?? '',
    projectNo: project?.projectNr ?? '',
    location: event.location ?? '',
    timeStart: typeof event.startTime === 'number' ? asTime(event.startTime) : '',
    timeEnd: typeof event.endTime === 'number' ? asTime(event.endTime) : '',
    attendees: (event.attendees ?? []).map((name, i) => ({
      id: `a-${i}`,
      name: String(name),
      company: '',
      email: '',
      phone: '',
      present: true,
    })),
    sourceEventId: undefined, // set by the caller that links it
    files: [],
  };
}

// ── Meeting discovery for Atlas (pure) ────────────────────────────────────────

export interface MeetingQuery {
  id?: string;
  title?: string;
  /** YYYY-MM-DD or a ms epoch. */
  date?: string | number;
  projectId?: string;
}

export type MeetingResolution =
  | { kind: 'resolved'; event: CalendarEvent }
  | { kind: 'ambiguous'; candidates: CalendarEvent[] }
  | { kind: 'not-found' };

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

/**
 * Resolve WHICH meeting a request means, before any mutation. An exact id wins;
 * otherwise an exact (case-insensitive) title, optionally narrowed by date and
 * project. Anything that leaves two or more possibilities is `ambiguous` and
 * the caller must ask — never guess the meeting an attachment lands on.
 */
export function resolveMeetingForRequest(events: CalendarEvent[], query: MeetingQuery): MeetingResolution {
  const id = norm(query.id);
  if (id) {
    const byId = events.find((e) => norm(e.id) === id);
    return byId ? { kind: 'resolved', event: byId } : { kind: 'not-found' };
  }

  const title = norm(query.title);
  if (!title) return { kind: 'not-found' };

  let candidates = events.filter((e) => norm(e.title) === title);
  // Loose containment is a fallback only when the exact pass found nothing and
  // the requested title is long enough to be a real name, not a fragment.
  if (candidates.length === 0 && title.length >= 6) {
    candidates = events.filter((e) => norm(e.title).includes(title));
  }

  if (query.projectId) {
    const scoped = candidates.filter((e) => (e.projectId ?? '') === query.projectId);
    if (scoped.length > 0) candidates = scoped;
  }

  if (query.date !== undefined && query.date !== null && query.date !== '') {
    const wanted = typeof query.date === 'number' ? toIsoDate(new Date(query.date)) : String(query.date).slice(0, 10);
    const onDay = candidates.filter((e) => toIsoDate(new Date(e.startDate)) === wanted);
    if (onDay.length > 0) candidates = onDay;
  }

  if (candidates.length === 1) return { kind: 'resolved', event: candidates[0] };
  if (candidates.length > 1) return { kind: 'ambiguous', candidates };
  return { kind: 'not-found' };
}

// ── IPC: the write path both surfaces share ───────────────────────────────────

export interface AttachResult {
  record: MeetingMinutesRecord;
  file: MeetingFile;
}

interface StoredAttachment {
  name: string;
  storedPath: string;
  type: string;
  size: number;
}

/**
 * Copy a picked file into the app's managed attachment folder.
 *
 * Reuses the ONE existing attachment store (`task:storeAttachments`, the same
 * command the task dialogs use) with a meeting-scoped key, so the containment
 * rules — refuse a path component that climbs, dedupe a colliding filename —
 * are the ones already proven for tasks. There is deliberately no second
 * attachment subsystem.
 */
export async function storeMeetingFile(meetingKey: string, filePath: string): Promise<StoredAttachment> {
  const stored = await tauriAdapter.invoke<StoredAttachment[]>('task:storeAttachments', {
    taskId: `meeting_${meetingKey}`,
    filePaths: [filePath],
  });
  if (!Array.isArray(stored) || stored.length === 0 || !stored[0]?.storedPath) {
    throw new Error('The file could not be copied into the app.');
  }
  return stored[0];
}

// ── Notebook source references (Stage C) ─────────────────────────────────────

export interface NotebookSourceRef {
  documentId: string;
  assetId?: string;
  knowledgeBaseId?: string;
  name: string;
  path?: string;
  /** `managed` = app-owned source_assets copy; `original` = the upload-recorded file. */
  sourceKind?: 'managed' | 'original';
  size?: number;
  sha256?: string;
}

/**
 * Resolve a Notebook document to its app-owned source, scoped to ONE project.
 *
 * Read-only. The Rust command enforces that the document's notebook is linked to
 * the project and that the file is the app's managed `source_assets` copy. It
 * throws on a refusal, so no caller can link a document it could not prove.
 */
export async function resolveNotebookSource(
  documentId: string,
  projectId: string,
): Promise<NotebookSourceRef> {
  if (!documentId || !projectId) {
    throw new Error('Choose a Notebook document and the project it belongs to. Nothing was changed.');
  }
  const res = await tauriAdapter.invoke<any>('knowledgebase_document_source', {
    docId: documentId,
    projectId,
  });
  if (!res || res.found !== true) {
    const reason = String(res?.reason ?? 'The document is not a source in this project.');
    throw new Error(`${reason} Nothing was changed.`);
  }
  return {
    documentId: String(res.documentId || documentId),
    assetId: res.assetId ? String(res.assetId) : undefined,
    knowledgeBaseId: res.knowledgeBaseId ? String(res.knowledgeBaseId) : undefined,
    name: String(res.name || 'Document'),
    path: res.path ? String(res.path) : undefined,
    sourceKind: res.sourceKind === 'managed' ? 'managed' : res.sourceKind === 'original' ? 'original' : undefined,
    size: typeof res.sizeBytes === 'number' ? res.sizeBytes : undefined,
    sha256: res.sha256 ? String(res.sha256) : undefined,
  };
}

function fileTypeFromName(name: string): string {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) return 'image';
  if (['mp3', 'wav', 'm4a', 'ogg'].includes(ext)) return 'audio';
  if (['mp4', 'mov', 'webm', 'mkv'].includes(ext)) return 'video';
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'xlsx', 'xls', 'csv'].includes(ext)) return 'document';
  return 'file';
}

/** The reference record stored in `data.files[]` — no byte copy. */
export function notebookFileFromSource(
  source: NotebookSourceRef,
  addedBy: 'user' | 'atlas' = 'user',
): MeetingFile {
  return {
    id: `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: source.name,
    sourceDocumentId: source.documentId,
    assetId: source.assetId,
    source: 'notebook',
    size: source.size,
    type: fileTypeFromName(source.name),
    addedAt: Date.now(),
    addedBy,
  };
}

/**
 * Link an already-uploaded Notebook document to a minutes record BY REFERENCE.
 *
 * The document's stored source is not copied; duplicate links are detected and
 * reported instead of creating a second association. The association is written
 * and then READ BACK — nothing is announced unless it persisted.
 */
export async function attachNotebookDocumentToRecord(
  recordId: string,
  sourceRef: { projectId: string; documentId: string },
  opts: { addedBy?: 'user' | 'atlas'; resolved?: NotebookSourceRef } = {},
): Promise<AttachResult & { alreadyLinked: boolean }> {
  if (!recordId) throw new Error('No meeting minutes record to attach to.');
  // The ONE project lifecycle policy: a Frozen/Closed (or unreadable) project
  // is readable but not mutable. Linking a file is a mutation.
  const lifecycleRefusal = await blockMutationForProjectId(sourceRef.projectId);
  if (lifecycleRefusal) throw new Error(lifecycleRefusal.content);
  const source =
    opts.resolved ?? (await resolveNotebookSource(sourceRef.documentId, sourceRef.projectId));
  const current = await tauriAdapter.invoke<MeetingMinutesRecord | null>('meetingMinutes:get', { id: recordId });
  if (!current) throw new Error('The meeting minutes record no longer exists.');

  const data = coerceMeeting(current.data ?? {});
  const existing = (data.files ?? []).find((f) => f.sourceDocumentId === source.documentId);
  if (existing) {
    // Already linked: report the existing association and write NOTHING.
    return { record: current, file: existing, alreadyLinked: true };
  }

  const file = notebookFileFromSource(source, opts.addedBy);
  const files: MeetingFile[] = [...(data.files ?? []), file];
  await tauriAdapter.invoke('meetingMinutes:update', {
    id: recordId,
    data: {
      data: {
        ...data,
        files,
        sourceDocumentId: data.sourceDocumentId ?? source.documentId,
      },
    },
  });

  const after = await tauriAdapter.invoke<MeetingMinutesRecord | null>('meetingMinutes:get', { id: recordId });
  const persisted = after
    ? recordFiles(after).some((f) => f.id === file.id && f.sourceDocumentId === source.documentId)
    : false;
  if (!after || !persisted) {
    throw new Error('The Notebook link was not saved — nothing was changed.');
  }
  return { record: after, file, alreadyLinked: false };
}

/**
 * The ONE entry point for "use this Notebook document as this meeting's minutes":
 * ensure a minutes record exists for the meeting, then link the document by
 * reference. No second ingestion, no byte copy, no calendar change.
 */
export async function attachNotebookDocumentToMeeting(
  event: CalendarEvent,
  sourceRef: { projectId: string; documentId: string },
  opts: {
    addedBy?: 'user' | 'atlas';
    project?: Pick<Project, 'name'> & { projectNr?: string };
    records: MeetingMinutesRecord[];
  },
): Promise<{ record: MeetingMinutesRecord; file: MeetingFile; created: boolean; alreadyLinked: boolean }> {
  const projectId = sourceRef.projectId;
  if (!projectId) {
    throw new Error('Choose the project this meeting document belongs to. Nothing was changed.');
  }
  if (event.projectId && event.projectId !== projectId) {
    throw new Error(
      'That meeting belongs to a different project, so the Notebook document was not linked. Nothing was changed.',
    );
  }
  // A Frozen/Closed project is readable, not mutable — including when the link
  // would create the minutes record as well as the association.
  const lifecycleRefusal = await blockMutationForProjectId(projectId);
  if (lifecycleRefusal) throw new Error(lifecycleRefusal.content);
  const match = matchMinutesForEvent(opts.records, event);
  if (match.kind === 'ambiguous') {
    throw new Error(
      'More than one set of minutes matches that meeting — say which one to attach to. Nothing was changed.',
    );
  }
  const source = await resolveNotebookSource(sourceRef.documentId, projectId);

  const record = match.record;
  if (!record) {
    const data = seedMinutesFromEvent(event, opts.project ?? undefined, 'is');
    // The association is the STABLE occurrence key, never the client's
    // `-recur-<n>` display id (see attachFileToMeeting).
    data.sourceEventId = occurrenceKey(event);
    data.sourceDocumentId = source.documentId;
    data.files = [notebookFileFromSource(source, opts.addedBy)];
    const created = await tauriAdapter.invoke<MeetingMinutesRecord>('meetingMinutes:create', {
      data: {
        projectId: event.projectId ?? projectId,
        title: meetingNoteTitle(data) || event.title,
        summary: '',
        data,
      },
    });
    if (!created?.id) throw new Error('The meeting minutes record could not be created — nothing was changed.');
    const after = await tauriAdapter.invoke<MeetingMinutesRecord | null>('meetingMinutes:get', { id: created.id });
    const file = after
      ? recordFiles(after).find((f) => f.sourceDocumentId === source.documentId)
      : undefined;
    if (!after || !file) {
      throw new Error('The Notebook link was not saved — nothing was changed.');
    }
    return { record: after, file, created: true, alreadyLinked: false };
  }

  const linked = await attachNotebookDocumentToRecord(record.id, sourceRef, {
    addedBy: opts.addedBy,
    resolved: source,
  });
  return {
    record: linked.record,
    file: linked.file,
    created: false,
    alreadyLinked: linked.alreadyLinked,
  };
}

/**
 * Attach a file to a minutes record and READ IT BACK. Throws if the association
 * did not persist, so no caller can announce an attachment that is not there.
 */
export async function attachFileToRecord(
  recordId: string,
  filePath: string,
  opts: { addedBy?: 'user' | 'atlas' } = {},
): Promise<AttachResult> {
  if (!recordId) throw new Error('No meeting minutes record to attach to.');
  const current = await tauriAdapter.invoke<MeetingMinutesRecord | null>('meetingMinutes:get', { id: recordId });
  if (!current) throw new Error('The meeting minutes record no longer exists.');

  const stored = await storeMeetingFile(recordId, filePath);
  const data = coerceMeeting(current.data ?? {});
  const files: MeetingFile[] = [...(data.files ?? [])];
  const file: MeetingFile = {
    id: `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: stored.name,
    storedPath: stored.storedPath,
    size: stored.size,
    type: stored.type,
    addedAt: Date.now(),
    addedBy: opts.addedBy ?? 'user',
  };
  files.push(file);

  await tauriAdapter.invoke('meetingMinutes:update', {
    id: recordId,
    data: { data: { ...data, files } },
  });

  // Read back — the association must survive the round trip.
  const after = await tauriAdapter.invoke<MeetingMinutesRecord | null>('meetingMinutes:get', { id: recordId });
  const persisted = after ? recordFiles(after).some((f) => f.id === file.id) : false;
  if (!after || !persisted) {
    throw new Error('The attachment was not saved — nothing was changed.');
  }
  return { record: after, file };
}

/** Remove one attachment, with read-back verification. Best-effort byte delete. */
export async function removeFileFromRecord(recordId: string, fileId: string): Promise<MeetingMinutesRecord> {
  const current = await tauriAdapter.invoke<MeetingMinutesRecord | null>('meetingMinutes:get', { id: recordId });
  if (!current) throw new Error('The meeting minutes record no longer exists.');
  const data = coerceMeeting(current.data ?? {});
  const files = (data.files ?? []).filter((f) => f.id !== fileId);
  const removed = (data.files ?? []).find((f) => f.id === fileId);

  await tauriAdapter.invoke('meetingMinutes:update', {
    id: recordId,
    data: { data: { ...data, files } },
  });

  if (removed?.storedPath) {
    // Bytes: best-effort. The association is what matters and it is already gone.
    try {
      await tauriAdapter.invoke('task:deleteAttachment', { storedPath: removed.storedPath });
    } catch { /* already deleted, or outside the folder — nothing to do */ }
  }

  const after = await tauriAdapter.invoke<MeetingMinutesRecord | null>('meetingMinutes:get', { id: recordId });
  if (!after || recordFiles(after).some((f) => f.id === fileId)) {
    throw new Error('The attachment could not be removed — nothing was changed.');
  }
  return after;
}

/**
 * Open a meeting file: a referenced Notebook source, or a copied legacy file.
 *
 * A reference is opened through the project-scoped Rust resolver, so only the
 * app's own managed `source_assets` copy can be opened — never an arbitrary
 * path. A legacy `string` argument keeps the old copied-file behaviour.
 */
export async function openMeetingFile(
  fileOrPath: MeetingFile | string,
  opts: { projectId?: string } = {},
): Promise<void> {
  if (typeof fileOrPath === 'string') {
    await tauriAdapter.invoke('task:openAttachment', { storedPath: fileOrPath });
    return;
  }
  const file = fileOrPath;
  if (file.sourceDocumentId) {
    if (!opts.projectId) throw new Error('The Notebook source needs its project to open.');
    await tauriAdapter.invoke('knowledgebase_open_document_source', {
      docId: file.sourceDocumentId,
      projectId: opts.projectId,
    });
    return;
  }
  if (file.storedPath) {
    await tauriAdapter.invoke('task:openAttachment', { storedPath: file.storedPath });
    return;
  }
  throw new Error('This document reference has no openable file.');
}

/**
 * The one entry point Atlas and the UI both use: make sure a minutes record
 * exists for this meeting (creating an event-linked one if none does), then
 * attach the file to it. Returns the meeting, the record and the file.
 */
export async function attachFileToMeeting(
  event: CalendarEvent,
  filePath: string,
  opts: { addedBy?: 'user' | 'atlas'; project?: Pick<Project, 'name'> & { projectNr?: string }; records: MeetingMinutesRecord[] },
): Promise<{ record: MeetingMinutesRecord; file: MeetingFile; created: boolean }> {
  const match = matchMinutesForEvent(opts.records, event);
  if (match.kind === 'ambiguous') {
    throw new Error(
      'More than one set of minutes matches that meeting — say which one to attach to. Nothing was changed.',
    );
  }

  let record = match.record;
  let created = false;
  if (!record) {
    const data = seedMinutesFromEvent(event, opts.project ?? undefined, 'is');
    // The association is the STABLE occurrence key, never the client's
    // `-recur-<n>` display id (regenerated on every expansion) and never a
    // same-date guess. For a real event the key is the event's own id, exactly
    // as before, so existing rows keep matching.
    data.sourceEventId = occurrenceKey(event);
    // `meeting_minutes_create(data)` takes ONE command argument named `data`;
    // the adapter passes an object that already contains a `data` key straight
    // through, so the wrapper must be explicit. Without it Rust receives only
    // the blob and the project/title are silently lost.
    record = await tauriAdapter.invoke<MeetingMinutesRecord>('meetingMinutes:create', {
      data: {
        projectId: event.projectId ?? null,
        title: meetingNoteTitle(data) || event.title,
        summary: '',
        // An OBJECT, like the UI dialog sends: Rust flattens `data.date` /
        // `data.meetingTitle` into their columns, which a pre-stringified blob
        // would double-encode and make unreadable.
        data,
      },
    });
    if (!record?.id) throw new Error('The meeting minutes record could not be created — nothing was changed.');
    created = true;
  }

  const result = await attachFileToRecord(record.id, filePath, { addedBy: opts.addedBy });
  return { record: result.record, file: result.file, created };
}

/** Human-readable meeting label for confirmations and disambiguation lists. */
export function describeMeeting(event: CalendarEvent): string {
  const day = toIsoDate(new Date(event.startDate));
  return `"${event.title}" on ${day} (id: ${event.id})`;
}

// ── Reading minutes back (Atlas) ─────────────────────────────────────────────

/**
 * Deterministic recency: the MEETING day decides, never insertion order.
 *
 * A record whose meeting date is unknown cannot claim to be the latest — it
 * sorts after every record that has a real date, and ties fall back to
 * `createdAt` and then the id so two saves at one instant are stable. This is
 * the rule the Notebook question "what is in the LATEST minutes?" needs: the
 * database's `ORDER BY created_at` answers a different question.
 */
export function compareMinutesRecency(
  a: Pick<MeetingMinutesRecord, 'id' | 'createdAt'> & { data?: unknown; meetingDate?: string },
  b: Pick<MeetingMinutesRecord, 'id' | 'createdAt'> & { data?: unknown; meetingDate?: string },
): number {
  const aDay = minutesDay(a as MeetingMinutesRecord);
  const bDay = minutesDay(b as MeetingMinutesRecord);
  if (aDay !== bDay) {
    if (!aDay) return 1;
    if (!bDay) return -1;
    return aDay < bDay ? 1 : -1; // ISO days compare lexicographically
  }
  const aCreated = Number(a.createdAt) || 0;
  const bCreated = Number(b.createdAt) || 0;
  if (aCreated !== bCreated) return bCreated - aCreated;
  return String(b.id).localeCompare(String(a.id));
}

export function latestMeetingMinutes<T extends Pick<MeetingMinutesRecord, 'id' | 'createdAt'> & { data?: unknown; meetingDate?: string }>(
  records: T[],
): T | null {
  if (!records || records.length === 0) return null;
  return [...records].sort(compareMinutesRecency)[0] ?? null;
}

export interface MinutesForModel {
  id: string;
  /** `YYYY-MM-DD`, or '' when the record genuinely has no meeting date. */
  day: string;
  title: string;
  itemCount: number;
  /** True only when the record actually carries readable minutes text. */
  hasContent: boolean;
  text: string;
}

function capText(value: string, max: number): string {
  if (value.length <= max) return value;
  // Array.from splits by code point, so an Icelandic letter is never cut in
  // half (and an emoji is not either).
  return `${Array.from(value).slice(0, max).join('')}…`;
}

/**
 * Render ONE meeting-minutes record as grounded text for the model.
 *
 * It states its record TYPE first (a `meeting_minutes` row is not an artifact —
 * the live failure passed this id to `read_artifact`), then the authoritative
 * meeting day, the attendees and every item's content. When the record exists
 * but carries no item text it says so; it never lets metadata stand in for
 * minutes that were never saved.
 */
export function formatMinutesForModel(
  rec: MeetingMinutesRecord,
  opts: { projectName?: string; maxChars?: number } = {},
): MinutesForModel {
  const data = recordToMeeting(rec);
  const day = minutesDay(rec);
  const title = data.meetingTitle || rec.title || rec.meetingNo || 'Meeting minutes';
  const maxChars = Math.max(1000, opts.maxChars ?? 14_000);

  const lines: string[] = [];
  lines.push('Meeting-minutes record — record type: MEETING MINUTES (meeting_minutes). This is NOT an artifact and NOT a communication.');
  lines.push(`ID: ${rec.id}`);
  lines.push(`Title: ${encodeEvidenceValue(title, 300)}`);
  if (data.meetingNo) lines.push(`Meeting no.: ${encodeEvidenceValue(data.meetingNo, 40)}${data.meetingNoUnverified ? ' (unverified)' : ''}`);
  lines.push(`Meeting date: ${day || 'not recorded'}`);
  if (opts.projectName) lines.push(`Project: ${encodeEvidenceValue(opts.projectName, 200)}`);
  if (data.location) lines.push(`Location: ${encodeEvidenceValue(data.location, 200)}`);
  const time = [data.timeStart, data.timeEnd].filter(Boolean).join('–');
  if (time) lines.push(`Time: ${encodeEvidenceValue(time, 40)}`);

  const attendees = (data.attendees ?? [])
    .filter((a) => a && (a.name || a.company))
    .map((a) => {
      const who = encodeEvidenceValue([a.name, a.company].filter(Boolean).join(', '), 200);
      return `${who}${a.present === false ? ' (absent)' : ''}`;
    });
  if (attendees.length > 0) lines.push(`Attendees (${attendees.length}): ${attendees.join('; ')}`);

  const items = data.items ?? [];
  if (items.length > 0) {
    lines.push('');
    lines.push(`Items (${items.length}):`);
    for (const item of items) {
      const heading = [item.itemNo, item.topic]
        .filter(Boolean)
        .map((part) => encodeEvidenceValue(part, 300))
        .join(' ');
      lines.push(`${heading || '(item)'}${item.isNew ? ' [new]' : ''}`);
      if (item.content) lines.push(`  ${encodeEvidenceValue(item.content, 3000)}`);
      const meta = [
        item.actionBy ? `action by ${encodeEvidenceValue(item.actionBy, 120)}` : '',
        item.dateRequired ? `required by ${encodeEvidenceValue(item.dateRequired, 80)}` : '',
      ].filter(Boolean);
      if (meta.length > 0) lines.push(`  ${meta.join('; ')}`);
    }
  }

  const dataSummary = typeof (data as any).summary === 'string' ? String((data as any).summary) : '';
  const summary = rec.summary || dataSummary;
  if (summary) {
    lines.push(`\nSummary: ${encodeEvidenceValue(summary, 3000)}`);
  }
  if (data.nextMeeting) lines.push(`Next meeting: ${encodeEvidenceValue(data.nextMeeting, 300)}`);
  if (data.minutedBy) lines.push(`Minuted by: ${encodeEvidenceValue(data.minutedBy, 120)}`);

  const files = recordFiles(rec);
  if (files.length > 0) {
    lines.push(
      `Attached documents (${files.length}): ${files
        .map((f) => `${encodeEvidenceValue(f.name, 200)}${f.sourceDocumentId ? ' (Notebook source)' : ''}`)
        .join('; ')} — the file content is not extracted here; only the record above is readable.`,
    );
  }

  const hasContent = items.some((i) => Boolean(i.content || i.topic)) || Boolean(summary);
  if (!hasContent) {
    lines.push('');
    lines.push('Content: this record has NO item text and no summary. Only its metadata (id, date, title) is available.');
  }

  const text = capText(lines.join('\n'), maxChars);
  return { id: rec.id, day, title, itemCount: items.length, hasContent, text };
}

