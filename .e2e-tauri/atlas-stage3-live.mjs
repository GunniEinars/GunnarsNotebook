/**
 * 3.79.14 — STAGE 3 LIVE-PROVIDER ACCEPTANCE: structured cross-turn working
 * continuity through the REAL model.
 *
 * The missing Stage-3 release gate. `atlas-stage3-continuity.mjs` proves the
 * plumbing with a deterministic fake model; this harness proves the SAME
 * sequence end to end with the user's CONFIGURED cloud provider (Gemini Direct,
 * `gemini-3.1-flash-lite`) answering through the application's normal credential
 * path — no fake server, no direct tool invocation, no bypass.
 *
 * The five Icelandic turns are the release brief's acceptance sequence:
 *   1. "Leggðu til þrjú RFI út frá þessum upplýsingum."  → 3 proposals, 0 created
 *   2. "Sýndu mér annað atriðið."                        → item #2 shown, 0 writes
 *   3. "Stofnaðu fyrstu tvö."                            → exactly 2 canonical RFIs
 *   4. "Stofnaðu fyrstu tvö aftur."                      → no duplicates
 *   5. "Hvað er eftir?"                                  → only #3 outstanding
 *
 * AUTHORITY EVIDENCE. The proposal set and its items carry APPLICATION-owned ids
 * (`P1`, `P1.1`); the model is asked for records, never for ids. The apply turn
 * is resolved by the APPLICATION from the user's own words (no model call), so
 * the model never needs a canonical id. The `appliedRef` on an item holds the
 * canonical id only AFTER the application created and read back the row.
 *
 * Run: node .e2e-tauri/atlas-stage3-live.mjs
 * Requires: a fresh release build, native drivers, and a configured Gemini key
 * in a COPY of the real database. The copy is discarded; the shared WebView2
 * profile's localStorage is snapshotted and restored.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { DatabaseSync } from 'node:sqlite';
import { neutraliseOutbound } from './neutralise-outbound.mjs';
import { openTauriSession, stopTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import {
  prepareGeminiDirectSession, evaluateGeminiDirectPreflight, evaluateQuietMode,
} from './lib/provider-preflight.mjs';

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[stage3-live]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_stage3_live_${process.pid}`);
const WORK_DB = join(OUT_DIR, 'work.db');
const STAMP = Date.now().toString(36);
const MAIN_CHAT_CONVERSATION_ID = 'default-main-chat';
const TURN_TIMEOUT_MS = 180000;

// Phase 23 — the English arm. The same five-turn journey in English (or the
// release brief's Icelandic sequence by default). The decisions are language-
// agnostic; this only swaps the words.
const LANG = (process.env.GNN_STAGE3_LANG || 'is').toLowerCase();
const PROMPTS = LANG === 'en'
  ? {
      propose: 'Suggest three RFIs from these findings.',
      showSecond: 'Show me the second one.',
      applyTwo: 'Create the first two.',
      applyTwoAgain: 'Create the first two again.',
      remaining: 'Show me what is left.',
    }
  : {
      propose: 'Leggðu til þrjú RFI út frá þessum upplýsingum.',
      showSecond: 'Sýndu mér annað atriðið.',
      applyTwo: 'Stofnaðu fyrstu tvö.',
      applyTwoAgain: 'Stofnaðu fyrstu tvö aftur.',
      remaining: 'Hvað er eftir?',
    };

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

async function startSession() {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: WORK_DB },
    label: 'stage3-live',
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

async function openDrawer(driver) {
  const btn = await driver.wait(until.elementLocated(By.css('button[aria-controls="ai-assistant-panel"]')), 15000, 'no Atlas drawer toggle');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await driver.wait(async () => (await btn.getAttribute('aria-expanded')) === 'true', 10000, 'the Atlas drawer did not open');
}
async function drawerInput(driver) {
  return driver.wait(until.elementLocated(By.css('div[role="complementary"] textarea')), 15000, 'no Atlas drawer chat input');
}
async function send(driver, text) {
  const t = await drawerInput(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', t);
  await driver.executeScript(`
    const el = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, arguments[1]); el.dispatchEvent(new Event('input', { bubbles: true }));`, t, text);
  await t.sendKeys(Key.ENTER);
  await waitForChatStart(driver, t, { timeoutMs: 10000, message: `turn did not start: ${text}` });
}
async function awaitTurnEnd(driver) {
  await sleep(1500);
  const t = await drawerInput(driver);
  await driver.wait(async () => (await t.getAttribute('disabled')) === null, TURN_TIMEOUT_MS, 'the turn did not finish');
  await sleep(600);
}
async function go(driver, hash) { await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`); }

async function readWorkflow(driver) {
  const raw = await invoke(driver, 'app_state_get', { key: `assistant_focus_v1:${MAIN_CHAT_CONVERSATION_ID}` });
  if (!raw) return null;
  try { return JSON.parse(raw).workflow ?? null; } catch { return null; }
}
async function rfiList(driver, projectId) { return (await invoke(driver, 'rfi_list', { projectId })) || []; }
async function modelCallsSince(driver, sinceMs) {
  const rows = (await invoke(driver, 'ai_performance_list', { hoursBack: 3 }).catch(() => [])) ?? [];
  return rows
    .filter((r) => Number(r.timestamp) >= sinceMs)
    .map((r) => ({ provider: String(r.provider ?? ''), model: String(r.model ?? ''), ms: Number(r.response_time_ms ?? 0), ok: !!r.success }));
}

async function waitUntil(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch { /* keep waiting */ }
    await sleep(750);
  }
  return false;
}
async function bodyText(driver) { return driver.executeScript('return document.body.innerText || ""'); }

