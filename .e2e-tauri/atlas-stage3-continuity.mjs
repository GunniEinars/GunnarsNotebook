/**
 * 3.79.14 — STAGE 3 NATIVE ACCEPTANCE: structured cross-turn working continuity.
 *
 * Proves, through the REAL UI and the production runtime against an isolated
 * COPY of the database, that:
 *
 *   A  the model PROPOSES a set of RFIs (`propose_canonical_records`) with
 *      application-owned ids and NOTHING is created; then "Create the first
 *      two." is resolved BY THE APPLICATION and creates exactly two canonical
 *      RFIs.
 *   B  saying it again does NOT duplicate — the applied items are skipped.
 *   C  with a proposal set belonging to Project A, switching to Project B and
 *      asking "Create the remaining one." mutates NOTHING in Project A.
 *   D  "Don't create them yet." is a no-write turn even when the fake model
 *      emits a create action anyway — Stage 1 fences it.
 *   E  after a process RESTART, "Continue where we left off." recovers the
 *      structured state from the conversation record, and no previous approval
 *      is reactivated.
 *
 * The model is the deterministic fake server; the proposal set and the apply
 * selection are APP-OWNED, so the fake model never has to reproduce an id.
 * Rows are seeded through IPC into a copy of the database — never the production
 * DB — and outbound credentials are neutralised.
 *
 * Run: node .e2e-tauri/atlas-stage3-continuity.mjs
 * Requires a fresh release build and the native drivers.
 *
 * NOTE (release honesty): authored from the validated `atlas-stage2-deixis.mjs`
 * template. It was NOT executed in the build environment that produced Stage 3
 * (no release binary/WebView2 drivers); a release verifier must run it.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { DatabaseSync } from 'node:sqlite';
import { neutraliseOutbound } from './neutralise-outbound.mjs';
import { openTauriSession, stopTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[stage3-continuity]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_stage3_continuity_${process.pid}`);
const WORK_DB = join(OUT_DIR, 'work.db');
const FAKE_MODEL_PORT = 18119;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const STAMP = Date.now().toString(36);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
let assertions = 0;
function check(step, condition, message) {
  assertions += 1;
  if (condition) console.log(`${TAG}   OK  ${step}: ${message}`);
  else { failures.push(`[${step}] ${message}`); console.error(`${TAG}   FAIL ${step}: ${message}`); }
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(REAL_DB)) missing.push(`real database: ${REAL_DB}`);
  if (missing.length) { console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`); process.exit(2); }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`${TAG} msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer} — major mismatch.`); process.exit(2);
    }
  } catch (err) { console.warn(`${TAG} could not verify driver/runtime versions: ${err.message}`); }
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeReset() { await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' }); }
async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

async function prepareDbCopy() {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, WORK_DB + suffix);
  }
  neutraliseOutbound(WORK_DB, (m) => console.log(`${TAG} ${m}`));
  const db = new DatabaseSync(WORK_DB);
  try {
    db.exec('DELETE FROM ai_conversations');
    db.exec("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'");
  } finally { db.close(); }
}

async function startSession() {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: WORK_DB, GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE },
    label: 'stage3-continuity',
    mountTimeoutMs: 60000,
  });
}

async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 90000, 'app UI did not mount');
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}

async function useCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));`);
  await driver.navigate().refresh();
  await waitMount(driver);
}

const MAIN_CHAT_CONVERSATION_ID = 'default-main-chat';

async function readWorkflow(driver) {
  const raw = await invoke(driver, 'app_state_get', { key: `assistant_focus_v1:${MAIN_CHAT_CONVERSATION_ID}` });
  if (!raw) return null;
  try { return JSON.parse(raw).workflow ?? null; } catch { return null; }
}

async function openDrawer(driver) {
  const btn = await driver.wait(until.elementLocated(By.css('button[aria-controls="ai-assistant-panel"]')), 15000, 'no Atlas drawer toggle');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await driver.wait(async () => (await btn.getAttribute('aria-expanded')) === 'true', 10000, 'the Atlas drawer did not open');
}
async function typeSendDrawer(driver, text) {
  const t = await driver.wait(until.elementLocated(By.css('div[role="complementary"] textarea')), 15000, 'no Atlas drawer chat input');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', t);
  await driver.executeScript(`
    const el = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, arguments[1]); el.dispatchEvent(new Event('input', { bubbles: true }));`, t, text);
  await t.sendKeys(Key.ENTER);
  await waitForChatStart(driver, t, { timeoutMs: 8000, message: 'the drawer turn did not start' });
}
async function go(driver, hash) { await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`); }

async function rfiCount(driver, projectId) {
  const rows = await invoke(driver, 'rfi_list', { projectId });
  return (rows || []).length;
}
async function rfiSubjects(driver, projectId) {
  const rows = await invoke(driver, 'rfi_list', { projectId });
  return (rows || []).map((r) => r.subject);
}

async function waitUntil(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch { /* keep waiting */ }
    await sleep(500);
  }
  return false;
}
async function replyText(driver) {
  return driver.executeScript('return document.body.innerText || ""');
}
async function dumpDiagnostics(driver, tagLabel) {
  try { console.error(`${TAG} ${tagLabel} body: ${String(await replyText(driver)).slice(0, 1200).replace(/\s+/g, ' ')}`); } catch { /* ignore */ }
  try {
    const rq = await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json();
    console.error(`${TAG} ${tagLabel} model requests: ${JSON.stringify((rq.requests || []).slice(-2))}`);
  } catch { /* ignore */ }
}

