/**
 * The ONE provenance decision for a chat turn's authoritative user message.
 *
 * A model prompt is often a CONCATENATION: selected Notebook documents, retrieved
 * passages, attached files and visual instructions, with the user's own words
 * appended last behind a display delimiter. That whole string is what the MODEL
 * reads. It is NOT what the application may treat as the user's instruction.
 *
 * The earliest trusted UI boundary already holds the user's actual message
 * separately (`EnhancedChatPanel` has `query`; `ChatInterface` has
 * `currentInput`; the renderer tool bridge has the raw turn text). Those callers
 * pass it as `userMessage`. This module records that provenance and returns the
 * one string authority decisions may read.
 *
 * When no `userMessage` is supplied, the caller is LEGACY: it has only the
 * concatenated prompt. That is still usable for read-only routing and for the
 * model prompt itself, but it is NOT authority. `authorityMessage` is empty and
 * `trusted` is false, so the caller must refuse writes and JARVIS starts rather
 * than parse a delimiter out of document text.
 *
 * Deliberately no first-marker/last-marker selection, no UUID sentinel and no
 * document-title heuristic: a string delimiter inside untrusted content is
 * exactly the construction the fourth-gate review exploited.
 */

import type { WriteAuthorityEnvelope } from './writeEnvelope';
import type { TurnMutationPolicy } from './turnPolicy';

export type TurnMessageProvenance = 'trusted-user-message' | 'legacy-concatenated-prompt';

export const UNTRUSTED_PROVENANCE_DETAIL =
  'This request came from a concatenated prompt without the operator message, so no write was authorised. Nothing was changed.';

/** The one fail-closed mutation policy for a legacy composed prompt. */
export function untrustedTurnMutationPolicy(): TurnMutationPolicy {
  return {
    projectWritesAllowed: false,
    reason: 'untrusted-provenance',
    detail: UNTRUSTED_PROVENANCE_DETAIL,
  };
}

/**
 * Apply provenance to the derived envelope. An empty authority message can make
 * the ordinary classifier return an `unrestricted` envelope; this function is
 * what turns that into an explicit no-write result. One implementation so the
 * chat path and its regression test cannot disagree.
 */
export function applyProvenanceToWriteEnvelope(
  envelope: WriteAuthorityEnvelope,
  trusted: boolean
): WriteAuthorityEnvelope {
  if (trusted) return envelope;
  return { ...envelope, unrestricted: false, noWrite: true };
}

export interface TurnAuthorityInput {
  /** The full prompt handed to the model (documents + instruction, unchanged). */
  modelPrompt: string;
  /** The user's own message, when the caller could supply it. */
  userMessage?: string;
  /** Which kind of input this is. Never derived from the prompt's contents. */
  provenance: TurnMessageProvenance;
  /** True only for a caller that supplied the actual user message. */
  trusted: boolean;
  /**
   * The text authority decisions may read. Empty for a legacy caller: an empty
   * message cannot authorise a write or a workflow.
   */
  authorityMessage: string;
  /** Why the provenance is what it is, for the app log and refusal copy. */
  reason: string;
}

export function resolveTurnAuthorityInput(
  modelPrompt: string,
  options: { userMessage?: unknown } | null | undefined
): TurnAuthorityInput {
  const supplied = options?.userMessage;
  const userMessage =
    typeof supplied === 'string' && supplied.trim().length > 0 ? supplied : undefined;

  if (userMessage) {
    return {
      modelPrompt: String(modelPrompt ?? ''),
      userMessage,
      provenance: 'trusted-user-message',
      trusted: true,
      authorityMessage: userMessage,
      reason: 'the surface supplied the user message separately from the model prompt',
    };
  }

  return {
    modelPrompt: String(modelPrompt ?? ''),
    provenance: 'legacy-concatenated-prompt',
    trusted: false,
    authorityMessage: '',
    reason:
      'the caller supplied only a concatenated prompt, so no trustworthy user-message provenance exists and no write or workflow is authorised from it',
  };
}
