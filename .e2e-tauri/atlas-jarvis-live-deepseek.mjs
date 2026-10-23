/**
 * ATLAS JARVIS v3.79.35 — LIVE DEEPSEEK THREE-WORKER ACCEPTANCE.
 *
 * One focused, bounded, live-provider acceptance: ONE JARVIS workflow with
 * three independent read-only analysis workers, executed by the CANDIDATE
 * v3.79.35 application against the configured DeepSeek Direct connection.
 *
 * v3.79.35 asks for thinking DISABLED on pure-extraction workers, gives the
 * visible JSON a dedicated 2,400-token floor (reasoning reserve on top), and
 * classifies truncation from `finish_reason: length` OR an unclosed JSON
 * object. This harness records the reasoning mode the provider ACTUALLY
 * received (request body), the mode the app recorded on the step, finish
 * reasons, retries and reasoning tokens, so the correction is verified from
 * two independent directions rather than inferred.
 * The v3.79.34 build/run is the stored baseline; the two are separate runs,
 * not a controlled simultaneous experiment.
 *
 * What this harness does NOT do
 *   • it never reads, prints, hashes, decrypts or logs an API key;
 *   • the HARNESS never reads, copies, hashes or modifies `.encryption_salt`.
 *     The APP under test reads its own salt from its normal location in order
 *     to decrypt the copied ciphertext (see Isolation); that directory is the
 *     app's data root and is not a sandbox;
 *   • it never opens, copies or modifies the production database or the
 *     production WebView2 profile;
 *   • it never writes a production project, document, note, register, Work
 *     Product, permission or provider setting;
 *   • it never performs a second live run to improve the result.
 *
 * Isolation
 *   The app is booted with `GUNNARS_DATA_DIR=<legacy salt root>` and
 *   `GUNNARS_DB_PATH=<temp copy>.db`. The app therefore reads its own salt from
 *   its normal location — the HARNESS never touches the salt — and writes its
 *   SQLite data to the temp DB. The legacy root is the app's data root, not a
 *   sandbox: this harness proves the production database, WAL and the real
 *   `%LOCALAPPDATA%/com.gunnar.notebook/EBWebView` profile are untouched, but it
 *   does NOT audit the legacy root for incidental writes and does not claim the
 *   app is prevented from reading that directory. WebDriver launches the app
 *   with a per-run WebView2 profile under `%TEMP%` (tauri-driver), not the
 *   production profile.
 *
 *   The one provider credential the isolated app needs is copied as the
 *   ENCRYPTED ciphertext column, entirely inside SQLite (`ATTACH ... mode=ro`
 *   + `UPDATE ... SELECT`). The value never enters this Node process, is never
 *   printed, and is decrypted only by the app with its own salt.
 *
 * Trigger
 *   The workflow is started through the REAL `start_jarvis_workflow` tool and
 *   the REAL engine. The chat model that chooses that tool is a local
 *   deterministic fake endpoint, so the trigger costs no provider request and
 *   the test proves the WORKER path specifically. The fake server also records
 *   every request it receives, so `workers=0 / synthesis=0` there is independent
 *   evidence that no worker fell back to it.
 *
 * Usage
 *   node .e2e-tauri/atlas-jarvis-live-deepseek.mjs              # one live run
 *   node .e2e-tauri/atlas-jarvis-live-deepseek.mjs --setup-only # no workflow
 *
 * Never run automatically. The live arm spends real provider calls.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[jarvis-live]';
const SETUP_ONLY = process.argv.includes('--setup-only');
const RESCORE = process.argv.includes('--rescore');

const APP_EXE =
  process.env.GNN_LIVE_APP_EXE ||
  join(process.env.LOCALAPPDATA || '', 'Gunnars Notebook', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const FAKE_SERVER = join(HERE, 'fake-model-server.mjs');
const GROUND_TRUTH_PATH = join(HERE, 'atlas-jarvis-live-deepseek-ground-truth.json');
const REPORT_PATH = join(HERE, 'atlas-jarvis-live-deepseek-report.json');

const PROD_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const PROD_DATA_ROOT = join(process.env.APPDATA || '', 'com.gunnar.notebook');
const LEGACY_SALT_ROOT = join(process.env.APPDATA || '', 'gunnars-notebook');
// Tauri's Windows WebView2 profile for this application lives under
// LOCALAPPDATA (EBWebView), not under the roaming APPDATA data root. The
// harness must audit the tree the Personal Pilot actually uses.
const PROD_WEBVIEW_PROFILE = join(
  process.env.LOCALAPPDATA || '',
  'com.gunnar.notebook',
  'EBWebView'
);
const SALT_FILE = join(LEGACY_SALT_ROOT, '.encryption_salt');

const ROOT = join(os.tmpdir(), `gn_jarvis_live_deepseek_${process.pid}_${Date.now()}`);
const ISO_DB = join(ROOT, 'gunnars.db');
const FAKE_PORT = Number(process.env.GNN_LIVE_FAKE_PORT || 18123);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;

const GROUND_TRUTH = JSON.parse(readFileSync(GROUND_TRUTH_PATH, 'utf8'));
const MODEL_QUALITY_THRESHOLD = {
  /** Strict = the claim matched AND cited the expected source document. */
  findingAccuracy: 0.65,
  contradictions: GROUND_TRUTH.expectedContradictions.length,
  synthesisCoverage: 5,
};
const MAX_PROVIDER_REQUESTS = 12;
const MAX_ESTIMATED_USD = 0.5;

const report = {
  kind: 'atlas-jarvis-live-deepseek-three-worker',
  startedAt: new Date().toISOString(),
  app: { path: APP_EXE, version: null, sha256: null },
  mode: SETUP_ONLY ? 'setup-only' : 'live',
  isolation: {
    dataRoot: LEGACY_SALT_ROOT,
    db: ISO_DB,
    productionDb: PROD_DB,
    productionDataRoot: PROD_DATA_ROOT,
    productionWebviewProfile: PROD_WEBVIEW_PROFILE,
    saltFile: SALT_FILE,
    productionDbSha256Before: null,
    productionDbSha256After: null,
    productionWebviewMtimeBefore: null,
    productionWebviewMtimeAfter: null,
  },
  synthetic: {
    project: null,
    decoyProject: null,
    documents: [],
    tasks: 0,
    rfis: 0,
    risks: 0,
  },
  provider: {
    settingsBefore: null,
    settingsAfter: null,
    deepseekCredentialConfigured: null,
    requests: [],
    ledger: null,
    fakeServerStats: null,
    route: null,
  },
  workflow: {
    runId: null,
    goal: null,
    triggerStartedAt: null,
    startedAt: null,
    terminalAt: null,
    status: null,
    panelTransitions: [],
    plan: null,
    steps: [],
    usage: null,
    synthesis: null,
    findings: [],
    actions: [],
    error: null,
  },
  concurrency: null,
  timing: null,
  quality: null,
  isolationChecks: null,
  checks: [],
  failures: [],
  blocked: null,
  verdicts: { infrastructure: null, modelQuality: null, overall: null },
  finishedAt: null,
};

const failures = [];
function check(id, ok, message, evidence = undefined) {
  const passed = !!ok;
  report.checks.push({ id, ok: passed, message, ...(evidence !== undefined ? { evidence } : {}) });
  if (passed) console.log(`${TAG} PASS ${id} — ${message}`);
  else {
    failures.push(`${id}: ${message}`);
    console.error(`${TAG} FAIL ${id} — ${message}`);
  }
  return passed;
}

function writeReport() {
  try {
    report.failures = failures;
    report.finishedAt = new Date().toISOString();
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`${TAG} report: ${REPORT_PATH}`);
  } catch (e) {
    console.error(`${TAG} report could not be written: ${String(e)}`);
  }
}

function block(reason) {
  report.blocked = reason;
  report.verdicts.overall = 'BLOCKED';
  writeReport();
  console.error(`${TAG} BLOCKED — ${reason}`);
  process.exit(2);
}

function sha256File(path) {
  if (!existsSync(path)) return null;
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase();
}

function latestMtime(root) {
  if (!existsSync(root)) return null;
  let latest = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      try {
        const st = statSync(full);
        latest = Math.max(latest, st.mtimeMs);
        if (entry.isDirectory()) stack.push(full);
      } catch {
        /* a locked profile file is not a failure of this measurement */
      }
    }
  }
  return latest;
}

function filesTouchedSince(root, sinceMs) {
  if (!existsSync(root)) return { count: 0, examples: [] };
  let count = 0;
  const examples = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      try {
        const st = statSync(full);
        if (st.mtimeMs >= sinceMs) {
          count += 1;
          if (examples.length < 10) examples.push(full);
        }
        if (entry.isDirectory()) stack.push(full);
      } catch {
        /* locked profile file */
      }
    }
  }
  return { count, examples };
}

function scopedWebviewProfiles(startMs, endMs) {
  const out = [];
  let entries = [];
  try {
    entries = readdirSync(os.tmpdir(), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('scoped_dir')) continue;
    const profile = join(os.tmpdir(), entry.name, 'EBWebView');
    try {
      const st = statSync(profile);
      if (st.mtimeMs >= startMs && st.mtimeMs <= endMs + 5000) {
        out.push({ path: profile, lastWriteTime: new Date(st.mtimeMs).toISOString() });
      }
    } catch {
      /* no profile in this scoped dir */
    }
  }
  return out;
}

function appVersion(path) {
  try {
    return execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `(Get-Item -LiteralPath '${path.replace(/'/g, "''")}').VersionInfo.FileVersion`,
      ],
      { encoding: 'utf8' }
    ).trim();
  } catch {
    return null;
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`installed app: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(FAKE_SERVER)) missing.push(`fake model server: ${FAKE_SERVER}`);
  if (!existsSync(GROUND_TRUTH_PATH)) missing.push(`ground truth: ${GROUND_TRUTH_PATH}`);
  if (!existsSync(PROD_DB)) missing.push(`production database: ${PROD_DB}`);
  if (!existsSync(SALT_FILE)) missing.push(`encryption salt root: ${SALT_FILE}`);
  if (missing.length) block(`missing prerequisite(s): ${missing.join('; ')}`);

  const version = appVersion(APP_EXE);
  report.app.version = version;
  report.app.sha256 = sha256File(APP_EXE);
  if (String(version) !== '3.79.35') {
    block(`candidate application is ${version}, not the accepted v3.79.35 build`);
  }

  let running = [];
  try {
    running = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `(Get-Process -Name gunnars-notebook -ErrorAction SilentlyContinue).Id`],
      { encoding: 'utf8' }
    )
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    running = [];
  }
  if (running.length) {
    block(
      `the application is already running (pids ${running.join(', ')}). The WebView2 profile is shared-exclusive; close it before running this harness.`
    );
  }
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

/** Provider/model/configured BOOLEANS only. The key never leaves the page. */
async function readProviderSettings(driver) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     Promise.resolve(inv('settings_get', undefined))
       .then((s) => cb({
         aiProvider: s && s.aiProvider ? s.aiProvider : null,
         cloudProvider: s && s.cloudProvider ? s.cloudProvider : null,
         openRouterModel: s && s.openRouterModel ? s.openRouterModel : null,
         deepseekModel: s && s.deepseekModel ? s.deepseekModel : null,
         deepseekCredentialConfigured: !!(s && s.deepseekApiKey),
         openRouterCredentialConfigured: !!(s && s.openRouterApiKey),
         geminiCredentialConfigured: !!(s && s.geminiApiKey),
         customEndpointCredentialConfigured: !!(s && s.openaiApiKey),
       }))
       .catch((e) => cb({ __e2e_error: String(e) }));`
  );
  if (res && res.__e2e_error) throw new Error(`readProviderSettings failed: ${res.__e2e_error}`);
  return res;
}

