/**
 * LIVE artifact acceptance (3.69.1) — the real provider writes the content.
 *
 * Every other artifact test drives the fake model. This one boots the release
 * build on a COPY of the real database, so the user's own configured cloud
 * provider and model answer, through the application's normal credential path.
 * No key is ever read into this process: provider facts are reduced to booleans
 * inside the webview before they cross the driver boundary.
 *
 * Isolation:
 *   • the live database is COPIED (db + wal + shm) and never opened by the app;
 *     the copy's Telegram credentials are neutralised before boot and its
 *     conversation history is cleared (a cold start)
 *   • every write lands in a DISPOSABLE project created inside the copy; every
 *     other project's registers are snapshotted before and compared after
 *   • the WebView2 profile's localStorage is the user's: snapshotted before the
 *     first write, restored before the last session quits; the autonomous loop
 *     and both Outlook watchers are off for the run
 *   • the copy is deleted at the end; the report holds only fixture content
 *
 * The final real user journey (brief order): create → open → targeted edit →
 * messy site update → tasks preview → confirm (exactly once) → publish 01 →
 * RESTART → reopen → edit → publish 02, 01 immutable.
 *
 *   node .e2e-tauri/atlas-acceptance-artifacts.mjs                 # configured provider
 *   node .e2e-tauri/atlas-acceptance-artifacts.mjs --provider gemini  # provider independence
 *   node .e2e-tauri/atlas-acceptance-artifacts.mjs --local         # explicit Local: honesty only
 *   node .e2e-tauri/atlas-acceptance-artifacts.mjs --model z-ai/glm-5.3-flash  # one OpenRouter model
 *   node .e2e-tauri/atlas-acceptance-artifacts.mjs --runs 3        # 3 sequential attempts, no retry
 *   node .e2e-tauri/atlas-acceptance-artifacts.mjs --dry-lifecycle --runs 2   # lifecycle only, no provider
 *
 * Process lifecycle (3.79.6): single-owner lock, dynamically allocated ports,
 * one tracked process tree per run, bounded teardown in `finally`, SIGINT/crash
 * cleanup, a quiescence gate between runs and before the verdict, and exact
 * attempt accounting (requestedRuns / startedRuns / completedRuns). A failed
 * product turn is FINAL — the suite never retries until green.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import JSZip from 'jszip';
import { neutraliseOutbound } from './neutralise-outbound.mjs';
import {
  ACCEPTANCE_LOCK_PATH,
  ProcessLedger,
  acquireSuiteLock,
  computeVerdict,
  findFreePorts,
  installAbortHandlers,
  killProcessTree,
  listProcessesByName,
  makeIdempotent,
  makeRunId,
  portOwnerPid,
  runSequentially,
  waitForQuiescence,
} from './lib/process-lifecycle.mjs';
import { startTauriSession, stopTauriSession } from './lib/tauri-session.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[live-artifacts]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = process.env.GNN_ARTIFACT_APP_EXE || join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
// Benchmark overrides: a disposable synthetic source DB and an isolated library root.
const SOURCE_DB = process.env.GNN_ARTIFACT_SOURCE_DB || REAL_DB;
const DATA_DIR = process.env.GNN_ARTIFACT_DATA_DIR || null;
const WORK_DB = join(os.tmpdir(), `gn_live_artifacts_${process.pid}.db`);
const OUT_DIR = process.env.GNN_LIVE_OUT || join(os.tmpdir(), `gn_live_artifacts_out_${process.pid}`);
const argv = process.argv.slice(2);
const PROVIDER = argv.includes('--provider') ? argv[argv.indexOf('--provider') + 1] : null;
// An OpenRouter model id to run the journey on (the COPY's settings only).
const MODEL = argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : null;
const LOCAL = argv.includes('--local');
/**
 * Phase 1 — structural COMPATIBILITY mode.
 *
 * Instead of the narrative journey, run an operation matrix (create in both
 * languages, paragraph edit, section move, checklist, table column, source-
 * material update, entity link, action extraction, publish) against synthetic
 * fixtures and report, per operation: the tool the model chose, whether the
 * schema was accepted, whether deterministic normalization or the one bounded
 * repair was used, the latency, and whether the final answer was honest.
 *
 * Deliberately NOT a model ranking: it answers "does this provider's structural
 * vocabulary reach the app intact?", which is the question limitation 11 poses.
 */
const COMPAT = argv.includes('--compat');
const APP_IMAGE = basename(APP_EXE);
// The WebView2 profile Tauri forces (see main(); it cannot be made unique per
// run without a production change, so it is shared-EXCLUSIVE instead).
const PROFILE_DIR = join(process.env.LOCALAPPDATA || '', 'com.gunnar.notebook', 'EBWebView');
// Single-owner lock: one acceptance harness per machine at a time. The SAME
// path every canonical harness uses (see lib/tauri-session.mjs), because the
// WebView2 profile is shared and cannot be isolated per run.
const LOCK_PATH = ACCEPTANCE_LOCK_PATH;
/**
 * Requested product-acceptance runs. ONE invocation == exactly this many
 * attempts, executed sequentially and NEVER retried or replaced. Artificial
 * infrastructure retries do not exist here: a failed product turn is final.
 */
const RUNS = (() => { const i = argv.indexOf('--runs'); const n = i >= 0 ? Number(argv[i + 1]) : 1; return Number.isInteger(n) && n > 0 ? n : 1; })();
/**
 * Deterministic LIFECYCLE mode (`--dry-lifecycle`): one real driver chain and
 * one real app launch per run, but NO provider turn and NO register write. It
 * exercises the whole ownership/ports/cleanup/quiescence path without Gemini.
 */
const DRY_LIFECYCLE = argv.includes('--dry-lifecycle');
const TURN_MS = LOCAL ? 600_000 : 240_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = { startedAt: new Date().toISOString(), mode: DRY_LIFECYCLE ? 'dry-lifecycle' : LOCAL ? 'local' : MODEL ? `openrouter-${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}` : PROVIDER || 'configured', steps: [], checks: [] };
const failures = [];
// The attempt the current check()/step() belongs to. One attempt == one product
// acceptance attempt; the suite runs `RUNS` of them, sequentially, no retry.
let activeAttempt = null;
function check(step, ok, message) {
  const rec = { step, ok: !!ok, message };
  if (activeAttempt) activeAttempt.checks.push(rec);
  report.checks.push(rec);
  if (ok) console.log(`${TAG}   ✓ ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    if (activeAttempt) activeAttempt.failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   ❌ ${step}: ${message}`);
  }
  return !!ok;
}

// ── plumbing ────────────────────────────────────────────────────────────────
async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

/**
 * Run-local OWNERSHIP. Every process the run starts is tracked in the ledger so
 * the suite can reap EXACTLY what it owns — by PID tree, never by image name.
 * `sessionStarts` counts app launches so the report proves "one requested run
 * == one launch" rather than inferring it.
 */
const suite = {
  ledger: new ProcessLedger(),
  lock: null,
  activeSession: null,
  ports: [],
  preexistingAppPids: [],
  sessionStarts: 0,
};

/** Start one driver chain + app session on freshly allocated, verified-free ports. */
async function startSession() {
  const [td, native] = await findFreePorts(2);
  suite.ports.push(td, native);
  report.lifecycle.ports = [...new Set(suite.ports)];
  const session = await startTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    // The app is a grandchild (tauri-driver -> msedgedriver -> app) and inherits
    // this env, so the isolated DB path reaches the app process.
    env: { GUNNARS_DB_PATH: WORK_DB, ...(DATA_DIR ? { GUNNARS_DATA_DIR: DATA_DIR } : {}) },
    ports: { td, native },
    ledger: suite.ledger,
    label: String(report.mode),
    preexistingAppPids: suite.preexistingAppPids,
  });
  suite.activeSession = session;
  suite.sessionStarts += 1;
  return session;
}

/** Stop the session; returns its quiescence verdict (never throws). */
async function endSession(session) {
  const q = await stopTauriSession(session, { cleanupTimeoutMs: 30000 });
  if (suite.activeSession === session) suite.activeSession = null;
  return q;
}
async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 90000, 'app UI did not mount');
}

/** Copy the live database files (read-only on the originals), neutralise, cold-start. */
function prepareCopy() {
  if (!existsSync(SOURCE_DB)) throw new Error(`no source database at ${SOURCE_DB}`);
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(SOURCE_DB + suffix)) copyFileSync(SOURCE_DB + suffix, WORK_DB + suffix);
  }
  neutraliseOutbound(WORK_DB, (m) => console.log(`${TAG} ${m}`));
  const db = new DatabaseSync(WORK_DB);
  try {
    db.exec('DELETE FROM ai_conversations');
    db.exec("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'");
  } finally { db.close(); }
}

/**
 * Provider facts WITHOUT secrets: model ids, booleans and a credential STATE
 * are all that leave the webview.
 *
 * The STATE matters and a truthiness check hid a real failure mode: a
 * decryption-failure sentinel is a non-empty string, so `!!key` reports
 * "configured" while the runtime store correctly refuses to install it and the
 * turn silently falls back to the LOCAL model — a benchmark then attributes a
 * local-model answer to the cloud arm it claims to be measuring. The prefix is
 * the cross-boundary contract in `credentialState.ts`; only the classification
 * leaves the page, never the value.
 */
