/**
 * Pure display shaping for `scheduled_intents` — the "Atlas Commitments" UI.
 *
 * `intentRunner.ts` owns EXECUTION (does the condition still hold, should it
 * fire). This module owns none of that — it only turns a raw `ScheduledIntent`
 * row into something a person can read: humanised condition/action/status
 * text, and a truthful answer for "which project does this belong to" that
 * never silently reattaches a commitment to the wrong project when its real
 * one is gone.
 *
 * Kept pure and IPC-free deliberately, matching every other status-vocabulary
 * module in this codebase (`taskStatus.ts`, `riskStatus.ts`, `rfiStatus.ts`):
 * the logic is unit-tested directly, and the rendering component stays a
 * thin consumer of its output.
 */

import type { ScheduledIntent } from '../bindings';

export interface CommitmentProjectInfo {
  id: string | null;
  name: string;
  /** True when a `projectId` was recorded but no longer matches a real project. */
  missing: boolean;
}

export type CommitmentTone = 'active' | 'done' | 'cancelled';

export interface DisplayCommitment {
  intent: ScheduledIntent;
  project: CommitmentProjectInfo;
  kindLabel: string;
  conditionLabel: string;
  actionLabel: string;
  statusLabel: string;
  statusTone: CommitmentTone;
}

const CONDITION_LABELS: Record<string, string> = {
  always: 'No condition — fires as scheduled',
  task_open: 'If the task is still open',
  rfi_unanswered: 'If the RFI is still awaiting a response',
  deliverable_not_issued: "If the deliverable hasn't been issued yet",
  // Not yet evaluated by intentRunner.ts (POST_READY_BACKLOG.md /
  // ATLAS_EVOLUTION_PLAN.md §4/§13) — but a row can already carry this value,
  // and the UI must render it safely rather than falling through to the raw
  // enum string.
  event_upcoming: 'When the linked meeting approaches',
};

/** Never throws on an unrecognised condition — falls back to the raw value, readable. */
export function humanizeCondition(conditionType: string): string {
  return CONDITION_LABELS[conditionType] ?? `If "${conditionType.replace(/_/g, ' ')}" still holds`;
}

const ACTION_LABELS: Record<string, string> = {
  notify: 'Notify you',
  escalate_task: 'Escalate the linked task',
  create_task: 'Create a follow-up task',
};

export function humanizeAction(action: string): string {
  return ACTION_LABELS[action] ?? action.replace(/_/g, ' ');
}

const KIND_LABELS: Record<string, string> = {
  reminder: 'Reminder',
  followup: 'Follow-up',
  check: 'Check-in',
};

export function humanizeKind(kind: string): string {
  return KIND_LABELS[kind] ?? kind.replace(/_/g, ' ');
}

export function humanizeStatus(status: string): { label: string; tone: CommitmentTone } {
  switch (status) {
    case 'pending':
      return { label: 'Watching', tone: 'active' };
    case 'fired':
      return { label: 'Fired', tone: 'done' };
    case 'expired':
      return { label: 'Expired', tone: 'cancelled' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'cancelled' };
    default:
      // An unrecognised status is shown verbatim, never hidden — losing a
      // row off this list is worse than an unstyled label, the same
      // asymmetry `taskStatus.ts`/`riskStatus.ts` use for their own unknowns.
      return { label: status, tone: 'cancelled' };
  }
}

/**
 * Which project does this commitment belong to — truthfully.
 *
 * `projectId: null` means the intent was never project-scoped (a workspace-
 * wide commitment) — that is NOT the same as "its project is gone", and must
 * read differently. A `projectId` that no longer matches any real project
 * (the project was deleted after the intent was created) is reported as
 * missing, never silently reattached to some other project.
 */
export function resolveProjectDisplay(
  projectId: string | null,
  projects: Array<{ id: string; name: string }>
): CommitmentProjectInfo {
  if (!projectId) return { id: null, name: 'All projects', missing: false };
  const match = projects.find((p) => p.id === projectId);
  if (!match) return { id: projectId, name: 'Project no longer exists', missing: true };
  return { id: projectId, name: match.name, missing: false };
}

export function buildDisplayCommitments(
  intents: ScheduledIntent[],
  projects: Array<{ id: string; name: string }>
): DisplayCommitment[] {
  return intents.map((intent) => {
    const { label, tone } = humanizeStatus(intent.status);
    return {
      intent,
      project: resolveProjectDisplay(intent.projectId, projects),
      kindLabel: humanizeKind(intent.kind),
      conditionLabel: humanizeCondition(intent.conditionType),
      actionLabel: humanizeAction(intent.action),
      statusLabel: label,
      statusTone: tone,
    };
  });
}

/**
 * Active (still watching) sorted soonest-first; resolved (fired/expired/
 * cancelled) sorted most-recent-first — the two questions this UI exists to
 * answer ("what is Atlas still watching" and "what has it already done")
 * read naturally in opposite chronological directions.
 */
export function splitByStatus(items: DisplayCommitment[]): {
  active: DisplayCommitment[];
  resolved: DisplayCommitment[];
} {
  const active = items
    .filter((i) => i.intent.status === 'pending')
    .sort((a, b) => a.intent.fireAt - b.intent.fireAt);
  const resolved = items
    .filter((i) => i.intent.status !== 'pending')
    .sort((a, b) => b.intent.fireAt - a.intent.fireAt);
  return { active, resolved };
}