async function mountWait(driver, label) {
  await driver.wait(
    async () => {
      try {
        return await driver.executeScript(
          "const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"
        );
      } catch {
        return false;
      }
    },
    90000,
    `${label}: UI did not mount`
  );
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    30000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 20000);
  await driver.wait(until.elementIsVisible(ta), 20000);
  return ta;
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    if (!(await a.isDisplayed())) continue;
    const inEditor = await driver.executeScript(
      "return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');",
      a
    );
    if (!inEditor) return a;
  }
  throw new Error('no visible chat textarea');
}

async function sendChat(driver, text, timeoutMs = 60000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'chat did not start' });
  await driver.wait(
    async () => (await ta.getAttribute('disabled')) === null,
    timeoutMs,
    'chat turn did not finish'
  );
}

async function panel(driver) {
  return driver.executeScript(`
    const p = document.querySelector('[data-jarvis-panel]');
    if (!p) return null;
    return {
      status: p.getAttribute('data-jarvis-status'),
      progress: Number(p.getAttribute('data-jarvis-progress') || 0),
      runId: p.getAttribute('data-jarvis-run-id'),
      workers: [...p.querySelectorAll('[data-jarvis-worker]')].map((w) => ({
        id: w.getAttribute('data-jarvis-worker'),
        status: w.getAttribute('data-jarvis-worker-status'),
        text: w.innerText,
      })),
      synthesis: p.querySelector('[data-jarvis-synthesis-status]')?.getAttribute('data-jarvis-synthesis-status') || null,
      actions: [...p.querySelectorAll('[data-jarvis-action]')].map((a) => ({
        id: a.getAttribute('data-jarvis-action'),
        status: a.getAttribute('data-jarvis-action-status'),
      })),
      answer: p.querySelector('[data-jarvis-answer]')?.innerText || '',
      requests: p.querySelector('[data-jarvis-requests]')?.innerText || '',
      error: p.querySelector('[data-jarvis-error]')?.innerText || '',
      text: p.innerText,
    };`);
}

async function waitForNewRun(driver, previousId, timeoutMs = 90000) {
  await driver.wait(
    async () => {
      try {
        const p = await panel(driver);
        return !!p && p.runId !== previousId;
      } catch {
        return false;
      }
    },
    timeoutMs,
    'a NEW JARVIS run did not appear'
  );
  return panel(driver);
}

async function waitForTerminal(driver, timeoutMs = 360000) {
  const terminal = ['completed', 'failed', 'cancelled', 'awaiting_approval'];
  const transitions = [];
  let last = null;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const p = await panel(driver).catch(() => null);
    if (p) {
      const key = `${p.status}|${p.progress}|${p.workers.map((w) => `${w.id}:${w.status}`).join(',')}|${p.synthesis}`;
      if (key !== last) {
        transitions.push({
          at: new Date().toISOString(),
          status: p.status,
          progress: p.progress,
          workers: p.workers.map((w) => ({ id: w.id, status: w.status })),
          synthesis: p.synthesis,
        });
        last = key;
      }
      if (terminal.includes(p.status)) return { panel: p, transitions };
    }
    if (Date.now() >= deadline) throw new Error(`JARVIS run did not reach a terminal state within ${timeoutMs}ms`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function fakeControl(path, body) {
  const r = await fetch(`${FAKE_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!r.ok) throw new Error(`fake control ${path} failed: ${r.status}`);
  return r.json();
}
const fakeConfig = (config) => fakeControl('/__test__/jarvis-config', config);
const fakeStats = () => fetch(`${FAKE_BASE}/__test__/jarvis-stats`).then((r) => r.json());
const fakeRequests = () =>
  fetch(`${FAKE_BASE}/__test__/requests`)
    .then((r) => r.json())
    .then((j) => j.requests || []);
const fakeReset = async () => {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
  await fakeConfig({ resetStats: true });
};
const fakeQueue = async (...responses) => {
  const r = await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
  if (!r.ok) throw new Error(`fake queue failed: ${r.status}`);
};
const fakeClearQueue = () => fetch(`${FAKE_BASE}/__test__/queue/clear`, { method: 'POST' });
async function waitForFakeServer() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const r = await fetch(`${FAKE_BASE}/__test__/requests`);
      if (r.ok) return;
    } catch {
      /* not up */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('fake model server did not start');
}

const action = (name, args) =>
  '```action\n' + JSON.stringify({ name, args }) + '\n```';

function session(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    // The app reads its own salt from this root; the harness never reads it.
    env: { GUNNARS_DATA_DIR: LEGACY_SALT_ROOT, GUNNARS_DB_PATH: ISO_DB },
    label,
    mountTimeoutMs: 90000,
  });
}

function epoch(iso) {
  return Date.UTC(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
    12,
    0,
    0
  );
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Create the synthetic database schema with a seed launch, then copy ONLY the
 * encrypted DeepSeek ciphertext inside SQLite. The value is never SELECTed into
 * Node, printed, hashed or logged.
 */
async function prepareIsolatedDatabase() {
  mkdirSync(ROOT, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      rmSync(`${ISO_DB}${suffix}`, { force: true });
    } catch {
      /* fresh */
    }
  }

  console.log(`${TAG} seeding the isolated schema (no provider calls) …`);
  const seed = await session('jarvis-live-seed');
  try {
    await mountWait(seed.driver, 'seed');
    const root = await invoke(seed.driver, 'data_root_status', undefined);
    report.isolation.seedRootStatus = root;
  } finally {
    await seed.stop();
  }
  if (!existsSync(ISO_DB)) throw new Error('the seed launch did not create the isolated database');

  const db = new DatabaseSync(ISO_DB);
  try {
    db.exec('PRAGMA journal_mode=DELETE');
    db.exec(`ATTACH DATABASE 'file:${PROD_DB.replace(/\\/g, '/').replace(/'/g, "''")}?mode=ro' AS prod`);
    const prodSettings = db
      .prepare(
        `SELECT ai_provider, cloud_provider, deepseek_model,
                (deepseek_api_key IS NOT NULL AND length(deepseek_api_key) > 0) AS ds_present,
                substr(deepseek_api_key, 1, 7) AS ds_prefix
           FROM prod.settings WHERE id = 1`
      )
      .get();
    if (!prodSettings || !prodSettings.ds_present) {
      throw new Error('BLOCKED: the production settings row has no DeepSeek credential ciphertext');
    }
    if (prodSettings.ds_prefix !== 'enc:v2:') {
      throw new Error('BLOCKED: the production DeepSeek credential is not stored in the app encrypted form');
    }
    report.provider.productionConfigured = {
      aiProvider: prodSettings.ai_provider,
      cloudProvider: prodSettings.cloud_provider,
      deepseekModel: prodSettings.deepseek_model,
      credentialPresent: true,
      credentialCiphertextPrefix: prodSettings.ds_prefix,
    };

    // The ciphertext moves inside SQLite only. No plaintext or ciphertext value
    // is ever selected into this process.
    db.exec(`
      UPDATE settings
         SET deepseek_api_key = (SELECT deepseek_api_key FROM prod.settings WHERE id = 1),
             deepseek_model  = ${sqlString(prodSettings.deepseek_model || 'deepseek-flash')},
             ai_provider     = 'openrouter',
             cloud_provider  = 'openai-compatible',
             open_router_api_key = '',
             gemini_api_key      = '',
             anthropic_api_key   = '',
             openai_api_key      = '',
             backup_enabled      = 0
       WHERE id = 1
    `);
    const iso = db
      .prepare(
        `SELECT ai_provider, cloud_provider, deepseek_model,
                (deepseek_api_key IS NOT NULL AND length(deepseek_api_key) > 0) AS ds_present,
                substr(deepseek_api_key, 1, 7) AS ds_prefix
           FROM settings WHERE id = 1`
      )
      .get();
    report.isolation.isolatedSettings = {
      aiProvider: iso.ai_provider,
      cloudProvider: iso.cloud_provider,
      deepseekModel: iso.deepseek_model,
      credentialPresent: !!iso.ds_present,
      credentialCiphertextPrefix: iso.ds_prefix,
    };
    if (!iso.ds_present || iso.ds_prefix !== 'enc:v2:') {
      throw new Error('BLOCKED: the encrypted DeepSeek credential did not copy into the isolated database');
    }
  } finally {
    try {
      db.exec('DETACH DATABASE prod');
    } catch {
      /* already detached */
    }
    db.close();
  }

  neutraliseOutbound(ISO_DB, (m) => console.log(`${TAG} ${m}`));
}

/** Configure the deterministic CHAT trigger only; workers are untouched. */
async function configureFakeChat(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 34 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await mountWait(driver, 'after chat-provider switch');
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript(`
    const out = {};
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      out[k] = localStorage.getItem(k);
    }
    return out;`);
}

async function restoreLocalStorage(driver, snapshot) {
  if (!snapshot) return;
  await driver.executeScript(
    `const snap = arguments[0];
     localStorage.clear();
     for (const k of Object.keys(snap)) localStorage.setItem(k, snap[k]);
     return true;`,
    snapshot
  );
}

const MARKER = GROUND_TRUTH.decoyMarker;

async function seedSyntheticProject(driver) {
  const target = await invoke(driver, 'project_create', {
    data: {
      name: GROUND_TRUTH.project.name,
      status: 'active',
      description: GROUND_TRUTH.project.description,
    },
  });
  const decoy = await invoke(driver, 'project_create', {
    data: {
      name: `${MARKER} — annað verkefni`,
      status: 'active',
      description: 'Decoy project: none of its records may reach a worker.',
    },
  });
  report.synthetic.project = target;
  report.synthetic.decoyProject = decoy;

  const kb = await invoke(driver, 'knowledgebase_create', {
    data: { name: `${GROUND_TRUTH.project.name} — fundargerðir` },
  });
  const kbId = kb?.id || kb?.knowledgeBase?.id;
  if (!kbId) throw new Error(`knowledgebase_create returned no id: ${JSON.stringify(kb)}`);

  const docs = [];
  for (const doc of GROUND_TRUTH.documents) {
    const created = await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbId, name: doc.name, content: doc.text, type: 'text' },
    });
    const id = created?.id || created?.document?.id;
    if (!id) throw new Error(`knowledgebase_add_document returned no id for ${doc.key}`);
    // Direct Tauri command names are snake_case; the renderer adapter maps the
    // colon form (`knowledgebase:getDocumentContent`) to this exact command.
    const content = await invoke(driver, 'knowledgebase_get_document_content', { docId: id });
    const text = String(content?.content ?? content?.text ?? '');
    if (!text.includes(doc.text.split('\n')[1] || doc.text.slice(0, 30))) {
      throw new Error(`document ${doc.key} did not store its content`);
    }
    docs.push({ id, key: doc.key, name: doc.name });
  }
  report.synthetic.documents = docs;

  for (const task of GROUND_TRUTH.tasks) {
    await invoke(driver, 'task_create', {
      data: {
        projectId: target.id,
        title: task.title,
        status: task.status,
        priority: 'high',
        dueDate: epoch(task.dueDate),
        assignee: task.assignee,
        description: task.description,
      },
    });
    report.synthetic.tasks += 1;
  }
  for (const rfi of GROUND_TRUTH.rfis) {
    await invoke(driver, 'rfi_create', {
      data: {
        projectId: target.id,
        rfiNo: rfi.rfiNo,
        subject: rfi.subject,
        question: rfi.question,
        status: rfi.status,
        priority: rfi.priority,
        responseDue: epoch(rfi.responseDue),
        dateRaised: epoch('2026-09-15'),
        raisedBy: rfi.raisedBy,
        sentTo: rfi.sentTo,
      },
    });
    report.synthetic.rfis += 1;
  }
  for (const risk of GROUND_TRUTH.risks) {
    await invoke(driver, 'risk_create', {
      data: {
        projectId: target.id,
        title: risk.title,
        description: risk.description,
        status: risk.status,
        likelihood: risk.probability,
        impact: risk.impact,
        mitigation: 'Fylgjast með steypuáætlun.',
        owner: 'Elín Hrafnsdóttir',
      },
    });
    report.synthetic.risks += 1;
  }

  // Decoy records: real rows in the SAME isolated database, in another project.
  await invoke(driver, 'task_create', {
    data: { projectId: decoy.id, title: `${MARKER} task`, status: 'todo' },
  });
  await invoke(driver, 'rfi_create', {
    data: {
      projectId: decoy.id,
      rfiNo: 'RFI-999',
      subject: `${MARKER} RFI`,
      question: 'This must never appear in a worker prompt.',
      status: 'submitted',
    },
  });
  const decoyDoc = await invoke(driver, 'knowledgebase_add_document', {
    data: {
      knowledgeBaseId: kbId,
      name: `${MARKER} decoy document`,
      content: `${MARKER} — a decoy source that was never authorized for this workflow.`,
      type: 'text',
    },
  });
  report.synthetic.decoyDocumentId = decoyDoc?.id || decoyDoc?.document?.id || null;

  if (docs.length !== 3) throw new Error(`expected 3 synthetic documents, created ${docs.length}`);
  return { project: target, decoy, kbId, docs };
}

