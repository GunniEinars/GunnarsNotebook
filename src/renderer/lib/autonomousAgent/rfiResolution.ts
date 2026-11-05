/**
 * RFI Resolution Control — ATLAS_PM_WORKFLOWS.md, workflow #2.
 *
 * "Keep an eye on this RFI until it is resolved."
 *
 * Exactly like Deliverable Issuance Control, the Mission type
 * (`rfi_resolution` in `missions.ts`), the evaluator, the semantic events, the
 * deadline window, the Activity ledger, the bounded follow-up-task proposal and
 * the approval gate all shipped and were certified with Foundation v1. What did
 * not exist was any way for a PM to START one except by asking Atlas in chat.
 *
 * This module is that deterministic door, and it reuses the SAME duplicate
 * policy as the deliverable workflow (`missionMonitoring.ts`) rather than
 * expressing a second one.
 *
 * Two deliberate differences from the deliverable workflow:
 *
 *   1. **Impact monitoring is ON.** `rfi_resolution` is the one Mission type
 *      that declares an analytical substep (`rfi_impact_review`, lookahead 14
 *      days). A PM who hands over an RFI wants to be told when it starts to
 *      matter, not merely when a date arrives — so the Mission this module
 *      creates enables `missionMonitorImpact`. The Skill is still invoked by the
 *      SHARED engine on the Mission's existing activation events and daily
 *      fallback, never from a render, and it is never completion authority.
 *
 *   2. **The deadline is derived by the TYPE, not frozen here.** Like a
 *      deliverable's `plannedDue`, an RFI's `responseDue` is the live, canonical
 *      date; the evaluator reports it as `derivedDeadlineAt` and the engine
 *      prefers an explicit Mission deadline only when one was actually given
 *      (the chat tool's `deadlineAt`). Storing a copy would keep warning against
 *      a response date the RFI no longer has.
 */

import { ipc } from '../ipc';
import { appError } from '../../store/useLogStore';
import { blockMutationForProjectId } from '../projectAuthority';
import { isAnsweredRfi, isOpenRfi } from '../rfiStatus';
import { missionTargetLabel } from './missions';
import type { ScheduledIntent } from '../bindings';
import {
  findActiveMission,
  missionMonitoringState,
  pickMission,
  type MissionMonitoringState,
} from './missionMonitoring';

/** The canonical Mission kind. One spelling, asserted equal to the registry's own. */
export const RFI_RESOLUTION_MISSION_KIND = 'rfi_resolution';

/** The subset of an `Rfi` row this module needs. */
export interface RfiResolutionTarget {
  id: string;
  /** The row's canonical project — used to prove the Mission targets the same project. */
  projectId?: string | null;
  rfiNo?: string | null;
  subject?: string | null;
  status?: string | null;
  responseDue?: number | null;
}

/** "RFI-031 — Foundation detail clarification" — the same label the Mission engine uses. */
export function rfiResolutionLabel(target: RfiResolutionTarget | null | undefined): string {
  return missionTargetLabel(target ?? null, 'rfi');
}

/**
 * Is there any resolution work left to own?
 *
 * Deliberately the SAME classification the Mission evaluator applies, expressed
 * with the shared predicates rather than a second status list:
 *
 *   - `closed` / `rejected` / `cancelled` → terminal, no door (`isOpenRfi`)
 *   - `answered` → already resolved per the Mission contract, no door
 *   - everything else → the evaluator reports `still_active`, so it IS worth
 *     monitoring.
 *
 * NOT `isAwaitingResponse` alone: that is an allow-list of the four statuses we
 * recognise, so it would refuse an RFI whose status the app cannot classify —
 * a row the evaluator would happily monitor. Unknown statuses stay monitorable,
 * the same asymmetry `rfiStatus.ts` uses for `isOpenRfi`.
 */
export function isResolvableRfi(rfi: RfiResolutionTarget | null | undefined): boolean {
  if (!rfi) return false;
  return isOpenRfi(rfi) && !isAnsweredRfi(rfi);
}

/** The one duplicate check for this workflow — canonical target id only. */
export function findActiveRfiResolutionMission(
  intents: readonly ScheduledIntent[] | null | undefined,
  rfiId: string | null | undefined,
): ScheduledIntent | null {
  return findActiveMission(intents, RFI_RESOLUTION_MISSION_KIND, rfiId);
}

/** Register badge state, or null when Atlas holds no responsibility for this RFI. */
export function rfiResolutionMonitoringState(
  intent: ScheduledIntent | null | undefined,
  runtimeActive = false,
): MissionMonitoringState | null {
  return missionMonitoringState(intent, RFI_RESOLUTION_MISSION_KIND, runtimeActive);
}

/** The Mission to display for an RFI — attention first, live over history. */
export function pickRfiResolutionMission(
  intents: readonly ScheduledIntent[] | null | undefined,
  rfiId: string | null | undefined,
): ScheduledIntent | null {
  return pickMission(intents, RFI_RESOLUTION_MISSION_KIND, rfiId);
}

