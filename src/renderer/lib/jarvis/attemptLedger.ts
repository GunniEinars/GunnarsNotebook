/**
 * Offline JARVIS attempt accounting.
 *
 * Pausing a local worker is not free in reality: if the request reached the
 * provider, an inference attempt happened. The previous accounting charged that
 * abandoned request to the plan's three-worker budget, so a pause during the
 * first worker left only two attempts for the remaining workers and a
 * three-worker workflow could not finish after any mid-run pause.
 *
 * The rules here keep both facts true at once:
 *
 *   • Every DISPATCHED request is counted, permanently. It is never hidden,
 *     refunded or reset by a pause, a timeout, a restart or a discarded late
 *     response.
 *   • The plan's three-worker budget is not silently enlarged. An operator
 *     pause of an in-flight request is charged to a SEPARATE, bounded recovery
 *     allowance (three attempts). Planned work still has three worker attempts.
 *   • A request that provably never left the application is charged to neither.
 *     `dispatched` is supplied by the transport, never inferred from a response.
 *   • A restart is treated conservatively: a reservation that was still pending
 *     could have reached the provider, so it is recorded as a dispatched
 *     attempt and charged to the recovery allowance (or overflow).
 *   • When the recovery allowance is exhausted, the run fails truthfully before
 *     another provider request is made. There is no unbounded retry loop.
 */

import {
  JARVIS_LIMITS,
  type JarvisAttemptCharge,
  type JarvisAttemptDisposition,
  type JarvisAttemptRecord,
  type JarvisDispatchState,
  type JarvisRun,
  type JarvisStep,
} from './types';

/** Bounded display history. Aggregate counters remain authoritative. */
export const ATTEMPT_LEDGER_CAP = 24;

export interface LocalAttemptLimits {
  workerLimit: number;
  recoveryLimit: number;
  providerLimit: number;
}

export interface LocalAttemptSnapshot {
  limits: LocalAttemptLimits;
  invocations: number;
  providerAttempts: number;
  workerBudgetAttempts: number;
  recoveryAttempts: number;
  recoveryOverflowAttempts: number;
  preDispatchCancellations: number;
}

