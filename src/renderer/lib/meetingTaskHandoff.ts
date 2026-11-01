/**
 * ONE ATLAS Increment 1D — the meeting-to-task chat handoff.
 *
 * A user asks ONE ATLAS to review a meeting's minutes and show the proposed
 * tasks. The application — not the model — decides WHICH project and WHICH
 * meeting that means, then hands the resolved identity to the EXISTING P-11
 * review surface.
 *
 * What this module does NOT do, deliberately:
 *   • it never extracts tasks (P-10 owns that);
 *   • it never creates a proposal (P-8a owns that);
 *   • it never creates a task (P-9 owns that, after one explicit approval);
 *   • it never calls a provider, so opening a handoff cannot spend a model call;
 *   • it never trusts an id from the model or from persisted chat metadata.
 *
 * Resolution reuses the ONE existing meeting resolver
 * (`resolveMinutesTarget` in `meetingMinutesEdit.ts`, which owns the matching
 * rules for id / title / meeting date) and the ONE owner of "which day is this
 * minutes record about" (`minutesDay`). "Latest" is decided by the real MEETING
 * date, never by insertion order, and a tie on the newest date is refused rather
 * than silently resolved.
 *
 * Persisted handoff metadata is a DISPLAY POINTER only. `revalidate…` re-reads
 * the meeting and its project before the review surface may be opened; the
 * approval path itself (P-9/P-12) revalidates again at execution time.
 */

import type { MeetingMinutes } from './bindings';
import { ipc } from './ipc';
import {
  minutesLabel,
  normaliseMinutesText,
  resolveMinutesTarget,
  type MinutesCandidate,
} from './meetingMinutesEdit';
import { localDayFromKey, minutesDay } from './meetingMinutesService';
import { formatDate } from './dateFormat';

// ── The handoff contract ─────────────────────────────────────────────────────

export const MEETING_REVIEW_HANDOFF_VERSION = 1;

/**
 * The typed chat handoff. It carries identity and presentation values only.
 * Every value was produced by the application after a successful resolution;
 * none of it is authority for approval, proposal creation or task application.
 */
export interface MeetingReviewHandoffV1 {
  version: 1;
  projectId: string;
  projectName: string;
  meetingId: string;
  meetingTitle: string;
  /** `YYYY-MM-DD`, or '' when the record genuinely has no meeting date. */
  meetingDate: string;
  /** When the user asked for the review (epoch ms). */
  selectedAt: number;
}

export function buildMeetingReviewHandoff(input: {
  projectId: string;
  projectName: string;
  meeting: Pick<MeetingMinutes, 'id' | 'title' | 'meetingTitle' | 'data' | 'meetingDate'>;
  now?: number;
}): MeetingReviewHandoffV1 | null {
  const projectId = String(input.projectId ?? '').trim();
  const meetingId = String(input.meeting?.id ?? '').trim();
  if (!projectId || !meetingId) return null;
  const record = input.meeting as MinutesCandidate;
  return {
    version: MEETING_REVIEW_HANDOFF_VERSION,
    projectId,
    projectName: String(input.projectName ?? '').trim(),
    meetingId,
    meetingTitle: meetingTitleOf(record),
    meetingDate: minutesDay(record as MeetingMinutes),
    selectedAt: Number.isFinite(input.now) ? Number(input.now) : Date.now(),
  };
}

/**
 * Strict reader for persisted message metadata. Anything that is not a complete
 * v1 handoff renders nothing — a stale or hand-edited shape must never become a
 * project/meeting pointer.
 */
export function readMeetingReviewHandoff(value: unknown): MeetingReviewHandoffV1 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.version !== MEETING_REVIEW_HANDOFF_VERSION) return null;
  const projectId = typeof row.projectId === 'string' ? row.projectId.trim() : '';
  const meetingId = typeof row.meetingId === 'string' ? row.meetingId.trim() : '';
  if (!projectId || !meetingId) return null;
  const projectName = typeof row.projectName === 'string' ? row.projectName : '';
  const meetingTitle = typeof row.meetingTitle === 'string' ? row.meetingTitle : '';
  const meetingDate = typeof row.meetingDate === 'string' ? row.meetingDate : '';
  const selectedAt = typeof row.selectedAt === 'number' && Number.isFinite(row.selectedAt)
    ? row.selectedAt
    : 0;
  return {
    version: 1,
    projectId,
    projectName,
    meetingId,
    meetingTitle,
    meetingDate,
    selectedAt,
  };
}

