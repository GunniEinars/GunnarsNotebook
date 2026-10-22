/**
 * A11 (v3.79.21) — the autonomy start decision, isolated from the heavy
 * autonomous-agent barrel so it is trivially testable and cannot be bypassed.
 *
 * The autonomous loop and both Outlook watchers are OFF by default (v3.79.33
 * reversed the v3.38.0 opt-out default). A FRESH install starts them only after
 * an explicit toggle, and an unreadable persisted settings value must never be
 * mistaken for that permission — which is why hydration failure is tested FIRST
 * here, regardless of what the toggle happens to read.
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