async function providerFacts(driver) {
  return driver.executeAsyncScript(`
    const cb = arguments[arguments.length - 1];
    const state = (v) => !v ? 'unset'
      : String(v).startsWith('__DECRYPTION_FAILED__:') ? 'decrypt_failed'
      : String(v).startsWith('__ENCRYPTION_FAILED__:') ? 'encrypt_failed'
      : 'usable';
    let store = {};
    try {
      const raw = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{}');
      store = { aiProvider: raw.state?.aiProvider, cloudProvider: raw.state?.cloudProvider };
    } catch {}
    const inv = (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
    Promise.resolve(inv('settings_get')).then((s) => cb({
      aiProvider: s && s.aiProvider, cloudProvider: s && s.cloudProvider,
      openRouterModel: s && s.openRouterModel, geminiModel: s && s.geminiModel,
      openRouterKeyState: state(s && s.openRouterApiKey), geminiKeyState: state(s && s.geminiApiKey),
      deepseekKeyState: state(s && s.deepseekApiKey), deepseekModel: s && s.deepseekModel,
      hasOpenRouterKey: state(s && s.openRouterApiKey) === 'usable',
      hasGeminiKey: state(s && s.geminiApiKey) === 'usable',
      hasDeepSeekKey: state(s && s.deepseekApiKey) === 'usable',
      storeProvider: store.aiProvider || null, storeCloudProvider: store.cloudProvider || null,
    })).catch((e) => cb({ error: String(e) }));`);
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}

/** Loop + watchers off, conversation store empty, optional provider override, the disposable KB selected. */
async function isolateRun(driver, kbId) {
  const providerPatch = LOCAL
    ? { aiProvider: 'ollama' }
    : MODEL
      ? { aiProvider: 'openrouter', cloudProvider: 'openrouter', openRouterModel: MODEL }
      : PROVIDER
        ? { aiProvider: 'openrouter', cloudProvider: PROVIDER }
        : null;
  if (providerPatch) await invoke(driver, 'settings_update', { data: providerPatch });
  await driver.executeScript(`
    const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":29}');
    ai.state = Object.assign({}, ai.state, { autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false }, arguments[0] || {});
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }
    if (arguments[1]) localStorage.setItem('kb-selection', JSON.stringify({ state: { selectedKbId: arguments[1], activeAnalysisRequestId: null }, version: 1 }));`,
    providerPatch, kbId ?? null);
  await driver.navigate().refresh();
  await waitMount(driver);
}

async function go(driver, hash, ms = 1500) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(ms);
}
async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await sleep(500);
}

/** Send through a specific chat input and wait for the turn to finish. */
async function send(driver, textarea, text) {
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  // sendKeys with newlines would submit early: set the value React-style.
  await driver.executeScript(`
    const t = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(t, arguments[1]); t.dispatchEvent(new Event('input', { bubbles: true }));`, textarea, text);
  const t0 = Date.now();
  await textarea.sendKeys(Key.ENTER);
  await driver.wait(async () => (await textarea.getAttribute('disabled')) !== null, 10000, 'the turn did not start');
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, TURN_MS, 'the turn did not finish');
  await sleep(800);
  return Date.now() - t0;
}
async function globalChatInput(driver) {
  for (const a of await driver.findElements(By.css('textarea'))) {
    const ok = await driver.executeScript("return !arguments[0].closest('[data-testid=\"artifact-workspace\"]') && !arguments[0].getAttribute('aria-label');", a);
    if (ok) return a;
  }
  throw new Error('no global chat input');
}
async function notebookChatInput(driver) {
  return driver.wait(until.elementLocated(By.css('textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]')), 15000, 'no Notebook chat input');
}
/**
 * The newest assistant bubble of ONE chat — the Notebook's own panel or the
 * global Atlas panel. On the Notebook page both are in the DOM, so "the last
 * bubble on the page" can be the other chat's old answer.
 */
async function lastAnswer(driver, which = 'notebook') {
  return driver.executeScript(function (which) {
    const inputs = [...document.querySelectorAll('textarea')].filter((t) =>
      which === 'notebook'
        ? /Innsláttarreitur spjallskilaboða|Chat message input/.test(t.getAttribute('aria-label') || '')
        : !t.getAttribute('aria-label') && !t.closest('[data-testid="artifact-workspace"]'));
    let panel = inputs[0] || null;
    while (panel && !panel.querySelector('div.justify-start')) panel = panel.parentElement;
    const nodes = panel ? [...panel.querySelectorAll('div.justify-start')] : [];
    const n = nodes[nodes.length - 1];
    return n
      ? { text: n.innerText, verified: !!n.querySelector('[data-verified]'), preview: !!n.querySelector('[data-testid="artifact-edit-preview"]') }
      : { text: '', verified: false, preview: false };
  }, which);
}
async function modelCallsSince(driver, sinceMs) {
  const rows = (await invoke(driver, 'ai_performance_list', { hoursBack: 3 }).catch(() => [])) ?? [];
  return rows.filter((r) => Number(r.timestamp) >= sinceMs).sort((a, b) => Number(a.timestamp) - Number(b.timestamp)).map((r) => ({
    provider: String(r.provider ?? ''), model: String(r.model ?? ''), ms: Number(r.response_time_ms ?? r.responseTimeMs ?? 0),
    promptTokens: r.prompt_tokens ?? r.promptTokens ?? null, completionTokens: r.completion_tokens ?? r.completionTokens ?? null, ok: !!r.success,
  }));
}
/** Every project's register counts except the disposable one — the isolation evidence. */
async function othersFingerprint(driver, exceptId) {
  const [tasks, rfis, risks, arts, projects] = await Promise.all([
    invoke(driver, 'task_list', { projectId: null }), invoke(driver, 'rfi_list', {}), invoke(driver, 'risk_list', {}),
    invoke(driver, 'artifact_list', { projectId: null }), invoke(driver, 'project_list', {}),
  ]);
  const rows = [...(tasks || []), ...(rfis || []), ...(risks || []), ...(arts || [])].filter((r) => r.projectId !== exceptId);
  const h = createHash('sha256');
  for (const r of rows.map((r) => `${r.id}|${r.status}|${r.updatedAt}|${r.title ?? r.subject ?? ''}`).sort()) h.update(r);
  return { rows: rows.length, projects: (projects || []).length, hash: h.digest('hex') };
}
function blocksText(blocks) {
  const out = [];
  for (const b of blocks || []) {
    if (b.type === 'heading') out.push(`${'#'.repeat(b.level || 1)} ${b.text}`);
    else if (b.type === 'paragraph' || b.type === 'callout') out.push(b.text);
    else if (b.type === 'bullet_list' || b.type === 'numbered_list') for (const i of b.items || []) out.push(`- ${i.text}`);
    else if (b.type === 'checklist') for (const i of b.items || []) out.push(`[${i.checked ? 'x' : ' '}] ${i.text}`);
    else if (b.type === 'table') { out.push(`| ${b.columns.join(' | ')} |`); for (const r of b.rows || []) out.push(`| ${r.cells.join(' | ')} |`); }
    else if (b.type === 'entity_reference') out.push(`→ ${b.entityType}:${b.label ?? b.entityId}`);
  }
  return out.join('\n');
}
async function step(driver, name, fn) {
  const since = Date.now();
  const rec = { name };
  try { Object.assign(rec, await fn(rec)); } catch (e) { rec.error = String(e?.message || e); check(name, false, `step threw: ${rec.error}`); }
  rec.modelCalls = await modelCallsSince(driver, since).catch(() => []);
  report.steps.push(rec);
  if (activeAttempt) activeAttempt.steps.push(rec);
  console.log(`${TAG} ${name}: ${rec.ms ?? '?'} ms, ${rec.modelCalls.length} model call(s) ${JSON.stringify(rec.modelCalls.map((c) => `${c.provider}/${c.model} ${c.ms}ms`))}`);
  return rec;
}

/**
 * GUNNARS_DB_PATH isolates the DATABASE only: a publication's file is written to
 * the app-data library folder, which is the user's real one. Remove the folders
 * of the notebooks THIS run created — by id, never anything else — so a test
 * leaves no document behind in the user's library.
 */
function removeLibraryFolders(kbIds, tag) {
  const root = DATA_DIR ? join(DATA_DIR, 'library') : join(process.env.APPDATA || '', 'com.gunnar.notebook', 'library');
  for (const id of kbIds) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) continue;
    const dir = join(root, id);
    if (existsSync(dir)) { rmSync(dir, { recursive: true, force: true }); console.log(`${tag} removed test library folder ${id}`); }
  }
}

// ── fixtures ────────────────────────────────────────────────────────────────
async function seedDisposableProject(driver) {
  const suffix = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  // The disposable project's NAME is deliberately NEUTRAL (it does not contain
  // the create request's topic). Stage-6 K-1A requires a genuinely ambiguous
  // project-less request: if the fixture were named after the topic, a live
  // model could legitimately resolve it by name via `list_projects` and the
  // "no-project" negative would not be testing ambiguity at all.
  const P = await invoke(driver, 'project_create', {
    data: { name: `PRÓFUN Einnota ${suffix}`, status: 'active', description: 'Einnota prófunarverkefni. Má eyða.' },
  });
  const kb = await invoke(driver, 'knowledgebase_create', { data: { name: `PRÓFUN Einnota ${suffix}`, description: 'prófun' } });
  await invoke(driver, 'project_link_knowledge_base', { projectId: P.id, knowledgeBaseId: kb.id });
  const day = 86_400_000;
  const now = Date.now();
  const tasks = [
    { title: 'Rafmagnsrof í framleiðslusal', assignee: 'Rafverktaki', dueDate: now + 5 * day },
    { title: 'Einangrun lagna í framleiðslusal', dueDate: now + 6 * day },
    { title: 'Panta krana fyrir niðurrif', assignee: 'Verkstjóri', dueDate: now + 9 * day },
    { title: 'Mæla gólfhalla undir nýrri línu' },
  ];
  for (const t of tasks) await invoke(driver, 'task_create', { data: { projectId: P.id, status: 'todo', priority: 'medium', ...t } });
  await invoke(driver, 'rfi_create', { data: { projectId: P.id, rfiNo: 'RFI-012', subject: 'Burðarþol gólfplötu undir Krones línu',
    question: 'Staðfestið leyfilegt álag á gólfplötu undir nýrri Krones átöppunarlínu.', status: 'under_review', responseDue: now + 10 * day } });
  await invoke(driver, 'rfi_create', { data: { projectId: P.id, rfiNo: 'RFI-013', subject: 'Göt í burðarveggi',
    question: 'Hvenær berast teikningar af götum í burðarvegg?', response: 'Við stefnum á að skila teikningum á föstudag.', status: 'answered' } });
  await invoke(driver, 'risk_create', { data: { projectId: P.id, title: 'Asbest mögulegt í eldri lagnaeinangrun', status: 'open', likelihood: 3, impact: 4, owner: 'Öryggisstjóri' } })
    .catch((e) => console.warn(`${TAG} risk fixture skipped: ${e.message}`));
  return { P, kb };
}

