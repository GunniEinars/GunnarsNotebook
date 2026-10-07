/**
 * Native (WebView2) acceptance — Atlas compatibility verification (Phase 2).
 *
 * WHAT THIS PROVES, AND WHY IT IS A SCRIPT AND NOT A UNIT TEST
 *
 * The unit suite proves the runner's classifications and the store's staleness
 * rules. Only the built app can prove the things the acceptance contract names:
 * the card renders honest states, a run is user-initiated, a result persists
 * across a REAL restart, a result for a different model never masquerades as
 * the current one, killing the app mid-run leaves NO partial record, and
 * explicit Local verification makes ZERO cloud requests.
 *
 * Two configurations, both on disposable databases:
 *
 *   PART A (default, zero provider cost): a temp DB, a deliberate FAKE
 *   OpenRouter key. Every probe fails at the provider boundary — which is
 *   exactly what makes the identity, persistence, restart and
 *   no-partial-record assertions meaningful, with no spend.
 *
 *   PART B: a temp DB with no cloud credentials at all and provider = Local.
 *   The artifact dimensions must render `not_applicable` (the tools are not
 *   offered to the local model), and the app's own AI-requests ledger must show
 *   no cloud row at all in the run window.
 *
 *   PART C (--live, only when passed): a COPY of the real database with the
 *   user's configured credentials — a REAL verification run, reported as facts.
 *   Outbound credentials are neutralised first; no key crosses the driver
 *   boundary.
 *
 * SELF-CONTAINED CREDENTIAL CONTEXT (3.79.22 harness fix)
 *
 * A copy of the real database carries ciphertext encrypted under the machine's
 * per-installation `.encryption_salt`. An isolated launch derives its salt
 * under its OWN data root, so a copy that did not carry the salt decrypts to a
 * `__DECRYPTION_FAILED__:` marker and the provider key is (correctly) refused —
 * producing six `provider_error` dimensions from a purely LOCAL cause. Every
 * PART C arm therefore builds ONE isolated root that carries the copied
 * database AND the matching copied salt, and launches with BOTH
 * `GUNNARS_DATA_DIR` and `GUNNARS_DB_PATH`. Production is read-only throughout
 * and is verified byte-identity (identity, actually) before/after.
 *
 * CERTIFICATION IS HONEST (3.79.22 harness fix)
 *
 * A live arm is CERTIFIED only when every REQUIRED dimension for that provider
 * is `verified` AND the app's own AI-requests ledger proves a request to that
 * exact provider/model left the application. A credential problem is a distinct
 * `CREDENTIAL_*` verdict, never flattened to `provider_error`. The process exit
 * code reflects the requested live arm's certification result.
 *
 * Run: node .e2e-tauri/capability-verification.mjs
 *      node .e2e-tauri/capability-verification.mjs --live
 *      node .e2e-tauri/capability-verification.mjs --live --arm gemini-direct
 *      node .e2e-tauri/capability-verification.mjs --live --arm or-luna --reasoning medium
 * Exit code 0 = every harness assertion held AND every requested live arm was
 * certified.
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { DatabaseSync } from 'node:sqlite';
import { neutraliseOutbound } from './neutralise-outbound.mjs';
import {
  PROVIDER_CREDENTIAL_COLUMN,
  classifyAppCredential,
  classifyCredentialVerdict,
  classifyStoredCredential,
  evaluateArmCertification,
  evaluateOrdinaryChat,
  machineProfileFromEnv,
  probeProviderAuth,
  selectAttribution,
} from './lib/capability-preflight.mjs';
import {
  cleanupStaleCapabilityTemp,
  copyDatabaseIntoRoot,
  copySaltIntoRoot,
  createIsolatedRoot,
  fileIdentity,
  productionSaltPath,
  productionUnchanged,
  removeIsolatedRoot,
} from './lib/capability-isolation.mjs';

const { Builder, Capabilities, By, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(os.homedir(), 'AppData', 'Roaming', 'com.gunnar.notebook', 'database', 'gunnars.db');
const TD_PORT = 4449;
const NATIVE_PORT = 4450;
const LIVE = process.argv.includes('--live');

/** Wire (settings_get) key names — `AppSettings` uses explicit camelCase renames. */
const CREDENTIAL_WIRE_KEY = { gemini: 'geminiApiKey', openrouter: 'openRouterApiKey', deepseek: 'deepseekApiKey' };
const MODEL_WIRE_KEY = { gemini: 'geminiModel', openrouter: 'openRouterModel', deepseek: 'deepseekModel' };
/** DB (settings table) column names — snake_case. */
const CREDENTIAL_DB_COLUMN = PROVIDER_CREDENTIAL_COLUMN;
const MODEL_DB_COLUMN = {
  gemini: 'gemini_model',
  openrouter: 'open_router_model',
  deepseek: 'deepseek_model',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Harness-integrity assertion failures (Parts A/B, structural Part C checks). */
const failures = [];
/** Live-arm certification failures — the exit-code authority for a --live run. */
const liveFailures = [];
function check(label, condition, detail = '') {
  const ok = !!condition;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} — ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures.push(label);
  return ok;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[capability] missing:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
}

