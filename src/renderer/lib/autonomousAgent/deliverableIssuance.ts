/**
 * Deliverable Issuance Control — ATLAS_PM_WORKFLOWS.md, workflow #1.
 *
 * A Mission type has existed for this since Foundation v1 (`deliverable_issuance`
 * in `missions.ts`) and the whole engine behind it — deadline window, Activity,
 * proposals, approval — is shipped and certified. What did not exist was any way
 * for a PM to START one: the only route was asking Atlas in chat, which required
 * knowing that Mission types exist at all.
 *
 * This module is that missing deterministic door. It is NOT a second Mission
 * engine: it persists the identical `scheduled_intents` row the `create_mission`
 * tool does, so the same evaluator, the same warning window, the same Activity
 * writer, the same proposal policy and the same completion rule all apply
 * unchanged. The one thing it adds is the thing a UI needs and a model must never
 * be asked for: **canonical identity**.
 *
 * Rules this module exists to enforce:
 *   - **The row owns the identity.** Monitoring is addressed by the deliverable's
 *     canonical id — never by name, reference or "whatever is on screen". Two
 *     projects can hold a deliverable coded AF-102; only one of them is the row
 *     the PM clicked.
 *   - **One responsibility per deliverable.** An existing live Mission means the
 *     PM is told so; nothing is created. See `findActiveDeliverableIssuanceMission`.
 *   - **The deliverable's own status is the authority.** A cancelled / delivered /
 *     approved deliverable cannot be monitored — there is no issuance left to
 *     watch. Unknown status counts as OPEN, the same asymmetry every status
 *     predicate in this codebase uses.
 *   - **The deadline is derived, never frozen.** The Mission is created with NO
 *     explicit `missionDeadlineAt`, so the engine keeps reading the deliverable's
 *     live `plannedDue`. A re-dated deliverable is followed automatically; a
 *     stored copy of the old date would be a lie the PM acts on.
 */

import { ipc } from '../ipc';
import { appError } from '../../store/useLogStore';
import { blockMutationForProjectId } from '../projectAuthority';
import { isOpenDeliverable } from '../registerStatus';
import type { ScheduledIntent } from '../bindings';
import {
  findActiveMission,
  isActiveMission,
  missionMonitoringState,
  pickMission,
  type MissionMonitoringState,
} from './missionMonitoring';

/** The canonical Mission kind. One spelling, asserted equal to the registry's own. */
export const DELIVERABLE_ISSUANCE_MISSION_KIND = 'deliverable_issuance';

/** The subset of a `ProjectDeliverable` row this module needs. */
export interface DeliverableIssuanceTarget {
  id: string;
  /** The row's canonical project — used to prove the Mission targets the same project. */
  projectId?: string | null;
  code?: string | null;
  title?: string | null;
  status?: string | null;
  plannedDue?: number | null;
}

/** Mission OUTCOME states, from the PM's point of view — never the lifecycle word. */
export type DeliverableMonitoringState = MissionMonitoringState;

/** "AF-102 — Burðarþolshönnun", falling back to whichever half exists. */
export function deliverableIssuanceLabel(target: DeliverableIssuanceTarget | null | undefined): string {
  const ref = String(target?.code ?? '').trim();
  const name = String(target?.title ?? '').trim();
  if (ref && name) return `${ref} — ${name}`;
  return ref || name || 'the deliverable';
}

/**
 * Is this row a Mission that is STILL responsible for this deliverable?
 *
 * Paused counts — pausing is not completion (the same rule `splitCommitments`
 * uses). A cancelled/expired lifecycle, or a terminal outcome, does NOT count:
 * the responsibility is over, so a new one may be started.
 */
export function isActiveDeliverableIssuance(intent: ScheduledIntent | null | undefined): boolean {
  return isActiveMission(intent, DELIVERABLE_ISSUANCE_MISSION_KIND);
}

/**
 * The ONE duplicate check for this workflow. Addressed by canonical id, so it
 * cannot match a same-coded deliverable in another project.
 */
export function findActiveDeliverableIssuanceMission(
  intents: readonly ScheduledIntent[] | null | undefined,
  deliverableId: string | null | undefined,
): ScheduledIntent | null {
  return findActiveMission(intents, DELIVERABLE_ISSUANCE_MISSION_KIND, deliverableId);
}

/**
 * What the register badge should say for one deliverable — or `null` when Atlas
 * is not responsible for it. A completed/blocked Mission is reported so the
 * register reflects that the monitoring ran, but a cancelled LIFECYCLE is not
 * (the user stopped it, so the badge must disappear, not claim credit).
 */
export function deliverableMonitoringState(
  intent: ScheduledIntent | null | undefined,
  runtimeActive = false,
): DeliverableMonitoringState | null {
  return missionMonitoringState(intent, DELIVERABLE_ISSUANCE_MISSION_KIND, runtimeActive);
}

/**
 * The mission to DISPLAY for a deliverable — the one that needs the PM's
 * attention wins over one quietly monitoring, and a live one wins over history.
 */
