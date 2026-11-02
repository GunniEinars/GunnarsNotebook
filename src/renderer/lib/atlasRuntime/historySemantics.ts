/**
 * What may a LATER model turn see? — typed conversation history.
 *
 * Reported live: a false claim corrected in front of the user. The correction
 * was appended to the same assistant message that carried the lie, so it became
 * ordinary assistant prose on every following turn — and a model that reads
 *
 *   "⚠️ Correction: No tool ran and nothing was changed — the answer above
 *    described an action that did not happen."
 *
 * in its own mouth does not treat it as history. It treats it as an outstanding
 * task: it apologises, re-runs the action, or explains itself, on a turn that was
 * about something else entirely. The correction exists to keep the USER certain
 * about the register, not to steer the next model.
 *
 * So the history entry gets a KIND, and the model-history builder decides
 * explicitly which kinds it replays:
 *
 *   user                 — always. Without it there is no conversation.
 *   assistant            — always. The model's own answers.
 *   verified_confirmation — yes: it is the app's canonical record of what
 *                          actually changed, exactly what a later turn needs.
 *   refusal              — yes: a write that was refused must not be re-attempted
 *                          blindly, and the refusal names how to recover.
 *   warning              — yes: an app warning is information about the world.
 *   claim_correction     — NO. Visible to the user, persisted, auditable — never
 *                          replayed as the model's own prose.
 *   system_event         — NO. App-internal transitions are not conversation.
 *
 * The correction is not erased: it is still stored (with its own kind and an
 * audit flag) and every UI that renders history shows it. The next model instead
 * receives the canonical truth where one exists — `verifiedConfirmation.ts`'s
 * confirmations and the activity records on the same history entries — which is
 * what it should reason from.
 *
 * Pure: no IPC, no store, no model.
 */

import type { AgentContext, MessageKind } from '../../types/agent';
import type { ExecutionMode } from '../models';

export interface HistoryEntry {
  role: 'user' | 'assistant' | 'system';
  content: string;
  kind?: MessageKind;
  agentName?: string;
  sources?: string[];
  metadata?: Record<string, any>;
}

/** The kinds a model turn may be shown. Everything else is user-facing only. */
const MODEL_REPLAY_KINDS: ReadonlySet<MessageKind> = new Set<MessageKind>([
  'user',
  'assistant',
  'verified_confirmation',
  'refusal',
  'warning',
]);

/** Kinds that are deliberately NOT replayed as ordinary model history. */
const MODEL_EXCLUDED_KINDS: ReadonlySet<MessageKind> = new Set<MessageKind>([
  'claim_correction',
  'system_event',
]);

/**
 * The default kind for an entry that predates typing — a conversation saved by
 * an older build. User stays user, everything else is assistant prose.
 */
export function kindOf(entry: Pick<HistoryEntry, 'role' | 'kind'>): MessageKind {
  if (entry.kind) return entry.kind;
  return entry.role === 'user' ? 'user' : 'assistant';
}

/**
 * Should this entry be shown to the model on a later turn?
 *
 * Unknown kinds are EXCLUDED by default where the kind is present but
 * unrecognised: a future kind added without a decision here must not silently
 * become assistant prose, which is the failure this module exists to prevent.
 * A missing kind (pre-3.69 history) is mapped by role first, above.
 */
export function isReplayedInModelHistory(entry: Pick<HistoryEntry, 'role' | 'kind'>): boolean {
  const kind = entry.kind;
  if (kind && !MODEL_REPLAY_KINDS.has(kind) && !MODEL_EXCLUDED_KINDS.has(kind)) {
    // Unrecognised: it was put there for the user, not for the model.
    return false;
  }
  return MODEL_REPLAY_KINDS.has(kindOf(entry));
}

/**
 * The history a model turn is built from, in order.
 *
 * Every model-history builder in `agentController` goes through this — there is
 * no second place that decides the question, so a new kind cannot arrive on one
 * surface and not another.
 */
export function historyForModel(history: HistoryEntry[]): HistoryEntry[] {
  return history.filter((h) => isReplayedInModelHistory(h) && String(h.content ?? '').trim().length > 0);
}

/**
 * The per-message bound for PRIOR ASSISTANT PROSE replayed into a prompt.
 *
 * This is a MODEL-CONTEXT budget, not a storage rule. It used to be applied in
 * `updateContext` — which meant the same slice became the DURABLE transcript, so
 * a 6,313-character project briefing was displayed in full and persisted as
 * 2,001 characters (2,000 + the ellipsis). The durable row now keeps the whole
 * answer; the model still never receives more than this much of an older
 * assistant turn, exactly as before.
 *
 * Values are the pre-existing product policy (`local` 1,200 / cloud 2,000).
 */
export const MODEL_HISTORY_ASSISTANT_CHARS = {
  local: 1200,
  cloud: 2000,
} as const;

/** The projection bound for a resolved execution mode (non-local = cloud). */
export function modelHistoryAssistantCharLimit(mode: ExecutionMode): number {
  return mode === 'local'
    ? MODEL_HISTORY_ASSISTANT_CHARS.local
    : MODEL_HISTORY_ASSISTANT_CHARS.cloud;
}

/**
 * One entry as the MODEL sees it: an assistant turn longer than the bound is
 * shortened with the same trailing ellipsis the old durable slice used.
 * Non-assistant entries are returned untouched (the user's own message has its
 * own, separate size rule at the point it is accepted).
 */
export function boundedModelHistoryContent(
  entry: HistoryEntry,
  assistantCharLimit: number
): string {
  const content = String(entry.content ?? '');
  if (entry.role !== 'assistant') return content;
  if (!Number.isFinite(assistantCharLimit) || assistantCharLimit <= 0) return content;
  return content.length > assistantCharLimit
    ? `${content.slice(0, assistantCharLimit)}…`
    : content;
}

/**
 * `historyForModel`, with the per-message model-context bound applied.
 *
 * The durable transcript is NEVER passed through this: it is the user-visible
 * record and keeps the complete answer. Only a prompt build uses it.
 */
export function projectHistoryForModel(
  history: HistoryEntry[],
  assistantCharLimit: number
): HistoryEntry[] {
  return historyForModel(history).map((entry) => {
    const content = boundedModelHistoryContent(entry, assistantCharLimit);
    return content === entry.content ? entry : { ...entry, content };
  });
}

/** Does this history carry a user-visible claim correction? (UI/audit) */
export function hasClaimCorrection(history: HistoryEntry[]): boolean {
  return history.some((h) => kindOf(h) === 'claim_correction');
}

/** Every claim correction, oldest first — for an audit view. */
export function claimCorrections(history: HistoryEntry[]): HistoryEntry[] {
  return history.filter((h) => kindOf(h) === 'claim_correction');
}

export type { AgentContext, MessageKind };
