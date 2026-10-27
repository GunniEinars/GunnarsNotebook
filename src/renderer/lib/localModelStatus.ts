/**
 * What to say while a LOCAL model turn is waiting for its first token.
 *
 * The old UI rotated through whimsical words ("Baking...", "Honking...",
 * "Vibing...") every few seconds. On the local CPU model that is materially
 * misleading: the wait is prompt processing and first-token latency, which can
 * be minutes, and none of those words describes it. This module owns the one
 * truthful label decision, with NO percentages and no invented progress.
 *
 * Only the explicit local provider (`aiProvider === 'ollama'`) gets a local
 * label. Hybrid may execute on either backend and the UI cannot prove which one
 * answered from here, so it keeps the generic thinking indicator rather than
 * claiming a local state it cannot observe.
 *
 * `null` means "not a local first-token wait" — the caller keeps its existing
 * indicator. This is a presentation contract, not a request state machine, and
 * it never disables Stop (the composer keeps `loading` true until settlement).
 */

export interface LocalModelWaitInput {
  /** The configured provider: `ollama` is the fully-local stack. */
  provider: string;
  /** The app's startup warmup is loading the model. */
  warmingUp: boolean;
  /** At least one streamed content chunk has arrived. */
  firstTokenReceived: boolean;
  /** The operator pressed Stop and the turn is settling. */
  cancelling: boolean;
  /** A cloud-content authorization prompt is open; nothing has been sent. */
  consentPending?: boolean;
}

export type LocalModelWaitLabelKey =
  | 'ai:cancelling'
  | 'ai:loadingModel'
  | 'ai:cloudConsentWaiting'
  | 'ai:localModelWaitingFirstToken';

export function localModelWaitLabelKey(
  input: LocalModelWaitInput
): LocalModelWaitLabelKey | null {
  // Stop wins over every other wait state: the operator has acted, and the
  // surface is settling rather than waiting for an answer.
  if (input.cancelling) return 'ai:cancelling';
  if (input.consentPending) return 'ai:cloudConsentWaiting';
  if (input.provider !== 'ollama' || input.firstTokenReceived) return null;
  if (input.warmingUp) return 'ai:loadingModel';
  return 'ai:localModelWaitingFirstToken';
}
