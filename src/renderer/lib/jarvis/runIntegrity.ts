/**
 * Persisted-run integrity.
 *
 * `app_state` is user-editable JSON with no run-bound key. This module is the
 * application's fail-closed response: it reconciles the stored execution steps
 * against the validated plan, revalidates every stored reference against the
 * stored source text, recomputes the evidence/coverage/usage figures, and
 * invalidates authority that a process restart cannot independently establish.
 *
 * It is NOT authentication and must never be described as tamper-proof: a person
 * who rewrites the whole record can also recompute a digest. It does make a
 * self-consistent-looking record insufficient to acquire cloud or write
 * authority, and it makes partial edits visible.
 */

import { classifyTurn } from '../atlasRuntime/intent';
import {
  allowedActionContentKeys,
  allowedSynthesisIds,
  composeLocalEvidenceSummary,
  verifyAnswerReferences,
} from './synthesis';
import { containsUnsupportedCompletionClaim, validateWorkerFindings, type WorkerReply } from './worker';
import { detectSourceContradictions } from './contradictions';
import { ensureAttemptAccounting, reconcileAttemptCounters } from './attemptLedger';
import {
  JARVIS_LIMITS,
  type JarvisFinding,
  type JarvisPlan,
  type JarvisPlanStep,
  type JarvisRun,
  type JarvisSource,
  type JarvisSourceCoverage,
  type JarvisStep,
} from './types';

const MAX_STORED_TOKENS = 10_000_000;
const MAX_STORED_COST_USD = 1_000;

/** Stable JSON (object keys sorted). Not a self-recursive helper: the
 * repository's `noSelfRecursiveHelpers` guard bans that shape, and JSON's own
 * walk with a key-sorting replacer is exactly what is needed. */
function stable(value: unknown): string {
  try {
    return (
      JSON.stringify(value, (_key, nested) => {
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          const source = nested as Record<string, unknown>;
          const ordered: Record<string, unknown> = {};
          for (const key of Object.keys(source).sort()) ordered[key] = source[key];
          return ordered;
        }
        return nested;
      }) ?? 'null'
    );
  } catch {
    return '';
  }
}

function shortHash(text: string): string {
  let a = 2166136261 >>> 0;
  let b = 0x9e3779b9 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619) >>> 0;
    b = Math.imul(b ^ code, 2654435761) >>> 0;
  }
  return `gnpi:${a.toString(16).padStart(8, '0')}:${b.toString(16).padStart(8, '0')}:${text.length}`;
}

/** The structural fields that define authority. Content args are compared too. */
function planStructure(plan: JarvisPlan): unknown {
  return {
    title: plan.title,
    mode: plan.mode,
    projectId: plan.projectId ?? null,
    workerRuntime: plan.workerRuntime ?? 'cloud',
    steps: (plan.steps ?? []).map((step) => ({
      id: step.id,
      kind: step.kind,
      title: step.title,
      instruction: step.instruction,
      dependsOn: step.dependsOn,
      permittedTools: step.permittedTools,
      maxAttempts: step.maxAttempts,
      timeoutMs: step.timeoutMs,
      maxTokens: step.maxTokens,
      evidenceRequirement: step.evidenceRequirement,
      topic: step.topic ?? null,
      sourceId: step.sourceId ?? null,
      workerMode: step.workerMode ?? null,
      actionTool: step.actionTool ?? null,
      actionTarget: step.actionTarget ?? null,
      actionArgs: step.actionArgs ?? null,
    })),
  };
}

export function planIntegrityDigest(plan: JarvisPlan): string {
  return shortHash(stable(planStructure(plan)));
}

