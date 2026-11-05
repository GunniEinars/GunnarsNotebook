/**
 * The ONE Mission lookup, shared by every PM workflow.
 *
 * Deliverable Issuance Control introduced the first user-facing door onto the
 * Mission substrate; RFI Resolution Control needed the identical four questions:
 *
 *   - is this row a Mission that is still responsible?
 *   - does one already cover THIS target?
 *   - what state should the register badge show?
 *   - which one do I display when more than one exists?
 *
 * Copying them would have produced a second duplicate policy, and two copies of
 * an identity rule drift — the failure `targetResolution.ts` and
 * `registerStatus.ts` both exist to prevent. So the logic lives here once,
 * keyed on a Mission KIND, and each workflow module only supplies its own kind
 * plus its own domain-specific refusal.
 *
 * Everything here is pure: no IPC, no React, no logging.
 *
 * Identity is CANONICAL. Matching is by the target row's own id, never a name,
 * a reference number or "whatever the active page is showing" — two projects
 * routinely hold an RFI-031 and a deliverable coded AF-102.
 */

import type { ScheduledIntent } from '../bindings';
import { isTerminalMissionStatus } from './missions';

/**
 * A Mission's OUTCOME from the PM's point of view — never the lifecycle word.
 *
 * `saved` is the P1-03 addition: the responsibility is recorded, but the runtime
 * that would evaluate it is not running, so the register must not claim
 * "Monitoring". It is a runtime state, not an outcome, but it belongs in the
 * same badge vocabulary so no caller can accidentally render "Monitoring" from
 * the persisted row alone.
 */
export type MissionMonitoringState =
  | 'monitoring'
  | 'saved'
  | 'needs_attention'
  | 'completed'
  | 'blocked';

/**
 * Is this Mission still RESPONSIBLE for its target?
 *
 * Paused counts — pausing is not completion (the rule `splitCommitments` uses).
 * A cancelled/expired lifecycle, or a terminal outcome, does not: the
 * responsibility is over, so a new one may be started.
 */
export function isActiveMission(
  intent: ScheduledIntent | null | undefined,
  missionKind?: string,
): boolean {
  if (!intent) return false;
  if (intent.commitmentKind !== 'mission') return false;
  if (missionKind && intent.missionKind !== missionKind) return false;
  if (!intent.missionKind) return false;
  if (intent.status !== 'pending' && intent.status !== 'paused') return false;
  return !isTerminalMissionStatus(intent.missionStatus);
}

/**
 * The one duplicate check. Addressed by canonical target id, so it cannot match
 * a same-coded row in another project.
 */
export function findActiveMission(
  intents: readonly ScheduledIntent[] | null | undefined,
  missionKind: string,
  targetId: string | null | undefined,
): ScheduledIntent | null {
  const id = String(targetId ?? '').trim();
  if (!id) return null;
  return (
    (intents ?? []).find((i) => isActiveMission(i, missionKind) && i.missionTargetId === id) ?? null
  );
}

/**
 * What the register badge should say for one target — or `null` when Atlas is
 * not responsible for it.
 *
 * A completed/blocked Mission is reported so the register reflects that the
 * monitoring ran; a cancelled LIFECYCLE is not (the user stopped it, so the
 * badge must disappear rather than claim credit).
 */
export function missionMonitoringState(
  intent: ScheduledIntent | null | undefined,
  missionKind: string,
  /**
   * P1-03 — whether the runtime that evaluates Missions is live right now.
   * FAIL CLOSED: a caller that has no runtime facts must not be handed the old
   * "Monitoring" answer. Every user-facing surface passes the real value; a
   * pure test that wants the active state says so explicitly.
   */
  runtimeActive = false,
): MissionMonitoringState | null {
  if (!intent || intent.commitmentKind !== 'mission') return null;
  if (intent.missionKind !== missionKind) return null;
  if (intent.status !== 'pending' && intent.status !== 'paused') return null;
  switch (intent.missionStatus) {
    case 'active':
      return runtimeActive ? 'monitoring' : 'saved';
    case 'needs_attention':
      return 'needs_attention';
    case 'completed':
      return 'completed';
    case 'blocked':
      return 'blocked';
    default:
      return null;
  }
}

const STATE_PRIORITY: Record<MissionMonitoringState, number> = {
  needs_attention: 0,
  monitoring: 1,
  saved: 2,
  blocked: 3,
  completed: 4,
};

/**
 * The Mission to DISPLAY for a target. If duplicates somehow exist (a
 * pre-feature chat-created one plus a UI-created one, say), the one that needs
 * the PM's attention wins over one that is quietly monitoring, and a live one
 * wins over history — never an arbitrary `find()` result.
 */
export function pickMission(
  intents: readonly ScheduledIntent[] | null | undefined,
  missionKind: string,
  targetId: string | null | undefined,
): ScheduledIntent | null {
  const id = String(targetId ?? '').trim();
  if (!id) return null;
  const scored: Array<{ intent: ScheduledIntent; state: MissionMonitoringState }> = [];
  for (const intent of intents ?? []) {
    if (intent.missionTargetId !== id) continue;
    const state = missionMonitoringState(intent, missionKind);
    if (state) scored.push({ intent, state });
  }
  if (scored.length === 0) return null;
  scored.sort(
    (a, b) => STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state] || b.intent.createdAt - a.intent.createdAt,
  );
  return scored[0].intent;
}
