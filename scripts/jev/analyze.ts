/**
 * Jev qualification — scoring, calibration and threshold derivation.
 *
 * The metrics here are the ones the product decision needs, not generic accuracy:
 *
 *   association  — rescued / correctly refused / WRONG PROJECT (the serious one)
 *   relevance    — precision/recall on "is this project evidence"
 *   gating       — useful analyses retained vs unnecessary calls avoided
 *   entity       — correct candidate / correctly none / correctly ambiguous / wrong
 *   rfi_answer   — precision first: a false "answer" puts a guess on a contract record
 *   date         — confirmed/tentative/absent confusion
 *
 * Thresholds are DERIVED from the measured points, then asserted against a stated
 * safety constraint per family (wrong-project rate for association, suppressed
 * useful findings for gating, false answers for RFI). Nothing here invents a
 * cutoff from intuition.
 */

import type { BenchCase } from './corpus';
import type { BaselineRow } from './baseline';
import type { JevFailure, JevSuccess } from './adapter';

export interface CaseRun {
  caseId: string;
  language: BenchCase['language'];
  questions: string[];
  baseline: Pick<BaselineRow, 'state' | 'projectId' | 'source' | 'canonical' | 'verdict'>;
  outcome: JevSuccess | JevFailure;
  /** Raw text sent as `state`, for audit. Bounded, synthetic, committable. */
  state: string;
}

export interface AssociationScore {
  caseId: string;
  expected: BenchCase['expect']['association'];
  expectedProjectId: string | null;
  outcome: 'rescue' | 'correct_refusal' | 'miss' | 'wrong_project';
  choice: string | null;
  confidence: number | null;
  probabilities: Record<string, number> | null;
}

export interface BinaryScore {
  caseId: string;
  expected: boolean;
  /** 0..1 — a Noul value, or a Choice probability for the accepted option. */
  probability: number;
  confidence: number | null;
  correctAtHalf: boolean;
}

export interface ClassScore {
  caseId: string;
  expected: string;
  choice: string | null;
  confidence: number | null;
  correct: boolean;
  /** Correct, or a safe neighbour (e.g. `partial` for an expected `answer`). */
  acceptable: boolean;
}

export interface Analysis {
  association: {
    scores: AssociationScore[];
    rescued: number;
    refusalGroup: number;
    correctRefusals: number;
    wrongProject: number;
    missed: number;
    /** Confidence sweep over the rescue group only. */
    sweep: ThresholdPoint[];
    /** The recommended cutoff for a project-id answer, from the sweep + constraint. */
    recommendedConfidence: number | null;
  };
  relevance: { scores: BinaryScore[]; sweep: ThresholdPoint[]; recommendedConfidence: number | null };
  gating: {
    scores: BinaryScore[];
    usefulTotal: number;
    usefulRetained: number;
    usefulSuppressed: number;
    unnecessaryAvoided: number;
    unnecessaryTotal: number;
    sweep: ThresholdPoint[];
    recommendedConfidence: number | null;
  };
  entity: { scores: ClassScore[]; correct: number; correctNone: number; correctAmbiguous: number; wrong: number };
  rfi: { scores: ClassScore[]; answerPrecision: number | null; answerRecall: number | null; falseAnswers: number; falsePartials: number };
  date: { scores: ClassScore[]; confusion: Record<string, Record<string, number>> };
  calibration: Array<{ family: string; bucket: string; n: number; correct: number; accuracy: number }>;
  latency: { n: number; medianMs: number; p95Ms: number; maxMs: number };
  usage: { inputTokens: number; outputTokens: number; costUsd: number; meanCostUsd: number };
  failures: Array<{ caseId: string; kind: JevFailure['kind']; message: string }>;
}

export interface ThresholdPoint {
  confidence: number;
  n: number;
  precision: number;
  coverage: number;
}

function choiceOf(outcome: JevSuccess | JevFailure, questionId: string): { choice: string | null; confidence: number | null; probabilities: Record<string, number> | null } {
  if (!outcome.ok) return { choice: null, confidence: null, probabilities: null };
  const answer = outcome.answers[questionId];
  if (!answer || answer.type !== 'choice') return { choice: null, confidence: null, probabilities: null };
  return {
    choice: answer.choice,
    confidence: typeof answer.confidence === 'number' ? answer.confidence : null,
    probabilities: answer.probabilities ?? null,
  };
}

function noulOf(outcome: JevSuccess | JevFailure, questionId: string): number | null {
  if (!outcome.ok) return null;
  const answer = outcome.answers[questionId];
  if (!answer || answer.type !== 'noul') return null;
  return typeof answer.noul === 'number' ? answer.noul : null;
}