async function main() {
  preflight();
  prepareDbCopy();
  console.log(`${TAG} isolated working DB copy: ${WORK_DB}`);

  let session = null;
  let snap = null;
  const result = { provider: null, workflowBefore: null, workflowAfter: null, modelCalls: [] };
  try {
    session = await startSession();
    const driver = session.driver;
    await waitMount(driver);
    snap = await snapshotLocalStorage(driver);

    // Force Gemini Direct + quiet mode, then prove the EFFECTIVE provider.
    const prep = await prepareGeminiDirectSession(driver, {});
    const verdict = evaluateGeminiDirectPreflight(prep);
    const quiet = evaluateQuietMode(prep);
    result.provider = verdict.evidence;
    check('preflight-provider', verdict.ok, `effective provider = ${verdict.evidence.effectiveProvider} (${(verdict.failures || []).join('; ') || 'ok'})`);
    check('preflight-quiet', quiet.ok, `background automation off (${(quiet.failures || []).join('; ') || 'ok'})`);

    const mkProject = async () => {
      const p = await invoke(driver, 'project_create', { data: { name: `Stage3 live ${STAMP}`, status: 'active' } });
      if (!p?.id) throw new Error('project_create failed');
      return p.id;
    };
    const P = await mkProject();
    console.log(`${TAG} seeded project ${P}`);
    await go(driver, `#/projects/${P}`);
    await openDrawer(driver);

    // ── TURN 1 — propose three RFIs (model-dependent) ────────────────────────
    const t1 = Date.now();
    await send(driver, PROMPTS.propose);
    const proposed = await waitUntil(async () => {
      const wf = await readWorkflow(driver);
      return !!wf?.proposalSets?.length && wf.proposalSets[0].items.length >= 2;
    }, TURN_TIMEOUT_MS);
    await awaitTurnEnd(driver);
    result.modelCalls = await modelCallsSince(driver, t1).catch(() => []);
    const wf1 = await readWorkflow(driver);
    result.workflowBefore = wf1;
    const set1 = wf1?.proposalSets?.[0];
    if (!proposed) console.error(`${TAG} TURN1 reply: ${String(await bodyText(driver)).slice(-1500).replace(/\s+/g, ' ')}`);
    check('T1-proposals', proposed, `the model produced a structured proposal set (${set1?.items?.length ?? 0} items)`);
    check('T1-app-ids', !!set1 && /^P\d+$/.test(set1.setId) && set1.items.every((i) => /^P\d+\.\d+$/.test(i.itemId)),
      `proposal ids are application-owned (${set1?.setId}: ${(set1?.items || []).map((i) => i.itemId).join(', ')})`);
    check('T1-zero-creates', (await rfiList(driver, P)).length === 0, `proposing created NO canonical RFI (count ${(await rfiList(driver, P)).length})`);
    check('T1-real-provider', result.modelCalls.length > 0, `the configured cloud model answered (${result.modelCalls.map((c) => `${c.provider}/${c.model}`).join(', ') || 'no call recorded'})`);

    // ── TURN 2 — show me the second one (deterministic, app-resolved) ────────
    await send(driver, PROMPTS.showSecond);
    await awaitTurnEnd(driver);
    const reply2 = await bodyText(driver);
    const item2Id = set1?.items?.[1]?.itemId;
    check('T2-showed-second', !!item2Id && reply2.includes(item2Id), `the reply names the second item (${item2Id})`);
    check('T2-zero-writes', (await rfiList(driver, P)).length === 0, `showing wrote nothing (count ${(await rfiList(driver, P)).length})`);

    // ── TURN 3 — create the first two ────────────────────────────────────────
    await send(driver, PROMPTS.applyTwo);
    const created = await waitUntil(async () => (await rfiList(driver, P)).length === 2, TURN_TIMEOUT_MS);
    await awaitTurnEnd(driver);
    const rfis3 = await rfiList(driver, P);
    if (!created) console.error(`${TAG} TURN3 reply: ${String(await bodyText(driver)).slice(-1500).replace(/\s+/g, ' ')}`);
    const wf3 = await readWorkflow(driver);
    const set3 = wf3?.proposalSets?.[0];
    check('T3-exactly-two', rfis3.length === 2, `exactly two canonical RFIs were created (count ${rfis3.length})`);
    check('T3-applied-refs', !!set3 && set3.items[0]?.state === 'applied' && set3.items[1]?.state === 'applied'
      && !!set3.items[0]?.appliedRef?.id && !!set3.items[1]?.appliedRef?.id,
      'items #1 and #2 carry an appliedRef only after a verified create');
    check('T3-third-open', !!set3 && set3.items[2]?.state !== 'applied', 'item #3 remains unapplied');
    const canonicalIds = rfis3.map((r) => r.id);
    check('T3-canonical-ids-distinct', canonicalIds.every((id) => !/^P\d+\.\d+$/.test(id)),
      'the created rows carry canonical ids, not proposal ids');
    check('T3-ref-matches-row', !!set3 && canonicalIds.includes(set3.items[0]?.appliedRef?.id) && canonicalIds.includes(set3.items[1]?.appliedRef?.id),
      'each appliedRef points at a real persisted row');

    // ── TURN 4 — create the first two again: idempotent ──────────────────────
    await send(driver, PROMPTS.applyTwoAgain);
    await awaitTurnEnd(driver);
    await sleep(1500);
    const rfis4 = await rfiList(driver, P);
    check('T4-no-duplicate', rfis4.length === 2, `repeating the apply created nothing new (count ${rfis4.length})`);

    // ── TURN 5 — what is left? ───────────────────────────────────────────────
    await send(driver, PROMPTS.remaining);
    await awaitTurnEnd(driver);
    const reply5 = await bodyText(driver);
    const wf5 = await readWorkflow(driver);
    result.workflowAfter = wf5;
    const set5 = wf5?.proposalSets?.[0];
    const open5 = (set5?.items || []).filter((i) => i.state !== 'applied');
    check('T5-only-third-open', open5.length === 1 && open5[0]?.itemId === set1?.items?.[2]?.itemId,
      `only proposal #3 remains outstanding (${open5.map((i) => i.itemId).join(', ') || 'none'})`);
    check('T5-reply-names-third', !!set1?.items?.[2]?.itemId && reply5.includes(set1.items[2].itemId),
      'the reply names the outstanding third item');
    check('T5-still-two', (await rfiList(driver, P)).length === 2, `no further writes (count ${(await rfiList(driver, P)).length})`);

    console.log(`${TAG} provider evidence: ${JSON.stringify(result.provider)}`);
    console.log(`${TAG} model calls: ${JSON.stringify(result.modelCalls)}`);
    console.log(`${TAG} proposal set: ${JSON.stringify(set1?.items?.map((i) => ({ id: i.itemId, state: i.state, ref: i.appliedRef?.id ?? null })))}`);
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
  if (failures.length) { console.error(`${TAG} FAILURES:\n  - ${failures.join('\n  - ')}`); process.exit(1); }
  console.log(`${TAG} STAGE 3 LIVE-PROVIDER ACCEPTANCE PASSED (real Gemini Direct via the normal UI path, isolated DB copy)`);
  process.exit(0);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
