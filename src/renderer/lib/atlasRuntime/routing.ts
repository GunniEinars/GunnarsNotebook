/**
 * Which model runs THIS turn — and therefore which pipeline it is.
 *
 * Atlas is one identity, but it is not one runtime. On local it is a 4B on CPU
 * whose cost is prefill and whose failure mode is silence; on cloud it is a
 * fast model where context is free and the cost is rate limit. Hybrid is not a
 * third personality — there is deliberately no `surface_hybrid.md` — it is a
 * ROUTER, and it is therefore exactly as good as this function.
 *
 * It was not this function. Hybrid routed on a single boolean: "is a document
 * attached". So a three-word question with a PDF went to cloud, while a twelve
 * row re-baseline requiring resolution and a batch write went to the 4B, where
 * it fails safely and uselessly. The signal that predicts failure is not
 * whether a file is attached — it is whether the work fits in one step.
 *
 * The shape is borrowed from the autonomous loop, which already gets this
 * right: `autonomousUsesCloudForUrgency(score)` decides per unit of work on a
 * computed score. Same idea, different score.
 *
 * Pure: no IPC, no store reads. The caller supplies the facts.
 */

import type { TurnIntent } from './intent';

export type ExecutionTarget = 'local' | 'cloud';

/**
 * How long a person will wait for the FIRST token of a chat reply.
 *
 * This is a judgement about human patience, not a measurement — stated plainly
 * so it is argued with rather than trusted. Everything else in this file is
 * derived from the message; this one number is the product decision.
 */
export const INTERACTIVE_TTF_BUDGET_MS = 15_000;

/** Below this many real samples the measurement is not trusted. */
export const MIN_LATENCY_SAMPLES = 3;

export interface RoutingInput {
  /** The configured provider: `'ollama' | 'openrouter' | 'hybrid'`. */
  aiProvider: string;
  /** Does a cloud service hold usable credentials right now? */
  cloudConfigured: boolean;
  /** Is the local backend believed reachable? */
  localAvailable?: boolean;
  intent: TurnIntent;
  /** Documents are pinned into this turn's context. */
  hasInlineDocContext?: boolean;
  /** Caller forces cloud (a retry after a local stall, a heavy analysis). */
  forceCloud?: boolean;
  /**
   * Measured local first-token latency on THIS machine, from `ttfEma.ts`.
   *
   * Passed in rather than read here so this function stays pure and testable.
   * Omit it and routing falls back to shape-only scoring, which is what happens
   * until enough real samples exist.
   */
  localTtf?: { ema: number; sampleCount: number } | null;
}

export interface RoutingDecision {
  target: ExecutionTarget;
  /** Shown in logs and diagnostics. Always names the deciding signal. */
  reason: string;
  /** True when the decision was a genuine hybrid judgement, not a fixed provider. */
  wasJudgement: boolean;
  /** The score that produced it, for tests and for the diagnostics panel. */
  score: number;
}

/**
 * Signals that push a turn to cloud, and what each is worth.
 *
 * Weights are deliberately coarse. The threshold is 2, so any ONE strong signal
 * (multi-step, documents) escalates on its own, while two weak ones (a long
 * message about a single register) also do. Tuning past this needs measurement,
 * not intuition — the same caution `alertQuality`'s thresholds carry.
 */
export const CLOUD_SIGNAL_WEIGHTS = {
  /** Cannot be done in one tool call. The strongest predictor of local failure. */
  multiStep: 2,
  /** Retrieval over documents needs the context window local does not have. */
  documents: 2,
  /** Judgement prose — "why did this move", "compare these" — not a CRUD verb. */
  analysis: 2,
  /** A briefing, not a command. */
  longMessage: 1,
  /** Several registers named at once is cross-register reasoning. */
  multiRegister: 1,
} as const;

export const CLOUD_THRESHOLD = 2;

/** Above this many words a message is a briefing rather than an instruction. */
const LONG_MESSAGE_WORDS = 60;

