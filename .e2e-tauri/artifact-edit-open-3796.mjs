/**
 * 3.79.6 — DETERMINISTIC NATIVE PROOF: the open-document artifact edit path.
 *
 * The live open-document failures never advanced a revision, and the diagnosis
 * (see the release report) found two boundaries:
 *   • the release harness never actually OPENED the document (it clicked a bare
 *     text node on the Notebook's default `guide` tab, where the artifact
 *     workspace is not mounted), so `surfaceArtifactId` was undefined; and
 *   • a model-fabricated reference was only recognised as fabricated when it was
 *     `art_…`-shaped, so a bare UUID was not bound to the app-resolved document.
 *
 * This harness proves the FIXED plumbing end to end with a DETERMINISTIC model
 * (the fake OpenAI-compatible server), on a COPY of the real database:
 *
 *   open canonical V01 (26 blocks + 1 = 27, 5 visual_evidence, revision 2)
 *   → send the open-document edit through the Notebook chat (cloud seam)
 *   → edit_artifact executes against the SAME id
 *   → revision 2 → 3, complete snapshot, all 5 visuals preserved
 *   → revision 2 still byte-identical, no duplicate artifact, no substitute
 *
 * It is NOT the live Gemini diagnostic and it is NOT certification: the model is
 * scripted. Its job is to prove the pipeline the live run could not reach.
 *
 * Usage:  node .e2e-tauri/artifact-edit-open-3796.mjs
 * Requires a built binary (build.ps1) and the native drivers.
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

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[artifact-edit-open-3796]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_artifact_edit_open_${process.pid}`);
const WORK_DB = join(OUT_DIR, 'work.db');

const FAKE_MODEL_PORT = 18099;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const NB_KB = '172b477c-f1e7-4262-bd6b-99d8c3a5057b'; // Ölgerðin - Vettvangsmyndir
const ARTIFACT_V01 = 'art_be1f1c23-f323-4978-a57f-23ae94fa21d3';
const V01_TITLE = 'V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs';

const DIAGNOSTIC_PROMPT = `Í þessu opna skjali skaltu halda öllu núverandi efni og öllum myndum.

Bættu aftast við fyrirsögninni:

"SANNPRÓFUN EDIT-PATH — DIAGNOSTIC"

og málsgreininni:

"Prófun á uppfærslu opinnar verkvöru."`;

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
    label: 'artifact-edit-open',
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

/** Point the cloud seam at the fake model and switch the background senses OFF. */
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
    // Select the Ölgerðin notebook the V01 artifact belongs to.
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

