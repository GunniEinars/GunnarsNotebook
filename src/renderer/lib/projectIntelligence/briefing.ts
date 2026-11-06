/**
 * ONE ATLAS Increment 1B — the deterministic PROJECT BRIEFING gather.
 *
 * This is an EXTENSION of the existing `get_project_overview` read, not a second
 * intelligence system. It reuses:
 *
 *   • `scheduled_intents` through `ipc.scheduledIntent.list` (the commitment
 *     primitive `schedule_reminder` already writes);
 *   • the ONE communications ledger through `ipc.communication.list`;
 *   • the existing sync state (`loadSyncState`) for mailbox freshness;
 *   • the existing humanisers in `commitmentsDisplay.ts`.
 *
 * Nothing here writes, analyses, syncs a provider or calls a model. Every
 * failure is an explicit `failed` source with its reason — never an empty list
 * pretending to be a read result. A commitment's `fireAt` is a schedule, not a
 * deadline: for a conditional commitment it is when the condition is evaluated,
 * and the renderer says so rather than manufacturing a due date.
 */

import type { ScheduledIntent } from '../bindings';
import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import {
  SYNC_STATE_KEY,
  loadSyncState,
  type CommunicationSyncState,
} from '../communications/sync';
import type { Communication } from '../communications/types';
import {
  buildDisplayCommitments,
  humanizeCondition,
  humanizeKind,
  humanizeStatus,
} from '../autonomousAgent/commitmentsDisplay';
import { humanizeMissionStatus, isMission, isTerminalMissionStatus } from '../autonomousAgent/missions';
import {
  readCommitmentRuntimeSnapshot,
  type CommitmentRuntimeSnapshot,
} from '../autonomousAgent/commitmentStatus';
import { dt } from '../deterministicText';
import { isDecisionNote, noteExcerpt, noteProjectId, noteTitle, noteUpdatedAt } from '../projectNotes';
import type { OutputLanguage } from '../outputLanguage';
import type {
  BriefingCommitment,
  BriefingCommunication,
  BriefingMailboxState,
  BriefingNote,
  BriefingSourceStatus,
  ChangeSummary,
  OverviewChangeOrder,
  OverviewCoordinationInterface,
  OverviewCoordinationMilestone,
  OverviewDeliverable,
  OverviewMeetingMinutes,
  OverviewProject,
  OverviewRisk,
  OverviewRfi,
  OverviewTask,
  ProjectBriefing,
  ReviewBaseline,
} from './types';

const DAY_MS = 86_400_000;
export const BRIEFING_RECENCY_DAYS = 14;
export const BRIEFING_COMMUNICATION_LIMIT = 8;
/** One bounded note read; decision notes sort first, so the cap cannot hide one. */
export const BRIEFING_NOTE_LIMIT = 20;

/** A commitment whose persisted lifecycle (or Mission outcome) is over. */
const TERMINAL_COMMITMENT_STATUSES = new Set(['fired', 'expired', 'cancelled']);

export interface GatherProjectBriefingOptions {
  projectId: string;
  project: OverviewProject;
  tasks: OverviewTask[];
  deliverables: OverviewDeliverable[];
  risks: OverviewRisk[];
  rfis: OverviewRfi[];
  changeOrders: OverviewChangeOrder[];
  meetingMinutes: OverviewMeetingMinutes[];
  coordinationMilestones: OverviewCoordinationMilestone[];
  coordinationInterfaces: OverviewCoordinationInterface[];
  baseline: ReviewBaseline;
  changesSince: ChangeSummary;
  now: number;
  /** Reply language for APPLICATION-AUTHORED limitation text. */
  language?: OutputLanguage;
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return Array.from(message).slice(0, 240).join('');
}