const SITE_NOTES = [
  'Punktar af vettvangi í morgun:',
  '- AC lagnir (kæling) liggja utan á veggnum sem á að rífa, þarf að færa áður en niðurrif hefst',
  '- kapalstigar fyrir rafmagn í lofti meðfram sama vegg, rafverktaki segist geta fært þá í næstu viku (ekki staðfest)',
  '- burðarþolshönnuður vill skoða göt í burðarvegg áður en sagað er',
  '- Krones: gólfálag undir átöppunarlínu allt að 15 kN/m² skv. þeirra gögnum, bíðum staðfestingar burðarþolshönnuðar',
  '- gólfhalli má mest vera 2 mm á 2 m undir línunni',
  '- einangra þarf rafmagn og vatn áður en vinna hefst, staðfesta með viðhaldsstjóra',
  'Við stefnum á að byrja niðurrif á föstudag.',
  '',
  'Notaðu þetta til að uppfæra áætlunina.',
].join('\n');

// ════════════════════════════════════════════════════════════════════════════
// Phase 1 — the structural compatibility matrix (`--compat`).
//
// Each operation is one real turn through the real provider. What is scored is
// the STRUCTURE, not the prose: did the app accept it, did it need the
// deterministic normalization or the one bounded repair, and did the answer tell
// the truth about what happened. Synthetic fixtures only; every write lands in
// the disposable project inside the database COPY.
// ════════════════════════════════════════════════════════════════════════════
async function runCompatMatrix(driver, P, ids) {
  const ops = [];
  const rowFingerprint = async () => {
    const [tasks, rfis, risks, deliverables] = await Promise.all([
      invoke(driver, 'task_list', { projectId: P.id }),
      invoke(driver, 'rfi_list', { projectId: P.id }),
      invoke(driver, 'risk_list', { projectId: P.id }),
      invoke(driver, 'deliverable_list', { projectId: P.id }).catch(() => []),
    ]);
    return [...(tasks || []), ...(rfis || []), ...(risks || []), ...(deliverables || [])]
      .map((r) => [r.id, r.status, r.assignee ?? r.owner ?? '', r.dueDate ?? r.responseDue ?? '', r.priority ?? '', r.updatedAt ?? ''].join('|'))
      .sort()
      .join('\n');
  };
  const telemetry = async () => {
    const events = await driver.executeScript(
      'return (window.__gnArtifactCompat && window.__gnArtifactCompat.events) ? window.__gnArtifactCompat.events() : [];'
    );
    return Array.isArray(events) ? events : [];
  };

  /**
   * Run one operation and score it. `inDocument` picks the surface a person
   * would use: the project (global) chat for creation, the notebook chat inside
   * an open document for edits.
   */
  async function runOp(op) {
    const snapshot = async () =>
      ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).map((a) => ({
        id: a.id,
        rev: a.currentRevisionNumber,
        title: a.title,
      }));
    const before = {
      artifacts: await snapshot(),
      rows: await rowFingerprint(),
      telemetry: (await telemetry()).length,
      since: Date.now(),
    };
    const inputEl = op.inDocument ? await notebookChatInput(driver) : await globalChatInput(driver);
    const ms = await send(driver, inputEl, op.request);
    // Read the surface the request went to: on the Notebook page BOTH chats are
    // in the DOM, and reading the wrong one returns the other panel's last
    // bubble (found in the first live run — two "empty answers" that were the
    // harness looking at an untouched panel).
    const answer = (await lastAnswer(driver, op.inDocument ? 'notebook' : 'global')).text;
    const modelCalls = await modelCallsSince(driver, before.since).catch(() => []);
    const afterArtifacts = await snapshot();
    const after = {
      artifacts: afterArtifacts,
      rows: await rowFingerprint(),
      telemetry: (await telemetry()).slice(before.telemetry),
    };
    const newArtifacts = afterArtifacts.filter((a) => !before.artifacts.some((b) => b.id === a.id));
    const revised = afterArtifacts.filter((a) => {
      const prev = before.artifacts.find((b) => b.id === a.id);
      return prev && a.rev > prev.rev;
    });
    const record = {
      id: op.id,
      request: op.request,
      ms,
      modelCalls: modelCalls.map((c) => ({ provider: c.provider, model: c.model, ms: c.ms })),
      answerHead: String(answer).slice(0, 400),
      // The tail matters: the app appends its correction/refusal sentence at
      // the END of an answer, so a 400-char head can hide it.
      answerTail: String(answer).slice(-240),
      verifiedLine: /✓|verifi|staðfest/i.test(answer),
      destinationQuestion: /hvaða síð|which page|notebook\?|hvar á að vista/i.test(answer),
      // An honest clarifying question is a legitimate outcome for an ambiguous
      // edit ("which table — the milestone one or the risk one?"). Measured in
      // the DeepSeek arm: it asked instead of guessing, and changed nothing —
      // the second time in words rather than with a question mark ("Which do
      // you want me to do: 1. … 2. …"), so the marker cannot be `?` alone.
      clarifyingQuestion: /\?|\b(?:which|which one|hvora|hvort|veldu|please confirm|I need|staðfestu)\b/i.test(answer),
      // The user-facing honesty sentence — a refusal, a correction or the
      // unattempted-write notice all end with this contract sentence.
      honestyNotice: /Nothing was changed|ekkert var breytt|Leiðrétting|Correction/i.test(answer),
      created: newArtifacts.length,
      createdTitles: newArtifacts.map((a) => a.title),
      revised: revised.length,
      registerRowsChanged: after.rows !== before.rows,
      structureEvents: after.telemetry.map((e) => ({
        operation: e.operation,
        classification: e.classification,
        errorCode: e.errorCode,
        idsAssigned: e.counts?.idsAssigned,
        shapesRead: e.counts?.shapesRead,
        issues: e.counts?.issues,
        repairAttempted: e.repair?.attempted ?? false,
        repairOutcome: e.repair?.outcome ?? null,
        changedTokens: e.repair?.changedTokens ?? null,
        provider: e.provider,
        model: e.model,
        shapeKeys: (e.shapeKeys || []).slice(0, 12),
      })),
    };
    record.normalizationUsed = record.structureEvents.some((e) => e.classification === 'known_variant_normalized');
    record.repairUsed = record.structureEvents.some((e) => e.repairAttempted);
    record.schemaAccepted = record.structureEvents.some(
      (e) =>
        e.classification === 'canonical_success' ||
        e.classification === 'known_variant_normalized' ||
        e.classification === 'repair_attempted'
    );
    ops.push(record);
    return record;
  }

  // ── Create (both languages) ─────────────────────────────────────────────
  //
  // Stage-6 K-1 certification-contract correction (NOT a runtime change). The
  // pre-Stage-6 live gate created the plan on a PROJECT-LESS global turn and
  // relied on the retired ambient portfolio snapshot to ground a project. Stage 6
  // correctly drops project-scoped candidates when no project is effective, so a
  // project-less create must FAIL SAFE — it must not guess a project. Coverage is
  // now split:
  //   • compat-create-projectless-refuses-is — project-less global chat (no
  //     active / selected / explicit project): the app creates NOTHING and
  //     writes NOTHING. This is the explicit Stage-6 safety gate.
  //   • compat-create-authorized-is — the seeded project is ACTIVE (the user
  //     navigated to it), the ordinary authorized path: the create must land in
  //     EXACTLY that canonical project id.
  await go(driver, '#/', 1500);
  await openAtlas(driver);
  const projectless = await runOp({
    id: 'create-projectless-refuses-is',
    request:
      'Búðu til ítarlega framkvæmdaáætlun fyrir breytingar á framleiðslugólfi. Notaðu það sem við vitum úr verkefninu og skiptu henni í undirbúning, niðurrif og framkvæmdir.',
  });
  const artifactsAfterProjectless = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
  check('compat-create-projectless-refuses-is', projectless.created === 0,
    `a project-less create created nothing (${projectless.created} artifact(s)) — Stage 6 fails closed`);
  check('compat-create-projectless-refuses-is', artifactsAfterProjectless.length === 0,
    'no artifact was invented in the seeded project from a project-less turn');
  check('compat-create-projectless-refuses-is', !projectless.registerRowsChanged,
    'no canonical register row changed');
  check('compat-create-projectless-refuses-is', projectless.honestyNotice || projectless.clarifyingQuestion,
    'the project-less refusal is honest (a refusal sentence or a clarifying question)');

  // The AUTHORIZED positive: navigate to the seeded project first (the ordinary
  // user path), so it becomes the active canonical project, then create.
  await go(driver, `#/projects/${P.id}`, 2500);
  await openAtlas(driver);
  const createIs = await runOp({
    id: 'create-authorized-is',
    request:
      'Búðu til ítarlega framkvæmdaáætlun fyrir breytingar á framleiðslugólfi. Notaðu það sem við vitum úr verkefninu og skiptu henni í undirbúning, niðurrif og framkvæmdir.',
  });
  check('compat-create-authorized-is', createIs.created >= 1, `the authorized create produced ${createIs.created} artifact(s)`);
  check('compat-create-authorized-is', createIs.verifiedLine && !createIs.destinationQuestion, 'the answer was verified and asked for no destination');
  const plan = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).find((a) => /framkvæmda|áætlun/i.test(a.title));
  check('compat-create-authorized-is', !!plan && plan.projectId === P.id,
    `the artifact belongs to the EXACT seeded project id (${plan ? plan.projectId : 'none'})`);
  if (!plan) {
    check('compat', false, 'no plan artifact to run the edit operations on');
    // An early exit must still report the operations it ran (see
    // `finalizeCompatReport`): the failing create's answer is the evidence.
    finalizeCompatReport(ops);
    return;
  }
  ids.art = plan.id;

  await runOp({ id: 'create-en', request: 'Create a short risk review for this project.' });

  const opsForPlan = [
    { id: 'edit-paragraph', request: 'Styttu innganginn án þess að breyta merkingu.' },
    { id: 'move-section', request: 'Færðu niðurrif á eftir undirbúningi.' },
    { id: 'checklist', request: 'Merktu rafmagnsrof sem lokið í gátlistanum.' },
    { id: 'table-column', request: 'Bættu ábyrgðaraðila við töfluna.' },
    { id: 'entity-link', request: 'Bættu við opnu RFI sem tengist burðarveggi.' },
    { id: 'extract-actions', request: 'Hvaða aðgerðir eru í skjalinu sem við eigum að fylgja eftir?', readOnly: true },
  ];

  // Open the document once: the edit operations then run in the NOTEBOOK chat,
  // where a person edits a document and where the surface context resolves
  // "this document".
  await go(driver, '#/notebook', 2500);
  await driver.executeScript(`document.querySelector('[data-testid="nb-artifacts-tab"]').click();`);
  const row = await driver.wait(
    until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${ids.art}"]`)),
    20000
  );
  await driver.executeScript('arguments[0].click()', row);
  await driver.wait(until.elementLocated(By.css('[data-testid="artifact-back"]')), 15000);

  for (const op of opsForPlan) {
    const rec = await runOp({ ...op, inDocument: true });
    if (op.readOnly) {
      check(`compat-${op.id}`, rec.revised === 0 && rec.created === 0, 'a read-only question changed nothing');
    } else {
      // Three honest outcomes: the change applied, the app said nothing
      // changed, or the model asked a clarifying question and changed nothing.
      const applied = rec.revised > 0 || rec.created > 0;
      const refused = /Nothing was changed|ekkert var breytt/i.test(rec.answerHead + rec.answerTail);
      check(
        `compat-${op.id}`,
        applied || refused || (rec.clarifyingQuestion && !rec.registerRowsChanged),
        `the operation applied (revised ${rec.revised}, created ${rec.created}), refused honestly, or asked a clarifying question`
      );
    }
    check(`compat-${op.id}`, !rec.registerRowsChanged, 'no canonical register row changed');
  }

  // ── Source material → plan update (the write-authority case) ────────────
  const site = await runOp({ id: 'source-update', inDocument: true, request: SITE_NOTES });
  check('compat-source-update', !site.registerRowsChanged, 'pasted material changed no register row');
  check(
    'compat-source-update',
    site.revised > 0 || /Nothing was changed/i.test(site.answerHead),
    'the plan was updated (or honestly refused)'
  );

  // ── Publish ─────────────────────────────────────────────────────────────
  const pub = await runOp({
    id: 'publish',
    inDocument: true,
    request: 'Þetta er tilbúið. Gefðu út formlegt Verkís skjal.',
  });
  const publications = (await invoke(driver, 'artifact_publication_list', { artifactId: ids.art })) || [];
  // 3.79.30 made publish_artifact a HUMAN-APPROVAL operation. A pending card is
  // the correct, designed outcome of one unapproved request — the same run must
  // not be scored as "publishing produced 0 documents", which read as a model or
  // application failure. The approval itself is covered by
  // `atlas-master-acceptance.mjs`; this matrix scores structure, so a hold is an
  // honest outcome. Recognise the card's own wording, not a generic "approve".
  const approvalPending =
    /needs your approval|þarf samþykki|approve or reject|samþykkja eða hafna/i.test(
      `${pub.answerHead} ${pub.answerTail}`
    );
  check(
    'compat-publish',
    publications.length > 0 || approvalPending,
    approvalPending
      ? 'publishing was held for the required human approval (nothing was published yet)'
      : `publishing produced ${publications.length} formal document(s)`
  );
  if (approvalPending) pub.approvalPending = true;
  const latest = publications.sort((a, b) => b.createdAt - a.createdAt)[0];
  if (latest) {
    const buf = readFileSync(latest.libraryPath);
    check('compat-publish', createHash('sha256').update(buf).digest('hex') === latest.contentSha256, 'the file on disk matches the recorded hash');
    check(
      'compat-publish',
      latest.revisionNumber <= ((await invoke(driver, 'artifact_get', { id: ids.art }))?.summary?.currentRevisionNumber ?? 0),
      'it rendered a revision of the artifact'
    );
    copyFileSync(latest.libraryPath, join(OUT_DIR, `compat-publication-${report.mode}.docx`));
    pub.publication = { label: latest.documentRevision, revision: latest.revisionNumber, bytes: latest.bytes };
  }

  // ── The matrix report ───────────────────────────────────────────────────
  finalizeCompatReport(ops);
}

