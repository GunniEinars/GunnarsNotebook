/**
 * Operator-initiated Atlas activity — the ONE signal that pauses proactive work.
 *
 * The Settings copy has always promised that proactive monitoring pauses while
 * the operator is using Atlas. Until v3.79.33 the runtime waited for
 * `ai:action_taken`, an event nothing ever emitted, and its own pause method
 * could not tell a manual pause from an automatic one. This module is the
 * missing source.
 *
 * Contract:
 *
 *  - Only a genuine operator surface may emit it (`global_chat` / `notebook_chat`).
 *    The closed allowlist is checked at RUNTIME, not only by the type, because a
 *    JS caller or a future background worker can reach this function too.
 *  - It is emitted when the turn STARTS, not when a tool finishes. Pausing after
 *    the write would be too late to prevent one.
 *  - Background Atlas messages (autonomous narration, toasts, Telegram) do not
 *    pass through here. A notification is not evidence that a person acted.
 *  - It carries no authority: it can only ask the proactive loop to stand down.
 *    The operator's interactive turn never receives a cancellation token and is
 *    therefore never paused or cancelled by this.
 */

import { eventBus } from './eventBus';

export const OPERATOR_ATLAS_SURFACES = ['global_chat', 'notebook_chat'] as const;

export type OperatorAtlasSurface = (typeof OPERATOR_ATLAS_SURFACES)[number];

const OPERATOR_SURFACE_SET: ReadonlySet<string> = new Set(OPERATOR_ATLAS_SURFACES);

/**
 * Announce that an operator has begun an Atlas turn on one of the real UI
 * surfaces. Anything else (including an untyped/background caller) is ignored
 * rather than being allowed to manufacture a false user-activity event.
 */
export function notifyOperatorAtlasInteraction(surface: OperatorAtlasSurface): boolean {
  if (!OPERATOR_SURFACE_SET.has(surface)) {
    return false;
  }
  eventBus.emit(
    'atlas:interactive_activity',
    { surface, origin: 'operator' },
    undefined,
    surface,
  );
  return true;
}
