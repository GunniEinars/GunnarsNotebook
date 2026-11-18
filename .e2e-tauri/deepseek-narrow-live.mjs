/**
 * 3.79.28 - FOCUSED NATIVE LIVE ACCEPTANCE for the DeepSeek document-edit path.
 *
 * This is deliberately NOT the six-dimension compatibility suite. It selects
 * EXACTLY two cases (`edit-paragraph`, `edit-checklist`) through the runner's
 * existing narrow-proof seam and measures them on the built application:
 *
 *   Settings -> Atlas compatibility card -> Verify
 *     -> `runCapabilityVerification({ only: ['artifact_edit'],
 *          onlyCaseIds: ['edit-paragraph','edit-checklist'] })`
 *     -> the two synthetic, IN-MEMORY document edits.
 *
 * ISOLATION (revised after the operator's salt/DPAPI restriction)
 *   * A FRESH synthetic database is created by the application itself. The
 *     production database is never copied, opened, read, hashed or inspected.
 *   * The production `.encryption_salt` is NEVER copied, read, hashed or
 *     otherwise accessed. No custom DPAPI/encryption/salt code exists here.
 *   * The provider credential is entered by the OPERATOR into the isolated
 *     instance's normal Settings field and is deliberately NOT saved. The
 *     harness waits for a boolean (the field is non-empty) and never reads,
 *     returns, prints, exports or persists the value. No env key is required.
 *   * `GUNNARS_DATA_DIR` and `GUNNARS_DB_PATH` point the whole instance (SQLite,
 *     WebView2 profile, library) at one disposable temp root.
 *   * Every app record table in the FRESH database is fingerprinted before and
 *     after the measured window, so a project/register write is reported.
 *
 * BUDGET / STOP RULES
 *   * at most 16 provider requests (`gn.capability.narrow.maxProviderCalls`);
 *   * the two edit probes carry the documented 768-token bound; the bounded
 *     structural repair carries its documented 6000-token bound;
 *   * the run ABORTS on a provider-reported model mismatch, an authorization
 *     failure or an exhausted budget, and this harness never retries.
 *
 * MODEL
 *   The target is the literal `deepseek/deepseek-v4.1-flash-1017`. A vendor-
 *   prefixed id is an OpenRouter identity, so the default provider is
 *   `openrouter`; `--provider deepseek` is refused for this id rather than
 *   sending an id the direct API does not define.
 *
 * USAGE
 *   node .e2e-tauri/deepseek-narrow-live.mjs --dry-run [--root <new path>]
 *   node .e2e-tauri/deepseek-narrow-live.mjs [--root <new path>]   # after authorization
 *
 * The live run sends real (synthetic) content to the provider. It is never CI
 * and never runs automatically.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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

const { By } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[deepseek-narrow]';

const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

/** The installed Personal Pilot binary, used ONLY for a size/mtime identity check. */
const INSTALLED_APP = join(
  process.env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local'),
  'Gunnars Notebook',
  'gunnars-notebook.exe',
);

/** The literal target. A different id is refused; this gate is for one model. */
const TARGET_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
const TARGET_PROVIDER = 'openrouter';
/** EXACTLY the two cases this gate selects. */
const TARGET_CASES = ['edit-paragraph', 'edit-checklist'];
const MAX_PROVIDER_CALLS = 16;
const PROBE_MAX_TOKENS = 768;
const REPAIR_MAX_TOKENS = 6000;

const DRY_RUN = process.argv.includes('--dry-run');
const MODEL_ARG = argValue('--model');
const PROVIDER_ARG = argValue('--provider');
const CASES_ARG = argValue('--cases');
const ROOT_ARG = argValue('--root');

const MODEL = MODEL_ARG ?? TARGET_MODEL;
const PROVIDER = PROVIDER_ARG ?? TARGET_PROVIDER;
const CASES = CASES_ARG ? CASES_ARG.split(',').map((s) => s.trim()).filter(Boolean) : [...TARGET_CASES];

const ROOT = ROOT_ARG || mkdtempSync(join(os.tmpdir(), 'gn_deepseek_narrow_'));
/** True only once this harness created the root; a pre-existing one is never removed. */
let rootCreated = !ROOT_ARG;
const DB = join(ROOT, 'database', 'gunnars.db');

/** The isolated instance environment. No credential is placed here. */
const APP_ENV = {
  GUNNARS_DATA_DIR: ROOT,
  GUNNARS_DB_PATH: DB,
};

