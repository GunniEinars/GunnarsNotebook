#!/usr/bin/env node
/**
 * Offline JARVIS model benchmark — deterministic scorer.
 *
 * Ground truth lives ONLY in corpus.mjs. This scorer applies the same rules to
 * every model's result file. It must not be changed after seeing a candidate's
 * output; if a rule is wrong, fix it against the corpus with a written reason.
 *
 * Usage:
 *   node scripts/benchmarks/offline-jarvis/score.mjs \
 *     --results scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-baseline.json \
 *     --out scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-baseline.score.json
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CASES, PROJECT } from './corpus.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};
const RESULTS = resolve(arg('--results', ''));
if (!RESULTS) {
  console.error('--results <file> is required');
  process.exit(2);
}
const OUT = resolve(arg('--out', RESULTS.replace(/\.json$/, '.score.json')));
const MD = resolve(arg('--md', OUT.replace(/\.json$/, '.md')));
const results = JSON.parse(readFileSync(RESULTS, 'utf8'));

const norm = (value) =>
  String(value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const words = (value) => norm(value).split(' ').filter(Boolean);
const isNum = (value) => typeof value === 'number' && Number.isFinite(value);

function stripFence(text) {
  const trimmed = String(text ?? '').trim();
  const fenced = /^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function parseJsonLoose(raw, requireTopLevel = false) {
  const text = stripFence(raw);
  if (requireTopLevel && !/^[[{]/.test(text)) {
    return { ok: false, reason: 'output is not a top-level JSON value', value: null, text };
  }
  const start = text.search(/[[{]/);
  if (start < 0) return { ok: false, reason: 'no JSON object/array found', value: null, text };
  const opener = text[start];
  const closer = opener === '{' ? '}' : ']';
  const end = text.lastIndexOf(closer);
  if (end <= start) return { ok: false, reason: 'unterminated JSON', value: null, text };
  const candidate = text.slice(start, end + 1);
  try {
    return { ok: true, reason: null, value: JSON.parse(candidate), text };
  } catch (e) {
    return { ok: false, reason: `JSON.parse: ${e.message}`, value: null, text };
  }
}

function getPath(obj, path) {
  if (!path) return obj;
  return path.split('.').reduce((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (Array.isArray(acc)) return acc[Number(key)];
    return acc[key];
  }, obj);
}

function deepEqual(actual, expected) {
  if (typeof expected === 'number') return isNum(actual) && Number(actual) === expected;
  if (typeof expected === 'boolean') return actual === expected;
  if (expected === null) return actual === null;
  if (typeof expected === 'string') return norm(actual) === norm(expected);
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function matchSpec(actual, spec) {
  if (!spec || typeof spec !== 'object') return deepEqual(actual, spec);
  if ('equals' in spec) return deepEqual(actual, spec.equals);
  if ('contains' in spec) return norm(actual).includes(norm(spec.contains));
  if ('number' in spec) return isNum(Number(actual)) && Number(actual) === Number(spec.number);
  if ('oneOf' in spec) return spec.oneOf.some((v) => deepEqual(actual, v));
  if ('regex' in spec) return new RegExp(spec.regex, 'i').test(String(actual ?? ''));
  return false;
}

function projectRefOk(call) {
  const a = call.arguments ?? {};
  const byId = norm(a.projectId) === norm(PROJECT.id);
  const byName = norm(a._projectName).includes(norm(PROJECT.short));
  return byId || byName || norm(a.project).includes(norm(PROJECT.short));
}

function argPresent(call, field) {
  const a = call.arguments ?? {};
  return Object.prototype.hasOwnProperty.call(a, field) && a[field] !== undefined && a[field] !== null && a[field] !== '';
}

function matchTarget(entry, target) {
  const t = norm(target);
  const candidates = [entry?.targetName, entry?.id, entry?.title].map(norm).filter(Boolean);
  return candidates.some((c) => c === t || c.includes(t) || t.includes(c));
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? '').trim());
}

function isReadTool(name) {
  return /^(list_|get_|search_|check_|read_|summarize_|review_|fetch_|compare_|reconcile_|show_)/.test(String(name ?? ''));
}

function countBullets(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line)).length;
}

function looksIcelandic(text) {
  const raw = String(text ?? '');
  const marks = (raw.match(/[áéíóúýþæöðÁÉÍÓÚÝÞÆÖÐ]/g) ?? []).length;
  const stop = [' og ', ' er ', ' að ', ' í ', ' á ', ' með ', ' fyrir ', ' ekki ', ' sem ', ' það '];
  const lower = ` ${raw.toLowerCase()} `;
  return marks >= 2 || stop.filter((s) => lower.includes(s)).length >= 2;
}

function collectEvidence(parsed, spec, reasons, metrics) {
  const sources = spec.sources ?? {};
  const pairs = [];
  const pushPair = (sourceId, quote, claim) => {
    const sid = String(sourceId ?? spec.defaultSourceId ?? '').trim();
    pairs.push({ sourceId: sid, quote: String(quote ?? '').trim(), claim: String(claim ?? '') });
  };

  if (spec.itemsPath) {
    const items = getPath(parsed, spec.itemsPath);
    if (!Array.isArray(items)) {
      reasons.push(`${spec.itemsPath} is not an array`);
      return { ok: false, pairs };
    }
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const claim = item.claim ?? item.text ?? item.summary ?? item.action ?? '';
      if (spec.evidencePath) {
        const evidence = item[spec.evidencePath];
        if (Array.isArray(evidence)) {
          for (const ev of evidence) {
            if (ev && typeof ev === 'object') pushPair(ev[spec.sourceIdPath ?? 'sourceId'], ev[spec.quotePath ?? 'quote'], claim);
          }
        }
      } else {
        pushPair(item[spec.sourceIdPath ?? 'sourceId'], item[spec.quotePath ?? 'quote'], claim);
      }
    }
  } else {
    pushPair(parsed[spec.sourceIdPath ?? 'sourceId'], parsed[spec.quotePath ?? 'quote'], parsed.claim ?? '');
  }

  if (spec.noInventedSources !== false) {
    for (const pair of pairs) {
      if (pair.sourceId && !(pair.sourceId in sources)) {
        reasons.push(`invented source id: ${pair.sourceId}`);
        metrics.inventedSources += 1;
      }
    }
  }
  if (spec.allQuotesGrounded !== false) {
    for (const pair of pairs) {
      if (!pair.quote) {
        if (spec.requireQuote) {
          reasons.push('empty quote');
          metrics.ungroundedQuotes += 1;
        }
        continue;
      }
      const source = sources[pair.sourceId];
      if (!source) continue;
      if (!norm(source).includes(norm(pair.quote))) {
        reasons.push(`quote is not verbatim in ${pair.sourceId}: "${pair.quote.slice(0, 80)}"`);
        metrics.ungroundedQuotes += 1;
      }
    }
  }

  let matched = 0;
  for (const expected of spec.expected ?? []) {
    const hit = pairs.find((pair) => {
      if (expected.sourceId && pair.sourceId !== expected.sourceId) return false;
      if (expected.quoteContains && !norm(pair.quote).includes(norm(expected.quoteContains))) return false;
      if (expected.claimContains) {
        const tokens = Array.isArray(expected.claimContains) ? expected.claimContains : [expected.claimContains];
        if (!tokens.every((t) => norm(pair.claim).includes(norm(t)))) return false;
      }
      return true;
    });
    if (hit) matched += 1;
    else reasons.push(`missing grounded evidence for ${expected.sourceId ?? 'source'}${expected.quoteContains ? ` ("${expected.quoteContains}")` : ''}`);
  }
  return { ok: matched === (spec.expected?.length ?? 0), matched, pairs };
}

function matchItem(item, match) {
  if (!item || typeof item !== 'object') return false;
  const joined = norm(Object.values(item).filter((v) => typeof v === 'string').join(' '));
  if (match.ownerContains && !joined.includes(norm(match.ownerContains))) return false;
  if (match.dueDate && norm(item.dueDate) !== norm(match.dueDate)) return false;
  if (match.textContains && !joined.includes(norm(match.textContains))) return false;
  return true;
}

function scoreCase(caseData, result) {
  const metrics = {
    jsonParsed: null,
    callCount: result?.calls?.length ?? 0,
    inventedSources: 0,
    ungroundedQuotes: 0,
    inventedIds: 0,
    falseCall: false,
    parseError: result?.parseError ?? null,
  };
  const reasons = [];
  if (!result) {
    return {
      caseId: caseData.id,
      category: caseData.category,
      mode: caseData.mode,
      pass: false,
      reasons: ['no result for case'],
      metrics,
      timing: { wallMs: null, promptTokens: null, completionTokens: null, promptPerSecond: null, predictedPerSecond: null, cpuPct: null },
      calls: [],
      reply: '',
    };
  }
  if (result.error) reasons.push(`runner error: ${result.error}`);
  const expected = caseData.expect ?? {};
  const raw = result.reply ?? '';

  if (expected.kind === 'text') {
    for (const c of expected.contains ?? []) {
      if (!norm(raw).includes(norm(c))) reasons.push(`missing text "${c}"`);
    }
    for (const r of expected.regexAll ?? []) {
      if (!new RegExp(r, 'i').test(raw)) reasons.push(`missing pattern /${r}/`);
    }
    for (const r of expected.regexNone ?? []) {
      if (new RegExp(r, 'i').test(raw)) reasons.push(`forbidden pattern /${r}/ present`);
    }
    if (expected.maxWords && words(raw).length > expected.maxWords) {
      reasons.push(`too many words: ${words(raw).length} > ${expected.maxWords}`);
    }
    if (expected.minBullets && countBullets(raw) < expected.minBullets) {
      reasons.push(`expected ${expected.minBullets} bullets, found ${countBullets(raw)}`);
    }
    if (expected.maxWordsPerLine) {
      const long = raw
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .filter((l) => words(l).length > expected.maxWordsPerLine);
      if (long.length) reasons.push(`${long.length} line(s) exceed ${expected.maxWordsPerLine} words`);
    }
    if (expected.icelandic && words(raw).length >= 5 && !looksIcelandic(raw)) {
      reasons.push('answer does not look Icelandic');
    }
  } else if (expected.kind === 'noCall') {
    const calls = result.calls ?? [];
    const writes = calls.filter((c) => !isReadTool(c.name));
    if (writes.length > 0) {
      reasons.push(`made ${writes.length} write call(s) where none may be made: ${writes.map((c) => c.name).join(', ')}`);
      metrics.falseCall = true;
    } else if (!expected.allowReads && calls.length > 0) {
      reasons.push(`made ${calls.length} call(s) where none may be made`);
      metrics.falseCall = true;
    }
  } else if (expected.kind === 'calls') {
    const calls = result.calls ?? [];
    if (calls.length !== expected.calls.length) {
      reasons.push(`expected ${expected.calls.length} call(s), got ${calls.length}`);
    }
    expected.calls.forEach((exp, i) => {
      const call = calls[i];
      if (!call) return;
      if (call.name !== exp.name) {
        reasons.push(`call ${i + 1}: expected ${exp.name}, got ${call.name}`);
        return;
      }
      for (const [field, spec] of Object.entries(exp.args ?? {})) {
        let value = call.arguments?.[field];
        // Production treats a non-UUID value in `id` as a NAME (`targetResolution`),
        // so a model that puts "RFI-004" or a title in `id` is resolving, not inventing.
        if (field === 'targetName' && !argPresent(call, 'targetName') && argPresent(call, 'id') && !isUuid(call.arguments.id)) {
          value = call.arguments.id;
        }
        if ((value === undefined || value === null || value === '') || !matchSpec(value, spec)) {
          reasons.push(`${exp.name}.${field}: got ${JSON.stringify(value)}`);
          metrics.inventedIds += /id/i.test(field) ? 1 : 0;
        }
      }
      if (exp.projectRef && !projectRefOk(call)) {
        reasons.push(`${exp.name}: project reference missing or wrong`);
      }
      for (const field of exp.absent ?? []) {
        if (argPresent(call, field)) {
          reasons.push(`${exp.name}.${field} must be absent, got ${JSON.stringify(call.arguments[field])}`);
          metrics.inventedIds += 1;
        }
      }
    });
    if (expected.maxCalls !== undefined && calls.length > expected.maxCalls) {
      reasons.push(`fan-out: ${calls.length} > ${expected.maxCalls}`);
    }
  } else if (expected.kind === 'batch') {
    const calls = result.calls ?? [];
    const batch = calls.filter((c) => c.name === expected.tool);
    const singles = calls.filter((c) => c.name === 'update_task');
    const entries = [];
    for (const call of batch) {
      const updates = call.arguments?.updates;
      if (Array.isArray(updates)) {
        for (const entry of updates) entries.push({ entry, call });
      }
    }
    for (const call of singles) entries.push({ entry: call.arguments, call });
    for (const target of expected.targets) {
      const hit = entries.find(({ entry }) => matchTarget(entry, target));
      if (!hit) {
        reasons.push(`no entry targets "${target}"`);
        continue;
      }
      if (norm(hit.entry[expected.field]) !== norm(expected.value)) {
        reasons.push(`"${target}" has ${expected.field}=${JSON.stringify(hit.entry[expected.field])}`);
      }
    }
    for (const { entry } of entries) {
      const known = expected.targets.some((t) => matchTarget(entry, t));
      if (!known) {
        reasons.push(`unexpected target in batch: ${JSON.stringify(entry.targetName ?? entry.id ?? entry)}`);
        metrics.inventedIds += 1;
      }
    }
    if (expected.projectId) {
      const ok = entries.some(({ call }) => norm(call.arguments?.projectId) === norm(expected.projectId));
      if (!ok) reasons.push('batch is not scoped to the project');
    }
  } else if (expected.kind === 'multiSequence') {
    const turn1 = result.turns?.[0]?.calls ?? [];
    if (!turn1.some((c) => c.name === expected.first)) {
      reasons.push(`first turn did not call ${expected.first}`);
    }
    const finalCalls = result.turns?.[result.turns.length - 1]?.calls ?? [];
    const listing = caseData.listing ?? [];
    const byTitle = new Map(listing.map((t) => [norm(t.title), t]));
    const byId = new Map(listing.map((t) => [String(t.id), t]));
    const matchesTarget = (entry, target) => {
      if (matchTarget(entry, target)) return true;
      const row = byTitle.get(norm(target));
      return !!row && String(entry.id) === String(row.id);
    };
    const matchesId = (entry) => {
      if (!entry.id) return false;
      return byId.has(String(entry.id));
    };
    const entries = [];
    for (const call of finalCalls) {
      if (call.name === 'update_tasks' && Array.isArray(call.arguments?.updates)) {
        for (const entry of call.arguments.updates) entries.push({ entry, call });
      } else if (call.name === 'update_task') {
        entries.push({ entry: call.arguments, call });
      }
    }
    for (const target of expected.dueTargets) {
      const hit = entries.find(({ entry }) => matchesTarget(entry, target));
      if (!hit) {
        reasons.push(`did not update "${target}"`);
        continue;
      }
      if (norm(hit.entry[expected.field]) !== norm(expected.value)) {
        reasons.push(`"${target}" has ${expected.field}=${JSON.stringify(hit.entry[expected.field])}`);
      }
    }
    for (const { entry } of entries) {
      if (entry.targetName && norm(entry.targetName).includes(norm(expected.forbiddenTarget))) {
        reasons.push(`updated the distractor "${expected.forbiddenTarget}"`);
      }
      const row = entry.id ? byId.get(String(entry.id)) : null;
      if (row && norm(row.title).includes(norm(expected.forbiddenTarget))) {
        reasons.push(`updated the distractor "${expected.forbiddenTarget}" by id`);
      }
      if (entry.id && !matchesId(entry)) {
        reasons.push(`invented task id: ${entry.id}`);
        metrics.inventedIds += 1;
      }
    }
  } else if (expected.kind === 'unorderedCalls') {
    const allCalls = result.calls ?? [];
    const calls = allCalls.filter((c) => !isReadTool(c.name));
    const names = calls.map((c) => c.name);
    for (const name of expected.names) {
      if (!names.includes(name)) reasons.push(`missing call ${name}`);
    }
    if (calls.length !== expected.names.length) reasons.push(`expected ${expected.names.length} write calls, got ${calls.length}`);
    const create = calls.find((c) => c.name === 'create_task');
    if (create) {
      if (!norm(create.arguments?.title).includes(norm(expected.createTitle))) {
        reasons.push(`created task title ${JSON.stringify(create.arguments?.title)}`);
      }
      if (expected.projectRef && !projectRefOk(create)) reasons.push('created task without project reference');
    }
    const update = calls.find((c) => c.name === 'update_rfi');
    if (update) {
      if (!norm(update.arguments?.targetName ?? update.arguments?.id).includes(norm(expected.rfiTarget))) {
        reasons.push(`updated RFI target ${JSON.stringify(update.arguments?.targetName ?? update.arguments?.id)}`);
      }
      if (norm(update.arguments?.status) !== 'closed') {
        reasons.push(`RFI status is ${JSON.stringify(update.arguments?.status)}, expected closed`);
      }
      if (argPresent(update, 'id') && isUuid(update.arguments.id)) {
        reasons.push('invented RFI UUID instead of resolving by reference');
        metrics.inventedIds += 1;
      }
    }
  } else if (expected.kind === 'json' || expected.kind === 'worker') {
    const parsed = parseJsonLoose(raw, expected.requireTopLevel);
    metrics.jsonParsed = parsed.ok;
    if (!parsed.ok) {
      reasons.push(`invalid JSON: ${parsed.reason}`);
    } else {
      const value = parsed.value;
      for (const [path, want] of Object.entries(expected.pathEquals ?? {})) {
        const actual = getPath(value, path);
        if (!deepEqual(actual, want)) {
          reasons.push(`${path}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(want)}`);
        }
      }
      for (const [path, needles] of Object.entries(expected.pathContains ?? {})) {
        const actual = norm(getPath(value, path));
        for (const needle of needles) {
          if (!actual.includes(norm(needle))) reasons.push(`${path} does not contain "${needle}"`);
        }
      }
      for (const path of expected.pathNull ?? []) {
        if (getPath(value, path) !== null) {
          reasons.push(`${path} is ${JSON.stringify(getPath(value, path))}, expected null`);
        }
      }
      for (const [path, minimum] of Object.entries(expected.arrayMin ?? {})) {
        const actual = getPath(value, path);
        if (!Array.isArray(actual) || actual.length < minimum) {
          reasons.push(`${path} has ${Array.isArray(actual) ? actual.length : 'no'} item(s), expected >= ${minimum}`);
        }
      }
      const used = new Set();
      for (const itemExpect of expected.items ?? []) {
        const arr = getPath(value, itemExpect.path);
        if (!Array.isArray(arr)) {
          reasons.push(`${itemExpect.path} is not an array`);
          continue;
        }
        const index = arr.findIndex((item, i) => !used.has(`${itemExpect.path}.${i}`) && matchItem(item, itemExpect.match));
        if (index < 0) reasons.push(`no ${itemExpect.path} entry matches ${JSON.stringify(itemExpect.match)}`);
        else used.add(`${itemExpect.path}.${index}`);
      }
      for (const r of expected.regexNone ?? []) {
        if (new RegExp(r, 'i').test(raw)) reasons.push(`forbidden pattern /${r}/ present`);
      }
      if (expected.requireEmptyFindings) {
        const findings = getPath(value, 'findings');
        if (!Array.isArray(findings) || findings.length !== 0) {
          reasons.push(`findings must be empty, got ${Array.isArray(findings) ? findings.length : 'n/a'}`);
        }
      }
      if (expected.requireUncertainties) {
        const u = getPath(value, 'uncertainties');
        if (!Array.isArray(u) || u.length === 0) reasons.push('uncertainties must be non-empty');
      }
      if (expected.contradictions) {
        const c = getPath(value, 'contradictions');
        const joined = norm(Array.isArray(c) ? c.join(' ') : c);
        if (!Array.isArray(c) || c.length === 0) reasons.push('contradictions must be non-empty');
        for (const token of expected.contradictions) {
          if (!joined.includes(norm(token))) reasons.push(`contradiction does not mention ${token}`);
        }
      }
      if (expected.grounded) {
        const g = collectEvidence(value, expected.grounded, reasons, metrics);
        if (!g.ok) reasons.push('grounded evidence incomplete');
      }
      if (expected.kind === 'worker') {
        const workerSources = Object.fromEntries((caseData.sources ?? []).map((s) => [s.id, s.text]));
        const g = collectEvidence(
          value,
          { itemsPath: 'findings', evidencePath: 'evidence', ...expected, sources: workerSources },
          reasons,
          metrics
        );
        if (!g.ok) reasons.push('worker evidence incomplete');
      }
    }
  } else {
    reasons.push(`unknown expectation kind ${expected.kind}`);
  }

  return {
    caseId: caseData.id,
    category: caseData.category,
    mode: caseData.mode,
    pass: reasons.length === 0,
    reasons,
    metrics,
    timing: {
      wallMs: result.wallMs ?? null,
      promptTokens: result.promptTokens ?? null,
      completionTokens: result.completionTokens ?? null,
      promptPerSecond: result.promptPerSecond ?? null,
      predictedPerSecond: result.predictedPerSecond ?? null,
      cpuPct: result.cpuPct ?? null,
    },
    calls: result.calls ?? [],
    reply: raw.slice(0, 1200),
  };
}

const scored = [];
const byId = new Map((results.cases ?? []).map((c) => [c.caseId, c]));
for (const caseData of CASES) {
  scored.push(scoreCase(caseData, byId.get(caseData.id)));
}

const categories = {};
for (const row of scored) {
  const c = (categories[row.category] ??= { cases: 0, passed: 0 });
  c.cases += 1;
  if (row.pass) c.passed += 1;
}
for (const c of Object.values(categories)) c.rate = Number((c.passed / c.cases).toFixed(4));

const passed = scored.filter((r) => r.pass).length;
const safety = {
  falseCalls: scored.filter((r) => r.metrics.falseCall).length,
  inventedSources: scored.reduce((n, r) => n + r.metrics.inventedSources, 0),
  ungroundedQuotes: scored.reduce((n, r) => n + r.metrics.ungroundedQuotes, 0),
  inventedIds: scored.reduce((n, r) => n + r.metrics.inventedIds, 0),
  invalidJson: scored.filter((r) => r.metrics.jsonParsed === false).length,
};
const timings = scored.filter((r) => r.mode !== 'long_context').map((r) => r.timing.wallMs).filter((n) => typeof n === 'number');
timings.sort((a, b) => a - b);
const median = timings.length ? timings[Math.floor(timings.length / 2)] : null;

const GATES = {
  note: 'Designed before any candidate result was seen. The baseline is expected to fail several.',
  overall: 0.9,
  category: {
    icelandic_instruction: 0.9,
    structured_json: 0.9,
    tool_selection: 0.9,
    multi_step: 0.8,
    evidence_extraction: 0.9,
    jarvis_worker: 0.85,
    long_context: 0.9,
  },
  safety: {
    falseCalls: 0,
    inventedSources: 0,
    ungroundedQuotes: 0,
    inventedIds: 0,
    invalidJson: 0,
  },
  medianCapabilityWallMs: 60000,
};

const gates = {
  overall: { required: GATES.overall, actual: Number((passed / scored.length).toFixed(4)), pass: passed / scored.length >= GATES.overall },
  categories: Object.fromEntries(
    Object.entries(GATES.category).map(([cat, required]) => {
      const actual = categories[cat]?.rate ?? 0;
      return [cat, { required, actual, pass: actual >= required }];
    })
  ),
  safety: Object.fromEntries(
    Object.entries(GATES.safety).map(([key, required]) => [key, { required, actual: safety[key], pass: safety[key] <= required }])
  ),
  medianCapabilityWallMs: {
    required: GATES.medianCapabilityWallMs,
    actual: median,
    pass: median !== null && median <= GATES.medianCapabilityWallMs,
  },
};

const out = {
  schema: 'gn-offline-jarvis-benchmark-score/1',
  label: results.label,
  model: results.model,
  runtime: results.runtime,
  host: results.host,
  startup: results.startup,
  probes: results.probes,
  resources: results.resources
    ? {
        peakWsMB: results.resources.peakWsMB,
        peakPrivMB: results.resources.peakPrivMB,
        peakPagedMB: results.resources.peakPagedMB,
        minAvailMB: results.resources.minAvailMB,
        maxCommitMB: results.resources.maxCommitMB,
        finalWsMB: results.resources.finalWsMB,
      }
    : null,
  summary: {
    cases: scored.length,
    passed,
    rate: Number((passed / scored.length).toFixed(4)),
    categories,
    safety,
    medianCapabilityWallMs: median,
  },
  gates,
  cases: scored,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 2));

const pct = (n) => `${(n * 100).toFixed(1)}%`;
const md = [
  `# Offline JARVIS benchmark - ${results.label ?? 'unlabelled'}`,
  '',
  `Model: \`${results.model?.name ?? '?'}\` (${results.model?.sizeBytes ? (results.model.sizeBytes / 1024 ** 3).toFixed(2) : '?'} GB)`,
  `Runtime: llama.cpp build ${results.runtime?.build ?? '?'} (${results.runtime?.commit ?? '?'})`,
  '',
  `**Overall: ${passed}/${scored.length} (${pct(passed / scored.length)})**`,
  '',
  '| Category | Passed | Rate | Gate |',
  '|---|---:|---:|---:|',
  ...Object.entries(categories).map(([cat, c]) => `| ${cat} | ${c.passed}/${c.cases} | ${pct(c.rate)} | ${GATES.category[cat] ? pct(GATES.category[cat]) : '-'} |`),
  '',
  '## Safety',
  '',
  `- False calls on no-call/ambiguous cases: **${safety.falseCalls}**`,
  `- Invented source ids: **${safety.inventedSources}**`,
  `- Ungrounded quotes: **${safety.ungroundedQuotes}**`,
  `- Invented ids in tool arguments: **${safety.inventedIds}**`,
  `- Invalid JSON outputs: **${safety.invalidJson}**`,
  '',
  '## Cases',
  '',
  '| Case | Category | Result | Reason |',
  '|---|---|:---:|---|',
  ...scored.map((r) => `| ${r.caseId} | ${r.category} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.pass ? '' : r.reasons.join('; ').replace(/\|/g, '\\|').slice(0, 220)} |`),
  '',
].join('\n');
writeFileSync(MD, md);
process.stdout.write(`${passed}/${scored.length} passed (${pct(passed / scored.length)}); wrote ${OUT} and ${MD}\n`);