export function meetingTitleOf(record: MinutesCandidate): string {
  return String(record?.title || record?.meetingTitle || '').trim() || '(untitled minutes)';
}

/** The display day for a handoff, or '' when the record has none. */
export function handoffDayLabel(handoff: Pick<MeetingReviewHandoffV1, 'meetingDate'>): string {
  const key = String(handoff?.meetingDate ?? '').trim();
  if (!key) return '';
  const day = localDayFromKey(key);
  return day ? formatDate(day.getTime()) : key;
}

// ── Project + meeting resolution ────────────────────────────────────────────

export interface MeetingReviewSelectionInput {
  /** The operator's own instruction half. */
  message: string;
  projectId: string;
  projectName: string;
  /** The rows of THIS project only, as read from `meetingMinutes:list`. */
  meetings: readonly MeetingMinutes[];
}

export type MeetingReviewSelectionBasis = 'id' | 'date' | 'title' | 'latest';

export type MeetingReviewSelection =
  | {
      kind: 'resolved';
      meeting: MeetingMinutes;
      basis: MeetingReviewSelectionBasis;
      handoff: MeetingReviewHandoffV1;
    }
  | { kind: 'no-meetings'; message: string }
  | { kind: 'ambiguous'; message: string; candidates: MeetingMinutes[] }
  | { kind: 'not-found'; message: string }
  | { kind: 'missing-reference'; message: string };

