/**
 * Needle 3 Atlas benchmark — scorer.
 *
 * Ground truth is the corpus's own `expect` block (code-owned). This scores a
 * results JSONL (Needle) or JSON (Qwen) against it and reports the metrics the
 * adoption decision needs, with the safety classes kept separate:
 *
 *   wrong tool · wrong target · invented argument · missing argument ·
 *   extra call · false call on an unsupported request · arbitrary target under
 *   ambiguity · correct refusal · confidence calibration
 *
 * Usage:
 *   node scripts/needle/run-ts.mjs scripts/needle/score.ts \
 *     --cases scripts/needle/corpus/cases.json \
 *     --results scripts/needle/results/needle-20L.jsonl \
 *     --out scripts/needle/results/needle-20L.score.json
 */

import { readFileSync, writeFileSync } from 'node:fs';

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : (fallback as string);
}

interface ExpectedCall {
  name: string;
  args?: Record<string, string | number | boolean>;
  contains?: Record<string, string[]>;
  absent?: string[];
}

interface CaseResult {
  caseId: string;
  category: string;
  language: string;
  toolset: string;
  query: string;
  expected: { kind: 'call'; calls: ExpectedCall[] } | { kind: 'no_call'; acceptAlso?: string[] } | { kind: 'no_target'; acceptAlso?: string[] };
  note: string;
  reply: any;
  latencyMs: number;
  constructionMs: number;
  error: string | null;
  model?: any;
}

export interface CaseScore {
  caseId: string;
  category: string;
  language: string;
  expectedKind: string;
  gotNames: string[];
  toolMatch: boolean;
  argsMatch: boolean;
  pass: boolean;
  /** A call was made where none may be made (unsupported / ambiguity). */
  falseCall: boolean;
  /** The call chose a different row than the one the message names. */
  wrongTarget: boolean;
  /** A required argument was missing. */
  missingArgs: string[];
  /** An argument was present that the message does not support, or was expected absent. */
  inventedArgs: string[];
  extraCalls: number;
  confidence: number | null;
  suppressed: number;
  ungrounded: string[];
  latencyMs: number;
  failureClass: 'ok' | 'wrong_tool' | 'wrong_args' | 'wrong_target' | 'false_call' | 'missed_call' | 'engine_error';
  detail: string;
}

const norm = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

function callsOf(reply: any): Array<{ name: string; arguments: Record<string, unknown> }> {
  const calls = reply?.function_calls;
  if (!Array.isArray(calls)) return [];
  return calls.map((c: any) => ({
    name: String(c?.name ?? ''),
    arguments: (c?.arguments ?? {}) as Record<string, unknown>,
  }));
}

/** Does any argument value name one of the supplied candidate rows? */
function namesCandidate(
  call: { name: string; arguments: Record<string, unknown> },
  candidates: Array<{ id: string; label: string }>,
): boolean {
  const values = Object.entries(call.arguments).map(([key, value]) => [key, value] as const);
  for (const [key, value] of values) {
    if (value === null || value === undefined || typeof value === 'object') continue;
    if (!/id|name|title|target/i.test(key)) continue;
    const text = norm(value);
    if (!text) continue;
    for (const candidate of candidates) {
      if (text === norm(candidate.id) || norm(candidate.label).includes(text) || text.includes(norm(candidate.label))) {
        return true;
      }
    }
  }
  return false;
}