export interface StartRfiMonitoringInput {
  /** Canonical project id — from the row, never from "the active page". */
  projectId: string;
  /** The canonical RFI row the user acted on. */
  rfi: RfiResolutionTarget;
}

export type StartRfiMonitoringResult =
  | {
      ok: true;
      mission: ScheduledIntent;
      /** True when a live Mission already covered this RFI and NOTHING was created. */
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
         | 'not-awaiting-response'
         | 'read-failed'
         | 'create-failed';
       label: string;
       /** The app-authored refusal sentence when a project/lifecycle rule blocked it. */
       message?: string;
     };

/**
 * Start (or discover) the resolution Mission for ONE RFI.
 *
 * Deliberately takes the row, not a name: everything persisted is a canonical id
 * or a value read off that row. No model is involved, and a failure is returned
 * as a reason — never a success-shaped string.
 */
export async function startRfiResolutionMonitoring(
  input: StartRfiMonitoringInput,
): Promise<StartRfiMonitoringResult> {
  const label = rfiResolutionLabel(input.rfi);
  const projectId = String(input.projectId ?? '').trim();
  const targetId = String(input.rfi?.id ?? '').trim();

  if (!projectId) return { ok: false, reason: 'missing-project', label };
  if (!targetId) return { ok: false, reason: 'missing-target', label };

  // The row's OWN project must agree with the project the Mission is created
  // in. A stale/forged candidate row could otherwise arm a Mission in project A
  // that monitors a row in project B — the cross-project identity failure every
  // canonical-id path in this codebase exists to prevent.
  const targetProjectId = String(input.rfi?.projectId ?? '').trim();
  if (targetProjectId && targetProjectId !== projectId) {
    return {
      ok: false,
      reason: 'target-project-mismatch',
      label,
      message:
        `That RFI belongs to a different project than the one this request is for, so nothing was created. ` +
        `Nothing was changed.`,
    };
  }

  // PROJECT LIFECYCLE — the authoritative gate this deterministic door used to
  // bypass. `ipc.scheduledIntent.create` is a direct persistence command, not a
  // tool-executor write, so a frozen/closed/unknown project could have a Mission
  // armed on it. The evaluator then deferred it and the UI said "Saved", but the
  // row had already been written. Reusing the ONE lifecycle policy here (and
  // enforcing it again in Rust) means the refusal happens before persistence.
  const lifecycleBlock = await blockMutationForProjectId(projectId);
  if (lifecycleBlock) {
    return { ok: false, reason: 'project-not-writable', label, message: lifecycleBlock.content };
  }

  // Nothing left to resolve: answered / closed / rejected / cancelled.
  if (!isResolvableRfi(input.rfi)) return { ok: false, reason: 'not-awaiting-response', label };

  let intents: ScheduledIntent[] = [];
  try {
    intents = (await ipc.scheduledIntent.list(projectId)) || [];
  } catch (e) {
    appError('[RfiResolution]', 'Could not read existing Missions before starting one', {
      projectId,
      error: String(e),
    });
    return { ok: false, reason: 'read-failed', label };
  }

  const existing = findActiveRfiResolutionMission(intents, targetId);
  if (existing) return { ok: true, mission: existing, alreadyMonitoring: true, label };

  try {
    const mission = await ipc.scheduledIntent.create({
      projectId,
      kind: 'reminder',
      // The label is the row's title in Commitments — "RFI-031 — …".
      title: label,
      detail: 'Monitoring the response until it is resolved.',
      // Armed and immediately due, so the first evaluation (event or fallback
      // sweep) sees it without waiting for a scheduling window.
      fireAt: Date.now(),
      conditionType: 'always',
      action: 'notify',
      actionPayload: '{}',
      commitmentKind: 'mission',
      triggerKind: 'mission',
      missionKind: RFI_RESOLUTION_MISSION_KIND,
      missionStatus: 'active',
      missionObjective: `Resolve ${label}`,
      missionTargetType: 'rfi',
      missionTargetId: targetId,
      // NULL on purpose: the RFI evaluator derives the deadline from the row's
      // live `responseDue`, so re-dating the RFI is followed automatically.
      missionDeadlineAt: null,
      // The workflow's whole point — the bounded `rfi_impact_review` Skill runs
      // as the engine's declared analytical substep, on the Mission's own
      // activation events and daily fallback. Never on render, never in a poll
      // loop, and never as completion authority.
      missionMonitorImpact: true,
    });
    return { ok: true, mission, alreadyMonitoring: false, label };
  } catch (e) {
    appError('[RfiResolution]', 'Could not create the resolution Mission', {
      projectId,
      targetId,
      error: String(e),
    });
    return { ok: false, reason: 'create-failed', label };
  }
}
