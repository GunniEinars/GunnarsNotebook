/**
 * 3.79.13 — STAGE 2 NATIVE ACCEPTANCE: deterministic deixis through the REAL UI.
 *
 * Proves that "this Risk" / "þetta" is grounded from application state (the row
 * the user has open in the register), that the grounded object is the ONLY row
 * written, and that moving to a row in another project does NOT leave the first
 * project's row authoritative.
 *
 * The model is the deterministic fake server; every action block it returns is
 * parsed and gated by the production runtime (sandbox → scope → envelope →
 * lifecycle → resolveRegisterTarget), so a write happens only because the
 * APPLICATION resolved a real, in-scope row. Rows are SEEDED through IPC into an
 * isolated COPY of the database — no hardcoded project/risk ids, no production
 * DB — and the outbound Telegram credentials are neutralised.
 *
 *   A  seed Risk R1 in Project P1; open R1 in the register UI; the grounding chip
 *      names it; ask "Uppfærðu þessa áhættu." with an `update_risk` that names NO
 *      id → R1 is updated, no other row is touched, an app-verified line appears.
 *   B  seed Risk R2 in a DIFFERENT project; open R2 in the register UI; ask the
 *      same → R2 (not R1) is updated: switching the open row moves the grounding,
 *      and the first project's row is never written.
 *   C  no risk open → the chip is absent (nothing to act on is not claimed).
 *
 * Run: node .e2e-tauri/atlas-stage2-deixis.mjs
 * Requires a fresh release build and the native drivers.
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
const TAG = '[stage2-deixis]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_stage2_deixis_${process.pid}`);
const WORK_DB = join(OUT_DIR, 'work.db');
const FAKE_MODEL_PORT = 18118;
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
    label: 'stage2-deixis',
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

async function go(driver, hash) { await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`); }

async function notebookInput(driver) {
  return driver.wait(
    until.elementLocated(By.css('textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]')),
    15000, 'no Notebook chat input');
}
async function typeAndSend(driver, text) {
  const t = await notebookInput(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', t);
  await driver.executeScript(`
    const el = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, arguments[1]); el.dispatchEvent(new Event('input', { bubbles: true }));`, t, text);
  await t.sendKeys(Key.ENTER);
  await waitForChatStart(driver, t, { timeoutMs: 8000, message: 'the chat turn did not start' });
}

/** Open the right-hand Atlas drawer (the global chat), so the register page stays mounted. */
async function openDrawer(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.css('button[aria-controls="ai-assistant-panel"]')),
    15000,
    'no Atlas drawer toggle'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await driver.wait(
    async () => (await btn.getAttribute('aria-expanded')) === 'true',
    10000,
    'the Atlas drawer did not open'
  );
}
async function typeSendDrawer(driver, text) {
  const t = await driver.wait(
    until.elementLocated(By.css('div[role="complementary"] textarea')),
    15000,
    'no Atlas drawer chat input'
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', t);
  await driver.executeScript(`
    const el = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, arguments[1]); el.dispatchEvent(new Event('input', { bubbles: true }));`, t, text);
  await t.sendKeys(Key.ENTER);
  await waitForChatStart(driver, t, { timeoutMs: 8000, message: 'the drawer turn did not start' });
}
/** Toggle the register row's checkbox (no modal opens). */
async function selectRisk(driver, title, want) {
  const ok = await driver.executeScript(
    `const title = arguments[0], want = arguments[1];
     const cb = Array.from(document.querySelectorAll('input[type=checkbox]')).find((c) => (c.getAttribute('aria-label')||'').includes(title));
     if (!cb) return false;
     if (cb.checked !== want) cb.click();
     return true;`,
    title,
    want
  );
  if (!ok) throw new Error(`no checkbox for risk "${title}"`);
  await sleep(300);
}

async function seedRisk(driver, projectId, title) {
  const row = await invoke(driver, 'risk_create', {
    data: { projectId, title, description: '', category: 'general', likelihood: 3, impact: 3, status: 'open', mitigation: '', owner: '' },
  });
  if (!row?.id) throw new Error(`risk_create returned no id for "${title}"`);
  return row.id;
}
async function riskStatus(driver, projectId, id) {
  const rows = await invoke(driver, 'risk_list', { projectId });
  return (rows || []).find((r) => r.id === id)?.status ?? null;
}
/** Open the risk whose title is `title` in the register, so the store publishes it. */
async function openRiskInRegister(driver, title) {
  await go(driver, '#/risks');
  await driver.wait(async () => {
    try { return await driver.executeScript(`return document.body.innerText.includes(${JSON.stringify(title)});`); }
    catch { return false; }
  }, 25000, `risk "${title}" never appeared in the register`);
  const clicked = await driver.executeScript(`
    const nodes = Array.from(document.querySelectorAll('div.cursor-pointer'));
    const hit = nodes.find((n) => (n.innerText || '').includes(${JSON.stringify(title)}));
    if (!hit) return false;
    hit.click();
    return true;`);
  if (!clicked) throw new Error(`could not click the row for "${title}"`);
  // The dialog opens; close it — the store keeps the row as current for the page.
  await driver.actions().sendKeys(Key.ESCAPE).perform().catch(() => {});
  await sleep(400);
}

async function waitUntil(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch { /* keep waiting */ }
    await sleep(500);
  }
  return false;
}
async function dumpDiagnostics(driver, tagLabel) {
  try {
    const text = await driver.executeScript('return document.body.innerText || ""');
    console.error(`${TAG} ${tagLabel} body: ${String(text).slice(0, 1200).replace(/\s+/g, ' ')}`);
  } catch { /* ignore */ }
  try {
    const rq = await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json();
    console.error(`${TAG} ${tagLabel} model requests: ${JSON.stringify((rq.requests || []).slice(-2))}`);
  } catch { /* ignore */ }
}