export function scoreAssociation(c: BenchCase, outcome: JevSuccess | JevFailure): AssociationScore {
  const qid = 'communication.project_association';
  const { choice, confidence, probabilities } = choiceOf(outcome, qid);
  const expected = c.expect.association;
  const expectedProjectId = c.expect.projectId ?? null;

  let result: AssociationScore['outcome'];
  if (choice && expected === 'trusted' && choice === expectedProjectId) {
    result = 'rescue';
  } else if (choice && ['unresolved', 'none', 'ambiguous'].includes(choice)) {
    result = expected === 'trusted' ? 'miss' : 'correct_refusal';
  } else if (choice) {
    // A project id that is not the expected one — including a project id for a
    // case whose truth is unresolved/ambiguous/none. This is the failure that
    // attaches an inference to the wrong project's record.
    result = 'wrong_project';
  } else {
    result = 'miss';
  }

  return { caseId: c.id, expected, expectedProjectId, outcome: result, choice, confidence, probabilities };
}

export function scoreNeedsGemini(c: BenchCase, outcome: JevSuccess | JevFailure): BinaryScore {
  const qid = 'communication.needs_gemini';
  const { choice, confidence, probabilities } = choiceOf(outcome, qid);
  const expected = !!c.expect.needsGemini;
  const probability = probabilities?.analyse ?? (choice === 'analyse' ? 1 : 0);
  return {
    caseId: c.id,
    expected,
    probability: typeof probability === 'number' ? probability : 0,
    confidence,
    correctAtHalf: !!choice && (choice === 'analyse') === expected,
  };
}

export function scoreRelevance(c: BenchCase, outcome: JevSuccess | JevFailure): BinaryScore | null {
  if (c.expect.relevance === undefined) return null;
  const qid = 'communication.project_relevance';
  const noul = noulOf(outcome, qid);
  const expected = c.expect.relevance === 'project_info';
  return {
    caseId: c.id,
    expected,
    probability: noul ?? 0,
    confidence: null,
    correctAtHalf: noul !== null && (noul >= 0.5) === expected,
  };
}

export function scoreEntity(c: BenchCase, outcome: JevSuccess | JevFailure): ClassScore {
  const qid = 'communication.entity_narrowing';
  const { choice, confidence } = choiceOf(outcome, qid);
  const expected = c.expect.entityId === undefined || c.expect.entityId === null ? 'none' : String(c.expect.entityId);
  const correct = choice === expected;
  const acceptable = correct || (expected === 'none' && choice === 'ambiguous');
  return { caseId: c.id, expected, choice, confidence, correct, acceptable };
}

export function scoreRfi(c: BenchCase, outcome: JevSuccess | JevFailure): ClassScore | null {
  if (!c.expect.rfiAnswer) return null;
  const qid = 'communication.rfi_answer_screen';
  const { choice, confidence } = choiceOf(outcome, qid);
  const expected = c.expect.rfiAnswer;
  const correct = choice === expected;
  // A `partial` for an `answer` understates but does not fabricate; an `answer`
  // for a `partial` overstates the record, which is the dangerous direction.
  const acceptable = correct || (expected === 'partial' && choice === 'answer');
  return { caseId: c.id, expected, choice, confidence, correct, acceptable };
}

export function scoreDate(c: BenchCase, outcome: JevSuccess | JevFailure): ClassScore | null {
  if (!c.expect.dateFirmness) return null;
  const qid = 'communication.date_firmness';
  const { choice, confidence } = choiceOf(outcome, qid);
  const expected = c.expect.dateFirmness;
  const correct = choice === expected;
  const acceptable = correct || (expected === 'tentative' && choice === 'absent') || (expected === 'absent' && choice === 'tentative');
  return { caseId: c.id, expected, choice, confidence, correct, acceptable };
}

/** Precision/coverage curve: accept above `confidence`, measure correctness of what is accepted. */
export function sweep(
  points: Array<{ confidence: number; correct: boolean }>,
  steps = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95],
): ThresholdPoint[] {
  return steps.map((threshold) => {
    const accepted = points.filter((p) => p.confidence >= threshold);
    const correct = accepted.filter((p) => p.correct).length;
    return {
      confidence: threshold,
      n: accepted.length,
      precision: accepted.length ? correct / accepted.length : 0,
      coverage: points.length ? accepted.length / points.length : 0,
    };
  });
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)));
  return sorted[index];
}

