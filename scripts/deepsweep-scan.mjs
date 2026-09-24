#!/usr/bin/env node
/**
 * DeepSweep rescan — the scanner's OWN rules, applied to the whole tree.
 *
 * Why: the DeepSweep extension renders findings into a webview and keeps no
 * list on disk, and its 200-file review cap picks a different subset of the
 * repository on every run (105 … 240 findings with no code change). A security
 * review cannot be reconciled against a number that moves by itself. So this
 * script reads the rules out of the installed extension bundle AS DATA — the
 * bundle is parsed with acorn and never executed — and applies them to the
 * UNION of candidate files, which is every finding any cap ordering could show.
 *
 * Reproduced faithfully from DeepSweep 2.0.2 (`out/extension.js`):
 *   • rules: the AI/agent rules (`Nb`, own `file_globs`) and the traditional
 *     code patterns (`Zt.patterns`, globs from `inferFileGlobs(category)`);
 *   • matching: `new RegExp(rule.regex, 'gim')`, every match is one finding;
 *   • globs: minimatch with `{ matchBase: true, dot: true }`;
 *   • file policy: the exclude globs (`xC`, `AC`), the name-based skip list
 *     (`IC`, `CC`), the 200 KiB size gate and the generated-content heuristic.
 *
 * `.kilo/worktrees/**` (an agent worktree = a second checkout) is counted
 * separately as duplicates rather than mixed into the canonical result.
 *
 * Files over the 200 KiB gate are scanned TOO, as scope `editor-only`: the
 * workspace sweep skips them, but the editor flags a file when it is opened —
 * `agentController.ts` (221 KB) showed findings in the IDE that the first
 * 3.68.0 ledger never listed, because only its smaller worktree copy was under
 * the gate. A ledger that omits what the user sees is not a reconciliation.
 *
 * Usage:
 *   node scripts/deepsweep-scan.mjs [--bundle <extension.js>] [--csv <out.csv>]
 */
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execSync } from 'node:child_process';
import os from 'node:os';
import * as acorn from 'acorn';
import { minimatch } from 'minimatch';

const REPO = join(import.meta.dirname, '..');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const BUNDLE = arg('--bundle')
  ?? join(os.homedir(), '.trae', 'extensions', 'deepsweep-ai.deepsweep-2.0.2-universal', 'out', 'extension.js');
const CSV_OUT = arg('--csv');

if (!existsSync(BUNDLE)) {
  console.error(`DeepSweep bundle not found: ${BUNDLE} (pass --bundle)`);
  process.exit(2);
}

// ── 1. Read the rules out of the bundle, statically ─────────────────────────
const ast = acorn.parse(readFileSync(BUNDLE, 'utf8'), { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });

/** Evaluate a literal-only subtree. Anything dynamic becomes `undefined`. */
function lit(node) {
  if (!node) return undefined;
  switch (node.type) {
    case 'Literal':
      return node.regex ? new RegExp(node.regex.pattern, node.regex.flags) : node.value;
    case 'TemplateLiteral':
      return node.expressions.length === 0 ? node.quasis.map((q) => q.value.cooked).join('') : undefined;
    case 'ArrayExpression':
      return node.elements.map(lit);
    case 'ObjectExpression': {
      const out = {};
      for (const p of node.properties) {
        if (p.type !== 'Property' || p.computed) continue;
        const k = p.key.type === 'Identifier' ? p.key.name : p.key.value;
        out[k] = lit(p.value);
      }
      return out;
    }
    case 'UnaryExpression':
      return node.operator === '-' && node.argument.type === 'Literal' ? -node.argument.value : undefined;
    case 'CallExpression': // Object.freeze([...])
    case 'NewExpression': // new Set([...])
      return node.arguments.length === 1 ? lit(node.arguments[0]) : undefined;
    default:
      return undefined;
  }
}

const declared = new Map();
(function walk(node) {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
    if (!declared.has(node.id.name)) declared.set(node.id.name, []);
    declared.get(node.id.name).push(node.init);
  }
  for (const key of Object.keys(node)) {
    const v = node[key];
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v.type === 'string') walk(v);
  }
})(ast);

function pick(name, test) {
  for (const init of declared.get(name) ?? []) {
    const v = lit(init);
    if (test(v)) return v;
  }
  throw new Error(`could not find "${name}" in the bundle — the scanner version has changed; re-derive the names`);
}

