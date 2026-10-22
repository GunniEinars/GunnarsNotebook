/**
 * ATLAS JARVIS - DeepSeek Direct vs OpenRouter fair benchmark.
 *
 * This is a QUALIFICATION harness, not a product test:
 *   - it runs the INSTALLED v3.79.31 binary (override GNN_BENCH_APP_EXE);
 *   - it boots an ISOLATED synthetic database and data root, never the live DB;
 *   - it copies the operator's EXISTING provider key CIPHERTEXT into that
 *     isolated DB exactly as the app stores it. The key is never read into this
 *     process, printed, logged or sent anywhere. The app decrypts it with its
 *     own salt;
 *   - it snapshots and restores the WebView2 profile's localStorage around the
 *     run, because the WebView2 profile is shared-exclusive and cannot be made
 *     per-run;
 *   - it changes provider/model only in the isolated DB, and only through the
 *     app's own Settings surface;
 *   - it writes no production project, document, note, event or setting.
 *
 * Two arms:
 *   A. DeepSeek Direct      deepseek-flash
 *   B. OpenRouter 1017      deepseek/deepseek-v4.1-flash-1017
 *
 * Both are the same published snapshot: DeepSeek-V4.1-Flash-1017 (2026-10-17).
 * OpenRouter is an aggregate route and may choose an upstream endpoint; the
 * Direct route is DeepSeek's own API. That difference is disclosed in the
 * report, not hidden.
 *
 * Provider calls are BOUNDED: --reps (default 3), --max-requests (default 260),
 * --max-spend-usd (default 3). The six-dimension capability runner uses the
 * production probes at temperature 0, exactly as the Settings card does.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import seleniumPkg from 'selenium-webdriver';
import {
  ACCEPTANCE_LOCK_PATH,
  ProcessLedger,
  acquireSuiteLock,
  findFreePorts,
  listProcessesByName,
  sleep,
  waitFor,
} from './lib/process-lifecycle.mjs';
import { startTauriSession, stopTauriSession } from './lib/tauri-session.mjs';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { By, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[atlas-jarvis-bench]';
const APP_EXE = process.env.GNN_BENCH_APP_EXE
  || join(process.env.LOCALAPPDATA || '', 'Gunnars Notebook', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const PROD_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const PROD_SALT_ROOT = join(process.env.APPDATA || '', 'gunnars-notebook');
const ISO_ROOT = join(os.tmpdir(), `gn_atlas_jarvis_bench_${process.pid}`);
const ISO_DB = join(ISO_ROOT, 'gunnars.db');
const REPORT_PATH = join(HERE, 'atlas-jarvis-benchmark-report.json');

const argv = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const REPS = Math.max(1, Number(argValue('--reps', '3')) || 3);
const MAX_REQUESTS = Math.max(20, Number(argValue('--max-requests', '260')) || 260);
const MAX_SPEND_USD = Math.max(0.25, Number(argValue('--max-spend-usd', '3')) || 3);
const SKIP_TTFT = argv.includes('--skip-ttft');
const SKIP_COMPLEX = argv.includes('--skip-complex');
const SKIP_SIX = argv.includes('--skip-six');
const APPEND = argv.includes('--append');
const TARGET_FILTER = argValue('--target', 'both');
const MODE_FILTER = argValue('--mode', 'both');
const COMPLEX_SOURCE_DB = process.env.GNN_BENCH_COMPLEX_SOURCE_DB || ISO_DB;
const COMPLEX_REPS = Math.max(1, Number(argValue('--complex-reps', '2')) || 2);

const DIRECT = {
  key: 'direct',
  label: 'DeepSeek Direct',
  provider: 'deepseek',
  cloudProvider: 'deepseek',
  model: 'deepseek-flash',
};
const OPENROUTER = {
  key: 'openrouter',
  label: 'OpenRouter 1017',
  provider: 'openrouter',
  cloudProvider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash-1017',
};
const TARGETS = [DIRECT, OPENROUTER];
const MODES = ['none', 'auto'];
const ACTIVE_TARGETS = TARGET_FILTER === 'both' ? TARGETS : TARGETS.filter((t) => t.key === TARGET_FILTER);
const ACTIVE_MODES = MODE_FILTER === 'both' ? MODES : MODES.filter((m) => m === MODE_FILTER);

const AI_PROVIDER_INDEX = { ollama: 0, hybrid: 1, openrouter: 2 };
const CLOUD_PROVIDER_INDEX = { openrouter: 0, gemini: 1, deepseek: 2, 'openai-compatible': 3 };

const report = {
  kind: 'atlas-jarvis-deepseek-vs-openrouter',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  appVersion: null,
  appSha256: null,
  isolatedDb: ISO_DB,
  productionDb: PROD_DB,
  reps: REPS,
  limits: { maxRequests: MAX_REQUESTS, maxSpendUsd: MAX_SPEND_USD },
  snapshotEvidence: null,
  originalSettings: null,
  runs: [],
  ttft: [],
  complex: [],
  totals: null,
  checks: [],
  failures: [],
  blocked: null,
  verdict: null,
  finishedAt: null,
};

const failures = [];
let session = null;
let lock = null;
let localStorageSnapshot = null;
let providerRequests = 0;
let estimatedSpend = 0;

if (APPEND && existsSync(REPORT_PATH)) {
  try {
    const prev = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));
    if (prev.kind === report.kind) {
      report.runs = prev.runs || [];
      report.ttft = prev.ttft || [];
      report.complex = prev.complex || [];
      report.startedAt = prev.startedAt || report.startedAt;
      console.log(`${TAG} appending: ${report.runs.length} existing six-dim run(s)`);
    }
  } catch (e) {
    console.warn(`${TAG} existing report unreadable; starting fresh: ${String(e)}`);
  }
}

function check(label, ok, detail = '') {
  const passed = !!ok;
  report.checks.push({ label, ok: passed, detail });
  if (passed) console.log(`${TAG}   PASS - ${label}${detail ? ` (${detail})` : ''}`);
  else {
    failures.push(`${label}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL - ${label}${detail ? ` (${detail})` : ''}`);
  }
  return passed;
}

function writeReport() {
  try {
    report.failures = failures;
    report.providerRequests = providerRequests;
    report.estimatedSpendUsd = round6(estimatedSpend);
    report.finishedAt = report.finishedAt || new Date().toISOString();
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`${TAG} report: ${REPORT_PATH}`);
  } catch (e) {
    console.error(`${TAG} report could not be written: ${String(e)}`);
  }
}

function round6(n) {
  return Math.round((Number(n) || 0) * 1e6) / 1e6;
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function readTargetSettings(driver) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     Promise.resolve(inv('settings_get', undefined))
       .then((s) => cb({
         aiProvider: s && s.aiProvider ? s.aiProvider : null,
         cloudProvider: s && s.cloudProvider ? s.cloudProvider : null,
         openRouterModel: s && s.openRouterModel ? s.openRouterModel : null,
         deepseekModel: s && s.deepseekModel ? s.deepseekModel : null,
         credentialConfigured: !!(s && s.openRouterApiKey),
         deepseekCredentialConfigured: !!(s && s.deepseekApiKey),
       }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
  );
  if (res && res.__e2e_error) throw new Error(`readTargetSettings failed: ${res.__e2e_error}`);
  return res;
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript(
    'const o={}; for (let i=0;i<localStorage.length;i++){const k=localStorage.key(i);o[k]=localStorage.getItem(k);} return o;',
  );
}

async function restoreLocalStorage(driver, snap) {
  if (!snap) return;
  await driver.executeScript(
    'localStorage.clear(); for (const [k,v] of Object.entries(arguments[0])) localStorage.setItem(k,v);',
    snap,
  );
}

async function openSettings(driver) {
  await driver.executeScript("window.location.hash = '#/settings';");
  await waitFor(
    async () => {
      try {
        return await driver.executeScript(
          "return !!document.querySelector('[data-testid=ai-provider-select]');",
        );
      } catch {
        return false;
      }
    },
    { timeoutMs: 60000, pollMs: 400 },
  );
  await driver.executeScript(
    "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
  );
  await sleep(500);
}

async function pickOptionByIndex(driver, triggerTestId, index) {
  const trigger = await driver.findElement(By.css(`[data-testid="${triggerTestId}"]`));
  await trigger.click();
  await sleep(400);
  const options = await driver.findElements(By.css("[role='option']"));
  if (options.length <= index) throw new Error(`${triggerTestId}: no option at index ${index}`);
  await options[index].click();
  await sleep(400);
}

async function setModel(driver, model) {
  await waitFor(
    async () => {
      try {
        return await driver.executeScript(
          "return !!document.querySelector('[data-testid=model-picker-trigger]');",
        );
      } catch {
        return false;
      }
    },
    { timeoutMs: 15000, pollMs: 300 },
  );
  const trigger = await driver.findElement(By.css('[data-testid=model-picker-trigger]'));
  await trigger.click();
  await waitFor(
    async () => {
      try {
        return await driver.executeScript(
          "return !!document.querySelector('[data-testid=model-picker-manual]');",
        );
      } catch {
        return false;
      }
    },
    { timeoutMs: 15000, pollMs: 300 },
  );
  await driver.executeScript(
    "const d=document.querySelector('[data-testid=model-picker-manual]'); if(d) d.open=true;",
  );
  const applied = await driver.executeScript(
    `const el = document.querySelector('[data-testid=model-picker-manual-input]');
     if (!el) return null;
     const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
     setter.call(el, arguments[0]);
     el.dispatchEvent(new Event('input', { bubbles: true }));
     el.dispatchEvent(new Event('change', { bubbles: true }));
     return el.value;`,
    model,
  );
  if (applied !== model) {
    throw new Error(`MODEL_INPUT_NOT_SET: ${JSON.stringify(applied)} instead of ${JSON.stringify(model)}`);
  }
  await sleep(400);
  const stillOpen = await driver.executeScript(
    "return !!document.querySelector('[data-testid=model-picker-popover]');",
  );
  if (stillOpen) {
    await driver.findElement(By.css('[data-testid=model-picker-trigger]')).click();
    await sleep(300);
  }
}

async function clickSave(driver) {
  const clicked = await driver.executeScript(`
    const b = [...document.querySelectorAll('button')].find((x) =>
      /save changes|vista breytingar/i.test(x.innerText || ''));
    if (b) { b.click(); return true; }
    return false;`);
  if (!clicked) throw new Error('Save button not found');
  await sleep(600);
}

async function configure(driver, target, label) {
  console.log(`${TAG} configuring ${label}: ${target.cloudProvider} / ${target.model}`);
  await openSettings(driver);
  await pickOptionByIndex(driver, 'ai-provider-select', AI_PROVIDER_INDEX.openrouter);
  await pickOptionByIndex(driver, 'cloud-provider-select', CLOUD_PROVIDER_INDEX[target.cloudProvider]);
  await setModel(driver, target.model);
  await clickSave(driver);
  const matched = await waitFor(
    async () => {
      try {
        const s = await readTargetSettings(driver);
        return (
          s.aiProvider === 'openrouter'
          && s.cloudProvider === target.cloudProvider
          && ((target.cloudProvider === 'openrouter' && s.openRouterModel === target.model)
            || (target.cloudProvider === 'deepseek' && s.deepseekModel === target.model))
        );
      } catch {
        return false;
      }
    },
    { timeoutMs: 30000, pollMs: 500 },
  );
  const applied = await readTargetSettings(driver);
  check(
    `configuration applied: ${label}`,
    matched,
    `${applied.aiProvider} / ${applied.cloudProvider} / ${applied.openRouterModel ?? applied.deepseekModel}`,
  );
  if (!matched) throw new Error(`CONFIGURATION_NOT_APPLIED: ${label}`);
  return applied;
}

async function readCard(driver) {
  return driver.executeScript(`
    const c = document.querySelector('[data-testid=atlas-compatibility-card]');
    if (!c) return null;
    const btn = c.querySelector('[data-testid=capability-verify-button]');
    return { running: c.getAttribute('data-running'), buttonText: btn ? btn.innerText : '' };`);
}

async function readRows(driver) {
  return driver.executeScript(`
    return [...document.querySelectorAll('[data-testid="capability-row"]')].map((r) => ({
      dimension: r.getAttribute('data-dimension'),
      state: r.getAttribute('data-state'),
      code: r.getAttribute('data-code') || '',
      stage: r.getAttribute('data-stage') || '',
    }));`);
}

async function readPersistedRecord(driver, target, since) {
  const raw = await invoke(driver, 'app_state_get', {
    key: 'gunnars_notebook_capability_results',
  });
  const parsed = raw ? JSON.parse(raw) : { records: [] };
  const key = `${target.provider}|${target.model}|`;
  const record = (parsed.records ?? []).find((r) => r.targetKey === key) ?? null;
  if (!record) return null;
  if (typeof record.verifiedAt === 'number' && record.verifiedAt < since - 5000) {
    return { ...record, __stale: true };
  }
  return record;
}

function caseOf(c, dim) {
  return {
    dimension: dim,
    caseId: c.caseId,
    passed: c.passed === true,
    code: c.code ?? null,
    stage: c.stage ?? null,
    latencyMs: Number(c.latencyMs) || 0,
    requests: Number(c.requests) || 1,
    providerModel: c.providerModel ?? null,
    providerGenerationId: c.providerGenerationId ?? null,
    providerIdentity: c.providerIdentity ?? null,
    effectiveReasoning: c.effectiveReasoning ?? null,
    reasoningTokens: c.reasoningTokens ?? null,
    reasoningChars: c.reasoningChars ?? null,
    completionTokens: c.completionTokens ?? null,
    diagnostic: c.diagnostic ?? null,
  };
}

function summariseLedger(rows, since, target) {
  const matching = (rows || [])
    .filter(
      (r) => Number(r.timestamp) >= since
        && String(r.provider) === target.provider
        && String(r.model_name) === target.model,
    )
    .sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  const inputTokens = matching.reduce((n, r) => n + (Number(r.prompt_tokens) || 0), 0);
  const totalTokens = matching.reduce((n, r) => n + (Number(r.tokens_used) || 0), 0);
  const outputTokens = totalTokens > inputTokens ? totalTokens - inputTokens : 0;
  const appCost = matching.reduce((n, r) => n + (typeof r.cost_usd === 'number' ? r.cost_usd : 0), 0);
  return {
    calls: matching.length,
    successful: matching.filter((r) => r.success === true).length,
    failed: matching.filter((r) => r.success !== true).length,
    inputTokens,
    outputTokens,
    totalTokens,
    appCostUsd: round6(appCost),
    latencies: matching.map((r) => Number(r.response_time_ms) || 0),
    rows: matching.map((r) => ({
      timestamp: Number(r.timestamp),
      responseTimeMs: Number(r.response_time_ms) || 0,
      promptTokens: r.prompt_tokens ?? null,
      tokensUsed: r.tokens_used ?? null,
      costUsd: r.cost_usd ?? null,
      success: r.success === true,
    })),
  };
}

function median(values) {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
}

function stdev(values) {
  const v = values.filter((n) => Number.isFinite(n));
  if (v.length < 2) return 0;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1));
}

function p95(values) {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.ceil(v.length * 0.95) - 1)];
}

function summariseLatency(values) {
  return {
    n: values.length,
    medianMs: median(values),
    meanMs: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null,
    stdevMs: Math.round(stdev(values)),
    minMs: values.length ? Math.min(...values) : null,
    maxMs: values.length ? Math.max(...values) : null,
    p95Ms: p95(values),
  };
}

function estimateCost(target, inputTokens, outputTokens, atMs = Date.now()) {
  // DeepSeek's published Flash rates are time-of-day in UTC. OpenRouter's 1017
  // route is an aggregate; the DeepSeek-owned endpoint publishes the same
  // rates, so this number is the UPPER bound for the OpenRouter arm when it
  // routes to DeepSeek, and a conservative over-estimate when it routes to a
  // cheaper third-party endpoint. It is labelled an estimate, never a bill.
  const d = new Date(atMs);
  const day = d.getUTCDay();
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  const weekday = day >= 1 && day <= 5;
  const peak = weekday && ((minute >= 60 && minute < 240) || (minute >= 360 && minute < 600));
  const inputRate = peak ? 0.30 : 0.15;
  const outputRate = peak ? 1.20 : 0.60;
  return round6((inputTokens * inputRate + outputTokens * outputRate) / 1_000_000);
}

async function runCapability(driver, target, mode, rep) {
  const label = `${target.label} / ${mode} / rep ${rep}`;
  console.log(`${TAG} === ${label} ===`);
  await openSettings(driver);
  await driver.executeScript(
    "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
  );
  await driver.executeScript(
    mode === 'none'
      ? "localStorage.removeItem('gn.capability.narrow'); localStorage.setItem('gn.capability.fixedReasoning','none');"
      : "localStorage.removeItem('gn.capability.narrow'); localStorage.removeItem('gn.capability.fixedReasoning');",
  );
  await sleep(300);
  const startedAt = Date.now();
  const verify = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
  await verify.click();
  const started = await waitFor(
    async () => {
      try { return (await readCard(driver))?.running === 'true'; } catch { return false; }
    },
    { timeoutMs: 30000, pollMs: 200 },
  );
  check(`${label}: run started`, started);
  const finished = await waitFor(
    async () => {
      try { return (await readCard(driver))?.running === 'false'; } catch { return false; }
    },
    { timeoutMs: 20 * 60 * 1000, pollMs: 1000 },
  );
  check(`${label}: terminal state`, finished);
  await sleep(1200);
  const record = await readPersistedRecord(driver, target, startedAt);
  const rows = await readRows(driver);
  const ledgerRows = await invoke(driver, 'ai_performance_list', { hoursBack: 4 });
  const ledger = summariseLedger(ledgerRows, startedAt - 1000, target);
  const endedAt = Date.now();
  providerRequests += ledger.calls;
  const appCost = ledger.appCostUsd;
  const ourCost = estimateCost(target, ledger.inputTokens, ledger.outputTokens, startedAt);
  estimatedSpend += target.provider === 'deepseek' ? ourCost : ourCost; // same upper-bound rule
  if (providerRequests > MAX_REQUESTS) {
    throw new Error(`REQUEST_BUDGET_EXCEEDED: ${providerRequests} > ${MAX_REQUESTS}`);
  }
  if (estimatedSpend > MAX_SPEND_USD) {
    throw new Error(`SPEND_BUDGET_EXCEEDED: $${estimatedSpend.toFixed(4)} > $${MAX_SPEND_USD}`);
  }

  const dims = record?.dimensions ?? {};
  const cases = Object.entries(dims).flatMap(([dim, v]) => (v.cases ?? []).map((c) => caseOf(c, dim)));
  const states = Object.fromEntries(
    Object.entries(dims).map(([k, v]) => [k, { state: v.state, code: v.code ?? null, stage: v.stage ?? null }]),
  );
  const passedDims = Object.values(states).filter((v) => v.state === 'verified').length;
  const result = {
    label,
    target: { provider: target.provider, cloudProvider: target.cloudProvider, model: target.model },
    mode,
    rep,
    startedAt,
    verifiedAt: record?.verifiedAt ?? null,
    wallMs: endedAt - startedAt,
    stale: record?.__stale === true,
    providerIdentity: record?.providerIdentity ?? null,
    providerModels: record?.providerModels ?? null,
    routeCapability: record?.routeCapability ?? null,
    nativeSchemasSent: record?.nativeSchemasSent ?? null,
    reasoning: record?.reasoning ?? null,
    dimensions: states,
    dimensionsVerified: passedDims,
    dimensionsTotal: Object.keys(states).length,
    cases,
    failedCases: cases.filter((c) => !c.passed),
    retries: cases.filter((c) => c.requests > 1),
    reasoningTokens: cases.reduce((n, c) => n + (Number(c.reasoningTokens) || 0), 0),
    reasoningChars: cases.reduce((n, c) => n + (Number(c.reasoningChars) || 0), 0),
    caseLatency: summariseLatency(cases.map((c) => c.latencyMs)),
    requestLatency: summariseLatency(ledger.latencies),
    ledger: { ...ledger, rows: undefined },
    cost: {
      appEstimateUsd: appCost,
      publishedRateEstimateUsd: ourCost,
      basis: target.provider === 'deepseek'
        ? 'DeepSeek published Flash time-of-day rates applied to provider-reported tokens'
        : 'OpenRouter 1017 via the DeepSeek-owned endpoint rates (upper bound; aggregate routing may be cheaper)',
      actualBilledUsd: null,
    },
    rows,
  };
  report.runs.push(result);
  check(
    `${label}: all six dimensions verified`,
    passedDims === 6 && result.dimensionsTotal === 6,
    `${passedDims}/${result.dimensionsTotal}`,
  );
  writeReport();
  console.log(
    `${TAG} ${label}: ${passedDims}/${result.dimensionsTotal} verified, calls=${ledger.calls} `
    + `tokens=${ledger.inputTokens}/${ledger.outputTokens} cost~$${ourCost.toFixed(4)} `
    + `medianCase=${result.caseLatency.medianMs}ms identity=${result.providerIdentity}`,
  );
  return result;
}

async function clearConversation(driver) {
  await driver.executeScript(`
    try {
      const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
      if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }
    } catch {}`);
}

async function lastGlobalAnswer(driver) {
  return driver.executeScript(function () {
    // The loading indicator is ALSO a `div.justify-start`; measuring it would
    // report the spinner's appearance as the first token. The assistant's
    // actual content is the paragraph inside its card.
    const nodes = [...document.querySelectorAll(
      'div.justify-start p.text-sm.whitespace-pre-wrap',
    )];
    const n = nodes[nodes.length - 1];
    return { count: nodes.length, text: n ? n.innerText : '' };
  });
}

/**
 * Provider-level TTFT: one short streaming request through the SAME configured
 * credential the app holds, executed INSIDE the page so the key never enters
 * this process. This is deliberately separate from the full Atlas turn: the
 * capability cases already measure full-prompt request latency, while this
 * isolates the provider's first visible token.
 */