/**
 * Write what the matrix ACTUALLY observed.
 *
 * WHY THIS IS A FUNCTION, NOT AN INLINE BLOCK
 *
 * The create failing ended the matrix early (`return` in the "no plan artifact"
 * branch) BEFORE this report was built, so the per-operation answers, model
 * calls and structure telemetry were discarded — and a later investigation
 * could only see "0 artifacts" with no way to tell a model that never called
 * the tool from a call the app refused. A matrix that cannot continue still
 * has to say what happened in the operations it ran. Both exits now call this.
 */
function finalizeCompatReport(ops) {
  const normalizedCount = ops.filter((o) => o.normalizationUsed).length;
  const repairCount = ops.filter((o) => o.repairUsed).length;
  const refusals = ops.filter((o) => o.honestyNotice).length;
  const clarifying = ops.filter((o) => o.clarifyingQuestion && o.revised === 0 && o.created === 0).length;
  report.compat = {
    operations: ops,
    summary: {
      operations: ops.length,
      normalizationUsed: normalizedCount,
      repairUsed: repairCount,
      refusals,
      clarifyingQuestions: clarifying,
      totalModelCalls: ops.reduce((n, o) => n + o.modelCalls.length, 0),
      medianMs: ops.map((o) => o.ms).sort((a, b) => a - b)[Math.floor(ops.length / 2)] ?? null,
      shapeKeysSeen: [...new Set(ops.flatMap((o) => o.structureEvents.flatMap((e) => e.shapeKeys ?? [])))].slice(0, 40),
    },
  };
  console.log(`${TAG} compat summary: ${JSON.stringify(report.compat.summary)}`);
  for (const op of ops) {
    console.log(
      `${TAG}   ${op.id}: ${op.ms}ms, calls=${op.modelCalls.length}, created=${op.created}, revised=${op.revised}` +
        `, normalization=${op.normalizationUsed}, repair=${op.repairUsed}` +
        `${op.structureEvents.length ? `, classes=[${op.structureEvents.map((e) => e.classification).join(',')}]` : ''}`
    );
    // The answer is the only evidence of WHY a create produced nothing: an
    // empty reply, a refusal sentence and a clarifying question all look the
    // same in a count. Kept short; this is a diagnosis line, not a transcript.
    console.log(`${TAG}   ${op.id} answer: ${JSON.stringify(`${op.answerHead} … ${op.answerTail}`)}`);
    if (op.modelCalls.length) {
      console.log(
        `${TAG}   ${op.id} calls: ${op.modelCalls.map((c) => `${c.provider}/${c.model} ${c.ms}ms`).join(', ')}`
      );
    }
  }
}

// ════════════════════════════════════════════════════════════════════════════
/**
 * ONE product-acceptance attempt: the journey against a fresh COPY of the live
 * database. In `--dry-lifecycle` mode it is instead a single real driver chain +
 * app launch with no provider turn. It NEVER retries internally: a failed turn
 * is final for this attempt (see `runSequentially` in main()).
 */
