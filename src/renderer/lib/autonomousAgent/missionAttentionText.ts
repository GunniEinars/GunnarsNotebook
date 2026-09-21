/**
 * PM-facing attention wording for a Mission escalation — ATLAS_PM_WORKFLOWS.md
 * (Deliverable Issuance Control).
 *
 * `intentRunner.evaluateMission` owns WHAT happened (the transition). This module
 * owns only how it is SAID, and it exists for one reason: the engine's original
 * sentence ("AF-102 — Burðarþolshönnun is approaching its deadline.") told a PM
 * that *something* was near a date without telling them which date, how close, or
 * what state the deliverable was actually in. In the Inbox that is a dead end:
 * the PM has to open the register to find out whether it matters.
 *
 * So the text is derived DETERMINISTICALLY from the target row the engine already
 * read (its real status, its real `plannedDue`) — never from a model, and never
 * from a second deadline rule. The deadline arithmetic here is presentation only;
 * whether a Mission escalates is still decided solely by the engine's own
 * `MISSION_DEADLINE_WARN_MS` window.
 *
 * Only `deliverable_issuance` gets the richer wording. Every other Mission type
 * gets its EXACT previous sentence, so this is additive, not a rewrite of how
 * RFI missions read.
 */

import { DELIVERABLE_STATUSES } from '@/shared/types';

const DAY_MS = 86_400_000;

/**
 * Human labels for the deliverable vocabulary. Every `DELIVERABLE_STATUSES`
 * member has an entry — `deliverableStatusCoverage.test.ts` fails if one is
 * added upstream without a label, because the raw `revise_resubmit`-style slug
 * leaking into an Inbox sentence is exactly what this module exists to prevent.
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
  /** The Mission type's canonical target entity type (`deliverable`, `rfi`, …). */
  targetType: string;
  /** The target as a PM reads it: "AF-102 — Burðarþolshönnun". */
  targetLabel: string;
  /** The canonical target row the engine already read. */
  target: Record<string, any> | null | undefined;
  /** The effective deadline, or null when the Mission has none. */
  deadline: number | null;
  /** True when the deadline is in the past. */
  deadlinePassed: boolean;
  now: number;
}

/**
 * The attention sentence recorded in Activity, shown in the Inbox, and sent as
 * the alert body. Deliverables get the dated, status-aware form; everything else
 * keeps the sentence it always had.
 */
export function describeMissionDeadlineAttention(input: MissionAttentionTextInput): string {
  if (input.targetType === 'deliverable' && input.deadline !== null) {
    const status = humanizeDeliverableStatus(input.target?.status);
    const when = deadlineDayPhrase(input.deadline, input.now);
    // Carries the deliverable's own label as well as the date and state: an Inbox
    // row is read on its own, out of the register's context, and "still in
    // Internal review" without naming WHAT is in internal review is not a sentence
    // a PM can act on.
    if (input.deadlinePassed) {
      return `${input.targetLabel}: the due date passed ${when} and the deliverable is still in ${status} — past its issuance deadline, not yet issued.`;
    }
    return `${input.targetLabel}: due ${when} and still in ${status} — issuance deadline approaching.`;
  }
  // Unchanged for every other Mission type — additive, never a rewrite.
  return input.deadlinePassed
    ? `${input.targetLabel} is past its deadline and not yet in its required state`
    : `${input.targetLabel} is approaching its deadline`;
}

/** Every deliverable status has a human label — the guard's one assertion target. */
export function deliverableStatusesWithoutLabels(): string[] {
  return (DELIVERABLE_STATUSES as readonly string[]).filter((s) => !(s in DELIVERABLE_STATUS_LABELS));
}
