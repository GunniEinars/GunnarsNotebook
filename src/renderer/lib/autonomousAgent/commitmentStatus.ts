/**
 * THE ONE truthful status projection for a stored commitment.
 *
 * P1-03: a Mission or event Watch was created and reported as armed while the
 * runtime that evaluates it was not running. The persisted row is a RECORD OF
 * INTENT; it is never proof that background work can happen. This module keeps
 * those two facts apart:
 *
 *   • `scheduled_intents` says what the user asked Atlas to own.
 *   • `autonomousAgentEnabled`, the loop state, the event-trigger subscription
 *     and the commitment-runtime heartbeat say whether anything is actually
 *     able to evaluate it.
 *
 * The same projection feeds the chat confirmation, `list_reminders`, JARVIS's
 * verified current-state block, the Atlas Commitments panel, the Morning Brief
 * and the register badges. One rule, so the surfaces cannot disagree.
 *
 * Deliberately PURE for its decisions. The only I/O is the explicit
 * `readCommitmentRuntimeSnapshot()` reader, which callers await — no module-level
 * listener, no hidden subscription and no second scheduler.
 */

import type { ScheduledIntent } from '../bindings';
import { isMission, isTerminalMissionStatus } from './missions';

/** The live runtime facts a commitment's eligibility depends on. */
export interface CommitmentRuntimeSnapshot {
  /** The ONE permission (`autonomousAgentEnabled`), never a UI-local copy. */
  monitoringEnabled: boolean;
  /** `AgentLoopState`: stopped | idle | observing | planning | executing | reporting | paused. */
  loopState: string;
  pauseReason: string | null;
  /** True only while the semantic event subscription is actually registered. */
  eventTriggersRunning: boolean;
  /** True while the app-heartbeat reminder runner owns its subscription. */
  commitmentRuntimeRunning: boolean;
  /**
   * P1-03 — projects the application may manage (lifecycle Active and a
   * non-terminal status). `false` means the project read failed. For an
   * authority fact the direction is FAIL-CLOSED: an unknown project state
   * withholds the "Monitoring" claim and reports `Saved — project state
   * unknown` instead.
   */
  projectLifecycleKnown: boolean;
  manageableProjectIds: ReadonlySet<string>;
  /**
   * Projects whose stored lifecycle value is present but UNRECOGNISED (a typo,
   * a future value, a hand-edited backup). They are not manageable, and calling
   * them "parked" would invent a state the user never set — `projectLifecycle.ts`
   * makes the same distinction for its refusal sentence.
   */
  unrecognisedProjectIds: ReadonlySet<string>;
}

export type CommitmentActivation =
  | 'monitoring'
  | 'saved'
  | 'paused'
  | 'needs-attention'
  | 'completed'
  | 'blocked'
  | 'cancelled'
  | 'expired'
  | 'fired'
  | 'delivery-unconfirmed';

export type CommitmentDormancyReason =
  | 'monitoring-off'
  | 'monitoring-not-running'
  | 'loop-paused'
  | 'event-triggers-off'
  | 'commitment-runtime-off'
  | 'project-parked'
  | 'project-state-unknown'
  | 'persisted-paused';

export interface CommitmentTruth {
  /** The truthful user-facing state for THIS row, right now. */
  activation: CommitmentActivation;
  /** True ONLY when the runtime that evaluates this row is live now. */
  active: boolean;
  /** True for a stored row that is not terminal (whether or not it can run). */
  saved: boolean;
  reason?: CommitmentDormancyReason;
  /** Compact chip label. */
  label: string;
  /** A truthful sentence fragment, e.g. "proactive monitoring is currently off". */
  reasonSentence: string;
}

/** The proactive loop is running its scheduled sweep (not stopped, not paused). */
export function loopIsLive(runtime: CommitmentRuntimeSnapshot): boolean {
  return (
    runtime.monitoringEnabled &&
    runtime.loopState !== 'stopped' &&
    runtime.loopState !== 'paused'
  );
}

/**
 * A Mission is evaluated by the loop's fallback sweep. A paused loop is not
 * running that sweep, so the Mission is not actively monitored even though a
 * semantic target event may still wake an evaluation during an automatic pause.
 * Understating is deliberate here: "paused" must never read as an armed promise.
 */
export function missionRuntimeIsLive(runtime: CommitmentRuntimeSnapshot): boolean {
  return loopIsLive(runtime);
}

/** An event Watch fires only through the semantic event subscription. */
export function watchRuntimeIsLive(runtime: CommitmentRuntimeSnapshot): boolean {
  return runtime.monitoringEnabled && runtime.eventTriggersRunning;
}

function dormantReason(runtime: CommitmentRuntimeSnapshot): CommitmentDormancyReason {
  if (!runtime.monitoringEnabled) return 'monitoring-off';
  if (runtime.loopState === 'stopped') return 'monitoring-not-running';
  if (runtime.loopState === 'paused') return 'loop-paused';
  return 'monitoring-not-running';
}

