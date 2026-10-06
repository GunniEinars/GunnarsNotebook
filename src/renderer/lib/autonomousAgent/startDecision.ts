/**
 * A11 (v3.79.21) — the autonomy start decision, isolated from the heavy
 * autonomous-agent barrel so it is trivially testable and cannot be bypassed.
 *
 * The autonomous loop and both Outlook watchers are ON by default (v3.38.0), so
 * a FRESH install starts them. An unreadable persisted settings value leaves the
 * store at those same `true` defaults, which is why the two cases must be told
 * apart here: `hydrationFailed` refuses regardless of what the toggle reads.
 */
export type AutonomyStartBlockReason = 'hydration_failed' | 'disabled' | 'external_suppressed';

export interface AutonomyStartDecision {
  start: boolean;
  reason?: AutonomyStartBlockReason;
}

export function decideAutonomyStart(
  enabled: boolean,
  hydrationFailed: boolean,
  externalSuppressed = false,
): AutonomyStartDecision {
  // Fail closed FIRST: an unreadable store means the `true` we can see is a
  // default, not the user's choice, and the loop has real side effects.
  if (hydrationFailed) return { start: false, reason: 'hydration_failed' };
  // Isolated test-provider mode: no autonomous side effects by default.
  if (externalSuppressed) return { start: false, reason: 'external_suppressed' };
  if (!enabled) return { start: false, reason: 'disabled' };
  return { start: true };
}