function finiteNonNegative(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

export function localAttemptLimits(run: JarvisRun): LocalAttemptLimits {
  const planned = finiteNonNegative(run.plan?.budget?.maxLocalWorkerCalls) ?? JARVIS_LIMITS.localMaxWorkerCalls;
  const recovery =
    finiteNonNegative(run.plan?.budget?.maxLocalRecoveryAttempts) ?? JARVIS_LIMITS.localRecoveryAttempts;
  // A stored plan is untrusted input. It may LOWER these ceilings, never raise
  // them beyond the compiled production limits.
  const workerLimit = Math.max(1, Math.min(JARVIS_LIMITS.localMaxWorkerCalls, planned));
  const recoveryLimit = Math.max(0, Math.min(JARVIS_LIMITS.localRecoveryAttempts, recovery));
  return { workerLimit, recoveryLimit, providerLimit: workerLimit + recoveryLimit };
}

function ledgerOf(run: JarvisRun): JarvisAttemptRecord[] {
  if (!Array.isArray(run.usage.attemptLedger)) run.usage.attemptLedger = [];
  return run.usage.attemptLedger;
}

function hasFiniteCounter(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Establish the aggregate counters. A legacy run (no `providerAttempts`) is
 * migrated conservatively: every recorded attempt is treated as a real provider
 * request, because the old code incremented the counter immediately before a
 * worker call. That deliberately gives an older paused run no free refund.
 */
export function ensureAttemptAccounting(run: JarvisRun): void {
  const limits = localAttemptLimits(run);
  const usage = run.usage;
  const ledger = ledgerOf(run);
  const invocations = Math.max(0, finiteNonNegative(usage.attempts) ?? 0);
  usage.attempts = Math.max(invocations, ledger.length);

  if (!hasFiniteCounter(usage.providerAttempts)) {
    const legacy = Math.min(usage.attempts, limits.providerLimit);
    usage.providerAttempts = legacy;
    usage.workerBudgetAttempts = Math.min(legacy, limits.workerLimit);
    usage.recoveryAttempts = Math.max(0, legacy - (usage.workerBudgetAttempts ?? 0));
    usage.preDispatchCancellations = Math.max(0, usage.attempts - legacy);
  }

  usage.providerAttempts = Math.max(
    0,
    finiteNonNegative(usage.providerAttempts) ?? 0,
    ledger.filter((record) => record.dispatched).length
  );
  usage.workerBudgetAttempts = Math.max(0, finiteNonNegative(usage.workerBudgetAttempts) ?? 0);
  usage.recoveryAttempts = Math.max(0, finiteNonNegative(usage.recoveryAttempts) ?? 0);
  usage.recoveryOverflowAttempts = Math.max(0, finiteNonNegative(usage.recoveryOverflowAttempts) ?? 0);
  usage.preDispatchCancellations = Math.max(0, finiteNonNegative(usage.preDispatchCancellations) ?? 0);
  usage.attemptLedger = ledger.slice(-ATTEMPT_LEDGER_CAP);
}

export function localAttemptSnapshot(run: JarvisRun): LocalAttemptSnapshot {
  ensureAttemptAccounting(run);
  reconcileAttemptCounters(run);
  const limits = localAttemptLimits(run);
  return {
    limits,
    invocations: run.usage.attempts ?? 0,
    providerAttempts: run.usage.providerAttempts ?? 0,
    workerBudgetAttempts: run.usage.workerBudgetAttempts ?? 0,
    recoveryAttempts: run.usage.recoveryAttempts ?? 0,
    recoveryOverflowAttempts: run.usage.recoveryOverflowAttempts ?? 0,
    preDispatchCancellations: run.usage.preDispatchCancellations ?? 0,
  };
}

/**
 * Raise aggregate counters to at least what the durable ledger proves. This is
 * monotonic on purpose: a restored or user-edited record can never lower a
 * consumed provider budget, and a trimmed display ledger cannot make an old
 * attempt disappear from the totals.
 */
export function reconcileAttemptCounters(run: JarvisRun): void {
  ensureAttemptAccounting(run);
  const ledger = ledgerOf(run);
  const usage = run.usage;
  usage.attempts = Math.max(usage.attempts ?? 0, ledger.length);
  usage.providerAttempts = Math.max(
    usage.providerAttempts ?? 0,
    ledger.filter((record) => record.dispatched).length
  );
  usage.workerBudgetAttempts = Math.max(
    usage.workerBudgetAttempts ?? 0,
    ledger.filter((record) => record.charge === 'worker-budget').length
  );
  usage.recoveryAttempts = Math.max(
    usage.recoveryAttempts ?? 0,
    ledger.filter((record) => record.charge === 'recovery-allowance').length
  );
  usage.recoveryOverflowAttempts = Math.max(
    usage.recoveryOverflowAttempts ?? 0,
    ledger.filter((record) => record.charge === 'recovery-overflow').length
  );
  usage.preDispatchCancellations = Math.max(
    usage.preDispatchCancellations ?? 0,
    ledger.filter(
      (record) =>
        record.disposition === 'cancelled-before-dispatch' ||
        record.disposition === 'paused-before-dispatch' ||
        record.disposition === 'budget-refused'
    ).length
  );
}

/** The latest attempt record for one step, if any. */
export function latestAttemptFor(run: JarvisRun, stepId: string): JarvisAttemptRecord | undefined {
  const ledger = ledgerOf(run);
  for (let i = ledger.length - 1; i >= 0; i -= 1) {
    if (ledger[i].stepId === stepId) return ledger[i];
  }
  return undefined;
}

/**
 * True when this pending step is waiting because an operator pause or an
 * application restart interrupted a dispatched attempt. Only this condition may
 * consume the recovery allowance; an ordinary failure does not.
 */
export function hasRecoverableInterruption(run: JarvisRun, step: JarvisStep): boolean {
  const latest = latestAttemptFor(run, step.id);
  if (!latest || latest.committed) return false;
  return (
    latest.disposition === 'paused-after-dispatch' ||
    latest.disposition === 'restart-after-dispatch'
  );
}

/**
 * The pre-dispatch gate. Returns a truthful refusal, or null when this attempt
 * may be started. The reservation is already in the ledger, so `pending`
 * includes the attempt being decided.
 */
export function localDispatchRefusal(run: JarvisRun, step: JarvisStep): string | null {
  ensureAttemptAccounting(run);
  const limits = localAttemptLimits(run);
  const ledger = ledgerOf(run);
  const pending = ledger.filter((record) => record.disposition === 'pending').length;
  const provider = run.usage.providerAttempts ?? 0;
  const worker = run.usage.workerBudgetAttempts ?? 0;
  const recovery = run.usage.recoveryAttempts ?? 0;

  if (provider + pending > limits.providerLimit) {
    return (
      `The local workflow reached its ${limits.providerLimit}-provider-attempt ceiling ` +
      `(${limits.workerLimit} planned + ${limits.recoveryLimit} recovery) and no further local request was made. ` +
      `Actual provider attempts: ${provider}. Nothing was sent.`
    );
  }
  if (hasRecoverableInterruption(run, step) && recovery >= limits.recoveryLimit) {
    return (
      `The local workflow used its full recovery allowance (${limits.recoveryLimit}) for interrupted provider ` +
      `attempts. Finishing this worker needs another real inference attempt, so the workflow will not send one ` +
      `silently. Actual provider attempts: ${provider}; recovery attempts: ${recovery}. Nothing was sent.`
    );
  }
  if (worker + pending > limits.workerLimit) {
    return (
      `The local workflow reached its ${limits.workerLimit}-worker-attempt budget. ` +
      `Actual provider attempts: ${provider}; recovery attempts used: ${recovery} of ${limits.recoveryLimit}. ` +
      `No further local request was made.`
    );
  }
  return null;
}

/**
 * Reserve one invocation BEFORE it is made, so a crash cannot hide it. This
 * increments the audit invocation count and the step's own attempt count; it
 * does NOT claim a provider attempt until the transport proves dispatch.
 */
export function reserveLocalAttempt(run: JarvisRun, step: JarvisStep, now: number): JarvisAttemptRecord {
  ensureAttemptAccounting(run);
  const nextStepAttempt = Math.max(0, finiteNonNegative(step.attempts) ?? 0) + 1;
  step.attempts = nextStepAttempt;
  run.usage.attempts = (run.usage.attempts ?? 0) + 1;
  const record: JarvisAttemptRecord = {
    id: `${step.id}#${nextStepAttempt}`,
    stepId: step.id,
    stepAttempt: nextStepAttempt,
    startedAt: now,
    dispatched: false,
    disposition: 'pending',
    charge: 'none',
    committed: false,
    usageMeasured: false,
  };
  run.usage.attemptLedger = [...ledgerOf(run), record].slice(-ATTEMPT_LEDGER_CAP);
  return record;
}

export interface FinalizeAttemptInput {
  dispatched: boolean;
  disposition: Exclude<JarvisAttemptDisposition, 'pending'>;
  committed?: boolean;
  usageMeasured?: boolean;
  inputTokens?: number;
  outputTokens?: number;
  estimatedPromptTokens?: number;
  estimatedCompletionTokens?: number;
  reason?: string;
  finishedAt?: number;
}

/**
 * Finalize a reservation EXACTLY ONCE.
 *
 * The charge is decided here, not before the request: only an operator pause or
 * a restart interruption of a dispatched request is charged to the recovery
 * allowance. A completed, failed or timed-out request is a real worker attempt
 * and is charged to the planned budget. A request that never left the app is
 * charged to nothing.
 */
export function finalizeLocalAttempt(run: JarvisRun, record: JarvisAttemptRecord, patch: FinalizeAttemptInput): void {
  ensureAttemptAccounting(run);
  const stored = ledgerOf(run).find((candidate) => candidate.id === record.id) ?? record;
  const dispatched = stored.dispatched || patch.dispatched === true;
  if (stored.disposition !== 'pending') {
    // Idempotent: never count an attempt twice. Measurement fields may still be
    // filled in if a later path learned the truth.
    stored.dispatched = dispatched;
    if (stored.dispatched && patch.usageMeasured === true) {
      stored.usageMeasured = true;
      if (patch.inputTokens !== undefined) stored.inputTokens = patch.inputTokens;
      if (patch.outputTokens !== undefined) stored.outputTokens = patch.outputTokens;
    }
    return;
  }

  const limits = localAttemptLimits(run);
  let charge: JarvisAttemptCharge = 'none';
  if (dispatched) {
    run.usage.providerAttempts = (run.usage.providerAttempts ?? 0) + 1;
    if (patch.disposition === 'paused-after-dispatch' || patch.disposition === 'restart-after-dispatch') {
      if ((run.usage.recoveryAttempts ?? 0) < limits.recoveryLimit) {
        run.usage.recoveryAttempts = (run.usage.recoveryAttempts ?? 0) + 1;
        charge = 'recovery-allowance';
      } else {
        run.usage.recoveryOverflowAttempts = (run.usage.recoveryOverflowAttempts ?? 0) + 1;
        charge = 'recovery-overflow';
      }
    } else {
      run.usage.workerBudgetAttempts = (run.usage.workerBudgetAttempts ?? 0) + 1;
      charge = 'worker-budget';
    }
  } else if (
    patch.disposition === 'cancelled-before-dispatch' ||
    patch.disposition === 'paused-before-dispatch' ||
    patch.disposition === 'budget-refused'
  ) {
    run.usage.preDispatchCancellations = (run.usage.preDispatchCancellations ?? 0) + 1;
  }

  stored.dispatched = dispatched;
  stored.disposition = patch.disposition;
  stored.charge = charge;
  stored.committed = patch.committed === true;
  stored.usageMeasured = patch.usageMeasured === true;
  stored.finishedAt = patch.finishedAt ?? Date.now();
  if (patch.inputTokens !== undefined) stored.inputTokens = patch.inputTokens;
  if (patch.outputTokens !== undefined) stored.outputTokens = patch.outputTokens;
  if (patch.estimatedPromptTokens !== undefined) stored.estimatedPromptTokens = patch.estimatedPromptTokens;
  if (patch.estimatedCompletionTokens !== undefined) {
    stored.estimatedCompletionTokens = patch.estimatedCompletionTokens;
  }
  if (patch.reason) stored.reason = patch.reason;
}

/**
 * Boot recovery. A reservation that was still `pending` when the process died
 * can no longer be proved either way. It is therefore recorded as DISPATCHED
 * (conservative) and charged to the recovery allowance, so a restart cannot
 * silently refund a request that may have consumed provider time.
 */
export function recoverInterruptedAttempts(run: JarvisRun, now: number): JarvisAttemptRecord[] {
  ensureAttemptAccounting(run);
  const recovered: JarvisAttemptRecord[] = [];
  for (const record of ledgerOf(run)) {
    if (record.disposition !== 'pending') continue;
    finalizeLocalAttempt(run, record, {
      dispatched: true,
      disposition: 'restart-after-dispatch',
      committed: false,
      usageMeasured: false,
      finishedAt: now,
      reason:
        'The application stopped while this provider request may have been in flight. It is recorded as a real ' +
        'attempt; no response from it was used.',
    });
    recovered.push(record);
  }
  return recovered;
}

/** Resume-time refusal for an already-interrupted step whose allowance is gone. */
export function localResumeRefusal(run: JarvisRun): string | null {
  ensureAttemptAccounting(run);
  const limits = localAttemptLimits(run);
  const provider = run.usage.providerAttempts ?? 0;
  if (provider >= limits.providerLimit) {
    return (
      `This local workflow already made ${provider} provider attempts, its full ${limits.providerLimit}-attempt ` +
      `ceiling (${limits.workerLimit} planned + ${limits.recoveryLimit} recovery). It cannot be resumed without ` +
      'another real inference attempt and no such request was sent.'
    );
  }
  for (const step of Object.values(run.steps)) {
    if (step.kind !== 'analysis' || step.status !== 'pending') continue;
    if (hasRecoverableInterruption(run, step) && (run.usage.recoveryAttempts ?? 0) >= limits.recoveryLimit) {
      return (
        `The local workflow used its full recovery allowance (${limits.recoveryLimit}) for interrupted provider ` +
        `attempts. Resuming "${step.title}" would require another real inference attempt, so it was not started. ` +
        'Actual provider attempts are still recorded; nothing was sent.'
      );
    }
  }
  return null;
}

/**
 * Map a transport fact onto a final disposition. Kept here (not in the engine)
 * so the pause/timeout/cancel distinction is testable without the driver.
 */
export function dispositionForOutcome(
  outcome: 'completed' | 'no-findings' | 'worker-failed' | 'timeout' | 'cancelled' | 'transport-failed',
  dispatched: boolean,
  operatorPause: boolean
): Exclude<JarvisAttemptDisposition, 'pending'> {
  if (operatorPause) {
    return dispatched ? 'paused-after-dispatch' : 'paused-before-dispatch';
  }
  switch (outcome) {
    case 'completed':
      return 'completed';
    case 'no-findings':
      return 'no-findings';
    case 'timeout':
      return 'timeout';
    case 'cancelled':
      return dispatched ? 'cancelled-after-dispatch' : 'cancelled-before-dispatch';
    case 'worker-failed':
      return dispatched ? 'worker-failed' : 'transport-failed';
    case 'transport-failed':
      return dispatched ? 'transport-failed' : 'transport-failed';
  }
}

/**
 * Accounting policy for dispatch:
 *
 *   only a PROVEN non-dispatch is free.
 *
 * `unknown` is charged as a possible provider attempt, because a cancellation
 * or failure whose dispatch the transport could not report must not silently
 * refund a CPU inference that may have happened.
 */
export function dispatchedForAccounting(state: JarvisDispatchState | undefined): boolean {
  return state !== 'not-dispatched';
}
