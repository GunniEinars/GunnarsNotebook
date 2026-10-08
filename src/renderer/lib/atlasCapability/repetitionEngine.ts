/**
 * Atlas capability test v9 — the repetition executor (Phase B, Part B).
 *
 * WHY THIS EXISTS
 *
 * A capability verdict must not be decided by one lucky (or unlucky) sample.
 * The ratified repetition semantics require R MODEL OUTCOMES, obtained through a
 * bounded schedule that tolerates infrastructure loss without ever tolerating
 * model failure:
 *
 *   • R (`requiredModelOutcomes`) counts MODEL outcomes — `model_pass` /
 *     `model_fail` — the model actually produced and one can adjudicate.
 *   • An `infrastructure` outcome (provider error, timeout, empty transport) is
 *     not a measurement of the model. A single slot may retry ONE identical
 *     provider-level attempt; if both attempts are infrastructure the slot is
 *     infrastructure and consumes one of the allowance slots.
 *   • A `model_fail` is IMMEDIATE and FINAL for that slot: it is never retried
 *     and never replaced. It counts toward R.
 *   • Scheduling stops the moment R model outcomes exist, or when the DERIVED
 *     bound `R + maxInfrastructureReplacements` slots are exhausted. A run that
 *     cannot obtain R adjudicable outcomes inside that bound is
 *     `RUN_INVALID_INFRASTRUCTURE` — never a model verdict.
 *
 * The engine is PURE apart from an INJECTED attempt seam and calls no provider.
 * It reuses the frozen Phase A reduction (`accountCandidateRepetitions`) as the
 * single accounting owner. The repetition record is content-free: counts,
 * classes and stable codes only — never a prompt or a reply body.
 */

import {
  accountCandidateRepetitions,
  type CandidateOutcomeClass,
  type CandidateRepetitionRecord,
  type CandidateRunAccounting,
} from './candidateManifest';
import { CAPABILITY_TEST_VERSION } from './types';

/**
 * The stable infrastructure failure classes. Peripheral to the engine's
 * accounting — an infrastructure outcome is infrastructure whatever its cause —
 * so this list is deliberately small and does NOT redefine the provider error
 * taxonomy (`CapabilityFailureCode`).
 */
export type InfrastructureFailureClass = 'provider_error' | 'timed_out' | 'transport_empty_response';

export const INFRASTRUCTURE_FAILURE_CLASSES: readonly InfrastructureFailureClass[] = [
  'provider_error',
  'timed_out',
  'transport_empty_response',
] as const;

/** What ONE injected attempt returned. */
export interface CandidateAttemptOutcome {
  /** The adjudicable class of this attempt. */
  outcomeClass: CandidateOutcomeClass;
  /** A stable failure code, when one is known (an infrastructure class or a model failure). */
  code?: string;
  /** Wall clock of the attempt, when the injected seam supplies it. */
  durationMs?: number;
}

/** Deterministic evidence of one attempt. Content-free. */
export interface CandidateAttemptEvidence {
  slotIndex: number;
  /** 0-based within the slot: 0 is the first attempt, 1 the ONE identical retry. */
  attemptIndex: number;
  outcomeClass: CandidateOutcomeClass;
  code: string | null;
  durationMs: number | null;
}

/** Deterministic evidence of one slot, its attempts and its final classification. */
export interface CandidateSlotEvidence {
  slotIndex: number;
  attempts: CandidateAttemptEvidence[];
  finalClass: CandidateOutcomeClass;
  /** The slot ended in infrastructure and consumed one replacement allowance slot. */
  replacementConsumed: boolean;
  /** 0-based index among MODEL outcomes, or `null` for an infrastructure slot. */
  modelOutcomeIndex: number | null;
  modelOutcome: 'model_pass' | 'model_fail' | null;
}

/** The verdict of one case's repetition schedule. */
export type RepetitionVerdict = 'MODEL_PROFILE_PASS' | 'MODEL_PROFILE_FAIL' | 'RUN_INVALID_INFRASTRUCTURE';

/** The bounded schedule for one case. `maxScheduledSlots` is DERIVED, never authored. */
export interface RepetitionConfig {
  requiredModelOutcomes: number;
  maxInfrastructureReplacements: number;
}

/** The ONE injected seam. Phase B never supplies a provider-backed implementation. */
export interface RepetitionDeps {
  /** Attempt `attemptIndex` (0 or 1) of `slotIndex`. */
  attempt: (slotIndex: number, attemptIndex: number) => Promise<CandidateAttemptOutcome>;
}

/** The full, deterministic result of one case's repetition schedule. */
export interface CandidateRepetitionExecution {
  requiredModelOutcomes: number;
  maxInfrastructureReplacements: number;
  maxScheduledSlots: number;
  slots: CandidateSlotEvidence[];
  /** Total attempt-seam calls made (a slot makes 1, or 2 after an infrastructure first attempt). */
  attemptCount: number;
  /** The frozen Phase A accounting, reused as the single reduction owner. */
  accounting: CandidateRunAccounting;
  verdict: RepetitionVerdict;
}