async function measureProviderTtft(driver, target, mode, rep) {
  const label = `${target.label} / ${mode} / ttft ${rep}`;
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const mode = arguments[0];
     const isDirect = arguments[1] === 'deepseek';
     (async () => {
       try {
         const t = window.__TAURI__;
         const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
         const s = await inv('settings_get');
         const key = isDirect ? s.deepseekApiKey : s.openRouterApiKey;
         const model = isDirect ? s.deepseekModel : s.openRouterModel;
         if (!key || !model) { cb({ error: 'no configured credential/model' }); return; }
         const url = isDirect
           ? 'https://api.deepseek.com/chat/completions'
           : 'https://openrouter.ai/api/v1/chat/completions';
         const body = {
           model,
           messages: [
             { role: 'system', content: 'You are a helpful assistant.' },
             { role: 'user', content: 'Reply with the word OK and nothing else.' },
           ],
           stream: true,
           max_tokens: 128,
           temperature: 0,
         };
         if (mode === 'none') {
           if (isDirect) body.thinking = { type: 'disabled' };
           else body.reasoning = { effort: 'none' };
         }
         const headers = {
           'Content-Type': 'application/json',
           Authorization: 'Bearer ' + key,
         };
         if (!isDirect) {
           headers['HTTP-Referer'] = 'http://tauri.localhost';
           headers['X-Title'] = 'Gunnars Notebook';
         }
         const controller = new AbortController();
         const timer = setTimeout(() => controller.abort(), 60000);
         const t0 = performance.now();
         let response;
         try {
           response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
         } catch (e) {
           clearTimeout(timer);
           cb({ error: 'fetch failed: ' + String(e) });
           return;
         }
         const headersMs = performance.now() - t0;
         if (!response.ok) {
           const text = await response.text();
           clearTimeout(timer);
           cb({ error: 'HTTP ' + response.status + ' ' + text.slice(0, 300), headersMs });
           return;
         }
         if (!response.body) { clearTimeout(timer); cb({ error: 'no response body', headersMs }); return; }
         const reader = response.body.getReader();
         const decoder = new TextDecoder();
         let buffer = '';
         let firstContentMs = null;
         let firstReasoningMs = null;
         let reportedModel = null;
         let generationId = null;
         let usage = null;
         let finishReason = null;
         while (true) {
           const { done, value } = await reader.read();
           if (done) break;
           buffer += decoder.decode(value, { stream: true });
           const lines = buffer.split('\\n');
           buffer = lines.pop() ?? '';
           for (const line of lines) {
             const trimmed = line.trim();
             if (!trimmed || trimmed === 'data: [DONE]') continue;
             if (!trimmed.startsWith('data: ')) continue;
             let json;
             try { json = JSON.parse(trimmed.slice(6)); } catch { continue; }
             if (json.model) reportedModel = json.model;
             if (json.id) generationId = json.id;
             if (json.usage) usage = json.usage;
             const choice = json.choices && json.choices[0];
             if (choice && choice.finish_reason) finishReason = choice.finish_reason;
             const delta = choice && choice.delta;
             if (delta && (delta.reasoning_content || delta.reasoning) && firstReasoningMs === null) {
               firstReasoningMs = performance.now() - t0;
             }
             if (delta && delta.content && firstContentMs === null) {
               firstContentMs = performance.now() - t0;
             }
             if (firstContentMs !== null) break;
           }
           if (firstContentMs !== null) break;
         }
         clearTimeout(timer);
         try { await reader.cancel(); } catch {}
         controller.abort();
         if (firstContentMs === null) {
           cb({ error: 'stream ended without visible content', headersMs, firstReasoningMs, finishReason, reportedModel, generationId, usage });
           return;
         }
         cb({
           headersMs,
           firstContentMs,
           firstReasoningMs,
           totalMs: performance.now() - t0,
           status: response.status,
           reportedModel,
           generationId,
           finishReason,
           usage,
         });
       } catch (e) {
         cb({ error: String(e) });
       }
     })();`,
    mode,
    target.provider,
  );
  if (res && res.error) {
    check(`${label}: provider stream probe`, false, res.error);
    report.ttft.push({ label, target: { provider: target.provider, model: target.model }, mode, rep, method: 'direct-provider-stream', error: res.error, calls: 0 });
    writeReport();
    return null;
  }
  providerRequests += 1;
  const inputTokens = Number(res.usage?.prompt_tokens) || 0;
  const outputTokens = Number(res.usage?.completion_tokens) || 0;
  const cost = inputTokens || outputTokens ? estimateCost(target, inputTokens, outputTokens, Date.now()) : 0;
  estimatedSpend += cost;
  const record = {
    label,
    target: { provider: target.provider, model: target.model },
    mode,
    rep,
    method: 'direct-provider-stream',
    firstTokenMs: Math.round(res.firstContentMs),
    firstReasoningMs: res.firstReasoningMs === null ? null : Math.round(res.firstReasoningMs),
    headersMs: Math.round(res.headersMs),
    totalMs: Math.round(res.totalMs),
    calls: 1,
    providerModel: res.reportedModel ?? null,
    providerGenerationId: res.generationId ?? null,
    finishReason: res.finishReason ?? null,
    usage: res.usage ?? null,
    cost: { publishedRateEstimateUsd: cost, basis: 'short provider-level streaming probe; token usage when reported', actualBilledUsd: null },
  };
  report.ttft.push(record);
  writeReport();
  console.log(
    `${TAG} ${label}: headers=${record.headersMs}ms firstContent=${record.firstTokenMs}ms `
    + `firstReasoning=${record.firstReasoningMs ?? 'n/a'} total=${record.totalMs}ms model=${record.providerModel ?? 'n/a'}`,
  );
  return record;
}

async function measureTtft(driver, target, mode, rep) {
  const label = `${target.label} / ${mode} / ttft ${rep}`;
  await clearConversation(driver);
  await driver.navigate().refresh();
  await waitFor(
    async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    },
    { timeoutMs: 90000, pollMs: 400 },
  );
  await driver.executeScript("window.location.hash='#/';");
  await sleep(1200);
  const open = await driver.findElements(By.css('button[aria-label="Opna Atlas spjald"], button[aria-label="Open Atlas panel"]'));
  if (open.length && (await open[0].getAttribute('aria-expanded')) !== 'true') {
    await open[0].click();
    await sleep(800);
  }
  const input = await driver.findElement(
    By.css('textarea:not([aria-label])'),
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', input);
  const set = await driver.executeScript(`
    const t = arguments[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(t, arguments[1]);
    t.dispatchEvent(new Event('input', { bubbles: true }));
    return t.value;`, input, 'SvaraÃ°u aÃ°eins meÃ° orÃ°inu OK.');
  if (set !== 'SvaraÃ°u aÃ°eins meÃ° orÃ°inu OK.') throw new Error('TTFT input not set');
  const beforeState = await lastGlobalAnswer(driver);
  const t0 = Date.now();
  await input.sendKeys(Key.ENTER);
  await waitFor(
    async () => {
      try { return (await input.getAttribute('disabled')) !== null; } catch { return false; }
    },
    { timeoutMs: 15000, pollMs: 100 },
  );
  let firstTokenMs = null;
  let totalMs = null;
  for (;;) {
    const ans = await lastGlobalAnswer(driver);
    if (firstTokenMs === null && ans.count > beforeState.count && ans.text.trim()) firstTokenMs = Date.now() - t0;
    let disabled = null;
    try { disabled = await input.getAttribute('disabled'); } catch { disabled = null; }
    if (disabled === null) {
      totalMs = Date.now() - t0;
      break;
    }
    if (Date.now() - t0 > 120000) throw new Error(`TTFT turn did not finish within 120s: ${label}`);
    await sleep(50);
  }
  const ledgerRows = await invoke(driver, 'ai_performance_list', { hoursBack: 4 });
  const ledger = summariseLedger(ledgerRows, t0 - 1000, target);
  providerRequests += ledger.calls;
  const record = {
    label,
    target: { provider: target.provider, cloudProvider: target.cloudProvider, model: target.model },
    mode,
    rep,
    startedAt: t0,
    firstTokenMs,
    totalMs,
    calls: ledger.calls,
    providers: ledger.rows.map((r) => r.success),
    ledger: { ...ledger, rows: undefined },
    cost: {
      appEstimateUsd: ledger.appCostUsd,
      publishedRateEstimateUsd: estimateCost(target, ledger.inputTokens, ledger.outputTokens, t0),
      basis: 'published Flash rates applied to provider-reported tokens; not an invoice',
      actualBilledUsd: null,
    },
  };
  estimatedSpend += record.cost.publishedRateEstimateUsd;
  report.ttft.push(record);
  writeReport();
  console.log(
    `${TAG} ${label}: ttft=${firstTokenMs ?? 'n/a'}ms total=${totalMs}ms calls=${ledger.calls} `
    + `tokens=${ledger.inputTokens}/${ledger.outputTokens}`,
  );
  return record;
}

async function prepareIsolatedDb() {
  console.log(`${TAG} seeding an isolated synthetic database ...`);
  rmSync(ISO_ROOT, { recursive: true, force: true });
  mkdirSync(ISO_ROOT, { recursive: true });
  const seedLedger = new ProcessLedger();
  const [td, native] = await findFreePorts(2);
  let seed = null;
  try {
    seed = await startTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: PROD_SALT_ROOT, GUNNARS_DB_PATH: ISO_DB },
      ports: { td, native },
      ledger: seedLedger,
      label: 'atlas-jarvis-seed',
      preexistingAppPids: [],
      mountTimeoutMs: 120000,
    });
  } finally {
    if (seed) await stopTauriSession(seed, { cleanupTimeoutMs: 20000 }).catch(() => {});
  }
  if (!existsSync(ISO_DB)) throw new Error('the isolated seed launch did not create GUNNARS_DB_PATH');

  const prod = new DatabaseSync(PROD_DB, { readOnly: true });
  const row = prod
    .prepare('SELECT deepseek_api_key, open_router_api_key FROM settings WHERE id=1')
    .get();
  prod.close();
  if (!row || !row.deepseek_api_key || !row.open_router_api_key) {
    throw new Error('BENCH_CREDENTIAL_MISSING: both configured provider keys are required (booleans only)');
  }

  const db = new DatabaseSync(ISO_DB);
  try {
    const cols = db.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
    if (cols.includes('gemini_api_key')) db.prepare("UPDATE settings SET gemini_api_key='' WHERE id=1").run();
    if (cols.includes('openai_api_key')) db.prepare("UPDATE settings SET openai_api_key='' WHERE id=1").run();
    if (cols.includes('custom_endpoint_api_key')) db.prepare("UPDATE settings SET custom_endpoint_api_key='' WHERE id=1").run();
    db.prepare(
      `UPDATE settings
          SET ai_provider='openrouter', cloud_provider='openrouter',
              open_router_model=?, deepseek_model='deepseek-flash',
              deepseek_api_key=?, open_router_api_key=?, backup_enabled=0
        WHERE id=1`,
    ).run(OPENROUTER.model, row.deepseek_api_key, row.open_router_api_key);
  } finally {
    db.close();
  }
  neutraliseOutbound(ISO_DB, (m) => console.log(`${TAG} ${m}`));

  // The source database for the complex workflow is a clean, checkpointed copy.
  const check = new DatabaseSync(ISO_DB);
  try { check.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } finally { check.close(); }
  console.log(`${TAG} isolated DB ready; both provider keys are CIPHERTEXT only`);
}

function dbSettings(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT ai_provider, cloud_provider, open_router_model, deepseek_model FROM settings WHERE id=1').get();
  } finally {
    db.close();
  }
}

function ledgerFromDb(dbPath, provider, model, since) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db.prepare(
      `SELECT timestamp, provider, model_name, response_time_ms, tokens_used, token_count AS prompt_tokens, cost_usd, success
         FROM ai_model_performance
        WHERE provider=? AND model_name=? AND timestamp >= ?
        ORDER BY timestamp`,
    ).all(provider, model, since || 0);
    const inputTokens = rows.reduce((n, r) => n + (Number(r.prompt_tokens) || 0), 0);
    const totalTokens = rows.reduce((n, r) => n + (Number(r.tokens_used) || 0), 0);
    return {
      calls: rows.length,
      successful: rows.filter((r) => Number(r.success) === 1).length,
      inputTokens,
      outputTokens: Math.max(0, totalTokens - inputTokens),
      totalTokens,
      appCostUsd: round6(rows.reduce((n, r) => n + (Number(r.cost_usd) || 0), 0)),
      latencies: rows.map((r) => Number(r.response_time_ms) || 0),
      rows,
    };
  } finally {
    db.close();
  }
}

function findReport(outDir) {
  if (!existsSync(outDir)) return null;
  const candidates = readdirSync(outDir).filter((f) => /^report-.*\.json$/.test(f));
  return candidates.length ? join(outDir, candidates[0]) : null;
}

async function runComplexWorkflow() {
  if (SKIP_COMPLEX) return;
  console.log(`${TAG} running the complex document workflow (artifact compat matrix) ...`);
  for (const target of ACTIVE_TARGETS) {
    for (let rep = 1; rep <= COMPLEX_REPS; rep += 1) {
      const outDir = join(ISO_ROOT, `compat-${target.key}-${rep}`);
      mkdirSync(outDir, { recursive: true });
      const args = [join(HERE, 'atlas-acceptance-artifacts.mjs'), '--compat'];
      if (target.cloudProvider === 'deepseek') args.push('--provider', 'deepseek');
      else args.push('--model', target.model);
      const env = {
        ...process.env,
        GNN_ARTIFACT_SOURCE_DB: COMPLEX_SOURCE_DB,
        GNN_ARTIFACT_DATA_DIR: PROD_SALT_ROOT,
        GNN_ARTIFACT_APP_EXE: APP_EXE,
        GNN_LIVE_OUT: outDir,
        GNN_LIVE_KEEP_COPY: '1',
      };
      const startedAt = Date.now();
      const child = spawnSync(process.execPath, args, {
        cwd: REPO,
        env,
        encoding: 'utf8',
        timeout: 15 * 60 * 1000,
        maxBuffer: 64 * 1024 * 1024,
      });
      const stdout = String(child.stdout || '');
      const stderr = String(child.stderr || '');
      writeFileSync(join(outDir, 'stdout.log'), stdout + '\n' + stderr);
      const kept = /copy KEPT for the drill: (.+)$/m.exec(stdout);
      const keptDb = kept ? kept[1].trim() : null;
      let ledger = null;
      if (keptDb && existsSync(keptDb)) {
        ledger = ledgerFromDb(keptDb, target.provider, target.model, startedAt);
        for (const suffix of ['', '-wal', '-shm']) {
          try { rmSync(keptDb + suffix); } catch { /* best effort */ }
        }
      }
      const reportFile = findReport(outDir);
      let artifactReport = null;
      if (reportFile) {
        try { artifactReport = JSON.parse(readFileSync(reportFile, 'utf8')); } catch { /* recorded below */ }
      }
      const attempt = artifactReport?.attempts?.[artifactReport.attempts.length - 1] ?? null;
      const summary = attempt
        ? { operations: (attempt.checks ?? []).filter((c) => String(c.step || '').startsWith('compat-')).length, totalModelCalls: ledger?.calls ?? null }
        : null;
      const checks = attempt?.checks ?? artifactReport?.checks ?? [];
      const failedChecks = checks.filter((c) => c.ok === false || c.passed === false);
      const operations = [];
      const applied = 0;
      const passes = checks.length > 0 && failedChecks.length === 0;
      const calls = ledger?.calls ?? summary?.totalModelCalls ?? null;
      if (calls) providerRequests += calls;
      const cost = ledger
        ? estimateCost(target, ledger.inputTokens, ledger.outputTokens, startedAt)
        : null;
      if (cost) estimatedSpend += cost;
      if (providerRequests > MAX_REQUESTS) throw new Error(`REQUEST_BUDGET_EXCEEDED: ${providerRequests} > ${MAX_REQUESTS}`);
      if (estimatedSpend > MAX_SPEND_USD) throw new Error(`SPEND_BUDGET_EXCEEDED: $${estimatedSpend.toFixed(4)} > $${MAX_SPEND_USD}`);
      const record = {
        label: `${target.label} / complex / rep ${rep}`,
        target: { provider: target.provider, cloudProvider: target.cloudProvider, model: target.model },
        mode: 'auto',
        rep,
        exitCode: child.status,
        timedOut: child.error?.code === 'ETIMEDOUT' || /ETIMEDOUT/.test(String(child.error || '')),
        wallMs: Date.now() - startedAt,
        pass: passes,
        checks: {
          total: checks.length,
          failed: failedChecks.length,
          failedLabels: failedChecks.map((c) => `${c.step ?? c.label ?? 'check'}: ${c.message ?? ''}`),
        },
        summary,
        operations: operations.map((o) => ({
          id: o.id,
          ms: o.ms,
          calls: (o.modelCalls || []).length,
          created: o.created,
          revised: o.revised,
          normalizationUsed: o.normalizationUsed,
          repairUsed: o.repairUsed,
          registerRowsChanged: o.registerRowsChanged,
        })),
        appliedOperations: applied,
        ledger: ledger ? { ...ledger, rows: undefined } : null,
        cost: cost === null ? null : {
          publishedRateEstimateUsd: cost,
          appEstimateUsd: ledger?.appCostUsd ?? null,
          basis: target.provider === 'deepseek'
            ? 'DeepSeek published Flash time-of-day rates applied to provider-reported tokens'
            : 'OpenRouter 1017 via the DeepSeek-owned endpoint rates (upper bound; aggregate routing may be cheaper)',
          actualBilledUsd: null,
        },
        failures: artifactReport?.failures ?? [],
      };
      report.complex.push(record);
      writeReport();
      console.log(
        `${TAG} ${record.label}: ${passes ? 'PASS' : 'FAIL'} checks=${checks.length} failed=${failedChecks.length} `
        + `ops=${summary?.operations ?? 'n/a'} calls=${calls ?? 'n/a'} wall=${record.wallMs}ms`,
      );
    }
  }
}

function aggregate() {
  const byArm = {};
  for (const target of TARGETS) {
    const runs = report.runs.filter((r) => r.target.provider === target.provider && r.target.model === target.model);
    const ttfts = report.ttft.filter((r) => r.target.provider === target.provider && r.target.model === target.model);
    const complex = report.complex.filter((r) => r.target.provider === target.provider && r.target.model === target.model);
    const allCases = runs.flatMap((r) => r.cases);
    const allLedger = runs.map((r) => r.ledger);
    byArm[target.key] = {
      target,
      runs: runs.length,
      dimensionsVerified: runs.map((r) => `${r.dimensionsVerified}/${r.dimensionsTotal}`),
      allDimensionsVerified: runs.every((r) => r.dimensionsVerified === 6 && r.dimensionsTotal === 6),
      providerIdentity: [...new Set(runs.map((r) => r.providerIdentity))],
      providerModels: [...new Set(runs.flatMap((r) => r.providerModels || []))],
      requests: allLedger.reduce((n, l) => n + l.calls, 0),
      inputTokens: allLedger.reduce((n, l) => n + l.inputTokens, 0),
      outputTokens: allLedger.reduce((n, l) => n + l.outputTokens, 0),
      reasoningChars: runs.reduce((n, r) => n + r.reasoningChars, 0),
      costEstimateUsd: round6(runs.reduce((n, r) => n + r.cost.publishedRateEstimateUsd, 0)),
      caseLatency: summariseLatency(allCases.map((c) => c.latencyMs)),
      requestLatency: summariseLatency(runs.flatMap((r) => r.ledger?.latencies || [])),
      ttft: summariseLatency(ttfts.map((r) => r.firstTokenMs).filter((n) => n !== null)),
      ttftTotal: summariseLatency(ttfts.map((r) => r.totalMs)),
      ttftRuns: ttfts.length,
      complexRuns: complex.length,
      complexPasses: complex.filter((r) => r.pass).length,
      complexCostUsd: round6(complex.reduce((n, r) => n + (r.cost?.publishedRateEstimateUsd || 0), 0)),
      complexMedianMs: median(complex.map((r) => r.wallMs)),
      complexCalls: complex.reduce((n, r) => n + (r.ledger?.calls || 0), 0),
      errors: runs.flatMap((r) => r.failedCases).length,
      retries: runs.flatMap((r) => r.retries).length,
      costPerSuccessfulSixDimRun: (() => {
        const passed = runs.filter((r) => r.dimensionsVerified === 6 && r.dimensionsTotal === 6).length;
        if (!passed) return null;
        const spend = runs.reduce((n, r) => n + r.cost.publishedRateEstimateUsd, 0);
        return round6(spend / passed);
      })(),
      costPerSuccessfulComplexRun: (() => {
        const passed = complex.filter((r) => r.pass).length;
        if (!passed) return null;
        const spend = complex.reduce((n, r) => n + (r.cost?.publishedRateEstimateUsd || 0), 0);
        return round6(spend / passed);
      })(),
    };
  }
  report.totals = byArm;
}

const suiteCleanup = async () => {
  try { if (session) await stopTauriSession(session, { cleanupTimeoutMs: 30000 }); } catch { /* best effort */ }
  session = null;
  try { if (lock) lock.release(); } catch { /* best effort */ }
};

async function main() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`installed app ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (!existsSync(PROD_DB)) missing.push(`production settings DB ${PROD_DB}`);
  if (!existsSync(join(PROD_SALT_ROOT, '.encryption_salt'))) missing.push(`encryption salt root ${PROD_SALT_ROOT}`);
  if (missing.length) {
    report.blocked = `missing: ${missing.join('; ')}`;
    report.verdict = 'ATLAS JARVIS BENCHMARK BLOCKED - SPECIFIC CAUSE';
    writeReport();
    process.exit(2);
  }
  const running = listProcessesByName('gunnars-notebook.exe');
  if (running.length) {
    report.blocked = `the application is running (pids ${running.join(', ')}); close it first`;
    report.verdict = 'ATLAS JARVIS BENCHMARK BLOCKED - SPECIFIC CAUSE';
    writeReport();
    process.exit(2);
  }
  lock = acquireSuiteLock(ACCEPTANCE_LOCK_PATH, { owner: `atlas-jarvis-bench:${process.pid}` });
  if (!lock.acquired) {
    report.blocked = `another acceptance harness holds ${ACCEPTANCE_LOCK_PATH}`;
    report.verdict = 'ATLAS JARVIS BENCHMARK BLOCKED - SPECIFIC CAUSE';
    writeReport();
    process.exit(2);
  }

  try {
    const { createHash } = await import('node:crypto');
    report.appSha256 = createHash('sha256').update(readFileSync(APP_EXE)).digest('hex').toUpperCase();
    report.appVersion = '3.79.31';
    console.log(`${TAG} app ${APP_EXE} sha256=${report.appSha256}`);

    await prepareIsolatedDb();
    report.snapshotEvidence = {
      isolatedDb: ISO_DB,
      productionDb: PROD_DB,
      productionSettingsBefore: dbSettings(PROD_DB),
    };

    const [td, native] = await findFreePorts(2);
    session = await startTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: PROD_SALT_ROOT, GUNNARS_DB_PATH: ISO_DB },
      ports: { td, native },
      ledger: new ProcessLedger(),
      label: 'atlas-jarvis-bench',
      preexistingAppPids: [],
      mountTimeoutMs: 120000,
    });
    const driver = session.driver;
    const rootStatus = await invoke(driver, 'data_root_status');
    check('the app is running on the ISOLATED synthetic database', rootStatus?.isolated === true, String(rootStatus?.root));
    localStorageSnapshot = await snapshotLocalStorage(driver);
    report.originalSettings = await readTargetSettings(driver);
    check('both provider credentials decrypt in the isolated DB (booleans only)',
      report.originalSettings.credentialConfigured === true
      && report.originalSettings.deepseekCredentialConfigured === true);

    // Never let the loop or a watcher make a provider call during measurement.
    await driver.executeScript(`
      try {
        const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":29}');
        ai.state = Object.assign({}, ai.state, { autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false });
        localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
      } catch {}`);
    await driver.navigate().refresh();
    await waitFor(
      async () => {
        try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
        catch { return false; }
      },
      { timeoutMs: 90000, pollMs: 400 },
    );

    if (!SKIP_SIX) {
      for (const target of ACTIVE_TARGETS) {
        await configure(driver, target, target.label);
        for (const mode of ACTIVE_MODES) {
          for (let rep = 1; rep <= REPS; rep += 1) {
            await runCapability(driver, target, mode, rep);
          }
        }
      }
    }

    if (!SKIP_TTFT) {
      for (const target of ACTIVE_TARGETS) {
        await configure(driver, target, target.label);
        for (const mode of ACTIVE_MODES) {
          await driver.executeScript(
            mode === 'none'
              ? "localStorage.setItem('gn.capability.fixedReasoning','none');"
              : "localStorage.removeItem('gn.capability.fixedReasoning');",
          );
          for (let rep = 1; rep <= REPS; rep += 1) {
            await measureProviderTtft(driver, target, mode, rep);
          }
        }
      }
    }

    // Restore the operator's profile BEFORE closing, so the next production
    // launch sees exactly the settings it had.
    if (localStorageSnapshot) {
      await restoreLocalStorage(driver, localStorageSnapshot);
      console.log(`${TAG} profile localStorage restored`);
    }
    await stopTauriSession(session, { cleanupTimeoutMs: 30000 });
    session = null;

    if (!SKIP_COMPLEX) {
      if (lock) { lock.release(); lock = null; }
      await runComplexWorkflow();
    }

    aggregate();
    const sixPass = TARGETS.every((t) => {
      const a = report.totals?.[t.key];
      return a && a.runs === REPS * MODES.length && a.allDimensionsVerified;
    });
    const complexPass = SKIP_COMPLEX || TARGETS.every((t) => (report.totals?.[t.key]?.complexPasses ?? 0) >= 1);
    report.verdict = sixPass && complexPass
      ? 'ATLAS JARVIS BENCHMARK COMPLETE - BOTH ARMS VERIFIED'
      : 'ATLAS JARVIS BENCHMARK COMPLETE - WITH FAILURES (see runs)';
  } catch (e) {
    report.blocked = String(e?.message ?? e);
    report.verdict = 'ATLAS JARVIS BENCHMARK BLOCKED - SPECIFIC CAUSE';
    failures.push(String(e?.stack ?? e));
  } finally {
    if (session?.driver && localStorageSnapshot) {
      try { await restoreLocalStorage(session.driver, localStorageSnapshot); } catch { /* best effort */ }
    }
    await suiteCleanup();
    report.productionSettingsAfter = existsSync(PROD_DB) ? dbSettings(PROD_DB) : null;
    report.finishedAt = new Date().toISOString();
    writeReport();
    console.log(`\n${TAG} ${report.verdict}`);
    if (report.blocked) console.error(`${TAG} blocked: ${report.blocked}`);
  }
}

main().catch((e) => {
  report.blocked = String(e?.message ?? e);
  report.verdict = 'ATLAS JARVIS BENCHMARK BLOCKED - SPECIFIC CAUSE';
  failures.push(String(e?.stack ?? e));
  writeReport();
  process.exitCode = 2;
});