export function pickDeliverableMission(
  intents: readonly ScheduledIntent[] | null | undefined,
  deliverableId: string | null | undefined,
): ScheduledIntent | null {
  return pickMission(intents, DELIVERABLE_ISSUANCE_MISSION_KIND, deliverableId);
}

export interface StartDeliverableMonitoringInput {
  /** Canonical project id — from the row, never from "the active page". */
  projectId: string;
  /** The canonical deliverable row the user acted on. */
  deliverable: DeliverableIssuanceTarget;
}

export type StartDeliverableMonitoringResult =
  | {
      ok: true;
      mission: ScheduledIntent;
      /** True when a live Mission already covered this deliverable and NOTHING was created. */
      alreadyMonitoring: boolean;
      label: string;
    }
  | {
      ok: false;
      reason:
        | 'missing-project'
        | 'missing-target'
        | 'target-project-mismatch'
        | 'project-not-writable'
        | 'terminal-deliverable'
        | 'read-failed'
        | 'create-failed';
      label: string;
      /** The app-authored refusal sentence when a project/lifecycle rule blocked it. */
      message?: string;
    };

/**
 * Start (or discover) the issuance Mission for ONE deliverable.
 *
 * Deliberately takes the row, not a name: everything persisted is a canonical id
 * or a value read off that row. No model is involved, and a failure is returned
 * as a reason — never a success-shaped string.
 */
export async function startDeliverableIssuanceMonitoring(
  input: StartDeliverableMonitoringInput,
): Promise<StartDeliverableMonitoringResult> {
  const label = deliverableIssuanceLabel(input.deliverable);
  const projectId = String(input.projectId ?? '').trim();
  const targetId = String(input.deliverable?.id ?? '').trim();

  if (!projectId) return { ok: false, reason: 'missing-project', label };
  if (!targetId) return { ok: false, reason: 'missing-target', label };

  // Canonical identity: the row must belong to the project the Mission is
  // created in. Canonical id and canonical project, both from the row.
  const targetProjectId = String(input.deliverable?.projectId ?? '').trim();
  if (targetProjectId && targetProjectId !== projectId) {
    return {
      ok: false,
      reason: 'target-project-mismatch',
      label,
      message:
        `That deliverable belongs to a different project than the one this request is for, so nothing was created. ` +
        `Nothing was changed.`,
    };
  }

  // PROJECT LIFECYCLE — the authoritative gate this deterministic door used to
  // bypass. This module calls `ipc.scheduledIntent.create` directly, so the
  // tool-executor lifecycle gate never ran and a Mission could be armed on a
  // Frozen/Closed project. The row was persisted; only the evaluator deferred
  // it. Reuse the ONE policy here, before persistence; Rust enforces it again.
  const lifecycleBlock = await blockMutationForProjectId(projectId);
  if (lifecycleBlock) {
    return { ok: false, reason: 'project-not-writable', label, message: lifecycleBlock.content };
  }

  // The deliverable's OWN status is the authority. No issuance is left to watch
  // once it is delivered, approved or cancelled. (Unknown status counts as open.)
  if (!isOpenDeliverable(input.deliverable)) {
    return { ok: false, reason: 'terminal-deliverable', label };
  }

  let intents: ScheduledIntent[] = [];
  try {
    intents = (await ipc.scheduledIntent.list(projectId)) || [];
  } catch (e) {
    appError('[DeliverableIssuance]', 'Could not read existing Missions before starting one', {
      projectId,
      error: String(e),
    });
    return { ok: false, reason: 'read-failed', label };
  }

  const existing = findActiveDeliverableIssuanceMission(intents, targetId);
  if (existing) return { ok: true, mission: existing, alreadyMonitoring: true, label };

  try {
    const mission = await ipc.scheduledIntent.create({
      projectId,
      kind: 'reminder',
      // The label is the row's title in Commitments — "AF-102 — Burðarþolshönnun".
      title: label,
      detail: 'Monitoring issuance until it is issued.',
      // Armed and immediately due, so the first evaluation (event or fallback
      // sweep) sees it without waiting for a scheduling window.
      fireAt: Date.now(),
      conditionType: 'always',
      action: 'notify',
      actionPayload: '{}',
      commitmentKind: 'mission',
      triggerKind: 'mission',
      missionKind: DELIVERABLE_ISSUANCE_MISSION_KIND,
      missionStatus: 'active',
      missionObjective: `Issue ${label}`,
      missionTargetType: 'deliverable',
      missionTargetId: targetId,
      // Deliberately NULL: the engine derives the deadline from the deliverable's
      // live `plannedDue`, so re-dating the deliverable is followed automatically.
      // Freezing it here would keep warning against a date that no longer applies.
      missionDeadlineAt: null,
      missionMonitorImpact: false,
    });
    return { ok: true, mission, alreadyMonitoring: false, label };
  } catch (e) {
    appError('[DeliverableIssuance]', 'Could not create the issuance Mission', {
      projectId,
      targetId,
      error: String(e),
    });
    return { ok: false, reason: 'create-failed', label };
  }
}
