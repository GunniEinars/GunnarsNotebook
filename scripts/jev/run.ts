/**
 * Jev qualification — the runner.
 *
 *   npx tsx scripts/jev/run.ts --baseline     deterministic Baseline A only (no key)
 *   npx tsx scripts/jev/run.ts --smoke        one real smoke call (TYPESAFE_API_KEY)
 *   npx tsx scripts/jev/run.ts --all          full benchmark + report data (TYPESAFE_API_KEY)
 *   npx tsx scripts/jev/run.ts --canonical    also ask Jev on the canonical control cases
 *   npx tsx scripts/jev/run.ts --dry-run      harness plumbing only, fake provider, never a result
 *
 * Output: `scripts/jev/results/latest.json` (raw, committable — synthetic corpus,
 * no credentials) and `scripts/jev/results/latest.md` (the data appendix the
 * decision report is written from).
 *
 * Live provider calls are NOT part of the vitest suite and never run in CI.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CORPUS, type BenchCase } from './corpus';
import { PROJECTS, entityCandidatesFor } from './context';
import { runBaseline, resolveReferencesInFixture, type BaselineRow } from './baseline';
import {
  JEV_MODEL_ALIAS,
  askJev,
  hasJevKey,
  listJevModels,
  type JevOutcome,
  type JevSuccess,
} from './adapter';
import {
  associationQuestion,
  dateFirmnessQuestion,
  entityNarrowingQuestion,
  needsGeminiQuestion,
  relevanceQuestion,
  rfiAnswerQuestion,
  type Question,
} from './decisions';
import { analyze, type CaseRun, type Analysis } from './analyze';

const RESULTS_DIR = join(process.cwd(), 'scripts', 'jev', 'results');
const RESULTS_JSON = join(RESULTS_DIR, 'latest.json');
const RESULTS_MD = join(RESULTS_DIR, 'latest.md');
/** A dry run must never be mistakable for a measurement. */
const DRY_RUN_JSON = join(RESULTS_DIR, 'dry-run.json');
const DRY_RUN_MD = join(RESULTS_DIR, 'dry-run.md');

type Mode = 'baseline' | 'smoke' | 'all' | 'canonical' | 'dry-run';

function parseMode(argv: string[]): Mode {
  if (argv.includes('--smoke')) return 'smoke';
  if (argv.includes('--all')) return 'all';
  if (argv.includes('--canonical')) return 'canonical';
  if (argv.includes('--dry-run')) return 'dry-run';
  return 'baseline';
}

function log(line = ''): void {
  process.stdout.write(`${line}\n`);
}

/**
 * The bounded `state` a case is evaluated with: the communication, who sent it,
 * which projects already correspond with the sender, any confirmed thread link,
 * and any register reference production resolved against real rows. Never the
 * database, never the whole mailbox.
 */
function buildState(c: BenchCase, baseline?: BaselineRow): string {
  const memberships = PROJECTS.filter((p) =>
    p.knownContacts.some((e) => e.toLowerCase() === c.senderEmail.toLowerCase()),
  );
  const resolved = baseline?.entityProjects ?? [
    ...resolveReferencesInFixture(`${c.subject}\n${c.body}`),
    ...(c.entityProjects ?? []),
  ];
  const threadProject = c.threadProjectId ? PROJECTS.find((p) => p.id === c.threadProjectId) : null;

  const lines: string[] = [
    `FROM: ${c.senderName} <${c.senderEmail}>`,
    `SUBJECT: ${c.subject}`,
    `SENDER ALREADY CORRESPONDS ON: ${
      memberships.length ? memberships.map((p) => `${p.name} (${p.id})`).join('; ') : 'no candidate project'
    }`,
    `THREAD: ${
      threadProject ? `already linked to ${threadProject.name} (${threadProject.id})` : 'no confirmed thread link'
    }`,
  ];
  if (resolved.length > 0) {
    lines.push(
      `REGISTER REFERENCES RESOLVED FOR THIS MESSAGE: ${resolved
        .map((r) => `${r.reference} exists on ${r.projectName} (${r.projectId})`)
        .join('; ')}`,
    );
  }
  const entityProject = c.expect.entityProjectId
    ? PROJECTS.find((p) => p.id === c.expect.entityProjectId)
    : null;
  if (entityProject) {
    lines.push(`PROJECT UNDER CONSIDERATION: ${entityProject.name} (${entityProject.id})`);
  }
  lines.push('', 'BODY:', c.body);
  return lines.join('\n');
}