const agentRules = pick('Nb', (v) => Array.isArray(v) && v.some((r) => r && typeof r.id === 'string' && r.id.startsWith('DS-')));
const codeRules = pick('Zt', (v) => v && Array.isArray(v.patterns)).patterns;
const EXCLUDE = [
  ...pick('xC', (v) => Array.isArray(v) && v.includes('**/node_modules/**')),
  ...pick('AC', (v) => Array.isArray(v) && v.includes('**/*.min.js')),
];
const SKIP_NAMES = new Set(pick('IC', (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')));
const SKIP_REGEX = pick('CC', (v) => Array.isArray(v) && v.every((x) => x instanceof RegExp));
const MAX_FILE_SIZE = 200 * 1024; // `MAX_FILE_SIZE=200*1024`
const GENERATED_MIN_CHARS = 2048; // `TC`
const GENERATED_AVG_LINE = 200; // `kC`

/** `inferFileGlobs(category)`, verbatim. */
function inferFileGlobs(category) {
  switch (category) {
    case 'injection':
    case 'xss':
      return ['**/*.{js,ts,jsx,tsx,py,rb,go,rs,java}'];
    case 'path-traversal':
      return ['**/*.{js,ts,py,rb,go,rs}'];
    case 'secrets':
      return ['**/*.{js,ts,py,rb,go,rs,java,env,yaml,yml,json,toml}'];
    case 'crypto':
      return ['**/*.{js,ts,py,rb,go,rs,java}'];
    case 'deserialization':
      return ['**/*.{js,ts,py,rb,java}'];
    default:
      return ['**/*'];
  }
}

const rules = [
  ...agentRules.filter((r) => r && r.id && r.regex).map((r) => ({
    id: r.id, severity: r.severity, category: r.category, name: r.name ?? r.description_short, regex: r.regex,
    globs: Array.isArray(r.file_globs) && r.file_globs.length ? r.file_globs : ['**/*'],
  })),
  ...codeRules.map((r) => ({
    id: r.id, severity: r.severity, category: r.category, name: r.message, regex: r.pattern, globs: inferFileGlobs(r.category),
  })),
];
const compiled = rules.map((r) => {
  try {
    return { ...r, re: new RegExp(r.regex, 'gim') };
  } catch {
    return null; // the extension drops a rule whose regex does not compile, too
  }
}).filter(Boolean);

// ── 2. Candidate files (the union of every cap ordering) ────────────────────
// `mu()` wraps each glob in try/catch and treats an invalid one as no match.
const mm = (p, g) => {
  if (typeof g !== 'string' || !g) return false;
  try { return minimatch(p, g, { matchBase: true, dot: true }); } catch { return false; }
};
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const rel = relative(REPO, abs).replace(/\\/g, '/');
    let st;
    try { st = statSync(abs); } catch { continue; }
    if (st.isDirectory()) {
      if (EXCLUDE.some((g) => mm(`${rel}/x`, g))) continue;
      walk(abs);
    } else {
      if (EXCLUDE.some((g) => mm(rel, g))) continue;
      if (SKIP_NAMES.has(name) || SKIP_REGEX.some((re) => re.test(name))) continue;
      files.push({ rel, scope: st.size > MAX_FILE_SIZE ? 'editor-only' : 'workspace' });
    }
  }
})(REPO);

let tracked = new Set();
try {
  tracked = new Set(execSync('git ls-files', { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean));
} catch {}

function looksGenerated(text) {
  if (text.length < GENERATED_MIN_CHARS) return false;
  const lines = text.split('\n');
  return text.length / Math.max(lines.length, 1) > GENERATED_AVG_LINE;
}

// ── 3. Match ────────────────────────────────────────────────────────────────
const findings = [];
for (const { rel, scope } of files) {
  const applicable = compiled.filter((r) => r.globs.some((g) => mm(rel, g)));
  if (!applicable.length) continue;
  let text;
  try { text = readFileSync(join(REPO, rel), 'utf8'); } catch { continue; }
  if (text.includes('\u0000') || looksGenerated(text)) continue;
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const lineOf = (idx) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= idx) lo = mid; else hi = mid - 1; }
    return [lo + 1, idx - lineStarts[lo] + 1];
  };
  for (const r of applicable) {
    r.re.lastIndex = 0;
    let m, n = 0;
    while ((m = r.re.exec(text)) !== null && ++n < 1e5) {
      if (m[0].length === 0) r.re.lastIndex++;
      const [line, column] = lineOf(m.index);
      findings.push({
        rule: r.id, severity: r.severity, category: r.category, file: rel, line, column,
        match: m[0].replace(/\s+/g, ' ').slice(0, 60),
        worktree: rel.startsWith('.kilo/worktrees/'),
        tracked: tracked.has(rel),
        scope,
      });
    }
  }
}

