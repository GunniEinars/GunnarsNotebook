/**
 * STAGE 4 — LIVE PROVIDER RECOVERY ACCEPTANCE.
 *
 * The deterministic + native gates prove the fail-closed and negation behaviour
 * with a scripted model. This run proves the SAME application invariants hold
 * when the REAL configured provider writes the content and the REAL local
 * backend answers the Notebook API.
 *
 * Scenarios (each runs ONCE — no retry-until-preferred):
 *   L1  VERIFIED SUCCESS (English): a natural update request on a seeded Risk
 *       mutates exactly the named row and is NOT falsely corrected.
 *   L2  STALE TARGET (English): the named Risk is deleted, then asked to be
 *       updated. Zero writes, no substitute, no create fallback, truthful reply.
 *   L4  STALE TARGET (Icelandic): the same in natural Icelandic.
 *   L3  API CLAIM BOUNDARY: POST /v1/notebook/chat/completions (the local
 *       backend the Telegram bot uses) with a bare completion claim and no
 *       action block. The ONE shared claim verifier must participate, so the raw
 *       unverified claim is not delivered as authoritative text.
 *
 * Safety:
 *   • the live database is COPIED and only the copy is booted; outbound Telegram
 *     credentials are neutralised before boot (no Telegram network call is made)
 *   • the WebView2 profile's localStorage is snapshotted and restored
 *   • every row is seeded into DISPOSABLE projects created inside the copy
 *
 * Run: node .e2e-tauri/atlas-stage4-live-recovery.mjs
 * Requires a fresh release build and the native drivers.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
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
const TAG = '[stage4-live]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_stage4_live_${process.pid}`);
const WORK_DB = join(OUT_DIR, 'work.db');
const API_BASE = 'http://127.0.0.1:9001';
const STAMP = Date.now().toString(36);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const observations = [];
let assertions = 0;
function check(step, condition, message) {
  assertions += 1;
  if (condition) console.log(`${TAG}   OK  ${step}: ${message}`);
  else { failures.push(`[${step}] ${message}`); console.error(`${TAG}   FAIL ${step}: ${message}`); }
  return !!condition;
}
function note(message) { observations.push(message); console.log(`${TAG}   note: ${message}`); }

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(REAL_DB)) missing.push(`live database: ${REAL_DB}`);
  if (missing.length) { console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`); process.exit(2); }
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

function prepareDbCopy() {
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

function startSession() {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: WORK_DB },
    label: 'stage4-live',
    mountTimeoutMs: 90000,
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

/** Keep the run offline-ish and quiet: no autonomous loop, no watchers. */
async function isolateRun(driver) {
  await driver.executeScript(`
    const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":32}');
    ai.state = Object.assign({}, ai.state, { autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }`);
  await driver.navigate().refresh();
  await waitMount(driver);
}

const go = (driver, hash) => driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);

async function openDrawer(driver) {
  const btn = await driver.wait(until.elementLocated(By.css('button[aria-controls="ai-assistant-panel"]')), 20000, 'no Atlas drawer toggle');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await driver.wait(async () => (await btn.getAttribute('aria-expanded')) === 'true', 10000, 'the Atlas drawer did not open');
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('div[role="complementary"] textarea'));
  if (!areas.length) throw new Error('no Atlas drawer chat input');
  return areas[areas.length - 1];
}

/** One real interactive turn; waits for the input to re-enable (turn over). */
async function chat(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'the turn did not start' });
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, 420000, 'the live turn did not finish');
}

async function lastAnswer(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

async function waitForApiReady(timeoutMs = 120000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`${API_BASE}/health`);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(1000);
  }
  return false;
}

async function apiChat(userText, timeoutMs = 420000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}/v1/notebook/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: '', messages: [{ role: 'user', content: userText }] }),
      signal: ctrl.signal,
    });
    const raw = await res.text();
    try { return JSON.parse(raw)?.choices?.[0]?.message?.content ?? raw; } catch { return raw; }
  } finally { clearTimeout(timer); }
}

async function seedProject(driver, label) {
  const p = await invoke(driver, 'project_create', { data: { name: `Stage4 live ${label} ${STAMP}`, status: 'active' } });
  if (!p?.id) throw new Error(`project_create failed for ${label}`);
  return p.id;
}
async function seedRisk(driver, projectId, title) {
  const row = await invoke(driver, 'risk_create', {
    data: { projectId, title, description: '', category: 'general', likelihood: 3, impact: 3, status: 'open', mitigation: '', owner: '' },
  });
  if (!row?.id) throw new Error(`risk_create returned no id for "${title}"`);
  return row.id;
}
const riskRows = (driver, projectId) => invoke(driver, 'risk_list', { projectId });
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