export function scoreForCloud(intent: TurnIntent, hasInlineDocContext = false): number {
  let score = 0;
  if (intent.needsMultiStep) score += CLOUD_SIGNAL_WEIGHTS.multiStep;
  if (intent.needsDocuments || hasInlineDocContext) score += CLOUD_SIGNAL_WEIGHTS.documents;
  if (intent.verb === 'analyze') score += CLOUD_SIGNAL_WEIGHTS.analysis;
  if (intent.wordCount > LONG_MESSAGE_WORDS) score += CLOUD_SIGNAL_WEIGHTS.longMessage;
  if (intent.registers.size >= 2) score += CLOUD_SIGNAL_WEIGHTS.multiRegister;
  return score;
}

export function routeTurn(input: RoutingInput): RoutingDecision {
  const { aiProvider, cloudConfigured, intent, hasInlineDocContext = false } = input;
  const localAvailable = input.localAvailable ?? true;
  const score = scoreForCloud(intent, hasInlineDocContext);

  // ── Fixed providers: the user's choice is not a suggestion ────────────────
  if (aiProvider === 'ollama') {
    // Local-only means local-only, even for work local will struggle with. The
    // user chose offline; silently spending their cloud credit would be worse
    // than a poor answer, and `resolveWriteTarget` makes the failure safe.
    return { target: 'local', reason: 'provider is local-only', wasJudgement: false, score };
  }

  if (aiProvider === 'openrouter') {
    return cloudConfigured
      ? { target: 'cloud', reason: 'provider is cloud', wasJudgement: false, score }
      : {
          target: 'local',
          reason: 'cloud provider selected but not configured — falling back to local',
          wasJudgement: false,
          score,
        };
  }

  // ── Hybrid: the actual decision ───────────────────────────────────────────
  if (input.forceCloud && cloudConfigured) {
    return { target: 'cloud', reason: 'caller forced cloud', wasJudgement: false, score };
  }

  if (!cloudConfigured) {
    return {
      target: 'local',
      reason: 'hybrid with no cloud credentials — local is the only option',
      wasJudgement: false,
      score,
    };
  }

  if (!localAvailable) {
    return { target: 'cloud', reason: 'local backend unreachable', wasJudgement: false, score };
  }

  // ── Can local answer fast enough to be worth choosing? ────────────────────
  //
  // The shape rules below assume the only question is whether the 4B CAN finish
  // the work. On this machine it demonstrably can — and takes 90–271 seconds to
  // do it, measured from the app's own AI-requests log on 2026-09-11, against
  // 0.7–1.7s for the cloud model at $0.0001 a call. Two orders of magnitude.
  //
  // Worse, the turn does not merely run slowly: it blows the TTF deadline, the
  // user stares at nothing for 45s+, and the existing stall handler falls back
  // to cloud anyway. So routing an interactive turn to local bought a long wait
  // and then went to cloud regardless — the worst of both.
  //
  // "Can it finish?" was the wrong question. "Can it answer before the user
  // gives up?" is the right one, and it is answerable from measurement rather
  // than opinion: `ttfEma` already records real first-token times per machine.
  // On a GPU box the same check keeps work local automatically; nothing here is
  // hard-coded to a verdict.
  const ttf = input.localTtf;

  // ── Bootstrap: absence of evidence is not evidence that local is fast ─────
  //
  // Below `MIN_LATENCY_SAMPLES` the measurement is not trusted, so this used to
  // fall through to shape-only scoring — and a trivial interactive turn scores
  // 0, so it went to the CPU 4B. Certified live: a one-line "reply with exactly
  // X" took **128 seconds**, twice, on this machine. Technically correct by the
  // shape rule and, as a first interaction, indistinguishable from broken.
  //
  // Someone who selected Hybrid asked for local efficiency AND cloud speed.
  // Until there is anything to be efficient about, the measured local baseline
  // (100–140 s first token here) is the conservative prior, and the safe side
  // of it is cloud. Steady state is untouched: once samples exist, the
  // latency rule below and the shape rules after it decide exactly as before.
  //
  // An explicit local choice never reaches here (`aiProvider === 'ollama'`
  // returns above), and neither does deterministic or background work — this
  // function only ever decides an interactive chat turn.
  const hasLatencyEvidence = !!ttf && ttf.sampleCount >= MIN_LATENCY_SAMPLES;
  if (!hasLatencyEvidence) {
    return {
      target: 'cloud',
      reason:
        `hybrid bootstrap: no usable local latency history yet ` +
        `(${ttf?.sampleCount ?? 0}/${MIN_LATENCY_SAMPLES} samples) — ` +
        'cloud answers until the local model has been measured',
      wasJudgement: true,
      score,
    };
  }

  if (ttf && ttf.sampleCount >= MIN_LATENCY_SAMPLES && ttf.ema > INTERACTIVE_TTF_BUDGET_MS) {
    return {
      target: 'cloud',
      reason:
        `local first-token averages ${Math.round(ttf.ema / 1000)}s on this machine ` +
        `(over the ${INTERACTIVE_TTF_BUDGET_MS / 1000}s interactive budget) — cloud answers instead`,
      wasJudgement: true,
      score,
    };
  }

  if (score >= CLOUD_THRESHOLD) {
    const why: string[] = [];
    if (intent.needsMultiStep) why.push('multi-step work');
    if (intent.needsDocuments || hasInlineDocContext) why.push('documents');
    if (intent.verb === 'analyze') why.push('analysis');
    if (intent.wordCount > LONG_MESSAGE_WORDS) why.push('long message');
    if (intent.registers.size >= 2) why.push('several registers');
    return {
      target: 'cloud',
      reason: `hybrid escalated (${score}): ${why.join(', ')}`,
      wasJudgement: true,
      score,
    };
  }

  return {
    target: 'local',
    reason: `hybrid kept local (${score}): single-step work the 4B can finish`,
    wasJudgement: true,
    score,
  };
}