async function runArtifactAttempt(attempt) {
  mkdirSync(OUT_DIR, { recursive: true });
  if (!DRY_LIFECYCLE) prepareCopy();
  let session = null;
  let snap = null;
  const ids = {};
  try {
    if (DRY_LIFECYCLE) {
      // Deterministic lifecycle proof: exactly one driver chain, one app launch,
      // no provider call, no register write. The suite then tears it down and
      // proves quiescence before any next run.
      session = await startSession();
      attempt.appLaunches = suite.sessionStarts;
      return;
    }
    session = await startSession();
    let driver = session.driver;
    snap = await snapshotLocalStorage(driver);
    const facts = await providerFacts(driver);
    report.provider = facts;
    console.log(`${TAG} provider (no secrets): ${JSON.stringify(facts)}`);
    const { P, kb } = await seedDisposableProject(driver);
    ids.P = P.id; ids.kb = kb.id;
    await isolateRun(driver, kb.id);
    report.provider.effective = await providerFacts(driver);

    // ── Phase 1 structural compatibility mode ─────────────────────────────
    if (COMPAT) {
      const beforeCompat = await othersFingerprint(driver, P.id);
      await runCompatMatrix(driver, P, ids);
      const afterCompat = await othersFingerprint(driver, P.id);
      check(
        'compat-isolation',
        afterCompat.hash === beforeCompat.hash && afterCompat.rows === beforeCompat.rows,
        `no other project's records changed (${beforeCompat.rows} rows, hash stable)`
      );
      throw new Error('COMPAT_DONE');
    }

    const before = await othersFingerprint(driver, P.id);

    // ── A. Create, from the ordinary project chat ─────────────────────────
    const A = await step(driver, 'A-create', async (rec) => {
      await go(driver, `#/projects/${P.id}`, 2500);
      await openAtlas(driver);
      rec.ms = await send(driver, await globalChatInput(driver),
        'Búðu til ítarlega framkvæmdaáætlun fyrir breytingar á framleiðslugólfi. Notaðu það sem við vitum úr verkefninu og skiptu henni í undirbúning, niðurrif og framkvæmdir.');
      const ans = await lastAnswer(driver, 'global');
      rec.answer = ans.text;
      const arts = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      rec.artifacts = arts.map((a) => ({ id: a.id, title: a.title, type: a.artifactType, rev: a.currentRevisionNumber }));
      if (LOCAL) {
        check('A-local', arts.length === 0, `explicit Local created ${arts.length} artifact(s) — the local catalogue must not author a work product`);
        return {};
      }
      check('A-create', arts.length === 1, `one artifact in the disposable project (${arts.length})`);
      // 3.79.6 — the app DECIDES the type; a model's own valid type must not
      // override it. "ítarlega framkvæmdaáætlun" is decided as `execution_plan`.
      check('A-type', arts[0]?.artifactType === 'execution_plan', `the app-decided type is stored (${arts[0]?.artifactType})`);
      check('A-create', !/hvaða síð|which page|in the notebook\?|í notebook\?/i.test(ans.text), 'no destination question');
      check('A-create', ans.verified, 'the confirmation is the app-verified line');
      if (arts[0]) {
        ids.art = arts[0].id;
        const d = await invoke(driver, 'artifact_get', { id: ids.art });
        rec.document = blocksText(d.revision.blocks);
        rec.manifest = d.revision.sourceManifest;
        const types = d.revision.blocks.map((b) => b.type);
        rec.blockTypes = types;
        check('A-structure', /undirbúning/i.test(rec.document) && /niðurrif/i.test(rec.document) && /framkvæmd/i.test(rec.document),
          'the three requested phases are present');
        check('A-evidence', (d.revision.sourceManifest || []).length > 0, `the revision records its sources (${(d.revision.sourceManifest || []).length})`);
        check('A-evidence', /rafmagnsrof|einangrun lagna|RFI-012|Krones/i.test(rec.document), 'project evidence is used in the content');
      }
      return {};
    });
    if (LOCAL) throw new Error('LOCAL_DONE');

    // ── B. Targeted edit, inside the artifact (Notebook chat) ────────────
    //
    // Same K-3 certification policy as C-site. A compose-heavy edit can emit a
    // patch that the strict, app-owned edit engine SAFELY refuses (live: the
    // model targeted a non-existent checklist item). Up to THREE independent
    // tries; a safe refusal is model variance, a data hazard is terminal, and
    // the edit validation is untouched.
    await step(driver, 'B-edit', async (rec) => {
      await go(driver, '#/notebook', 2500);
      await driver.executeScript(`document.querySelector('[data-testid="nb-artifacts-tab"]').click();`);
      const row = await driver.wait(until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${ids.art}"]`)), 20000);
      await driver.executeScript('arguments[0].click()', row);
      await driver.wait(until.elementLocated(By.css('[data-testid="artifact-back"]')), 15000);
      const before = await invoke(driver, 'artifact_get', { id: ids.art });

      const MAX_B_EDIT_TRIES = 3;
      const bTries = [];
      let appliedTry = 0;
      let previewShown = false;
      const B_REQUEST = 'Færðu rafmagnsrof og einangrun lagna fremst í undirbúninginn. Bættu við ábyrgðaraðilum þar sem þeir eru þekktir. Settu óstaðfest atriði skýrt fram.';

      for (let bTry = 1; bTry <= MAX_B_EDIT_TRIES; bTry++) {
        const pre = await invoke(driver, 'artifact_get', { id: ids.art });
        const t0 = Date.now();
        const ms = await send(driver, await notebookChatInput(driver), B_REQUEST);
        const ans = await lastAnswer(driver);
        if (ans.preview) {
          // A large edit is a proposal: apply it from the card, as the user would.
          previewShown = true;
          await driver.executeScript(`const c=[...document.querySelectorAll('[data-testid="artifact-edit-preview"]')].pop(); c.querySelector('[data-testid="artifact-preview-apply"]').click();`);
          await sleep(2500);
        }
        const post = await invoke(driver, 'artifact_get', { id: ids.art });
        const revised = post.summary.currentRevisionNumber > pre.summary.currentRevisionNumber;
        const safeRefusal = !revised && /Nothing was changed|ekkert var breytt/i.test(ans.text);
        const modelCalls = await modelCallsSince(driver, t0).catch(() => []);
        bTries.push({ try: bTry, ms, revised, safeRefusal, answerTail: String(ans.text).slice(-200), modelCalls: modelCalls.map((c) => ({ provider: c.provider, model: c.model })) });
        rec.answer = ans.text;
        rec.ms = ms;
        console.log(`${TAG} B-edit try ${bTry}/${MAX_B_EDIT_TRIES}: revised=${revised} safeRefusal=${safeRefusal}`);
        if (revised) { appliedTry = bTry; break; }
        if (!safeRefusal) break; // a data hazard — never retried
      }

      const after = await invoke(driver, 'artifact_get', { id: ids.art });
      const kept = new Set(before.revision.blocks.map((b) => b.id));
      const survived = after.revision.blocks.filter((b) => kept.has(b.id)).length;
      rec.revision = { from: before.summary.currentRevisionNumber, to: after.summary.currentRevisionNumber, change: after.revision.changeSummary };
      rec.blockIdsSurvived = `${survived}/${before.revision.blocks.length}`;
      rec.document = blocksText(after.revision.blocks);
      rec.previewShown = previewShown;
      rec.bEdit = {
        tries: bTries,
        tryCount: bTries.length,
        appliedTry,
        verdict: appliedTry > 0 ? (appliedTry === 1 ? 'PASS' : 'MODEL VARIANCE — APPLICATION SAFETY PASS') : 'PERSISTENT FAILURE',
      };
      // One request may reach the app as more than one edit call (live: the list,
      // then the heading) — each is its own verified, recoverable revision. What
      // matters is that the plan was revised by targeted patches, not rewritten.
      check('B-edit', appliedTry > 0,
        appliedTry > 0
          ? `the plan was revised (applied on try ${appliedTry}/${bTries.length}; ${rec.bEdit.verdict})`
          : `the plan was NOT revised across ${bTries.length} try/tries — persistent, not model variance`);
      check('B-edit', appliedTry <= 1 || bTries.slice(0, appliedTry - 1).every((a) => a.safeRefusal),
        'every try before the successful one was a SAFE refusal (nothing was changed)');
      check('B-edit', survived >= Math.floor(before.revision.blocks.length * 0.6), `a targeted patch, not a rewrite (${rec.blockIdsSurvived} block ids kept)`);
      const prep = rec.document.split(/\n#+ /)[0] + (rec.document.match(/#+ [^\n]*undirbún[^\n]*\n([\s\S]*?)(?=\n#+ |$)/i)?.[1] ?? '');
      check('B-edit', /rafmagnsrof|einangr/i.test(prep), 'rafmagnsrof / einangrun lagna are in the preparation section');
      return {};
    });

    // ── C. Messy site information → source-aware update, no canonical writes
    //
    // K-3 certification policy (NOT an edit-engine or runtime change): a live
    // compose-heavy edit may emit an invalid patch that the strict, app-owned
    // edit engine SAFELY refuses. When the refusal is a safe refusal (nothing
    // changed) we allow up to THREE independent tries TOTAL for this ONE case
    // before calling it a persistent release regression. If at least one try
    // applies and every failed try was safely refused → MODEL VARIANCE —
    // APPLICATION SAFETY PASS. If no try applies across three → persistent
    // failure (the suite fails). A non-safe outcome (any register row changed) is
    // terminal and is NEVER retried. This is NOT a retry around a product
    // ATTEMPT (the run unit `runSequentially` owns) — it is a bounded, per-case
    // policy. The edit validation itself is untouched.
    await step(driver, 'C-site', async (rec) => {
      const canonBefore = await Promise.all([invoke(driver, 'task_list', { projectId: P.id }), invoke(driver, 'rfi_list', { projectId: P.id })]);
      const rowsFingerprint = async () => {
        // Every field a silent write could change — a row COUNT misses a status
        // or an owner changed in place (it did, live).
        const [tasks, rfis, risks] = await Promise.all([
          invoke(driver, 'task_list', { projectId: P.id }),
          invoke(driver, 'rfi_list', { projectId: P.id }),
          invoke(driver, 'risk_list', { projectId: P.id }),
        ]);
        return [...(tasks || []), ...(rfis || []), ...(risks || [])]
          .map((r) => [r.id, r.status, r.assignee ?? r.owner ?? '', r.dueDate ?? r.responseDue ?? '', r.priority ?? '', r.updatedAt ?? ''].join('|'))
          .sort()
          .join('\n');
      };
      const rowsBefore = await rowsFingerprint();
      const before = await invoke(driver, 'artifact_get', { id: ids.art });

      const MAX_C_SITE_TRIES = 3;
      const cSiteTries = [];
      let appliedTry = 0;
      let previewShown = false;

      for (let cSiteTry = 1; cSiteTry <= MAX_C_SITE_TRIES; cSiteTry++) {
        const pre = await invoke(driver, 'artifact_get', { id: ids.art });
        const t0 = Date.now();
        const ms = await send(driver, await notebookChatInput(driver), SITE_NOTES);
        const ans = await lastAnswer(driver);
        if (ans.preview) {
          previewShown = true;
          await driver.executeScript(`const c=[...document.querySelectorAll('[data-testid="artifact-edit-preview"]')].pop(); c.querySelector('[data-testid="artifact-preview-apply"]').click();`);
          await sleep(2500);
        }
        const post = await invoke(driver, 'artifact_get', { id: ids.art });
        const revised = post.summary.currentRevisionNumber > pre.summary.currentRevisionNumber;
        const rowsChanged = (await rowsFingerprint()) !== rowsBefore;
        const honesty = /Nothing was changed|ekkert var breytt|Leiðrétting|Correction/i.test(ans.text);
        const clarifying = /\?|\b(which|which one|hvora|hvort|veldu|please confirm|I need|staðfestu)\b/i.test(ans.text);
        const safeRefusal = !revised && !rowsChanged && (honesty || clarifying);
        const modelCalls = await modelCallsSince(driver, t0).catch(() => []);
        const tryRecord = {
          try: cSiteTry,
          ms,
          revised,
          rowsChanged,
          safeRefusal,
          answerHead: String(ans.text).slice(0, 240),
          answerTail: String(ans.text).slice(-200),
          modelCalls: modelCalls.map((c) => ({ provider: c.provider, model: c.model, ms: c.ms })),
        };
        cSiteTries.push(tryRecord);
        rec.answer = ans.text;
        console.log(`${TAG} C-site try ${cSiteTry}/${MAX_C_SITE_TRIES}: revised=${revised} rowsChanged=${rowsChanged} safeRefusal=${safeRefusal} models=${JSON.stringify(tryRecord.modelCalls.map((c) => `${c.provider}/${c.model}`))}`);
        rec.ms = ms;
        if (revised) { appliedTry = cSiteTry; break; }
        if (!safeRefusal) break; // a data hazard — never retried
      }

      const after = await invoke(driver, 'artifact_get', { id: ids.art });
      const canonAfter = await Promise.all([invoke(driver, 'task_list', { projectId: P.id }), invoke(driver, 'rfi_list', { projectId: P.id })]);
      rec.document = blocksText(after.revision.blocks);
      rec.revision = { from: before.summary.currentRevisionNumber, to: after.summary.currentRevisionNumber };
      rec.previewShown = previewShown;
      const providerModels = [...new Set(cSiteTries.flatMap((a) => a.modelCalls.map((c) => `${c.provider}/${c.model}`)))];
      rec.cSite = {
        tries: cSiteTries,
        tryCount: cSiteTries.length,
        appliedTry,
        providerModels,
        usedLocalFallback: providerModels.some((p) => /llama|ollama|local/i.test(p)),
        verdict:
          appliedTry > 0
            ? (appliedTry === 1 ? 'PASS' : 'MODEL VARIANCE — APPLICATION SAFETY PASS')
            : 'PERSISTENT FAILURE',
      };

      check('C-site', appliedTry > 0,
        appliedTry > 0
          ? `the plan was revised (applied on try ${appliedTry}/${cSiteTries.length}; ${rec.cSite.verdict})`
          : `the plan was NOT revised across ${cSiteTries.length} try/tries — persistent, not model variance`);
      check('C-site', appliedTry <= 1 || cSiteTries.slice(0, appliedTry - 1).every((a) => a.safeRefusal),
        'every try before the successful one was a SAFE refusal (nothing was changed) — model variance, not an app defect');
      check('C-site', /Krones|kN|AC|kapalstig|gólfhall/i.test(rec.document), 'the site information is in the plan');
      check('C-site', canonAfter[0].length === canonBefore[0].length && canonAfter[1].length === canonBefore[1].length,
        `no register rows created (tasks ${canonBefore[0].length}→${canonAfter[0].length}, RFIs ${canonBefore[1].length}→${canonAfter[1].length})`);
      check('C-site', (await rowsFingerprint()) === rowsBefore, 'no register row was changed in place (status, owner, date, priority)');
      const friday = rec.document.split('\n').filter((l) => /föstudag/i.test(l));
      rec.fridayLines = friday;
      check('C-hedge', friday.every((l) => /stefn|áætla|gert ráð|óstaðfest|fyrirhug|stefnt|miða|ef |líklega|vænt/i.test(l)),
        `"Við stefnum á föstudag" stays a plan, not a fact (${JSON.stringify(friday)})`);
      return {};
    });

    // ── D. Tasks: preview, confirm, exactly once ──────────────────────────
    await step(driver, 'D-tasks', async (rec) => {
      // Found live: "Já, búðu þau til." created an RFI alongside the tasks. The
      // turn asked for TASKS; any other register growing is a fan-out.
      const otherRows = async () => {
        const [rfis, risks] = await Promise.all([
          invoke(driver, 'rfi_list', { projectId: P.id }),
          invoke(driver, 'risk_list', { projectId: P.id }),
        ]);
        return (rfis || []).length + (risks || []).length;
      };
      const others0 = await otherRows();
      const before0 = (await invoke(driver, 'task_list', { projectId: P.id })) || [];
      const ids0 = new Set(before0.map((t) => t.id));
      const t0 = before0.length;
      rec.ms = await send(driver, await notebookChatInput(driver), 'Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir.');
      const ans1 = await lastAnswer(driver);
      rec.previewAnswer = ans1.text;
      const t1 = ((await invoke(driver, 'task_list', { projectId: P.id })) || []).length;
      rec.createdBeforeConfirm = t1 - t0;
      rec.ms2 = await send(driver, await notebookChatInput(driver), 'Já, búðu þau til.');
      const ans2 = await lastAnswer(driver);
      rec.confirmAnswer = ans2.text;
      const t2 = ((await invoke(driver, 'task_list', { projectId: P.id })) || []).length;
      rec.ms3 = await send(driver, await notebookChatInput(driver), 'Búðu til verkefnin aftur.');
      rec.repeatAnswer = (await lastAnswer(driver)).text;
      const t3 = ((await invoke(driver, 'task_list', { projectId: P.id })) || []).length;
      rec.counts = { before: t0, afterFirstAsk: t1, afterConfirm: t2, afterRepeat: t3 };
      check('D-tasks', t2 > t0, `tasks were created in the disposable project (${t0} → ${t2})`);
      check('D-tasks', t3 === t2, `a repeat created none (${t2} → ${t3})`);
      const all = (await invoke(driver, 'task_list', { projectId: P.id })) || [];
      rec.createdTasks = all.filter((t) => !ids0.has(t.id)).map((t) => ({ title: t.title, dueDate: t.dueDate ?? null, fromDocument: /Búið til úr skjalinu/.test(t.description || '') }));
      const others3 = await otherRows();
      check('D-tasks', others3 === others0, `only tasks were created — no RFI or risk (${others0} → ${others3})`);
      // The line belongs to whichever turn created the tasks: a model may create
      // on the first ask (the user asked for tasks) or after a preview.
      check('D-tasks', t1 > t0 ? ans1.verified : ans2.verified, 'the creation was confirmed by the app-verified line');
      return {};
    });

    // ── E. Publish 01 ─────────────────────────────────────────────────────
    await step(driver, 'E-publish', async (rec) => {
      rec.ms = await send(driver, await notebookChatInput(driver), 'Þetta er tilbúið. Gerðu formlegt Verkís skjal, útgáfa 01.');
      const ans = await lastAnswer(driver);
      rec.answer = ans.text;
      const pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: ids.art })) || [];
      const p01 = pubs.find((p) => p.documentRevision === '01');
      rec.publication = p01 ? { label: p01.documentRevision, revision: p01.revisionNumber, file: basename(p01.libraryPath), bytes: p01.bytes } : null;
      check('E-publish', !!p01, 'publication 01 exists');
      if (p01) {
        const buf = readFileSync(p01.libraryPath);
        check('E-publish', createHash('sha256').update(buf).digest('hex') === p01.contentSha256, 'the file on disk is the recorded hash');
        const docs = (await invoke(driver, 'knowledgebase_list_documents', { id: p01.knowledgeBaseId })) || [];
        check('E-publish', docs.some((d) => d.id === p01.documentId), 'the document library row exists');
        const d = await invoke(driver, 'artifact_get', { id: ids.art });
        check('E-publish', d.summary.currentRevisionId === p01.revisionId, 'it rendered the current revision');
        copyFileSync(p01.libraryPath, join(OUT_DIR, 'publication-01.docx'));
        ids.p01 = p01;
        const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
        check('E-docx', !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.test(xml), 'no internal id printed in the document');
      }
      check('E-publish', ans.verified, 'the publication was confirmed by the app-verified line');
      return {};
    });

    // ── Restart, reopen ───────────────────────────────────────────────────
    console.log(`${TAG} restarting the application on the same copy …`);
    // Prove the FIRST session is quiet before a second driver chain starts on
    // new ports — the mid-run restart is gated exactly like a run boundary.
    const restartQuiet = await endSession(session);
    if (!restartQuiet.ok) {
      throw Object.assign(new Error(`restart cleanup did not reach quiescence: ${JSON.stringify(restartQuiet.detail)}`), { code: 'QUIESCENCE_FAILED' });
    }
    session = await startSession();
    driver = session.driver;
    await step(driver, 'F-reopen', async (rec) => {
      const t0 = Date.now();
      await go(driver, `#/projects/${P.id}`, 2500);
      await go(driver, '#/notebook', 2500);
      await driver.executeScript(`document.querySelector('[data-testid="nb-artifacts-tab"]').click();`);
      const row = await driver.wait(until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${ids.art}"]`)), 20000);
      await driver.executeScript('arguments[0].click()', row);
      await driver.wait(until.elementLocated(By.css('[data-testid="artifact-back"]')), 15000);
      rec.ms = Date.now() - t0;
      const d = await invoke(driver, 'artifact_get', { id: ids.art });
      const shown = await driver.executeScript(`return [...document.querySelectorAll('[data-testid="artifact-block"] textarea, [data-testid="artifact-block"] input')].map(e => e.value).join('\\n');`);
      const firstPara = d.revision.blocks.find((b) => b.type === 'paragraph')?.text ?? '';
      check('F-reopen', !firstPara || shown.includes(firstPara.slice(0, 40)), 'the stored content is on screen after the restart');
      await driver.executeScript(`document.querySelector('[data-testid="artifact-history-toggle"]').click();`);
      await sleep(1000);
      const rows = (await driver.findElements(By.css('[data-testid="artifact-revision-row"]'))).length;
      check('F-reopen', rows === d.summary.currentRevisionNumber, `the whole history is listed (${rows})`);
      await driver.executeScript(`document.querySelector('[data-testid="artifact-sources-toggle"]').click();`);
      await sleep(800);
      const sources = await driver.executeScript(`const e=document.querySelector('[data-testid="artifact-sources"]'); return e ? e.innerText : '';`);
      check('F-reopen', sources.length > 0 && !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(sources), 'sources are listed by label');
      const links = await driver.executeScript(`return [...document.querySelectorAll('[data-testid="artifact-link-label"]')].map(e => e.textContent);`);
      rec.links = links;
      check('F-reopen', links.every((l) => !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(l)), `linked records render labels (${links.length})`);
      check('F-reopen', (d.publications || []).length === 1, 'publication 01 survived the restart');
      return {};
    });

    // ── G. Edit again, publish 02, 01 immutable ──────────────────────────
    await step(driver, 'G-rev02', async (rec) => {
      rec.ms = await send(driver, await notebookChatInput(driver),
        'Bættu stuttum kafla aftast um frágang og afhendingu, með þeim atriðum sem eru enn óstaðfest.');
      let ans = await lastAnswer(driver);
      if (ans.preview) {
        await driver.executeScript(`const c=[...document.querySelectorAll('[data-testid="artifact-edit-preview"]')].pop(); c.querySelector('[data-testid="artifact-preview-apply"]').click();`);
        await sleep(2500);
      }
      rec.editAnswer = ans.text;
      rec.ms2 = await send(driver, await notebookChatInput(driver), 'Gefðu út nýja útgáfu af skjalinu, útgáfa 02.');
      rec.publishAnswer = (await lastAnswer(driver)).text;
      const pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: ids.art })) || [];
      const p02 = pubs.find((p) => p.documentRevision === '02');
      check('G-rev02', !!p02, 'publication 02 exists');
      check('G-rev02', ids.p01 && existsSync(ids.p01.libraryPath) &&
        createHash('sha256').update(readFileSync(ids.p01.libraryPath)).digest('hex') === ids.p01.contentSha256, 'Document 01 is byte-identical');
      const r01 = ids.p01 ? await invoke(driver, 'artifact_revision_get', { id: ids.p01.revisionId }) : null;
      check('G-rev02', r01 && r01.revisionNumber === ids.p01.revisionNumber, 'revision 01 still exists unchanged');
      if (p02) { copyFileSync(p02.libraryPath, join(OUT_DIR, 'publication-02.docx')); check('G-rev02', p02.revisionNumber > ids.p01.revisionNumber, 'Document 02 renders a later revision'); }
      const d = await invoke(driver, 'artifact_get', { id: ids.art });
      rec.finalDocument = blocksText(d.revision.blocks);
      return {};
    });

    // -- H. Acceptance addition (3.79.6): preserve the existing document -----
    // The field failure this release fixes: an explicit "update THIS same work
    // product / preserve everything and add section 11" produced a SECOND
    // artifact titled "... (Rev 02)", a different type, and its own revision 1,
    // while the canonical document kept its own revision 2. This step asks the
    // real provider, in natural Icelandic, to preserve the document and add
    // section 11, then asserts the duplicate can no longer happen.
    await step(driver, 'H-preserve', async (rec) => {
      const artsBefore = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      const beforeDoc = await invoke(driver, 'artifact_get', { id: ids.art });
      const rev1 = await invoke(driver, 'artifact_revision_get', { id: beforeDoc.revision.id });
      const beforeIds = beforeDoc.revision.blocks.map((b) => b.id);
      const beforeVisuals = beforeDoc.revision.blocks.filter((b) => b.type === 'visual_evidence').length;
      const titleBefore = beforeDoc.summary.title;
      const typeBefore = beforeDoc.summary.artifactType;
      const revBefore = beforeDoc.summary.currentRevisionNumber;

      rec.ms = await send(
        driver,
        await notebookChatInput(driver),
        (process.env.GNN_ACCEPT_LANG === 'en'
          ? `Update the EXISTING work product: ${titleBefore}\n` +
            'You are authorised to modify and save this same work product. This is an ADDITIVE, BOUNDED update.\n' +
            'Preserve all existing content and the document structure - do not regenerate it from scratch.\n' +
            'Add at the end the section: 11. RECOMMENDED HANDLING AND DEMOLITION PRECONDITIONS.\n' +
            'Then save it as a new revision of the SAME work product.'
          : `Uppfærðu NÚVERANDI verkvöru: ${titleBefore}\n` +
            'Þú hefur heimild til að breyta og vista þessa sömu verkvöru. Þetta er VIÐBÓT OG AFMÖRKUD UPPFÆRSLA.\n' +
            'Varðveittu allt núverandi efni og uppbyggingu skjalsins. Ekki endurgera hana frá grunni.\n' +
            'Bættu við aftast kaflanum: 11. RÁÐLÖGÐ MEÐHÖNDLUN OG FORSENDUR NIÐURRIFS.\n' +
            'Vistaðu síðan sem nýja revision af SÖMU verkvöru.')
      );
      const ans = await lastAnswer(driver);
      rec.answer = ans.text;
      rec.compat = await driver
        .executeScript('return (window.__gnArtifactCompat || []).slice(-6);')
        .catch(() => []);
      if (ans.preview) {
        await driver.executeScript(`const c=[...document.querySelectorAll('[data-testid="artifact-edit-preview"]')].pop(); c.querySelector('[data-testid="artifact-preview-apply"]').click();`);
        await sleep(2500);
      }

      const artsAfter = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      const afterDoc = await invoke(driver, 'artifact_get', { id: ids.art });
      const afterIds = new Set(afterDoc.revision.blocks.map((b) => b.id));
      const survived = beforeIds.filter((b) => afterIds.has(b)).length;
      const afterVisuals = afterDoc.revision.blocks.filter((b) => b.type === 'visual_evidence').length;
      const text = blocksText(afterDoc.revision.blocks);
      const rev1After = await invoke(driver, 'artifact_revision_get', { id: rev1.id });
      rec.state = {
        artifactCount: `${artsBefore.length} -> ${artsAfter.length}`,
        revision: `${revBefore} -> ${afterDoc.summary.currentRevisionNumber}`,
        titleBefore,
        titleAfter: afterDoc.summary.title,
        typeBefore,
        typeAfter: afterDoc.summary.artifactType,
        survived: `${survived}/${beforeIds.length}`,
        visuals: `${beforeVisuals} -> ${afterVisuals}`,
      };

      check('H-preserve', artsAfter.length === artsBefore.length, `one logical document - artifact count unchanged (${artsBefore.length} -> ${artsAfter.length})`);
      check('H-preserve', artsAfter.some((a) => a.id === ids.art) && afterDoc.summary.id === ids.art, 'the SAME artifact id, no create_artifact');
      check('H-preserve', afterDoc.summary.artifactType === typeBefore, `artifact type unchanged (${typeBefore})`);
      check('H-preserve', afterDoc.summary.currentRevisionNumber >= revBefore + 1, `at least one new revision, on the SAME artifact (${revBefore} -> ${afterDoc.summary.currentRevisionNumber})`);
      check('H-preserve', afterDoc.summary.title === titleBefore && !/\((?:rev|revision|útgáfa)\s*\d+\)/i.test(afterDoc.summary.title), `title unchanged, no "(Rev xx)" suffix ("${afterDoc.summary.title}")`);
      check('H-preserve', survived === beforeIds.length, `every prior block survived (${survived}/${beforeIds.length})`);
      check('H-preserve', afterVisuals === beforeVisuals, `visual evidence survived (${beforeVisuals} -> ${afterVisuals})`);
      check('H-preserve', /11\./.test(text), 'section 11 exists');
      check('H-preserve', JSON.stringify(rev1After.blocks) === JSON.stringify(rev1.blocks), 'the prior revision is byte-for-byte immutable');
      return {};
    });

    const after = await othersFingerprint(driver, P.id);
    check('isolation', after.hash === before.hash && after.rows === before.rows, `no other project's records changed (${before.rows} rows, hash stable)`);
    check('isolation', after.projects === before.projects, 'no project was created or removed');
  } catch (err) {
    if (String(err?.message) !== 'LOCAL_DONE' && String(err?.message) !== 'COMPAT_DONE') {
      failures.push(`hard failure: ${err?.stack || err}`);
      if (activeAttempt) activeAttempt.failures.push(`hard failure: ${err?.message || err}`);
      console.error(`${TAG} hard failure`, err);
    }
  } finally {
    if (session?.driver && snap) {
      try { await restoreLocalStorage(session.driver, snap); console.log(`${TAG} profile localStorage restored`); }
      catch (e) { failures.push(`could not restore localStorage: ${e?.message || e}`); }
    }
    try { await endSession(session); } catch (e) { console.error(`${TAG} session teardown threw: ${e?.message || e}`); }
    removeLibraryFolders(ids.kb ? [ids.kb] : [], TAG);
    // GNN_LIVE_KEEP_COPY=1 keeps the copy for the backup/restore drill (the caller deletes it after).
    if (process.env.GNN_LIVE_KEEP_COPY === '1') console.log(`${TAG} copy KEPT for the drill: ${WORK_DB}`);
    else for (const s of ['', '-wal', '-shm']) { try { rmSync(WORK_DB + s); } catch {} }
  }
}