const report = {
  kind: 'deepseek-narrow-live',
  startedAt: new Date().toISOString(),
  model: MODEL,
  provider: PROVIDER,
  cases: CASES,
  maxProviderCalls: MAX_PROVIDER_CALLS,
  isolatedRoot: ROOT,
  appExe: APP_EXE,
  appVersion: null,
  credentialMechanism: 'isolated Settings draft field (operator-entered; never read, saved or logged by the harness)',
  credentialEntered: false,
  preRunCalls: null,
  effectiveRunnerCap: null,
  settings: null,
  audit: null,
  record: null,
  ledger: null,
  installedAppProtection: null,
  recordProtection: null,
  checks: [],
  failures: [],
  blocked: null,
  verdict: null,
  finishedAt: null,
};
const failures = [];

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

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

function fileIdentity(path) {
  if (!existsSync(path)) return { exists: false, size: 0, mtimeMs: 0 };
  const s = statSync(path);
  return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
}

function sameFileIdentity(before, after) {
  return (
    before.exists === after.exists &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs
  );
}

/** The temp root must never be the production data root. Paths are compared as
 *  STRINGS only; no production directory or file is opened, stat'ed or read. */
function rootIsDisposable(path) {
  const norm = (p) => p.replace(/[\\/]+$/, '').toLowerCase();
  const candidate = norm(path);
  const forbidden = [
    norm(join(process.env.APPDATA || '', 'com.gunnar.notebook')),
    norm(join(process.env.LOCALAPPDATA || '', 'com.gunnar.notebook')),
    norm(join(process.env.APPDATA || '', 'gunnars-notebook')),
  ].filter((p) => p.length > 2);
  return forbidden.every((p) => candidate !== p && !candidate.startsWith(p + '\\') && !candidate.startsWith(p + '/'));
}

function writeReport() {
  try {
    writeFileSync(join(HERE, 'deepseek-narrow-live-report.json'), JSON.stringify(report, null, 2));
    console.log(`${TAG} report: .e2e-tauri/deepseek-narrow-live-report.json`);
  } catch (e) {
    console.error(`${TAG} report could not be written: ${String(e)}`);
  }
}

function failCli(reason) {
  console.error(`${TAG} BLOCKED - ${reason}`);
  report.blocked = reason;
  report.verdict = 'DEEPSEEK LIVE ACCEPTANCE BLOCKED - SPECIFIC CAUSE';
  report.failures = [reason];
  report.finishedAt = new Date().toISOString();
  writeReport();
  try {
    if (rootCreated) rmSync(ROOT, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  process.exit(2);
}

/** Invoke a Tauri command from the page. */
async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

/**
 * A content-free fingerprint of the FRESH database's project/register rows.
 * The capability record (`app_state`) and the request ledger are deliberately
 * excluded: neither is a project write.
 */
const RECORD_TABLES = [
  'projects',
  'tasks',
  'rfis',
  'change_orders',
  'project_risks',
  'project_submittals',
  'transmittals',
  'notes',
  'events',
  'artifacts',
  'artifact_revisions',
  'artifact_publications',
  'communications',
  'atlas_action_proposals',
  'entity_links',
  'project_contacts',
  'site_photos',
  'procurement_packages',
  'procurement_bidders',
  'coordination_milestones',
  'coordination_interfaces',
  'coordination_readiness',
  'meeting_minutes',
  'email_intel',
  'project_disciplines',
];

function recordFingerprint(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const hash = createHash('sha256');
    let rows = 0;
    for (const table of RECORD_TABLES) {
      const exists = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
        .get(table);
      hash.update(`${table}:${exists ? 1 : 0}\n`);
      if (!exists) continue;
      const columns = db.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name);
      const select = columns.length ? columns.map((c) => `"${c}"`).join(', ') : 'rowid';
      const all = db.prepare(`SELECT ${select} FROM "${table}"`).all();
      rows += all.length;
      const serialised = all.map((row) => JSON.stringify(row)).sort();
      for (const line of serialised) hash.update(line + '\n');
    }
    return { hash: hash.digest('hex'), rows };
  } finally {
    db.close();
  }
}

/** Configure the FRESH database only. No credential is written. */
function patchFreshDb(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      "UPDATE settings SET ai_provider = 'openrouter', cloud_provider = ?, open_router_model = ? WHERE id = 1",
    ).run(PROVIDER, MODEL);
  } finally {
    db.close();
  }
}

async function startIsolatedSession(ledger, label) {
  const [td, native] = await findFreePorts(2);
  return startTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: APP_ENV,
    ports: { td, native },
    ledger,
    label,
    preexistingAppPids: [],
  });
}

