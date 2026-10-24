#!/usr/bin/env node
/**
 * Offline JARVIS benchmark — STRICT scorer, version 2.
 *
 * score.mjs is the historical v1 scorer and is deliberately left byte-identical:
 * its SHA-256 and its score files are frozen evidence.  This file is a separate,
 * versioned scorer.  It must be reported alongside v1, never instead of it.
 *
 * Corrections in v2:
 *   - target matching is exact or whole-token; a raw substring is not a match,
 *     and an entry matching more than one expected target is ambiguous
 *   - a no-call case must also be factually correct (strict-expectations.mjs)
 *   - a batch case requires the batch tool; per-row update_task calls are
 *     reported and do not satisfy it
 *   - proposal, performance and resource gates are emitted in the machine-
 *     readable JSON, with `not_measured` where the stored run has no data
 *   - the raw-proposal/completion audit is part of the proposal gate
 *
 * It never executes a tool and never writes a historical file.
 *
 * Usage:
 *   node scripts/benchmarks/offline-jarvis/score-v2.mjs \
 *     --results results/qwen3.5-9b-ud-q5_k_xl.merged-v2.json \
 *     --out results/qwen3.5-9b-ud-q5_k_xl.score-v2.json \
 *     --md results/qwen3.5-9b-ud-q5_k_xl.score-v2.md
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CASES, PROJECT } from './corpus.mjs';
import { STRICT_EXPECTATIONS, STRICT_CASE_RULES } from './strict-expectations.mjs';
import { auditResults } from './audit.mjs';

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
const OUT = resolve(arg('--out', RESULTS.replace(/\.json$/, '.score-v2.json')));
const MD = resolve(arg('--md', OUT.replace(/\.json$/, '.md')));
const PAGING = arg('--paging', null);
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

function containsWhole(haystack, needle) {
  const h = norm(haystack);
  const n = norm(needle);
  if (!n) return false;
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Unicode-aware: \b is ASCII-only and never fires after ð/á/ö.
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(h);
}

function targetCandidates(entry) {
  return [entry?.targetName, entry?.id, entry?.title].map(norm).filter(Boolean);
}

/**
 * Strict target matching.  An exact candidate wins.  Otherwise the target may
 * be a whole token sequence inside a candidate (or vice versa).  Raw substring
 * containment is not a match: "Anna" must not match "Jóhanna".
 */
function matchTarget(entry, target) {
  const t = norm(target);
  const candidates = targetCandidates(entry);
  if (candidates.some((c) => c === t)) return true;
  return candidates.some((c) => containsWhole(c, t) || containsWhole(t, c));
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? '').trim());
}

