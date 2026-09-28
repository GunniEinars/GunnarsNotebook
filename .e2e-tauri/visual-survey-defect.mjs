/**
 * 3.78.1 — the visual-survey defect journey, on the BUILT application.
 *
 * Reported live (first construction pilot): two Notebook images selected, an
 * explicit "Create a NEW WORK PRODUCT / ARTIFACT … Actually CREATE the Work
 * Product Artifact", and the app answered "✓ Analysis complete — results shown
 * in results panel." with NO Artifact, then corrected with register-row
 * wording ("give me the reference number or the exact title of the row").
 *
 * This harness runs the REAL application against a deterministic model
 * stand-in and proves the four fixes end to end:
 *
 *   Part A — the instruction the model actually receives
 *     · no "Do NOT use action blocks" and no <RESULT> template on a write turn
 *     · the create instruction IS present, as is the visual evidence discipline
 *     · the canonical block vocabulary is stated in the capability line
 *   Part B — the write happens
 *     · exactly ONE artifact, in the right project, with the sources it was shown
 *     · zero canonical register rows created or changed
 *     · the Results panel did not substitute for the document
 *   Part C — the correction family
 *     · a later write-shaped turn the model answers with prose: the correction
 *       names the Work Product and never asks for a register row
 *   Part D — the 0 KB display
 *     · the document-selector badge shows the real byte size
 *   Restart — the artifact and its provenance survive a real process restart.
 *
 * The two images are generated synthetically at run time (never client data).
 * The LIVE proof — real provider + real qwen3-vl vision — is
 * `.e2e-tauri/atlas-acceptance-visual-survey.mjs`.
 *
 * Run: node .e2e-tauri/visual-survey-defect.mjs   (needs a fresh release build)
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const seleniumPkg = require('selenium-webdriver');
const { Builder, Capabilities, By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[visual-survey-defect]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const RUN_DIR = join(os.tmpdir(), `gn_visual_survey_${process.pid}`);
const TEMP_DB = join(RUN_DIR, 'survey.db');
const TD_PORT = 4454;
const NATIVE_PORT = 4455;
const FAKE_MODEL_PORT = 18089;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
let assertions = 0;
const timings = {};
function check(step, condition, message) {
  assertions += 1;
  if (condition) console.log(`${TAG}   OK ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   XX ${step}: ${message}`);
  }
  return !!condition;
}

/** The app's own rule (`lib/documentSize.ts`), so the assertion is the contract. */
function formatByteSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'size unknown';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function preflight() {
  if (!existsSync(APP_EXE)) { console.error(`${TAG} missing built app: ${APP_EXE} — run the release build first`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`${TAG} missing msedgedriver at ${MSEDGEDRIVER}`); process.exit(2); }
  if (!existsSync(TAURI_DRIVER)) { console.error(`${TAG} missing tauri-driver at ${TAURI_DRIVER}`); process.exit(2); }
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() { await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' }); }
async function fakeRequests() { return (await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json()).requests; }
const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

async function startSession() {
  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'app UI did not mount within 60s');
  return { driver, td };
}
async function endSession(session) {
  try { if (session?.driver) await session.driver.quit(); } catch {}
  try { session?.td?.kill(); } catch {}
  await sleep(3000);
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
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'app did not remount after switching to cloud');
  const s = await driver.executeScript("return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};");
  if (s.aiProvider !== 'openrouter' || !s.customEndpointUrl) throw new Error(`cloud switch did not take: ${JSON.stringify(s)}`);
}

async function go(driver, hash, readyXpath) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyXpath) await driver.wait(until.elementLocated(By.xpath(readyXpath)), 20000, `${hash} did not render`);
  else await sleep(1200);
}

// ── database reads (the app holds the write side; WAL allows a reader) ─────
let dbHandle = null;
function db() {
  if (!dbHandle) dbHandle = new DatabaseSync(TEMP_DB, { readOnly: true });
  return dbHandle;
}
function dbGet(sql, ...params) {
  try { return db().prepare(sql).get(...params); } catch { return null; }
}
function closeDb() { try { dbHandle?.close(); } catch {} dbHandle = null; }

function registerCounts(projectId) {
  const one = (t) => {
    const row = dbGet(`SELECT COUNT(*) AS n FROM ${t} WHERE project_id = ?`, projectId);
    return row ? row.n : -1;
  };
  return {
    rfis: one('rfis'),
    risks: one('project_risks'),
    submittals: one('project_submittals'),
    changeOrders: one('change_orders'),
    tasks: one('tasks'),
    notes: one('notes'),
    deliverables: one('project_deliverables'),
  };
}