function isModelOutcome(value: CandidateOutcomeClass): value is 'model_pass' | 'model_fail' {
  return value === 'model_pass' || value === 'model_fail';
}

function attemptEvidence(
  slotIndex: number,
  attemptIndex: number,
  outcome: CandidateAttemptOutcome,
): CandidateAttemptEvidence {
  return {
    slotIndex,
    attemptIndex,
    outcomeClass: outcome.outcomeClass,
    code: outcome.code ?? null,
    durationMs: typeof outcome.durationMs === 'number' ? outcome.durationMs : null,
  };
}

function verdictFrom(accounting: CandidateRunAccounting): RepetitionVerdict {
  if (accounting.verdict === 'PASS') return 'MODEL_PROFILE_PASS';
  if (accounting.verdict === 'MODEL_PROFILE_FAIL') return 'MODEL_PROFILE_FAIL';
  return 'RUN_INVALID_INFRASTRUCTURE';
}

/**
 * Execute one case's repetition schedule through the injected attempt seam.
 *
 * A slot takes one attempt; only an INFRASTRUCTURE first attempt earns exactly
 * one identical retry. A model outcome (pass or fail) ends the slot immediately.
 * Scheduling stops at R model outcomes or at the derived bound, whichever first.
 */
export async function executeCandidateRepetitions(
  config: RepetitionConfig,
  deps: RepetitionDeps,
): Promise<CandidateRepetitionExecution> {
  const requiredModelOutcomes = config.requiredModelOutcomes;
  const maxInfrastructureReplacements = config.maxInfrastructureReplacements;
  const maxScheduledSlots = requiredModelOutcomes + maxInfrastructureReplacements;

  const finalClasses: CandidateOutcomeClass[] = [];
  const slotAttempts: CandidateAttemptEvidence[][] = [];
  let attemptCount = 0;
  let modelOutcomeCount = 0;

  while (modelOutcomeCount < requiredModelOutcomes && finalClasses.length < maxScheduledSlots) {
    const slotIndex = finalClasses.length;
    const attempts: CandidateAttemptEvidence[] = [];

    const first = await deps.attempt(slotIndex, 0);
    attemptCount += 1;
    attempts.push(attemptEvidence(slotIndex, 0, first));
    let final: CandidateOutcomeClass = first.outcomeClass;

    if (final === 'infrastructure') {
      // Exactly ONE identical provider-level retry for the same slot.
      const second = await deps.attempt(slotIndex, 1);
      attemptCount += 1;
      attempts.push(attemptEvidence(slotIndex, 1, second));
      final = second.outcomeClass;
    }

    finalClasses.push(final);
    slotAttempts.push(attempts);
    if (isModelOutcome(final)) modelOutcomeCount += 1;
  }

  const accounting = accountCandidateRepetitions(
    finalClasses,
    requiredModelOutcomes,
    maxInfrastructureReplacements,
  );

  const slots: CandidateSlotEvidence[] = finalClasses.map((finalClass, slotIndex) => {
    const record: CandidateRepetitionRecord | undefined = accounting.records[slotIndex];
    return {
      slotIndex,
      attempts: slotAttempts[slotIndex] ?? [],
      finalClass,
      replacementConsumed: record
        ? record.infrastructureReplacement
        : finalClass === 'infrastructure',
      modelOutcomeIndex: record ? record.modelOutcomeIndex : null,
      modelOutcome: isModelOutcome(finalClass) ? finalClass : null,
    };
  });

  return {
    requiredModelOutcomes,
    maxInfrastructureReplacements,
    maxScheduledSlots,
    slots,
    attemptCount,
    accounting,
    verdict: verdictFrom(accounting),
  };
}

// ── Deterministic attempt identity (B8) ──────────────────────────────────────

/**
 * The components of one deterministic attempt identity, compatible with the
 * ratified contract. The CAPABILITY_TEST_VERSION is included so a Phase-B-built
 * record is never mistaken for a v9 record while the version still reads 8.
 */
export interface CandidateAttemptIdentity {
  evidenceId: string;
  targetKey: string;
  groupId: string;
  caseId: string;
  slotIndex: number;
  attemptIndex: number;
}

function identityToken(value: string): string {
  return String(value ?? '').trim().replace(/\|/g, '%7C');
}

/** Format a stable, deterministic attempt evidence id. Pure; persists nothing. */
export function formatCandidateAttemptId(identity: CandidateAttemptIdentity): string {
  return [
    'cap',
    `v${CAPABILITY_TEST_VERSION}`,
    'attempt',
    identityToken(identity.evidenceId),
    identityToken(identity.targetKey),
    identityToken(identity.groupId),
    identityToken(identity.caseId),
    `s${identity.slotIndex}`,
    `a${identity.attemptIndex}`,
  ].join('|');
}
