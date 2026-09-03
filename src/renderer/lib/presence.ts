/**
 * Where is the user right now — in one place.
 *
 * Atlas's only proactive channel used to be Telegram, built for "away from
 * the desk." Sitting at the computer, Atlas never spoke: a task got created,
 * a toast flashed for three seconds, and that was the entire communication.
 * Everything that decides how Atlas reaches the user (atlasMessenger.ts)
 * needs one answer to "is the user here?" — not a re-derived focus/idle
 * check in five different call sites.
 *
 * Three resolved states, not two — "at the desk" and "away" don't cover a
 * user who stepped to another window on the same machine. Popping a native
 * OS toast onto a locked/backgrounded screen is harmless; popping one during
 * a screen-shared meeting is not, so `away` gets no toast and `nearby` gets
 * no Telegram.
 */

export const USER_PRESENCE_SETTINGS = ['auto', 'atDesk', 'away'] as const;
export type UserPresenceSetting = (typeof USER_PRESENCE_SETTINGS)[number];

/** What a delivery decision actually branches on. */
export type ResolvedPresence = 'atDesk' | 'nearby' | 'away';

export interface PresenceInput {
  /** The user's explicit setting — 'auto' defers to focus/activity below. */
  userPresenceSetting: UserPresenceSetting;
  /** Is the app window currently focused? */
  windowFocused: boolean;
  /** Epoch ms of the last observed mouse/keyboard activity. */
  lastActivityAt: number;
  now: number;
  /** How long without activity before 'auto' treats the user as away. */
  idleThresholdMs: number;
}

/**
 * Pure — no IPC, no store reads. `atlasMessenger.ts` and `presenceTracking.ts`
 * are the only callers; everything else should ask them, never re-derive
 * this from raw focus/activity state.
 *
 * An explicit `atDesk`/`away` setting wins outright — the user said so, and
 * a live focus/idle signal should not silently override a deliberate choice.
 * (Auto-reverting a forced 'away' back to 'auto' on fresh activity is a
 * side-effecting decision the caller makes, not this function — see
 * `presenceTracking.ts`.)
 */
export function resolvePresence(input: PresenceInput): ResolvedPresence {
  const { userPresenceSetting, windowFocused, lastActivityAt, now, idleThresholdMs } = input;

  if (userPresenceSetting === 'atDesk') return 'atDesk';
  if (userPresenceSetting === 'away') return 'away';

  // 'auto'
  const idleMs = now - lastActivityAt;
  if (!Number.isFinite(idleMs) || idleMs >= idleThresholdMs) return 'away';
  return windowFocused ? 'atDesk' : 'nearby';
}