function sameArray(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/**
 * Exact plan ↔ run step reconciliation. A step the plan never declared is an
 * injected step; a missing step is a deleted one. Neither is reconstructed.
 */
export function reconcilePlanAndSteps(
  plan: JarvisPlan,
  steps: Record<string, JarvisStep>
): string[] {
  const issues: string[] = [];
  const planned = new Map<string, JarvisPlanStep>();
  for (const step of plan.steps ?? []) {
    if (planned.has(step.id)) issues.push(`the plan repeats step id ${step.id}`);
    planned.set(step.id, step);
  }
  const runIds = Object.keys(steps);
  for (const id of runIds) {
    if (!planned.has(id)) issues.push(`run step ${id} is not part of the validated plan`);
  }
  if (runIds.length !== planned.size) {
    issues.push(`the run holds ${runIds.length} step(s) but the plan declares ${planned.size}`);
  }
  for (const [id, plannedStep] of planned) {
    const step = steps[id];
    if (!step) {
      issues.push(`planned step ${id} is missing from the run`);
      continue;
    }
    if (step.id !== id) issues.push(`run step keyed ${id} declares id ${step.id}`);
    if (step.kind !== plannedStep.kind) issues.push(`step ${id} kind differs from the plan`);
    if (!sameArray(step.dependsOn, plannedStep.dependsOn)) {
      issues.push(`step ${id} dependencies differ from the plan`);
    }
    if (!sameArray(step.permittedTools, plannedStep.permittedTools)) {
      issues.push(`step ${id} permitted tools differ from the plan`);
    }
    if (step.title !== plannedStep.title) issues.push(`step ${id} title differs from the plan`);
    if (step.instruction !== plannedStep.instruction) {
      issues.push(`step ${id} instruction differs from the plan`);
    }
    if (step.evidenceRequirement !== plannedStep.evidenceRequirement) {
      issues.push(`step ${id} evidence requirement differs from the plan`);
    }
    if (step.maxAttempts !== plannedStep.maxAttempts) {
      issues.push(`step ${id} attempt budget differs from the plan`);
    }
    if (step.timeoutMs !== plannedStep.timeoutMs) {
      issues.push(`step ${id} timeout differs from the plan`);
    }
    if (step.maxTokens !== plannedStep.maxTokens) {
      issues.push(`step ${id} token budget differs from the plan`);
    }
    if ((step.topic ?? null) !== (plannedStep.topic ?? null)) {
      issues.push(`step ${id} focus differs from the plan`);
    }
    if ((step.sourceId ?? null) !== (plannedStep.sourceId ?? null)) {
      issues.push(`step ${id} source differs from the plan`);
    }
    if ((step.workerMode ?? null) !== (plannedStep.workerMode ?? null)) {
      issues.push(`step ${id} worker mode differs from the plan`);
    }
    if ((step.actionTool ?? null) !== (plannedStep.actionTool ?? null)) {
      issues.push(`step ${id} action tool differs from the plan`);
    }
    if ((step.actionTarget ?? null) !== (plannedStep.actionTarget ?? null)) {
      issues.push(`step ${id} action target differs from the plan`);
    }
    if (plannedStep.kind === 'action') {
      const planArgs = plannedStep.actionArgs ?? {};
      const runArgs = step.actionArgs ?? {};
      const contentKeys = new Set(allowedActionContentKeys(plannedStep));
      for (const [key, value] of Object.entries(planArgs)) {
        // A CONTENT key belongs to the model: the plan seeds a placeholder and
        // the synthesis writes the real title/description/blocks. Treating that
        // refinement as tampering made every legitimately completed JARVIS write
        // fail its integrity check on the next restart ("action argument title
        // was altered") even with its durable attestation intact. App-settled
        // keys (project, target) still have to match exactly.
        if (contentKeys.has(key)) continue;
        if (stable(runArgs[key]) !== stable(value)) {
          issues.push(`step ${id} action argument "${key}" was altered`);
        }
      }
      for (const key of Object.keys(runArgs)) {
        if (!(key in planArgs) && !contentKeys.has(key)) {
          issues.push(`step ${id} carries an action argument "${key}" the plan did not authorise`);
        }
      }
    }
  }
  return issues;
}

function sourceInScope(source: JarvisSource, run: JarvisRun): boolean {
  if (!run.projectId) return true;
  return source.projectId === run.projectId;
}

function revalidateFinding(
  finding: JarvisFinding,
  stepId: string,
  sources: readonly JarvisSource[],
  run: JarvisRun
): { finding?: JarvisFinding; rejected: number; rejectedClaims: number } {
  const reply: WorkerReply = {
    summary: finding.summary,
    findings: [
      {
        claim: finding.summary,
        evidence: (finding.evidence ?? []).map((ev) => ({
          sourceId: ev.sourceId,
          ...(ev.quote ? { quote: ev.quote } : {}),
        })),
        confidence: finding.confidence,
      },
    ],
    uncertainties: finding.uncertainty ? [finding.uncertainty] : [],
    contradictions: finding.contradictions ?? [],
  };
  const result = validateWorkerFindings(reply, {
    stepId,
    sources,
    ...(run.projectId ? { projectId: run.projectId } : {}),
    ...(finding.provider ? { provider: finding.provider } : {}),
    ...(finding.model ? { model: finding.model } : {}),
  });
  if (!result.ok || result.findings.length === 0) {
    return { rejected: Math.max(1, result.rejectedReferences), rejectedClaims: result.rejectedCompletionClaims };
  }
  return {
    finding: { ...result.findings[0], stepId },
    rejected: result.rejectedReferences,
    rejectedClaims: result.rejectedCompletionClaims,
  };
}

/** Revalidate every persisted reference. Stored counters are never trusted. */
function revalidateEvidence(run: JarvisRun): { issues: string[] } {
  const issues: string[] = [];
  const scopedSources = run.sources.filter((source) => sourceInScope(source, run));
  const allFindings: JarvisFinding[] = [];

  for (const step of Object.values(run.steps)) {
    if (!step.findings || step.findings.length === 0) {
      // A COMPLETED worker that explicitly returned an empty findings array is a
      // valid no-findings result, not missing evidence. A completed step with no
      // recorded outcome predates that distinction and stays an integrity issue.
      const validNoFindings =
        step.kind === 'analysis' && step.status === 'completed' && step.outcome === 'no_findings';
      if (step.kind === 'analysis' && step.status === 'completed' && !validNoFindings) {
        issues.push(`step ${step.id} is marked completed but carries no revalidatable finding`);
      }
      step.findings = [];
      if (step.stages) {
        step.stages.evidence.acceptedFindings = 0;
        step.stages.evidence.ok = validNoFindings;
        if (validNoFindings) step.stages.evidence.outcome = 'no_findings';
      }
      continue;
    }
    const accepted: JarvisFinding[] = [];
    let rejected = 0;
    let rejectedClaims = 0;
    for (const finding of step.findings.slice(0, JARVIS_LIMITS.maxFindings)) {
      const checked = revalidateFinding(finding, step.id, scopedSources, run);
      rejected += checked.rejected;
      rejectedClaims += checked.rejectedClaims;
      if (checked.finding) accepted.push(checked.finding);
    }
    if (accepted.length === 0) {
      issues.push(`stored evidence for step ${step.id} failed revalidation and was not presented as verified`);
      step.status = step.kind === 'analysis' ? 'failed' : step.status;
      step.error =
        'Stored evidence failed revalidation after restart: a source is missing/out of project scope, a quote was not found, or it was not meaningful. Nothing from it is presented as verified.';
    }
    step.findings = accepted;
    allFindings.push(...accepted);
    if (step.stages) {
      step.stages.evidence.acceptedFindings = accepted.length;
      step.stages.evidence.rejectedReferences = rejected;
      step.stages.evidence.rejectedCompletionClaims = rejectedClaims;
      step.stages.evidence.ok = accepted.length > 0;
    }
  }

  run.findings = allFindings;
  return { issues };
}

function suppliedSourceIds(run: JarvisRun): Set<string> {
  const supplied = new Set<string>();
  for (const step of Object.values(run.steps)) {
    if (step.kind !== 'analysis') continue;
    const focused = step.sourceId ? run.sources.find((s) => s.id === step.sourceId) : undefined;
    const registerSources = run.sources.filter(
      (s) => s.kind === 'task' || s.kind === 'rfi' || s.kind === 'risk' || s.kind === 'artifact'
    );
    const topic = String(step.topic ?? '');
    let selected: JarvisSource[];
    if (focused) selected = [focused, ...registerSources];
    else if (topic === 'task' || topic === 'rfi' || topic === 'risk') {
      selected = run.sources.filter((s) => s.kind === topic);
    } else {
      selected = run.sources.filter((s) => s.kind !== 'document' || !step.sourceId);
    }
    selected = selected
      .filter((source) => sourceInScope(source, run) && source.unread !== true)
      .slice(0, run.workerRuntime === 'local' ? JARVIS_LIMITS.localMaxSources : 40);
    for (const source of selected) supplied.add(source.id);
  }
  return supplied;
}

/**
 * Recompute coverage from the validated run. A stored coverage line is a
 * report, not authority: an edited number cannot make a partial run complete.
 */
function recomputeCoverage(run: JarvisRun): JarvisSourceCoverage {
  const supplied = suppliedSourceIds(run);
  const unread = run.sources.filter((source) => source.unread === true);
  const previous = run.coverage;
  const known = previous?.potentiallyRelevant;
  const potentiallyRelevant =
    typeof known === 'number' && Number.isFinite(known)
      ? Math.max(Math.floor(known), run.sources.length, supplied.size)
      : null;
  const refused = previous?.refusedDocuments ?? 0;
  const truncatedChars =
    previous?.truncationChars ??
    (run.workerRuntime === 'local' ? JARVIS_LIMITS.localMaxSourceChars : JARVIS_LIMITS.cloudMaxSourceChars);
  return {
    potentiallyRelevant,
    retrieved: run.sources.length,
    supplied: supplied.size,
    omittedByCap: potentiallyRelevant == null ? 0 : Math.max(0, potentiallyRelevant - supplied.size),
    collectorLimit: previous?.collectorLimit ?? JARVIS_LIMITS.maxCollectedSources,
    perWorkerSourceLimit:
      previous?.perWorkerSourceLimit ??
      (run.workerRuntime === 'local' ? JARVIS_LIMITS.localMaxSources : 40),
    truncationChars: truncatedChars,
    // Revalidated coverage is always disclosed as partial: even a complete row
    // count cannot prove that every excerpt reached a worker.
    partial: true,
    ...(potentiallyRelevant == null
      ? {
          unknownReason:
            previous?.unknownReason || 'the full potentially relevant record count could not be established',
        }
      : {}),
    ...(refused > 0 ? { refusedDocuments: refused } : {}),
    ...(unread.length > 0
      ? {
          unreadDocuments: unread.length,
          unreadReasons: unread.map((source) => source.unreadReason || `${source.label} was not read`).slice(0, 10),
        }
      : {}),
  };
}

/** A stored usage field is trusted only when it is a finite, non-negative number. */
function usageNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

/**
 * Recompute usage WITHOUT double counting and WITHOUT ever lowering a consumed
 * budget.
 *
 * The previous version started from the stored run totals and ADDED every step
 * total to them. `run.usage` already contains those steps, so every load added
 * the same consumption again — three restores tripled a real 900-token call and
 * inflated the estimated cost. The invariant now is:
 *
 *   reported = clamp( max(storedTotal, sum(step totals)) )
 *
 * `max` is deliberate: a stored total that is HIGHER than its steps is kept
 * (conservative — a failed attempt may not have a step), and a stored total that
 * was edited DOWN is restored from the steps. Negative / non-finite step values
 * are clamped to zero and can therefore never reduce a consumed budget.
 *
 * Returns issues that make an UNFINISHED run non-resumable: when a completed
 * model step has no usage record, the remaining budget cannot be established,
 * and automatic continuation must stop rather than treating it as zero.
 */
function recomputeUsage(run: JarvisRun): string[] {
  const issues: string[] = [];
  let sumRequests = 0;
  let sumInput = 0;
  let sumOutput = 0;
  let sumCost = 0;
  let sumReasoning = 0;
  let sumStepAttempts = 0;
  let malformed = false;
  let completedStepWithoutUsage = false;

  for (const step of Object.values(run.steps)) {
    sumStepAttempts += Math.max(0, Math.floor(step.attempts || 0));
    if (!step.usage) {
      if (
        step.status === 'completed' &&
        (step.kind === 'analysis' || step.kind === 'synthesis')
      ) {
        completedStepWithoutUsage = true;
      }
      continue;
    }
    const requests = usageNumber(step.usage.requests);
    const input = usageNumber(step.usage.inputTokens);
    const output = usageNumber(step.usage.outputTokens);
    const cost = usageNumber(step.usage.estimatedCostUsd);
    const reasoning =
      step.usage.reasoningTokens === undefined ? 0 : usageNumber(step.usage.reasoningTokens);
    if (
      requests === null ||
      input === null ||
      output === null ||
      cost === null ||
      reasoning === null
    ) {
      malformed = true;
      // Keep every valid component; the malformed one contributes zero.
      sumRequests += requests ?? 0;
      sumInput += input ?? 0;
      sumOutput += output ?? 0;
      sumCost += cost ?? 0;
      sumReasoning += reasoning ?? 0;
      continue;
    }
    sumRequests += requests;
    sumInput += input;
    sumOutput += output;
    sumCost += cost;
    sumReasoning += reasoning;
  }

  const terminal = ['completed', 'failed', 'cancelled'].includes(run.status);
  run.usage.requests = Math.min(
    MAX_STORED_TOKENS,
    Math.max(0, Math.floor(run.usage.requests || 0), Math.floor(sumRequests))
  );
  run.usage.inputTokens = Math.min(
    MAX_STORED_TOKENS,
    Math.max(0, run.usage.inputTokens || 0, sumInput)
  );
  run.usage.outputTokens = Math.min(
    MAX_STORED_TOKENS,
    Math.max(0, run.usage.outputTokens || 0, sumOutput)
  );
  run.usage.estimatedCostUsd = Math.min(
    MAX_STORED_COST_USD,
    Math.max(0, run.usage.estimatedCostUsd || 0, sumCost)
  );
  run.usage.attempts = Math.max(0, Math.floor(run.usage.attempts || 0), sumStepAttempts);
  if (sumReasoning > 0 || (run.usage.reasoningTokens ?? 0) > 0) {
    run.usage.reasoningTokens = Math.max(0, run.usage.reasoningTokens ?? 0, sumReasoning);
  }
  // Local attempt accounting is monotonic. The ledger is evidence; a stored
  // total that is lower can never refund a real provider request.
  if (run.workerRuntime === 'local') {
    ensureAttemptAccounting(run);
    reconcileAttemptCounters(run);
  }
  // Estimated prompt/completion values are pre-call estimates, not measured
  // usage. They are never re-added here (which is what inflated on each load);
  // malformed values are clamped so they cannot go negative.
  if (typeof run.usage.estimatedPromptTokens === 'number') {
    run.usage.estimatedPromptTokens = Math.max(0, run.usage.estimatedPromptTokens);
  }
  if (typeof run.usage.estimatedCompletionTokens === 'number') {
    run.usage.estimatedCompletionTokens = Math.max(0, run.usage.estimatedCompletionTokens);
  }

  if (!terminal && malformed) {
    issues.push(
      'stored usage contains a negative or malformed step value, so the remaining budget cannot be established'
    );
  }
  if (!terminal && completedStepWithoutUsage) {
    issues.push(
      'a completed model step has no usage record, so the remaining budget cannot be established; automatic continuation was stopped'
    );
  }
  return issues;
}

function recomposeLocalSynthesis(run: JarvisRun): void {
  const synthesisStep = Object.values(run.steps).find((step) => step.kind === 'synthesis');
  if (!synthesisStep && !run.synthesis) return;
  const uncertainties = Object.values(run.steps)
    .flatMap((step) => step.uncertainties ?? [])
    .filter(Boolean);
  const identityStep = Object.values(run.steps).find(
    (step) => step.kind === 'analysis' && step.stages?.transport.identity?.modelIdentityVerified
  );
  const identity = identityStep?.stages?.transport.identity;
  const modelIdentity = identity
    ? [identity.expectedModel || 'qwen3.5:4b', identity.buildInfo ? `build ${identity.buildInfo}` : undefined, identity.expectedModelFile]
        .filter(Boolean)
        .join(' · ')
    : undefined;
  run.synthesis = composeLocalEvidenceSummary({
    findings: run.findings,
    sources: run.sources,
    language: classifyTurn(run.goal).language,
    coverage: run.coverage,
    ...(modelIdentity ? { modelIdentity } : {}),
    uncertainties,
  });
  if (synthesisStep) {
    synthesisStep.output = run.synthesis.answer;
    synthesisStep.provider = 'local';
    synthesisStep.model = 'app-composed evidence summary';
    // A run whose workers all COMPLETED with a valid no-findings result has an
    // honest summary too. Only a run with no completed analysis, or with
    // findings that failed revalidation, is left without a synthesis.
    const analysisSteps = Object.values(run.steps).filter((step) => step.kind === 'analysis');
    const allAnalysisCompleted =
      analysisSteps.length > 0 && analysisSteps.every((step) => step.status === 'completed');
    const synthesizable = run.findings.length > 0 || allAnalysisCompleted;
    if (synthesizable) {
      synthesisStep.status = 'completed';
      delete synthesisStep.error;
    } else {
      // A PAUSED local run has not finished its workers yet. Marking synthesis
      // failed here made a resumed run permanently failed before it could
      // synthesize the findings it was about to produce. Keep it pending while
      // the run is non-terminal; only a terminal run with no completed analysis
      // is truthfully left without a synthesis.
      const terminal = ['completed', 'failed', 'cancelled'].includes(run.status);
      const outstanding = analysisSteps.some(
        (step) => step.status === 'pending' || step.status === 'running'
      );
      if (!terminal && outstanding) {
        synthesisStep.status = 'pending';
        delete synthesisStep.error;
      } else {
        synthesisStep.status = 'failed';
        synthesisStep.error =
          'No completed analysis and no validated local finding remained. Nothing is presented as verified.';
      }
    }
  }
}

/**
 * Revalidate a restored CLOUD synthesis with the SAME truthfulness rule the
 * live path applies (`parseSynthesisReply`). A synthesis is written BEFORE any
 * action executes, so a completion claim in it is unsupported by construction —
 * even if an action later happened to apply. On restore the answer, the
 * contradictions and the uncertainties are all inspected; an unsupported claim
 * invalidates the synthesis and the run must not remain `completed`.
 */
function revalidateCloudSynthesis(run: JarvisRun): string[] {
  const issues: string[] = [];
  if (!run.synthesis) return issues;
  const answer = String(run.synthesis.answer ?? '').trim();
  if (!answer) {
    issues.push('the stored cloud synthesis has no answer');
    return issues;
  }
  if (containsUnsupportedCompletionClaim(answer)) {
    issues.push(
      'the stored cloud synthesis asserts a completed change it cannot have made (synthesis runs before execution)'
    );
    return issues;
  }
  const safeList = (values: readonly string[] | undefined): string[] =>
    (values ?? [])
      .filter((value) => typeof value === 'string' && value.trim().length > 0)
      .filter((value) => !containsUnsupportedCompletionClaim(value))
      .slice(0, JARVIS_LIMITS.maxListItems)
      .map((value) => value.slice(0, 1000));

  run.synthesis.verifiedEvidence = new Set(
    run.findings.flatMap((finding) => finding.evidence.map((ev) => `${ev.sourceId}|${ev.quote ?? ''}`))
  ).size;
  const allowed = allowedSynthesisIds(run.findings, run.sources);
  const verified = verifyAnswerReferences(answer, allowed);
  run.synthesis.answer = verified.answer;
  run.synthesis.summary = verified.answer.slice(0, 500);
  run.synthesis.contradictions = safeList(run.synthesis.contradictions);
  // The structured entries are app-generated, but a restored record is editable
  // input: recompute them from the stored sources rather than trusting the JSON.
  const detected = detectSourceContradictions(run.sources);
  if (detected.length > 0) run.synthesis.contradictionEntries = detected;
  else delete run.synthesis.contradictionEntries;
  run.synthesis.uncertainties = safeList([
    ...(run.synthesis.uncertainties ?? []),
    ...(verified.removed.length > 0
      ? [`${verified.removed.length} cited id(s) were not part of the revalidated evidence and were removed.`]
      : []),
  ]);
  if (!run.synthesis.answer.trim()) {
    issues.push('the stored cloud synthesis has no answer after reference revalidation');
  }
  return issues;
}

function completedStateIssue(run: JarvisRun): string | null {
  if (run.status !== 'completed') return null;
  for (const step of Object.values(run.steps)) {
    if (!['completed', 'skipped'].includes(step.status)) {
      return `the run is marked completed but step ${step.id} is ${step.status}`;
    }
  }
  if (!Object.values(run.steps).some((step) => step.kind === 'synthesis' && step.status === 'completed')) {
    return 'the run is marked completed but its synthesis did not complete';
  }
  // A completed run must carry the synthesis it claims to have completed. A
  // missing synthesis is not an empty answer; it is a false completion.
  if (!run.synthesis || !String(run.synthesis.answer ?? '').trim()) {
    return 'the run is marked completed but has no valid synthesis';
  }
  return null;
}

function hasWriteSteps(run: JarvisRun): boolean {
  return (
    run.plan.steps.some((step) => step.kind === 'action') ||
    Object.values(run.steps).some((step) => step.kind === 'action')
  );
}

/**
 * A restored record must not acquire cloud or write authority from its own
 * self-consistent fields. Write-capable runs cannot be resumed at all: the
 * operator must start a new workflow from current input, which re-derives every
 * action. A read-only CLOUD run may resume only after a fresh explicit
 * re-authorisation click. A local read-only run needs no external authority.
 */
export function applyRestoredAuthorityPolicy(run: JarvisRun, now = Date.now()): void {
  if (['completed', 'failed', 'cancelled'].includes(run.status)) return;
  if (run.status === 'awaiting_approval') {
    // An approval may already have been applied before the process died. Let
    // the engine reconcile it against the PERSISTED result first. If it is still
    // genuinely pending afterwards, the engine invalidates it (nothing from the
    // stored record is authority) and withdraws the card.
    run.requiresReauthorization = true;
    run.authorizationInvalidationReason =
      'This restored workflow was waiting for an approval. A write that already applied is verified from the project record; anything still pending is not authorised by the stored record and will not be executed.';
    return;
  }
  if (hasWriteSteps(run)) {
    run.status = 'failed';
    run.completedAt = now;
    run.recoveryStatus = 'reauthorization-required';
    run.requiresReauthorization = true;
    run.authorizationInvalidationReason =
      'A restored write-capable workflow cannot prove the operator authorization that created it after a process restart. Its stored action steps are not authority. Start a new workflow from your current instruction.';
    run.error = `${run.authorizationInvalidationReason} Nothing was sent and nothing was changed by this recovery.`;
    for (const step of Object.values(run.steps)) {
      if (['pending', 'running', 'awaiting_approval'].includes(step.status)) {
        step.status = 'failed';
        step.completedAt = now;
        step.error = 'Not resumed: restored write authority was not re-established. Nothing was executed.';
      }
    }
    for (const action of run.actions) {
      if (action.status === 'awaiting_approval' || action.status === 'pending') {
        action.status = 'refused';
        action.summary = 'Not resumed after restart: the stored approval is not authority. Nothing was executed.';
      }
    }
    return;
  }
  // An absent runtime is the Phase B CLOUD default, not permission to resume.
  if (run.workerRuntime !== 'local') {
    run.status = 'paused';
    run.pauseReason = 'application-restart';
    run.restartRecovered = true;
    run.requiresReauthorization = true;
    run.authorizationInvalidationReason =
      'This read-only cloud workflow was restored from durable state. Its operator authorization cannot be independently established, so it will not send stored content to a provider until you explicitly re-authorise it.';
    return;
  }
}

/**
 * A run that fails structural integrity before/independently of evidence
 * revalidation must not keep presenting its stored synthesis as verified. The
 * findings stay for forensics; the summary is replaced with a refusal.
 */
export function withholdStoredSynthesis(run: JarvisRun): void {
  if (!run.synthesis) return;
  run.synthesis = {
    ...run.synthesis,
    summary: '',
    answer:
      'This stored workflow failed integrity checks on load, so its stored evidence and summary were not revalidated. Nothing from it is presented as verified.',
    contradictions: [],
    uncertainties: [],
    verifiedEvidence: 0,
  };
  delete run.synthesis.contradictionEntries;
}

/** M4 / fifth gate — run, validated plan and source scope must agree before content leaves. */
function projectConsistencyIssues(run: JarvisRun): string[] {
  const issues: string[] = [];
  const runProject = String(run.projectId ?? '').trim();
  const planProject = String(run.plan.projectId ?? '').trim();

  // FIFTH GATE — both directions. A project-scoped plan with no run project is
  // not "an analysis without a project": it is a restored record whose source
  // scope cannot be established. A run project with no plan project is the same
  // mismatch from the other side.
  if (planProject && !runProject) {
    issues.push(
      'the validated plan is project-scoped but the restored run has no project identity'
    );
  }
  if (runProject && !planProject) {
    issues.push(
      'the restored run has a project identity but its validated plan is not project-scoped'
    );
  }
  if (runProject && planProject && runProject !== planProject) {
    issues.push(
      'the stored run project differs from the validated plan project, so its source scope cannot be trusted'
    );
  }

  if (runProject) {
    for (const source of run.sources) {
      if (!source.projectId) continue;
      if (source.projectId !== runProject) {
        issues.push(`source ${source.id} belongs to another project`);
      }
    }
  } else {
    // No run project: a project-labelled source would carry project content into
    // a worker that has no project to scope it to. Refuse before retrieval.
    for (const source of run.sources) {
      if (!source.projectId) continue;
      issues.push(
        `source ${source.id} is project-labelled but the restored run has no project identity`
      );
    }
  }
  return issues;
}

export interface StoredRunRevalidation {
  issues: string[];
}

/**
 * The project/source half of stored-run integrity, exported so the engine can
 * apply it to runs supplied directly by a caller (the default loader parses and
 * revalidates them, but `JarvisEngineDeps.load` is an injection point).
 */
export function restoredRunScopeIssues(run: JarvisRun): string[] {
  return projectConsistencyIssues(run);
}

/**
 * The one load-time revalidation. Applied to every stored run before it can be
 * listed, resumed or rendered as reference-validated.
 */
export function revalidateStoredRun(run: JarvisRun, now = Date.now()): StoredRunRevalidation {
  const issues: string[] = [];
  if (run.planDigest && run.planDigest !== planIntegrityDigest(run.plan)) {
    issues.push('the stored plan structure digest does not match the stored plan');
  }
  issues.push(...reconcilePlanAndSteps(run.plan, run.steps));
  issues.push(...projectConsistencyIssues(run));
  issues.push(...revalidateEvidence(run).issues);

  run.coverage = recomputeCoverage(run);
  issues.push(...recomputeUsage(run));
  if (run.workerRuntime === 'local') recomposeLocalSynthesis(run);
  else issues.push(...revalidateCloudSynthesis(run));

  const completionIssue = completedStateIssue(run);
  if (completionIssue) issues.push(completionIssue);

  if (issues.length > 0) {
    run.integrityIssues = Array.from(new Set(issues)).slice(0, 20);
    run.status = 'failed';
    run.completedAt = now;
    run.error = `Stored workflow rejected on load: ${run.integrityIssues.slice(0, 3).join('; ')}. Nothing was executed.`;
    // A structural mismatch makes the whole record untrustworthy for display.
    // An evidence-only failure keeps the recomposed local refusal, which says
    // more precisely that no finding survived validation.
    if (issues.some((issue) => !issue.startsWith('stored evidence'))) {
      withholdStoredSynthesis(run);
    }
    for (const step of Object.values(run.steps)) {
      if (['pending', 'running', 'awaiting_approval'].includes(step.status)) {
        step.status = 'failed';
        step.completedAt = now;
        step.error = 'Not executed: the stored run failed integrity revalidation.';
      }
    }
    return { issues: run.integrityIssues };
  }

  applyRestoredAuthorityPolicy(run, now);
  return { issues };
}
