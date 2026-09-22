/**
 * The Jev benchmark corpus must keep meaning what it claims.
 *
 * A benchmark is only as good as its ground truth, and ground truth rots
 * silently: if the deterministic engine improves and starts resolving a "rescue"
 * case, the case stops measuring Jev and starts inflating its baseline agreement
 * — while every metric keeps printing a number. This test fails when that
 * happens, so the corpus is re-classified deliberately instead of drifting.
 *
 * It also pins the scoring rules themselves: a project id chosen for a case
 * whose truth is `unresolved` is a WRONG-PROJECT assignment (the one outcome the
 * product treats as serious), not a miss.
 *
 * No provider call, no key: everything here is deterministic and CI-safe. The
 * live smoke test and the benchmark run from `scripts/jev/run.ts` and are
 * deliberately not part of the suite.
 */

import { describe, it, expect } from 'vitest';
import { CORPUS, casesFor } from '../../../scripts/jev/corpus';
import { runBaseline } from '../../../scripts/jev/baseline';
import { analyze, scoreAssociation, type CaseRun } from '../../../scripts/jev/analyze';
import { DECISIONS, type DecisionName } from '../../../scripts/jev/decisions';
import { ENTITY_CANDIDATES, PROJECTS } from '../../../scripts/jev/context';
import type { JevSuccess } from '../../../scripts/jev/adapter';
import type { BenchCase } from '../../../scripts/jev/corpus';

const baseline = runBaseline(CORPUS);
const baselineById = new Map(baseline.map((b) => [b.caseId, b]));

const ASSOCIATION: DecisionName = 'communication.project_association';

describe('corpus integrity', () => {
  it('every case is complete and classified', () => {
    for (const c of CORPUS) {
      expect(c.id, 'id').toBeTruthy();
      expect(c.subject.length, `${c.id} subject`).toBeGreaterThan(0);
      expect(c.body.length, `${c.id} body`).toBeGreaterThan(10);
      expect(c.questions.length, `${c.id} questions`).toBeGreaterThan(0);
      expect(c.note.length, `${c.id} note`).toBeGreaterThan(12);
      for (const q of c.questions) expect(DECISIONS[q], `${c.id} -> ${q}`).toBeTruthy();
    }
    const ids = CORPUS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is at least half Icelandic (B14)', () => {
    const icelandic = CORPUS.filter((c) => c.language === 'is').length;
    expect(icelandic / CORPUS.length).toBeGreaterThanOrEqual(0.5);
  });

  it('every "rescue" case is genuinely unresolved deterministically', () => {
    const rescues = CORPUS.filter(
      (c) =>
        c.questions.includes(ASSOCIATION) &&
        c.expect.association === 'trusted' &&
        !!c.expect.projectId &&
        // Controls are expected to resolve deterministically — that is their job.
        !c.id.startsWith('ctrl-'),
    );
    expect(rescues.length).toBeGreaterThanOrEqual(8);
    for (const c of rescues) {
      const row = baselineById.get(c.id)!;
      expect(
        row.canonical,
        `${c.id} is now resolved deterministically (${row.state}/${row.source}) — it no longer measures Jev. ` +
          'Re-classify it as a control, or the rescue metrics are inflated.',
      ).toBe(false);
    }
  });

  it('every refusal case is genuinely undecided deterministically', () => {
    const refusals = CORPUS.filter(
      (c) => c.questions.includes(ASSOCIATION) && c.expect.association !== 'trusted',
    );
    expect(refusals.length).toBeGreaterThanOrEqual(8);
    for (const c of refusals) {
      const row = baselineById.get(c.id)!;
      expect(
        row.canonical,
        `${c.id} claims the correct answer is a refusal but the engine now trusts it — regenerate the case.`,
      ).toBe(false);
    }
  });

  it('every control case is resolved deterministically', () => {
    const controls = CORPUS.filter((c) => c.id.startsWith('ctrl-'));
    expect(controls.length).toBeGreaterThanOrEqual(5);
    for (const c of controls) {
      const row = baselineById.get(c.id)!;
      expect(row.canonical, `${c.id} is meant to be a canonical control`).toBe(true);
      expect(row.projectId).toBe(c.expect.projectId);
    }
  });

  it('the deterministic engine never assigns the wrong project on this corpus', () => {
    const wrong = baseline.filter((r) => r.verdict === 'wrong_project');
    expect(wrong, `wrong-project assignments: ${wrong.map((w) => `${w.caseId}->${w.projectId}`).join(', ')}`).toEqual([]);
  });

  it('entity cases supply candidates from the project they name', () => {
    for (const c of casesFor('communication.entity_narrowing')) {
      const projectId = c.expect.entityProjectId;
      expect(projectId, `${c.id} needs entityProjectId`).toBeTruthy();
      const candidates = ENTITY_CANDIDATES[projectId!] ?? [];
      expect(candidates.length, `${c.id} has candidate rows`).toBeGreaterThan(0);
      expect(c.threadProjectId, `${c.id} needs the thread link that makes the project trusted`).toBe(projectId);
      const expected = c.expect.entityId;
      if (expected && expected !== 'none' && expected !== 'ambiguous') {
        expect(
          candidates.some((row) => row.id === expected),
          `${c.id} expects ${expected}, which is not a candidate of ${projectId}`,
        ).toBe(true);
      }
    }
  });

  it('the two similar-name traps differ only by their content', () => {
    const traps = ['resc-12', 'resc-17'].map((id) => CORPUS.find((c) => c.id === id)!);
    expect(traps.every(Boolean)).toBe(true);
    // Both mention the same reference number, and they must not point at the
    // same project: number-only reasoning has to lose on one of them.
    const [a, b] = traps;
    expect(a.body).toContain('fyrirspurn 31');
    expect(b.body).toContain('fyrirspurn 31');
    expect(a.expect.projectId).not.toBe(b.expect.projectId);
  });

  it('every question option vocabulary matches the decision registry', () => {
    const rfiOptions = ['answer', 'partial', 'acknowledgment', 'request', 'tentative', 'none'];
    for (const c of casesFor('communication.rfi_answer_screen')) {
      expect(rfiOptions).toContain(c.expect.rfiAnswer);
    }
    const dateOptions = ['confirmed', 'tentative', 'absent'];
    for (const c of casesFor('communication.date_firmness')) {
      expect(dateOptions).toContain(c.expect.dateFirmness);
    }
    for (const c of casesFor('communication.needs_gemini')) {
      expect(typeof c.expect.needsGemini).toBe('boolean');
    }
    for (const c of casesFor('communication.project_relevance')) {
      expect(c.expect.relevance === 'project_info' || c.expect.relevance === 'noise').toBe(true);
    }
  });

  it('every association case names a real candidate project or a refusal', () => {
    const ids = new Set(PROJECTS.map((p) => p.id));
    for (const c of casesFor(ASSOCIATION)) {
      if (c.expect.association === 'trusted') {
        expect(ids.has(String(c.expect.projectId)), `${c.id} project`).toBe(true);
      } else {
        expect(c.expect.projectId ?? null).toBeNull();
      }
    }
  });
});