export function reasonSentenceFor(reason: CommitmentDormancyReason): string {
  switch (reason) {
    case 'monitoring-off':
      return 'proactive monitoring is currently OFF';
    case 'monitoring-not-running':
      return 'proactive monitoring is enabled but is not running';
    case 'loop-paused':
      return 'proactive monitoring is paused';
    case 'event-triggers-off':
      return 'event triggers are not running';
    case 'commitment-runtime-off':
      return 'the reminder runner is not running';
    case 'project-parked':
      return 'its project is frozen or closed, so Atlas is not managing it';
    case 'project-state-unknown':
      return 'the project state could not be read, so Atlas is not claiming to manage it';
    case 'persisted-paused':
      return 'the commitment is paused';
  }
}

function terminal(
  activation: CommitmentActivation,
  label: string,
  reasonSentence: string,
): CommitmentTruth {
  return { activation, active: false, saved: false, label, reasonSentence };
}

function savedInert(
  label: string,
  reason: CommitmentDormancyReason,
): CommitmentTruth {
  return {
    activation: 'saved',
    active: false,
    saved: true,
    reason,
    label,
    reasonSentence: reasonSentenceFor(reason),
  };
}

const MISSION_LABEL: Record<string, string> = {
  active: 'Monitoring',
  needs_attention: 'Needs your attention',
  completed: 'Completed',
  blocked: 'Blocked',
};

function missionOutcomeLabel(outcome: string): string {
  return MISSION_LABEL[outcome] ?? (outcome ? outcome.replace(/_/g, ' ') : 'Monitoring');
}

/**
 * Project ONE stored row against the live runtime. This is the only place that
 * decides whether a commitment is "armed". A pending row with no live evaluator
 * is `saved`, never `monitoring`/`watching`.
 */
export function deriveCommitmentTruth(
  intent: ScheduledIntent,
  runtime: CommitmentRuntimeSnapshot,
): CommitmentTruth {
  const status = String(intent.status ?? 'pending');
  const mission = isMission(intent);
  const outcome = mission ? String(intent.missionStatus ?? '') : '';

  // Persisted lifecycle/outcome first: a cancelled row is never "saved work".
  if (status === 'cancelled') return terminal('cancelled', 'Cancelled', 'the commitment was cancelled');
  if (status === 'expired') return terminal('expired', 'Expired', 'the commitment expired');
  if (status === 'fired') return terminal('fired', 'Fired', 'the commitment already fired');
  if (status === 'delivery_unconfirmed') {
    return terminal('delivery-unconfirmed', 'Delivery unconfirmed', 'delivery was not confirmed');
  }
  if (mission && isTerminalMissionStatus(outcome)) {
    return outcome === 'completed'
      ? terminal('completed', 'Completed', 'the Mission completed')
      : terminal('blocked', 'Blocked', 'the Mission is blocked');
  }
  if (status === 'paused') {
    return {
      activation: 'paused',
      active: false,
      saved: true,
      reason: 'persisted-paused',
      label: 'Paused',
      reasonSentence: reasonSentenceFor('persisted-paused'),
    };
  }

  // A Mission.
  if (mission) {
    // `evaluateMission` DEFERS a Mission on a Frozen/Closed project rather than
    // evaluating it. A live loop must not turn that deferral into "Monitoring".
    // A FAILED project read must not become an armed claim either: the guard
    // withholds "Monitoring" when it cannot establish that the project is
    // manageable. That is the fail-closed direction for an authority fact.
    if (intent.projectId) {
      if (!runtime.projectLifecycleKnown) {
        return savedInert('Saved — project state unknown', 'project-state-unknown');
      }
      const projectId = String(intent.projectId);
      if (!runtime.manageableProjectIds.has(projectId)) {
        // An UNRECOGNISED lifecycle is not "frozen or closed" — the user never set
        // either. Report the real distinction rather than a guessed state.
        return runtime.unrecognisedProjectIds.has(projectId)
          ? savedInert('Saved — project state unknown', 'project-state-unknown')
          : savedInert('Saved — project parked', 'project-parked');
      }
    }
    const live = missionRuntimeIsLive(runtime);
    if (outcome === 'needs_attention') {
      return live
        ? {
            activation: 'needs-attention',
            active: true,
            saved: true,
            label: 'Needs your attention',
            reasonSentence: 'its target needs attention',
          }
        : savedInert('Needs attention — not monitored', dormantReason(runtime));
    }
    if (live) {
      return {
        activation: 'monitoring',
        active: true,
        saved: true,
        label: missionOutcomeLabel(outcome || 'active'),
        reasonSentence: 'proactive monitoring is running',
      };
    }
    return savedInert(
      dormantReason(runtime) === 'loop-paused' ? 'Saved — monitoring paused' : 'Saved — monitoring off',
      dormantReason(runtime),
    );
  }

  // An event watch.
  if (String(intent.triggerKind ?? '') === 'event') {
    if (watchRuntimeIsLive(runtime)) {
      return {
        activation: 'monitoring',
        active: true,
        saved: true,
        label: 'Watching',
        reasonSentence: 'event triggers are running',
      };
    }
    return savedInert(
      dormantReason(runtime) === 'loop-paused'
        ? 'Saved — monitoring paused'
        : 'Saved — monitoring off',
      runtime.monitoringEnabled ? (runtime.loopState === 'paused' ? 'loop-paused' : 'event-triggers-off') : 'monitoring-off',
    );
  }

  // Time-based reminder / routine: the app heartbeat evaluates these even when
  // proactive AI monitoring is OFF (the established M1 behaviour).
  if (runtime.commitmentRuntimeRunning) {
    return {
      activation: 'monitoring',
      active: true,
      saved: true,
      label: 'Scheduled',
      reasonSentence: 'the reminder runner is running while the app is open',
    };
  }
  return savedInert('Saved — reminder runner off', 'commitment-runtime-off');
}