// ── synthetic image corpus (never client data) ──────────────────────────────
async function writeImages() {
  const sharp = require('sharp');
  const solid = (w, h, rgb) => ({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } });
  const a = await sharp(solid(700, 620, [118, 122, 128])).png().toBuffer();
  const b = await sharp(solid(240, 200, [90, 96, 104])).png().toBuffer();
  const east = join(RUN_DIR, 'survey-view-east.png');
  const west = join(RUN_DIR, 'survey-view-west.png');
  writeFileSync(east, a);
  writeFileSync(west, b);
  return { east, west, eastBytes: a.length, westBytes: b.length };
}

async function upload(driver, kbId, filePath) {
  const res = await invoke(driver, 'dialog_parse_and_upload_file', { data: { knowledgeBaseId: kbId, filePath } });
  if (!res || !res.success) throw new Error(`upload failed for ${filePath}: ${JSON.stringify(res)}`);
  return res.document;
}

async function waitForIngest(assetIds, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const done = assetIds.every((id) => {
      const job = dbGet('SELECT status FROM ingest_jobs WHERE asset_id = ? ORDER BY rowid DESC LIMIT 1', id);
      return job && (job.status === 'completed' || job.status === 'failed');
    });
    if (done) return Date.now() - started;
    await sleep(3000);
  }
  return -1;
}

// ── Notebook chat driving ───────────────────────────────────────────────────
const CHAT_INPUT = 'textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]';

async function openNotebookWithKb(driver, kbId, kbName) {
  await driver.executeScript(`
    const raw = localStorage.getItem('kb-selection');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    parsed.state = Object.assign({}, parsed.state, { selectedKbId: arguments[0], activeAnalysisRequestId: null });
    localStorage.setItem('kb-selection', JSON.stringify(parsed));`, kbId);
  await go(driver, '#/notebook');
  await driver.wait(until.elementLocated(By.xpath(`//*[contains(text(), ${JSON.stringify(kbName)})]`)), 20000, 'notebook page did not show the KB');
  await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 20000, 'notebook chat input never appeared');
  await sleep(800);
}

async function openDocSelector(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath(
    "//button[contains(normalize-space(.), 'Öll skjöl') or contains(normalize-space(.), 'All docs')]"
  )), 15000, 'document selector button not found');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  await sleep(400);
  return btn;
}

async function selectDocByName(driver, name) {
  const input = await driver.wait(until.elementLocated(By.xpath(
    `//label[.//span[contains(text(), ${JSON.stringify(name)})]]//input[@type='checkbox']`
  )), 15000, `document ${name} not in the selector`);
  await driver.executeScript('arguments[0].click();', input);
  await sleep(400);
  return driver.executeScript('return !!arguments[0].checked;', input);
}

/** name → badge text, from the open selector. */
async function readSelectorBadges(driver) {
  return driver.executeScript(`
    const out = [];
    for (const l of [...document.querySelectorAll('label')]) {
      const span = [...l.children].find((c) => c.tagName === 'SPAN');
      const name = span ? span.textContent.trim() : '';
      if (!name) continue;
      const size = l.textContent.trim().slice(name.length).trim();
      out.push({ name, size });
    }
    return out;`);
}

async function closeDocSelector(driver) {
  // The toggle's text changed when documents were selected ("2 skjöl"/"2 docs").
  // Closing is a nicety (the panel sits ABOVE the input, it does not overlay
  // it) — never let it fail the journey.
  try {
    const btn = await driver.findElement(By.xpath(
      "//button[contains(normalize-space(.), '2 skjöl') or contains(normalize-space(.), '2 docs')]"
    ));
    await driver.executeScript('arguments[0].click();', btn);
    await driver.wait(async () => {
      try { return await driver.executeScript("return document.querySelectorAll('div.max-h-48 input[type=checkbox]').length === 0;"); }
      catch { return false; }
    }, 6000, 'selector did not close');
  } catch (err) {
    console.warn(`${TAG} note: could not close the document selector (${err.message.split('\n')[0]}) — continuing`);
  }
  await sleep(300);
}

async function notebookChat(driver, text, timeoutMs = 180000) {
  const ta = await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 15000, 'chat input missing');
  await driver.executeScript(
    `const t = arguments[0];
     t.scrollIntoView({ block: 'center' });
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(t, arguments[1]);
     t.dispatchEvent(new Event('input', { bubbles: true }));`,
    ta, text);
  await sleep(300);
  const send = await driver.wait(until.elementLocated(By.css(
    'button[aria-label="Senda skilaboð"], button[aria-label="Send message"]'
  )), 10000, 'send button not found');
  const t0 = Date.now();
  await driver.executeScript('arguments[0].click();', send);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 10000, 'chat did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  return Date.now() - t0;
}