// ── 4. Report ───────────────────────────────────────────────────────────────
const canonical = findings.filter((f) => !f.worktree);
const by = (arr, key) => arr.reduce((acc, f) => ((acc[f[key]] = (acc[f[key]] ?? 0) + 1), acc), {});
console.log(`DeepSweep rescan — ${compiled.length} rules (${agentRules.length} agent + ${codeRules.length} code), ${files.length} candidate files`);
console.log(`findings: ${findings.length} total, ${canonical.length} canonical, ${findings.length - canonical.length} worktree duplicates`);
console.log('canonical by scope:', by(canonical, 'scope'), '— editor-only = files over the 200 KiB workspace gate');
console.log('canonical by severity:', by(canonical, 'severity'));
console.log('canonical by rule:', by(canonical, 'rule'));

/**
 * The disposition CLASS of a finding, from where it lives and what the rule
 * matches. Every class below was established by tracing real instances to
 * source (docs/DEEPSWEEP_RECONCILIATION.md); a finding in PRODUCTION code under
 * a rule not listed here comes out as REVIEW-REQUIRED, never as a pass.
 */
function classify(f) {
  if (f.worktree) return ['DUPLICATE', 'Byte-identical copy in an agent worktree (a second checkout); same root cause as the canonical file.'];
  const file = f.file;
  if (/^\.e2e-tauri\/driver\//.test(file)) {
    return ['THIRD-PARTY-DOWNLOAD', 'The downloaded msedgedriver bundle (git-ignored vendor files); never tracked, never shipped.'];
  }
  if (/\.md$/i.test(file)) return ['DOCUMENTATION-ONLY', 'Prose in a Markdown document; not executable, not loaded at runtime.'];
  if (/(^|\/)tests\/|\.test\.tsx?$|^\.e2e-tauri\//.test(file) || (file === 'src-tauri/src/encryption.rs' && f.rule === 'DS-SEC-007')) {
    return ['TEST-ONLY', 'Test fixture, negative-test canary or native-harness test double; never shipped in the app.'];
  }
  if (/^scripts\//.test(file)) return ['DEV-TOOLING', 'Developer/benchmark script; not part of the shipped application.'];
  if (/^sql-injection-/.test(f.rule)) return ['SCANNER-FALSE-POSITIVE', 'Matches English verbs in strings or parameterised SQL (values bound, `+ 1` is column arithmetic); no SQL is built from input.'];
  if (f.rule === 'zip-slip') return ['SCANNER-FALSE-POSITIVE', 'Matches the substring "extract(" (function names); no archive extraction.'];
  if (f.rule === 'DS-PI-006') return ['SCANNER-FALSE-POSITIVE', 'Long path-like runs match the base64 alphabet; decoded they are not text.'];
  if (f.rule === 'http-to-https') return ['INTENTIONAL', 'XML/OOXML namespace URIs (spec-mandated http) or loopback URLs.'];
  if (f.rule === 'insecure-random') return ['INTENTIONAL', 'Math.random for UI/entity ids, jitter and correlation ids — no security context.'];
  return ['REVIEW-REQUIRED', 'Production code under a rule with no established disposition — trace it to source.'];
}

if (CSV_OUT) {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const rows = ['rule_id,severity,category,file,line,column,matched_construct_60,tracked,worktree,class,disposition,scope'];
  let vendor = 0;
  for (const f of findings) {
    const [cls, why] = classify(f);
    // Counted above, not listed: git-ignored vendor text would bury the ledger.
    if (cls === 'THIRD-PARTY-DOWNLOAD') { vendor++; continue; }
    rows.push([f.rule, f.severity, f.category, q(f.file), f.line, f.column, q(f.match), f.tracked ? 'yes' : 'no', f.worktree ? 'yes' : 'no', cls, q(why), f.scope].join(','));
  }
  const classes = by(findings.filter((f) => !f.worktree).map((f) => ({ ...f, cls: classify(f)[0] })), 'cls');
  console.log('canonical by class:', classes);
  writeFileSync(CSV_OUT, rows.join('\n') + '\n');
  console.log(`ledger written: ${CSV_OUT} (${vendor} THIRD-PARTY-DOWNLOAD finding(s) counted, not listed)`);
}
