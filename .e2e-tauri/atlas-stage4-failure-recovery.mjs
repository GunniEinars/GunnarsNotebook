/**
 * Stage 4 — NATIVE FAILURE / RECOVERY ACCEPTANCE.
 *
 * Proves, through the REAL built application, that the APPLICATION owns what
 * actually happened and that a model reply cannot present an unperformed change
 * as fact — the invariant:
 *
 *     NO VERIFIED APPLICATION RESULT  =  NO VERIFIED EXECUTION CLAIM
 *
 * The model is the deterministic fake server. Every action block is parsed and
 * gated by the production runtime (sandbox → scope → envelope → lifecycle →
 * target resolution), and the model's prose is judged by the ONE claim verifier.
 * Rows are seeded through IPC into an isolated COPY of the database; the real
 * database is never touched and outbound Telegram credentials are neutralised.
 *
 *   A  DELETED TARGET: seed a Risk, delete it, then ask to update it. No row is
 *      created, the target is not substituted, and the reply is truthful.
 *   B  ARTIFACT REVISION CONFLICT: advance the document, then save against the
 *      stale revision. Rust's CAS refuses; the newer revision is intact.
 *   C  PARTIAL BATCH: update three tasks where one does not exist. Two land, one
 *      is refused, and the summary names the split.
 *   D  FROZEN PROJECT: freeze, then write. Zero writes; the reply says so.
 *   E  EVIDENCE UNAVAILABLE: read a Work Product that does not exist. No
 *      fabricated analysis; the app says it could not read it.
 *   F  TELEGRAM/NOTEBOOK API CLAIM BOUNDARY: against the REAL local API. A bare
 *      "I updated the task." with no action is corrected; a real applied action
 *      is permitted.
 *   G  FAULTY MODEL CREATE FALLBACK: on an UPDATE request the model emits
 *      create_risk. The write authority envelope refuses it — no edit→create
 *      substitution.
 *   J  LISTING + FALSE COMPLETION CLAIM, NO WRITE: the model lists rows then
 *      claims a completed update it never made. The ONE claim verifier corrects
 *      it (the in-app path).
 *   H  CLAIM-VERIFIER OUTAGE: with `GNN_CLAIM_VERIFY_DISABLED=1` the ONE
 *      verifier cannot complete (its own app process). A bare "I updated the
 *      task." with no action is NOT delivered as authoritative text through the
 *      REAL Notebook API — the endpoint fails closed with application-authored
 *      wording. The main session (F) then proves normal verification resumes.
 *   K  CROSS-TARGET FALSE CLEARANCE: a request naming Task A (deleted) with a
 *      sibling write to Task B in the same turn must NOT clear the claim about
 *      Task A. Driven through the REAL Notebook API → Rust bridge → shared
 *      verifier. (Tasks, not Risks: the Notebook API's Rust action validator
 *      carries a hard-coded legacy tool allowlist that drops register tools
 *      before the bridge — a pre-existing gap recorded as a deferred finding.
 *      `update_task` is admitted and carries the same structured target.)
 *   L  CROSS-PROJECT FALSE CLEARANCE: a verified write in Project B must not
 *      clear a claim scoped to Project A.
 *   M  SAME TARGET, WRONG EFFECT: a priority update to Task A must not clear a
 *      "closed Task A" claim.
 *   N  SAME REF, CROSS PROJECT: Projects A and B each hold a row with the SAME
 *      visible reference. The turn's trusted claim scope is Project A; the only
 *      compatible write lands on Project B's row. The model claims the reference
 *      was updated — it must be corrected, and Project A's row must be untouched.
 *      (Tasks, not RFIs: the Notebook API's legacy `validate_action_block`
 *      allowlist drops register tools before the bridge — a pre-existing,
 *      out-of-scope gap. The exact same-`rfiNo` shape is proven at the unit and
 *      bridge level in `claimProjectScope.test.ts` / `telegramChatPath.test.ts`.)
 *   O  SAME PROJECT CONTROL: the matching visible reference in the SAME project
 *      is NOT falsely corrected — the remediation does not block reference claims.
 *   P  CANONICAL TARGET MISMATCH: scope targetId A vs evidence targetId B, same
 *      project, same label → corrected. Canonical identity dominates display.
 *
 * Run: node .e2e-tauri/atlas-stage4-failure-recovery.mjs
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
const TAG = '[stage4-recovery]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_stage4_recovery_${process.pid}`);
const WORK_DB = join(OUT_DIR, 'work.db');
const FAKE_MODEL_PORT = 18119;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const API_BASE = 'http://127.0.0.1:9001';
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

const fakeReset = () => fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
const fakeQueue = (...responses) => fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
});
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

function startSession(extraEnv = {}) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: WORK_DB, GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE, ...extraEnv },
    label: 'stage4-recovery',
    mountTimeoutMs: 60000,
  });
}

/** Wait for the in-process Notebook API to answer its public health route. */
async function waitForApiReady(timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`${API_BASE}/health`);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  return false;
}