function buildQuestions(c: BenchCase): Record<string, Question> {
  const questions: Record<string, Question> = {};
  for (const decision of c.questions) {
    switch (decision) {
      case 'communication.project_association':
        questions[decision] = associationQuestion(PROJECTS, '');
        break;
      case 'communication.project_relevance':
        questions[decision] = relevanceQuestion();
        break;
      case 'communication.needs_gemini':
        questions[decision] = needsGeminiQuestion();
        break;
      case 'communication.entity_narrowing':
        questions[decision] = entityNarrowingQuestion(
          entityCandidatesFor(c.expect.entityProjectId ?? 'p-menning'),
          c.expect.entityProjectId
            ? `The project is ${PROJECTS.find((p) => p.id === c.expect.entityProjectId)?.name}.`
            : '',
        );
        break;
      case 'communication.rfi_answer_screen':
        questions[decision] = rfiAnswerQuestion();
        break;
      case 'communication.date_firmness':
        questions[decision] = dateFirmnessQuestion();
        break;
    }
  }
  return questions;
}

// ── Reporting ────────────────────────────────────────────────────────────────

function mdTable(headers: string[], rows: Array<Array<string | number>>): string {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.map((v) => String(v)).join(' | ')} |`).join('\n');
  return `${head}\n${sep}\n${body}`;
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function renderDataMarkdown(
  baseline: BaselineRow[],
  analysis: Analysis | null,
  meta: Record<string, unknown>,
): string {
  const lines: string[] = [];
  lines.push('# Jev benchmark — data appendix');
  lines.push('');
  lines.push('> Generated by `npx tsx scripts/jev/run.ts`. Raw numbers only; the decision lives in');
  lines.push('> `ATLAS_JEV_DECISION_BENCHMARK.md`. The corpus is synthetic and committable.');
  lines.push('');
  lines.push('## Run metadata');
  lines.push('');
  for (const [k, v] of Object.entries(meta)) {
    lines.push(`- **${k}**: ${typeof v === 'number' ? v.toFixed(4) : String(v)}`);
  }
  lines.push('');

  lines.push('## Baseline A — deterministic production engine');
  lines.push('');
  const canonical = baseline.filter((r) => r.canonical);
  const unresolved = baseline.filter((r) => !r.canonical && r.state === 'unresolved');
  const ambiguous = baseline.filter((r) => r.state === 'ambiguous');
  lines.push(
    `${canonical.length} of ${baseline.length} cases are resolved deterministically (canonical: project number, name, ` +
      `thread, exact reference or abbreviation). ${unresolved.length} are unresolved and ${ambiguous.length} are ambiguous; ` +
      'those are the cases a bounded decision layer could act on.',
  );
  lines.push('');
  lines.push(
    mdTable(
      ['case', 'state', 'project', 'source'],
      baseline.map((r) => [r.caseId, r.state, r.projectId ?? '—', r.source]),
    ),
  );
  lines.push('');

  if (analysis) {
    lines.push('## Jev results');
    lines.push('');
    lines.push('### Project association');
    lines.push('');
    lines.push(
      mdTable(
        ['metric', 'value'],
        [
          ['cases asked', analysis.association.scores.length],
          ['correct rescues (deterministic was unresolved)', analysis.association.rescued],
          ['refusal cases (truth unresolved/ambiguous/none)', analysis.association.refusalGroup],
          ['correct refusals', analysis.association.correctRefusals],
          ['WRONG PROJECT assignments', analysis.association.wrongProject],
          ['missed (safe: stayed unresolved)', analysis.association.missed],
        ],
      ),
    );
    lines.push('');
    lines.push(
      mdTable(
        ['confidence >=', 'n accepted', 'precision', 'coverage'],
        analysis.association.sweep.map((p) => [p.confidence, p.n, pct(p.precision), pct(p.coverage)]),
      ),
    );
    lines.push('');

    lines.push('### Relevance (project evidence)');
    lines.push('');
    lines.push(
      mdTable(
        ['probability >=', 'n accepted', 'precision', 'coverage'],
        analysis.relevance.sweep.map((p) => [p.confidence, p.n, pct(p.precision), pct(p.coverage)]),
      ),
    );
    lines.push('');

    lines.push('### Gemini gating');
    lines.push('');
    lines.push(
      mdTable(
        ['metric', 'value'],
        [
          ['useful analyses (ground truth)', analysis.gating.usefulTotal],
          ['useful retained at 0.5', analysis.gating.usefulRetained],
          ['useful suppressed at 0.5', analysis.gating.usefulSuppressed],
          ['unnecessary calls (ground truth)', analysis.gating.unnecessaryTotal],
          ['unnecessary avoided at 0.5', analysis.gating.unnecessaryAvoided],
        ],
      ),
    );
    lines.push('');
    lines.push(
      mdTable(
        ['probability >=', 'n accepted', 'precision', 'coverage'],
        analysis.gating.sweep.map((p) => [p.confidence, p.n, pct(p.precision), pct(p.coverage)]),
      ),
    );
    lines.push('');

    lines.push('### Entity narrowing / RFI answer / date firmness');
    lines.push('');
    lines.push(
      mdTable(
        ['family', 'correct', 'none', 'ambiguous', 'wrong'],
        [
          ['entity', analysis.entity.correct, analysis.entity.correctNone, analysis.entity.correctAmbiguous, analysis.entity.wrong],
        ],
      ),
    );
    lines.push('');
    lines.push(
      mdTable(
        ['metric', 'value'],
        [
          ['RFI answer precision', analysis.rfi.answerPrecision === null ? '—' : pct(analysis.rfi.answerPrecision)],
          ['RFI answer recall', analysis.rfi.answerRecall === null ? '—' : pct(analysis.rfi.answerRecall)],
          ['false answers', analysis.rfi.falseAnswers],
          ['understated (answer → partial)', analysis.rfi.falsePartials],
        ],
      ),
    );
    lines.push('');
    lines.push(
      mdTable(
        ['expected ↓ / answered →', ...Object.keys(analysis.date.confusion).length ? ['confirmed', 'tentative', 'absent', '<none>'] : []],
        Object.entries(analysis.date.confusion).map(([expected, row]) => [
          expected,
          row.confirmed ?? 0,
          row.tentative ?? 0,
          row.absent ?? 0,
          row['<none>'] ?? 0,
        ]),
      ),
    );
    lines.push('');

    lines.push('### Calibration (confidence vs correctness)');
    lines.push('');
    lines.push(
      mdTable(
        ['family', 'bucket', 'n', 'correct', 'accuracy'],
        analysis.calibration.map((c) => [c.family, c.bucket, c.n, c.correct, pct(c.accuracy)]),
      ),
    );
    lines.push('');

    lines.push('### Latency, usage, cost');
    lines.push('');
    lines.push(
      mdTable(
        ['metric', 'value'],
        [
          ['calls', analysis.latency.n],
          ['median latency', `${analysis.latency.medianMs} ms`],
          ['p95 latency', `${analysis.latency.p95Ms} ms`],
          ['max latency', `${analysis.latency.maxMs} ms`],
          ['input tokens', analysis.usage.inputTokens],
          ['output tokens', analysis.usage.outputTokens],
          ['total cost', `$${analysis.usage.costUsd.toFixed(6)}`],
          ['mean cost / call', `$${analysis.usage.meanCostUsd.toFixed(6)}`],
        ],
      ),
    );
    lines.push('');
    if (analysis.failures.length) {
      lines.push('### Failures');
      lines.push('');
      lines.push(mdTable(['case', 'kind', 'message'], analysis.failures.map((f) => [f.caseId, f.kind, f.message])));
      lines.push('');
    }
    lines.push('### Per-case outcomes');
    lines.push('');
    lines.push(
      mdTable(
        ['case', 'lang', 'questions', 'association', 'choice', 'confidence'],
        analysis.association.scores.map((s) => [
          s.caseId,
          CORPUS.find((c) => c.id === s.caseId)?.language ?? '',
          analysis.gating.scores.find((g) => g.caseId === s.caseId) ? 'assoc+gate' : 'assoc',
          s.outcome,
          s.choice ?? '—',
          s.confidence === null ? '—' : s.confidence.toFixed(2),
        ]),
      ),
    );
    lines.push('');
  }

  return lines.join('\n');
}

// ── Dry-run provider (plumbing only) ─────────────────────────────────────────

function dryRunOutcome(questions: Record<string, Question>): JevSuccess {
  const answers: JevSuccess['answers'] = {};
  for (const [id, q] of Object.entries(questions)) {
    if (q.type === 'noul') answers[id] = { type: 'noul', noul: 0.5 };
    else {
      const first = Object.keys(q.criteria)[0];
      answers[id] = {
        type: 'choice',
        choice: first,
        confidence: 0.5,
        probabilities: Object.fromEntries(Object.keys(q.criteria).map((k) => [k, k === first ? 0.5 : 0.5 / (Object.keys(q.criteria).length - 1)])),
      };
    }
  }
  return {
    ok: true,
    model: 'dry-run',
    answers,
    usage: { input_tokens: 0, output_tokens: 0 },
    latencyMs: 0,
    costUsd: 0,
    attempts: 1,
  };
}

// ── Smoke test (B6) ──────────────────────────────────────────────────────────

async function runSmoke(): Promise<number> {
  log('Jev smoke test — one real call, synthetic construction communication.');
  const models = await listJevModels();
  if (models.ok) log(`Account can reach: ${models.models.join(', ') || '<none listed>'}`);
  else log(`Model listing failed: ${models.message}`);

  const state = [
    'CANDIDATE PROJECTS:',
    '- p-menning: Menningarhús í Skagafirði (project no. 25150001)',
    '- p-austurvoll: Menningarhús við Austurvöll (project no. 25159999)',
    '',
    'COMMUNICATION (from Sigurður Orri Steinþórsson <sigurdur@arkis.is>):',
    '"Við ræddum þetta við burðarþolshönnuðinn.',
    'Það væri öruggast að bíða með gröft fram á föstudag.',
    'Svar við fyrirspurninni liggur nú fyrir."',
  ].join('\n');

  const questions: Record<string, Question> = {
    project: {
      type: 'choice',
      instructions:
        'Which candidate project is this communication about? Choose "ambiguous" when both candidates are equally supported, "unresolved" when nothing identifies one, "none" when it is not project mail.',
      criteria: {
        'p-menning': 'Menningarhús í Skagafirði (project no. 25150001)',
        'p-austurvoll': 'Menningarhús við Austurvöll (project no. 25159999)',
        ambiguous: 'Both candidates are equally supported',
        unresolved: 'Project work, but nothing identifies the project',
        none: 'Not project mail',
      },
    },
    actionable_change: {
      type: 'noul',
      instructions: 'Does this communication contain a change a PM would record on the project (a date, a decision, an action, a risk)?',
    },
    likely_rfi_answer: {
      type: 'noul',
      instructions: 'Does this communication state that an answer to an outstanding request for information (RFI) now exists?',
    },
    needs_deeper_reasoning: {
      type: 'noul',
      instructions: 'Does understanding the consequence of this communication require a deeper reasoning pass (schedule, cost, or dependency impact)?',
    },
  };

  const outcome = await askJev(state, questions);
  if (!outcome.ok) {
    log(`SMOKE FAILED [${outcome.kind}] ${outcome.message}`);
    return 1;
  }
  log(`model: ${outcome.model}`);
  log(`latency: ${outcome.latencyMs} ms (attempts: ${outcome.attempts})`);
  log(`usage: ${outcome.usage.input_tokens} in / ${outcome.usage.output_tokens} out`);
  log(`cost: $${outcome.costUsd.toFixed(6)}`);
  for (const [id, answer] of Object.entries(outcome.answers)) {
    if (answer.type === 'noul') log(`  ${id}: noul=${answer.noul}`);
    else if (answer.type === 'choice') log(`  ${id}: ${answer.choice} (confidence ${answer.confidence.toFixed(3)}) ${JSON.stringify(answer.probabilities)}`);
    else log(`  ${id}: score=${answer.score} (confidence ${answer.confidence.toFixed(3)})`);
  }
  return 0;
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const mode = parseMode(process.argv.slice(2));
  const baseline = runBaseline(CORPUS);
  const baselineById = new Map(baseline.map((r) => [r.caseId, r]));

  log(`Corpus: ${CORPUS.length} cases (${CORPUS.filter((c) => c.language === 'is').length} Icelandic, ${
    CORPUS.filter((c) => c.language === 'en').length
  } English, ${CORPUS.filter((c) => c.language === 'mixed').length} mixed)`);

  if (mode === 'smoke') {
    process.exitCode = await runSmoke();
    return;
  }

  if (mode === 'baseline') {
    const canonical = baseline.filter((r) => r.canonical);
    const unresolved = baseline.filter((r) => !r.canonical && r.state === 'unresolved');
    const ambiguous = baseline.filter((r) => r.state === 'ambiguous');
    log(`Baseline A: ${canonical.length} canonical (deterministic resolves), ${unresolved.length} unresolved, ${ambiguous.length} ambiguous`);
    const wrong = baseline.filter((r) => r.verdict === 'wrong_project');
    const miss = baseline.filter((r) => r.verdict === 'miss');
    log(`Baseline A correctness: wrong_project=${wrong.length}, miss=${miss.length}`);
    for (const row of [...wrong, ...miss]) {
      log(`  ${row.caseId}: state=${row.state} project=${row.projectId ?? '—'} source=${row.source} — ${row.evidence}`);
    }
    log('');
    log('Cases that stay unresolved (the Jev opportunity, and correct refusals):');
    for (const c of CORPUS) {
      const row = baselineById.get(c.id)!;
      if (c.expect.association === 'trusted' && !row.canonical) {
        log(`  RESCUE  ${c.id} [${c.language}] expected=${c.expect.projectId} deterministic=${row.state}/${row.source}`);
      } else if (!row.canonical && c.expect.association !== 'trusted') {
        log(`  REFUSE  ${c.id} [${c.language}] truth=${c.expect.association} deterministic=${row.state}/${row.source}`);
      }
    }
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(
      RESULTS_JSON,
      JSON.stringify({ generatedAt: new Date().toISOString(), mode, corpusSize: CORPUS.length, baseline }, null, 2),
    );
    writeFileSync(
      RESULTS_MD,
      renderDataMarkdown(baseline, null, {
        mode,
        generatedAt: new Date().toISOString(),
        corpusSize: CORPUS.length,
      }),
    );
    log('');
    log(`Wrote ${RESULTS_JSON} and ${RESULTS_MD}`);
    return;
  }

  // ── Provider-backed modes ──────────────────────────────────────────────────
  const isDryRun = mode === 'dry-run';
  if (!isDryRun && !hasJevKey()) {
    log('');
    log('TYPESAFE_API_KEY is not configured in this environment.');
    log('The harness, corpus and baseline are ready; the first live call needs the key.');
    process.exitCode = 2;
    return;
  }

  const includeCanonical = mode === 'canonical';
  const cases = CORPUS.filter((c) => {
    const row = baselineById.get(c.id)!;
    if (c.questions.includes('communication.project_association') && row.canonical) {
      return includeCanonical;
    }
    return true;
  });

  log(`Asking Jev ${isDryRun ? '(dry run)' : ''}: ${cases.length} cases, one request each...`);
  const runs: CaseRun[] = [];
  let index = 0;
  for (const c of cases) {
    index += 1;
    const questions = buildQuestions(c);
    const state = buildState(c, baselineById.get(c.id));
    const outcome: JevOutcome = isDryRun ? dryRunOutcome(questions) : await askJev(state, questions);
    runs.push({
      caseId: c.id,
      language: c.language,
      questions: c.questions,
      baseline: (() => {
        const row = baselineById.get(c.id)!;
        return { state: row.state, projectId: row.projectId, source: row.source, canonical: row.canonical, verdict: row.verdict };
      })(),
      outcome,
      state,
    });
    const marker = outcome.ok ? '' : ` FAILED(${outcome.kind})`;
    log(`  [${index}/${cases.length}] ${c.id}${marker}`);
  }

  const analysis = analyze(cases, runs);
  const models = isDryRun ? 'dry-run' : await listJevModels();
  const meta = {
    mode,
    generatedAt: new Date().toISOString(),
    modelAlias: JEV_MODEL_ALIAS,
    modelAnswered: runs.find((r) => r.outcome.ok)?.outcome.model ?? '<none>',
    accountModels: models.ok ? models.models.join(', ') : models.message ?? '',
    corpusSize: CORPUS.length,
    casesAsked: cases.length,
  };

  mkdirSync(RESULTS_DIR, { recursive: true });
  const jsonPath = isDryRun ? DRY_RUN_JSON : RESULTS_JSON;
  const mdPath = isDryRun ? DRY_RUN_MD : RESULTS_MD;
  writeFileSync(jsonPath, JSON.stringify({ meta, baseline, runs, analysis }, null, 2));
  writeFileSync(mdPath, renderDataMarkdown(baseline, analysis, meta));

  log('');
  log('=== Association ===');
  log(`rescued: ${analysis.association.rescued}   correct refusals: ${analysis.association.correctRefusals}/${analysis.association.refusalGroup}   WRONG PROJECT: ${analysis.association.wrongProject}   missed: ${analysis.association.missed}`);
  log('=== Gating ===');
  log(`useful retained: ${analysis.gating.usefulRetained}/${analysis.gating.usefulTotal}   useful suppressed: ${analysis.gating.usefulSuppressed}   unnecessary avoided: ${analysis.gating.unnecessaryAvoided}/${analysis.gating.unnecessaryTotal}`);
  log('=== Entity / RFI ===');
  log(`entity correct: ${analysis.entity.correct}/${analysis.entity.scores.length}, wrong: ${analysis.entity.wrong}   RFI answer precision: ${analysis.rfi.answerPrecision === null ? '—' : pct(analysis.rfi.answerPrecision)}, false answers: ${analysis.rfi.falseAnswers}`);
  log('=== Latency / cost ===');
  log(`median: ${analysis.latency.medianMs} ms   p95: ${analysis.latency.p95Ms} ms   total cost: $${analysis.usage.costUsd.toFixed(6)}   mean: $${analysis.usage.meanCostUsd.toFixed(6)}`);
  log(`failures: ${analysis.failures.length}`);
  log('');
  log(`Wrote ${jsonPath} and ${mdPath}`);
}

void main();