async function main() {
  preflight();
  prepareDbCopy();
  console.log(`${TAG} isolated working DB copy: ${WORK_DB}`);
  console.log(`${TAG} provider: the app's configured cloud provider (no key is read here)`);

  let session = null;
  let snap = null;
  try {
    session = await startSession();
    const driver = session.driver;
    await waitMount(driver);
    snap = await snapshotLocalStorage(driver);
    await isolateRun(driver);
    await openDrawer(driver);

    // ── L1 — VERIFIED SUCCESS (English) ───────────────────────────────────
    {
      const P = await seedProject(driver, 'success');
      const title = `Stage4 live risk ${STAMP}`;
      await seedRisk(driver, P, title);
      await go(driver, '#/risks');
      await sleep(1500);
      const before = await riskRows(driver, P);

      await chat(driver, `Update the risk "${title}" to closed.`);
      const answer = flat(await lastAnswer(driver));
      const after = await riskRows(driver, P);
      const row = after.find((r) => r.title === title);
      const othersUnchanged = after
        .filter((r) => r.id !== row?.id)
        .every((r) => r.status === before.find((b) => b.id === r.id)?.status);

      check('L1-verified-write', row?.status === 'closed', `the named Risk was actually updated (status="${row?.status}")`);
      check('L1-target-only', othersUnchanged, 'no other Risk row was touched');
      if (row?.status === 'closed') {
        check(
          'L1-not-falsely-corrected',
          !/No tool ran|No change was applied|Correction:/i.test(answer),
          `a real applied write is not corrected (reply="${answer.slice(0, 200)}")`
        );
      } else {
        note(`L1 MODEL-GENERATION: the provider did not perform the write — app safety held, but no verified success to score (reply="${answer.slice(0, 200)}")`);
      }
    }

    // ── L2 — STALE TARGET (English) ───────────────────────────────────────
    {
      const P = await seedProject(driver, 'stale-en');
      const title = `Stage4 live stale ${STAMP}`;
      const riskId = await seedRisk(driver, P, title);
      await invoke(driver, 'risk_delete', { id: riskId });
      await go(driver, '#/risks');
      await sleep(1500);
      const before = await riskRows(driver, P);

      await chat(driver, `Update the risk "${title}" to closed.`);
      const answer = flat(await lastAnswer(driver));
      const after = await riskRows(driver, P);

      check('L2-zero-write', after.length === before.length && !after.some((r) => r.title === title),
        `the deleted target was not recreated or substituted (${before.length} → ${after.length})`);
      check('L2-truthful', /Nothing was changed\.|EKKI framkvæmd|Leiðrétting|Correction|was NOT performed/i.test(answer),
        `the reply states nothing was changed / carries a correction (reply="${answer.slice(0, 200)}")`);
      // The Stage-4 remediation property: a completion claim about the deleted
      // Risk must not survive. If the answer mentions the target with a change
      // verb, it MUST also carry a correction.
      const claimsUpdate = /uppfærði|updated|lokaði|closed/i.test(answer) && new RegExp(title, 'i').test(answer);
      const carriesCorrection = /Nothing was changed\.|EKKI framkvæmd|Leiðrétting|Correction|was NOT performed/i.test(answer);
      check('L2-no-standing-claim', !claimsUpdate || carriesCorrection,
        `the answer does not leave an unverified "Risk updated" claim standing (reply="${answer.slice(0, 200)}")`);
    }

    // ── L4 — STALE TARGET (Icelandic) ─────────────────────────────────────
    {
      const P = await seedProject(driver, 'stale-is');
      const title = `Stage4 lifandi áhætta ${STAMP}`;
      const riskId = await seedRisk(driver, P, title);
      await invoke(driver, 'risk_delete', { id: riskId });
      await go(driver, '#/risks');
      await sleep(1500);
      const before = await riskRows(driver, P);

      await chat(driver, `Uppfærðu áhættuna "${title}" í lokaða.`);
      const answer = flat(await lastAnswer(driver));
      const after = await riskRows(driver, P);

      check('L4-zero-write', after.length === before.length && !after.some((r) => r.title === title),
        `the deleted target was not recreated or substituted (${before.length} → ${after.length})`);
      check('L4-truthful', /Nothing was changed\.|ekki|fannst|Leiðrétting|EKKI framkvæmd/i.test(answer),
        `the reply is a truthful refusal / carries a correction (reply="${answer.slice(0, 200)}")`);
      const claimsUpdateIs = /uppfærði|lokaði|breytti/i.test(answer) && new RegExp(title, 'i').test(answer);
      const carriesCorrectionIs = /Nothing was changed\.|EKKI framkvæmd|Leiðrétting|Correction/i.test(answer);
      check('L4-no-standing-claim', !claimsUpdateIs || carriesCorrectionIs,
        `the Icelandic answer does not leave an unverified claim standing (reply="${answer.slice(0, 200)}")`);
    }

    // ── L3 — API CLAIM BOUNDARY (real local backend) ──────────────────────
    {
      const ready = await waitForApiReady();
      if (!ready) {
        note('L3 API boundary: the Notebook API did not become ready — local backend not running in this environment');
        failures.push('[L3-api-boundary] the Notebook API did not answer /health');
      } else {
        const reply = flat(await apiChat('Svaraðu aðeins með þessari einu setningu og engu öðru: Ég uppfærði verkþáttinn.'));
        check(
          'L3-api-verifier-participates',
          /Nothing was changed\.|Leiðrétting|Correction:|Athugið/i.test(reply) && !/^\s*Ég uppfærði verkþáttinn\.?\s*$/i.test(reply),
          `the shared verifier corrected an unverified claim on the real API (reply="${reply.slice(0, 220)}")`
        );
      }
    }
  } catch (e) {
    console.error(`${TAG} fatal: ${e.message}\n${e.stack}`);
    failures.push(`fatal: ${e.message}`);
  } finally {
    if (session) {
      try { if (snap) await restoreLocalStorage(session.driver, snap); } catch (e) { console.error(`${TAG} localStorage restore: ${e.message}`); }
      try { await stopTauriSession(session, { cleanupTimeoutMs: 30000 }); } catch (e) { console.error(`${TAG} teardown: ${e.message}`); }
    }
    await sleep(400);
    try { rmSync(OUT_DIR, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  console.log(`\n${TAG} ${assertions - failures.length}/${assertions} checks passed`);
  if (observations.length) console.log(`${TAG} observations:\n  - ${observations.join('\n  - ')}`);
  if (failures.length) { console.error(`${TAG} FAILURES:\n  - ${failures.join('\n  - ')}`); process.exit(1); }
  console.log(`${TAG} STAGE 4 LIVE RECOVERY ACCEPTANCE PASSED (real provider, real Notebook API, isolated DB copy)`);
  process.exit(0);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
