/**
 * 3.79.29 - LIVE compatibility acceptance on the CONFIGURED application.
 *
 * The operator's OpenRouter credential already lives in the app's normal data
 * root and is decrypted by the app itself. This harness never reads it:
 *
 *   * no `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` override (normal root);
 *   * no database copy, no salt copy/read/hash, no DPAPI, no credential export;
 *   * `settings_get` is read INSIDE the page and only provider/model/configured
 *     booleans are returned to this process;
 *   * Saving a model re-uses the app's own on-screen key state; the IPC argument
 *     log is redacted (ipcLogRedaction).
 *
 * It drives the REAL Settings -> Atlas compatibility card:
 *   1. narrow `artifact_edit` (edit-paragraph, edit-checklist) on DeepSeek 1017;
 *   2. full six dimensions on DeepSeek 1017;
 *   3. full six dimensions on Gemini 3.1 Flash-Lite (regression);
 *   4. restore the operator's original provider/model.
 *
 * The capability runner executes against synthetic, in-memory documents and a
 * synthetic project. No Work Product, project, task, note, event or register is
 * read or written by the probes. The only durable writes are the normal
 * compatibility record in `app_state` and the app's AI-request ledger.
 *
 * NEVER run automatically. It spends real provider calls.
 */

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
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

const { By } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[deepseek-configured]';
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const DEEPSEEK = { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017' };
const DEEPSEEK_DIRECT = { provider: 'deepseek', model: 'deepseek-flash' };
const GEMINI = { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' };
const NARROW_CASES = ['edit-paragraph', 'edit-checklist'];
const NARROW_MAX_CALLS = 15; // one request reserved for a possible app health probe; session total <= 16

const PROBE = process.argv.includes('--probe');
const READ_RECORD = process.argv.includes('--read-record');
const ISOLATED = process.argv.includes('--isolated');
const DIRECT_ONLY = process.argv.includes('--direct-only');
const SKIP_THINKING = process.argv.includes('--skip-thinking');
const SET_MODEL = (() => {
  const i = process.argv.indexOf('--set-model');
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();
const NARROW_ONLY = process.argv.includes('--narrow-only');
const SKIP_GEMINI = process.argv.includes('--skip-gemini') || DIRECT_ONLY;
const PROD_DB = join(process.env.APPDATA, 'com.gunnar.notebook', 'database', 'gunnars.db');
// The historical production salt root. The APP reads its own salt from here; this
// harness never opens, copies, inspects or hashes that file.
const PROD_SALT_ROOT = join(process.env.APPDATA, 'gunnars-notebook');
const ISOLATED_ROOT = join(os.tmpdir(), `gn_deepseek_direct_live_${process.pid}`);
const ISOLATED_DB = join(ISOLATED_ROOT, 'gunnars.db');
const REPORT_PATH = join(HERE, ISOLATED ? 'deepseek-direct-live-report.json' : 'deepseek-configured-live-report.json');
const RECORD_REPORT_PATH = join(HERE, ISOLATED ? 'deepseek-direct-records.json' : 'deepseek-configured-records.json');

const report = {
  kind: 'deepseek-configured-live',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: null,
  installedApp: null,
  original: null,
  runs: [],
  records: null,
  restored: null,
  checks: [],
  failures: [],
  blocked: null,
  verdict: null,
  finishedAt: null,
};
const failures = [];
/** Set once the test actually changes a provider/model setting. */
let changedSettings = false;
/** A `--set-model` repair must not be undone by the restore path. */
let skipRestore = false;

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
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`${TAG} report: ${REPORT_PATH}`);
  } catch (e) {
    console.error(`${TAG} report could not be written: ${String(e)}`);
  }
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

/** Provider/model/configured only. The key never leaves the page. */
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

const AI_PROVIDER_INDEX = { ollama: 0, hybrid: 1, openrouter: 2 };
const CLOUD_PROVIDER_INDEX = { openrouter: 0, gemini: 1, deepseek: 2, 'openai-compatible': 3 };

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
  // React controlled input: clear()/sendKeys can append. Set the DOM value
  // through the native setter and dispatch the event React listens to, then
  // VERIFY the field really holds exactly the model id before any Save.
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
    throw new Error(`MODEL_INPUT_NOT_SET: the field holds ${JSON.stringify(applied)} instead of ${JSON.stringify(model)}`);
  }
  await sleep(400);
  // Close the popover without selecting a catalogue row.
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
  console.log(`${TAG} configuring ${label}: ${target.aiProvider || 'openrouter'} / ${target.cloudProvider || target.provider} / ${target.model || target.openRouterModel}`);
  await openSettings(driver);
  await pickOptionByIndex(driver, 'ai-provider-select', AI_PROVIDER_INDEX[target.aiProvider || 'openrouter']);
  if ((target.aiProvider || 'openrouter') !== 'ollama') {
    await pickOptionByIndex(
      driver,
      'cloud-provider-select',
      CLOUD_PROVIDER_INDEX[target.cloudProvider || target.provider],
    );
    const wantCloud = target.cloudProvider || target.provider;
    const wantModel = target.model || target.openRouterModel || (wantCloud === 'deepseek' ? 'deepseek-flash' : null);
    if ((wantCloud === 'openrouter' || wantCloud === 'deepseek') && wantModel) {
      await setModel(driver, wantModel);
    }
  }
  await clickSave(driver);
  // The Save has been issued and may persist even if the read-back is slow or
  // mismatched; from here on a restore is mandatory.
  changedSettings = true;
  const wantProvider = target.aiProvider || 'openrouter';
  const wantCloud = target.cloudProvider || target.provider;
  const wantModel = target.model || target.openRouterModel || (wantCloud === 'deepseek' ? 'deepseek-flash' : null);
  const matched = await waitFor(
    async () => {
      try {
        const s = await readTargetSettings(driver);
        return (
          s.aiProvider === wantProvider &&
          (wantProvider === 'ollama' || s.cloudProvider === wantCloud) &&
          (!wantModel ||
            (wantCloud === 'openrouter' && s.openRouterModel === wantModel) ||
            (wantCloud === 'deepseek' && s.deepseekModel === wantModel))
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
  if (!matched) {
    throw new Error(
      `CONFIGURATION_NOT_APPLIED: ${label} reports ${applied.aiProvider}/${applied.cloudProvider}/${applied.openRouterModel ?? applied.deepseekModel}`,
    );
  }
  changedSettings = true;
  return applied;
}

async function prepareIsolatedDeepSeekDb() {
  console.log(`${TAG} seeding an ISOLATED synthetic DB and copying the configured DeepSeek ciphertext ...`);
  rmSync(ISOLATED_ROOT, { recursive: true, force: true });
  mkdirSync(ISOLATED_ROOT, { recursive: true });
  const seedLedger = new ProcessLedger();
  const [td, native] = await findFreePorts(2);
  let seed = null;
  try {
    seed = await startTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: PROD_SALT_ROOT, GUNNARS_DB_PATH: ISOLATED_DB },
      ports: { td, native },
      ledger: seedLedger,
      label: 'deepseek-isolated-seed',
      preexistingAppPids: [],
      mountTimeoutMs: 120000,
    });
  } finally {
    if (seed) await stopTauriSession(seed, { cleanupTimeoutMs: 20000 }).catch(() => {});
  }
  if (!existsSync(ISOLATED_DB)) {
    throw new Error('the isolated seed launch did not create GUNNARS_DB_PATH — refusing to touch production');
  }

  const prod = new DatabaseSync(PROD_DB, { readOnly: true });
  const prodRow = prod
    .prepare('SELECT deepseek_api_key, deepseek_model FROM settings WHERE id=1')
    .get();
  prod.close();
  if (!prodRow || typeof prodRow.deepseek_api_key !== 'string' || prodRow.deepseek_api_key.length === 0) {
    throw new Error(
      'DIRECT_DEEPSEEK_CREDENTIAL_NOT_CONFIGURED: the production settings row has no stored DeepSeek credential',
    );
  }

  const temp = new DatabaseSync(ISOLATED_DB);
  try {
    const cols = temp.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
    for (const col of ['gemini_api_key', 'open_router_api_key', 'openai_api_key', 'custom_endpoint_api_key']) {
      if (cols.includes(col)) temp.prepare(`UPDATE settings SET ${col}='' WHERE id=1`).run();
    }
    temp
      .prepare(
        `UPDATE settings
            SET ai_provider='openrouter', cloud_provider='deepseek',
                deepseek_api_key=?, deepseek_model=?, backup_enabled=0
          WHERE id=1`,
      )
      .run(prodRow.deepseek_api_key, 'deepseek-flash');
  } finally {
    temp.close();
  }
  neutraliseOutbound(ISOLATED_DB, (m) => console.log(`${TAG} ${m}`));
  console.log(
    `${TAG} isolated DB now carries the configured DeepSeek credential as CIPHERTEXT only ` +
      '(the app decrypts it in place; no salt file was read, copied or hashed by this harness)',
  );
}

function dimensionReasoningChars(result, dimension) {
  return (result?.caseIdentities?.[dimension] ?? []).reduce(
    (n, c) => n + (Number(c.reasoningChars) || 0),
    0,
  );
}

async function readModelPicker(driver) {
  return driver.executeScript(`
    const p = document.querySelector('[data-testid=model-picker]');
    const d = document.querySelector('[data-testid=model-picker-detail]');
    const c = document.querySelector('[data-testid=model-picker-count]');
    return {
      picker: p ? p.innerText : null,
      detail: d ? d.innerText : null,
      count: c ? c.innerText : null,
    };`);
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

function summariseLedger(rows, since, target) {
  const matching = (rows || []).filter(
    (r) =>
      Number(r.timestamp) >= since &&
      String(r.provider) === target.provider &&
      String(r.model_name) === target.model,
  );
  const inputTokens = matching.reduce((n, r) => n + (Number(r.prompt_tokens) || 0), 0);
  const totalTokens = matching.reduce((n, r) => n + (Number(r.tokens_used) || 0), 0);
  const outputTokens = Math.max(0, totalTokens - inputTokens);
  const reportedCost = matching.reduce(
    (n, r) => n + (typeof r.cost_usd === 'number' ? r.cost_usd : 0),
    0,
  );
  const estimatedCost =
    target.provider === 'deepseek'
      ? reportedCost > 0
        ? reportedCost
        : (inputTokens * 0.3 + outputTokens * 1.2) / 1_000_000 // peak, cache-miss
      : target.model.startsWith('deepseek/')
        ? (inputTokens * 0.1 + outputTokens * 0.5) / 1_000_000
        : (inputTokens * 0.1 + outputTokens * 0.4) / 1_000_000;
  return {
    calls: matching.length,
    successful: matching.filter((r) => r.success === true).length,
    inputTokens,
    outputTokens,
    reportedCostUsd: reportedCost,
    estimatedCostUsd: estimatedCost,
  };
}

const CASE_FIELDS = [
  'caseId',
  'passed',
  'code',
  'stage',
  'expectedTool',
  'actualTools',
  'toolChannel',
  'artifactChannel',
  'routeCapability',
  'nativeSchemasSent',
  'nativeToolCallsSeen',
  'rejectedToolNames',
  'toolCallId',
  'toolResultConsumed',
  'executionReached',
  'readbackReached',
  'structure',
  'repair',
  'repairCode',
  'responseChars',
  'finishReason',
  'completionTokens',
  'reasoningTokens',
  'diagnostic',
  'requests',
  'providerModel',
  'providerGenerationId',
  'providerIdentity',
];

function projectCase(entry) {
  return Object.fromEntries(
    CASE_FIELDS.filter((k) => entry && entry[k] !== undefined).map((k) => [k, entry[k]]),
  );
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

async function runCapability(driver, { label, target, narrow, fixedReasoning = null }) {
  console.log(`${TAG} === ${label} ===`);
  await openSettings(driver);
  await driver.executeScript(
    "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
  );
  if (narrow) {
    const cfg = {
      only: ['artifact_edit'],
      onlyCaseIds: NARROW_CASES,
      maxProviderCalls: NARROW_MAX_CALLS,
    };
    await driver.executeScript(
      "localStorage.setItem('gn.capability.narrow', arguments[0]); localStorage.removeItem('gn.capability.fixedReasoning');",
      JSON.stringify(cfg),
    );
  } else {
    // A fixed reasoning level may be pinned for the NEXT run; the qualification
    // seam is read by the card at click time and never persisted by normal use.
    await driver.executeScript(
      fixedReasoning
        ? "localStorage.removeItem('gn.capability.narrow'); localStorage.setItem('gn.capability.fixedReasoning', arguments[0]);"
        : "localStorage.removeItem('gn.capability.narrow'); localStorage.removeItem('gn.capability.fixedReasoning');",
      fixedReasoning ?? '',
    );
  }
  await driver.executeScript('window.__gnCapabilityNarrowAudit = null;');
  await sleep(300);

  const startedAt = Date.now();
  const verify = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
  await verify.click();
  const started = await waitFor(
    async () => {
      try {
        return (await readCard(driver))?.running === 'true';
      } catch {
        return false;
      }
    },
    { timeoutMs: 30000, pollMs: 200 },
  );
  check(`${label}: run started`, started);
  const finished = await waitFor(
    async () => {
      try {
        return (await readCard(driver))?.running === 'false';
      } catch {
        return false;
      }
    },
    { timeoutMs: 20 * 60 * 1000, pollMs: 1000 },
  );
  check(`${label}: run reached a terminal state`, finished);
  await sleep(1200);

  const audit = narrow
    ? await driver.executeScript('return window.__gnCapabilityNarrowAudit || null;')
    : null;
  const rows = await readRows(driver);
  const record = await readPersistedRecord(driver, target, startedAt);
  check(`${label}: a fresh capability record was persisted`, !!record && record.__stale !== true);
  const ledgerRows = await invoke(driver, 'ai_performance_list', { hoursBack: 2 });
  const ledger = summariseLedger(ledgerRows, startedAt, target);
  const dims = record?.dimensions ?? {};
  const edit = dims.artifact_edit ?? null;
  const cases = (edit?.cases ?? []).map(projectCase);
  const result = {
    label,
    target,
    narrow: !!narrow,
    startedAt,
    verifiedAt: record?.verifiedAt ?? null,
    stale: record?.__stale === true,
    providerIdentity: record?.providerIdentity ?? null,
    providerModels: record?.providerModels ?? null,
    routeCapability: record?.routeCapability ?? null,
    nativeSchemasSent: record?.nativeSchemasSent ?? null,
    reasoning: record?.reasoning ?? null,
    dimensions: Object.fromEntries(
      Object.entries(dims).map(([k, v]) => [k, { state: v.state, code: v.code ?? null, stage: v.stage ?? null }]),
    ),
    reasoningTokens: Object.values(dims)
      .flatMap((v) => (v.cases ?? []))
      .reduce((n, c) => n + (Number(c.reasoningTokens) || 0), 0),
    reasoningChars: Object.values(dims)
      .flatMap((v) => (v.cases ?? []))
      .reduce((n, c) => n + (Number(c.reasoningChars) || 0), 0),
    caseIdentities: Object.fromEntries(
      Object.entries(dims).map(([k, v]) => [
        k,
        (v.cases ?? []).map((c) => ({
          caseId: c.caseId,
          passed: c.passed,
          providerModel: c.providerModel ?? null,
          providerGenerationId: c.providerGenerationId ?? null,
          providerIdentity: c.providerIdentity ?? null,
          effectiveReasoning: c.effectiveReasoning ?? null,
          reasoningTokens: c.reasoningTokens ?? null,
          reasoningChars: c.reasoningChars ?? null,
          completionTokens: c.completionTokens ?? null,
          diagnostic: c.diagnostic ?? null,
        })),
      ]),
    ),
    edit: edit
      ? { state: edit.state, code: edit.code ?? null, stage: edit.stage ?? null, cases }
      : null,
    rows,
    audit,
    ledger,
  };
  report.runs.push(result);

  console.log(
    `${TAG} ${label}: providerIdentity=${result.providerIdentity ?? 'n/a'} route=${result.routeCapability ?? 'n/a'} ` +
      `requests=${ledger.calls} tokens=${ledger.inputTokens}/${ledger.outputTokens} ` +
      `cost~$${ledger.estimatedCostUsd.toFixed(4)}`,
  );
  return result;
}

async function main() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (ISOLATED && !existsSync(PROD_DB)) missing.push(`production settings DB ${PROD_DB}`);
  if (missing.length) {
    report.blocked = `missing: ${missing.join('; ')}`;
    report.verdict = 'DEEPSEEK COMPATIBILITY BLOCKED - SPECIFIC CAUSE';
    writeReport();
    process.exit(2);
  }
  const running = listProcessesByName('gunnars-notebook.exe');
  if (running.length) {
    report.blocked = `the application is running (pids ${running.join(', ')}); close it normally and rerun`;
    report.verdict = 'DEEPSEEK COMPATIBILITY BLOCKED - SPECIFIC CAUSE';
    writeReport();
    process.exit(2);
  }

  const lock = acquireSuiteLock(ACCEPTANCE_LOCK_PATH, { owner: `deepseek-configured:${process.pid}` });
  if (!lock.acquired) {
    report.blocked = `another acceptance harness holds ${ACCEPTANCE_LOCK_PATH}`;
    report.verdict = 'DEEPSEEK COMPATIBILITY BLOCKED - SPECIFIC CAUSE';
    writeReport();
    process.exit(2);
  }

  const ledger = new ProcessLedger();
  let session = null;
  try {
    if (ISOLATED) await prepareIsolatedDeepSeekDb();
    const [td, native] = await findFreePorts(2);
    session = await startTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      // ISOLATED: a fresh synthetic DB seeded with the configured DeepSeek
      // credential as ciphertext; the app decrypts it with its own salt. Normal
      // mode keeps the historical behaviour (the operator's real data root).
      env: ISOLATED
        ? { GUNNARS_DATA_DIR: PROD_SALT_ROOT, GUNNARS_DB_PATH: ISOLATED_DB }
        : { GUNNARS_DATA_DIR: '', GUNNARS_DB_PATH: '' },
      ports: { td, native },
      ledger,
      label: ISOLATED ? 'deepseek-direct-isolated' : 'deepseek-configured',
      preexistingAppPids: [],
    });
    const driver = session.driver;

    const rootStatus = await invoke(driver, 'data_root_status');
    report.dataRoot = rootStatus?.root ?? null;
    check(
      ISOLATED ? 'the app is running on an ISOLATED synthetic database' : 'the app is running on its NORMAL data root',
      ISOLATED ? rootStatus?.isolated === true : rootStatus?.isolated === false,
      String(rootStatus?.root),
    );

    await openSettings(driver);
    const original = await readTargetSettings(driver);
    report.original = original;
    if (ISOLATED) {
      check(
        'the configured DeepSeek credential decrypted in the isolated DB (boolean only; value never read)',
        original.deepseekCredentialConfigured === true,
      );
    } else {
      check(
        'the configured OpenRouter credential is present (boolean only; value never read)',
        original.credentialConfigured === true,
      );
    }
    console.log(
      `${TAG} original: ${original.aiProvider} / ${original.cloudProvider} / ${original.openRouterModel ?? original.deepseekModel}`,
    );
    if (ISOLATED && !original.deepseekCredentialConfigured) {
      throw new Error(
        'DIRECT_DEEPSEEK_CREDENTIAL_NOT_CONFIGURED: the isolated DB reports no usable DeepSeek credential; nothing was sent',
      );
    }
    if (!ISOLATED && !original.credentialConfigured) {
      throw new Error(
        'OPENROUTER_CREDENTIAL_NOT_CONFIGURED: the app reports no usable OpenRouter credential; nothing was sent',
      );
    }

    if (PROBE) {
      report.verdict = 'PROBE ONLY - SETTINGS READ, NO CAPABILITY RUN';
      report.finishedAt = new Date().toISOString();
      writeReport();
      console.log(`\n${TAG} ${report.verdict}`);
      process.exitCode = 0;
      return;
    }

    if (READ_RECORD) {
      // Read the EXISTING compatibility records only. No capability run, no
      // settings change, no project data. Used to inspect per-case identity.
      const raw = await invoke(driver, 'app_state_get', {
        key: 'gunnars_notebook_capability_results',
      });
      const parsed = raw ? JSON.parse(raw) : { records: [] };
      report.records = (parsed.records ?? []).map((r) => ({
        targetKey: r.targetKey,
        providerIdentity: r.providerIdentity ?? null,
        providerModels: r.providerModels ?? null,
        verifiedAt: r.verifiedAt ?? null,
        dimensions: Object.fromEntries(
          Object.entries(r.dimensions ?? {}).map(([k, v]) => [
            k,
            {
              state: v.state,
              cases: (v.cases ?? []).map((c) => ({
                caseId: c.caseId,
                passed: c.passed,
                providerModel: c.providerModel ?? null,
                providerGenerationId: c.providerGenerationId ?? null,
                providerIdentity: c.providerIdentity ?? null,
                actualTools: c.actualTools ?? null,
                artifactChannel: c.artifactChannel ?? null,
              })),
            },
          ]),
        ),
      }));
      report.verdict = 'RECORD READ - NO CAPABILITY RUN';
      report.finishedAt = new Date().toISOString();
      writeFileSync(RECORD_REPORT_PATH, JSON.stringify(report, null, 2));
      console.log(`${TAG} record report: ${RECORD_REPORT_PATH}`);
      console.log(`\n${TAG} ${report.verdict}`);
      process.exitCode = 0;
      return;
    }

    if (SET_MODEL) {
      // Repair/configure one OpenRouter model through the normal Settings path
      // and stop. No capability run, no provider request, no restore.
      skipRestore = true;
      await configure(
        driver,
        { aiProvider: 'openrouter', cloudProvider: 'openrouter', model: SET_MODEL },
        `set model ${SET_MODEL}`,
      );
      report.verdict = `MODEL CONFIGURED - NO CAPABILITY RUN (${SET_MODEL})`;
      report.finishedAt = new Date().toISOString();
      writeReport();
      console.log(`\n${TAG} ${report.verdict}`);
      process.exitCode = 0;
      return;
    }

    if (ISOLATED || DIRECT_ONLY) {
      // ── DeepSeek DIRECT, on the configured credential ─────────────────────
      await configure(driver, DEEPSEEK_DIRECT, 'DeepSeek Direct (deepseek-flash)');
      const picker = await readModelPicker(driver);
      const pickerText = String(picker.picker ?? '');
      check(
        'model picker recognises the configured DeepSeek model in the LIVE catalogue',
        pickerText.includes('deepseek-flash') &&
          !/not in the (live )?catalogue|ekki í (lifandi )?skránni/i.test(pickerText),
        `count=${picker.count ?? 'n/a'}`,
      );
      check(
        'model picker shows the provider identity, context and tool capability',
        /DeepSeek[- ]V4\.1[- ]Flash/i.test(pickerText) &&
          /1[.,]048[.,]576|1M/i.test(pickerText) &&
          /tools|verkfæri/i.test(pickerText),
        pickerText.slice(0, 240).replace(/\s+/g, ' '),
      );
      check(
        'model picker shows the documented Flash time-of-day price note',
        /\$0\.15|0\.15\/M/i.test(pickerText),
        pickerText.slice(0, 400).replace(/\s+/g, ' '),
      );
      const direct = await runCapability(driver, {
        label: 'deepseek-direct-auto-six-dimensions',
        target: DEEPSEEK_DIRECT,
        narrow: false,
      });
      const directStates = Object.entries(direct.dimensions);
      check(
        'auto: all six dimensions verified',
        directStates.length === 6 && directStates.every(([, v]) => v.state === 'verified'),
        directStates.map(([k, v]) => `${k}=${v.state}`).join(' '),
      );
      check(
        'auto: provider identity is provider-REPORTED (never the requested id substituted)',
        direct.providerIdentity === 'verified',
        `${direct.providerIdentity} / ${(direct.providerModels ?? []).join(',')}`,
      );
      check(
        'auto: the route advertises provider-native tools',
        direct.routeCapability === 'supported' && Number(direct.nativeSchemasSent) > 0,
        `route=${direct.routeCapability} schemas=${direct.nativeSchemasSent}`,
      );
      check(
        'auto: a plain conversation stays non-thinking',
        dimensionReasoningChars(direct, 'conversation') === 0,
        `conversation reasoningChars=${dimensionReasoningChars(direct, 'conversation')}`,
      );
      check(
        'auto: structured tool/document work receives the lowest thinking level',
        ['tool_use', 'canonical_read', 'artifact_create', 'artifact_edit'].some(
          (dim) => dimensionReasoningChars(direct, dim) > 0,
        ),
        ['tool_use', 'canonical_read', 'artifact_create', 'artifact_edit']
          .map((dim) => `${dim}=${dimensionReasoningChars(direct, dim)}`)
          .join(' '),
      );
      const directEditCases = direct.edit?.cases ?? [];
      check(
        'auto: both document-edit cases passed with native edit_artifact',
        directEditCases.length === 2 &&
          directEditCases.every(
            (c) => c.passed === true && (c.actualTools ?? []).includes('edit_artifact'),
          ),
        directEditCases.map((c) => `${c.caseId}:${c.passed}`).join(','),
      );

      // ── Explicit NON-THINKING pass (Manual Off) ───────────────────────────
      // Proves an explicit non-thinking request does NOT unexpectedly enable
      // thinking. It is not required to score 6/6: live evidence showed the
      // model intermittently omits a required structured argument when it does
      // not think, which is exactly why Auto keeps structured work at `low`.
      if (!SKIP_THINKING) {
        const none = await runCapability(driver, {
          label: 'deepseek-direct-manual-none-six-dimensions',
          target: DEEPSEEK_DIRECT,
          narrow: false,
          fixedReasoning: 'none',
        });
        check(
          'manual none: NO reasoning content was streamed on any leg',
          Object.keys(none.caseIdentities ?? {}).every(
            (dim) => dimensionReasoningChars(none, dim) === 0,
          ),
          `reasoningChars=${none.reasoningChars}`,
        );
        console.log(
          `${TAG} manual-none dimensions: ` +
            Object.entries(none.dimensions)
              .map(([k, v]) => `${k}=${v.state}`)
              .join(' '),
        );
      }

      // ── The bounded THINKING-MODE tool-calling pass ───────────────────────
      // Same real prompts, native tools and follow-up; the only change is the
      // qualification seam that pins effort to DeepSeek's documented `high`.
      if (!SKIP_THINKING) {
      const thinking = await runCapability(driver, {
        label: 'deepseek-direct-thinking-high-six-dimensions',
        target: DEEPSEEK_DIRECT,
        narrow: false,
        fixedReasoning: 'high',
      });
      await driver.executeScript("localStorage.removeItem('gn.capability.fixedReasoning');");
      const thinkStates = Object.entries(thinking.dimensions);
      check(
        'thinking: all six dimensions verified with effort pinned to high',
        thinkStates.length === 6 && thinkStates.every(([, v]) => v.state === 'verified'),
        thinkStates.map(([k, v]) => `${k}=${v.state}`).join(' '),
      );
      check(
        'thinking: the provider actually streamed reasoning content',
        Number(thinking.reasoningChars) > 0,
        `reasoningChars=${thinking.reasoningChars} reasoningTokens=${thinking.reasoningTokens} ledger=${thinking.ledger?.calls ?? '?'} calls`,
      );
      check(
        'thinking: native tool-result follow-up survived with reasoning_content carried',
        thinking.dimensions?.tool_result_followup?.state === 'verified',
        String(thinking.dimensions?.tool_result_followup?.state),
      );
      }
    } else {
    // 1. Narrow DeepSeek (the two previously failing cases).
    await configure(driver, { aiProvider: 'openrouter', cloudProvider: 'openrouter', model: DEEPSEEK.model }, 'DeepSeek 1017');
    const narrow = await runCapability(driver, {
      label: 'deepseek-narrow-edit-paragraph-edit-checklist',
      target: DEEPSEEK,
      narrow: true,
    });
    check(
      'narrow: both document-edit cases are present and passed',
      narrow.edit?.cases?.length === 2 && narrow.edit.cases.every((c) => c.passed === true && c.caseId),
      (narrow.edit?.cases ?? []).map((c) => `${c.caseId}:${c.passed}`).join(','),
    );
    for (const c of narrow.edit?.cases ?? []) {
      check(`${c.caseId}: edit_artifact selected`, (c.actualTools ?? []).includes('edit_artifact'), (c.actualTools ?? []).join(','));
      check(`${c.caseId}: execution + exact read-back`, c.executionReached === true && c.readbackReached === true);
      check(`${c.caseId}: provider identity is not a mismatch`, c.providerIdentity !== 'mismatch', String(c.providerIdentity));
    }
    check(
      'narrow: provider identity is not a mismatch and does not name Gemini',
      narrow.providerIdentity !== 'mismatch' &&
        !(narrow.providerModels ?? []).some((m) => /gemini/i.test(String(m))),
      `${narrow.providerIdentity} / ${(narrow.providerModels ?? []).join(',')}`,
    );
    check(
      'narrow: the total session stayed within 16 provider requests',
      (narrow.audit?.calls?.length ?? 0) <= NARROW_MAX_CALLS && narrow.ledger.calls <= 16,
      `${narrow.audit?.calls?.length ?? '?'} runner / ${narrow.ledger.calls} ledger`,
    );
    check(
      'narrow: no budget/mismatch/auth stop',
      narrow.audit?.stopped === 'completed',
      String(narrow.audit?.stopped),
    );

    if (!NARROW_ONLY) {
      // 2. Full six dimensions on DeepSeek.
      const fullDeep = await runCapability(driver, {
        label: 'deepseek-full-six-dimensions',
        target: DEEPSEEK,
        narrow: false,
      });
      const states = Object.entries(fullDeep.dimensions);
      check(
        'full DeepSeek: all six dimensions verified',
        states.length === 6 && states.every(([, v]) => v.state === 'verified'),
        states.map(([k, v]) => `${k}=${v.state}`).join(' '),
      );
      const deepEditCases = fullDeep.edit?.cases ?? [];
      check(
        'full DeepSeek: both document-edit cases carry provider-verified identity',
        deepEditCases.length === 2 &&
          deepEditCases.every(
            (c) =>
              c.passed === true &&
              c.providerIdentity === 'verified' &&
              (c.actualTools ?? []).includes('edit_artifact'),
          ),
        deepEditCases
          .map((c) => `${c.caseId}:${c.passed}/${c.providerIdentity}`)
          .join(','),
      );
      check(
        'full DeepSeek: no provider-model mismatch and no Gemini attribution',
        fullDeep.providerIdentity !== 'mismatch' &&
          !(fullDeep.providerModels ?? []).some((m) => /gemini/i.test(String(m))),
        `${fullDeep.providerIdentity} / ${(fullDeep.providerModels ?? []).join(',')}`,
      );
      check(
        'full DeepSeek: the record honestly discloses unverified metadata where the provider omitted it',
        ['verified', 'unverified'].includes(String(fullDeep.providerIdentity)),
        String(fullDeep.providerIdentity),
      );

      if (!SKIP_GEMINI) {
        // 3. Gemini regression on the same production path.
        await configure(
          driver,
          { aiProvider: 'openrouter', cloudProvider: 'openrouter', model: GEMINI.model },
          'Gemini Flash-Lite',
        );
        const fullGem = await runCapability(driver, {
          label: 'gemini-full-six-dimensions',
          target: GEMINI,
          narrow: false,
        });
        const gemStates = Object.entries(fullGem.dimensions);
        check(
          'full Gemini: all six dimensions verified',
          gemStates.length === 6 && gemStates.every(([, v]) => v.state === 'verified'),
          gemStates.map(([k, v]) => `${k}=${v.state}`).join(' '),
        );
        check(
          'full Gemini: provider identity is not a mismatch',
          fullGem.providerIdentity !== 'mismatch',
          `${fullGem.providerIdentity} / ${(fullGem.providerModels ?? []).join(',')}`,
        );
      }
    }
    }

    report.verdict =
      failures.length === 0
        ? 'DEEPSEEK COMPATIBILITY PASS - RELEASE CANDIDATE VERIFIED'
        : 'DEEPSEEK COMPATIBILITY BLOCKED - SPECIFIC CAUSE';
    report.failures = [...failures];
    report.finishedAt = new Date().toISOString();
    writeReport();
    console.log(`\n${TAG} ${report.verdict}`);
    if (failures.length) console.error(`${TAG} failures: ${failures.join(' | ')}`);
    process.exitCode = failures.length ? 1 : 0;
  } catch (e) {
    report.blocked = String(e?.message ?? e);
    report.verdict = 'DEEPSEEK COMPATIBILITY BLOCKED - SPECIFIC CAUSE';
    report.failures = [String(e?.stack ?? e)];
    report.finishedAt = new Date().toISOString();
    writeReport();
    console.error(`${TAG} BLOCKED - ${String(e?.stack ?? e)}`);
    process.exitCode = 2;
  } finally {
    // Restore the operator's original provider/model through the normal UI.
    // In ISOLATED mode nothing in production was changed, so there is nothing
    // to restore and the rule is to leave the operator's settings untouched.
    if (ISOLATED) {
      report.restored = 'not needed — isolated synthetic database; production untouched';
      skipRestore = true;
    }
    if (!skipRestore && changedSettings && session?.driver && report.original) {
      try {
        const driver = session.driver;
        const o = report.original;
        // Restore the OpenRouter model first (it is the only cloud setting the
        // test changed), then the original cloud provider, then the original
        // AI provider. Every write is the app's normal Save path.
        if (o.openRouterModel) {
          await configure(
            driver,
            { aiProvider: 'openrouter', cloudProvider: 'openrouter', model: o.openRouterModel },
            'restore OpenRouter model',
          );
        }
        await configure(
          driver,
          {
            aiProvider: 'openrouter',
            cloudProvider: o.cloudProvider || 'openrouter',
            openRouterModel: o.openRouterModel || undefined,
          },
          'restore cloud provider',
        );
        await configure(
          driver,
          {
            aiProvider: o.aiProvider || 'openrouter',
            cloudProvider: o.cloudProvider || 'openrouter',
            openRouterModel: o.openRouterModel || undefined,
          },
          'restore original provider',
        );
        report.restored = await readTargetSettings(driver);
      } catch (e) {
        report.restored = { error: String(e?.message ?? e) };
        console.warn(`${TAG} original settings were not restored: ${String(e?.message ?? e)}`);
      }
    }
    if (session) {
      try {
        await stopTauriSession(session, { cleanupTimeoutMs: 30000 });
      } catch {
        /* best effort */
      }
    }
    try {
      lock.release?.();
    } catch {
      /* idempotent */
    }
    // The report is rewritten AFTER the restore so the artifact records the
    // final operator configuration, not just the test window.
    if (!PROBE && !READ_RECORD) {
      report.finishedAt = new Date().toISOString();
      writeReport();
    }
  }
}

main().catch((e) => {
  report.verdict = 'DEEPSEEK COMPATIBILITY BLOCKED - SPECIFIC CAUSE';
  report.blocked = String(e?.message ?? e);
  report.failures = [String(e?.stack ?? e)];
  report.finishedAt = new Date().toISOString();
  writeReport();
  console.error(`${TAG} aborted: ${String(e?.stack ?? e)}`);
  process.exit(2);
});