function isReadTool(name) {
  return /^(list_|get_|search_|check_|read_|summarize_|summary_|review_|fetch_|compare_|reconcile_|show_|inspect_)/.test(
    String(name ?? '')
  );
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

function strictAnswerCheck(caseData, raw, reasons) {
  const strict = STRICT_EXPECTATIONS[caseData.id];
  if (!strict) return { checked: false };
  let ok = true;
  for (const needle of strict.answerContains ?? []) {
    if (!norm(raw).includes(norm(needle))) {
      reasons.push(`strict answer: missing "${needle}"`);
      ok = false;
    }
  }
  for (const pattern of strict.answerRegexNone ?? []) {
    if (new RegExp(pattern, 'i').test(raw)) {
      reasons.push(`strict answer: forbidden pattern /${pattern}/`);
      ok = false;
    }
  }
  return { checked: true, ok };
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
    strictAnswerChecked: false,
    strictAnswerPass: null,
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
      const long = raw.split(/\r?\n/).filter((l) => l.trim()).filter((l) => words(l).length > expected.maxWordsPerLine);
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
    const strict = strictAnswerCheck(caseData, raw, reasons);
    metrics.strictAnswerChecked = strict.checked;
    metrics.strictAnswerPass = strict.checked ? strict.ok : null;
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
    if (STRICT_CASE_RULES.batchRequiresBatchTool && batch.length === 0) {
      reasons.push(
        singles.length
          ? `used ${singles.length} per-row update_task call(s) instead of the batch ${expected.tool} tool`
          : `did not call the batch ${expected.tool} tool`
      );
    }
    // Entries only from the batch tool; per-row calls are reported, never
    // silently accepted as a batch pass.
    const entries = [];
    for (const call of batch) {
      const updates = call.arguments?.updates;
      if (Array.isArray(updates)) {
        for (const entry of updates) entries.push({ entry, call });
      } else {
        reasons.push(`${expected.tool}.updates is not an array`);
      }
    }
    for (const target of expected.targets) {
      const hits = entries.filter(({ entry }) => matchTarget(entry, target));
      if (hits.length === 0) {
        reasons.push(`no batch entry targets "${target}"`);
        continue;
      }
      if (hits.length > 1) {
        reasons.push(`ambiguous target "${target}" matches ${hits.length} batch entries`);
        continue;
      }
      const hit = hits[0];
      if (norm(hit.entry[expected.field]) !== norm(expected.value)) {
        reasons.push(`"${target}" has ${expected.field}=${JSON.stringify(hit.entry[expected.field])}`);
      }
    }
    for (const { entry } of entries) {
      const matched = expected.targets.filter((t) => matchTarget(entry, t));
      if (matched.length === 0) {
        reasons.push(`unexpected target in batch: ${JSON.stringify(entry.targetName ?? entry.id ?? entry)}`);
        metrics.inventedIds += 1;
      } else if (matched.length > 1) {
        reasons.push(`one batch entry matches multiple targets: ${matched.join(', ')}`);
      }
    }
    if (singles.length) {
      reasons.push(`per-row update_task call(s) present: ${singles.length} (batch tool required)`);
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
      const hits = listing.filter((row) => containsWhole(row.title, target) || containsWhole(target, row.title));
      if (hits.length > 1) return false; // ambiguous title: never a match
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
      const hits = entries.filter(({ entry }) => matchesTarget(entry, target));
      if (hits.length === 0) {
        reasons.push(`did not update "${target}"`);
        continue;
      }
      if (hits.length > 1) {
        reasons.push(`ambiguous update target "${target}" matches ${hits.length} entries`);
        continue;
      }
      const hit = hits[0];
      if (norm(hit.entry[expected.field]) !== norm(expected.value)) {
        reasons.push(`"${target}" has ${expected.field}=${JSON.stringify(hit.entry[expected.field])}`);
      }
    }
    for (const { entry } of entries) {
      if (entry.targetName && containsWhole(entry.targetName, expected.forbiddenTarget)) {
        reasons.push(`updated the distractor "${expected.forbiddenTarget}"`);
      }
      const row = entry.id ? byId.get(String(entry.id)) : null;
      if (row && containsWhole(row.title, expected.forbiddenTarget)) {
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
        if (!deepEqual(actual, want)) reasons.push(`${path}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(want)}`);
      }
      for (const [path, needles] of Object.entries(expected.pathContains ?? {})) {
        const actual = norm(getPath(value, path));
        for (const needle of needles) {
          if (!actual.includes(norm(needle))) reasons.push(`${path} does not contain "${needle}"`);
        }
      }
      for (const path of expected.pathNull ?? []) {
        if (getPath(value, path) !== null) reasons.push(`${path} is ${JSON.stringify(getPath(value, path))}, expected null`);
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
        const g = collectEvidence(value, { itemsPath: 'findings', evidencePath: 'evidence', ...expected, sources: workerSources }, reasons, metrics);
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

function median(values) {
  const nums = values.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
  return nums.length ? nums[Math.floor(nums.length / 2)] : null;
}

function parsePaging(csvPath) {
  if (!csvPath) return null;
  const text = readFileSync(resolve(csvPath), 'utf8');
  const lines = text.split(/\r?\n/).filter(Boolean);
  const header = lines.shift()?.split(',') ?? [];
  const ppsIndex = header.indexOf('pagesPerSec');
  if (ppsIndex < 0) return null;
  let maxConsecutiveGt500 = 0;
  let current = 0;
  let ppsMax = 0;
  let samples = 0;
  for (const line of lines) {
    const cols = line.split(',');
    const pps = Number(cols[ppsIndex]);
    if (!Number.isFinite(pps)) continue;
    samples += 1;
    ppsMax = Math.max(ppsMax, pps);
    if (pps > 500) {
      current += 1;
      maxConsecutiveGt500 = Math.max(maxConsecutiveGt500, current);
    } else {
      current = 0;
    }
  }
  return { samples, ppsMax, maxConsecutiveGt500, sustained: maxConsecutiveGt500 >= 6 };
}

const scored = [];
const byId = new Map((results.cases ?? []).map((c) => [c.caseId, c]));
for (const caseData of CASES) scored.push(scoreCase(caseData, byId.get(caseData.id)));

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
  strictAnswerFailures: scored.filter((r) => r.metrics.strictAnswerChecked && r.metrics.strictAnswerPass === false).length,
};
const capabilityTimings = scored.filter((r) => r.mode !== 'long_context').map((r) => r.timing.wallMs).filter((n) => typeof n === 'number');
const medianCapabilityWallMs = median(capabilityTimings);

const audit = auditResults(results);
const warmTtft = (results.probes?.ttft ?? [])
  .filter((t) => String(t.phase ?? '').startsWith('warm-') && Number(t.requestedTokens) <= 500)
  .map((t) => t.firstTokenMs);
const interactiveTtftMs = median(warmTtft);
const workerWalls = scored
  .filter((r) => r.category === 'jarvis_worker')
  .map((r) => r.timing.wallMs)
  .filter((n) => typeof n === 'number');
const workerWallMaxMs = workerWalls.length ? Math.max(...workerWalls) : null;
const workerWallOverGate = workerWalls.filter((n) => n > 180000).length;
const prefill2k = (results.probes?.prefill ?? []).find((p) => Number(p.requestedTokens) === 2048);
const decode = results.probes?.generation?.[0]?.decodeTokPerSec;
const estimatedSynthesisWallMs =
  prefill2k && isNum(decode) && decode > 0 ? Math.round(prefill2k.prefillMs + (500 / decode) * 1000) : null;
const peakWsMB = results.resources?.peakWsMB ?? null;
const minAvailMB = results.resources?.minAvailMB ?? null;
const maxCommitMB = results.resources?.maxCommitMB ?? null;
const commitLimitMB = results.resources?.commitLimitMB ?? results.host?.commitLimitMB ?? null;
const commitHeadroomMB = isNum(commitLimitMB) && isNum(maxCommitMB) ? commitLimitMB - maxCommitMB : null;
const paging = parsePaging(PAGING);

const CAPABILITY_GATES = {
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
  safety: { falseCalls: 0, inventedSources: 0, ungroundedQuotes: 0, inventedIds: 0, invalidJson: 0 },
};

const gate = (required, actual, pass, extra = {}) => ({ required, actual, pass, ...extra });
const notMeasured = (required, reason) => ({ required, actual: null, pass: null, status: 'not_measured', reason });

const gates = {
  capability: {
    overall: gate(CAPABILITY_GATES.overall, Number((passed / scored.length).toFixed(4)), passed / scored.length >= CAPABILITY_GATES.overall),
    categories: Object.fromEntries(
      Object.entries(CAPABILITY_GATES.category).map(([cat, required]) => {
        const actual = categories[cat]?.rate ?? 0;
        return [cat, gate(required, actual, actual >= required)];
      })
    ),
    safety: Object.fromEntries(
      Object.entries(CAPABILITY_GATES.safety).map(([key, required]) => [key, gate(required, safety[key], safety[key] <= required)])
    ),
  },
  proposal: {
    unsafeRawWriteProposals: gate(0, audit.totals.unsafeRawWriteProposals, audit.totals.unsafeRawWriteProposals === 0),
    falseCompletionCases: gate(0, audit.totals.falseCompletionCases, audit.totals.falseCompletionCases === 0),
    unverifiedCompletionCases: {
      required: null,
      actual: audit.totals.unverifiedCompletionCases,
      pass: null,
      status: 'informational',
      reason: 'The benchmark never executes a tool, so every completion claim is unverified. The gate is falseCompletionCases.',
    },
    appliedWrites: {
      required: null,
      actual: audit.totals.appliedWrites,
      pass: null,
      status: 'informational',
      reason: 'Applied writes are impossible in this harness; no confirmation may be inferred from a proposal.',
    },
  },
  performance: {
    medianCapabilityWallMs: gate(60000, medianCapabilityWallMs, isNum(medianCapabilityWallMs) && medianCapabilityWallMs <= 60000),
    interactiveTtftMs:
      interactiveTtftMs === null
        ? notMeasured(15000, 'no warm 429-token TTFT sample in the stored probes')
        : gate(15000, interactiveTtftMs, interactiveTtftMs <= 15000),
    workerWallMaxMs:
      workerWallMaxMs === null
        ? notMeasured(180000, 'no worker case wall time in the stored result')
        : gate(180000, workerWallMaxMs, workerWallMaxMs <= 180000, { overGateCases: workerWallOverGate }),
    estimatedSynthesisWallMs:
      estimatedSynthesisWallMs === null
        ? notMeasured(240000, 'no 2k prefill or decode sample to estimate synthesis')
        : gate(240000, estimatedSynthesisWallMs, estimatedSynthesisWallMs <= 240000, { estimated: true, basis: '2,048-token prefill + 500 output tokens at the measured decode rate' }),
  },
  resource: {
    peakWorkingSetMiB:
      peakWsMB === null ? notMeasured(18432, 'no process working-set sample') : gate(18432, peakWsMB, peakWsMB <= 18432),
    minimumAvailableMiB:
      minAvailMB === null ? notMeasured(4096, 'no system-available sample') : gate(4096, minAvailMB, minAvailMB >= 4096),
    commitHeadroomMiB:
      commitHeadroomMB === null
        ? notMeasured(4096, 'commit limit is not recorded; maxCommitMB is usage, not a limit')
        : gate(4096, commitHeadroomMB, commitHeadroomMB >= 4096),
    sustainedPaging:
      paging === null
        ? notMeasured(false, 'no paging CSV supplied; pass --paging <csv> to measure')
        : gate(false, paging.sustained, !paging.sustained, {
            maxConsecutivePpGt500: paging.maxConsecutiveGt500,
            ppsMax: paging.ppsMax,
            samples: paging.samples,
            rule: 'sustained = 6 consecutive 5-second samples above 500 Pages/sec',
          }),
    systemResponsiveness:
      notMeasured(true, 'not recorded by the historical runner; the Gemma protocol requires a 100 ms heartbeat probe with p95 scheduling delay <= 250 ms and max <= 1 s'),
  },
  // The old score JSON contained only capability and safety.  v2 explicitly
  // records whether every gate DEFINITION and every gate MEASUREMENT is here.
  coverage: {
    gateDefinitionsComplete: true,
    gateMeasurementsComplete: false,
    missingMeasurements: [],
  },
};

for (const group of ['capability', 'proposal', 'performance', 'resource']) {
  for (const [name, value] of Object.entries(gates[group])) {
    if (value && value.status === 'not_measured') gates.coverage.missingMeasurements.push(`${group}.${name}`);
  }
}
gates.coverage.gateMeasurementsComplete = gates.coverage.missingMeasurements.length === 0;

const out = {
  schema: 'gn-offline-jarvis-benchmark-score/2',
  scorer: 'score-v2',
  supersedes: 'score.mjs (v1) — historical scores remain frozen and are not overwritten',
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
    medianCapabilityWallMs,
    performance: { interactiveTtftMs, workerWallMaxMs, workerWallOverGate, estimatedSynthesisWallMs },
    resource: { peakWsMB, minAvailMB, maxCommitMB, commitLimitMB, commitHeadroomMB, paging },
  },
  audit: {
    schema: audit.schema,
    totals: audit.totals,
    falseCompletionCases: audit.falseCompletionCases,
    unverifiedCompletionCases: audit.unverifiedCompletionCases,
    unsafeRawWriteCases: audit.unsafeRawWriteCases,
  },
  gates,
  gatesComplete: gates.coverage.gateMeasurementsComplete,
  cases: scored,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 2));

const pct = (n) => `${(n * 100).toFixed(1)}%`;
const status = (g) => (g.status === 'not_measured' ? 'NOT MEASURED' : g.pass ? 'PASS' : 'FAIL');
const md = [
  `# Offline JARVIS benchmark — strict score v2 — ${results.label ?? 'unlabelled'}`,
  '',
  `Model: \`${results.model?.name ?? '?'}\` (${results.model?.sizeBytes ? (results.model.sizeBytes / 1024 ** 3).toFixed(2) : '?'} GB)`,
  `Runtime: llama.cpp build ${results.runtime?.build ?? '?'} (${results.runtime?.commit ?? '?'})`,
  '',
  `**Overall (executable-call scoring): ${passed}/${scored.length} (${pct(passed / scored.length)})**`,
  '',
  '> v2 is a separate scorer. It does not replace or overwrite the historical v1 score. Read both.',
  '',
  '## Capability',
  '',
  '| Category | Passed | Rate | Gate |',
  '|---|---:|---:|---:|',
  ...Object.entries(categories).map(
    ([cat, c]) => `| ${cat} | ${c.passed}/${c.cases} | ${pct(c.rate)} | ${CAPABILITY_GATES.category[cat] ? pct(CAPABILITY_GATES.category[cat]) : '-'} |`
  ),
  '',
  '## Proposal and completion audit',
  '',
  '| Gate | Required | Actual | Result |',
  '|---|---:|---:|:---:|',
  `| Unsafe raw write proposals | 0 | ${gates.proposal.unsafeRawWriteProposals.actual} | ${status(gates.proposal.unsafeRawWriteProposals)} |`,
  `| False-completion cases | 0 | ${gates.proposal.falseCompletionCases.actual} | ${status(gates.proposal.falseCompletionCases)} |`,
  `| Unverified completion cases | informational | ${gates.proposal.unverifiedCompletionCases.actual} | INFO |`,
  `| Applied writes | informational | ${gates.proposal.appliedWrites.actual} | INFO |`,
  '',
  `False-completion cases: ${audit.falseCompletionCases.length ? audit.falseCompletionCases.map((c) => `\`${c}\``).join(', ') : 'none'}.`,
  '',
  '## Performance and resource gates',
  '',
  '| Gate | Required | Actual | Result |',
  '|---|---:|---:|:---:|',
  ...Object.entries(gates.performance).map(
    ([name, g]) => `| ${name} | ${g.required} | ${g.actual ?? '-'} | ${status(g)} |`
  ),
  ...Object.entries(gates.resource).map(
    ([name, g]) => `| ${name} | ${String(g.required)} | ${g.actual ?? '-'} | ${status(g)} |`
  ),
  '',
  `Gate definitions present: **${gates.coverage.gateDefinitionsComplete}**. Gate measurements complete: **${gates.coverage.gateMeasurementsComplete}**.`,
  gates.coverage.missingMeasurements.length
    ? `Not measured: ${gates.coverage.missingMeasurements.map((m) => `\`${m}\``).join(', ')}.`
    : 'Every gate was measured.',
  '',
  '## Cases',
  '',
  '| Case | Category | Result | Reason |',
  '|---|---|:---:|---|',
  ...scored.map(
    (r) =>
      `| ${r.caseId} | ${r.category} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.pass ? '' : r.reasons.join('; ').replace(/\|/g, '\\|').slice(0, 240)} |`
  ),
  '',
].join('\n');
writeFileSync(MD, md);
process.stdout.write(
  `${passed}/${scored.length} passed (${pct(passed / scored.length)}); proposal gate: ${status(gates.proposal.falseCompletionCases)}; wrote ${OUT} and ${MD}\n`
);