const PROMPT = [
  'Create a NEW WORK PRODUCT / ARTIFACT.',
  '',
  'Artifact type:',
  'freeform_professional',
  '',
  'Artifact title:',
  'Wall Demolition — Existing Conditions Survey',
  '',
  'Base it on the visual analysis of the two selected Notebook images.',
  '',
  'This is explicitly an ARTIFACT CREATION request.',
  '',
  'Actually CREATE the Work Product Artifact.',
  '',
  'Do not merely return the analysis in the Results panel.',
  '',
  'Do NOT create or modify Tasks, RFIs, Risks, Decisions, Deliverables, Contacts, or any other project register.',
].join('\n');

const EDIT_PROMPT = 'Uppfærðu skjalið Wall Demolition — Existing Conditions Survey og bættu við kafla um niðurrifsröð.';

// ════════════════════════════════════════════════════════════════════════════
async function main() {
  preflight();
  rmSync(RUN_DIR, { recursive: true, force: true });
  mkdirSync(RUN_DIR, { recursive: true });
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(500);

  let session = null;
  let profileSnapshot = null;
  const ids = {};
  try {
    const images = await writeImages();
    check('0-fixtures', images.eastBytes > 0 && images.westBytes > 0,
      `synthetic views written (${images.eastBytes} B / ${images.westBytes} B)`);

    // ═══════════════════════════ SESSION 1 ═══════════════════════════════════
    session = await startSession();
    let driver = session.driver;
    profileSnapshot = await snapshotLocalStorage(driver);
    await useCloudFake(driver);

    const P = await invoke(driver, 'project_create', { data: { name: 'E2E Survey — Framleiðslugólf', status: 'active' } });
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'E2E Survey KB', description: 'e2e' } });
    ids.kb = kb.id;
    await invoke(driver, 'project_link_knowledge_base', { projectId: P.id, knowledgeBaseId: kb.id });

    const t0 = Date.now();
    const docEast = await upload(driver, kb.id, images.east);
    const docWest = await upload(driver, kb.id, images.west);
    timings.uploadMs = Date.now() - t0;
    // The vision worker is NOT part of this harness's contract: the documents
    // are selected by name, the size badge reads the stored byte size, and the
    // model is a stand-in. Give the ingest a short window (its progress is
    // recorded) and never let a busy CPU vision queue block the journey — the
    // REAL qwen proof is the live acceptance, against ingestion already done
    // in the real database.
    timings.ingestMs = await waitForIngest(
      [docEast?.metadata?.assetId, docWest?.metadata?.assetId].filter(Boolean),
      30000
    );
    const sizeEast = docEast?.metadata?.size;
    const sizeWest = docWest?.metadata?.size;
    check('0-upload', sizeEast === images.eastBytes && sizeWest === images.westBytes,
      `stored byte sizes match the files on disk (${sizeEast} / ${sizeWest})`);

    const before = registerCounts(P.id);

    // ── A/B: the artifact turn over the two selected images ─────────────────
    await openNotebookWithKb(driver, kb.id, kb.name);
    await openDocSelector(driver);
    const selEast = await selectDocByName(driver, docEast.name);
    const selWest = await selectDocByName(driver, docWest.name);
    check('A-select', selEast && selWest, 'both documents are selected in the chat panel');

    // D — the size display, in the selector of the built app
    const badges = await readSelectorBadges(driver);
    const badgeEast = badges.find((b) => b.name.includes(docEast.name))?.size || '';
    const badgeWest = badges.find((b) => b.name.includes(docWest.name))?.size || '';
    check('D-size', badgeEast === formatByteSize(sizeEast),
      `east badge reads the real file size (${badgeEast} === ${formatByteSize(sizeEast)})`);
    check('D-size', badgeWest === formatByteSize(sizeWest),
      `west badge reads the real file size (${badgeWest} === ${formatByteSize(sizeWest)})`);
    check('D-size', !/^0\s*KB$/i.test(badgeEast) && !/^0\s*KB$/i.test(badgeWest), 'neither badge reads "0KB"');

    await closeDocSelector(driver);

    await fakeReset();
    await fakeQueue(
      'Ég bý til skjalið.\n' + action('create_artifact', {
        title: 'Wall Demolition — Existing Conditions Survey',
        artifactType: 'freeform_professional',
        blocks: [
          { id: 'h1', type: 'heading', level: 1, text: 'Existing Conditions Inventory' },
          { id: 'p1', type: 'paragraph', text: 'A metallic linear service is visible at lower wall level. It may be pipework or conduit.' },
          { id: 'l1', type: 'bullet_list', items: [{ id: 'i1', text: 'UNKNOWN — IDENTIFICATION REQUIRED: the linear service type and operating status.' }] },
        ],
      }),
      'Skjalið er tilbúið sem drög.',
    );
    timings.artifactTurnMs = await notebookChat(driver, PROMPT);
    await sleep(1500);

    // ── A: what the model was actually shown ────────────────────────────────
    const reqs = await fakeRequests();
    const chatReqs = reqs.filter((r) => String(r.path).includes('chat/completions'));
    const last = chatReqs[chatReqs.length - 1];
    const messageText = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''));
    const userTexts = (last?.body?.messages || []).filter((m) => m.role === 'user').map(messageText);
    const systemTexts = (last?.body?.messages || []).filter((m) => m.role === 'system').map(messageText);
    const allUser = userTexts.join('\n');
    const allSystem = systemTexts.join('\n');
    check('A-instruction', allUser.includes('THIS REQUEST ALSO ASKS FOR A DURABLE WORK PRODUCT'),
      'the create instruction replaced the read-only instruction in the turn message');
    check('A-instruction', !/Do NOT use action blocks or tool calls/i.test(allUser) && !/<RESULT>/.test(allUser),
      'the prohibition and the <RESULT> template are GONE from the message');
    check('A-instruction', allUser.includes('VISUAL EVIDENCE DISCIPLINE'),
      'the visual evidence discipline was appended for the visual sources');
    check('A-instruction', allSystem.includes('durable project work product') && allSystem.includes('Emit `blocks` in the canonical shape'),
      'the capability line instructs creation and states the canonical block shape');

    // ── B: the write happened, exactly once, in the right project ───────────
    const arts = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
    const created = arts.filter((a) => a.title.includes('Existing Conditions Survey'));
    check('B-artifact', created.length === 1, `exactly ONE artifact was created (${created.length})`);
    if (created[0]) {
      const detail = await invoke(driver, 'artifact_get', { id: created[0].id });
      const manifest = detail?.revision?.sourceManifest || [];
      // A notebook document is provenance type `source` in the app's entity
      // vocabulary; the two ids are the documents this turn was built from.
      const keys = new Set(manifest.map((m) => `${m.sourceType}:${m.sourceId}`));
      check('B-provenance', keys.has(`source:${docEast.id}`) && keys.has(`source:${docWest.id}`),
        `the revision names both source images (${[...keys].join(', ')})`);
      check('B-blocks', (detail?.revision?.blocks || []).length > 0, 'the revision holds the model\'s blocks');
      ids.artifact = created[0].id;
    }
    const after = registerCounts(P.id);
    check('B-registers', JSON.stringify(before) === JSON.stringify(after),
      'zero canonical register rows were created or changed');
    const bodyText = await driver.executeScript('return document.body.innerText;');
    check('B-panel', !/Analysis complete — results shown in results panel/i.test(bodyText),
      'the Results panel did not substitute for the requested document');

    // ── C: a write-shaped answer that performs nothing gets the artifact notice
    await fakeQueue('Ég myndi bæta við kafla um niðurrifsröð.');
    timings.correctionTurnMs = await notebookChat(driver, EDIT_PROMPT);
    await sleep(1000);
    const body2 = await driver.executeScript('return document.body.innerText;');
    check('C-correction', /Work Product|vinnuskjal/i.test(body2) && /did not create it|bjó það ekki til/i.test(body2),
      'the correction names the Work Product as not created');
    check('C-correction', !/reference number or the exact title of the row|númerið eða nákvæmt heiti færslunnar/i.test(body2),
      'the correction never asks for a register row');
    check('C-correction', /Nothing was changed\./.test(body2), 'the wasApplied contract sentence is present');

    // ═══════════════════════════ RESTART ═════════════════════════════════════
    await restoreLocalStorage(driver, profileSnapshot);
    profileSnapshot = null;
    closeDb();
    await endSession(session);
    session = await startSession();
    driver = session.driver;
    profileSnapshot = await snapshotLocalStorage(driver);
    if (ids.artifact) {
      const again = await invoke(driver, 'artifact_get', { id: ids.artifact });
      const manifest = again?.revision?.sourceManifest || [];
      check('R-restart', (again?.summary?.id || '') === ids.artifact, 'the artifact survives a full process restart');
      check('R-restart', manifest.some((m) => m.sourceType === 'source'),
        'its provenance survives the restart');
    } else {
      check('R-restart', false, 'no artifact id to re-open');
    }
  } catch (err) {
    failures.push(`[fatal] ${err && err.stack ? err.stack : err}`);
    console.error(`${TAG} fatal: ${err && err.stack ? err.stack : err}`);
  } finally {
    try { if (session && profileSnapshot) await restoreLocalStorage(session.driver, profileSnapshot); } catch {}
    try { await endSession(session); } catch {}
    try { closeDb(); } catch {}
    try { fake.kill(); } catch {}
  }

  console.log(`\n${TAG} assertions=${assertions} failures=${failures.length} timings=${JSON.stringify(timings)}`);
  if (failures.length) {
    console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`${TAG} ALL PASSED`);
  process.exit(0);
}

main();