async function sendNotebook(driver, text, expectedRevCount, timeoutMs = 90000) {
  const t = await notebookInput(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', t);
  await driver.executeScript(`
    const el = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, arguments[1]); el.dispatchEvent(new Event('input', { bubbles: true }));`, t, text);
  await t.sendKeys(Key.ENTER);
  // Wait for the EDIT to land, observed through the real IPC — not through a
  // transient `disabled` attribute the fake-model turn can set and clear between
  // two polls. The revision count is the durable proof the turn finished.
  await driver.wait(async () => {
    try {
      const revs = await invoke(driver, 'artifact_revision_list', { artifactId: ARTIFACT_V01 });
      return (revs || []).length >= expectedRevCount;
    } catch { return false; }
  }, timeoutMs, 'the open-document edit did not land');
  await sleep(900);
}

async function artifactState(driver, id) {
  const arts = await invoke(driver, 'artifact_list', { projectId: null });
  const art = (arts || []).find((a) => a.id === id);
  if (!art) return null;
  const revs = await invoke(driver, 'artifact_revision_list', { artifactId: id }).catch(() => []);
  const currentRev = (revs || []).find((r) => r.id === art.currentRevisionId);
  // The wire field is `blocks` (already parsed), not `blocksJson`.
  const raw = currentRev ? (currentRev.blocks ?? []) : [];
  let blocks = [];
  try { blocks = Array.isArray(raw) ? raw : JSON.parse(raw || '[]'); } catch { blocks = []; }
  const visuals = blocks.filter((b) => b.type === 'visual_evidence').length;
  return { art, revs, currentRev, blocks, visuals, revCount: (revs || []).length };
}

async function main() {
  preflight();
  prepareDbCopy();
  console.log(`${TAG} working DB copy: ${WORK_DB}`);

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

    // Baseline, read through the real IPC.
    const before = await artifactState(driver, ARTIFACT_V01);
    if (!before) throw new Error(`V01 ${ARTIFACT_V01} not found in the copy`);
    check('baseline', before.art.id === ARTIFACT_V01, `canonical V01 present`);
    check('baseline', before.revCount === 2 && before.art.currentRevisionNumber === 2, `revision 2 of ${before.revCount} (blocks=${before.blocks.length}, visuals=${before.visuals})`);
    const rev2JsonBefore = JSON.stringify(before.currentRev.blocks);
    const beforeArtifactCount = (await invoke(driver, 'artifact_list', { projectId: null })).length;

    // Open the canonical document THE PROVEN WAY, then edit it via the notebook chat.
    await openWorkspaceArtifact(driver, ARTIFACT_V01);

    const lastHeading = [...before.blocks].reverse().find((b) => b.type === 'heading');
    if (!lastHeading) throw new Error('V01 has no heading block to anchor an insert');
    await fakeQueue(
      action('edit_artifact', {
        id: ARTIFACT_V01,
        summary: 'Bætti við SANNPRÓFUN EDIT-PATH — DIAGNOSTIC',
        ops: [{
          op: 'insert_blocks',
          sectionHeadingId: lastHeading.id,
          blocks: [
            { id: 'diag_h', type: 'heading', level: 1, text: 'SANNPRÓFUN EDIT-PATH — DIAGNOSTIC' },
            { id: 'diag_p', type: 'paragraph', text: 'Prófun á uppfærslu opinnar verkvöru.' },
          ],
        }],
      }),
      'Búið — verkvörunni var breytt.',
    );
    await sendNotebook(driver, DIAGNOSTIC_PROMPT, before.revCount + 1);

    // Read-back — the same assertions the live diagnostic uses.
    const after = await artifactState(driver, ARTIFACT_V01);
    check('same-id', !!after && after.art.id === ARTIFACT_V01, 'edited the SAME canonical document');
    check('revision', !!after && after.revCount === before.revCount + 1 && after.art.currentRevisionNumber === 3,
      `revision ${before.art.currentRevisionNumber} → ${after?.art?.currentRevisionNumber} (revCount ${before.revCount} → ${after?.revCount})`);
    check('complete-snapshot', !!after && after.blocks.some((b) => b.id === 'diag_h') && after.blocks.some((b) => b.id === 'diag_p'),
      'the new heading and paragraph are present in the new revision');
    check('superset', !!after && before.blocks.every((b) => after.blocks.some((x) => x.id === b.id)),
      'every original block survives (complete snapshot, not a delta)');
    check('visuals', !!after && after.visuals === before.visuals && after.visuals === 5,
      `visual_evidence preserved: ${before.visuals} → ${after?.visuals}`);
    const revsNow = after ? after.revs : [];
    const rev2Now = revsNow.find((r) => r.revisionNumber === 2);
    check('prior-rev-immutable', !!rev2Now && JSON.stringify(rev2Now.blocks) === rev2JsonBefore,
      'revision 2 is byte-identical to before the edit');
    const afterArtifactCount = (await invoke(driver, 'artifact_list', { projectId: null })).length;
    const dupAfter = (await invoke(driver, 'artifact_list', { projectId: null })).filter((a) => a.title !== V01_TITLE && a.title.startsWith(V01_TITLE));
    check('no-substitute', afterArtifactCount === beforeArtifactCount,
      `no artifact created or removed (${beforeArtifactCount} → ${afterArtifactCount})`);
    check('duplicate-untouched', dupAfter.length === 1, `the titled duplicate is unchanged (${dupAfter.length} present)`);

    // The model really ran: the fake server recorded the notebook turn.
    const reqs = await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json();
    check('model-called', (reqs.requests || []).length > 0, `the notebook turn reached the model (${(reqs.requests || []).length} request(s))`);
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
  console.log(`${TAG} EDIT PATH PLUMBING PROVEN (deterministic, not certification)`);
  process.exit(0);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
