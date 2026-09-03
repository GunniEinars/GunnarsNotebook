/**
 * Feeds `presence.ts` real focus/activity signals, and owns the one side
 * effect the pure resolver deliberately doesn't: a user who forced 'away'
 * (stepping into a meeting, PC left on) has that override auto-revert to
 * 'auto' the moment real activity is seen again, so it can't get stuck away
 * for weeks after one meeting.
 *
 * Bonus fix, not the point of this module: `AutonomousAgent.ts`'s
 * `subscribeToUserActivity()` has listened on `eventBus` for
 * `'app:user_active'` since it was written, to drive its auto-resume-after-
 * inactivity feature — but nothing has ever emitted that event. Wiring real
 * mousemove/keydown listeners here revives that dormant feature for free.
 */

import { eventBus } from '../eventBus';
import { tauriAdapter } from '../tauriAdapter';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { resolvePresence, type ResolvedPresence } from '../presence';

/** How long without mouse/keyboard activity before 'auto' treats the user as away. */
const IDLE_THRESHOLD_MS = 5 * 60_000;

/** Activity is real-world-sparse; re-emitting on every pixel of mouse movement is pure waste. */
const ACTIVITY_THROTTLE_MS = 15_000;

let windowFocused = true;
let lastActivityAt = Date.now();
let lastActivityEmitAt = 0;
let unlistenFocus: (() => void) | null = null;
let started = false;

function onActivity() {
  lastActivityAt = Date.now();

  // A forced 'away' is a deliberate, temporary override — the moment the user
  // is back, it should stop overriding rather than requiring them to notice
  // and flip it back themselves.
  if (useAiSettingsStore.getState().userPresence === 'away') {
    useAiSettingsStore.getState().updateSettings({ userPresence: 'auto' });
  }

  if (lastActivityAt - lastActivityEmitAt < ACTIVITY_THROTTLE_MS) return;
  lastActivityEmitAt = lastActivityAt;
  eventBus.emit('app:user_active', {});
}

/** What `atlasMessenger.ts` and the header presence pill both ask. */
export function getCurrentPresence(): ResolvedPresence {
  return resolvePresence({
    userPresenceSetting: useAiSettingsStore.getState().userPresence,
    windowFocused,
    lastActivityAt,
    now: Date.now(),
    idleThresholdMs: IDLE_THRESHOLD_MS,
  });
}

export function initPresenceTracking(): void {
  if (started) return;
  started = true;

  window.addEventListener('mousemove', onActivity, { passive: true });
  window.addEventListener('keydown', onActivity, { passive: true });

  tauriAdapter
    .listen<{ focused: boolean }>('window-focus-changed', (e) => {
      windowFocused = e.payload.focused;
      eventBus.emit('app:window_focus_changed', { focused: windowFocused });
      if (windowFocused) onActivity();
    })
    .then((fn) => {
      unlistenFocus = fn;
    });
}

export function shutdownPresenceTracking(): void {
  if (!started) return;
  started = false;
  window.removeEventListener('mousemove', onActivity);
  window.removeEventListener('keydown', onActivity);
  unlistenFocus?.();
  unlistenFocus = null;
}