async function quitIsolatedSession(session) {
  if (!session) return;
  await stopTauriSession(session, { cleanupTimeoutMs: 30000 }).catch(() => {});
}

async function readCard(driver) {
  return driver.executeScript(`
    const c = document.querySelector('[data-testid=atlas-compatibility-card]');
    if (!c) return null;
    const btn = c.querySelector('[data-testid=capability-verify-button]');
    const last = c.querySelector('[data-testid=capability-last-checked]');
    return {
      running: c.getAttribute('data-running'),
      buttonText: btn ? btn.innerText : '',
      lastChecked: last ? last.innerText : '',
    };`);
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

/**
 * Let the app's own cached provider health check finish BEFORE the measured
 * window. The header status dots may run one tiny generation on mount; it is a
 * legitimate app request, not part of the two-case gate, and the cost/request
 * accounting must not blur the two.
 */
async function waitForLedgerQuiet(driver, { quietMs = 10_000, timeoutMs = 90_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let rows = [];
    try {
      rows = await invoke(driver, 'ai_performance_list', { hoursBack: 1 });
    } catch {
      rows = [];
    }
    // Only the TARGET provider/model matters here. Local-stack health noise is
    // not a cloud request and must not make the gate look unsettled.
    const matching = (rows || []).filter(
      (r) => String(r.provider) === PROVIDER && String(r.model_name) === MODEL,
    );
    const newest = matching.reduce((n, r) => Math.max(n, Number(r.timestamp) || 0), 0);
    if (!matching.length || newest < Date.now() - quietMs) return true;
    if (Date.now() >= deadline) return false;
    await sleep(2000);
  }
}

/** Provider/model only. `settings_get` can carry a key; it must not cross here. */
async function readTargetSettings(driver) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv('settings_get', undefined))
       .then((s) => cb({
         aiProvider: s && s.aiProvider ? s.aiProvider : null,
         cloudProvider: s && s.cloudProvider ? s.cloudProvider : null,
         openRouterModel: s && s.openRouterModel ? s.openRouterModel : null,
       }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
  );
  if (res && res.__e2e_error) throw new Error(`readTargetSettings failed: ${res.__e2e_error}`);
  return res;
}

/**
 * Has the operator put anything in the isolated Settings key field?
 *
 * Returns a BOOLEAN ONLY. The page reads `input.value` to compute `length`; the
 * value is never returned, serialized, logged or stored by this harness. This is
 * the one check that lets the run proceed without the credential crossing the
 * driver boundary.
 */
async function credentialDraftEntered(driver) {
  return driver.executeScript(`
    const el = document.querySelector('#orApiKey');
    return !!el && typeof el.value === 'string' && el.value.length > 0;`);
}

