/**
 * PM-facing attention wording for a Mission escalation — ATLAS_PM_WORKFLOWS.md
 * (Deliverable Issuance Control, RFI Resolution Control).
 *
 * `intentRunner.evaluateMission` owns WHAT happened (the transition). This module
 * owns only how it is SAID, and it exists for one reason: the engine's original
 * sentence ("RFI-031 is approaching its deadline.") told a PM that *something*
 * was near a date without telling them which date, how close, or what state the
 * row was actually in. In the Inbox that is a dead end: the PM has to open the
 * register to find out whether it matters.
 *
 * Everything here is derived DETERMINISTICALLY from data the engine already has:
 * the target row it read, the deadline it resolved, and — for RFI — a bounded,
 * schema-validated Skill finding whose affected ids are then looked up in the
 * database. A model never writes this sentence and never supplies a reference.
 * Whether a Mission escalates is still decided solely by the engine's own
 * `MISSION_DEADLINE_WARN_MS` window and impact policy.
 *
 * Each Mission type keeps its own vocabulary. Nothing here is a second
 * judgement system.
 */

import { DELIVERABLE_STATUSES } from '@/shared/types';
import { RFI_STATUS_LABEL } from '../rfiStatus';
import { formatDate } from '../dateFormat';

const DAY_MS = 86_400_000;

/** How many affected tasks are named before the sentence says "and N more". */
const MAX_IMPACT_TASKS = 3;

/**
 * Human labels for the deliverable vocabulary. Every `DELIVERABLE_STATUSES`
 * member has an entry — the guard fails if one is added upstream without a
 * label, because a raw `revise_resubmit`-style slug leaking into an Inbox
 * sentence is exactly what this module exists to prevent.
 */