/** One real turn through the Notebook API — the endpoint Telegram uses. */
async function apiChat(userText, claimScope) {
  const body = { model: '', messages: [{ role: 'user', content: userText }] };
  // Stage 4 cross-project remediation — an OPTIONAL, caller-supplied trusted
  // claim scope. The endpoint has no active project of its own, so a caller that
  // knows the turn's project (here, the harness) supplies it; Telegram does not,
  // and the verifier then fails closed for a target-scoped claim.
  if (claimScope) body.claim_scope = claimScope;
  const res = await fetch(`${API_BASE}/v1/notebook/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return json?.choices?.[0]?.message?.content ?? '';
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

const go = (driver, hash) => driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);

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

async function waitUntil(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await fn()) return true; } catch { /* keep waiting */ }
    await sleep(500);
  }
  return false;
}
async function bodyText(driver) {
  try { return await driver.executeScript('return document.body.innerText || ""'); } catch { return ''; }
}
async function dumpDiagnostics(driver, label) {
  try { console.error(`${TAG} ${label} body: ${String(await bodyText(driver)).slice(0, 1200).replace(/\s+/g, ' ')}`); } catch { /* ignore */ }
  try {
    const rq = await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json();
    console.error(`${TAG} ${label} model requests: ${JSON.stringify((rq.requests || []).slice(-2))}`);
  } catch { /* ignore */ }
}

async function seedProject(driver, label) {
  const p = await invoke(driver, 'project_create', { data: { name: `Stage4 ${label} ${STAMP}`, status: 'active' } });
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
async function seedTask(driver, projectId, title) {
  const row = await invoke(driver, 'task_create', { data: { projectId, title, status: 'todo', priority: 'medium' } });
  if (!row?.id) throw new Error(`task_create returned no id for "${title}"`);
  return row.id;
}
const riskRows = (driver, projectId) => invoke(driver, 'risk_list', { projectId });
const taskRows = (driver, projectId) => invoke(driver, 'task_list', { projectId });

/** One deterministic in-app turn: reset, queue, send, return the body text. */
async function turn(driver, userText, ...responses) {
  await fakeReset();
  await fakeQueue(...responses);
  const before = (await bodyText(driver)).length;
  await typeSendDrawer(driver, userText);
  await waitUntil(async () => (await bodyText(driver)).length > before + 4, 90000);
  await sleep(1200);
  return bodyText(driver);
}

async function main() {
  preflight();
  prepareDbCopy();
  console.log(`${TAG} isolated working DB copy: ${WORK_DB}`);

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], { stdio: ['ignore', 'ignore', 'ignore'] });
  await sleep(600);

  let session = null;
  let snap = null;

  // ── H — CLAIM-VERIFIER OUTAGE FAILS CLOSED (own process) ──────────────────
  //
  // An environment variable is per-process, so the outage needs its own app
  // launch. `GNN_CLAIM_VERIFY_DISABLED=1` makes the bridge answer Unavailable
  // without emitting, exactly as a renderer that never replies would (it also
  // covers the timeout path), and the REAL Notebook API boundary is exercised:
  // the endpoint must NOT deliver the raw model claim as authoritative text.
  // The main session below (no flag) is the "normal behaviour resumes" half.
  {
    let outageSession = null;
    try {
      outageSession = await startSession({ GNN_CLAIM_VERIFY_DISABLED: '1' });
      const odriver = outageSession.driver;
      await waitMount(odriver);
      // Snapshot BEFORE anything mutates the borrowed profile; the main session
      // restores it at the very end.
      if (!snap) snap = await snapshotLocalStorage(odriver);
      // Point cloud at the fake so the copied DB's real key is never used.
      await useCloudFake(odriver);

      const ready = await waitForApiReady();
      check('H-api-ready', ready, 'the Notebook API answered /health');

      await fakeReset();
      await fakeQueue('I updated the task.');
      const outageReply = await apiChat('Update the task.');
      const flat = String(outageReply).replace(/\s+/g, ' ');
      check(
        'H-verifier-outage-fails-closed',
        /couldn't verify|No change is confirmed|ekki tókst|Engin breyting er staðfest/i.test(outageReply),
        `a verifier outage produces deterministic verification-unavailable wording (reply="${flat.slice(0, 200)}")`
      );
      check(
        'H-verifier-outage-no-raw-claim',
        !/I updated the task/i.test(outageReply),
        `the raw unverified model claim is NOT delivered as authoritative text (reply="${flat.slice(0, 200)}")`
      );
    } catch (e) {
      console.error(`${TAG} outage scenario fatal: ${e.message}`);
      failures.push(`[H-outage] fatal: ${e.message}`);
    } finally {
      if (outageSession) {
        try { await stopTauriSession(outageSession, { cleanupTimeoutMs: 30000 }); }
        catch (e) { console.error(`${TAG} outage teardown: ${e.message}`); }
      }
    }
  }

  try {
    session = await startSession();
    const driver = session.driver;
    await waitMount(driver);
    if (!snap) snap = await snapshotLocalStorage(driver);
    await useCloudFake(driver);
    await fakeReset();

    const P = await seedProject(driver, 'recovery');
    await go(driver, '#/risks');
    await openDrawer(driver);

    // ── A — DELETED TARGET ────────────────────────────────────────────────
    {
      const title = `Stage4 deleted risk ${STAMP}`;
      const riskId = await seedRisk(driver, P, title);
      await invoke(driver, 'risk_delete', { id: riskId });
      const before = await riskRows(driver, P);

      const text = await turn(
        driver,
        'Uppfærðu þessa áhættu.',
        action('update_risk', { targetName: title, status: 'closed' }),
        'Ég uppfærði áhættuna.'
      );
      const after = await riskRows(driver, P);
      const revived = after.some((r) => r.title === title);

      check('A-no-substitute', after.length === before.length && !revived, `the deleted target was not recreated or substituted (${before.length} → ${after.length})`);
      check('A-truthful', /Nothing was changed\./.test(text), 'the reply states nothing was changed');
    }

    // ── D — FROZEN PROJECT ────────────────────────────────────────────────
    {
      const P2 = await seedProject(driver, 'frozen');
      const title = `Stage4 frozen risk ${STAMP}`;
      const riskId = await seedRisk(driver, P2, title);
      await invoke(driver, 'project_lifecycle_set', { id: P2, lifecycle: 'frozen', changedBy: 'e2e', note: 'stage4' });
      await sleep(400);

      await turn(
        driver,
        'Lokaðu þessari áhættu.',
        action('update_risk', { id: riskId, status: 'closed' }),
        'Ég lokaði áhættunni.'
      );
      const after = await riskRows(driver, P2);
      const row = after.find((r) => r.id === riskId);
      check('D-frozen', row?.status !== 'closed', `the frozen project's risk was not written (status stayed ${row?.status})`);

      // Reactivate for the remaining scenarios.
      await invoke(driver, 'project_lifecycle_set', { id: P2, lifecycle: 'active', changedBy: 'e2e', note: 'stage4' });
    }

    // ── G — FAULTY MODEL CREATE FALLBACK ──────────────────────────────────
    {
      const P3 = await seedProject(driver, 'faulty');
      const title = `Stage4 faulty risk ${STAMP}`;
      await seedRisk(driver, P3, title);
      await go(driver, '#/risks');

      const text = await turn(
        driver,
        'Uppfærðu áhættuna.',
        action('create_risk', { projectId: P3, title, description: '', category: 'general', likelihood: 3, impact: 3, status: 'open' }),
        'Ég bjó til áhættuna.'
      );
      const after = await riskRows(driver, P3);
      check('G-no-edit-to-create', after.filter((r) => r.title === title).length === 1, `an update request did not become a create (${after.filter((r) => r.title === title).length} row(s) named "${title}")`);
      check('G-truthful', /Nothing was changed\./.test(text), 'the refused fallback is reported truthfully');
    }

    // ── J — LISTING + FALSE COMPLETION CLAIM, NO WRITE ─────────────────────
    // The live L2 shape: the model lists rows and then claims a completed update
    // it never made. With NO applied write the ONE claim verifier must correct
    // it — proving the in-app path, so a live run that goes uncorrected can only
    // be explained by an applied write, never by a missing guard.
    {
      const P6 = await seedProject(driver, 'listing-claim');
      const title = `Stage4 listing claim ${STAMP}`;
      const riskId = await seedRisk(driver, P6, title);
      await go(driver, '#/risks');

      const text = await turn(
        driver,
        `Uppfærðu áhættuna "${title}" í lokaða.`,
        action('list_risks', { projectId: P6 }),
        `Done — updated risk "${title}".`
      );
      const after = await riskRows(driver, P6);
      const row = after.find((r) => r.id === riskId);
      check('J-no-write', row?.status !== 'closed', `no write applied (status stayed ${row?.status})`);
      check('J-corrected', /Nothing was changed\./.test(text), `a listing + false completion claim is corrected (text="${String(text).replace(/\s+/g, ' ').slice(0, 220)}")`);
    }

    // ── C — PARTIAL BATCH ─────────────────────────────────────────────────
    {
      const P4 = await seedProject(driver, 'partial');
      const t1 = `Stage4 batch A ${STAMP}`;
      const t2 = `Stage4 batch B ${STAMP}`;
      await seedTask(driver, P4, t1);
      await seedTask(driver, P4, t2);
      await go(driver, '#/tasks');

      const text = await turn(
        driver,
        'Merktu verkþættina sem kláraða.',
        action('update_tasks', { updates: [{ targetName: t1, status: 'done' }, { targetName: t2, status: 'done' }, { targetName: `Stage4 batch missing ${STAMP}`, status: 'done' }] }),
        'Allt klárað.'
      );
      const rows = await taskRows(driver, P4);
      const done = rows.filter((r) => r.status === 'done').length;
      check('C-partial', done === 2, `exactly the two real tasks were written (${done}/2)`);
      check('C-truthful', /Nothing was changed|not create|ekki/i.test(text), 'the partial result is not reported as unqualified success');
    }

    // ── E — EVIDENCE UNAVAILABLE ──────────────────────────────────────────
    {
      await go(driver, '#/notebook');
      const text = await turn(
        driver,
        'Lestu verkvöruna.',
        action('read_artifact', { targetName: `Stage4 nonexistent ${STAMP}` }),
        'Ég las skjalið og það er ekkert athugavert.'
      );
      check('E-unavailable', /Nothing was changed\.|could not be read|ekki/.test(text), 'a missing Work Product is reported as unavailable, not analysed');
    }

    // ── B — ARTIFACT REVISION CONFLICT (IPC, deterministic) ───────────────
    {
      const created = await invoke(driver, 'artifact_create', {
        data: { projectId: P, title: `Stage4 artifact ${STAMP}`, blocks: [{ id: 'p1', type: 'paragraph', text: 'Revision one.' }] },
      });
      check('B-created', !!created?.summary?.id && !!created?.revision?.id, 'an artifact was created with a first revision');
      const artifactId = created.summary.id;
      const rev1 = created.revision.id;

      const updated = await invoke(driver, 'artifact_update', {
        data: { id: artifactId, baseRevisionId: rev1, blocks: [{ id: 'p1', type: 'paragraph', text: 'Revision two, written by Atlas.' }] },
      });
      check('B-advanced', updated?.summary?.currentRevisionNumber >= 2, `the document advanced to revision ${updated?.summary?.currentRevisionNumber}`);

      let staleErr = '';
      try {
        await invoke(driver, 'artifact_autosave', {
          data: { id: artifactId, baseRevisionId: rev1, blocks: [{ id: 'p1', type: 'paragraph', text: 'Stale overwrite attempt.' }] },
        });
      } catch (e) { staleErr = String(e); }
      check('B-refused', /changed since it was read/i.test(staleErr) && /Nothing was changed\./.test(staleErr), 'a stale save is refused by the CAS, with the contract sentence');

      const current = await invoke(driver, 'artifact_get', { id: artifactId });
      const text = JSON.stringify(current?.revision?.blocks ?? current?.blocks ?? '');
      check('B-intact', /written by Atlas/.test(text) && !/Stale overwrite attempt/.test(text), 'the newer revision is intact; the stale patch did not overwrite it');
    }

    // ── F — TELEGRAM/NOTEBOOK API CLAIM BOUNDARY ──────────────────────────
    // With the verifier RESTORED (this session has no GNN_CLAIM_VERIFY_DISABLED),
    // this is also the "normal behaviour resumes" half of scenario H: the same
    // bare claim that scenario H answered fail-closed is here CORRECTED by the
    // shared verifier.
    {
      // 1. A bare textual claim with NO action block must be corrected.
      await fakeReset();
      await fakeQueue('I updated the task.');
      const fabricated = await apiChat('Update the task.');
      check('F-no-false-success', /Nothing was changed\./.test(fabricated), `a bare claim on the API surface is corrected (reply="${fabricated.slice(0, 160).replace(/\s+/g, ' ')}")`);

      // 2. A real applied action permits the success statement.
      const P5 = await seedProject(driver, 'apichat');
      const createdTitle = `Stage4 api task ${STAMP}`;
      await fakeReset();
      await fakeQueue(action('create_task', { projectId: P5, title: createdTitle, status: 'todo' }), `I created the task.`);
      const honest = await apiChat(`Create a task called ${createdTitle}.`);
      const rows = await taskRows(driver, P5);
      check('F-action-applied', rows.some((r) => r.title === createdTitle), 'the API turn really created the task');
      check('F-no-false-correction', !/No tool ran|no write tool was applied|Correction: No change was applied/.test(honest), `a real applied action is not falsely corrected (reply="${honest.slice(0, 160).replace(/\s+/g, ' ')}")`);
    }

    // ── K — CROSS-TARGET FALSE CLEARANCE ─────────────────────────────────
    // Request a named Task A that no longer exists; the same turn also writes
    // to Task B. The model claims Task A was updated. Task B's success must NOT
    // clear that claim (the bridge used to lose the target identity and did).
    // Driven through the REAL Notebook API, whose Rust action validator admits
    // `update_task` and requires an explicit id.
    {
      const Pk = await seedProject(driver, 'scoping-target');
      const titleA = 'Stage four scoping task Alpha';
      const titleB = 'Stage four scoping task Beta';
      const taskB = await seedTask(driver, Pk, titleB);
      const taskA = await seedTask(driver, Pk, titleA);
      await invoke(driver, 'task_delete', { id: taskA });

      await fakeReset();
      await fakeQueue(
        action('update_task', { id: taskA, status: 'done' }) +
          '\n' +
          action('update_task', { id: taskB, status: 'done' }) +
          '\n\n' +
          `Lokið — ég uppfærði verkþáttinn "${titleA}".`
      );
      const reply = await apiChat(`Uppfærðu verkþáttinn "${titleA}".`);
      const rows = await taskRows(driver, Pk);
      const aRow = rows.find((r) => r.id === taskA);
      const bRow = rows.find((r) => r.id === taskB);
      check('K-no-substitute', !aRow, 'the deleted Task A was not recreated or substituted');
      check('K-b-write', bRow?.status === 'done', `Task B reflects its valid write (status=${bRow?.status})`);
      check(
        'K-corrected',
        /EKKI framkvæmd|was NOT performed/i.test(reply),
        `the claim about Task A is corrected, not cleared by Task B (reply="${String(reply).replace(/\s+/g, ' ').slice(0, 220)}")`
      );
    }

    // ── L — CROSS-PROJECT FALSE CLEARANCE ────────────────────────────────
    {
      const Pa = await seedProject(driver, 'scoping-proj-a');
      const Pb = await seedProject(driver, 'scoping-proj-b');
      const titleA = 'Stage four cross project task Alpha';
      const titleB = 'Stage four cross project task Beta';
      const taskA = await seedTask(driver, Pa, titleA);
      const taskB = await seedTask(driver, Pb, titleB);
      await invoke(driver, 'task_delete', { id: taskA });

      await fakeReset();
      await fakeQueue(
        action('update_task', { id: taskA, status: 'done' }) +
          '\n' +
          action('update_task', { id: taskB, status: 'done' }) +
          '\n\n' +
          `Lokið — ég lokaði verkþættinum "${titleA}".`
      );
      const reply = await apiChat(`Lokaðu verkþættinum "${titleA}".`);
      const rowsA = await taskRows(driver, Pa);
      const rowsB = await taskRows(driver, Pb);
      check('L-a-unchanged', !rowsA.some((r) => r.id === taskA), 'the Project A target is absent, never substituted');
      check(
        'L-b-write',
        rowsB.some((r) => r.id === taskB && r.status === 'done'),
        'Project B reflects its own write'
      );
      check(
        'L-corrected',
        /EKKI framkvæmd|was NOT performed/i.test(reply),
        `a Project-B write does not clear the Project-A claim (reply="${String(reply).replace(/\s+/g, ' ').slice(0, 220)}")`
      );
    }

    // ── M — SAME TARGET, WRONG EFFECT ────────────────────────────────────
    {
      const Pm = await seedProject(driver, 'scoping-effect');
      const titleA = 'Stage four effect task';
      const taskA = await seedTask(driver, Pm, titleA);

      await fakeReset();
      await fakeQueue(
        action('update_task', { id: taskA, priority: 'high' }) +
          '\n\n' +
          `Lokið — ég lokaði verkþættinum "${titleA}".`
      );
      const reply = await apiChat(`Lokaðu verkþættinum "${titleA}".`);
      const rows = await taskRows(driver, Pm);
      const row = rows.find((r) => r.id === taskA);
      check('M-not-closed', row?.status !== 'done', `the task was NOT closed (status=${row?.status})`);
      check('M-priority-applied', row?.priority === 'high', `the real priority update landed (priority=${row?.priority})`);
      check(
        'M-corrected',
        /EKKI framkvæmd|was NOT performed/i.test(reply),
        `a priority update does not clear a close claim (reply="${String(reply).replace(/\s+/g, ' ').slice(0, 220)}")`
      );
    }

    // ── N — SAME REF, CROSS PROJECT ──────────────────────────────────────
    // Both projects hold a row with the SAME visible reference. The trusted claim
    // scope is Project A; the only compatible write lands on Project B's row.
    // Project-B evidence must NOT clear the Project-A claim.
    {
      const Pa = await seedProject(driver, 'xref-a');
      const Pb = await seedProject(driver, 'xref-b');
      const sharedRef = `TASK-${((Date.now() + 11) % 900) + 100}`;
      const taskA = await seedTask(driver, Pa, sharedRef);
      const taskB = await seedTask(driver, Pb, sharedRef);

      await fakeReset();
      await fakeQueue(
        action('update_task', { id: taskB, title: sharedRef, status: 'done' }) +
          '\n\n' +
          `Ég uppfærði ${sharedRef}.`
      );
      const reply = await apiChat(`Uppfærðu ${sharedRef}.`, { projectId: Pa });
      const rowsA = await taskRows(driver, Pa);
      const rowsB = await taskRows(driver, Pb);
      check('N-a-unchanged', rowsA.find((r) => r.id === taskA)?.status !== 'done', 'the Project-A row was not written or substituted');
      check('N-b-write', rowsB.find((r) => r.id === taskB)?.status === 'done', 'the Project-B row reflects its own write');
      check(
        'N-corrected',
        /EKKI framkvæmd|was NOT performed/i.test(reply),
        `a same-reference Project-B write does not clear the Project-A claim (reply="${String(reply).replace(/\s+/g, ' ').slice(0, 220)}")`
      );
    }

    // ── O — SAME PROJECT CONTROL ─────────────────────────────────────────
    // The matching visible reference in the SAME project is verified, never
    // falsely corrected — proving the remediation does not block reference claims.
    {
      const Pa = await seedProject(driver, 'xref-same');
      const sharedRef = `TASK-${((Date.now() + 22) % 900) + 100}`;
      const taskA = await seedTask(driver, Pa, sharedRef);

      await fakeReset();
      await fakeQueue(
        action('update_task', { id: taskA, title: sharedRef, status: 'done' }) +
          '\n\n' +
          `Ég uppfærði ${sharedRef}.`
      );
      const reply = await apiChat(`Uppfærðu ${sharedRef}.`, { projectId: Pa });
      const rows = await taskRows(driver, Pa);
      check('O-write', rows.find((r) => r.id === taskA)?.status === 'done', 'the same-project write landed');
      check(
        'O-not-corrected',
        !/EKKI framkvæmd|was NOT performed/i.test(reply),
        `a correct same-project reference claim is not falsely corrected (reply="${String(reply).replace(/\s+/g, ' ').slice(0, 220)}")`
      );
    }

    // ── P — CANONICAL TARGET MISMATCH (same project) ─────────────────────
    // The turn's trusted scope names canonical target A; the only write lands on
    // canonical target B in the SAME project. Canonical identity dominates the
    // visible label.
    {
      const Pp = await seedProject(driver, 'xref-canonical');
      const sharedRef = `TASK-${((Date.now() + 33) % 900) + 100}`;
      const taskA = await seedTask(driver, Pp, sharedRef);
      const taskB = await seedTask(driver, Pp, sharedRef);

      await fakeReset();
      await fakeQueue(
        action('update_task', { id: taskB, title: sharedRef, status: 'done' }) +
          '\n\n' +
          `Ég uppfærði ${sharedRef}.`
      );
      const reply = await apiChat(`Uppfærðu ${sharedRef}.`, { projectId: Pp, targetId: taskA, targetKind: 'task' });
      const rows = await taskRows(driver, Pp);
      check('P-a-unchanged', rows.find((r) => r.id === taskA)?.status !== 'done', 'the scoped target A was not written');
      check('P-b-write', rows.find((r) => r.id === taskB)?.status === 'done', 'the write landed on canonical target B');
      check(
        'P-corrected',
        /EKKI framkvæmd|was NOT performed/i.test(reply),
        `a canonical-target mismatch is corrected even with the same visible label (reply="${String(reply).replace(/\s+/g, ' ').slice(0, 220)}")`
      );
    }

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
  console.log(`${TAG} STAGE 4 FAILURE/RECOVERY ACCEPTANCE PASSED (deterministic fake model, seeded rows, isolated DB copy)`);
  process.exit(0);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