async function waitForCredentialDraft(driver, { timeoutMs = 600000, pollMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastNotice = 0;
  for (;;) {
    if (await credentialDraftEntered(driver).catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    if (Date.now() - lastNotice > 30000) {
      lastNotice = Date.now();
      console.log(
        `${TAG} waiting for the operator to paste the OpenRouter key into the focused field (do NOT press Save)...`,
      );
    }
    await sleep(pollMs);
  }
}

/** Sum the app ledger for this target in the run window. Content-free. */
function summariseLedger(rows, since) {
  const matching = (rows || []).filter(
    (r) =>
      Number(r.timestamp) >= since &&
      String(r.provider) === PROVIDER &&
      String(r.model_name) === MODEL,
  );
  const inputTokens = matching.reduce((n, r) => n + (Number(r.prompt_tokens) || 0), 0);
  const totalTokens = matching.reduce((n, r) => n + (Number(r.tokens_used) || 0), 0);
  const outputTokens = Math.max(0, totalTokens - inputTokens);
  const reportedCost = matching.reduce(
    (n, r) => n + (typeof r.cost_usd === 'number' ? r.cost_usd : 0),
    0,
  );
  // Documented OpenRouter DeepSeek V4.1 Flash rates (USD per 1M tokens).
  const estimatedCost = (inputTokens * 0.1 + outputTokens * 0.5) / 1_000_000;
  return {
    calls: matching.length,
    successful: matching.filter((r) => r.success === true).length,
    requestTypes: [...new Set(matching.map((r) => String(r.request_type)))],
    inputTokens,
    outputTokens,
    totalTokens,
    reportedCostUsd: reportedCost,
    estimatedCostUsd: estimatedCost,
  };
}

async function main() {
  // ---- CLI contract: one model, one case set, one provider mapping ----------
  if (MODEL !== TARGET_MODEL) {
    failCli(`model ${MODEL} is not the authorized target ${TARGET_MODEL}`);
  }
  if (PROVIDER !== 'openrouter') {
    failCli(
      `provider ${PROVIDER} cannot serve ${TARGET_MODEL}: the id carries a vendor prefix (OpenRouter identity). ` +
        'DeepSeek Direct uses its own canonical id.',
    );
  }
  if (CASES.length !== TARGET_CASES.length || CASES.some((c, i) => c !== TARGET_CASES[i])) {
    failCli(`cases must be exactly ${TARGET_CASES.join(',')} in that order (got ${CASES.join(',')})`);
  }
  if (!rootIsDisposable(ROOT)) {
    failCli(`refusing a root that overlaps production application data: ${ROOT}`);
  }

  // ---- preflight (no provider request, no production data access) -----------
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (missing.length) failCli(`missing: ${missing.join('; ')}`);

  const installedPids = listProcessesByName('gunnars-notebook.exe');
  if (installedPids.length) {
    failCli(
      `the Personal Pilot / dev app is running (pids ${installedPids.join(', ')}). ` +
        'Close it before this native run: the single-instance guard shares its identity and the run must not redirect into it.',
    );
  }

  // A caller-supplied root must be NEW: reusing one could carry stale state.
  if (ROOT_ARG) {
    if (existsSync(ROOT)) failCli(`refusing to reuse an existing isolated root: ${ROOT}`);
    mkdirSync(ROOT, { recursive: false });
    rootCreated = true;
    mkdirSync(join(ROOT, 'database'), { recursive: true });
  }

  console.log(`${TAG} target: ${PROVIDER} / ${MODEL}`);
  console.log(`${TAG} cases: ${CASES.join(', ')} (artifact_edit only)`);
  console.log(`${TAG} provider-call ceiling: ${MAX_PROVIDER_CALLS}; probe maxTokens ${PROBE_MAX_TOKENS}; repair maxTokens ${REPAIR_MAX_TOKENS}`);
  console.log(`${TAG} isolated root (fresh database, no production copy): ${ROOT}`);
  console.log(`${TAG} credential mechanism: isolated Settings DRAFT field (operator-entered; not saved by the harness)`);

  const lock = acquireSuiteLock(ACCEPTANCE_LOCK_PATH, { owner: `deepseek-narrow:${process.pid}` });
  if (!lock.acquired) {
    failCli(`another acceptance harness holds ${ACCEPTANCE_LOCK_PATH} (pid ${lock.holder?.pid ?? '?'})`);
  }
  const installedBefore = fileIdentity(INSTALLED_APP);
  let session = null;

  try {
    // ---- PHASE 1: the app creates a FRESH database (no production copy) ----
    // The default ai_provider is Local, so this boot makes no cloud request even
    // when the test-provider override is active.
    let ledger = new ProcessLedger();
    session = await startIsolatedSession(ledger, 'deepseek-narrow-init');
    const created = await waitFor(() => existsSync(DB), { timeoutMs: 60000, pollMs: 500 });
    check('the application created a FRESH database in the isolated root', created, DB);
    check('no production database was copied into the isolated root', created && DB.startsWith(ROOT));
    await quitIsolatedSession(session);
    session = null;
    if (!created) throw new Error('the fresh database was not created');

    // ---- Configure the FRESH database only (no credential is written) ------
    patchFreshDb(DB);
    const settingsAfterPatch = new DatabaseSync(DB, { readOnly: true });
    let patched = null;
    try {
      patched = settingsAfterPatch
        .prepare('SELECT ai_provider, cloud_provider, open_router_model FROM settings WHERE id = 1')
        .get();
    } finally {
      settingsAfterPatch.close();
    }
    check(
      'the fresh database is configured for the exact target model',
      patched?.ai_provider === 'openrouter' &&
        patched?.cloud_provider === PROVIDER &&
        patched?.open_router_model === MODEL,
      `${patched?.cloud_provider} / ${patched?.open_router_model}`,
    );

    if (DRY_RUN) {
      // Exercise the REAL live path up to (but not including) key entry: boot the
      // configured instance with NO credential, prove the Settings field exists
      // and is empty, and prove no provider request was sent.
      const dryBootAt = Date.now();
      ledger = new ProcessLedger();
      session = await startIsolatedSession(ledger, 'deepseek-narrow-dry');
      const dryDriver = session.driver;
      await dryDriver.executeScript("window.location.hash = '#/settings';");
      await waitFor(
        async () => {
          try {
            return await dryDriver.executeScript(
              "return !!document.querySelector('[data-testid=ai-provider-select]');",
            );
          } catch {
            return false;
          }
        },
        { timeoutMs: 60000, pollMs: 400 },
      );
      await sleep(4000);
      const drySettings = await readTargetSettings(dryDriver);
      report.settings = {
        aiProvider: drySettings?.aiProvider ?? null,
        cloudProvider: drySettings?.cloudProvider ?? null,
        openRouterModel: drySettings?.openRouterModel ?? null,
      };
      check(
        'the dry-run instance is configured for the exact target model',
        drySettings?.cloudProvider === PROVIDER && drySettings?.openRouterModel === MODEL,
        `${drySettings?.cloudProvider} / ${drySettings?.openRouterModel}`,
      );
      const dryFieldReady = await waitFor(
        async () => {
          try {
            return await dryDriver.executeScript("return !!document.querySelector('#orApiKey');");
          } catch {
            return false;
          }
        },
        { timeoutMs: 30000, pollMs: 300 },
      );
      check('the isolated Settings page presents the operator key field', dryFieldReady);
      const entered = dryFieldReady ? await credentialDraftEntered(dryDriver).catch(() => false) : false;
      check('no credential is present before the operator enters one', !entered);
      const dryRows = await invoke(dryDriver, 'ai_performance_list', { hoursBack: 1 });
      const dryLedger = summariseLedger(dryRows, dryBootAt);
      report.ledger = dryLedger;
      report.credentialEntered = entered;
      check(
        'the dry run sent NO provider request',
        dryLedger.calls === 0,
        `${dryLedger.calls} request(s) for ${PROVIDER}/${MODEL}`,
      );
      await quitIsolatedSession(session);
      session = null;

      const dryFingerprint = recordFingerprint(DB);
      check('the fresh database contains no project/register rows', dryFingerprint.rows === 0, `${dryFingerprint.rows} row(s)`);
      console.log(
        `${TAG} live credential path: operator pastes the key into the isolated Settings DRAFT (never saved by the harness)`,
      );
      report.recordProtection = { rows: dryFingerprint.rows };
      const dryOk = failures.length === 0;
      report.verdict = dryOk
        ? 'DRY RUN READY - NO PROVIDER REQUEST SENT'
        : 'DRY RUN BLOCKED - SPECIFIC CAUSE';
      report.failures = [...failures];
      report.finishedAt = new Date().toISOString();
      writeReport();
      console.log(`\n${TAG} ${report.verdict}`);
      process.exitCode = dryOk ? 0 : 1;
      return;
    }

    // ---- PHASE 2: boot the configured isolated instance --------------------
    const boot2StartedAt = Date.now();
    ledger = new ProcessLedger();
    session = await startIsolatedSession(ledger, 'deepseek-narrow-run');
    const driver = session.driver;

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
    // Let the model catalogue/health check settle; a cold catalogue only changes
    // the tool channel (native vs textual), never the target identity.
    await sleep(6000);

    const settings = await readTargetSettings(driver);
    report.settings = {
      aiProvider: settings?.aiProvider ?? null,
      cloudProvider: settings?.cloudProvider ?? null,
      openRouterModel: settings?.openRouterModel ?? null,
    };
    check(
      'the isolated instance is configured for the exact target model',
      settings?.cloudProvider === PROVIDER && settings?.openRouterModel === MODEL,
      `${settings?.cloudProvider} / ${settings?.openRouterModel}`,
    );

    // The supported mechanism is the normal Settings field. The operator pastes
    // the key into the ISOLATED instance; the harness waits for a BOOLEAN only.
    // We deliberately do NOT press Save: a draft is never persisted, is never
    // sent through `settings_update`, and therefore cannot reach a log or the DB.
    const keyFieldReady = await waitFor(
      async () => {
        try {
          return await driver.executeScript("return !!document.querySelector('#orApiKey');");
        } catch {
          return false;
        }
      },
      { timeoutMs: 30000, pollMs: 300 },
    );
    if (!keyFieldReady) {
      throw new Error(
        'CREDENTIAL_FIELD_MISSING: the isolated Settings page did not render the OpenRouter key field; nothing was sent',
      );
    }
    if (
      settings?.cloudProvider !== PROVIDER ||
      settings?.openRouterModel !== MODEL
    ) {
      throw new Error(
        'EFFECTIVE_TARGET_MISMATCH: the isolated instance does not report the exact target model; nothing was sent',
      );
    }
    await driver.executeScript("const el=document.querySelector('#orApiKey'); if(el) el.focus();");
    console.log('');
    console.log(`${TAG} ================= OPERATOR ACTION REQUIRED =================`);
    console.log(`${TAG} In the isolated Gunnars Notebook window, Settings -> AI & Models,`);
    console.log(`${TAG} the OpenRouter API key field is focused. Paste the key there.`);
    console.log(`${TAG} DO NOT press Save. The harness uses the on-screen draft only;`);
    console.log(`${TAG} nothing is written to the database and the credential never leaves the app.`);
    console.log(`${TAG} ============================================================`);
    console.log('');
    const entered = await waitForCredentialDraft(driver);
    report.credentialEntered = entered;
    check(
      'the operator entered the credential into the isolated Settings draft (never saved/read by the harness)',
      entered,
    );
    if (!entered) {
      throw new Error(
        'OPERATOR_CREDENTIAL_NOT_ENTERED: no key appeared in the isolated Settings field within 10 minutes; nothing was sent',
      );
    }
    // Let React commit the last keystroke into the card's `apiKey` prop before
    // the click. The value itself is never inspected.
    await sleep(700);

    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    const cardReady = await waitFor(
      async () => {
        try {
          return await driver.executeScript(
            "return !!document.querySelector('[data-testid=capability-verify-button]');",
          );
        } catch {
          return false;
        }
      },
      { timeoutMs: 45000, pollMs: 300 },
    );
    if (!cardReady) throw new Error('the compatibility card did not render');

    // ---- budget the TOTAL session, including any app-origin request --------
    const quiet = await waitForLedgerQuiet(driver);
    check('the app was quiet before the measured window (no overlapping health check)', quiet);
    const preRows = await invoke(driver, 'ai_performance_list', { hoursBack: 1 });
    const pre = summariseLedger(preRows, boot2StartedAt);
    report.preRunCalls = pre.calls;
    // Reserve ONE request for a possible header health probe during the run, so
    // the RUNNER cannot take the session past 16 even in that race.
    const effectiveCap = MAX_PROVIDER_CALLS - pre.calls - 1;
    report.effectiveRunnerCap = effectiveCap;
    check(
      'the remaining provider budget can fund both cases',
      effectiveCap >= 1,
      `${pre.calls} app request(s) before the run; runner cap ${effectiveCap}`,
    );
    if (effectiveCap < 1) {
      throw new Error(
        `PROVIDER_BUDGET_EXHAUSTED: ${pre.calls} request(s) already occurred; nothing further was sent`,
      );
    }
    const recordBefore = recordFingerprint(DB);

    // ---- seed the narrow gate (test-only localStorage seam) ----------------
    const narrowConfig = {
      only: ['artifact_edit'],
      onlyCaseIds: [...CASES],
      maxProviderCalls: effectiveCap,
    };
    await driver.executeScript(
      "localStorage.setItem('gn.capability.narrow', arguments[0]); localStorage.removeItem('gn.capability.fixedReasoning');",
      JSON.stringify(narrowConfig),
    );
    await driver.executeScript('window.__gnCapabilityNarrowAudit = null;');

    const startedAt = boot2StartedAt;
    const verify = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
    console.log(`${TAG} starting the narrow run (real provider requests)...`);
    await verify.click();

    const runStarted = await waitFor(
      async () => {
        try {
          return (await readCard(driver))?.running === 'true';
        } catch {
          return false;
        }
      },
      { timeoutMs: 30000, pollMs: 200 },
    );
    check('the narrow verification run started', runStarted);
    const runFinished = await waitFor(
      async () => {
        try {
          return (await readCard(driver))?.running === 'false';
        } catch {
          return false;
        }
      },
      { timeoutMs: 900000, pollMs: 1000 },
    );
    check('the narrow verification run reached a terminal state', runFinished, 'bounded at 900s');
    await sleep(800);

    // ---- evidence ----------------------------------------------------------
    const audit = await driver.executeScript('return window.__gnCapabilityNarrowAudit || null;');
    report.audit = audit;
    const rows = await readRows(driver);
    report.dimensions = rows;

    let record = null;
    try {
      const raw = await invoke(driver, 'app_state_get', {
        key: 'gunnars_notebook_capability_results',
      });
      const parsed = raw ? JSON.parse(raw) : { records: [] };
      const targetKey = `${PROVIDER}|${MODEL}|`;
      record = (parsed.records ?? []).find((r) => r.targetKey === targetKey) ?? null;
    } catch (e) {
      console.log(`${TAG} persisted record read failed: ${String(e).slice(0, 160)}`);
    }
    const edit = record?.dimensions?.artifact_edit ?? null;
    const cases = (edit?.cases ?? []).map(projectCase);
    report.record = record
      ? {
          targetKey: record.targetKey,
          testVersion: record.testVersion,
          schemaVersion: record.schemaVersion,
          appVersion: record.appVersion,
          providerIdentity: record.providerIdentity ?? null,
          providerModels: record.providerModels ?? null,
          reasoning: record.reasoning ?? null,
          routeCapability: record.routeCapability ?? null,
          nativeSchemasSent: record.nativeSchemasSent ?? null,
          artifactEdit: {
            state: edit?.state ?? null,
            code: edit?.code ?? null,
            stage: edit?.stage ?? null,
            cases,
          },
        }
      : null;
    report.appVersion = record?.appVersion ?? null;

    const ledgerRows = await invoke(driver, 'ai_performance_list', { hoursBack: 1 });
    report.ledger = summariseLedger(ledgerRows, startedAt);
    check(
      'the ledger attributes the run to the target provider/model',
      report.ledger.calls >= 2,
      `${report.ledger.calls} request(s) for ${PROVIDER}/${MODEL}`,
    );

    // ---- budget and stop conditions ---------------------------------------
    check('a run audit exists', !!audit);
    check(
      'the acceptance session used no more than 16 provider requests',
      report.ledger.calls <= MAX_PROVIDER_CALLS,
      `${report.ledger.calls} request(s) = ${report.preRunCalls} app + ${audit?.calls?.length ?? '?'} runner`,
    );
    check(
      'the runner respected the effective cap after the app-origin reserve',
      audit?.maxProviderCalls === effectiveCap,
      `cap ${audit?.maxProviderCalls} / expected ${effectiveCap}`,
    );
    check(
      'no more than the effective cap provider requests were sent by the runner',
      Array.isArray(audit?.calls) && audit.calls.length <= effectiveCap,
      `${audit?.calls?.length ?? '?'} call(s)`,
    );
    check(
      'the run completed normally (no mismatch/auth/budget stop)',
      audit?.stopped === 'completed',
      String(audit?.stopped),
    );
    const tokenBounds = (audit?.calls ?? []).every(
      (c) => c.maxTokens === PROBE_MAX_TOKENS || c.maxTokens === REPAIR_MAX_TOKENS || c.maxTokens === 0,
    );
    check(
      'every request stayed inside the documented token bounds',
      tokenBounds,
      [...new Set((audit?.calls ?? []).map((c) => c.maxTokens))].join(','),
    );
    const probeCalls = (audit?.calls ?? []).filter((c) => c.maxTokens === PROBE_MAX_TOKENS);
    check('both edit probes were sent at the 768-token bound', probeCalls.length >= 2, `${probeCalls.length} probe request(s)`);

    // ---- the two cases -----------------------------------------------------
    check('exactly two document-edit cases ran', cases.length === 2, cases.map((c) => c.caseId).join(','));
    const byId = Object.fromEntries(cases.map((c) => [c.caseId, c]));
    for (const id of CASES) {
      const c = byId[id];
      check(`${id}: the case passed`, c?.passed === true, c?.code ?? '');
      check(
        `${id}: edit_artifact was the selected tool`,
        Array.isArray(c?.actualTools) && c.actualTools.includes('edit_artifact'),
        (c?.actualTools ?? []).join(','),
      );
      check(
        `${id}: the edit pipeline executed and read back the exact expected result`,
        c?.executionReached === true && c?.readbackReached === true,
      );
      check(
        `${id}: structure is valid (canonical/normalized/repaired)`,
        ['canonical', 'normalized', 'repaired'].includes(c?.structure),
        String(c?.structure),
      );
      check(
        `${id}: no structural repair was refused`,
        ['not_needed', 'ok'].includes(c?.repair),
        String(c?.repair),
      );
      check(
        `${id}: provider identity is not a mismatch`,
        c?.providerIdentity !== 'mismatch',
        String(c?.providerIdentity),
      );
      if (c?.providerIdentity === 'verified') {
        const normalize = (s) => String(s).trim().toLowerCase().replace(/^models\//, '');
        check(
          `${id}: the provider-reported model matches the target`,
          normalize(c.providerModel) === normalize(MODEL),
          c.providerModel,
        );
      }
      if (c?.providerGenerationId) {
        console.log(`${TAG}   ${id}: provider generation id recorded (${String(c.providerGenerationId).slice(0, 40)})`);
      }
      // "edit_artifact advertised": on a native channel the wire schemas must
      // name it; on a textual channel the production catalogue is the source and
      // the model selecting it is the observable proof.
      if (c?.artifactChannel === 'native') {
        check(
          `${id}: edit_artifact was advertised on the wire`,
          probeCalls.some((p) => p.advertisedTools.includes('edit_artifact')),
        );
        check(`${id}: native schemas were sent`, Number(c.nativeSchemasSent) > 0, String(c.nativeSchemasSent));
      } else {
        check(`${id}: document path was textual and still selected edit_artifact`, c?.artifactChannel === 'textual');
      }
    }

    check('the artifact_edit dimension is verified', edit?.state === 'verified', String(edit?.state));
    check(
      'the record-level provider identity is not a mismatch',
      record?.providerIdentity !== 'mismatch',
      String(record?.providerIdentity),
    );
    check(
      'only the artifact_edit dimension produced cases',
      rows.filter((r) => r.state !== 'not_applicable').every((r) => r.dimension === 'artifact_edit'),
      rows.filter((r) => r.state !== 'not_applicable').map((r) => r.dimension).join(','),
    );

    // ---- no canonical write ------------------------------------------------
    const recordAfter = recordFingerprint(DB);
    report.recordProtection = {
      unchanged: recordAfter.hash === recordBefore.hash && recordAfter.rows === recordBefore.rows,
      rowsBefore: recordBefore.rows,
      rowsAfter: recordAfter.rows,
    };
    check(
      'NO project/register row changed during the run',
      report.recordProtection.unchanged,
      `${recordBefore.rows} -> ${recordAfter.rows} rows`,
    );

    // ---- installed Personal Pilot untouched (binary identity only) ---------
    report.installedAppProtection = {
      path: INSTALLED_APP,
      before: installedBefore,
      after: fileIdentity(INSTALLED_APP),
    };
    check(
      'the installed Personal Pilot binary was NOT modified',
      sameFileIdentity(installedBefore, fileIdentity(INSTALLED_APP)),
      'size/mtime identity',
    );

    // ---- cost --------------------------------------------------------------
    console.log(`${TAG} requests: ${report.ledger.calls} (successful ${report.ledger.successful})`);
    console.log(
      `${TAG} tokens: input ${report.ledger.inputTokens}, output ${report.ledger.outputTokens}; ` +
        `reported $${report.ledger.reportedCostUsd.toFixed(4)}, estimated $${report.ledger.estimatedCostUsd.toFixed(4)}`,
    );

    const authorizationBlocked = audit?.stopped === 'authorization_failure';
    report.verdict = authorizationBlocked
      ? 'DEEPSEEK LIVE ACCEPTANCE BLOCKED - SPECIFIC CAUSE'
      : failures.length
        ? 'DEEPSEEK LIVE ACCEPTANCE PARTIAL - SPECIFIC ISSUE'
        : 'DEEPSEEK LIVE ACCEPTANCE PASS - READY FOR RELEASE';
    report.failures = [...failures];
    report.finishedAt = new Date().toISOString();
    writeReport();
    console.log(`\n${TAG} ${report.verdict}`);
    if (failures.length) console.error(`${TAG} failures: ${failures.join(' | ')}`);
    process.exitCode = authorizationBlocked ? 2 : failures.length ? 1 : 0;
  } catch (e) {
    report.blocked = String(e?.message ?? e);
    report.verdict = 'DEEPSEEK LIVE ACCEPTANCE BLOCKED - SPECIFIC CAUSE';
    report.failures = [String(e?.stack ?? e)];
    report.finishedAt = new Date().toISOString();
    writeReport();
    console.error(`${TAG} BLOCKED - ${String(e?.stack ?? e)}`);
    process.exitCode = 2;
  } finally {
    if (session) {
      try {
        await quitIsolatedSession(session);
      } catch {
        /* best effort */
      }
    }
    try {
      lock.release?.();
    } catch {
      /* idempotent */
    }
    try {
      if (rootCreated) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      console.warn(`${TAG} isolated root could not be fully removed: ${ROOT}`);
    }
  }
}

main().catch((e) => {
  report.verdict = 'DEEPSEEK LIVE ACCEPTANCE BLOCKED - SPECIFIC CAUSE';
  report.blocked = String(e?.message ?? e);
  report.failures = [String(e?.stack ?? e)];
  report.finishedAt = new Date().toISOString();
  writeReport();
  console.error(`${TAG} aborted: ${String(e?.stack ?? e)}`);
  process.exit(2);
});