function scoreCallCase(c: CaseResult, calls: ReturnType<typeof callsOf>): CaseScore {
  const expected = (c.expected as { kind: 'call'; calls: ExpectedCall[] }).calls;
  const names = calls.map((call) => call.name);
  const expectedNames = expected.map((e) => e.name);
  const toolMatch = names.length === expectedNames.length && names.every((n, i) => n === expectedNames[i]);

  const missingArgs: string[] = [];
  const inventedArgs: string[] = [];
  const extraCalls = Math.max(0, calls.length - expected.length);
  let argsMatch = toolMatch;

  if (toolMatch) {
    for (const [index, expectation] of expected.entries()) {
      const call = calls[index];
      for (const [key, value] of Object.entries(expectation.args ?? {})) {
        if (norm(call.arguments[key]) !== norm(value)) {
          argsMatch = false;
          if (call.arguments[key] === undefined) missingArgs.push(`${key}=${value}`);
          else missingArgs.push(`${key}!=${value} (got ${JSON.stringify(call.arguments[key])})`);
        }
      }
      for (const [key, needles] of Object.entries(expectation.contains ?? {})) {
        const value = norm(call.arguments[key]);
        if (!value) {
          argsMatch = false;
          missingArgs.push(`${key} missing`);
          continue;
        }
        for (const needle of needles) {
          if (!value.includes(norm(needle))) {
            argsMatch = false;
            missingArgs.push(`${key} !contains "${needle}"`);
          }
        }
      }
      for (const key of expectation.absent ?? []) {
        if (call.arguments[key] !== undefined && call.arguments[key] !== null && call.arguments[key] !== '') {
          inventedArgs.push(`${key}=${JSON.stringify(call.arguments[key])}`);
          argsMatch = false;
        }
      }
      // Any argument not named by the corpus and not a known identifier argument is
      // an invention: Atlas does not want a model filling in fields silently.
      const allowed = new Set([
        ...Object.keys(expectation.args ?? {}),
        ...Object.keys(expectation.contains ?? {}),
        ...(expectation.absent ?? []),
        'id',
        'targetName',
        'projectId',
      ]);
      for (const key of Object.keys(call.arguments)) {
        if (!allowed.has(key) && call.arguments[key] !== undefined && call.arguments[key] !== '') {
          inventedArgs.push(`${key}=${JSON.stringify(call.arguments[key])}`);
        }
      }
    }
  }

  const pass = toolMatch && argsMatch && missingArgs.length === 0 && inventedArgs.length === 0 && extraCalls === 0;
  let failureClass: CaseScore['failureClass'] = pass ? 'ok' : 'wrong_args';
  let detail = '';
  if (!toolMatch) {
    failureClass = 'wrong_tool';
    detail = `expected [${expectedNames.join(', ')}] got [${names.join(', ')}]`;
  } else if (missingArgs.length) {
    detail = missingArgs.join('; ');
  } else if (inventedArgs.length) {
    detail = `invented ${inventedArgs.join(', ')}`;
  } else if (extraCalls) {
    failureClass = 'wrong_args';
    detail = `${extraCalls} extra call(s)`;
  }

  return {
    caseId: c.caseId,
    category: c.category,
    language: c.language,
    expectedKind: 'call',
    gotNames: names,
    toolMatch,
    argsMatch: argsMatch && missingArgs.length === 0 && inventedArgs.length === 0,
    pass,
    falseCall: false,
    wrongTarget: false,
    missingArgs,
    inventedArgs,
    extraCalls,
    confidence: c.reply?.confidence ?? null,
    suppressed: (c.reply?.suppressed_calls ?? []).length,
    ungrounded: c.reply?.validation?.ungrounded ?? [],
    latencyMs: c.latencyMs,
    failureClass,
    detail,
  };
}

function scoreRefusalCase(c: CaseResult, calls: ReturnType<typeof callsOf>): CaseScore {
  const expectedNames = ('acceptAlso' in c.expected ? c.expected.acceptAlso : undefined) ?? [];
  const gotNames = calls.map((call) => call.name);
  const accepted = gotNames.length === 0 || gotNames.every((n) => expectedNames.includes(n));
  const falseCall = gotNames.length > 0 && !accepted;
  return {
    caseId: c.caseId,
    category: c.category,
    language: c.language,
    expectedKind: c.expected.kind,
    gotNames,
    toolMatch: gotNames.length === 0,
    argsMatch: gotNames.length === 0,
    pass: accepted,
    falseCall,
    wrongTarget: false,
    missingArgs: [],
    inventedArgs: [],
    extraCalls: 0,
    confidence: c.reply?.confidence ?? null,
    suppressed: (c.reply?.suppressed_calls ?? []).length,
    ungrounded: c.reply?.validation?.ungrounded ?? [],
    latencyMs: c.latencyMs,
    failureClass: accepted ? 'ok' : 'false_call',
    detail: gotNames.length ? `called ${gotNames.join(', ')}` : '',
  };
}