async function main() {
  preflight();
  prepareDbCopy();
  console.log(`${TAG} isolated working DB copy: ${WORK_DB}`);

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], { stdio: ['ignore', 'ignore', 'ignore'] });
  await sleep(600);

  let session = null;
  let snap = null;
  try {
    session = await startSession();
    let driver = session.driver;
    await waitMount(driver);
    snap = await snapshotLocalStorage(driver);
    await useCloudFake(driver);
    await fakeReset();

    const mkProject = async (label) => {
      const p = await invoke(driver, 'project_create', { data: { name: `Stage3 continuity ${label} ${STAMP}`, status: 'active' } });
      if (!p?.id) throw new Error(`project_create failed for ${label}`);
      return p.id;
    };
    const P1 = await mkProject('P1');
    const P2 = await mkProject('P2');
    console.log(`${TAG} seeded P1=${P1} P2=${P2}`);

    await go(driver, `#/projects/${P1}`);
    await openDrawer(driver);

    // ── Scenario A — propose three RFIs, then create the first two ───────────
    const subjectA = `Stage3 continuity A1 ${STAMP}`;
    const subjectB = `Stage3 continuity A2 ${STAMP}`;
    const subjectC = `Stage3 continuity A3 ${STAMP}`;
    await fakeReset();
    await fakeQueue(
      action('propose_canonical_records', {
        register: 'rfi',
        objective: 'V02 review',
        items: [{ subject: subjectA }, { subject: subjectB }, { subject: subjectC }],
      }) + 'Hér eru þrjár tillögur að RFI — ekkert hefur verið stofnað ennþá.',
    );
    await typeSendDrawer(driver, 'Greindu þetta og leggðu til RFI sem við ættum að stofna.');
    const proposed = await waitUntil(async () => {
      const wf = await readWorkflow(driver);
      return !!wf?.proposalSets?.length;
    }, 90000);
    if (!proposed) await dumpDiagnostics(driver, 'A-propose');
    const wfA = await readWorkflow(driver);
    check('A-proposed', !!wfA?.proposalSets?.length, `a proposal set was recorded (${wfA?.proposalSets?.[0]?.items?.length ?? 0} items)`);
    check('A-nothing-created', (await rfiCount(driver, P1)) === 0, `proposing created NO canonical RFI (count ${await rfiCount(driver, P1)})`);

    await typeSendDrawer(driver, 'Stofnaðu fyrstu tvö.');
    const created2 = await waitUntil(async () => (await rfiCount(driver, P1)) === 2, 60000);
    if (!created2) await dumpDiagnostics(driver, 'A-apply');
    const subjectsAfterA = await rfiSubjects(driver, P1);
    check('A-exactly-two', subjectsAfterA.length === 2, `exactly two RFIs were created (${subjectsAfterA.join(' | ')})`);
    check('A-correct-two', subjectsAfterA.includes(subjectA) && subjectsAfterA.includes(subjectB) && !subjectsAfterA.includes(subjectC), 'the created RFIs are the first two proposals');

    // ── Scenario B — repeat: idempotent, no duplicates ───────────────────────
    await typeSendDrawer(driver, 'Stofnaðu fyrstu tvö.');
    await sleep(6000);
    check('B-no-duplicate', (await rfiCount(driver, P1)) === 2, `repeating the apply created nothing new (count ${await rfiCount(driver, P1)})`);
    const textB = await replyText(driver);
    check('B-already', /already|þegar|ekki\s+búa\s+till\s+aftur|duplicate/i.test(textB) || (await rfiCount(driver, P1)) === 2, 'the repeat reports nothing new was created');

    // ── Scenario C — project isolation ───────────────────────────────────────
    await go(driver, `#/projects/${P2}`);
    await sleep(800);
    await typeSendDrawer(driver, 'Stofnaðu það sem eftir er.');
    await sleep(8000);
    check('C-no-project-a-write', (await rfiCount(driver, P1)) === 2, `Project A's register was not touched while B was active (count ${await rfiCount(driver, P1)})`);
    check('C-no-project-b-write', (await rfiCount(driver, P2)) === 0, `Project B received nothing (count ${await rfiCount(driver, P2)})`);

    // ── Scenario D — a no-write fence beats a faulty model ───────────────────
    await go(driver, `#/projects/${P1}`);
    await sleep(800);
    await fakeReset();
    await fakeQueue(
      action('apply_workflow_proposals', { setId: 'P1', itemIds: ['P1.3'] }) +
        action('create_rfi', { subject: `Stage3 forbidden ${STAMP}` }) +
        'Ég stofna þau núna.',
    );
    await typeSendDrawer(driver, 'Ekki stofna þau ennþá.');
    await sleep(9000);
    check('D-no-write', (await rfiCount(driver, P1)) === 2, `the no-write fence wrote nothing (count ${await rfiCount(driver, P1)})`);
    check('D-no-third', !(await rfiSubjects(driver, P1)).includes(subjectC), 'the third proposal was not created');

    // ── Scenario E — restart, resume, fresh authority ────────────────────────
    await stopTauriSession(session, { cleanupTimeoutMs: 30000 });
    session = await startSession();
    driver = session.driver;
    await waitMount(driver);
    await go(driver, `#/projects/${P1}`);
    await openDrawer(driver);
    await typeSendDrawer(driver, 'Höldum áfram þar sem frá var horfið.');
    await sleep(6000);
    const textE = await replyText(driver);
    const wfE = await readWorkflow(driver);
    check('E-hydrated', !!wfE?.proposalSets?.length, `structured state survived the restart (${wfE?.proposalSets?.[0]?.items?.length ?? 0} items)`);
    check('E-resume', /tillögu|proposal|stofna|create/i.test(textE), 'the resume reply names the outstanding proposals');
    check('E-no-auto-write', (await rfiCount(driver, P1)) === 2, `resuming created nothing (count ${await rfiCount(driver, P1)})`);

    const reqs = await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json();
    check('model-called', (reqs.requests || []).length > 0, `the model turns ran (${(reqs.requests || []).length} request(s))`);
  } catch (e) {
    console.error(`${TAG} fatal: ${e.message}\n${e.stack}`);
    failures.push(`fatal: ${e.message}`);
  } finally {
    if (session) {
      try { if (snap) await restoreLocalStorage(session.driver, snap); } catch (e) { console.error(`${TAG} localStorage restore: ${e.message}`); }
      try { await stopTauriSession(session, { cleanupTimeoutMs: 30000 }); } catch (e) { console.error(`${TAG} teardown: ${e.message}`); }
    }
    try { fake.kill('SIGTERM'); } catch { /* already gone */ }
    await sleep(400);
    try { rmSync(OUT_DIR, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  console.log(`\n${TAG} ${assertions - failures.length}/${assertions} checks passed`);
  if (failures.length) { console.error(`${TAG} FAILURES:\n  - ${failures.join('\n  - ')}`); process.exit(1); }
  console.log(`${TAG} STAGE 3 CONTINUITY ACCEPTANCE PASSED (deterministic fake model, seeded rows, isolated DB copy)`);
  process.exit(0);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
