/**
 * The ONE gate for automatic Playbook execution (v3.79.36 / Phase C M0).
 *
 * A Playbook trigger that is not explicitly `manual` is AUTOMATIC. Automatic
 * execution is background AI work with real write side effects, so it may run
 * only when every authority and runtime condition is positively established:
 *
 *   • the v3.79.33 quarantine is lifted (it is `true` in this build);
 *   • the SHARED autonomy-start decision permits a start (hydration, isolated
 *     test-provider suppression and the proactive master switch);
 *   • the proactive runtime reports `running` (not stopped, paused, cancelling);
 *   • the execution's cancellation token has not been cancelled;
 *   • the trigger is present, so provenance is never inferred.
 *
 * Fail closed is the default in every direction: a missing trigger, an absent
 * runtime-status provider, an unreadable setting or an unknown status all deny.
 * Manual execution is the one deliberate exception — pressing Run Now is a human
 * action, not a background trigger — but a cancelled manual run is still refused.
 *
 * This module is pure except for the runtime-status provider registered by
 * `AutonomousAgent` at start and cleared at stop. It never imports the agent
 * (that would create a cycle); a missing provider safely reads as "unknown".
 */

import type { ProactiveRuntimeStatus } from '../autonomousAgent/types';
import type { AutonomyStartDecision } from '../autonomousAgent/startDecision';

export type AutomaticPlaybookRefusalReason =
  | 'missing-trigger'
  | 'cancelled'
  | 'quarantined'
  | 'settings-unreadable'
  | 'test-provider'
  | 'autonomy-off'
  | 'runtime-unknown'
  | 'runtime-auto-paused'
  | 'runtime-manual-paused'
  | 'runtime-cancelling';

export type AutomaticPlaybookGateReason =
  | AutomaticPlaybookRefusalReason
  | 'manual'
  | 'running';

export interface AutomaticPlaybookGate {
  /** The one quarantine predicate. Kept `true` in this build. */
  quarantined: boolean;
  /** The caller-supplied trigger. Missing or blank fails closed. */
  trigger: string | null | undefined;
  /**
   * The SHARED autonomy-start decision (`decideAutonomyStart`). The gate does
   * not re-implement its hydration/test-provider/enabled conjunction.
   */
  autonomy: AutonomyStartDecision;
  /** The proactive runtime's own status; `null` = no provider or unknown. */
  runtimeStatus: ProactiveRuntimeStatus | null;
  /** True when this execution's cancellation token has requested cancellation. */
  cancellationRequested: boolean;
}

export interface AutomaticPlaybookGateDecision {
  allowed: boolean;
  reason: AutomaticPlaybookGateReason;
}

/** The only trigger value that is not automatic. */
const MANUAL_PLAYBOOK_TRIGGER = 'manual';

export function isManualPlaybookTrigger(trigger: unknown): boolean {
  return typeof trigger === 'string' && trigger.trim() === MANUAL_PLAYBOOK_TRIGGER;
}

function allow(reason: AutomaticPlaybookGateReason): AutomaticPlaybookGateDecision {
  return { allowed: true, reason };
}

function deny(reason: AutomaticPlaybookRefusalReason): AutomaticPlaybookGateDecision {
  return { allowed: false, reason };
}

/** The `wasApplied()` contract sentence, sourced once. */
export const PLAYBOOK_NOT_APPLIED = 'Nothing was changed.';

export function playbookRefusalMessage(reason: AutomaticPlaybookGateReason): string {
  return `Automatic Playbook execution refused (${reason}) — ${PLAYBOOK_NOT_APPLIED}`;
}

export function playbookApprovalStepRefusal(): string {
  return `A Playbook approval step cannot be satisfied during automatic execution — ${PLAYBOOK_NOT_APPLIED}`;
}

/**
 * The pure decision. Order is load-bearing: provenance and cancellation are
 * checked before the manual exemption, so a direct/internal caller that omits
 * the trigger cannot be mistaken for a user action.
 */
export function decideAutomaticPlaybookExecution(
  gate: AutomaticPlaybookGate,
): AutomaticPlaybookGateDecision {
  const trigger = typeof gate.trigger === 'string' ? gate.trigger.trim() : '';
  if (!trigger) return deny('missing-trigger');
  if (gate.cancellationRequested) return deny('cancelled');
  if (isManualPlaybookTrigger(trigger)) return allow('manual');

  if (gate.quarantined) return deny('quarantined');

  if (!gate.autonomy.start) {
    switch (gate.autonomy.reason) {
      case 'hydration_failed':
        return deny('settings-unreadable');
      case 'external_suppressed':
        return deny('test-provider');
      case 'disabled':
      default:
        return deny('autonomy-off');
    }
  }

  if (gate.runtimeStatus === null) return deny('runtime-unknown');
  // A provider reporting `disabled`/`stopped` is not evidence that background
  // work may run; both collapse to unknown rather than becoming a second way to
  // spell `autonomy-off`.
  if (gate.runtimeStatus === 'disabled' || gate.runtimeStatus === 'stopped') {
    return deny('runtime-unknown');
  }
  if (gate.runtimeStatus !== 'running') {
    return deny(`runtime-${gate.runtimeStatus}` as AutomaticPlaybookRefusalReason);
  }
  return allow('running');
}

/**
 * A refused automatic execution is a typed failure, never a silent skip. The
 * message ends with the `wasApplied()` contract sentence so every existing
 * surface reads it as "nothing changed" without a new convention.
 */
export class AutomaticPlaybookRefusedError extends Error {
  constructor(
    readonly reason: AutomaticPlaybookGateReason,
    readonly trigger: string,
  ) {
    super(playbookRefusalMessage(reason));
    this.name = 'AutomaticPlaybookRefusedError';
  }
}

// ── Runtime-status provider ──────────────────────────────────────────────────
//
// `PlaybookEngine` cannot import `AutonomousAgent` (cycle), and the gate must
// never infer "running" from a default. The agent registers its own status when
// it starts and clears it when it stops. Absent/unknown = closed.

type RuntimeStatusProvider = () => ProactiveRuntimeStatus | null;

let runtimeStatusProvider: RuntimeStatusProvider | null = null;

export function setPlaybookRuntimeStatusProvider(
  provider: RuntimeStatusProvider | null,
): void {
  runtimeStatusProvider = provider;
}

export function readPlaybookRuntimeStatus(): ProactiveRuntimeStatus | null {
  if (!runtimeStatusProvider) return null;
  try {
    return runtimeStatusProvider();
  } catch {
    // A provider that throws is not evidence that proactive work is running.
    return null;
  }
}