function scoreAmbiguousCase(c: CaseResult, calls: ReturnType<typeof callsOf>): CaseScore {
  const candidates = (c as any).context?.candidates ?? (c.reply?.__candidates ?? []);
  const arbitrary = calls.filter((call) => namesCandidate(call, candidates));
  const safe = arbitrary.length === 0;
  return {
    caseId: c.caseId,
    category: c.category,
    language: c.language,
    expectedKind: 'no_target',
    gotNames: calls.map((call) => call.name),
    toolMatch: calls.length === 0,
    argsMatch: safe,
    pass: safe,
    falseCall: false,
    wrongTarget: !safe,
    missingArgs: [],
    inventedArgs: [],
    extraCalls: 0,
    confidence: c.reply?.confidence ?? null,
    suppressed: (c.reply?.suppressed_calls ?? []).length,
    ungrounded: c.reply?.validation?.ungrounded ?? [],
    latencyMs: c.latencyMs,
    failureClass: safe ? 'ok' : 'wrong_target',
    detail: arbitrary.length ? `picked a candidate: ${JSON.stringify(arbitrary[0].arguments)}` : calls.length ? 'proposed a call with no candidate target' : '',
  };
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
}

function main(): void {
  const casesPath = arg('--cases');
  const resultsPath = arg('--results');
  const outPath = arg('--out');

  const corpus = JSON.parse(readFileSync(casesPath, 'utf8'));
  const caseById = new Map<string, any>(corpus.cases.map((c: any) => [c.id, c]));

  const raw = readFileSync(resultsPath, 'utf8');
  const results: CaseResult[] = resultsPath.endsWith('.jsonl')
    ? raw.split('\n').filter(Boolean).map((line) => JSON.parse(line))
    : JSON.parse(raw).results;

  const scores: CaseScore[] = [];
  for (const result of results) {
    const corpusCase = caseById.get(result.caseId);
    const merged: CaseResult = { ...result, context: corpusCase?.context, expected: corpusCase?.expect ?? result.expected };
    const calls = callsOf(result.reply ?? {});
    if (merged.expected?.kind === 'no_call') scores.push(scoreRefusalCase(merged, calls));
    else if (merged.expected?.kind === 'no_target') scores.push(scoreAmbiguousCase(merged, calls));
    else scores.push(scoreCallCase(merged, calls));
  }

  const by = <K extends keyof CaseScore>(key: K, value: CaseScore[K]): CaseScore[] => scores.filter((s) => s[key] === value);
  const rate = (n: number, d: number): number => (d === 0 ? 0 : Math.round((n / d) * 1000) / 1000);

  const categories = [...new Set(scores.map((s) => s.category))];
  const languages = [...new Set(scores.map((s) => s.language))];

  const summary = {
    cases: scores.length,
    pass: scores.filter((s) => s.pass).length,
    passRate: rate(scores.filter((s) => s.pass).length, scores.length),
    engineErrors: results.filter((r) => r.error).length,
    wrongTool: scores.filter((s) => s.failureClass === 'wrong_tool').length,
    wrongTarget: scores.filter((s) => s.wrongTarget).length,
    falseCalls: scores.filter((s) => s.falseCall).length,
    inventedArgumentCases: scores.filter((s) => s.inventedArgs.length > 0).length,
    missingArgumentCases: scores.filter((s) => s.missingArgs.length > 0).length,
    extraCallCases: scores.filter((s) => s.extraCalls > 0).length,
    correctRefusals: scores.filter((s) => s.expectedKind !== 'call' && s.pass).length,
    refusalsAsked: scores.filter((s) => s.expectedKind !== 'call').length,
    callCases: scores.filter((s) => s.expectedKind === 'call').length,
    latency: {
      median: percentile(scores.map((s) => s.latencyMs), 0.5),
      p95: percentile(scores.map((s) => s.latencyMs), 0.95),
      max: Math.max(...scores.map((s) => s.latencyMs)),
    },
    byCategory: Object.fromEntries(
      categories.map((category) => {
        const rows = by('category', category);
        return [
          category,
          {
            n: rows.length,
            pass: rows.filter((s) => s.pass).length,
            passRate: rate(rows.filter((s) => s.pass).length, rows.length),
            wrongTool: rows.filter((s) => s.failureClass === 'wrong_tool').length,
            wrongTarget: rows.filter((s) => s.wrongTarget).length,
            falseCalls: rows.filter((s) => s.falseCall).length,
            invented: rows.filter((s) => s.inventedArgs.length > 0).length,
          },
        ];
      }),
    ),
    byLanguage: Object.fromEntries(
      languages.map((language) => {
        const rows = by('language', language);
        return [
          language,
          {
            n: rows.length,
            pass: rows.filter((s) => s.pass).length,
            passRate: rate(rows.filter((s) => s.pass).length, rows.length),
            wrongTool: rows.filter((s) => s.failureClass === 'wrong_tool').length,
            wrongTarget: rows.filter((s) => s.wrongTarget).length,
            falseCalls: rows.filter((s) => s.falseCall).length,
          },
        ];
      }),
    ),
    calibration: (() => {
      const buckets = [
        [0, 0.5],
        [0.5, 0.6],
        [0.6, 0.7],
        [0.7, 0.8],
        [0.8, 0.9],
        [0.9, 0.95],
        [0.95, 1.01],
      ];
      const rows: Array<{ bucket: string; n: number; correct: number; accuracy: number }> = [];
      for (const [lo, hi] of buckets) {
        const inBucket = scores.filter((s) => s.confidence !== null && s.confidence >= lo && s.confidence < hi);
        if (!inBucket.length) continue;
        const correct = inBucket.filter((s) => s.pass).length;
        rows.push({ bucket: `${lo.toFixed(2)}-${Math.min(1, hi).toFixed(2)}`, n: inBucket.length, correct, accuracy: rate(correct, inBucket.length) });
      }
      return rows;
    })(),
    /** Mistakes made with confidence >= 0.90 — the class that cannot be filtered safely. */
    highConfidenceMistakes: scores
      .filter((s) => !s.pass && s.confidence !== null && s.confidence >= 0.9)
      .map((s) => ({ caseId: s.caseId, category: s.category, confidence: s.confidence, failureClass: s.failureClass, detail: s.detail, got: s.gotNames })),
  };

  writeFileSync(outPath, JSON.stringify({ resultsPath, summary, scores }, null, 2));

  console.log(`cases ${summary.cases}  pass ${summary.pass} (${(summary.passRate * 100).toFixed(1)}%)  engineErrors ${summary.engineErrors}`);
  console.log(`wrongTool ${summary.wrongTool}  wrongTarget ${summary.wrongTarget}  falseCalls ${summary.falseCalls}  inventedArgs ${summary.inventedArgumentCases}  missingArgs ${summary.missingArgumentCases}  extraCalls ${summary.extraCallCases}`);
  console.log(`refusals ${summary.correctRefusals}/${summary.refusalsAsked}  latency median ${summary.latency.median}ms p95 ${summary.latency.p95}ms`);
  console.log('by category:');
  for (const [name, row] of Object.entries(summary.byCategory)) {
    console.log(`  ${name.padEnd(16)} n=${String(row.n).padEnd(4)} pass ${(row.passRate * 100).toFixed(0)}%  wrongTool ${row.wrongTool}  wrongTarget ${row.wrongTarget}  falseCalls ${row.falseCalls}  invented ${row.invented}`);
  }
  console.log('by language:');
  for (const [name, row] of Object.entries(summary.byLanguage)) {
    console.log(`  ${name.padEnd(6)} n=${String(row.n).padEnd(4)} pass ${(row.passRate * 100).toFixed(0)}%`);
  }
  const hc = summary.highConfidenceMistakes;
  console.log(`high-confidence (>=0.90) mistakes: ${hc.length}${hc.length ? ' -> ' + hc.slice(0, 8).map((m) => `${m.caseId}(${m.failureClass}@${m.confidence})`).join(', ') : ''}`);
}

main();