/**
 * Should this turn be RETRIED on cloud after the local attempt went wrong?
 *
 * The decision above is made before the turn, from a guess about its shape.
 * When the guess is wrong the whole interaction is lost, which is why the
 * escalation has to survive contact: a local turn that stalls, produces no
 * output, or emits an unparseable tool call is exactly the case hybrid exists
 * to rescue.
 *
 * Deliberately NOT triggered by a merely short answer — brevity is not failure,
 * and re-running every terse reply on cloud would spend the user's credit on
 * turns that already succeeded.
 */
export function shouldEscalateAfterLocal(outcome: {
  aiProvider: string;
  cloudConfigured: boolean;
  /** The local attempt hit its first-token deadline. */
  ttfTimedOut?: boolean;
  /** The local attempt produced nothing usable at all. */
  emptyResponse?: boolean;
  /** The model emitted a tool call that could not be parsed, more than once. */
  repeatedToolParseFailure?: boolean;
  /** This turn has already been escalated — never loop. */
  alreadyEscalated?: boolean;
}): { escalate: boolean; reason: string } {
  if (outcome.alreadyEscalated) return { escalate: false, reason: 'already escalated once' };
  if (!outcome.cloudConfigured) return { escalate: false, reason: 'no cloud credentials' };
  // Local-only is a deliberate choice; a stall does not override it.
  if (outcome.aiProvider === 'ollama') return { escalate: false, reason: 'provider is local-only' };

  if (outcome.ttfTimedOut) return { escalate: true, reason: 'local model did not start in time' };
  if (outcome.emptyResponse) return { escalate: true, reason: 'local model produced nothing' };
  if (outcome.repeatedToolParseFailure) {
    return { escalate: true, reason: 'local model could not form a valid tool call' };
  }
  return { escalate: false, reason: 'local attempt succeeded' };
}