export const DELIVERABLE_STATUS_LABELS: Record<string, string> = {
  planned: 'Planned',
  in_progress: 'In progress',
  internal_review: 'Internal review',
  external_review: 'External review',
  revision_required: 'Revision required',
  approved: 'Approved',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** A real status renders its human label; anything unrecognised is de-slugged, never hidden. */
export function humanizeDeliverableStatus(status: string | null | undefined): string {
  const key = String(status ?? '').trim();
  if (!key) return 'an unknown status';
  return DELIVERABLE_STATUS_LABELS[key] ?? key.replace(/_/g, ' ');
}

/** The RFI vocabulary's own labels (`rfiStatus.ts`), so the Inbox and the register cannot drift. */
export function humanizeRfiStatus(status: string | null | undefined): string {
  const key = String(status ?? '').trim();
  if (!key) return 'an unknown status';
  return (RFI_STATUS_LABEL as Record<string, string>)[key] ?? key.replace(/_/g, ' ');
}

/** Calendar-day difference (local), so "2 days" means two dates apart, not two 24h spans. */
function calendarDaysBetween(fromMs: number, toMs: number): number {
  const from = new Date(fromMs);
  const to = new Date(toMs);
  const fromMidnight = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime();
  const toMidnight = new Date(to.getFullYear(), to.getMonth(), to.getDate()).getTime();
  return Math.round((toMidnight - fromMidnight) / DAY_MS);
}

/**
 * "in 2 days" / "tomorrow" / "today" / "yesterday" / "3 days ago" — relative to
 * `now`, using the PM's own calendar rather than a duration.
 */
export function deadlineDayPhrase(deadlineAt: number, now: number): string {
  const diff = calendarDaysBetween(now, deadlineAt);
  if (diff > 1) return `in ${diff} days`;
  if (diff === 1) return 'tomorrow';
  if (diff === 0) return 'today';
  if (diff === -1) return 'yesterday';
  return `${Math.abs(diff)} days ago`;
}

export interface MissionAttentionTextInput {
  /** The Mission type's canonical target entity type (`rfi`, `deliverable`). */
  targetType: string;
  /** The target as a PM reads it: "RFI-031 — Foundation detail clarification". */
  targetLabel: string;
  /** The canonical target row the engine already read. */
  target: Record<string, any> | null | undefined;
  /** The effective deadline, or null when the Mission has none. */
  deadline: number | null;
  /** True when the deadline is in the past. */
  deadlinePassed: boolean;
  now: number;
  /**
   * An ALREADY-COMPOSED, already-grounded impact clause such as
   * `may affect "Steypuvinna" (due 25 Sep)` — produced by `describeImpactDetail`
   * from a validated Skill finding. Never free-form model prose, and null for a
   * Mission type that has no analytical substep.
   */
  impactDetail?: string | null;
}

/**
 * The attention sentence recorded in Activity, shown in the Inbox, and sent as
 * the alert body.
 *
 * One escalation produces ONE sentence covering every reason it escalated —
 * a response date that is close AND an impact that was found are stated
 * together, never as two notifications for one responsibility.
 */
export function describeMissionAttention(input: MissionAttentionTextInput): string {
  const impact = (input.impactDetail ?? '').trim() || null;

  if (input.targetType === 'rfi') {
    const label = input.targetLabel;
    const status = humanizeRfiStatus(input.target?.status);
    // "The response deadline …" — the words a PM uses, and the reason the alert
    // exists. A bare date ("due today") reads as a calendar note, not as the
    // thing that put this in the Inbox.
    const due =
      input.deadline !== null
        ? input.deadlinePassed
          ? `The response deadline passed ${deadlineDayPhrase(input.deadline, input.now)}`
          : `The response deadline is ${deadlineDayPhrase(input.deadline, input.now)}`
        : null;
    // `impactDetail` is only ever supplied for a validated `material` finding, so
    // the class statement is sourced from the finding that produced it.
    const impactClause = impact ? `${impact} — a likely material impact` : null;

    if (impactClause) {
      return due
        ? `${label} is still ${status}. ${due}, and it ${impactClause}.`
        : `${label} is still ${status}. It ${impactClause}.`;
    }
    if (due) {
      return input.deadlinePassed
        ? `${label} is still ${status}. ${due}.`
        : `${label} is still ${status}. ${due}, and the question is still unanswered.`;
    }
    return `${label} is still ${status}.`;
  }

  if (input.targetType === 'deliverable' && input.deadline !== null) {
    const status = humanizeDeliverableStatus(input.target?.status);
    const when = deadlineDayPhrase(input.deadline, input.now);
    if (input.deadlinePassed) {
      return `${input.targetLabel}: the due date passed ${when} and the deliverable is still in ${status} — past its issuance deadline, not yet issued.`;
    }
    return `${input.targetLabel}: due ${when} and still in ${status} — issuance deadline approaching.`;
  }

  // Any other Mission type keeps the sentence it always had.
  return input.deadlinePassed
    ? `${input.targetLabel} is past its deadline and not yet in its required state`
    : `${input.targetLabel} is approaching its deadline`;
}

/**
 * Compose the impact clause from a VALIDATED finding's affected task ids, after
 * the caller resolved those ids to canonical rows.
 *
 * The model is never asked for a label and never allowed to supply one: it
 * returns ids that the Skill's schema validation has already restricted to the
 * dataset it was shown, and the human names come from the database. A finding
 * that names no task degrades to "may affect near-term project work" rather than
 * inventing a reference.
 */
export function describeImpactDetail(input: {
  tasks: ReadonlyArray<{ title: string; dueDate?: number | null }>;
}): string {  const named = input.tasks
    .map((t) => {
      const title = String(t?.title ?? '').trim();
      if (!title) return null;
      const due = typeof t?.dueDate === 'number' && t.dueDate > 0 ? ` (due ${formatDate(t.dueDate)})` : '';
      return `"${title}"${due}`;
    })
    .filter((v): v is string => v !== null);

  if (named.length === 0) return 'may affect near-term project work';
  const shown = named.slice(0, MAX_IMPACT_TASKS);
  const more = named.length - shown.length;
  return more > 0
    ? `may affect ${shown.join(', ')} and ${more} more`
    : `may affect ${shown.join(', ')}`;
}

/** Every deliverable status has a human label — the guard's one assertion target. */
export function deliverableStatusesWithoutLabels(): string[] {
  return (DELIVERABLE_STATUSES as readonly string[]).filter((s) => !(s in DELIVERABLE_STATUS_LABELS));
}