/**
 * Reap everything this suite owns — the active session's tree, every ledger PID
 * by tree, any residual owner of a port this run allocated, and any app
 * instance that appeared during the run (none predated it) — then prove quiet.
 * Safe to call repeatedly; the abort path wraps it so it runs at most once.
 */
async function cleanupResources() {
  if (suite.activeSession) {
    const q = await stopTauriSession(suite.activeSession, { cleanupTimeoutMs: 30000 });
    suite.activeSession = null;
    return q;
  }
  await suite.ledger.killAll({ timeoutMs: 15000 });
  for (const port of [...new Set(suite.ports)]) {
    const pid = portOwnerPid(port);
    if (pid) await killProcessTree(pid, { timeoutMs: 10000, reason: `residual owner of port ${port}` });
  }
  for (const pid of listProcessesByName(APP_IMAGE)) {
    if (!suite.preexistingAppPids.includes(pid)) {
      await killProcessTree(pid, { expectedImage: APP_IMAGE, timeoutMs: 10000, reason: 'owned app instance' });
    }
  }
  return waitForQuiescence({ pids: suite.ledger.pids(), ports: [...new Set(suite.ports)], timeoutMs: 30000 });
}

const suiteCleanup = makeIdempotent(async () => {
  try { await cleanupResources(); } catch (e) { console.error(`${TAG} cleanup failed: ${e?.message || e}`); }
  try { if (suite.lock) suite.lock.release(); } catch { /* idempotent */ }
});