// ── Generic WebDriver boot/quit ──────────────────────────────────────────────

/**
 * Boot the built app against one isolated database. When `dataDir` is given it
 * is passed as `GUNNARS_DATA_DIR`, so the app resolves its WebView2 profile,
 * salt, caches and library under the SAME disposable root as the database — a
 * fully self-contained instance that cannot read or write production state.
 */
async function boot(dbPath, { tag, fresh = false, dataDir } = {}) {
  // `fresh` is the FIRST boot of a part. A restart must reuse the same database —
  // deleting it on every boot wiped the evidence the restart checks look for.
  if (fresh) {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        rmSync(dbPath + suffix);
      } catch {}
    }
  }
  const env = { ...process.env, GUNNARS_DB_PATH: dbPath };
  if (dataDir) env.GUNNARS_DATA_DIR = dataDir;
  const td = spawn(
    TAURI_DRIVER,
    ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER],
    { env, stdio: ['ignore', 'inherit', 'inherit'] },
  );
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  const waitFor = async (fn, timeoutMs, label) => {
    try {
      await driver.wait(fn, timeoutMs, label);
    } catch (e) {
      throw new Error(`[${tag}] ${label}: ${e?.message ?? e}`);
    }
  };
  await waitFor(
    async () => {
      try {
        return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
      } catch {
        return false;
      }
    },
    60000,
    'the app UI did not mount',
  );
  return { driver, td, waitFor };
}

async function quit(driver, td) {
  try {
    await driver?.quit();
  } catch {}
  try {
    td?.kill();
  } catch {}
  await sleep(2500);
}

/** Invoke a Tauri command from the page and return its resolved value. */
async function invokeInPage(driver, cmd, args) {
  if (args === undefined) {
    return driver.executeScript(`return window.__TAURI__.core.invoke(arguments[0]);`, cmd);
  }
  return driver.executeScript(`return window.__TAURI__.core.invoke(arguments[0], arguments[1]);`, cmd, args);
}

// ── Settings helpers ─────────────────────────────────────────────────────────

async function openSettings(driver, waitFor) {
  await driver.executeScript("window.location.hash = '#/settings';");
  // Language-agnostic readiness: the provider select itself, not a label.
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
    45000,
    'Settings did not render',
  );
  await driver.executeScript(
    "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
  );
  await sleep(300);
}

/**
 * Pick an option in a Radix Select by INDEX.
 *
 * Index, not text: the app's interface language is the user's (Icelandic on
 * this machine), and the option labels differ per language. Radix renders only
 * the open select's items, so the index is deterministic per trigger.
 */
async function pickOptionByIndex(driver, triggerTestId, index) {
  const trigger = await driver.findElement(By.css(`[data-testid="${triggerTestId}"]`));
  await trigger.click();
  await sleep(450);
  const options = await driver.findElements(By.css("[role='option']"));
  if (options.length <= index) throw new Error(`${triggerTestId}: no option at index ${index}`);
  await options[index].click();
  await sleep(600);
}

// AI provider select order: 0 Local · 1 Hybrid · 2 Cloud.
async function setAiProvider(driver, cloud) {
  await pickOptionByIndex(driver, 'ai-provider-select', cloud ? 2 : 0);
}

/** Re-select the on-screen cloud target after any restart (the temp DB never saved one). */
async function ensureCloudTarget(driver) {
  await setAiProvider(driver, true);
  await setCloudProvider(driver, 0);
  await sleep(500);
}

// Cloud provider select order: 0 OpenRouter · 1 Gemini Direct · 2 DeepSeek · 3 custom.
async function setCloudProvider(driver, index) {
  await pickOptionByIndex(driver, 'cloud-provider-select', index);
}

async function readRows(driver) {
  return driver.executeScript(`
    return [...document.querySelectorAll('[data-testid="capability-row"]')].map(r => ({
      dimension: r.getAttribute('data-dimension'),
      state: r.getAttribute('data-state'),
      code: r.getAttribute('data-code') || '',
      stage: r.getAttribute('data-stage') || '',
      text: r.innerText.replace(/\\n/g, ' | '),
    }));`);
}

async function readCard(driver) {
  return driver.executeScript(`
    const c = document.querySelector('[data-testid=atlas-compatibility-card]');
    if (!c) return null;
    const btn = c.querySelector('[data-testid=capability-verify-button]');
    const last = c.querySelector('[data-testid=capability-last-checked]');
    return { running: c.getAttribute('data-running'), buttonText: btn ? btn.innerText : '', lastChecked: last ? last.innerText : '' };`);
}

async function waitRun(driver, waitFor, timeoutMs, label) {
  await waitFor(
    async () => (await readCard(driver))?.running === 'true',
    timeoutMs,
    `${label}: the run never started`,
  );
  await waitFor(
    async () => (await readCard(driver))?.running === 'false',
    timeoutMs,
    `${label}: the run never finished`,
  );
}