function positive(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function isNonTerminalCommitment(intent: ScheduledIntent): boolean {
  // Unknown statuses are KEPT: losing a recorded responsibility is worse than
  // showing one row too many, the same asymmetry `taskStatus.ts` uses.
  if (TERMINAL_COMMITMENT_STATUSES.has(String(intent.status ?? '').toLowerCase())) return false;
  if (isMission(intent) && isTerminalMissionStatus(intent.missionStatus)) return false;
  return true;
}

function commitmentLabel(intent: ScheduledIntent): string {
  const title = String(intent.title ?? '').trim();
  if (title) return title;
  const detail = String(intent.detail ?? '').trim();
  return detail || '(untitled commitment)';
}

function mapCommitment(
  intent: ScheduledIntent,
  projectName: string,
  runtime?: CommitmentRuntimeSnapshot,
): BriefingCommitment {
  const display = buildDisplayCommitments(
    [intent],
    [{ id: String(intent.projectId ?? ''), name: projectName }],
    undefined,
    runtime,
  )[0];
  const conditionType = String(intent.conditionType ?? '');
  const triggerKind = String(intent.triggerKind ?? 'schedule');
  return {
    id: intent.id,
    title: commitmentLabel(intent),
    status: String(intent.status ?? ''),
    statusLabel: display?.statusLabel ?? humanizeStatus(String(intent.status ?? '')).label,
    kind: String(intent.kind ?? ''),
    kindLabel: display?.kindLabel ?? humanizeKind(String(intent.kind ?? '')),
    conditionType,
    conditionLabel: display?.conditionLabel ?? humanizeCondition(conditionType),
    triggerKind,
    scheduledAt: positive(intent.fireAt),
    // A conditional check or an event watch has no commitment deadline. `fireAt`
    // is when the condition is next evaluated, and the renderer labels it as
    // such instead of presenting it as a due date.
    scheduledIsEvaluation: triggerKind === 'event' || conditionType !== 'always',
    recurrenceLabel: display?.recurrenceLabel ?? null,
    missionStatus: isMission(intent) ? String(intent.missionStatus ?? '') : null,
    // A saved Mission's status label already carries the runtime truth. Adding
    // "Mission outcome: Monitoring" beside it would contradict it, so the
    // outcome label is omitted when the row is not being evaluated.
    // Only a Mission the runtime is actually evaluating may carry the outcome
    // word ("Monitoring"/"Needs your attention"). A paused, parked, unknown or
    // unconfirmed Mission must not read as monitored.
    missionStatusLabel:
      isMission(intent) &&
      (display?.activation === 'monitoring' || display?.activation === 'needs-attention')
        ? humanizeMissionStatus(String(intent.missionStatus ?? ''))
        : null,
    activation: display?.activation ?? null,
    dormancyReason: display?.dormancyReason ?? null,
    evidence: {
      source: 'commitments',
      id: intent.id,
      label: commitmentLabel(intent),
    },
  };
}

function mapCommunication(row: Communication): BriefingCommunication {
  const analysisState = String(row.analysisState ?? '');
  const analysisJson = String(row.analysisJson ?? '').trim();
  return {
    id: row.id,
    timestamp: positive(row.timestamp) ?? 0,
    kind: String(row.kind ?? ''),
    senderName: String(row.senderName ?? '').trim(),
    senderEmail: String(row.senderEmail ?? '').trim(),
    subject: String(row.subject ?? '').trim() || '(no subject)',
    analysisState,
    analysisStored: analysisState === 'analyzed' && analysisJson.length > 0,
    analysisAt: positive(row.analysisAt),
    associationState: String(row.associationState ?? ''),
    evidence: {
      source: 'communications',
      id: row.id,
      label: String(row.subject ?? '').trim() || '(no subject)',
    },
  };
}

async function readCommitments(
  projectId: string,
  projectName: string,
  runtime?: CommitmentRuntimeSnapshot,
): Promise<{
  rows: BriefingCommitment[];
  failure?: BriefingSourceStatus;
  foreign: number;
}> {
  try {
    const raw = await ipc.scheduledIntent.list(projectId);
    if (!Array.isArray(raw)) {
      return {
        rows: [],
        foreign: 0,
        failure: { state: 'failed', error: 'the command did not return a list' },
      };
    }
    const rows = (raw as ScheduledIntent[]).filter((intent) => {
      const belongs = String(intent.projectId ?? '') === projectId;
      return belongs && isNonTerminalCommitment(intent);
    });
    const foreign = (raw as ScheduledIntent[]).filter((intent) => {
      const belongs = String(intent.projectId ?? '') === projectId;
      return !belongs && isNonTerminalCommitment(intent);
    }).length;
    rows.sort((a, b) => {
      const byFire = (positive(a.fireAt) ?? Number.MAX_SAFE_INTEGER) -
        (positive(b.fireAt) ?? Number.MAX_SAFE_INTEGER);
      if (byFire !== 0) return byFire;
      const byTitle = commitmentLabel(a).localeCompare(commitmentLabel(b));
      return byTitle !== 0 ? byTitle : String(a.id).localeCompare(String(b.id));
    });
    return { rows: rows.map((intent) => mapCommitment(intent, projectName, runtime)), foreign };
  } catch (error) {
    return {
      rows: [],
      foreign: 0,
      failure: { state: 'failed', error: shortError(error) },
    };
  }
}

async function readCommunications(projectId: string): Promise<{
  rows: BriefingCommunication[];
  failure?: BriefingSourceStatus;
  foreign: number;
}> {
  try {
    // The ONE ledger, through its existing IPC facade. Called directly rather
    // than through `listProjectCommunications` because that helper swallows a
    // failed read into `[]`, and a failed read must stay UNKNOWN here.
    const raw = await ipc.communication.list(
      projectId,
      undefined,
      undefined,
      undefined,
      BRIEFING_COMMUNICATION_LIMIT
    );
    if (!Array.isArray(raw)) {
      return {
        rows: [],
        foreign: 0,
        failure: { state: 'failed', error: 'the command did not return a list' },
      };
    }
    const scoped = (raw as Communication[]).filter(
      (row) =>
        String(row.projectId ?? '') === projectId &&
        String(row.associationState ?? '') === 'trusted'
    );
    const foreign = (raw as Communication[]).filter(
      (row) => String(row.projectId ?? '') !== projectId
    ).length;
    scoped.sort((a, b) => {
      const byTime = (positive(b.timestamp) ?? 0) - (positive(a.timestamp) ?? 0);
      return byTime !== 0 ? byTime : String(b.id).localeCompare(String(a.id));
    });
    return {
      rows: scoped.slice(0, BRIEFING_COMMUNICATION_LIMIT).map(mapCommunication),
      foreign,
    };
  } catch (error) {
    return {
      rows: [],
      foreign: 0,
      failure: { state: 'failed', error: shortError(error) },
    };
  }
}

function mapNote(note: any): BriefingNote {
  const id = String(note?.id ?? '').trim();
  const title = noteTitle(note) || '(untitled note)';
  return {
    id,
    title,
    excerpt: noteExcerpt(note, 260),
    updatedAt: noteUpdatedAt(note),
    decision: isDecisionNote(note),
    evidence: { source: 'notes', id, label: title },
  };
}

/**
 * Recorded project notes, read through the EXISTING `note:list` command.
 *
 * A decision is a project NOTE in this application; there is no separate
 * decision register and this read does not create one. The row-level project
 * check is a second lock behind the command's own filter, exactly like the
 * briefing's other sources. A failed read is FAILED, never "no notes".
 *
 * DECISION NOTES COME FIRST so a long-lived project's ordinary notes cannot
 * push a decision out of the bound. `notesOtherCount` reports ordinary notes
 * that were read, so the renderer can say they are not being presented as
 * decisions instead of silently dropping them.
 */
async function readNotes(projectId: string): Promise<{
  rows: BriefingNote[];
  other: number;
  decisions: number;
  foreign: number;
  failure?: BriefingSourceStatus;
}> {
  try {
    const raw = await ipc.note.list<any>(projectId);
    if (!Array.isArray(raw)) {
      return {
        rows: [],
        other: 0,
        decisions: 0,
        foreign: 0,
        failure: { state: 'failed', error: 'the command did not return a list' },
      };
    }
    const scoped = raw.filter((note) => noteProjectId(note) === projectId);
    const foreign = raw.filter((note) => {
      const id = noteProjectId(note);
      return Boolean(id) && id !== projectId;
    }).length;
    scoped.sort((a, b) => {
      const decisionDelta = (isDecisionNote(b) ? 1 : 0) - (isDecisionNote(a) ? 1 : 0);
      if (decisionDelta !== 0) return decisionDelta;
      const byUpdated = (noteUpdatedAt(b) ?? 0) - (noteUpdatedAt(a) ?? 0);
      return byUpdated !== 0 ? byUpdated : String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
    });
    return {
      rows: scoped.slice(0, BRIEFING_NOTE_LIMIT).map(mapNote),
      other: scoped.filter((note) => !isDecisionNote(note)).length,
      decisions: scoped.filter((note) => isDecisionNote(note)).length,
      foreign,
    };
  } catch (error) {
    return {
      rows: [],
      other: 0,
      decisions: 0,
      foreign: 0,
      failure: { state: 'failed', error: shortError(error) },
    };
  }
}

function mailboxFromSync(sync: CommunicationSyncState): BriefingMailboxState {
  const lastAttemptAt = positive(sync.lastInboxAttemptAt);
  const lastSuccessfulSyncAt = positive(sync.lastInboxSyncAt);
  const catchUpIncompleteAt = positive(sync.lastCatchUpIncomplete?.at);
  const catchUpIncompleteReason = String(sync.lastCatchUpIncomplete?.reason ?? '');

  if (sync.lastInboxOk === true) {
    return {
      state: 'read_ok',
      lastAttemptAt: lastAttemptAt ?? lastSuccessfulSyncAt,
      lastSuccessfulSyncAt,
      reason: '',
      catchUpIncompleteAt,
      catchUpIncompleteReason,
    };
  }
  if (lastAttemptAt !== null) {
    return {
      state: 'read_failed',
      lastAttemptAt,
      lastSuccessfulSyncAt,
      reason: String(sync.lastInboxReason ?? ''),
      catchUpIncompleteAt,
      catchUpIncompleteReason,
    };
  }
  if (lastSuccessfulSyncAt !== null) {
    // A cursor exists but the success flag was never recorded. The cursor is a
    // coverage boundary, not proof that the provider answered, so this is
    // UNKNOWN rather than "read".
    return {
      state: 'unknown',
      lastAttemptAt: null,
      lastSuccessfulSyncAt,
      reason: 'a sync cursor exists but the last read outcome was not recorded',
      catchUpIncompleteAt,
      catchUpIncompleteReason,
    };
  }
  return {
    state: 'never_read',
    lastAttemptAt: null,
    lastSuccessfulSyncAt: null,
    reason: '',
    catchUpIncompleteAt,
    catchUpIncompleteReason,
  };
}

async function readMailboxState(): Promise<{
  source: BriefingSourceStatus;
  mailbox: BriefingMailboxState;
}> {
  try {
    const raw = await tauriAdapter.invoke<string | null>('appState:get', { key: SYNC_STATE_KEY });
    if (raw === null || raw === undefined) {
      // No recorded sync state is an honest "never read", not a failed read.
      return {
        source: { state: 'read' },
        mailbox: mailboxFromSync({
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
        }),
      };
    }
    try {
      JSON.parse(String(raw));
    } catch (error) {
      return {
        source: { state: 'failed', error: `the sync state is not valid JSON (${shortError(error)})` },
        mailbox: {
          state: 'unknown',
          lastAttemptAt: null,
          lastSuccessfulSyncAt: null,
          reason: 'the recorded sync state could not be parsed',
          catchUpIncompleteAt: null,
          catchUpIncompleteReason: '',
        },
      };
    }
    const sync = await loadSyncState();
    return { source: { state: 'read' }, mailbox: mailboxFromSync(sync) };
  } catch (error) {
    return {
      source: { state: 'failed', error: shortError(error) },
      mailbox: {
        state: 'unknown',
        lastAttemptAt: null,
        lastSuccessfulSyncAt: null,
        reason: 'the mailbox sync state could not be read',
        catchUpIncompleteAt: null,
        catchUpIncompleteReason: '',
      },
    };
  }
}

interface RecencyRow {
  createdAt?: unknown;
  updatedAt?: unknown;
}

function recencyRows(options: GatherProjectBriefingOptions): RecencyRow[] {
  const projectId = options.projectId;
  const inProject = <T extends { projectId?: unknown }>(rows: T[]): T[] =>
    rows.filter((row) => String(row.projectId ?? '') === projectId);
  return [
    options.project as RecencyRow,
    ...inProject(options.tasks),
    ...inProject(options.deliverables),
    ...inProject(options.risks),
    ...inProject(options.rfis),
    ...inProject(options.changeOrders),
    ...inProject(options.meetingMinutes),
    ...inProject(options.coordinationMilestones),
    ...inProject(options.coordinationInterfaces),
  ] as RecencyRow[];
}

function buildRecency(options: GatherProjectBriefingOptions): ProjectBriefing['recency'] {
  const windowStart = options.now - BRIEFING_RECENCY_DAYS * DAY_MS;
  let createdInWindow = 0;
  let updatedInWindow = 0;
  let withoutTimestamps = 0;
  const rows = recencyRows(options);
  for (const row of rows) {
    const created = positive(row.createdAt);
    const updated = positive(row.updatedAt);
    if (created === null && updated === null) withoutTimestamps += 1;
    if (created !== null && created >= windowStart) createdInWindow += 1;
    if (updated !== null && updated >= windowStart) updatedInWindow += 1;
  }
  return {
    windowDays: BRIEFING_RECENCY_DAYS,
    windowStart,
    createdInWindow,
    updatedInWindow,
    totalRows: rows.length,
    withoutTimestamps,
    baselineMode: options.baseline.mode,
    baselineAt:
      options.baseline.mode === 'recorded'
        ? options.baseline.mark.at
        : options.baseline.mode === 'explicit'
          ? options.baseline.at
          : null,
    changesSinceBaseline: options.baseline.mode === 'none' ? null : options.changesSince.total,
    deletionsDetectable: false,
  };
}

export async function gatherProjectBriefing(
  options: GatherProjectBriefingOptions
): Promise<ProjectBriefing> {
  const language = options.language ?? 'en';
  const L = (key: string, vars?: Record<string, unknown>): string => dt(language, key, vars);
  const projectId = String(options.projectId ?? '').trim();
  const projectName = String(options.project.name ?? '').trim() || projectId;
  // P1-03 — the same live runtime decides whether a saved responsibility is
  // being evaluated. The briefing must not call a stored Mission "Monitoring".
  const runtime = await readCommitmentRuntimeSnapshot();
  const [commitments, communications, mailbox, notes] = await Promise.all([
    readCommitments(projectId, projectName, runtime),
    readCommunications(projectId),
    readMailboxState(),
    readNotes(projectId),
  ]);

  const unknowns: string[] = [];
  if (commitments.failure) {
    unknowns.push(L('unknownCommitmentsUnreadable', { error: commitments.failure.error }));
  }
  if (communications.failure) {
    unknowns.push(L('unknownCommunicationsUnreadable', { error: communications.failure.error }));
  }
  if (notes.failure) {
    unknowns.push(L('unknownNotesUnreadable', { error: notes.failure.error }));
  }
  if (mailbox.source.state === 'failed') {
    unknowns.push(L('unknownMailboxStateUnreadable', { error: mailbox.source.error }));
  } else if (mailbox.mailbox.state === 'unknown') {
    unknowns.push(L('unknownMailboxStateUnusable'));
  }

  const recency = buildRecency(options);
  if (recency.withoutTimestamps > 0) {
    unknowns.push(
      L('unknownRecencyTimestamps', { n: recency.withoutTimestamps })
    );
  }

  return {
    mode: 'briefing',
    sources: {
      commitments: commitments.failure ?? { state: 'read' },
      communications: communications.failure ?? { state: 'read' },
      mailbox: mailbox.mailbox,
      mailboxState: mailbox.source,
      notes: notes.failure ?? { state: 'read' },
    },
    commitments: commitments.rows,
    communications: communications.rows,
    notes: notes.rows,
    notesOtherCount: notes.other,
    decisionNotesTotal: notes.decisions,
    foreignNotesDropped: notes.foreign,
    foreignCommitmentsDropped: commitments.foreign,
    foreignCommunicationsDropped: communications.foreign,
    recency,
    unknowns,
  };
}