const UUID_TOKEN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_DAY_TOKEN = /(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/g;

/** A short meeting title cannot prove "this is the meeting the user meant". */
const MIN_MEETING_TITLE_CHARS = 8;

function labelsOf(record: MinutesCandidate): string[] {
  return [
    record.title,
    record.meetingTitle,
    [record.meetingTitle, record.meetingNo].filter(Boolean).join(' '),
    [record.title, record.meetingNo].filter(Boolean).join(' '),
  ]
    .map((value) => String(value ?? '').trim())
    .filter((value) => normaliseMinutesText(value).length >= MIN_MEETING_TITLE_CHARS);
}

function candidateList(candidates: readonly MeetingMinutes[], limit = 25): string {
  return candidates
    .slice(0, limit)
    .map((record) => `- "${minutesLabel(record as MinutesCandidate)}"`)
    .join('\n');
}

function scopeToProject(
  meetings: readonly MeetingMinutes[],
  projectId: string
): MeetingMinutes[] {
  return meetings.filter(
    (row) =>
      typeof row?.id === 'string' &&
      row.id.length > 0 &&
      String(row.projectId ?? '').trim() === projectId
  );
}

/**
 * Resolve the ONE meeting a review request addresses, within ONE project.
 *
 * Order is deliberate and deterministic:
 *   explicit id  →  their own title/date words  →  the newest MEETING date.
 *
 * The newest record is chosen by `minutesDay`, not `createdAt` and not database
 * order. Two records sharing the newest date are AMBIGUOUS: the app will not
 * choose one of them on the user's behalf.
 */
export function resolveMeetingReviewSelection(
  input: MeetingReviewSelectionInput
): MeetingReviewSelection {
  const projectId = String(input.projectId ?? '').trim();
  const projectName = String(input.projectName ?? '').trim();
  const message = String(input.message ?? '');
  if (!projectId) {
    return {
      kind: 'missing-reference',
      message:
        'No project could be resolved for this request, so no meeting was selected. Name the project explicitly.',
    };
  }

  const scoped = scopeToProject(input.meetings ?? [], projectId);
  if (scoped.length === 0) {
    return {
      kind: 'no-meetings',
      message: `No saved meeting minutes were found for ${projectName || 'this project'}. Nothing was selected and nothing was changed.`,
    };
  }

  const asCandidates = scoped as MinutesCandidate[];

  // 1. An explicit meeting id in the operator's message. It is only ever looked
  //    up INSIDE this project's rows, so a foreign-project id cannot be opened.
  const explicitId = UUID_TOKEN.exec(message)?.[0] ?? '';
  if (explicitId) {
    const resolution = resolveMinutesTarget(asCandidates, { id: explicitId });
    return mapResolution(resolution, 'id', projectId, projectName, input.message);
  }

  // 2. The user's own title and/or date words, resolved by the ONE existing
  //    resolver. More than one distinct ISO date in the sentence is refused as
  //    ambiguous rather than picking one.
  const dates = [...new Set([...message.matchAll(ISO_DAY_TOKEN)].map((m) => m[1]))];
  if (dates.length > 1) {
    return {
      kind: 'ambiguous',
      message:
        `The request names ${dates.length} different dates (${dates.join(', ')}). ` +
        'Name the one meeting date to review. Nothing was changed.',
      candidates: [],
    };
  }

  const labelHits: Array<{ record: MeetingMinutes; label: string }> = [];
  const normalisedMessage = normaliseMinutesText(message);
  for (const record of scoped) {
    for (const label of labelsOf(record)) {
      if (normalisedMessage.includes(normaliseMinutesText(label))) {
        labelHits.push({ record, label });
        break;
      }
    }
  }
  const labelMeetings = [...new Map(labelHits.map((hit) => [hit.record.id, hit.record])).values()];
  if (labelMeetings.length > 1) {
    return {
      kind: 'ambiguous',
      message:
        `That matches ${labelMeetings.length} meeting-minutes records in ${projectName || 'this project'} — ` +
        `I will not choose between them:\n${candidateList(labelMeetings)}\n` +
        'Name the one you mean, or say “the latest meeting”. Nothing was changed.',
      candidates: labelMeetings,
    };
  }

  const date = dates[0] ? dates[0] : undefined;
  const label = labelMeetings.length === 1 ? labelHits[0].label : undefined;
  if (date || label) {
    const resolution = resolveMinutesTarget(asCandidates, {
      targetName: label,
      meetingDate: date,
    });
    return mapResolution(
      resolution,
      label ? 'title' : 'date',
      projectId,
      projectName,
      input.message
    );
  }

  // 3. "Latest" — and the default when the user did not name one. Decided by
  //    the real meeting day; a tie on the newest day is refused, never broken
  //    by insertion order.
  const dated = scoped.filter((record) => minutesDay(record));
  if (dated.length > 0) {
    const newestDay = dated
      .map((record) => minutesDay(record))
      .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))[0];
    const newest = dated.filter((record) => minutesDay(record) === newestDay);
    if (newest.length === 1) {
      return resolvedSelection(newest[0], 'latest', projectId, projectName);
    }
    return {
      kind: 'ambiguous',
      message:
        `${newest.length} meeting-minutes records share the newest meeting date (${newestDay}) in ` +
        `${projectName || 'this project'} — I will not choose between them:\n${candidateList(newest)}\n` +
        'Name the one you mean by its id or its exact title. Nothing was changed.',
      candidates: newest,
    };
  }

  // No record carries a real meeting date. A single record is still
  // unambiguous; several are not.
  if (scoped.length === 1) {
    return resolvedSelection(scoped[0], 'latest', projectId, projectName);
  }
  return {
    kind: 'ambiguous',
    message:
      `${scoped.length} meeting-minutes records exist in ${projectName || 'this project'} but none records a meeting date, ` +
      'so “latest” cannot be determined. Name the one you mean by its id or its exact title. Nothing was changed.',
    candidates: scoped,
  };
}

function resolvedSelection(
  meeting: MeetingMinutes,
  basis: MeetingReviewSelectionBasis,
  projectId: string,
  projectName: string
): MeetingReviewSelection {
  const handoff = buildMeetingReviewHandoff({ projectId, projectName, meeting });
  if (!handoff) {
    return {
      kind: 'not-found',
      message:
        'The selected meeting-minutes record has no usable identity, so no review was opened. Nothing was changed.',
    };
  }
  return { kind: 'resolved', meeting, basis, handoff };
}

function mapResolution(
  resolution: ReturnType<typeof resolveMinutesTarget>,
  basis: MeetingReviewSelectionBasis,
  projectId: string,
  projectName: string,
  message: string
): MeetingReviewSelection {
  if (resolution.kind === 'resolved') {
    // Defence in depth: the resolver was handed this project's rows only, but
    // a resolved row is re-checked against the project before it can become a
    // handoff. A foreign meeting is never opened.
    const record = resolution.record as MeetingMinutes;
    if (String(record.projectId ?? '').trim() !== projectId) {
      return {
        kind: 'not-found',
        message:
          'That meeting belongs to a different project, so no review was opened. Nothing was changed.',
      };
    }
    return resolvedSelection(record, basis, projectId, projectName);
  }
  if (resolution.kind === 'ambiguous') {
    const candidates = resolution.candidates as MeetingMinutes[];
    return {
      kind: 'ambiguous',
      message:
        `${candidates.length} meeting-minutes records match in ${projectName || 'this project'} — ` +
        `I will not choose between them:\n${candidateList(candidates)}\n` +
        'Name the one you mean by its id or its exact title. Nothing was changed.',
      candidates,
    };
  }
  if (resolution.kind === 'missing-reference') {
    return {
      kind: 'missing-reference',
      message:
        'Name the meeting to review — its id, its title, or its meeting date. Nothing was changed.',
    };
  }
  return {
    kind: 'not-found',
    message:
      `No saved meeting minutes in ${projectName || 'this project'} match ${describeBasis(basis, message)}. ` +
      'Use the Meetings tab to check the exact titles and dates. Nothing was changed.',
  };
}

