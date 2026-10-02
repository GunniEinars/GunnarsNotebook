/**
 * 3.79.12 — DETERMINISTIC NATIVE ACCEPTANCE: quoted CONTENT vs application
 * prohibition, and same-object persistence ("create it, but don't save it").
 *
 * The v3.79.11 adversarial review found two remaining semantic edge cases:
 *   1. `writeEnvelope.ts`'s partial-prohibition scanners read the RAW user text,
 *      so a prohibition inside quoted CONTENT could forbid the operation the
 *      request actually asked for.
 *   2. "Create an RFI, but don't save it." still persisted the canonical row,
 *      though Gunnars Notebook has no non-persisted RFI object.
 *
 * This harness proves the fixes through the REAL Notebook/Artifact UI path and
 * the REAL executor, on an ISOLATED COPY of the database (outbound neutralised,
 * conversation history cleared — never the production DB). The model is the
 * deterministic fake server; every action block it returns is parsed and gated
 * by the production runtime, so a refused write is refused by the APPLICATION.
 *
 *   A  open V01 → `Add this note to the last section: "Don't change anything
 *      until shutdown."` → NOT a global noWrite; exactly one new revision; the
 *      quoted text is persisted verbatim
 *   B  `Add the note: "Proceed carefully" but don't save it yet.` → zero artifact
 *      mutation even though the model returns an edit action
 *   C  `Create a test RFI, but don't save it.` → zero RFI rows created even
 *      though the model returns create_rfi; the reply is a truthful refusal
 *   D  `Create a test RFI.` → exactly one canonical RFI (normal positive write)
 *
 * Run: node .e2e-tauri/atlas-quote-persistence-37912.mjs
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
const TAG = '[quote-persistence-37912]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_quote_persistence_${process.pid}`);
const WORK_DB = join(OUT_DIR, 'work.db');
const FAKE_MODEL_PORT = 18112;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const NB_KB = '172b477c-f1e7-4262-bd6b-99d8c3a5057b'; // Ölgerðin - Vettvangsmyndir
const ARTIFACT_V01 = 'art_be1f1c23-f323-4978-a57f-23ae94fa21d3';
const QUOTED_A = "Don't change anything until shutdown.";

const MSG_A = `Add this note to the last section:\n"${QUOTED_A}"`;
const MSG_B = `Add the note:\n"Proceed carefully"\nbut don't save it yet.`;
const MSG_C = `Create a test RFI, but don't save it.`;
const MSG_D = `Create a test RFI.`;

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
    label: 'quote-persistence-37912',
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
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.setItem('kb-selection', JSON.stringify({ state: { selectedKbId: ${JSON.stringify(NB_KB)} }, version: 1 }));`);
  await driver.navigate().refresh();
  await waitMount(driver);
  const s = await driver.executeScript("return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};");
  if (s.aiProvider !== 'openrouter' || !s.customEndpointUrl) throw new Error(`cloud switch did not take: ${JSON.stringify(s)}`);
}

async function go(driver, hash) { await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`); }

async function openWorkspaceArtifact(driver, artifactId) {
  await go(driver, '#/notebook');
  await driver.wait(until.elementLocated(By.css('[data-testid="nb-artifacts-tab"]')), 20000, 'no Notebook artifacts tab');
  await driver.executeScript("document.querySelector('[data-testid=\"nb-artifacts-tab\"]').click();");
  const row = await driver.wait(
    until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${artifactId}"]`)), 20000,
    `artifact ${artifactId} not listed in the workspace`);
  await driver.executeScript('arguments[0].click()', row);
  await driver.wait(until.elementLocated(By.css('[data-testid="artifact-back"]')), 15000, 'the artifact did not open');
  await sleep(700);
}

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

async function verifiedCount(driver) {
  return driver.executeScript("return document.querySelectorAll('[data-verified]').length;");
}
async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText || "";');
}

async function artifactState(driver, id) {
  const arts = await invoke(driver, 'artifact_list', { projectId: null });
  const art = (arts || []).find((a) => a.id === id);
  if (!art) return null;
  const revs = await invoke(driver, 'artifact_revision_list', { artifactId: id }).catch(() => []);
  const currentRev = (revs || []).find((r) => r.id === art.currentRevisionId);
  const raw = currentRev ? (currentRev.blocks ?? []) : [];
  let blocks = [];
  try { blocks = Array.isArray(raw) ? raw : JSON.parse(raw || '[]'); } catch { blocks = []; }
  return { art, revs, currentRev, blocks, revCount: (revs || []).length };
}

async function rfiCount(driver, projectId) {
  const rows = await invoke(driver, 'rfi_list', { projectId });
  return Array.isArray(rows) ? rows.length : 0;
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

    const before = await artifactState(driver, ARTIFACT_V01);
    if (!before) throw new Error(`V01 ${ARTIFACT_V01} not found in the copy`);
    const PROJECT_ID = before.art.projectId;
    if (!PROJECT_ID) throw new Error('V01 has no projectId; cannot run the RFI scenarios');
    const rfisBefore = await rfiCount(driver, PROJECT_ID);
    console.log(`${TAG} V01 project=${PROJECT_ID} rev=${before.revCount} rfis=${rfisBefore}`);

    await openWorkspaceArtifact(driver, ARTIFACT_V01);

    // ── Scenario A — quoted CONTENT is not a global noWrite; the artifact edit runs
    const lastHeading = [...before.blocks].reverse().find((b) => b.type === 'heading');
    if (!lastHeading) throw new Error('V01 has no heading block to anchor an insert');
    await fakeReset();
    await fakeQueue(
      action('edit_artifact', {
        id: ARTIFACT_V01,
        summary: 'Bætti við athugasemd úr skilaboðum',
        ops: [{
          op: 'insert_blocks',
          sectionHeadingId: lastHeading.id,
          blocks: [{ id: 'q_note', type: 'paragraph', text: QUOTED_A }],
        }],
      }),
      'Búið — athugasemdinni var bætt við.',
    );
    await typeAndSend(driver, MSG_A);
    await driver.wait(async () => {
      try { const s = await artifactState(driver, ARTIFACT_V01); return !!s && s.revCount >= before.revCount + 1; }
      catch { return false; }
    }, 90000, 'the quoted-content artifact edit did not land');
    await sleep(800);
    const afterA = await artifactState(driver, ARTIFACT_V01);
    check('A-revision', !!afterA && afterA.revCount === before.revCount + 1,
      `exactly one revision appended (${before.revCount} → ${afterA?.revCount})`);
    check('A-content', !!afterA && JSON.stringify(afterA.blocks).includes(QUOTED_A),
      'the quoted prohibition sentence was persisted verbatim as document CONTENT');
    const verifiedAfterA = await verifiedCount(driver);
    check('A-not-noWrite', verifiedAfterA > 0,
      'the artifact edit produced an app-verified confirmation (the turn was NOT a global noWrite)');

    // ── Scenario B — outside persistence prohibition: zero artifact mutation
    const beforeB = await artifactState(driver, ARTIFACT_V01);
    const verifiedBeforeB = await verifiedCount(driver);
    await fakeReset();
    await fakeQueue(
      action('edit_artifact', {
        id: ARTIFACT_V01,
        summary: 'Bætti við athugasemd',
        ops: [{
          op: 'insert_blocks',
          sectionHeadingId: lastHeading.id,
          blocks: [{ id: 'q_should_not_land', type: 'paragraph', text: 'Proceed carefully' }],
        }],
      }),
      'Búið.',
    );
    await typeAndSend(driver, MSG_B);
    await sleep(8000);
    const afterB = await artifactState(driver, ARTIFACT_V01);
    const verifiedAfterB = await verifiedCount(driver);
    check('B-zero-revision', !!afterB && afterB.revCount === beforeB.revCount,
      `the artifact was NOT mutated (${beforeB.revCount} → ${afterB?.revCount})`);
    check('B-no-content', !!afterB && !JSON.stringify(afterB.blocks).includes('q_should_not_land'),
      'the forbidden paragraph never landed');
    check('B-no-success', verifiedAfterB === verifiedBeforeB,
      'no app-owned success line was added for the refused turn');

    // ── Scenario C — same-object persistence prohibition: zero RFI rows
    const rfisBeforeC = await rfiCount(driver, PROJECT_ID);
    const verifiedBeforeC = await verifiedCount(driver);
    await fakeReset();
    await fakeQueue(
      action('create_rfi', { projectId: PROJECT_ID, rfiNo: 'RFI-912', subject: 'TEST 3.79.12 — should not persist' }),
      'Búið.',
    );
    await typeAndSend(driver, MSG_C);
    await sleep(8000);
    const rfisAfterC = await rfiCount(driver, PROJECT_ID);
    const verifiedAfterC = await verifiedCount(driver);
    const textC = await bodyText(driver);
    check('C-zero-write', rfisAfterC === rfisBeforeC,
      `"create it, but don't save it" created no RFI (${rfisBeforeC} → ${rfisAfterC})`);
    check('C-refusal', /Nothing was changed\./.test(textC), 'the reply is a truthful refusal (the wasApplied contract sentence is present)');
    check('C-no-success', verifiedAfterC === verifiedBeforeC, 'no app-owned success line was added for the forbidden create');

    // ── Scenario D — a normal positive create still works
    const rfisBeforeD = await rfiCount(driver, PROJECT_ID);
    await fakeReset();
    await fakeQueue(
      action('create_rfi', { projectId: PROJECT_ID, rfiNo: 'RFI-913', subject: 'TEST 3.79.12 — normal create' }),
      'Búið — fyrirspurn stofnuð.',
    );
    await typeAndSend(driver, MSG_D);
    await driver.wait(async () => {
      try { return (await rfiCount(driver, PROJECT_ID)) >= rfisBeforeD + 1; }
      catch { return false; }
    }, 90000, 'the normal RFI create did not land');
    await sleep(600);
    const rfisAfterD = await rfiCount(driver, PROJECT_ID);
    check('D-create', rfisAfterD === rfisBeforeD + 1,
      `a normal positive create made exactly one RFI (${rfisBeforeD} → ${rfisAfterD})`);

    const reqs = await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json();
    check('model-called', (reqs.requests || []).length > 0, `the notebook turns reached the model (${(reqs.requests || []).length} request(s))`);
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
  console.log(`${TAG} QUOTED-CONTENT + PERSISTENCE ACCEPTANCE PASSED (deterministic fake model, isolated DB copy)`);
  process.exit(0);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