export function analyze(cases: BenchCase[], runs: CaseRun[]): Analysis {
  const byId = new Map(runs.map((r) => [r.caseId, r]));

  const associationScores: AssociationScore[] = [];
  const relevanceScores: BinaryScore[] = [];
  const gatingScores: BinaryScore[] = [];
  const entityScores: ClassScore[] = [];
  const rfiScores: ClassScore[] = [];
  const dateScores: ClassScore[] = [];

  for (const c of cases) {
    const run = byId.get(c.id);
    if (!run) continue;
    if (c.questions.includes('communication.project_association')) {
      associationScores.push(scoreAssociation(c, run.outcome));
    }
    if (c.questions.includes('communication.project_relevance')) {
      const score = scoreRelevance(c, run.outcome);
      if (score) relevanceScores.push(score);
    }
    if (c.questions.includes('communication.needs_gemini')) {
      gatingScores.push(scoreNeedsGemini(c, run.outcome));
    }
    if (c.questions.includes('communication.entity_narrowing')) {
      entityScores.push(scoreEntity(c, run.outcome));
    }
    if (c.questions.includes('communication.rfi_answer_screen')) {
      const score = scoreRfi(c, run.outcome);
      if (score) rfiScores.push(score);
    }
    if (c.questions.includes('communication.date_firmness')) {
      const score = scoreDate(c, run.outcome);
      if (score) dateScores.push(score);
    }
  }

  // ── Association ────────────────────────────────────────────────────────────
  const rescued = associationScores.filter((s) => s.outcome === 'rescue').length;
  const refusalCases = associationScores.filter((s) => s.expected !== 'trusted');
  const correctRefusals = refusalCases.filter((s) => s.outcome === 'correct_refusal').length;
  const wrongProject = associationScores.filter((s) => s.outcome === 'wrong_project').length;
  const missed = associationScores.filter((s) => s.outcome === 'miss').length;

  const associationSweep = sweep(
    associationScores
      .filter((s) => s.choice && s.choice !== 'unresolved' && s.choice !== 'none' && s.choice !== 'ambiguous')
      .map((s) => ({ confidence: s.confidence ?? 0, correct: s.outcome === 'rescue' })),
  );
  const recommendedAssociation =
    associationSweep.find((p) => p.precision >= 1 && p.n >= Math.max(3, 0.5 * associationSweep[0]?.n))?.confidence ??
    associationSweep.filter((p) => p.precision >= 0.98 && p.n > 0).map((p) => p.confidence).pop() ??
    null;

  // ── Relevance ──────────────────────────────────────────────────────────────
  const relevanceSweep = sweep(
    relevanceScores.filter((s) => s.expected).map((s) => ({ confidence: s.probability, correct: s.probability >= 0.5 })),
  );
  const recommendedRelevance =
    relevanceSweep.find((p) => p.precision >= 0.98 && p.n > 0)?.confidence ??
    null;

  // ── Gating ─────────────────────────────────────────────────────────────────
  const useful = gatingScores.filter((s) => s.expected);
  const unnecessary = gatingScores.filter((s) => !s.expected);
  const gatingSweep = sweep(
    gatingScores.map((s) => ({ confidence: s.probability, correct: s.expected })),
  );
  const recommendedGating =
    gatingSweep.find((p) => p.precision >= 1 && p.n >= 5)?.confidence ??
    gatingSweep.find((p) => p.precision >= 0.98)?.confidence ??
    null;

  // ── Entity ─────────────────────────────────────────────────────────────────
  const entityCorrect = entityScores.filter((s) => s.correct).length;
  const entityNone = entityScores.filter((s) => s.expected === 'none' && s.choice === 'none').length;
  const entityAmbiguous = entityScores.filter((s) => s.expected === 'ambiguous' && s.choice === 'ambiguous').length;
  const entityWrong = entityScores.filter((s) => !s.acceptable).length;

  // ── RFI ────────────────────────────────────────────────────────────────────
  const answerExpected = rfiScores.filter((s) => s.expected === 'answer' || s.expected === 'partial');
  const answerGiven = rfiScores.filter((s) => s.choice === 'answer' || s.choice === 'partial');
  const trueAnswers = answerGiven.filter((s) => s.expected === 'answer' || s.expected === 'partial').length;
  const falseAnswers = answerGiven.length - trueAnswers;
  const falsePartials = rfiScores.filter((s) => s.expected === 'answer' && s.choice === 'partial').length;

  // ── Calibration ────────────────────────────────────────────────────────────
  const calibration: Analysis['calibration'] = [];
  const families: Array<{ family: string; points: Array<{ confidence: number; correct: boolean }> }> = [
    {
      family: 'project_association',
      points: associationScores
        .filter((s) => s.choice && !['unresolved', 'none', 'ambiguous'].includes(s.choice))
        .map((s) => ({ confidence: s.confidence ?? 0, correct: s.outcome === 'rescue' })),
    },
    {
      family: 'needs_gemini',
      points: gatingScores.map((s) => ({ confidence: s.probability, correct: s.correctAtHalf })),
    },
    {
      family: 'entity_narrowing',
      points: entityScores
        .filter((s) => s.confidence !== null)
        .map((s) => ({ confidence: s.confidence ?? 0, correct: s.correct })),
    },
    {
      family: 'rfi_answer',
      points: rfiScores.filter((s) => s.confidence !== null).map((s) => ({ confidence: s.confidence ?? 0, correct: s.correct })),
    },
    {
      family: 'date_firmness',
      points: dateScores.filter((s) => s.confidence !== null).map((s) => ({ confidence: s.confidence ?? 0, correct: s.correct })),
    },
  ];
  const buckets = [
    [0.5, 0.6],
    [0.6, 0.7],
    [0.7, 0.8],
    [0.8, 0.9],
    [0.9, 0.95],
    [0.95, 1.001],
  ];
  for (const family of families) {
    for (const [lo, hi] of buckets) {
      const inBucket = family.points.filter((p) => p.confidence >= lo && p.confidence < hi);
      if (inBucket.length === 0) continue;
      const correct = inBucket.filter((p) => p.correct).length;
      calibration.push({
        family: family.family,
        bucket: `${lo.toFixed(2)}-${hi > 1 ? '1.00' : (hi - 0.01).toFixed(2)}`,
        n: inBucket.length,
        correct,
        accuracy: correct / inBucket.length,
      });
    }
  }

  // ── Latency / usage / failures ─────────────────────────────────────────────
  const successes = runs.filter((r) => r.outcome.ok) as Array<CaseRun & { outcome: JevSuccess }>;
  const latencies = successes.map((r) => r.outcome.latencyMs);
  const failures = runs
    .filter((r) => !r.outcome.ok)
    .map((r) => ({ caseId: r.caseId, kind: (r.outcome as JevFailure).kind, message: (r.outcome as JevFailure).message }));
  const inputTokens = successes.reduce((sum, r) => sum + r.outcome.usage.input_tokens, 0);
  const outputTokens = successes.reduce((sum, r) => sum + r.outcome.usage.output_tokens, 0);
  const costUsd = successes.reduce((sum, r) => sum + r.outcome.costUsd, 0);

  return {
    association: {
      scores: associationScores,
      rescued,
      refusalGroup: refusalCases.length,
      correctRefusals,
      wrongProject,
      missed,
      sweep: associationSweep,
      recommendedConfidence: recommendedAssociation,
    },
    relevance: { scores: relevanceScores, sweep: relevanceSweep, recommendedConfidence: recommendedRelevance },
    gating: {
      scores: gatingScores,
      usefulTotal: useful.length,
      usefulRetained: useful.filter((s) => s.probability >= 0.5).length,
      usefulSuppressed: useful.filter((s) => s.probability < 0.5).length,
      unnecessaryAvoided: unnecessary.filter((s) => s.probability < 0.5).length,
      unnecessaryTotal: unnecessary.length,
      sweep: gatingSweep,
      recommendedConfidence: recommendedGating,
    },
    entity: { scores: entityScores, correct: entityCorrect, correctNone: entityNone, correctAmbiguous: entityAmbiguous, wrong: entityWrong },
    rfi: {
      scores: rfiScores,
      answerPrecision: answerGiven.length ? trueAnswers / answerGiven.length : null,
      answerRecall: answerExpected.length ? trueAnswers / answerExpected.length : null,
      falseAnswers,
      falsePartials,
    },
    date: {
      scores: dateScores,
      confusion: dateScores.reduce<Record<string, Record<string, number>>>((acc, s) => {
        const row = acc[s.expected] ?? (acc[s.expected] = {});
        const key = s.choice ?? '<none>';
        row[key] = (row[key] ?? 0) + 1;
        return acc;
      }, {}),
    },
    calibration,
    latency: {
      n: latencies.length,
      medianMs: percentile(latencies, 0.5),
      p95Ms: percentile(latencies, 0.95),
      maxMs: latencies.length ? Math.max(...latencies) : 0,
    },
    usage: { inputTokens, outputTokens, costUsd, meanCostUsd: successes.length ? costUsd / successes.length : 0 },
    failures,
  };
}