// ── Part A — identity, persistence, restart, no partial record ───────────────

async function partA() {
  console.log('\n══ PART A — temp DB, deliberate fake cloud key ══');
  const root = createIsolatedRoot('gn_capability_a_');
  const db = join(root, 'database', 'gunnars.db');
  let { driver, td, waitFor } = await boot(db, { tag: 'A', fresh: true, dataDir: root });
  try {
    await openSettings(driver, waitFor);
    await setAiProvider(driver, true);
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    const card = await readCard(driver);
    check('the compatibility card renders on the AI & Models tab', !!card);

    const key = await driver.findElement(By.css('#orApiKey'));
    await key.sendKeys('sk-or-v1-e2e-capability-not-a-real-key');
    await sleep(400);

    let rows = await readRows(driver);
    check('every dimension starts unverified for an unrun model', rows.length === 6 && rows.every((r) => r.state === 'unverified'), rows.map((r) => `${r.dimension}:${r.state}`).join(','));

    // ── Kill mid-run: no partial record may survive ─────────────────────────
    const verifyBtn = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
    await verifyBtn.click();
    await waitFor(async () => (await readCard(driver))?.running === 'true', 10000, 'the run did not start');
    console.log('  [kill] a run is in progress — killing the app before it finishes');
    await quit(driver, td);
    ({ driver, td, waitFor } = await boot(db, { tag: 'A2', dataDir: root })); // same database
    await openSettings(driver, waitFor);
    // The temp DB never had a provider SAVED, so the fresh app is Local by
    // default: re-select the on-screen cloud target before reading the card.
    await ensureCloudTarget(driver);
    rows = await readRows(driver);
    check(
      'an app killed mid-verification leaves NO record — never a partially verified model',
      rows.length === 6 && rows.every((r) => r.state === 'unverified'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
    const afterKillCard = await readCard(driver);
    check(
      'the last-checked line carries no completed timestamp after the kill',
      !/\d{4}/.test(afterKillCard.lastChecked),
      afterKillCard.lastChecked,
    );

    // ── A completed run with the fake key: failed honestly, then persisted ──
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    const key2 = await driver.findElement(By.css('#orApiKey'));
    await key2.sendKeys('sk-or-v1-e2e-capability-not-a-real-key');
    await sleep(300);
    const verify2 = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
    await verify2.click();
    await waitRun(driver, waitFor, 240000, 'fake-key run');
    rows = await readRows(driver);
    check(
      'a provider that rejects every request fails EVERY dimension',
      rows.length === 6 && rows.every((r) => r.state === 'failed'),
      rows.map((r) => `${r.dimension}:${r.state}:${r.code}`).join(','),
    );
    check(
      'the failure is classified, not a naked error',
      rows.every((r) => r.code && r.code.length > 0),
      rows.map((r) => r.code).join(','),
    );
    const doneCard = await readCard(driver);
    check('a completed run records when it happened', /\d{1,2}[.:]\d{2}/.test(doneCard.lastChecked) || /\d{4}/.test(doneCard.lastChecked), doneCard.lastChecked);

    // ── Restart: the record survives ────────────────────────────────────────
    await quit(driver, td);
    ({ driver, td, waitFor } = await boot(db, { tag: 'A3', dataDir: root })); // same database
    await openSettings(driver, waitFor);
    await ensureCloudTarget(driver);
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    rows = await readRows(driver);
    check(
      'the result survives a REAL restart, identically',
      rows.length === 6 && rows.every((r) => r.state === 'failed'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
    await setCloudProvider(driver, 1); // Gemini Direct
    rows = await readRows(driver);
    check(
      'switching the provider does NOT show the OpenRouter result as the new one',
      rows.length === 6 && rows.every((r) => r.state === 'unverified'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
    await setCloudProvider(driver, 0); // OpenRouter
    rows = await readRows(driver);
    check(
      'switching back, the earlier result reappears (identity and versions still match)',
      rows.length === 6 && rows.every((r) => r.state === 'failed'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
  } finally {
    await quit(driver, td);
    removeIsolatedRoot(root);
  }
}

// ── Part B — explicit Local is a hard boundary ───────────────────────────────

async function partB() {
  console.log('\n══ PART B — temp DB, no cloud credentials, provider = Local ══');
  const root = createIsolatedRoot('gn_capability_b_');
  const db = join(root, 'database', 'gunnars.db');
  const { driver, td, waitFor } = await boot(db, { tag: 'B', fresh: true, dataDir: root });
  try {
    await openSettings(driver, waitFor);
    await setAiProvider(driver, false);
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    const note = await driver.executeScript(
      "return !!document.querySelector('[data-testid=capability-local-note]');",
    );
    check('the Local card explains the cloud-only document limitation', note === true);

    const runStart = Date.now();
    const verify = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
    await verify.click();
    // The local model on CPU can be genuinely slow; bound generously.
    // The local model on CPU is genuinely slow and the bound has to allow for it:
    // ~54 tok/s prefill against the assembled local directive, eight requests
    // (conversation, two tool-use, two reads, the follow-ups). 600 s was not
    // enough and the run overran its own bound, which reads as a harness failure
    // rather than as a measurement.
    await waitRun(driver, waitFor, 1_500_000, 'local run');
    const rows = await readRows(driver);
    const byDim = Object.fromEntries(rows.map((r) => [r.dimension, r]));
    check(
      'artifact dimensions are NOT APPLICABLE on Local — never a fake pass, never a failure',
      byDim.artifact_create?.state === 'not_applicable' && byDim.artifact_edit?.state === 'not_applicable',
      `create=${byDim.artifact_create?.state}, edit=${byDim.artifact_edit?.state}`,
    );
    check(
      'the dimensions Local CAN exercise reached a terminal state',
      ['conversation', 'tool_use', 'tool_result_followup', 'canonical_read'].every((d) =>
        ['verified', 'failed'].includes(byDim[d]?.state),
      ),
      ['conversation', 'tool_use', 'tool_result_followup', 'canonical_read'].map((d) => `${d}:${byDim[d]?.state}`).join(','),
    );

    // ── The app's own ledger: no cloud request in the window ────────────────
    const perf = await invokeInPage(driver, 'ai_performance_list', { hoursBack: 1 });
    const inWindow = (perf ?? []).filter((r) => Number(r.timestamp) >= runStart - 5000);
    const cloudRows = inWindow.filter((r) => ['openrouter', 'gemini', 'deepseek', 'openai-compatible'].includes(String(r.provider)));
    check(
      'the AI-requests ledger holds ZERO cloud requests for the whole Local verification',
      cloudRows.length === 0,
      `window rows=${inWindow.length}, cloud rows=${cloudRows.length}`,
    );
    console.log(
      `  [ledger] ${inWindow.length} request(s) in the window: ${inWindow.map((r) => r.provider).join(', ') || '(none logged — the local server may be unavailable)'}`,
    );
  } finally {
    await quit(driver, td);
    removeIsolatedRoot(root);
  }
}

// ── Part C — live, real providers (opt-in) ───────────────────────────────────

/**
 * The arms the brief asks for. `null` = leave the copy as configured.
 * Each arm boots ITS OWN isolated copy of the real database: the run's record
 * lands in a disposable app_state and no key ever leaves the webview.
 *
 * An arm MAY pin a FIXED reasoning effort (`reasoning: { effort }`). The runner
 * then sends that level for every probe and the record proves
 * `requested = effective`, so model qualification measures the MODEL at one
 * level rather than letting Auto bounce between them. `--reasoning <effort>`
 * applies a fixed effort to every arm that does not declare its own.
 *
 * The current v3.79.23 Luna arm is `openai/gpt-6-luna`; `openai/gpt-5.6-luna`
 * is the model the AppWorkspace review recorded as writing no action blocks and
 * is deliberately NOT the current arm.
 */
const ARMS = {
  configured: null,
  'or-flash-lite': { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' },
  'or-3.5-flash': { provider: 'openrouter', model: 'google/gemini-3.5-flash' },
  'or-glm': { provider: 'openrouter', model: 'z-ai/glm-5.3-flash' },
  'or-luna': { provider: 'openrouter', model: 'openai/gpt-6-luna' },
  'or-luna-medium': { provider: 'openrouter', model: 'openai/gpt-6-luna', reasoning: { effort: 'medium' } },
  deepseek: { provider: 'deepseek', model: 'deepseek-flash' },
  'gemini-direct': { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
};

/** The renderer's fixed-reasoning test seam (see AtlasCompatibilityCard.tsx). */
const CAPABILITY_FIXED_REASONING_KEY = 'gn.capability.fixedReasoning';

/** The `--reasoning <effort>` CLI flag, or null. */
function cliReasoningEffort() {
  for (let i = 0; i < process.argv.length; i++) {
    if (process.argv[i] === '--reasoning' && process.argv[i + 1]) {
      const v = String(process.argv[i + 1]).trim();
      // Only a plausible effort word — never free text into the profile.
      if (/^[a-z][a-z-]{1,19}$/i.test(v)) return v;
    }
  }
  return null;
}

/** The fixed effort an arm requests: its own, else the CLI flag, else null. */
function armReasoningEffort(arm, cli) {
  const own = arm?.reasoning?.effort;
  return own ? String(own) : cli ?? null;
}

function patchCopyForArm(dbPath, arm) {
  if (!arm) return;
  const db = new DatabaseSync(dbPath);
  try {
    const column = MODEL_DB_COLUMN[arm.provider];
    db.prepare('UPDATE settings SET cloud_provider = ?').run(arm.provider);
    if (column) db.prepare(`UPDATE settings SET ${column} = ?`).run(arm.model);
    console.log(`  [live] copy configured: ${arm.provider} / ${arm.model}`);
  } finally {
    db.close();
  }
}

/** Read named columns from the COPY's settings row (never the production row). */
function readCopyColumns(dbPath, columns) {
  const database = new DatabaseSync(dbPath);
  try {
    return database.prepare(`SELECT ${columns.join(', ')} FROM settings WHERE id = 1`).get() ?? {};
  } finally {
    database.close();
  }
}

/** Resolve the effective provider/model for an arm from the COPY. */
function resolveArmTarget(dbPath, arm) {
  const provider = arm?.provider ?? String(readCopyColumns(dbPath, ['cloud_provider']).cloud_provider ?? 'configured');
  if (arm?.model) return { provider, model: arm.model };
  const modelColumn = MODEL_DB_COLUMN[provider];
  const model = modelColumn ? readCopyColumns(dbPath, [modelColumn])[modelColumn] ?? null : null;
  return { provider, model: model == null ? null : String(model) };
}

/**
 * The credential preflight, on the COPY alone (no app boot): read the encrypted
 * value, decrypt it with the COPIED salt, and classify. A distinct verdict here
 * is what stops a local decryption failure being reported as `provider_error`.
 * The plaintext is returned for the bounded auth probe and NEVER logged.
 */
function preflightLiveArm({ dbPath, saltPath, provider }) {
  const column = CREDENTIAL_DB_COLUMN[provider];
  const storedValue = column ? readCopyColumns(dbPath, [column])[column] : null;
  const saltCopied = !!saltPath && existsSync(saltPath);
  const salt = saltCopied ? readFileSync(saltPath) : null;
  const classification = salt
    ? classifyStoredCredential(storedValue, { salt, machine: machineProfileFromEnv() })
    : { state: storedValue ? 'decrypt_failed' : 'unset', encryptedPresent: !!(storedValue && String(storedValue).length) };
  const verdict = classifyCredentialVerdict(classification);
  return {
    provider,
    encryptedPresent: !!classification.encryptedPresent,
    state: classification.state,
    saltCopied,
    verdict,
    plaintext: classification.plaintext,
  };
}

/** Read the DECRYPTED credential through the app's own `settings_get`. */
async function readAppCredential(driver, provider) {
  const wireKey = CREDENTIAL_WIRE_KEY[provider];
  if (!wireKey) return null;
  const s = await invokeInPage(driver, 'settings_get');
  return s ? s[wireKey] : null;
}

async function partC() {
  console.log('\n══ PART C — LIVE verification on copies of the real database ══');
  if (!existsSync(REAL_DB)) {
    console.log('  [skip] the live database is not present');
    return;
  }
  const requested = [];
  for (let i = 0; i < process.argv.length; i++) {
    if (process.argv[i] === '--arm' && process.argv[i + 1]) requested.push(process.argv[i + 1]);
  }
  const armNames = requested.length > 0 ? requested : ['configured'];
  const cliReasoning = cliReasoningEffort();
  if (cliReasoning) console.log(`  [live] fixed reasoning effort requested for every arm: ${cliReasoning}`);
  const saltSource = productionSaltPath();
  const prodBefore = { db: fileIdentity(REAL_DB), salt: fileIdentity(saltSource) };
  const report = { startedAt: new Date().toISOString(), arms: [] };
  let didOrdinaryChat = false;

  for (const armName of armNames) {
    const arm = ARMS[armName];
    if (armName !== 'configured' && arm === undefined) {
      console.log(`  [skip] unknown arm "${armName}"`);
      continue;
    }
    const safe = armName.replace(/[^a-z0-9]+/gi, '_');
    const requestedReasoning = armReasoningEffort(arm, cliReasoning);
    const root = createIsolatedRoot(`gn_capability_live_${safe}_`);
    const db = join(root, 'database', 'gunnars.db');
    const armResult = {
      arm: armName,
      provider: arm?.provider ?? null,
      model: arm?.model ?? null,
      onScreen: null,
      isolatedRoot: { db: [], salt: false },
      credential: null,
      providerAuth: null,
      requestedReasoning,
      reasoning: null,
      dimensions: {},
      cases: {},
      attribution: null,
      certification: null,
      ordinaryChat: null,
      blocked: null,
      elapsedMs: null,
    };
    report.arms.push(armResult);
    let driver;
    let td;
    let waitFor;
    try {
      console.log(`\n── live arm: ${armName} (${arm ? `${arm.provider}/${arm.model}` : 'as configured'}) ──`);

      // A. Self-contained copy: database + the matching per-installation salt.
      const copy = copyDatabaseIntoRoot({ root, sourceDb: REAL_DB });
      const salt = copySaltIntoRoot({ root, saltSource });
      armResult.isolatedRoot = { db: copy.copied, salt: salt.copied };
      console.log(`  [live] isolated root ${root} — db: [${copy.copied.join(', ')}], salt copied: ${salt.copied}`);
      neutraliseOutbound(db, (m) => console.log(`  [live] ${m}`));
      patchCopyForArm(db, arm);

      const target = resolveArmTarget(db, arm);
      armResult.provider = target.provider;
      armResult.model = target.model;

      // B. Credential preflight on the copy — BEFORE booting the app.
      const preflight = preflightLiveArm({ dbPath: db, saltPath: salt.path, provider: target.provider });
      armResult.credential = {
        provider: target.provider,
        encryptedPresent: preflight.encryptedPresent,
        saltCopied: preflight.saltCopied,
        state: preflight.state,
        usable: preflight.verdict.ok,
        verdict: preflight.verdict.code,
      };
      console.log(
        `  [live] credential preflight: provider=${target.provider} encryptedPresent=${preflight.encryptedPresent} saltCopied=${preflight.saltCopied} state=${preflight.state} verdict=${preflight.verdict.code}`,
      );

      if (!salt.copied) {
        armResult.blocked = 'CREDENTIAL_CONTEXT_MISSING';
        liveFailures.push(`${armName}: CREDENTIAL_CONTEXT_MISSING — production .encryption_salt not found at ${saltSource}`);
        continue;
      }
      if (!preflight.verdict.ok) {
        armResult.blocked = preflight.verdict.code;
        liveFailures.push(`${armName}: ${preflight.verdict.code} — ${preflight.verdict.reason}`);
        continue;
      }
      if (!preflight.plaintext) {
        armResult.blocked = 'CREDENTIAL_MISSING';
        liveFailures.push(`${armName}: CREDENTIAL_MISSING — the credential decrypted to nothing`);
        continue;
      }

      // C. Boot the isolated instance and CONFIRM the app decrypts the copy.
      ({ driver, td, waitFor } = await boot(db, { tag: `LIVE-${armName}`, dataDir: root }));
      await openSettings(driver, waitFor);
      const onScreen = await driver.executeScript(`
        const t = document.querySelector('[data-testid=model-picker-trigger]');
        return t ? t.innerText.replace(/\\n/g, ' ') : '';`);
      armResult.onScreen = onScreen.trim();
      console.log(`  [live] on screen: ${armResult.onScreen}`);

      const appVerdict = classifyAppCredential(await readAppCredential(driver, target.provider));
      if (!appVerdict.ok) {
        armResult.blocked = `${appVerdict.code}_APP`;
        liveFailures.push(`${armName}: ${appVerdict.code} (app-side) — the app could not decrypt the copied credential`);
        continue;
      }

      // D. Bounded provider AUTH probe — before the six dimensions.
      const auth = await probeProviderAuth({ provider: target.provider, model: target.model, apiKey: preflight.plaintext });
      armResult.providerAuth = { reached: auth.reached, status: auth.status ?? null, code: auth.code };
      console.log(`  [live] provider auth probe: reached=${auth.reached} status=${auth.status ?? '-'} code=${auth.code}`);
      if (auth.code !== 'OK') {
        armResult.blocked = auth.code === 'CREDENTIAL_REJECTED_BY_PROVIDER' ? 'CREDENTIAL_REJECTED_BY_PROVIDER' : `PROVIDER_AUTH_${auth.code}`;
        liveFailures.push(`${armName}: ${armResult.blocked} (auth probe status=${auth.status ?? '-'})`);
        continue;
      }

      // E. The six capability dimensions, through the real app.
      await driver.executeScript(
        "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
      );
      // Seed the fixed-reasoning pin BEFORE the run so every probe is sent at
      // that level. This is the renderer's test-only seam; it is cleared right
      // after the run and never touches production state.
      if (requestedReasoning) {
        await driver.executeScript(
          `localStorage.setItem(${JSON.stringify(CAPABILITY_FIXED_REASONING_KEY)}, ${JSON.stringify(requestedReasoning)});`,
        );
        console.log(`  [live] fixed reasoning seeded: ${requestedReasoning}`);
      } else {
        await driver.executeScript(`localStorage.removeItem(${JSON.stringify(CAPABILITY_FIXED_REASONING_KEY)});`);
      }
      const verify = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
      const startedAt = Date.now();
      await verify.click();
      await waitRun(driver, waitFor, 1_200_000, `live run ${armName}`);
      const rows = await readRows(driver);
      armResult.elapsedMs = Date.now() - startedAt;
      armResult.dimensions = Object.fromEntries(
        rows.map((r) => [r.dimension, { state: r.state, code: r.code || null, stage: r.stage || null }]),
      );
      console.log('  [live] dimensions: ' + JSON.stringify(armResult.dimensions));

      // Case-level diagnostics from the PERSISTED record (3.79.22 follow-up).
      // A dimension-level `repair_refused` or `empty_response` cannot be
      // diagnosed without the case: which tool was expected, which names the
      // parser actually read, the provider's finish/block reason, and — for an
      // artifact — the EXACT RepairCode. All of it is bounded and content-free
      // (codes, tool names, counts, lengths, provider reasons); no prompt, reply
      // body, document text or credential is ever read into the report.
      const CASE_FIELDS = [
        'caseId',
        'passed',
        'code',
        'stage',
        'structure',
        'repair',
        'repairCode',
        'expectedTool',
        'actualTools',
        'responseChars',
        'diagnostic',
        'finishReason',
        'blockReason',
        'candidateCount',
        'executionReached',
        'readbackReached',
        // 3.79.23 — the measured tool protocol (native vs textual), content-free.
        'toolChannel',
        'routeCapability',
        'nativeSchemasSent',
        'nativeToolCallsSeen',
        'toolCallId',
        'toolResultConsumed',
        'conflictingTextualTools',
        'rejectedToolNames',
      ];
      const projectCase = (c) =>
        Object.fromEntries(CASE_FIELDS.filter((k) => c != null && c[k] !== undefined).map((k) => [k, c[k]]));
      let cases = {};
      try {
        // The renderer's channel name is mapped by `tauriAdapter` to the Rust
        // command (snake_case); invoking the raw channel name here would fail
        // with "Command appState:get not found" (measured).
        const raw = await invokeInPage(driver, 'app_state_get', { key: 'gunnars_notebook_capability_results' });
        const parsed = raw ? JSON.parse(raw) : { records: [] };
        const targetKey = `${target.provider}|${String(target.model ?? '').trim()}|`;
        const rec = (parsed.records ?? []).find((r) => r.targetKey === targetKey);
        armResult.reasoning = rec?.reasoning ?? null;
        for (const [dim, result] of Object.entries(rec?.dimensions ?? {})) {
          cases[dim] = (result.cases ?? []).map(projectCase);
        }
        console.log(
          `  [live] case diagnostics: tool_use=${JSON.stringify(cases.tool_use ?? [])} artifact_create=${JSON.stringify(cases.artifact_create ?? [])}`,
        );
      } catch (e) {
        console.log(`  [live] case-level read failed: ${String(e).slice(0, 120)}`);
      }
      armResult.cases = cases;

      check(`${armName}: a record exists for every dimension`, rows.length === 6);
      check(
        `${armName}: no dimension was left unverified`,
        rows.every((r) => ['verified', 'failed', 'not_applicable'].includes(r.state)),
        rows.map((r) => `${r.dimension}:${r.state}`).join(','),
      );

      // Fixed-reasoning proof: the record states the FIXED level requested AND
      // the level the transport actually sent. A requested level that was not
      // effective (or vice versa) is a qualification failure, not a footnote.
      if (requestedReasoning) {
        const req = armResult.reasoning?.requested ?? null;
        const eff = armResult.reasoning?.effective ?? null;
        console.log(`  [live] reasoning proof: requested=${req} effective=${eff} (pinned ${requestedReasoning})`);
        const ok = req === requestedReasoning && eff === requestedReasoning;
        check(`${armName}: fixed reasoning requested = effective = ${requestedReasoning}`, ok, `requested=${req}, effective=${eff}`);
        if (!ok) {
          liveFailures.push(`${armName}: FIXED_REASONING_NOT_PROVEN (requested=${req}, effective=${eff}, pinned=${requestedReasoning})`);
        }
      }
      // Clear the test-only pin; the isolated root is removed anyway.
      await driver.executeScript(`localStorage.removeItem(${JSON.stringify(CAPABILITY_FIXED_REASONING_KEY)});`);

      // F. Provider attribution from the app's own ledger. A result is only
      // Gemini-tested if a Gemini request actually left the application.
      const ledger = await invokeInPage(driver, 'ai_performance_list', { hoursBack: 1 });
      const attribution = selectAttribution(ledger ?? [], {
        provider: target.provider,
        model: target.model,
        since: startedAt - 5000,
      });
      armResult.attribution = attribution;
      console.log(
        `  [live] attribution: matchingRequests=${attribution.matchingRequests} providers=[${attribution.providersInWindow.join(', ')}] models=[${attribution.modelsInWindow.join(', ')}]`,
      );

      const certification = evaluateArmCertification({
        provider: target.provider,
        model: target.model,
        dimensions: armResult.dimensions,
        attribution,
      });
      armResult.certification = { ok: certification.ok, attestation: certification.attestation, failures: certification.failures };
      if (certification.ok) {
        console.log('  [live] CERTIFIED: every required dimension verified and a target-provider request was recorded.');
      } else {
        console.log(`  [live] NOT CERTIFIED: ${certification.failures.map((f) => f.code).join(', ')}`);
        for (const f of certification.failures) {
          const dim = f.dimension ? ` (${f.dimension}: ${f.state}${f.stage ? ' @ ' + f.stage : ''}${f.failureCode ? ' / ' + f.failureCode : ''})` : '';
          liveFailures.push(`${armName}: ${f.code}${dim}${f.detail ? ` — ${f.detail}` : ''}`);
        }
      }

      // G. One ordinary Atlas request after verification — on the FIRST arm
      // only — proving the verifier did not alter normal provider behaviour.
      // The ledger must show the TARGET provider/model answered; a local
      // llamacpp row can never satisfy this.
      if (!didOrdinaryChat) {
        didOrdinaryChat = true;
        console.log('  [live] one ordinary chat turn after verification…');
        try {
          await driver.executeScript("window.location.hash = '#/';");
          await sleep(1500);
          const chatStart = Date.now();
          const hasInput = await driver.executeScript(`
            const els = [...document.querySelectorAll('textarea')];
            const el = els.find(t => t.offsetParent !== null && !t.disabled && !t.readOnly);
            if (!el) return false;
            el.setAttribute('data-e2e-chat','1');
            return true;`);
          if (hasInput) {
            await driver.executeScript(`
              const el = document.querySelector('[data-e2e-chat]');
              const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
              setter.call(el, 'Svaraðu í einni setningu: hvað er 2 + 2?');
              el.dispatchEvent(new Event('input', { bubbles: true }));
              return true;`);
            const sent = await driver.executeScript(`
              const btn = document.querySelector('button svg.lucide-send')?.closest('button')
                || [...document.querySelectorAll('button')].find(b => /send|senda/i.test(b.getAttribute('aria-label') || ''));
              if (btn) btn.click();
              return !!btn;`);
            if (!sent) {
              const input = await driver.findElement(By.css('[data-e2e-chat="1"]'));
              await input.sendKeys(Key.ENTER);
            }
            await waitFor(
              async () => {
                try {
                  const perf = await invokeInPage(driver, 'ai_performance_list', { hoursBack: 1 });
                  return evaluateOrdinaryChat(perf ?? [], { provider: target.provider, model: target.model, since: chatStart }).ok;
                } catch {
                  return false;
                }
              },
              180000,
              `no ${target.provider} ordinary chat request after verification`,
            )
              .then(() => true)
              .catch(() => false);
            const chatRows = await invokeInPage(driver, 'ai_performance_list', { hoursBack: 1 });
            const chatProof = evaluateOrdinaryChat(chatRows ?? [], { provider: target.provider, model: target.model, since: chatStart });
            armResult.ordinaryChat = chatProof;
            check(
              `an ordinary Atlas request is answered by ${target.provider}/${target.model} after verification (ledger)`,
              chatProof.ok,
              `matching=${chatProof.matchingRows}, localRows=${chatProof.localRows}`,
            );
          } else {
            console.log('  [live] the chat input was not found — skipping the post-verification chat check');
          }
        } catch (e) {
          console.log(`  [live] the post-verification chat check could not run: ${String(e).slice(0, 160)}`);
        }
      }
    } finally {
      await quit(driver, td);
      if (!removeIsolatedRoot(root)) console.log(`  [live] WARNING: could not fully remove isolated root ${root}`);
    }
  }

  const prodAfter = { db: fileIdentity(REAL_DB), salt: fileIdentity(saltSource) };
  const protection = productionUnchanged(prodBefore, prodAfter);
  report.productionProtection = protection;
  check(
    'the production database and salt were NOT modified by any live arm',
    protection.unchanged,
    protection.changed.join('; '),
  );

  try {
    writeFileSync(join(HERE, 'capability-live-report.json'), JSON.stringify(report, null, 2));
    console.log('  [live] report written: .e2e-tauri/capability-live-report.json');
  } catch {}
}

async function main() {
  preflight();
  // Recover from any earlier crashed run: remove only `gn_capability_*` temp
  // artefacts (never anything else in the temp directory).
  const swept = cleanupStaleCapabilityTemp();
  if (swept.length) console.log(`[capability] removed ${swept.length} stale temp artefact(s): ${swept.join(', ')}`);
  // A focused `--live --arm <name>` run is the capability verification itself;
  // Parts A and B are separate, default-run suites and are skipped so ONE clean
  // live attempt is not delayed by a ~25-minute local run.
  const liveOnlyArm = LIVE && process.argv.includes('--arm');
  if (liveOnlyArm) {
    console.log('[capability] --live --arm: running the live arm only (Parts A/B skipped — run without --arm to exercise them).');
  } else {
    await partA();
    await partB();
  }
  if (LIVE) await partC();

  if (failures.length) console.log(`\n[capability] HARNESS ASSERTIONS FAILED: ${failures.join(' | ')}`);
  else console.log('\n[capability] HARNESS ASSERTIONS PASSED');
  if (LIVE) {
    if (liveFailures.length) console.log(`[capability] LIVE ARM(S): NOT CERTIFIED — ${liveFailures.join(' | ')}`);
    else console.log('[capability] LIVE ARM(S): CERTIFIED');
  }
  const ok = failures.length === 0 && liveFailures.length === 0;
  console.log(`\n[capability] ${ok ? 'ALL CHECKS PASSED' : 'HARNESS COMPLETED WITH FAILURES'}`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error('\n[capability] harness aborted:', e?.stack ?? e);
  process.exit(1);
});