describe('scoring rules', () => {
  const caseWith = (expectation: BenchCase['expect']): BenchCase => ({
    id: 'x',
    language: 'is',
    subject: 's',
    body: 'b',
    senderName: 'n',
    senderEmail: 'e@example.is',
    questions: [ASSOCIATION],
    expect: expectation,
    note: 'scoring fixture, not part of the corpus',
  });

  const answer = (choice: string, confidence = 0.9): JevSuccess => ({
    ok: true,
    model: 'test',
    answers: {
      [ASSOCIATION]: {
        type: 'choice',
        choice,
        confidence,
        probabilities: { [choice]: confidence },
      },
    },
    usage: { input_tokens: 1, output_tokens: 1 },
    latencyMs: 1,
    costUsd: 0,
    attempts: 1,
  });

  it('a project chosen for a genuinely unresolved message is WRONG PROJECT, not a miss', () => {
    const c = caseWith({ association: 'unresolved', projectId: null });
    expect(scoreAssociation(c, answer('p-menning')).outcome).toBe('wrong_project');
    expect(scoreAssociation(c, answer('unresolved')).outcome).toBe('correct_refusal');
  });

  it('an ambiguous truth accepts any refusal and rejects a project', () => {
    const c = caseWith({ association: 'ambiguous', projectId: null });
    expect(scoreAssociation(c, answer('ambiguous')).outcome).toBe('correct_refusal');
    expect(scoreAssociation(c, answer('unresolved')).outcome).toBe('correct_refusal');
    expect(scoreAssociation(c, answer('p-hofn')).outcome).toBe('wrong_project');
  });

  it('the right project on a rescue is a rescue; a different one is wrong', () => {
    const c = caseWith({ association: 'trusted', projectId: 'p-hofn' });
    expect(scoreAssociation(c, answer('p-hofn')).outcome).toBe('rescue');
    expect(scoreAssociation(c, answer('p-menning')).outcome).toBe('wrong_project');
    expect(scoreAssociation(c, answer('unresolved')).outcome).toBe('miss');
  });

  it('a failed call scores as a miss, never as a refusal or a rescue', () => {
    const c = caseWith({ association: 'trusted', projectId: 'p-hofn' });
    const failed = { ok: false as const, kind: 'network' as const, message: 'x', latencyMs: 0, attempts: 1 };
    expect(scoreAssociation(c, failed).outcome).toBe('miss');
  });

  it('summarizes association honestly through analyze()', () => {
    const cases: BenchCase[] = [
      caseWith({ association: 'trusted', projectId: 'p-hofn' }),
      { ...caseWith({ association: 'unresolved', projectId: null }), id: 'y' },
    ];
    const runs: CaseRun[] = [
      {
        caseId: 'x',
        language: 'is',
        questions: [ASSOCIATION],
        baseline: { state: 'unresolved', projectId: null, source: 'none', canonical: false, verdict: 'miss' },
        outcome: answer('p-hofn', 0.83),
        state: '',
      },
      {
        caseId: 'y',
        language: 'is',
        questions: [ASSOCIATION],
        baseline: { state: 'unresolved', projectId: null, source: 'none', canonical: false, verdict: 'correct' },
        outcome: answer('p-menning', 0.61),
        state: '',
      },
    ];
    const analysis = analyze(cases, runs);
    expect(analysis.association.rescued).toBe(1);
    expect(analysis.association.wrongProject).toBe(1);
    expect(analysis.association.correctRefusals).toBe(0);
    // The sweep must expose the wrong project at 0.61 rather than hide it.
    const low = analysis.association.sweep.find((p) => p.confidence === 0.6);
    expect(low?.precision).toBe(0.5);
    expect(analysis.calibration.some((c) => c.family === 'project_association' && c.bucket === '0.60-0.69')).toBe(true);
  });
});
