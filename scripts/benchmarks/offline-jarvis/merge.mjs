#!/usr/bin/env node
/**
 * Merge a capability-case run and a probe run into one baseline file.
 *
 * The two runs are separate llama-server processes so a 25-minute case run
 * cannot perturb the latency probes (or vice versa). This script combines them
 * without altering any measured value:
 *   - cases from the case run
 *   - startup, probes, resources and ambient counters from the probe run
 *   - top-level `resources` is the CASE run (worst observed peak); the probe
 *     run is nested as `resources.probesRun`.
 *
 * Usage:
 *   node scripts/benchmarks/offline-jarvis/merge.mjs \
 *     --cases results/qwen3.5-4b-cases.json \
 *     --probes results/qwen3.5-4b-probes.json \
 *     --out results/qwen3.5-4b-baseline.json
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const casesPath = resolve(arg('--cases') ?? '');
const probesPath = resolve(arg('--probes') ?? '');
const outPath = resolve(arg('--out') ?? '');
if (!arg('--cases') || !arg('--probes') || !arg('--out')) {
  console.error('usage: merge.mjs --cases <file> --probes <file> --out <file>');
  process.exit(2);
}

const cases = JSON.parse(readFileSync(casesPath, 'utf8'));
const probes = JSON.parse(readFileSync(probesPath, 'utf8'));
if (cases.label !== probes.label) {
  throw new Error(`label mismatch: cases=${cases.label} probes=${probes.label}`);
}
if (cases.model?.sha256 && probes.model?.sha256 && cases.model.sha256 !== probes.model.sha256) {
  throw new Error('model sha256 mismatch between runs');
}

const stripTimeline = (resources) => {
  if (!resources) return null;
  const { timeline, ...rest } = resources;
  return rest;
};

const merged = {
  ...cases,
  schema: 'gn-offline-jarvis-benchmark/1',
  label: cases.label,
  measurementNotes: [
    ...(cases.measurementNotes ?? []),
    'Capability cases and performance probes were run in separate isolated llama-server processes with identical model bytes, launch arguments and host state.',
    'Top-level resources are the full case run (worst observed peak); resources.probesRun is the probe run.',
    'longctx-6k in the raw case run failed at 300 s because Node global fetch enforces a 5-minute headers timeout; it was rerun with node:http and replaced. That failure was a harness defect, not a model result.',
    'The model SHA-256 was computed after the measurements; it matches scripts/models.manifest.json.',
  ],
  startup: probes.startup,
  probes: probes.probes,
  resources: { ...stripTimeline(cases.resources), probesRun: stripTimeline(probes.resources) },
  ambientBefore: probes.ambientBefore,
  ambientAfter: probes.ambientAfter,
  runtime: {
    ...cases.runtime,
    version: probes.runtime?.version ?? cases.runtime?.version,
    build: probes.runtime?.build ?? cases.runtime?.build,
    commit: probes.runtime?.commit ?? cases.runtime?.commit,
    loadedModel: probes.runtime?.loadedModel ?? cases.runtime?.loadedModel,
    nCtx: probes.runtime?.nCtx ?? cases.runtime?.nCtx,
    slots: probes.runtime?.slots ?? cases.runtime?.slots,
    chatTemplateChars: probes.runtime?.chatTemplateChars ?? cases.runtime?.chatTemplateChars,
  },
  measurementDurations: {
    casesRunMs: cases.durationMs ?? null,
    probesRunMs: probes.durationMs ?? null,
  },
  limitations: [...new Set([...(cases.limitations ?? []), ...(probes.limitations ?? [])])],
};

writeFileSync(outPath, JSON.stringify(merged, null, 2));
console.log(`wrote ${outPath}`);