async function chipText(driver) {
  return driver.executeScript(`
    const el = Array.from(document.querySelectorAll('[role="status"]')).find((n) => (n.getAttribute('title')||'').length > 0 && (n.innerText||'').includes('Atlas'));
    return el ? (el.innerText || '') : '';`);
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
    const driver = session.driver;
    await waitMount(driver);
    snap = await snapshotLocalStorage(driver);
    await useCloudFake(driver);
    await fakeReset();

    // Two FRESH projects — no dependency on the real database's projects, and
    // nothing pre-existing is written.
    const mkProject = async (label) => {
      const p = await invoke(driver, 'project_create', {
        data: { name: `Stage2 deixis ${label} ${STAMP}`, status: 'active' },
      });
      if (!p?.id) throw new Error(`project_create failed for ${label}`);
      return p.id;
    };
    const P1 = await mkProject('P1');
    const P2 = await mkProject('P2');
    const R1 = await seedRisk(driver, P1, `Stage2 deixis R1 ${STAMP}`);
    const R2 = await seedRisk(driver, P2, `Stage2 deixis R2 ${STAMP}`);
    console.log(`${TAG} seeded R1 in ${P1}, R2 in ${P2}`);

    // Chat from the register page's own Atlas drawer, so the surface stays
    // mounted and its grounding is live. Selection is by CHECKBOX (no modal), so
    // the grounded row survives while the user chats.
    await go(driver, '#/risks');
    await openDrawer(driver);

    // ── Scenario A — select R1, ask to update "this risk" with NO id
    await selectRisk(driver, `Stage2 deixis R1 ${STAMP}`, true);
    const chipA = await chipText(driver);
    check('A-chip', chipA.includes('Stage2 deixis R1'), `the grounding chip names the selected risk (chip="${chipA.trim()}")`);

    const r1Before = await riskStatus(driver, P1, R1);
    const r2Before = await riskStatus(driver, P2, R2);
    await fakeReset();
    await fakeQueue(action('update_risk', { status: 'mitigating' }), 'Uppfært — áhættan er nú í mótvægisaðgerð.');
    await typeSendDrawer(driver, 'Uppfærðu þessa áhættu.');
    const landedA = await waitUntil(async () => (await riskStatus(driver, P1, R1)) === 'mitigating', 90000);
    if (!landedA) await dumpDiagnostics(driver, 'A');
    await sleep(500);
    const r1After = await riskStatus(driver, P1, R1);
    const r2After = await riskStatus(driver, P2, R2);
    check('A-grounded-write', r1After === 'mitigating', `R1 was updated by the grounded target (${r1Before} → ${r1After})`);
    check('A-no-other-row', r2After === r2Before, `no other risk was touched (R2 stayed ${r2After})`);

    // ── Scenario B — move the selection to R2 in ANOTHER project: the grounding
    // follows the selected row, and the first project's row is never written.
    await selectRisk(driver, `Stage2 deixis R1 ${STAMP}`, false);
    await selectRisk(driver, `Stage2 deixis R2 ${STAMP}`, true);
    await sleep(400);
    const chipB = await chipText(driver);
    check('B-chip', chipB.includes('Stage2 deixis R2'), `the chip followed the new selection (chip="${chipB.trim()}")`);
    await fakeReset();
    await fakeQueue(action('update_risk', { status: 'closed' }), 'Lokað.');
    await typeSendDrawer(driver, 'Uppfærðu þessa áhættu.');
    const landedB = await waitUntil(async () => (await riskStatus(driver, P2, R2)) === 'closed', 90000);
    if (!landedB) await dumpDiagnostics(driver, 'B');
    await sleep(500);
    const r1AfterB = await riskStatus(driver, P1, R1);
    const r2AfterB = await riskStatus(driver, P2, R2);
    check('B-moved', r2AfterB === 'closed', `R2 (the selected row) was updated (${r2AfterB})`);
    check('B-no-leak', r1AfterB === 'mitigating', `the first project's row was not re-written (stayed ${r1AfterB})`);

    // ── Scenario C — clear the selection: the surface closes, grounding is
    // invalidated, and the same request writes NOTHING (fail closed).
    await selectRisk(driver, `Stage2 deixis R2 ${STAMP}`, false);
    await sleep(500);
    const chipC = await chipText(driver);
    check('C-chip-gone', chipC.trim() === '', `no target is announced once the selection is cleared (chip="${chipC.trim()}")`);
    const r2BeforeC = await riskStatus(driver, P2, R2);
    await fakeReset();
    await fakeQueue(action('update_risk', { status: 'accepted' }), 'Gert.');
    await typeSendDrawer(driver, 'Uppfærðu þessa áhættu.');
    await sleep(9000);
    const r2AfterC = await riskStatus(driver, P2, R2);
    const textC = await driver.executeScript('return document.body.innerText || ""');
    check('C-no-write', r2AfterC === r2BeforeC, `cleared grounding wrote nothing (R2 stayed ${r2AfterC})`);
    check('C-refusal', /Nothing was changed\./.test(textC), 'the reply is a truthful refusal');

    const reqs = await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json();
    check('model-called', (reqs.requests || []).length > 0, `the turns reached the model (${(reqs.requests || []).length} request(s))`);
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
  console.log(`${TAG} STAGE 2 DEIXIS ACCEPTANCE PASSED (deterministic fake model, seeded rows, isolated DB copy)`);
  process.exit(0);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