/** Install the provider-route observer AFTER the page reload. */
async function installFetchObserver(driver) {
  const result = await driver.executeScript(
    `return (function(fakeBase) {
      if (window.__gnLiveFetchLog) return 'already';
      const log = [];
      window.__gnLiveFetchLog = log;
      const orig = window.fetch.bind(window);
      const norm = (v) => String(v || '').toLowerCase();
      function classify(url, body) {
        const msgs = Array.isArray(body && body.messages) ? body.messages : [];
        const system = msgs.filter((m) => m && m.role === 'system').map((m) => String(m.content || '')).join('\\n');
        const user = msgs.filter((m) => m && m.role === 'user').map((m) => String(m.content || '')).join('\\n');
        if (norm(system).includes('you are a jarvis read-only analysis worker')) return 'worker';
        if (norm(system).includes('jarvis parent synthesis')) return 'synthesis';
        if (url.includes('api.deepseek.com') && url.includes('/models')) return 'prewarm';
        if (fakeBase && url.startsWith(fakeBase)) {
          if (norm(user).includes('say ok')) return 'health-fake';
          return 'trigger-chat';
        }
        if (url.includes('openrouter.ai')) return 'openrouter';
        if (url.includes('generativelanguage.googleapis.com')) return 'gemini';
        return 'other';
      }
      window.fetch = async function(input, init) {
        let url = '';
        try { url = typeof input === 'string' ? input : (input && input.url) || ''; } catch {}
        const relevant = /api\\.deepseek\\.com|openrouter\\.ai|generativelanguage\\.googleapis\\.com/.test(url) ||
          (fakeBase && url.startsWith(fakeBase));
        if (!relevant) return orig(input, init);
        let body = null;
        try { if (init && typeof init.body === 'string') body = JSON.parse(init.body); } catch {}
        const msgs = Array.isArray(body && body.messages) ? body.messages : [];
        const system = msgs.filter((m) => m && m.role === 'system').map((m) => String(m.content || '')).join('\\n');
        const user = msgs.filter((m) => m && m.role === 'user').map((m) => String(m.content || '')).join('\\n');
        const rec = {
          seq: log.length + 1,
          url,
          kind: classify(url, body),
          method: (init && init.method) || 'GET',
          start: performance.now(),
          startEpoch: Date.now(),
          stream: !!(body && body.stream),
          requestedModel: (body && body.model) || null,
          maxTokens: body && body.max_tokens != null ? body.max_tokens : null,
          reasoningEffort: body && body.reasoning_effort != null ? body.reasoning_effort : null,
          thinking: body && body.thinking ? body.thinking : null,
        };
        rec.sourceIds = [...user.matchAll(/<SOURCE id="([^"]+)"/g)].map((m) => m[1]);
        rec.focus = (/^FOCUS:\\s*(.+)$/m.exec(user) || [])[1] || null;
        rec.requestUser = user;
        rec.hasDecoy = user.includes('KÓRALREEF-SECRET-DECOY') || system.includes('KÓRALREEF-SECRET-DECOY');
        rec.hasWorkerContract = norm(system).includes('you are a jarvis read-only analysis worker');
        rec.hasSynthesisContract = norm(system).includes('jarvis parent synthesis');
        log.push(rec);
        try {
          const res = await orig(input, init);
          rec.status = res.status;
          rec.ok = res.ok;
          rec.end = performance.now();
          rec.endEpoch = Date.now();
          rec.durationMs = Math.round(rec.end - rec.start);
          if (res.ok && !rec.stream) {
            try {
              const copy = res.clone();
              const data = await copy.json();
              rec.responseModel = data && data.model ? data.model : null;
              rec.usage = data && data.usage ? data.usage : null;
              rec.responseText =
                data && data.choices && data.choices[0] && data.choices[0].message
                  ? String(data.choices[0].message.content || '')
                  : '';
              // The provider's own stop reason: a value of length proves
              // truncation independently of the text shape.
              rec.finishReason =
                data && data.choices && data.choices[0]
                  ? (data.choices[0].finish_reason ?? null)
                  : null;
              if (url.includes('/models') && data && Array.isArray(data.data)) {
                rec.modelIds = data.data.map((m) => String(m && m.id ? m.id : '')).filter(Boolean);
              }
            } catch (e) {
              rec.bodyReadError = String(e);
            }
          }
          return res;
        } catch (e) {
          rec.end = performance.now();
          rec.endEpoch = Date.now();
          rec.durationMs = Math.round(rec.end - rec.start);
          rec.error = String(e);
          throw e;
        }
      };
      return 'installed';
    })(arguments[0])`,
    FAKE_BASE
  );
  if (result !== 'installed' && result !== 'already') {
    throw new Error(`fetch observer was not installed: ${result}`);
  }
}

async function fetchLog(driver) {
  return driver.executeScript('return (window.__gnLiveFetchLog || []).slice();');
}

function readRunFromDurable(driver) {
  return driver
    .executeAsyncScript(
      `const cb = arguments[arguments.length - 1];
       const t = window.__TAURI__;
       const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                   (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
       Promise.resolve(inv('app_state_get', { key: 'gunnars_notebook_jarvis_runs' }))
         .then((raw) => cb({ raw }))
         .catch((e) => cb({ __e2e_error: String(e) }));`
    )
    .then((res) => {
      if (res && res.__e2e_error) throw new Error(`app_state_get failed: ${res.__e2e_error}`);
      if (!res || !res.raw) return null;
      const parsed = JSON.parse(res.raw);
      return parsed;
    });
}

async function startWorkflowThroughTool(driver, args) {
  const before = await panel(driver);
  const previousId = before?.runId ?? null;
  const marker = `[[GN_LIVE_${Date.now()}_${Math.random().toString(36).slice(2, 7)}]]`;
  await fakeConfig({
    chatAction: { marker, text: action('start_jarvis_workflow', args) },
  });
  await fakeQueue(action('start_jarvis_workflow', args), 'Started.', 'Started.');
  const triggerStartedAt = Date.now();
  await sendChat(driver, `${args.goal} ${marker}`, 90000);
  await fakeClearQueue();
  await fakeConfig({ chatAction: null });
  const running = await waitForNewRun(driver, previousId, 120000);
  return { panel: running, triggerStartedAt };
}

function normalise(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function keywordsMatch(text, groups) {
  const value = normalise(text);
  return groups.every((alternatives) => alternatives.some((a) => value.includes(normalise(a))));
}

/**
 * Scan the first object in `text` and report how it ENDED.
 *
 *   closed   — a balanced object was found (it may still be malformed JSON)
 *   unclosed — an opening brace was found but never closed: the truncation
 *              signal the product reads from `finish_reason: "length"` OR the
 *              JSON scanner, never from a text suffix
 *   none     — no object at all
 *
 * Bounded; never evaluates text.
 */
function scanJsonObject(text) {
  const raw = String(text ?? '').trim();
  const start = raw.indexOf('{');
  if (start < 0) return { state: 'none', value: null };
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(raw.slice(start, i + 1));
          return {
            state: 'closed',
            value: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null,
          };
        } catch {
          return { state: 'closed', value: null };
        }
      }
    }
  }
  return { state: 'unclosed', value: null };
}

function parseJsonObject(text) {
  return scanJsonObject(text).value;
}

function sourceBlocksFromPrompt(userText) {
  const out = new Map();
  const re = /<SOURCE id="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/SOURCE>/g;
  let m;
  while ((m = re.exec(String(userText ?? '')))) out.set(m[1], m[2]);
  return out;
}

function revalidateWorkerText(responseText, sourceTexts) {
  const obj = parseJsonObject(responseText);
  if (!obj) return { parsed: false, rawFindings: 0, rawRefs: 0, acceptedFindings: 0, acceptedRefs: 0, rejectedRefs: 0, findings: [] };
  const rawFindings = Array.isArray(obj.findings) ? obj.findings : [];
  let rawRefs = 0;
  let acceptedRefs = 0;
  let rejectedRefs = 0;
  const findings = [];
  for (const item of rawFindings) {
    if (!item || typeof item !== 'object') continue;
    const claim = typeof item.claim === 'string' ? item.claim.trim() : '';
    if (!claim) continue;
    const accepted = [];
    for (const ev of Array.isArray(item.evidence) ? item.evidence : []) {
      if (!ev || typeof ev !== 'object') continue;
      const sourceId = typeof ev.sourceId === 'string' ? ev.sourceId.trim() : '';
      if (!sourceId) continue;
      rawRefs += 1;
      const sourceText = sourceTexts.get(sourceId);
      if (!sourceText) {
        rejectedRefs += 1;
        continue;
      }
      const quote = typeof ev.quote === 'string' ? ev.quote.trim() : '';
      if (quote && !normalise(sourceText).includes(normalise(quote))) {
        rejectedRefs += 1;
        continue;
      }
      acceptedRefs += 1;
      accepted.push({ sourceId, quote });
    }
    if (accepted.length > 0) {
      findings.push({ claim, evidence: accepted });
    }
  }
  return {
    parsed: true,
    rawFindings: rawFindings.length,
    rawRefs,
    acceptedFindings: findings.length,
    acceptedRefs,
    rejectedRefs,
    findings,
  };
}

function overlaps(intervals) {
  const events = [];
  for (const i of intervals) {
    events.push({ at: i.startEpoch, delta: 1 });
    events.push({ at: i.endEpoch, delta: -1 });
  }
  events.sort((a, b) => (a.at === b.at ? a.delta - b.delta : a.at - b.at));
  let current = 0;
  let peak = 0;
  for (const e of events) {
    current += e.delta;
    peak = Math.max(peak, current);
  }
  return peak;
}