/** One short, truthful sentence for a creation confirmation. */
export function describeCommitmentDormancy(truth: CommitmentTruth): string {
  if (truth.active) return truth.reasonSentence;
  if (truth.reason === 'monitoring-off') {
    return 'proactive monitoring is currently OFF, so Atlas will not evaluate it';
  }
  if (truth.reason === 'event-triggers-off') {
    return 'event triggers are not running, so Atlas is not watching for changes';
  }
  if (truth.reason === 'loop-paused') {
    return 'proactive monitoring is paused, so Atlas is not running its scheduled evaluation';
  }
  if (truth.reason === 'commitment-runtime-off') {
    return 'the reminder runner is not running, so it will not fire';
  }
  if (truth.reason === 'project-parked') {
    return 'its project is frozen or closed, so Atlas is not managing it';
  }
  if (truth.reason === 'project-state-unknown') {
    return 'the project state could not be read, so Atlas is not claiming to manage it';
  }
  return 'proactive monitoring is enabled but is not running, so Atlas will not evaluate it';
}

/**
 * Read the live runtime facts. Dynamic imports deliberately: this module is
 * imported by `toolExecutor` and by UI pages, and the stores import the loop,
 * which imports the executor. The reads are cheap getters, never a subscription.
 */
export async function readCommitmentRuntimeSnapshot(): Promise<CommitmentRuntimeSnapshot> {
  let monitoringEnabled = false;
  let loopState = 'stopped';
  let pauseReason: string | null = null;

  try {
    const settings = await import('../../store/useAiSettingsStore');
    monitoringEnabled = settings.useAiSettingsStore.getState().autonomousAgentEnabled === true;
  } catch {
    monitoringEnabled = false;
  }
  try {
    const store = await import('../../store/useAutonomousAgentStore');
    const state = store.useAutonomousAgentStore.getState();
    loopState = String(state.loopState ?? 'stopped');
    pauseReason = state.pauseReason ?? null;
  } catch {
    loopState = 'stopped';
  }

  let eventTriggersRunning = false;
  try {
    eventTriggersRunning = (await import('./eventTriggers')).isEventTriggersRunning();
  } catch {
    eventTriggersRunning = false;
  }

  let commitmentRuntimeRunning = false;
  try {
    commitmentRuntimeRunning = (await import('./commitmentRuntime')).isCommitmentRuntimeRunning();
  } catch {
    commitmentRuntimeRunning = false;
  }

  // P1-03 — a Mission on a Frozen/Closed project is deferred by the evaluator,
  // so the projection needs the live manageability decision. A failed project
  // read leaves `Known` false, and `deriveCommitmentTruth` then returns
  // `Saved — project state unknown`: a failed authority read must never become
  // a false "Monitoring".
  let projectLifecycleKnown = false;
  const manageableProjectIds = new Set<string>();
  const unrecognisedProjectIds = new Set<string>();
  try {
    const [{ tauriAdapter }, { manageableProjects, hasUnknownLifecycle }] = await Promise.all([
      import('../tauriAdapter'),
      import('../projectLifecycle'),
    ]);
    const rows = await tauriAdapter.invoke<any[]>('project:list', undefined);
    if (Array.isArray(rows)) {
      for (const project of rows) {
        if (hasUnknownLifecycle(project)) unrecognisedProjectIds.add(String(project.id));
      }
      for (const project of manageableProjects(rows)) {
        manageableProjectIds.add(String(project.id));
      }
      projectLifecycleKnown = true;
    }
  } catch {
    projectLifecycleKnown = false;
  }

  return {
    monitoringEnabled,
    loopState,
    pauseReason,
    eventTriggersRunning,
    commitmentRuntimeRunning,
    projectLifecycleKnown,
    manageableProjectIds,
    unrecognisedProjectIds,
  };
}