function describeBasis(basis: MeetingReviewSelectionBasis, _message: string): string {
  if (basis === 'id') return 'the meeting id in your request';
  if (basis === 'date') return 'the meeting date in your request';
  return 'the meeting title in your request';
}

/** The operator-facing handoff answer. It never claims that anything ran. */
export function renderMeetingHandoffResponse(
  handoff: MeetingReviewHandoffV1,
  basis: MeetingReviewSelectionBasis = 'latest'
): string {
  const day = handoffDayLabel(handoff);
  const how =
    basis === 'id'
      ? 'the meeting id you named'
      : basis === 'date'
        ? 'the meeting date you named'
        : basis === 'title'
          ? 'the meeting title you named'
          : 'the latest meeting date in this project';
  return [
    'MEETING SELECTED FOR REVIEW',
    '',
    `Project: ${handoff.projectName || handoff.projectId}`,
    `Meeting: ${handoff.meetingTitle}${day ? ` — ${day}` : ' (no meeting date recorded)'}`,
    `Selected by: ${how}.`,
    '',
    'This meeting is selected for a task-proposal review. No extraction has run,',
    'no proposals have been created and no tasks have been created. Open the review',
    'below to look for proposed tasks when you choose to; each proposal becomes a',
    'task only after you approve it individually.',
  ].join('\n');
}

// ── Revalidation of a persisted handoff ─────────────────────────────────────

export type MeetingHandoffStaleReason =
  | 'meeting-deleted'
  | 'meeting-project-changed'
  | 'project-deleted'
  | 'unreadable';

export interface MeetingHandoffRevalidationDeps {
  getMeeting(id: string): Promise<MeetingMinutes | null>;
  getProject(id: string): Promise<unknown | null>;
}

export function defaultMeetingHandoffRevalidationDeps(): MeetingHandoffRevalidationDeps {
  return {
    getMeeting: (id) => ipc.meetingMinutes.get(id),
    getProject: (id) => ipc.project.get(id),
  };
}

export type MeetingHandoffRevalidation =
  | {
      ok: true;
      meeting: MeetingMinutes;
      meetingTitle: string;
      meetingDate: string;
      projectName: string;
    }
  | { ok: false; reason: MeetingHandoffStaleReason };

/**
 * Re-read the meeting and its project before the review surface may open.
 *
 * The handoff metadata is a POINTER, never authority: if the meeting was
 * deleted, re-bound to another project, or its project no longer exists, the
 * review is refused here — and the approval path revalidates again anyway.
 */
export async function revalidateMeetingReviewHandoff(
  handoff: MeetingReviewHandoffV1,
  deps: MeetingHandoffRevalidationDeps = defaultMeetingHandoffRevalidationDeps()
): Promise<MeetingHandoffRevalidation> {
  let meeting: MeetingMinutes | null;
  try {
    meeting = await deps.getMeeting(handoff.meetingId);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (!meeting) return { ok: false, reason: 'meeting-deleted' };
  const meetingProjectId = String(meeting.projectId ?? '').trim();
  if (!meetingProjectId || meetingProjectId !== handoff.projectId) {
    return { ok: false, reason: 'meeting-project-changed' };
  }
  let project: unknown | null;
  try {
    project = await deps.getProject(meetingProjectId);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (!project) return { ok: false, reason: 'project-deleted' };
  const freshName = String(
    (project as { name?: unknown })?.name ?? ''
  ).trim();
  return {
    ok: true,
    meeting,
    meetingTitle: meetingTitleOf(meeting as MinutesCandidate),
    meetingDate: minutesDay(meeting),
    projectName: freshName || handoff.projectName,
  };
}