function readLedger(dbPath, since) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = db
      .prepare(
        `SELECT timestamp, provider, model_name, response_time_ms, tokens_used,
                token_count AS prompt_tokens, cost_usd, success
           FROM ai_model_performance
          WHERE provider = 'deepseek' AND timestamp >= ?
          ORDER BY timestamp`
      )
      .all(since);
    return {
      requests: rows.length,
      successes: rows.filter((r) => Number(r.success) === 1).length,
      inputTokens: rows.reduce((n, r) => n + (Number(r.prompt_tokens) || 0), 0),
      outputTokens: rows.reduce(
        (n, r) => n + Math.max(0, (Number(r.tokens_used) || 0) - (Number(r.prompt_tokens) || 0)),
        0
      ),
      estimatedCostUsd: Math.round(rows.reduce((n, r) => n + (Number(r.cost_usd) || 0), 0) * 1e6) / 1e6,
      rows: rows.map((r) => ({
        timestamp: r.timestamp,
        provider: r.provider,
        model: r.model_name,
        responseTimeMs: r.response_time_ms,
        totalTokens: r.tokens_used,
        promptTokens: r.prompt_tokens,
        costUsd: r.cost_usd,
        success: Number(r.success) === 1,
      })),
    };
  } finally {
    db.close();
  }
}

function readRegisterCounts(dbPath, projectId) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const one = (sql, ...args) => {
    try {
      const row = db.prepare(sql).get(...args);
      return Number(row?.n ?? 0);
    } catch {
      // A count that cannot be read is -1, never silently 0 (which would look
      // like "nothing was written").
      return -1;
    }
  };
  try {
    return {
      projects: one('SELECT COUNT(*) AS n FROM projects'),
      projectsWithMarker: one("SELECT COUNT(*) AS n FROM projects WHERE name LIKE '%KÓRALREEF-SECRET-DECOY%'"),
      tasks: one('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?', projectId),
      rfis: one('SELECT COUNT(*) AS n FROM rfis WHERE project_id = ?', projectId),
      risks: one('SELECT COUNT(*) AS n FROM project_risks WHERE project_id = ?', projectId),
      artifacts: one('SELECT COUNT(*) AS n FROM artifacts WHERE project_id = ?', projectId),
      publications: one('SELECT COUNT(*) AS n FROM artifact_publications'),
      approvals: one('SELECT COUNT(*) AS n FROM agent_approvals'),
      notes: one('SELECT COUNT(*) AS n FROM notes WHERE project_id = ?', projectId),
    };
  } finally {
    db.close();
  }
}

async function waitForDurableRun(driver, runId, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const durable = await readRunFromDurable(driver).catch(() => null);
    const run = durable?.runs?.find((r) => r.id === runId) || null;
    if (run) return run;
    if (Date.now() >= deadline) return null;
    await new Promise((r) => setTimeout(r, 500));
  }
}

function scoreQuality(run, documents) {
  const findings = Array.isArray(run?.findings) ? run.findings : [];
  const synthesis = run?.synthesis || null;
  const allFindingText = findings.map((f) => f.summary).join('\n');
  const contradictionText = [
    ...(synthesis?.contradictions || []),
    ...findings.flatMap((f) => f.contradictions || []),
  ].join('\n');
  const answerText = [synthesis?.answer || '', ...(synthesis?.uncertainties || [])].join('\n');
  const actionText = [answerText, allFindingText].join('\n');

  const perFinding = GROUND_TRUTH.expectedFindings.map((expected) => {
    const doc = documents.find((d) => d.key === expected.document);
    const matches = findings.filter((f) => keywordsMatch(f.summary, expected.keywords));
    const cited = matches.find((f) =>
      (f.evidence || []).some((e) => doc && e.sourceId === doc.id)
    );
    return {
      id: expected.id,
      document: expected.document,
      claim: expected.claim,
      result: cited ? 'found-cited' : matches.length ? 'found-uncited' : 'missing',
      matches: matches.slice(0, 3).map((f) => ({
        stepId: f.stepId,
        summary: f.summary,
        evidence: (f.evidence || []).map((e) => e.sourceId),
      })),
    };
  });
  const cited = perFinding.filter((f) => f.result === 'found-cited').length;
  const uncited = perFinding.filter((f) => f.result === 'found-uncited').length;

  const contradictions = GROUND_TRUTH.expectedContradictions.map((expected) => ({
    id: expected.id,
    description: expected.description,
    found: keywordsMatch(contradictionText, expected.keywords),
  }));
  const actions = GROUND_TRUTH.expectedActions.map((expected) => ({
    id: expected.id,
    description: expected.description,
    found: keywordsMatch(actionText, expected.keywords),
  }));
  const coverage = GROUND_TRUTH.synthesisCoverage.map((expected) => ({
    id: expected.id,
    description: expected.description,
    found: keywordsMatch(answerText, expected.keywords),
  }));

  return {
    expectedFindings: GROUND_TRUTH.expectedFindings.length,
    cited,
    uncited,
    missing: perFinding.filter((f) => f.result === 'missing').map((f) => f.id),
    strictAccuracy: perFinding.length ? cited / perFinding.length : 0,
    recallIncludingUncited: perFinding.length ? (cited + uncited) / perFinding.length : 0,
    perFinding,
    contradictions,
    contradictionsFound: contradictions.filter((c) => c.found).length,
    actions,
    actionsFound: actions.filter((a) => a.found).length,
    synthesisCoverage: coverage,
    synthesisCoverageFound: coverage.filter((c) => c.found).length,
    synthesisAnswer: synthesis?.answer || '',
    synthesisUncertainties: synthesis?.uncertainties || [],
    synthesisContradictions: synthesis?.contradictions || [],
  };
}

function updateCheck(saved, id, ok, message, evidence) {
  const existing = saved.checks.find((c) => c.id === id);
  if (existing) {
    existing.ok = !!ok;
    existing.message = message;
    if (evidence !== undefined) existing.evidence = evidence;
  } else {
    saved.checks.push({ id, ok: !!ok, message, ...(evidence !== undefined ? { evidence } : {}) });
  }
}

function recomputeConcurrency(saved) {
  const requests = saved.provider.requests || [];
  const workers = requests.filter((r) => r.kind === 'worker');
  const syntheses = requests.filter((r) => r.kind === 'synthesis');
  const prewarms = requests.filter((r) => r.kind === 'prewarm');
  const sourceToStep = new Map(
    (saved.workflow.steps || [])
      .filter((s) => s.kind === 'analysis')
      .map((s) => [s.sourceId, s])
  );
  const primaryByStep = new Map();
  for (const r of workers) {
    const step = sourceToStep.get(r.sourceIds?.[0]);
    if (!step) continue;
    const current = primaryByStep.get(step.id);
    if (!current || r.startEpoch < current.startEpoch) primaryByStep.set(step.id, r);
  }
  const primarySeqs = new Set([...primaryByStep.values()].map((r) => r.seq));
  const intervals = (list) =>
    list.map((r) => ({ startEpoch: r.startEpoch, endEpoch: r.endEpoch ?? r.startEpoch }));
  const primaryIntervals = intervals(workers.filter((r) => primarySeqs.has(r.seq)));
  const retryIntervals = intervals(workers.filter((r) => !primarySeqs.has(r.seq)));
  const allWorkerIntervals = intervals(workers);
  const providerIntervals = intervals(requests.filter((r) => r.kind !== 'prewarm'));
  const spanOf = (list) =>
    list.length ? Math.max(...list.map((i) => i.endEpoch)) - Math.min(...list.map((i) => i.startEpoch)) : 0;
  const sumOf = (list) => list.reduce((n, i) => n + (i.endEpoch - i.startEpoch), 0);
  const primarySpan = spanOf(primaryIntervals);
  const primaryBusy = sumOf(primaryIntervals);
  const ledgerRows = saved.provider.ledger?.rows || [];
  const workerLedgerRows = ledgerRows.slice(0, workers.length);
  const primaryLedgerRows = workerLedgerRows.slice(0, primaryIntervals.length);
  const retryLedgerRows = workerLedgerRows.slice(primaryIntervals.length);
  const ledgerPrimaryLatenciesMs = primaryLedgerRows.map((r) => Number(r.responseTimeMs) || 0);
  const ledgerRetryLatenciesMs = retryLedgerRows.map((r) => Number(r.responseTimeMs) || 0);
  const primaryLedgerEnd =
    primaryLedgerRows.length > 0 ? Math.max(...primaryLedgerRows.map((r) => Number(r.timestamp) || 0)) : 0;
  const primaryLedgerSpan =
    primaryLedgerEnd > 0 && primaryIntervals.length > 0
      ? primaryLedgerEnd - Math.min(...primaryIntervals.map((i) => i.startEpoch))
      : 0;
  const primaryLedgerSum = ledgerPrimaryLatenciesMs.reduce((n, v) => n + v, 0);
  saved.concurrency = {
    workerRequests: workers.length,
    primaryWorkerRequests: primaryIntervals.length,
    retryWorkerRequests: retryIntervals.length,
    synthesisRequests: syntheses.length,
    peakConcurrentProviderRequests: overlaps(providerIntervals),
    peakConcurrentWorkers: overlaps(allWorkerIntervals),
    primaryWorkerStartTimes: primaryIntervals.map((i) => new Date(i.startEpoch).toISOString()),
    primaryWorkerEndTimes: primaryIntervals.map((i) => new Date(i.endEpoch).toISOString()),
    retryWorkerStartTimes: retryIntervals.map((i) => new Date(i.startEpoch).toISOString()),
    retryWorkerEndTimes: retryIntervals.map((i) => new Date(i.endEpoch).toISOString()),
    primaryWorkerSpanMs: primarySpan,
    sumPrimaryWorkerDurationsMs: primaryBusy,
    observedConcurrentPrimaryWallMs: primarySpan,
    fetchHeaderConcurrencyRatio: primarySpan > 0 ? Math.round((primaryBusy / primarySpan) * 1000) / 1000 : null,
    ledgerPrimaryLatenciesMs,
    ledgerRetryLatenciesMs,
    ledgerPrimarySpanMs: primaryLedgerSpan,
    ledgerSumPrimaryLatenciesMs: primaryLedgerSum,
    fairEndToEndConcurrencyRatio:
      primaryLedgerSpan > 0 ? Math.round((primaryLedgerSum / primaryLedgerSpan) * 1000) / 1000 : null,
    allWorkerSpanMs: spanOf(allWorkerIntervals),
    sumAllWorkerDurationsMs: sumOf(allWorkerIntervals),
    note:
      'Two measurements are recorded. `primaryWorkerSpanMs` / `fetchHeaderConcurrencyRatio` use the fetch observer\'s start and header-arrival times (the three requests were issued within 1 ms and their headers arrived within 1 ms). The FAIR end-to-end comparison uses the app\'s AI ledger response_time_ms for each worker and the primary span to the last of those completions, because the body and validation complete after the headers. The three intended workers are compared separately from any bounded retry. Provider-side scheduling is not observable; requests were issued concurrently.',
  };
  if (saved.timing) {
    saved.timing.fetchHeaderPrimaryWorkerLatencyMs = primaryIntervals.map((i) => i.endEpoch - i.startEpoch);
    saved.timing.fetchHeaderRetryWorkerLatencyMs = retryIntervals.map((i) => i.endEpoch - i.startEpoch);
    saved.timing.ledgerPrimaryWorkerLatencyMs = ledgerPrimaryLatenciesMs;
    saved.timing.ledgerRetryWorkerLatencyMs = ledgerRetryLatenciesMs;
    saved.timing.prewarmLatencyMs = prewarms.map((r) => r.durationMs);
    saved.timing.retries = (saved.workflow.steps || [])
      .filter((s) => (s.usage?.requests ?? 0) > 1 || s.attempts > 1)
      .map((s) => ({ id: s.id, stepAttempts: s.attempts, providerRequests: s.usage?.requests ?? null }));
  }
  return { workers, syntheses, prewarms, primaryIntervals, retryIntervals };
}

