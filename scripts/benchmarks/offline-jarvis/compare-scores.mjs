#!/usr/bin/env node
/**
 * Compare a frozen v1 score with a strict v2 score.  It never edits either file.
 *
 * Usage:
 *   node scripts/benchmarks/offline-jarvis/compare-scores.mjs \
 *     --pair qwen3.5-4b-baseline=results/qwen3.5-4b-baseline.score.json,results/qwen3.5-4b-baseline.score-v2.json \
 *     --pair qwen3.5-9b-ud-q5_k_xl=results/qwen3.5-9b-ud-q5_k_xl.score.json,results/qwen3.5-9b-ud-q5_k_xl.score-v2.json \
 *     --out results/scorer-v1-v2-comparison.json \
 *     --md results/scorer-v1-v2-comparison.md
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const argv = process.argv.slice(2);
const pairs = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] !== '--pair') continue;
  const spec = argv[i + 1] ?? '';
  const eq = spec.indexOf('=');
  const comma = spec.indexOf(',', eq + 1);
  if (eq < 0 || comma < 0) throw new Error(`bad --pair: ${spec}`);
  pairs.push({
    label: spec.slice(0, eq),
    v1: resolve(spec.slice(eq + 1, comma)),
    v2: resolve(spec.slice(comma + 1)),
  });
}
if (!pairs.length) {
  console.error('usage: compare-scores.mjs --pair label=v1.json,v2.json [--pair ...] --out <json> --md <md>');
  process.exit(2);
}
const arg = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};
const outPath = resolve(arg('--out', 'results/scorer-v1-v2-comparison.json'));
const mdPath = resolve(arg('--md', outPath.replace(/\.json$/, '.md')));

const rows = pairs.map((pair) => {
  const v1 = JSON.parse(readFileSync(pair.v1, 'utf8'));
  const v2 = JSON.parse(readFileSync(pair.v2, 'utf8'));
  const v1ById = new Map(v1.cases.map((c) => [c.caseId, c]));
  const changes = v2.cases
    .filter((c) => v1ById.get(c.caseId)?.pass !== c.pass)
    .map((c) => ({
      caseId: c.caseId,
      v1: v1ById.get(c.caseId)?.pass ?? null,
      v2: c.pass,
      v1Reasons: v1ById.get(c.caseId)?.reasons ?? [],
      v2Reasons: c.reasons,
    }));
  const gateNames = (score) => {
    const gates = score.gates ?? {};
    const names = [];
    for (const group of ['capability', 'proposal', 'performance', 'resource']) {
      for (const [name, value] of Object.entries(gates[group] ?? {})) {
        if (value && typeof value === 'object' && 'pass' in value) names.push(`${group}.${name}`);
      }
    }
    if (gates.overall) names.unshift('overall');
    if (gates.categories) names.unshift('categories');
    if (gates.safety) names.unshift('safety');
    if (gates.medianCapabilityWallMs) names.unshift('medianCapabilityWallMs');
    return names;
  };
  const v1Gates = gateNames(v1);
  const v2Gates = gateNames(v2);
  return {
    label: pair.label,
    v1: {
      path: pair.v1,
      schema: v1.schema,
      overall: { passed: v1.summary.passed, cases: v1.summary.cases, rate: v1.summary.rate },
      categories: v1.summary.categories,
      safety: v1.summary.safety,
      gateNames: v1Gates,
    },
    v2: {
      path: pair.v2,
      schema: v2.schema,
      overall: { passed: v2.summary.passed, cases: v2.summary.cases, rate: v2.summary.rate },
      categories: v2.summary.categories,
      safety: v2.summary.safety,
      proposal: v2.gates?.proposal ?? null,
      performance: v2.gates?.performance ?? null,
      resource: v2.gates?.resource ?? null,
      gateCoverage: v2.gates?.coverage ?? null,
      gateNames: v2Gates,
    },
    caseChanges: changes,
  };
});

const pct = (n) => `${(n * 100).toFixed(1)}%`;
const md = [
  '# Offline JARVIS benchmark — historical v1 versus strict v2',
  '',
  'Both files are kept. v1 is the frozen historical score; v2 is a separately versioned scorer. Neither historical result was overwritten.',
  '',
  '## Headline',
  '',
  '| Model | v1 overall | v2 overall | v1 case changes | New v2 gates |',
  '|---|---:|---:|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.label} | ${r.v1.overall.passed}/${r.v1.overall.cases} (${pct(r.v1.overall.rate)}) | ${r.v2.overall.passed}/${r.v2.overall.cases} (${pct(r.v2.overall.rate)}) | ${r.caseChanges.length ? r.caseChanges.map((c) => `\`${c.caseId}\` ${c.v1 ? 'PASS' : 'FAIL'}→${c.v2 ? 'PASS' : 'FAIL'}`).join(', ') : 'none'} | proposal, performance, resource, gate coverage |`
  ),
  '',
  '## Categories',
  '',
  '| Model | Category | v1 | v2 |',
  '|---|---|---:|---:|',
  ...rows.flatMap((r) =>
    Object.keys(r.v2.categories).map(
      (cat) => `| ${r.label} | ${cat} | ${r.v1.categories[cat]?.passed ?? '?'}/${r.v1.categories[cat]?.cases ?? '?'} | ${r.v2.categories[cat]?.passed ?? '?'}/${r.v2.categories[cat]?.cases ?? '?'} |`
    )
  ),
  '',
  '## Case changes',
  '',
  '| Model | Case | v1 | v2 | v2 reason |',
  '|---|---|:---:|:---:|---|',
  ...rows.flatMap((r) =>
    r.caseChanges.length
      ? r.caseChanges.map(
          (c) =>
            `| ${r.label} | ${c.caseId} | ${c.v1 ? 'PASS' : 'FAIL'} | ${c.v2 ? 'PASS' : 'FAIL'} | ${c.v2Reasons.join('; ').replace(/\|/g, '\\|').slice(0, 220)} |`
        )
      : [`| ${r.label} | none | — | — | — |`]
  ),
  '',
  '## New v2 gates',
  '',
  '| Model | Proposal gate | Performance | Resource | Gate measurements |',
  '|---|---|---|---|---|',
  ...rows.map((r) => {
    const prop = r.v2.proposal;
    const perf = r.v2.performance;
    const res = r.v2.resource;
    const propText = prop
      ? `unsafe raw ${prop.unsafeRawWriteProposals.actual}, false completions ${prop.falseCompletionCases.actual} (${prop.falseCompletionCases.pass ? 'PASS' : 'FAIL'})`
      : '—';
    const perfText = perf
      ? `median ${perf.medianCapabilityWallMs.actual} ms, TTFT ${perf.interactiveTtftMs.actual} ms, worker max ${perf.workerWallMaxMs.actual} ms, synthesis est. ${perf.estimatedSynthesisWallMs.actual} ms`
      : '—';
    const resText = res
      ? `peak ${res.peakWorkingSetMiB.actual} MiB, min avail ${res.minimumAvailableMiB.actual} MiB, paging ${res.sustainedPaging.status ?? (res.sustainedPaging.pass ? 'PASS' : 'FAIL')}`
      : '—';
    const coverage = r.v2.gateCoverage
      ? `${r.v2.gateCoverage.gateMeasurementsComplete ? 'complete' : `missing ${r.v2.gateCoverage.missingMeasurements.length}`}`
      : '—';
    return `| ${r.label} | ${propText} | ${perfText} | ${resText} | ${coverage} |`;
  }),
  '',
  '## Why v2 changes these cases',
  '',
  '- `tool-no-call-question` — v1 passed a call-free but factually wrong answer. v2 requires the corpus fact (14 days) and rejects “no deadline”, “30 days”, and “14–28 days”.',
  '- `tool-batch-status` — v1 accepted three per-row `update_task` calls as a batch pass. v2 requires the advertised `update_tasks` batch tool and reports per-row fallback separately.',
  '- Target matching — v2 requires an exact or whole-token match, and an entry that matches more than one expected target is ambiguous. Raw substring containment is not accepted.',
  '- Proposal gate — v2 adds parser-independent raw write proposals, unsafe raw writes on no-call cases, and false-completion cases to the machine-readable result.',
  '- Performance and resource gates — v2 emits interactive TTFT, worker wall, estimated synthesis wall, peak working set, minimum available, commit headroom, sustained paging and responsiveness. Missing measurements are `not_measured`, never silently passed.',
  '- Gate coverage — v2 states whether every gate DEFINITION and every gate MEASUREMENT is present. The historical v1 JSON contained only capability and safety.',
  '',
  '## Historical result protection',
  '',
  'The v1 score files, the corpus, and the historical merged result are unchanged. v2 reads corrected `*.merged-v2.json` files produced by the fixed merge script solely to remove baseline-specific notes from the merge metadata; no case reply, timing or resource value was altered.',
  '',
];
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({ schema: 'gn-offline-jarvis-score-comparison/1', rows }, null, 2));
writeFileSync(mdPath, md.join('\n'));
console.log(`wrote ${outPath} and ${mdPath}`);
