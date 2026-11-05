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
import { describeRecurrence, type RoutineRecurrenceRule } from './routineRecurrence';
import { domainEventLabel } from './domainEvents';
import { humanizeMissionStatus, isMission, isTerminalMissionStatus } from './missions';
import {
  deriveCommitmentTruth,
  type CommitmentActivation,
  type CommitmentDormancyReason,
  type CommitmentRuntimeSnapshot,
} from './commitmentStatus';

export interface CommitmentProjectInfo {
  id: string | null;
  name: string;
  /** True when a `projectId` was recorded but no longer matches a real project. */
  missing: boolean;
}

export type CommitmentTone = 'active' | 'paused' | 'done' | 'cancelled';

export interface DisplayCommitment {
  intent: ScheduledIntent;
  project: CommitmentProjectInfo;
  kindLabel: string;
  conditionLabel: string;
  actionLabel: string;
  statusLabel: string;
  statusTone: CommitmentTone;
  /**
   * The truthful activation for this row, when the caller supplied the live
   * runtime. `null` means the caller did not (pure display tests, or a surface
   * that genuinely has no runtime facts); the UI must pass runtime.
   */
  activation: CommitmentActivation | null;
  /** True only when the runtime that evaluates this row is live. */
  activeNow: boolean | null;
  /** Why it is saved but not running, when that is the case. */
  dormancyReason?: CommitmentDormancyReason;
  /** ATLAS_EVOLUTION_PLAN.md Delivery 2 — null for a `deferred` (one-shot) commitment. */
  recurrenceLabel: string | null;
  /**
   * ATLAS_EVOLUTION_PLAN.md Delivery 5 — null for a scheduled commitment; a
   * PM-facing sentence for an event watch ("When RFI status changed"). Never the
   * raw `rfi.status_changed` string.
   */
  triggerLabel: string | null;
  /**
   * ATLAS_EVOLUTION_PLAN.md Delivery 6 — true when this row is a Mission, so the
   * UI groups it as a persistent responsibility rather than a cadence.
   */
  isMission: boolean;
  /**
   * ATLAS_PM_WORKFLOWS.md (Deliverable Issuance Control) — the date a Mission is
   * working to, or null when it has none. For a deliverable Mission the Mission
   * row deliberately stores NO deadline: the engine keeps deriving it from the
   * deliverable's live `plannedDue`, so a re-dated deliverable is followed
   * automatically. The caller therefore passes the current target deadlines in,
   * rather than this module freezing a value the Mission itself refuses to freeze.
   */
  missionDeadlineAt: number | null;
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

// ATLAS_EVOLUTION_PLAN.md Delivery 3: `escalate_task`/`create_task` were
// declared here (and in the Rust doc comment) but never actually creatable —
// `schedule_reminder` never exposed an `action` parameter, so nothing ever
// wrote either value. Confirmed unused repo-wide and removed rather than
// implemented (brief §21's "preferred if unused" path). A row carrying either
// legacy string, or any other unrecognised action, still renders readably via
// the fallback below rather than a raw enum value.
const ACTION_LABELS: Record<string, string> = {
  notify: 'Notify you',
  run_skill: 'Run a Skill',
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
    case 'paused':
      return { label: 'Paused', tone: 'paused' };
    // B3 — a delivery attempt began but could not be confirmed. This is NOT
    // "Paused" (the user did not pause it) and not "Fired" (delivery is not
    // claimed). It needs a decision, so it reads as an attention state.
    case 'delivery_unconfirmed':
      return { label: 'Delivery unconfirmed', tone: 'paused' };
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

/** `recurrence_rule` is opaque JSON at rest; a malformed or missing one on a routine row renders as "recurring" rather than throwing. */
function parseRecurrenceRule(raw: string | null): RoutineRecurrenceRule | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && typeof parsed.type === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function toneForActivation(
  activation: CommitmentActivation,
  missionStatus: string | null | undefined,
): CommitmentTone {
  switch (activation) {
    case 'monitoring':
      return 'active';
    case 'needs-attention':
      return 'paused';
    case 'saved':
    case 'paused':
    case 'delivery-unconfirmed':
      return 'paused';
    case 'completed':
    case 'fired':
      return 'done';
    case 'blocked':
    case 'cancelled':
    case 'expired':
      return 'cancelled';
    default:
      return missionStatus === 'completed' ? 'done' : 'cancelled';
  }
}

export function buildDisplayCommitments(
  intents: ScheduledIntent[],
  projects: Array<{ id: string; name: string }>,
  /**
   * Current deadline per Mission target id, for Missions that carry no explicit
   * `missionDeadlineAt` (deliverable Missions derive theirs from `plannedDue`).
   * Optional so every existing caller and test is unaffected.
   */
  targetDeadlines?: Record<string, number>,
  /**
   * P1-03 — the live runtime facts. Supplied by every user-facing surface so a
   * pending row with monitoring OFF reads "Saved", never "Monitoring". Omitted
   * only by pure display tests, which then keep the persisted labels.
   */
  runtime?: CommitmentRuntimeSnapshot,
): DisplayCommitment[] {
  return intents.map((intent) => {
    const mission = isMission(intent);
    const truth = runtime ? deriveCommitmentTruth(intent, runtime) : null;
    // When the live runtime is available it owns the label: a saved watch with
    // monitoring off is NOT "Watching". Without it, the persisted outcome is the
    // only honest thing to render.
    const { label, tone } = truth
      ? {
          label: truth.label,
          tone: toneForActivation(truth.activation, intent.missionStatus),
        }
      : mission
        ? {
            label: humanizeMissionStatus(intent.missionStatus),
            tone: (intent.missionStatus === 'completed'
              ? 'done'
              : intent.missionStatus === 'blocked'
                ? 'cancelled'
                : intent.missionStatus === 'needs_attention'
                  ? 'paused'
                  : 'active') as CommitmentTone,
          }
        : humanizeStatus(intent.status);
    const isEvent = intent.triggerKind === 'event';
    const rule = intent.commitmentKind === 'routine' && !isEvent ? parseRecurrenceRule(intent.recurrenceRule) : null;
    // An explicit Mission deadline wins; otherwise the caller's view of the live
    // target (a deliverable's `plannedDue`) — never the row's `fireAt`, which is
    // merely the next evaluation and would read as a due date that is not one.
    const missionDeadlineAt = mission
      ? (typeof intent.missionDeadlineAt === 'number' && intent.missionDeadlineAt > 0
          ? intent.missionDeadlineAt
          : targetDeadlines?.[intent.missionTargetId] ?? null)
      : null;
    return {
      intent,
      project: resolveProjectDisplay(intent.projectId, projects),
      kindLabel: humanizeKind(intent.kind),
      conditionLabel: humanizeCondition(intent.conditionType),
      actionLabel: humanizeAction(intent.action),
      statusLabel: label,
      statusTone: tone,
      activation: truth?.activation ?? null,
      activeNow: truth?.active ?? null,
      dormancyReason: truth?.reason,
      // An event watch has no cadence — showing "recurring" for it would be a lie.
      recurrenceLabel:
        intent.commitmentKind === 'routine' && !isEvent ? (rule ? describeRecurrence(rule) : 'recurring') : null,
      triggerLabel: isEvent ? `When ${domainEventLabel(intent.eventType).toLowerCase()}` : null,
      isMission: mission,
      missionDeadlineAt,
    };
  });
}

/**
 * Three groups, matching what a user actually asks about this UI: routines
 * still running, one-off commitments still pending, and everything already
 * resolved. Routines/deferred sort soonest-first (their next occurrence is
 * the useful thing to see); resolved sorts most-recent-first — the two
 * questions this UI exists to answer ("what is Atlas still watching" and
 * "what has it already done") read naturally in opposite chronological
 * directions. A PAUSED routine counts as still active (§19 — paused is not
 * a terminal state) and sorts among the routines by its stored `fireAt`
 * even though it will not actually fire until resumed.
 */
export function splitCommitments(items: DisplayCommitment[]): {
  missions: DisplayCommitment[];
  watching: DisplayCommitment[];
  routines: DisplayCommitment[];
  deferred: DisplayCommitment[];
  unconfirmed: DisplayCommitment[];
  resolved: DisplayCommitment[];
} {
  // A Mission is "still owned" while its lifecycle is pending/paused AND its
  // OUTCOME is not terminal. A completed/blocked Mission is RESOLVED — it is not
  // still being monitored, and listing it as active would misrepresent the
  // responsibility.
  const activeStatus = (i: DisplayCommitment) =>
    (i.intent.status === 'pending' || i.intent.status === 'paused') &&
    !(i.isMission && isTerminalMissionStatus(i.intent.missionStatus));
  const byFireAt = (a: DisplayCommitment, b: DisplayCommitment) => a.intent.fireAt - b.intent.fireAt;

  // B3 — a delivery that could not be confirmed is neither active nor history:
  // it must stay visible and be the one thing the user can retry or dismiss.
  const unconfirmed = items.filter((i) => i.intent.status === 'delivery_unconfirmed').sort(byFireAt);

  const missions = items.filter((i) => i.isMission && activeStatus(i)).sort(byFireAt);
  // Delivery 5 — an event watch is its own group. It is a `routine` by kind (a
  // standing commitment) but it has no cadence, so listing it under "Routines"
  // beside "Every Monday at 08:00" would misdescribe it.
  const watching = items
    .filter((i) => i.intent.triggerKind === 'event' && activeStatus(i))
    .sort(byFireAt);
  const routines = items
    .filter(
      (i) =>
        i.intent.commitmentKind === 'routine' &&
        !i.isMission &&
        i.intent.triggerKind !== 'event' &&
        activeStatus(i),
    )
    .sort(byFireAt);
  const deferred = items
    .filter((i) => i.intent.commitmentKind !== 'routine' && !i.isMission && activeStatus(i))
    .sort(byFireAt);
  const resolved = items
    .filter((i) => !activeStatus(i) && i.intent.status !== 'delivery_unconfirmed')
    .sort((a, b) => b.intent.fireAt - a.intent.fireAt);
  return { missions, watching, routines, deferred, unconfirmed, resolved };
}