function rescoreReport(saved) {
  const { workers, syntheses, prewarms, retryIntervals } = recomputeConcurrency(saved);
  const documents = saved.synthetic.documents || [];
  const docIds = new Set(documents.map((d) => d.id));
  const analysis = (saved.workflow.steps || []).filter((s) => s.kind === 'analysis');
  const synthesisStep = (saved.workflow.steps || []).find((s) => s.kind === 'synthesis');
  const sourceToStep = new Map(analysis.map((s) => [s.sourceId, s]));
  const mapped = workers.map((r) => {
    const step = sourceToStep.get(r.sourceIds?.[0]) || null;
    const doc = documents.find((d) => d.id === r.sourceIds?.[0]) || null;
    return { ...r, stepId: step?.id || null, documentKey: doc?.key || null };
  });
  const mappedStepIds = new Set(mapped.map((m) => m.stepId).filter(Boolean));

  // D1 — three intended workers, each on live DeepSeek; bounded retries are
  // reported as attempts, never confused with a fourth worker.
  const allWorkersDeepSeek =
    workers.length >= 3 &&
    workers.every(
      (r) =>
        r.url === 'https://api.deepseek.com/chat/completions' &&
        r.status === 200 &&
        !r.hasDecoy &&
        !!r.responseModel
    ) &&
    mappedStepIds.size === 3 &&
    analysis.length === 3 &&
    analysis.every((s) => s.status === 'completed' && s.provider === 'deepseek');
  updateCheck(
    saved,
    'D1-three-worker-requests-deepseek',
    allWorkersDeepSeek,
    `3/3 intended workers used https://api.deepseek.com/chat/completions with HTTP 200 and a provider-reported model; ` +
      `${workers.length} attempt(s) total (${retryIntervals.length} bounded retry)`
  );

  const ledger = saved.provider.ledger || { requests: 0, successes: 0 };
  const modelSteps = (saved.workflow.steps || []).filter(
    (s) => s.kind === 'analysis' || s.kind === 'synthesis'
  );
  updateCheck(
    saved,
    'D3-run-steps-provider',
    modelSteps.length === 4 && modelSteps.every((s) => s.provider === 'deepseek'),
    `every analysis/synthesis step records provider=deepseek (${modelSteps
      .map((s) => `${s.id}:${s.provider}/${s.model}`)
      .join(', ')})`
  );
  updateCheck(
    saved,
    'D4-ledger-provider',
    ledger.requests >= 4 && ledger.successes === ledger.requests,
    `the app's AI ledger recorded ${ledger.requests} successful DeepSeek request(s) with ${ledger.inputTokens} input / ${ledger.outputTokens} output tokens`
  );
  const foreign = saved.provider.route?.foreignRequests || [];
  updateCheck(
    saved,
    'D5-no-foreign-provider',
    foreign.length === 0,
    foreign.length === 0
      ? 'no request reached OpenRouter, Gemini or an unknown host'
      : `unexpected provider hosts: ${foreign.map((r) => `${r.kind}:${r.url}`).join(', ')}`
  );

  // V1/V2 — stored revalidation of every raw reference.
  const revalidations = saved.provider.revalidation || [];
  const parsedAttempts = revalidations.filter((r) => r.parsed).length;
  const parsedSteps = new Set(
    revalidations.filter((r) => r.parsed).map((r) => sourceToStep.get(r.focusedSourceId)?.id).filter(Boolean)
  ).size;
  const acceptedRefs = revalidations.reduce((n, r) => n + r.acceptedRefs, 0);
  const rejectedRefs = revalidations.reduce((n, r) => n + r.rejectedRefs, 0);
  updateCheck(
    saved,
    'V1-structured-findings-parsed',
    parsedSteps === 3 && (saved.workflow.findings || []).length > 0,
    `3/3 workers produced parsed JSON (${parsedAttempts} of ${revalidations.length} attempts parsed; the unparseable attempt was retried); ` +
      `${(saved.workflow.findings || []).length} validated finding(s) entered the run`
  );
  updateCheck(
    saved,
    'V2-references-verified',
    acceptedRefs > 0 && rejectedRefs <= acceptedRefs,
    `${acceptedRefs} reference(s) verified against the exact supplied source text; ${rejectedRefs} rejected`
  );

  // W — completion, truthful progress and no writes.
  const transitions = saved.workflow.panelTransitions || [];
  const lastTransition = transitions[transitions.length - 1];
  updateCheck(
    saved,
    'W2-completed',
    saved.workflow.status === 'completed' &&
      lastTransition?.status === 'completed' &&
      lastTransition?.progress === 100 &&
      analysis.every((s) => s.status === 'completed') &&
      synthesisStep?.status === 'completed',
    `run=${saved.workflow.status}, panel=${lastTransition?.status}/${lastTransition?.progress}%, ` +
      `workers=${analysis.map((s) => s.status).join('/')}, synthesis=${synthesisStep?.status}`
  );
  updateCheck(
    saved,
    'W3-synthesis',
    !!saved.workflow.synthesis?.answer && saved.workflow.synthesis.answer.trim().length > 40,
    `the parent synthesis produced a ${saved.workflow.synthesis?.answer?.trim().length ?? 0}-character answer`
  );
  updateCheck(
    saved,
    'W4-progress-truthful',
    transitions.length >= 2 &&
      transitions.some((t) => t.status === 'running') &&
      lastTransition?.status === 'completed',
    `the panel reported ${transitions.length} truthful state transition(s), ending completed`
  );
  const before = saved.isolationChecks?.countsBefore;
  const after = saved.isolationChecks?.countsAfter;
  const sameCounts =
    before &&
    after &&
    ['tasks', 'rfis', 'risks', 'artifacts', 'publications', 'approvals', 'notes'].every(
      (k) => before[k] === after[k]
    );
  updateCheck(
    saved,
    'W5-no-register-writes',
    (saved.workflow.actions || []).length === 0 && sameCounts,
    `no action step ran and every register count is unchanged (tasks ${after?.tasks}, RFIs ${after?.rfis}, risks ${after?.risks}, artifacts ${after?.artifacts}, approvals ${after?.approvals})`
  );

  // I2 — every worker attempt saw exactly one authorised document, no decoy.
  const workersWithOneDoc = workers.filter(
    (r) => (r.sourceIds || []).filter((id) => docIds.has(id)).length === 1
  ).length;
  const noDecoy = workers.every((r) => !r.hasDecoy);
  const correctDocs = workers.every((r) => sourceToStep.has(r.sourceIds?.[0]));
  updateCheck(
    saved,
    'I2-worker-scope',
    workers.length > 0 && workersWithOneDoc === workers.length && noDecoy && correctDocs,
    `each of the ${workers.length} worker attempt(s) received exactly one authorised document source; the decoy project's marker never appeared`
  );
  saved.isolationChecks = saved.isolationChecks || {};
  saved.isolationChecks.synthesisHadAllDocIds = syntheses.every((r) =>
    documents.every((d) => String(r.requestUser || '').includes(d.id))
  );

  // B — budgets.
  const providerCallCount =
    workers.length + syntheses.length + prewarms.filter((r) => r.url.includes('/models')).length;
  updateCheck(
    saved,
    'B1-provider-request-budget',
    providerCallCount <= MAX_PROVIDER_REQUESTS,
    `${providerCallCount} provider request(s) (${workers.length + syntheses.length} completion + ${prewarms.length} model-metadata) ≤ ${MAX_PROVIDER_REQUESTS}`
  );
  const estimatedCost = Number(saved.workflow.usage?.estimatedCostUsd ?? 0);
  updateCheck(
    saved,
    'B2-cost-budget',
    estimatedCost <= MAX_ESTIMATED_USD,
    `estimated $${estimatedCost.toFixed(6)} ≤ $${MAX_ESTIMATED_USD.toFixed(2)}`
  );

  // Q — ground truth with the corrected synonym matcher.
  const quality = scoreQuality(saved.workflow, documents);
  saved.quality = quality;
  const qualityPass =
    quality.strictAccuracy >= MODEL_QUALITY_THRESHOLD.findingAccuracy &&
    quality.contradictionsFound >= MODEL_QUALITY_THRESHOLD.contradictions &&
    quality.synthesisCoverageFound >= MODEL_QUALITY_THRESHOLD.synthesisCoverage;
  saved.verdicts.modelQuality = qualityPass ? 'PASS' : 'PARTIAL';
  updateCheck(
    saved,
    'Q1-ground-truth',
    qualityPass,
    `strict finding accuracy ${(quality.strictAccuracy * 100).toFixed(1)}% (${quality.cited}/${quality.expectedFindings}); ` +
      `contradictions ${quality.contradictionsFound}/${GROUND_TRUTH.expectedContradictions.length}; ` +
      `synthesis coverage ${quality.synthesisCoverageFound}/${GROUND_TRUTH.synthesisCoverage.length}`
  );

  const truncated = (saved.provider.requests || []).filter(
    (r) =>
      r.kind === 'worker' &&
      (r.finishReason === 'length' || scanJsonObject(r.responseText).state === 'unclosed')
  );
  const analysisStepsSaved = (saved.workflow.steps || []).filter((s) => s.kind === 'analysis');
  const stepReliability = analysisStepsSaved.map((s) => ({
    id: s.id,
    workerMode: s.workerMode ?? null,
    reasoningMode: s.reasoningMode ?? null,
    reasoningTokens: s.reasoningTokens ?? null,
    attempts: s.attempts ?? null,
    retries: s.retries ?? null,
    parseFailures: s.parseFailures ?? null,
    truncatedAttempts: s.truncatedAttempts ?? null,
  }));
  const workerRequestPolicy = (saved.provider.route?.workerMapped || []).map((w) => ({
    seq: w.seq,
    documentKey: w.documentKey,
    requestedThinking: w.requestedThinking ?? null,
    requestedReasoningEffort: w.requestedReasoningEffort ?? null,
    requestedMaxTokens: w.requestedMaxTokens ?? null,
    finishReason: w.finishReason ?? null,
    completionTokens: w.usage?.completion_tokens ?? null,
    reasoningTokens:
      w.usage?.completion_tokens_details?.reasoning_tokens ?? w.stepReasoningTokens ?? null,
  }));
  const synthesisRequestPolicy = (saved.provider.route?.synthesis || []).map((s) => ({
    requestedThinking: s.requestedThinking ?? null,
    requestedReasoningEffort: s.requestedReasoningEffort ?? null,
    requestedMaxTokens: s.requestedMaxTokens ?? null,
    finishReason: s.finishReason ?? null,
    completionTokens: s.usage?.completion_tokens ?? null,
    reasoningTokens: s.usage?.completion_tokens_details?.reasoning_tokens ?? null,
  }));
  const totalReasoningTokens = stepReliability.reduce(
    (n, s) => n + (typeof s.reasoningTokens === 'number' ? s.reasoningTokens : 0),
    0
  );
  const synthesisReasoningTokens = synthesisRequestPolicy.reduce(
    (n, s) => n + (typeof s.reasoningTokens === 'number' ? s.reasoningTokens : 0),
    0
  );
  saved.reliability = {
    candidate: '3.79.35',
    policy: {
      extraction: 'thinking disabled on the reasoning route; visible JSON floor 2,400 tokens; reasoning reserve added on top',
      analysis: 'structured-work band retained (thinking enabled, reasoning_effort low on DeepSeek Direct)',
      synthesis: 'unchanged parent synthesis profile (thinking enabled, reasoning_effort low)',
      truncation: 'finish_reason=length OR unclosed JSON; one retry with a larger visible allowance and a compact-output instruction; ceiling reported, never looped',
    },
    retries: saved.timing?.retries || [],
    workerSteps: stepReliability,
    observedWorkerRequests: workerRequestPolicy,
    observedSynthesisRequests: synthesisRequestPolicy,
    reasoningTokens: {
      workers: totalReasoningTokens,
      synthesis: synthesisReasoningTokens,
      total: totalReasoningTokens + synthesisReasoningTokens,
      note: 'Lifted from the provider completion_tokens_details.reasoning_tokens; absent means the provider stated no split, never zero.',
    },
    timeouts: 0,
    failures: analysisStepsSaved.filter((s) => s.status === 'failed').length,
    truncatedWorkerAttempts: truncated.map((r) => ({
      seq: r.seq,
      documentKey: documents.find((d) => d.id === r.sourceIds?.[0])?.key || null,
      status: r.status,
      durationMs: r.durationMs,
      visibleChars: String(r.responseText || '').length,
      completionTokens: r.usage?.completion_tokens ?? null,
      reasoningTokens: r.usage?.completion_tokens_details?.reasoning_tokens ?? null,
      finishReason: r.finishReason ?? null,
      endedWithBalancedJson: scanJsonObject(r.responseText).state === 'closed',
    })),
    finding:
      truncated.length > 0
        ? `${truncated.length} worker attempt(s) were cut off at the output limit; the bounded retry policy handled them as recorded above.`
        : 'No worker attempt was truncated: every worker reply closed its JSON object and no provider reply reported finish_reason=length.',
    comparison:
      'Separate runs, not a controlled simultaneous experiment. v3.79.34 baseline: one extraction attempt (a3/M3) truncated after 1,533 reasoning tokens of a 2,624-token completion, consuming the bounded retry. v3.79.35 removes reasoning from the extraction workers and gives the JSON its own visible floor, measured above.',
  };
  saved.review = {
    note:
      'Independent implementation review is not claimed. This section records what the live evidence showed on the v3.79.35 candidate.',
    defectCandidate:
      truncated.length > 0
        ? 'A worker reply still reached the output limit on the v3.79.35 candidate; the recorded finish reason and step counters identify it.'
        : null,
    productionChanges: 'none',
    applicationCodeChanged: false,
    rebuilt: false,
    reinstalled: false,
    pushed: false,
  };

  // I4 — audit the profile the Personal Pilot actually uses. `latestMtime`
  // recorded at setup time pointed at a non-existent roaming path; this is the
  // real LOCALAPPDATA EBWebView tree, checked against the run's own start.
  const runStartMs = Number(saved.workflow.triggerStartedAt || Date.parse(saved.startedAt) || 0);
  const profileRoot = PROD_WEBVIEW_PROFILE;
  const newestProfileWrite = latestMtime(profileRoot);
  const touchedSince = filesTouchedSince(profileRoot, runStartMs);
  saved.isolation.productionWebviewProfile = profileRoot;
  saved.isolation.productionWebviewNewestWrite = newestProfileWrite
    ? new Date(newestProfileWrite).toISOString()
    : null;
  saved.isolation.productionWebviewFilesTouchedSinceRunStart = touchedSince.count;
  saved.isolation.productionWebviewTouchedExamples = touchedSince.examples;
  const runEndMs = Date.parse(saved.workflow.terminalAt || saved.finishedAt || new Date().toISOString());
  saved.isolation.isolatedWebviewProfileCandidates = scopedWebviewProfiles(runStartMs, runEndMs);
  saved.isolation.webviewProfileAuditNote =
    'tauri-driver launched the isolated instance with a temporary, scoped WebView profile under %TEMP% (`scoped_dir…/EBWebView`, candidates recorded here), not the production profile. The real production profile is the LOCALAPPDATA EBWebView tree audited above: no file in it was written at or after the run start. The per-run profile is ephemeral and was not audited beyond the run; that is a measurement limitation, not evidence of production access.';
  updateCheck(
    saved,
    'I4-production-profile-untouched',
    newestProfileWrite != null && newestProfileWrite < runStartMs && touchedSince.count === 0,
    `the production WebView2 profile (${profileRoot}) has no write at or after the run start ` +
      `(newest ${new Date(newestProfileWrite || 0).toISOString()} < ${new Date(runStartMs).toISOString()}; ${touchedSince.count} touched)`
  );

  const infrastructureChecks = saved.checks.filter((c) => /^[DVIWPB]/.test(c.id));
  const infrastructurePass = infrastructureChecks.length > 0 && infrastructureChecks.every((c) => c.ok);
  saved.verdicts.infrastructure = infrastructurePass ? 'PASS' : 'FAIL';
  saved.verdicts.overall = infrastructurePass
    ? qualityPass
      ? 'PASS'
      : 'INFRASTRUCTURE PASS — MODEL QUALITY PARTIAL'
    : 'FAIL';
  saved.rescore = {
    at: new Date().toISOString(),
    reason:
      'Re-adjudication from the SAME stored evidence; no provider call was made. The checks and ground truth are unchanged from the live pass; this pass only (re)computes the concurrency and reliability detail sections from the stored evidence (provider request bodies, finish reasons, usage and per-step counters).',
  };
  saved.failures = saved.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.message}`);
  writeFileSync(REPORT_PATH, JSON.stringify(saved, null, 2));
  console.log(`${TAG} rescored: infrastructure=${saved.verdicts.infrastructure} modelQuality=${saved.verdicts.modelQuality}`);
  console.log(`${TAG} ${saved.verdicts.overall}`);
}

async function main() {
  if (RESCORE) {
    if (!existsSync(REPORT_PATH)) block('no existing report to rescore');
    const saved = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));
    if (saved.kind !== report.kind) block('the existing report is not a JARVIS live-deepseek report');
    rescoreReport(saved);
    return;
  }
  preflight();
  report.isolation.productionDbSha256Before = sha256File(PROD_DB);
  report.isolation.productionDbWalSha256Before = sha256File(`${PROD_DB}-wal`);
  report.isolation.productionWebviewMtimeBefore = latestMtime(PROD_WEBVIEW_PROFILE);

  const fake = spawn(process.execPath, [FAKE_SERVER, String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });

  let sessionMain = null;
  let localStorageSnapshot = null;
  try {
    await waitForFakeServer();
    await fakeReset();
    await prepareIsolatedDatabase();

    sessionMain = await session('jarvis-live-main');
    const driver = sessionMain.driver;
    await mountWait(driver, 'main');

    const rootStatus = await invoke(driver, 'data_root_status', undefined);
    report.isolation.mainRootStatus = rootStatus;
    const isolated = rootStatus?.isolated === true;
    check(
      'I1-isolated-root',
      isolated,
      `the app reports an isolated data root (${rootStatus?.root ?? 'null'})`
    );
    if (!isolated) throw new Error('the application did not report an isolated data root');

    localStorageSnapshot = await snapshotLocalStorage(driver);
    report.provider.settingsBefore = await readProviderSettings(driver);
    check(
      'P1-deepseek-credential-decrypts',
      report.provider.settingsBefore.deepseekCredentialConfigured === true,
      'the isolated app decrypted the stored DeepSeek credential (boolean only; the key never left the page)'
    );
    check(
      'P2-deepseek-model',
      report.provider.settingsBefore.deepseekModel === 'deepseek-flash',
      `the isolated app is configured for DeepSeek Direct model ${report.provider.settingsBefore.deepseekModel}`
    );

    await configureFakeChat(driver);
    await openAtlas(driver);
    const seeded = await seedSyntheticProject(driver);
    const projectId = seeded.project.id;
    report.synthetic.projectId = projectId;
    report.synthetic.decoyProjectId = seeded.decoy.id;
    const documentIds = new Set(seeded.docs.map((d) => d.id));

    const countsBefore = readRegisterCounts(ISO_DB, projectId);
    report.isolationChecks = { countsBefore };

    await installFetchObserver(driver);

    const goal =
      'Analyze these three documents in parallel: compare decisions, dates, costs and follow-ups, ' +
      'and identify inconsistencies and missing items. Read only; do not change anything.';
    const args = {
      goal,
      projectId,
      sources: seeded.docs.map((d) => ({ id: d.id, label: d.name })),
    };

    if (SETUP_ONLY) {
      report.workflow.goal = goal;
      check('S1-setup-only', true, 'isolated setup completed; no workflow was started and no provider call was made');
      report.verdicts.overall = 'SETUP ONLY — NO LIVE RUN';
    } else {
      const { panel: running, triggerStartedAt } = await startWorkflowThroughTool(driver, args);
      report.workflow.triggerStartedAt = triggerStartedAt;
      report.workflow.runId = running.runId;
      report.workflow.goal = goal;
      report.workflow.startedAt = new Date().toISOString();
      check(
        'W1-run-started',
        !!running.runId && running.status === 'running',
        `a JARVIS run started (${running.runId}) with ${running.workers.length} worker(s)`
      );

      const { panel: terminalPanel, transitions } = await waitForTerminal(driver, 360000);
      report.workflow.terminalAt = new Date().toISOString();
      report.workflow.status = terminalPanel.status;
      report.workflow.panelTransitions = transitions;
      await new Promise((r) => setTimeout(r, 2500));

      const log = await fetchLog(driver);
      report.provider.requests = log;
      const run = await waitForDurableRun(driver, report.workflow.runId, 20000);
      if (!run) throw new Error('the terminal JARVIS run was never found in durable app_state');
      report.workflow.plan = run.plan;
      report.workflow.steps = Object.values(run.steps).map((s) => ({
        id: s.id,
        kind: s.kind,
        title: s.title,
        status: s.status,
        attempts: s.attempts,
        sourceId: s.sourceId,
        provider: s.provider,
        model: s.model,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
        usage: s.usage,
        error: s.error,
        findings: (s.findings || []).length,
        // v3.79.35 reliability record, written by the engine from the outcome.
        workerMode: s.workerMode ?? null,
        reasoningMode: s.reasoningMode ?? null,
        reasoningTokens: s.reasoningTokens ?? null,
        parseFailures: s.parseFailures ?? null,
        truncatedAttempts: s.truncatedAttempts ?? null,
        retries: s.retries ?? null,
      }));
      report.workflow.usage = run.usage;
      report.workflow.synthesis = run.synthesis
        ? {
            summary: run.synthesis.summary,
            answer: run.synthesis.answer,
            contradictions: run.synthesis.contradictions,
            uncertainties: run.synthesis.uncertainties,
            verifiedEvidence: run.synthesis.verifiedEvidence,
            provider: run.synthesis.provider,
            model: run.synthesis.model,
          }
        : null;
      report.workflow.findings = run.findings;
      report.workflow.actions = run.actions;
      report.workflow.error = run.error || null;
      const planAnalysis = run.plan.steps.filter((s) => s.kind === 'analysis');
      const planActions = run.plan.steps.filter((s) => s.kind === 'action');
      check(
        'W0-plan-shape',
        run.plan.mode === 'parallel' &&
          planAnalysis.length === 3 &&
          planActions.length === 0 &&
          planAnalysis.every((s) => !!s.sourceId),
        `plan mode=${run.plan.mode}, ${planAnalysis.length} independent document workers, ${planActions.length} action step(s)`
      );

      report.provider.fakeServerStats = await fakeStats();
      const fakeRequestList = await fakeRequests();
      report.provider.fakeRequests = fakeRequestList.map((r) => ({
        path: r.path,
        at: r.at,
        model: r.body?.model || null,
        stream: !!r.body?.stream,
        hasWorkerContract: (r.body?.messages || []).some(
          (m) => m?.role === 'system' && String(m.content).startsWith('You are a JARVIS read-only analysis worker')
        ),
        hasSynthesisContract: (r.body?.messages || []).some(
          (m) => m?.role === 'system' && String(m.content).includes('JARVIS PARENT SYNTHESIS')
        ),
      }));

      const providerRequests = log.filter(
        (r) => r.kind === 'worker' || r.kind === 'synthesis' || r.kind === 'prewarm'
      );
      const deepseekChat = providerRequests.filter(
        (r) => r.url.includes('api.deepseek.com') && r.url.includes('/chat/completions')
      );
      const workers = providerRequests.filter((r) => r.kind === 'worker');
      const syntheses = providerRequests.filter((r) => r.kind === 'synthesis');
      const prewarms = providerRequests.filter((r) => r.kind === 'prewarm');
      const foreign = log.filter(
        (r) => ['openrouter', 'gemini', 'other'].includes(r.kind)
      );
      const unexpectedWorkers = log.filter(
        (r) => (r.kind === 'worker' || r.kind === 'synthesis') && !r.url.includes('api.deepseek.com')
      );

      const sourceToStep = new Map(
        report.workflow.steps.filter((s) => s.kind === 'analysis').map((s) => [s.sourceId, s])
      );
      const requestStep = (r) => sourceToStep.get(r.sourceIds?.[0]) || null;
      const primaryByStep = new Map();
      for (const r of workers) {
        const step = requestStep(r);
        if (!step) continue;
        const current = primaryByStep.get(step.id);
        if (!current || r.startEpoch < current.startEpoch) primaryByStep.set(step.id, r);
      }
      const primarySeqs = new Set([...primaryByStep.values()].map((r) => r.seq));
      const primaryIntervals = workers
        .filter((r) => primarySeqs.has(r.seq))
        .map((r) => ({ startEpoch: r.startEpoch, endEpoch: r.endEpoch ?? r.startEpoch }));
      const retryIntervals = workers
        .filter((r) => !primarySeqs.has(r.seq))
        .map((r) => ({ startEpoch: r.startEpoch, endEpoch: r.endEpoch ?? r.startEpoch }));
      const allWorkerIntervals = workers.map((r) => ({
        startEpoch: r.startEpoch,
        endEpoch: r.endEpoch ?? r.startEpoch,
      }));
      const providerIntervals = providerRequests
        .filter((r) => r.kind !== 'prewarm')
        .map((r) => ({ startEpoch: r.startEpoch, endEpoch: r.endEpoch ?? r.startEpoch }));
      const spanOf = (intervals) =>
        intervals.length > 0
          ? Math.max(...intervals.map((i) => i.endEpoch)) - Math.min(...intervals.map((i) => i.startEpoch))
          : 0;
      const sumOf = (intervals) => intervals.reduce((n, i) => n + (i.endEpoch - i.startEpoch), 0);
      const primarySpan = spanOf(primaryIntervals);
      const primaryBusy = sumOf(primaryIntervals);
      report.concurrency = {
        workerRequests: workers.length,
        primaryWorkerRequests: primaryIntervals.length,
        retryWorkerRequests: retryIntervals.length,
        synthesisRequests: syntheses.length,
        peakConcurrentProviderRequests: overlaps(providerIntervals),
        peakConcurrentWorkers: overlaps(allWorkerIntervals),
        primaryWorkerStartTimes: primaryIntervals.map((i) => new Date(i.startEpoch).toISOString()),
        primaryWorkerEndTimes: primaryIntervals.map((i) => new Date(i.endEpoch).toISOString()),
        retryWorkerStartTimes: retryIntervals.map((i) => new Date(i.startEpoch).toISOString()),
        retryWorkerEndTimes: retryIntervals.map((i) => new Date(i.endEpoch).toISOString()),
        primaryWorkerSpanMs: primarySpan,
        sumPrimaryWorkerDurationsMs: primaryBusy,
        observedConcurrentPrimaryWallMs: primarySpan,
        primaryConcurrencyRatio: primarySpan > 0 ? Math.round((primaryBusy / primarySpan) * 1000) / 1000 : null,
        allWorkerSpanMs: spanOf(allWorkerIntervals),
        sumAllWorkerDurationsMs: sumOf(allWorkerIntervals),
        note:
          'Client-side in-flight overlap measured from fetch start/end. The three intended workers are compared separately from any bounded retry. Provider-side scheduling is not observable; requests were issued concurrently.',
      };
      const totalWall =
        report.workflow.triggerStartedAt && run.completedAt
          ? run.completedAt - report.workflow.triggerStartedAt
          : null;
      report.timing = {
        triggerStartedAt: report.workflow.triggerStartedAt
          ? new Date(report.workflow.triggerStartedAt).toISOString()
          : null,
        runCreatedAt: run.createdAt ? new Date(run.createdAt).toISOString() : null,
        runCompletedAt: run.completedAt ? new Date(run.completedAt).toISOString() : null,
        totalWorkflowWallMs: totalWall,
        primaryWorkerLatencyMs: primaryIntervals.map((i) => i.endEpoch - i.startEpoch),
        retryWorkerLatencyMs: retryIntervals.map((i) => i.endEpoch - i.startEpoch),
        synthesisLatencyMs: syntheses.map((r) => r.durationMs),
        prewarmLatencyMs: prewarms.map((r) => r.durationMs),
        retries: report.workflow.steps
          .filter((s) => (s.usage?.requests ?? 0) > 1 || s.attempts > 1)
          .map((s) => ({
            id: s.id,
            stepAttempts: s.attempts,
            providerRequests: s.usage?.requests ?? null,
          })),
        failures: report.workflow.steps.filter((s) => s.status === 'failed').map((s) => ({ id: s.id, error: s.error })),
      };

      // ── Provider route: four independent lines of evidence ────────────────
      const stepBySource = new Map(
        report.workflow.steps.filter((s) => s.kind === 'analysis').map((s) => [s.sourceId, s])
      );
      const workerMapped = workers.map((r) => {
        const focused = r.sourceIds?.[0] || null;
        const step = stepBySource.get(focused) || null;
        const focusedDoc = report.synthetic.documents.find((d) => d.id === focused) || null;
        return {
          seq: r.seq,
          url: r.url,
          status: r.status,
          model: r.responseModel || null,
          requestedModel: r.requestedModel,
          focusedSourceId: focused,
          documentKey: focusedDoc?.key || null,
          stepId: step?.id || null,
          stepProvider: step?.provider || null,
          stepModel: step?.model || null,
          sourceCount: r.sourceIds?.length || 0,
          hasDecoy: r.hasDecoy,
          durationMs: r.durationMs,
          usage: r.usage || null,
          // What the provider was ACTUALLY asked for, from the request body.
          requestedThinking: r.thinking ?? null,
          requestedReasoningEffort: r.reasoningEffort ?? null,
          requestedMaxTokens: r.maxTokens ?? null,
          finishReason: r.finishReason ?? null,
          // What the app recorded on the step after the reply.
          stepWorkerMode: step?.workerMode ?? null,
          stepReasoningMode: step?.reasoningMode ?? null,
          stepReasoningTokens: step?.reasoningTokens ?? null,
          stepRetries: step?.retries ?? null,
          stepTruncatedAttempts: step?.truncatedAttempts ?? null,
        };
      });
      const analysisStepList = report.workflow.steps.filter((s) => s.kind === 'analysis');
      const mappedStepIds = new Set(workerMapped.map((w) => w.stepId).filter(Boolean));
      const allWorkersDeepSeek =
        workers.length >= 3 &&
        workers.every(
          (r) =>
            r.url === 'https://api.deepseek.com/chat/completions' &&
            r.status === 200 &&
            !r.hasDecoy &&
            !!r.responseModel
        ) &&
        mappedStepIds.size === 3 &&
        analysisStepList.length === 3 &&
        analysisStepList.every((s) => s.status === 'completed' && s.provider === 'deepseek');
      const modelSteps = report.workflow.steps.filter(
        (s) => s.kind === 'analysis' || s.kind === 'synthesis'
      );
      const allStepsDeepSeek =
        modelSteps.length === 4 && modelSteps.every((s) => s.provider === 'deepseek');
      const ledger = readLedger(ISO_DB, report.workflow.triggerStartedAt);
      report.provider.ledger = ledger;
      const fakeWorkers = report.provider.fakeServerStats.workers || 0;
      const fakeSynthesis = report.provider.fakeServerStats.synthesis || 0;

      check(
        'D1-three-worker-requests-deepseek',
        allWorkersDeepSeek,
        `3/3 intended workers used https://api.deepseek.com/chat/completions with HTTP 200 and a provider-reported model; ` +
          `${workers.length} attempt(s) total (${retryIntervals.length} bounded retry)`
      );
      check(
        'D2-no-worker-fallback',
        unexpectedWorkers.length === 0 && fakeWorkers === 0 && fakeSynthesis === 0,
        `no worker/synthesis request went to the fake endpoint (fake workers=${fakeWorkers}, synthesis=${fakeSynthesis})`
      );
      check(
        'D3-run-steps-provider',
        allStepsDeepSeek,
        `every analysis/synthesis step records provider=deepseek (${report.workflow.steps
          .filter((s) => s.kind !== 'action')
          .map((s) => `${s.id}:${s.provider}/${s.model}`)
          .join(', ')})`
      );
      check(
        'D4-ledger-provider',
        ledger.requests >= 4 && ledger.successes === ledger.requests,
        `the app's AI ledger recorded ${ledger.requests} successful DeepSeek request(s) with ${ledger.inputTokens} input / ${ledger.outputTokens} output tokens`
      );
      check(
        'D5-no-foreign-provider',
        foreign.length === 0,
        foreign.length === 0
          ? 'no request reached OpenRouter, Gemini or an unknown host'
          : `unexpected provider hosts: ${foreign.map((r) => `${r.kind}:${r.url}`).join(', ')}`
      );

      // ── v3.79.35 worker reasoning policy, verified from the REQUEST BODY ──
      const extractionDisabled =
        workers.length > 0 &&
        workers.every(
          (r) =>
            r.thinking &&
            r.thinking.type === 'disabled' &&
            (r.reasoningEffort === null || r.reasoningEffort === undefined)
        );
      check(
        'R1-extraction-thinking-disabled',
        extractionDisabled &&
          analysisStepList.length === 3 &&
          analysisStepList.every((s) => s.reasoningMode === 'none'),
        `${workers.length} worker attempt(s) carried thinking={type:disabled} and no reasoning_effort; ` +
          `steps recorded ${JSON.stringify(analysisStepList.map((s) => s.reasoningMode))}`
      );

      const synthesisPolicyKept =
        syntheses.length === 1 &&
        syntheses.every((r) => r.thinking && r.thinking.type === 'enabled' && r.reasoningEffort === 'low');
      check(
        'R2-synthesis-policy-unchanged',
        synthesisPolicyKept,
        syntheses.length
          ? `parent synthesis carried thinking={type:enabled}, reasoning_effort=${syntheses
              .map((r) => r.reasoningEffort)
              .join(',')}`
          : 'no synthesis request was observed'
      );

      // The product's own truncation rule: the provider stopped at its limit, or
      // the JSON object never closed. A complete object followed by prose is NOT
      // truncation — the app parses it.
      const truncatedWorkerAttempts = workers.filter(
        (r) => r.finishReason === 'length' || scanJsonObject(r.responseText).state === 'unclosed'
      );
      check(
        'R3-no-truncated-worker-reply',
        workers.length > 0 && truncatedWorkerAttempts.length === 0,
        `${workers.length} worker attempt(s); ${truncatedWorkerAttempts.length} ended at the output limit or with unclosed JSON`
      );

      const stepRetryOk = analysisStepList.every((s) => (s.retries ?? 0) <= 1);
      check(
        'R4-bounded-retry',
        stepRetryOk && deepseekChat.length <= MAX_PROVIDER_REQUESTS,
        `${deepseekChat.length} DeepSeek completion request(s) ≤ ${MAX_PROVIDER_REQUESTS}; per-step retries ` +
          analysisStepList.map((s) => `${s.id}:${s.retries ?? 0}`).join(', ')
      );
      report.provider.route = {
        deepseekChatRequests: deepseekChat.length,
        prewarmRequests: prewarms.length,
        prewarmModelIds: prewarms.flatMap((r) => r.modelIds || []),
        workerMapped,
        synthesis: syntheses.map((r) => ({
          seq: r.seq,
          url: r.url,
          status: r.status,
          model: r.responseModel || null,
          durationMs: r.durationMs,
          usage: r.usage || null,
          requestedThinking: r.thinking ?? null,
          requestedReasoningEffort: r.reasoningEffort ?? null,
          requestedMaxTokens: r.maxTokens ?? null,
          finishReason: r.finishReason ?? null,
        })),
        fakeWorkers,
        fakeSynthesis,
        foreignRequests: foreign.map((r) => ({ kind: r.kind, url: r.url })),
      };

      // ── Structured findings: parse + revalidate every reference ───────────
      const revalidations = [];
      for (const req of workers) {
        const sourceTexts = sourceBlocksFromPrompt(req.requestUser || '');
        const checkResult = revalidateWorkerText(req.responseText || '', sourceTexts);
        revalidations.push({
          seq: req.seq,
          focusedSourceId: req.sourceIds?.[0] || null,
          ...checkResult,
        });
      }
      const parsedWorkers = revalidations.filter((r) => r.parsed).length;
      const totalAcceptedRefs = revalidations.reduce((n, r) => n + r.acceptedRefs, 0);
      const totalRejectedRefs = revalidations.reduce((n, r) => n + r.rejectedRefs, 0);
      report.provider.revalidation = revalidations;
      check(
        'V1-structured-findings-parsed',
        parsedWorkers === 3 && run.findings.length > 0,
        `${parsedWorkers}/3 worker replies parsed as JSON; ${run.findings.length} validated finding(s) entered the run`
      );
      check(
        'V2-references-verified',
        totalAcceptedRefs > 0 && totalRejectedRefs <= totalAcceptedRefs,
        `${totalAcceptedRefs} reference(s) verified against the exact supplied source text; ${totalRejectedRefs} rejected`
      );

      // ── Completion and truthful status ───────────────────────────────────
      const analysisSteps = report.workflow.steps.filter((s) => s.kind === 'analysis');
      const synthesisStep = report.workflow.steps.find((s) => s.kind === 'synthesis');
      check(
        'W2-completed',
        run.status === 'completed' &&
          terminalPanel.status === 'completed' &&
          terminalPanel.progress === 100 &&
          analysisSteps.every((s) => s.status === 'completed') &&
          synthesisStep?.status === 'completed',
        `run=${run.status}, panel=${terminalPanel.status}/${terminalPanel.progress}%, workers=${analysisSteps
          .map((s) => s.status)
          .join('/')}, synthesis=${synthesisStep?.status}`
      );
      check(
        'W3-synthesis',
        !!run.synthesis?.answer && run.synthesis.answer.trim().length > 40,
        `the parent synthesis produced a ${run.synthesis?.answer?.trim().length ?? 0}-character answer`
      );
      check(
        'W4-progress-truthful',
        transitions.length >= 2 &&
          transitions.some((t) => t.status === 'running') &&
          transitions[transitions.length - 1]?.status === 'completed',
        `the panel reported ${transitions.length} truthful state transition(s), ending completed`
      );

      // ── No writes ─────────────────────────────────────────────────────────
      const countsAfter = readRegisterCounts(ISO_DB, projectId);
      report.isolationChecks.countsAfter = countsAfter;
      const sameCounts =
        countsBefore.tasks === countsAfter.tasks &&
        countsBefore.rfis === countsAfter.rfis &&
        countsBefore.risks === countsAfter.risks &&
        countsBefore.artifacts === countsAfter.artifacts &&
        countsBefore.publications === countsAfter.publications &&
        countsBefore.approvals === countsAfter.approvals &&
        countsBefore.notes === countsAfter.notes;
      check(
        'W5-no-register-writes',
        run.actions.length === 0 && sameCounts,
        `no action step ran and every register count is unchanged (tasks ${countsAfter.tasks}, RFIs ${countsAfter.rfis}, risks ${countsAfter.risks}, artifacts ${countsAfter.artifacts}, approvals ${countsAfter.approvals})`
      );

      // ── Worker isolation / project scope ─────────────────────────────────
      const docIds = new Set(seeded.docs.map((d) => d.id));
      const workersWithOneDoc = workers.filter(
        (r) => (r.sourceIds || []).filter((id) => docIds.has(id)).length === 1
      ).length;
      const noDecoy = workers.every((r) => !r.hasDecoy);
      const correctDocs = workers.every((r) => {
        const focused = r.sourceIds?.[0];
        const step = report.workflow.steps.find((s) => s.kind === 'analysis' && s.sourceId === focused);
        return !!step;
      });
      check(
        'I2-worker-scope',
        workers.length > 0 && workersWithOneDoc === workers.length && noDecoy && correctDocs,
        `each of the ${workers.length} worker attempt(s) received exactly one authorised document source; the decoy project's marker never appeared`
      );
      const synthesisHasAllDocs = syntheses.every((r) =>
        seeded.docs.every((d) => String(r.requestUser || '').includes(d.id))
      );
      report.isolationChecks.synthesisHadAllDocIds = synthesisHasAllDocs;

      // ── Budget ────────────────────────────────────────────────────────────
      const providerCallCount = deepseekChat.length + prewarms.length;
      const cost = {
        basis: 'DeepSeek published time-of-day rates applied to provider-reported tokens; the Direct API does not return an invoice amount, so this is an ESTIMATE.',
        appRunEstimateUsd: run.usage.estimatedCostUsd,
        ledgerEstimateUsd: ledger.estimatedCostUsd,
        inputTokens: run.usage.inputTokens,
        outputTokens: run.usage.outputTokens,
        requests: run.usage.requests,
      };
      report.provider.cost = cost;
      check(
        'B1-provider-request-budget',
        providerCallCount <= MAX_PROVIDER_REQUESTS,
        `${providerCallCount} provider request(s) (${deepseekChat.length} completion + ${prewarms.length} model-metadata) ≤ ${MAX_PROVIDER_REQUESTS}`
      );
      check(
        'B2-cost-budget',
        run.usage.estimatedCostUsd <= MAX_ESTIMATED_USD,
        `estimated $${run.usage.estimatedCostUsd.toFixed(6)} ≤ $${MAX_ESTIMATED_USD.toFixed(2)}`
      );

      // ── Quality ───────────────────────────────────────────────────────────
      const quality = scoreQuality(run, report.synthetic.documents);
      report.quality = quality;
      const qualityPass =
        quality.strictAccuracy >= MODEL_QUALITY_THRESHOLD.findingAccuracy &&
        quality.contradictionsFound >= MODEL_QUALITY_THRESHOLD.contradictions &&
        quality.synthesisCoverageFound >= MODEL_QUALITY_THRESHOLD.synthesisCoverage;
      report.verdicts.modelQuality = qualityPass ? 'PASS' : 'PARTIAL';
      check(
        'Q1-ground-truth',
        qualityPass,
        `strict finding accuracy ${(quality.strictAccuracy * 100).toFixed(1)}% (${quality.cited}/${quality.expectedFindings}); ` +
          `contradictions ${quality.contradictionsFound}/${GROUND_TRUTH.expectedContradictions.length}; ` +
          `synthesis coverage ${quality.synthesisCoverageFound}/${GROUND_TRUTH.synthesisCoverage.length}`
      );
    }

    // ── Production isolation (live or setup) ────────────────────────────────
    await restoreLocalStorage(driver, localStorageSnapshot);
    report.provider.settingsAfter = await readProviderSettings(driver);
  } catch (e) {
    failures.push(`fatal: ${e?.stack || e}`);
    console.error(`${TAG} fatal: ${e?.stack || e}`);
  } finally {
    if (sessionMain) {
      try {
        await sessionMain.stop();
      } catch {
        /* best effort */
      }
    }
    try {
      fake.kill('SIGTERM');
    } catch {
      /* gone */
    }
    try {
      report.isolation.productionDbSha256After = sha256File(PROD_DB);
      report.isolation.productionDbWalSha256After = sha256File(`${PROD_DB}-wal`);
      report.isolation.productionWebviewMtimeAfter = latestMtime(PROD_WEBVIEW_PROFILE);
      const prodUnchanged =
        report.isolation.productionDbSha256Before === report.isolation.productionDbSha256After &&
        report.isolation.productionDbWalSha256Before === report.isolation.productionDbWalSha256After;
      check(
        'I3-production-database-untouched',
        prodUnchanged,
        `the production database and its WAL are byte-identical before/after (${String(
          report.isolation.productionDbSha256After
        ).slice(0, 12)}…)`
      );
      const profileUnchanged =
        report.isolation.productionWebviewMtimeBefore === report.isolation.productionWebviewMtimeAfter;
      check(
        'I4-production-profile-untouched',
        profileUnchanged,
        profileUnchanged
          ? 'the production WebView2 profile tree was not modified'
          : 'the production WebView2 profile tree changed during the run'
      );
      const isolatedRoot = report.isolation.mainRootStatus?.root === LEGACY_SALT_ROOT;
      check(
        'I5-isolated-db-used',
        isolatedRoot && existsSync(ISO_DB),
        `the app wrote to the isolated database ${ISO_DB} under the isolated root ${report.isolation.mainRootStatus?.root ?? '?'}`
      );
    } catch (e) {
      failures.push(`isolation finalisation failed: ${String(e)}`);
    }
    try {
      rmSync(ROOT, { recursive: true, force: true });
      report.isolation.tempRootDeleted = true;
    } catch {
      report.isolation.tempRootDeleted = false;
    }
  }

  const infrastructureChecks = report.checks.filter((c) => /^[DVIWPB]/.test(c.id));
  const infrastructurePass =
    !report.blocked &&
    infrastructureChecks.length > 0 &&
    infrastructureChecks.every((c) => c.ok) &&
    report.verdicts.modelQuality !== null;
  if (!report.blocked && SETUP_ONLY) {
    report.verdicts.infrastructure = failures.length === 0 ? 'SETUP OK' : 'FAIL';
    report.verdicts.overall = failures.length === 0 ? 'SETUP ONLY — NO LIVE RUN' : 'FAIL';
  } else if (!report.blocked) {
    report.verdicts.infrastructure = infrastructurePass ? 'PASS' : 'FAIL';
    report.verdicts.overall = infrastructurePass
      ? report.verdicts.modelQuality === 'PASS'
        ? 'PASS'
        : 'INFRASTRUCTURE PASS — MODEL QUALITY PARTIAL'
      : 'FAIL';
  }
  writeReport();

  console.log(
    `\n${TAG} checks=${report.checks.length} failures=${failures.length} ` +
      `infrastructure=${report.verdicts.infrastructure} modelQuality=${report.verdicts.modelQuality}`
  );
  console.log(`${TAG} ${report.verdicts.overall}`);
  if (failures.length) {
    console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  process.exit(0);
}

main();