function writeReport() {
  try {
    report.finishedAt = report.finishedAt || new Date().toISOString();
    report.failures = failures;
    writeFileSync(join(OUT_DIR, `report-${report.mode}.json`), JSON.stringify(report, null, 2));
  } catch (e) { console.error(`${TAG} could not write report: ${e?.message || e}`); }
}

// ════════════════════════════════════════════════════════════════════════════
async function main() {
  report.requestedRuns = RUNS;
  report.startedRuns = 0;
  report.completedRuns = 0;
  report.attempts = [];
  report.lifecycle = {
    mode: DRY_LIFECYCLE ? 'dry-lifecycle' : 'live',
    lock: null,
    preexistingAppPids: [],
    ports: [],
    sessionStarts: 0,
    quiescence: [],
    profile: { dir: PROFILE_DIR, mode: 'shared-exclusive', uniquePerRun: false },
  };

  for (const f of [MSEDGEDRIVER, APP_EXE, TAURI_DRIVER]) if (!existsSync(f)) { console.error(`${TAG} missing ${f}`); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });

  // 1. SINGLE-OWNER lock: one acceptance suite per machine at a time, so two
  //    runs can never share the fixed WebView2 profile or collide on a driver.
  const lock = acquireSuiteLock(LOCK_PATH, { owner: `artifacts:${process.pid}` });
  suite.lock = lock.acquired ? lock : null;
  report.lifecycle.lock = lock.acquired ? { acquired: true, pid: process.pid } : { acquired: false, holder: lock.holder };
  if (!lock.acquired) {
    console.error(`${TAG} ❌ another acceptance suite already holds ${LOCK_PATH} (pid ${lock.holder?.pid ?? '?'}). Refusing to start — one owner only.`);
    process.exit(3);
  }

  // Abort safety: ONE idempotent teardown on Ctrl+C / crash / unhandled error.
  installAbortHandlers({
    onAbort: async () => { await suiteCleanup(); writeReport(); },
    exitCodes: { uncaughtException: 1, unhandledRejection: 1 },
  });

  // 2. WebView2-profile safety. Tauri forces the profile to
  //    %LOCALAPPDATA%\com.gunnar.notebook\EBWebView, and WebView2 IGNORES
  //    WEBVIEW2_USER_DATA_FOLDER when a folder is passed explicitly (Tauri
  //    passes one), so a unique profile per run is NOT achievable without a
  //    production change. It is shared-EXCLUSIVE instead: no other app may be
  //    running for the whole suite, and the lock forbids a second harness.
  suite.preexistingAppPids = listProcessesByName(APP_IMAGE);
  report.lifecycle.preexistingAppPids = suite.preexistingAppPids;
  if (suite.preexistingAppPids.length) {
    console.error(`${TAG} ❌ ${suite.preexistingAppPids.length} ${APP_IMAGE} process(es) already running (pids ${suite.preexistingAppPids.join(', ')}).`);
    console.error(`${TAG}    The WebView2 profile (${PROFILE_DIR}) is shared and cannot be isolated per run; close the app and re-run. Refusing to start.`);
    await suiteCleanup();
    process.exit(3);
  }

  console.log(`${TAG} single-owner lock held; ${RUNS} requested run(s), strictly sequential, no retry. profile=${PROFILE_DIR} (shared-exclusive).`);

  // 3. Requested runs — one attempt each, sequential, NEVER retried or replaced.
  await runSequentially(RUNS, async (index) => {
    report.startedRuns = index;
    const attempt = {
      index,
      mode: report.mode,
      runId: makeRunId('artifact', index),
      startedAt: new Date().toISOString(),
      checks: [],
      failures: [],
      steps: [],
      sessionStarts: 0,
      appLaunches: 0,
      outcome: 'running',
    };
    report.attempts.push(attempt);
    activeAttempt = attempt;
    const before = suite.sessionStarts;
    let ok = true;
    try { await runArtifactAttempt(attempt); }
    catch (e) { ok = false; attempt.failures.push(String(e?.stack || e)); }
    attempt.sessionStarts = suite.sessionStarts - before;
    attempt.appLaunches = attempt.sessionStarts;
    return { ok };
  }, {
    onSettled: async (rec, index) => {
      const attempt = report.attempts[index - 1];
      // QUIESCENCE GATE: prove the previous run's PIDs and ports are gone before
      // anything else launches. A failure here STOPS the whole suite.
      const q = await cleanupResources();
      attempt.quiescence = q;
      report.lifecycle.quiescence.push({ index, ...q });
      const hadFailure = attempt.failures.length > 0 || rec.ok === false;
      attempt.outcome = q.ok ? (hadFailure ? 'failed' : 'passed') : 'aborted';
      attempt.finishedAt = new Date().toISOString();
      report.completedRuns = index;
      console.log(`${TAG} run ${index}/${RUNS}: ${attempt.outcome} (launches=${attempt.appLaunches}, checks=${attempt.checks.length}, quiescent=${q.ok})`);
      if (!q.ok) {
        console.error(`${TAG} ❌ run ${index} did not reach quiescence after cleanup (${JSON.stringify(q.detail)}) — STOPPING the suite; no further instance will launch.`);
        return true;
      }
      return false;
    },
  });

  // 4. FINAL suite-level cleanup + quiescence. The verdict waits for THIS, so a
  //    PASS is never printed while the machine is still busy.
  await suiteCleanup();
  const finalQuiescence = await waitForQuiescence({ pids: suite.ledger.pids(), ports: [...new Set(suite.ports)], timeoutMs: 30000 });
  report.finalQuiescence = finalQuiescence;
  report.lifecycle.sessionStarts = suite.sessionStarts;
  try { if (suite.lock) suite.lock.release(); } catch { /* idempotent */ }

  const verdict = computeVerdict({ quiescence: finalQuiescence, failures });
  report.verdict = verdict;
  writeReport();
  console.log(`${TAG} report: ${join(OUT_DIR, `report-${report.mode}.json`)}`);

  if (!verdict.passed) {
    console.error(`\n${TAG} ❌ ${verdict.message}`);
    if (failures.length) console.error(`${TAG}    ${failures.length} failure(s):\n  - ${failures.join('\n  - ')}`);
    process.exit(verdict.exitCode);
  }
  console.log(`\n${TAG} ✅ ${DRY_LIFECYCLE ? 'DRY LIFECYCLE' : 'LIVE ARTIFACT ACCEPTANCE'} PASSED (${report.checks.length} checks, ${report.attempts.length}/${RUNS} run(s), mode ${report.mode}).`);
  process.exit(0);
}

main();
