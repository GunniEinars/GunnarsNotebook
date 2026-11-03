/**
 * THE one application-owned claim verifier — every surface calls this.
 *
 * `claimCheck.ts` owns the RULE (does the answer assert a change, and is there
 * app evidence?) and the wording of each correction. This module owns the
 * VERDICT-TO-CORRECTION mapping so it is written once and shared by every
 * surface that must obey the invariant:
 *
 *     NO VERIFIED APPLICATION RESULT  =  NO VERIFIED EXECUTION CLAIM
 *
 * Before Stage 4 the mapping lived in two places — inlined in `agentController`
 * for the in-app chat, and copied again inside the dormant `routedChat` bridge —
 * which is exactly how two copies of a safety rule drift. The Telegram/Notebook
 * API surface (Rust) now calls the SAME function through the renderer bridge,
 * so the in-app chat and the surface a PM uses from site cannot disagree about
 * whether a sentence may claim a completed change.
 *
 * Pure: no IPC, no store, no model. It may ACCEPT, CORRECT and APPEND; it never
 * executes, retries or authorises a mutation.
 */

import {
  checkTurnClaim,
  fabricationNotice,
  mismatchedClaimNotice,
  readStatusNotice,
  stateAbsenceNotice,
  unattemptedWriteNotice,
  unfulfilledIntentNotice,
  unsupportedAffirmationNotice,
  type ClaimCheckInput,
  type ClaimVerdict,
  type ClaimWriteFamily,
} from './claimCheck';

export type { ClaimCheckInput, ClaimVerdict, ClaimWriteFamily };

export interface ClaimCorrection {
  verdict: ClaimVerdict;
  /** Ordered correction notes, exactly as the in-app surface appends them. */
  notes: string[];
  /** The notes concatenated, or '' when the answer is honest. */
  correction: string;
}

/**
 * The correction notes a verdict earns, in the order the in-app surface has
 * always appended them: an unfulfilled intention, then an unattempted request,
 * then a fabrication. `announcedOnly`/`unattempted`/`fabricated` are mutually
 * exclusive in `checkTurnClaim`, so the order is a stability guarantee for tests
 * rather than a behavioural choice — but it is preserved exactly.
 */
export function correctionNotesFor(
  verdict: ClaimVerdict,
  language: ClaimCheckInput['intent']['language'],
  toolsRan: boolean,
  family: ClaimWriteFamily = 'register'
): string[] {
  const notes: string[] = [];
  if (verdict.announcedOnly) {
    notes.push(unfulfilledIntentNotice(language, toolsRan, family));
  }
  if (verdict.unattempted) {
    notes.push(unattemptedWriteNotice(language, family));
  }
  if (verdict.fabricated) {
    notes.push(
      verdict.affirmedOnly
        ? unsupportedAffirmationNotice(language)
        : verdict.readMismatch
          ? readStatusNotice(language, verdict.readMismatch)
          : verdict.wroteSomethingElse
            ? mismatchedClaimNotice(language)
            : fabricationNotice(language, toolsRan, family)
    );
  }
  // Orthogonal to every write verdict: a false statement about what EXISTS.
  // Nothing was claimed to have changed, so it is not a fabrication — it is the
  // read-side counterpart, and the correction names the records that are really
  // on file (or says the read failed and absence was never proven).
  if (verdict.stateAbsence) {
    notes.push(stateAbsenceNotice(language, verdict.stateAbsence));
  }
  return notes;
}

/**
 * Verify one turn's model-authored text against the app's execution evidence and
 * return the correction a surface must append.
 *
 * The input is the SAME `ClaimCheckInput` the in-app chat builds: model text
 * only, the trusted app text beside it, this turn's applied/executed writes, and
 * the user message (so `checkTurnClaim` can read the turn's intent and the
 * affirmed-question shape). `family` chooses document wording over register
 * wording for a failed write.
 */
export function claimCorrection(
  input: ClaimCheckInput,
  family: ClaimWriteFamily = 'register'
): ClaimCorrection {
  const verdict = checkTurnClaim(input);
  const toolsRan = (input.executedTools ?? []).length > 0;
  const notes = correctionNotesFor(verdict, input.intent.language, toolsRan, family);
  return { verdict, notes, correction: notes.join('\n') };
}
