/**
 * Native artifact journey (3.69.1) — the gaps the 3.69.0 report admitted, and
 * the defects the independent review found, exercised against the BUILT app.
 *
 * Same chain as atlas-e2e.mjs (tauri-driver → msedgedriver → the release exe)
 * with only the MODEL replaced by the deterministic fake server. One isolated
 * database, TWO application sessions: session 2 is a genuine process restart on
 * the same file, not a page reload.
 *
 *   Session 1
 *     1  global chat: "Búðu til framkvæmdaáætlun fyrir <project>" lands in the
 *        NAMED project; the model was shown the project's records before it
 *        wrote; the stored sources are exactly what it was shown
 *     2  an unresolvable project name creates nothing anywhere
 *     3  a FROZEN project: create refused; its document can be READ; editing /
 *        publishing it by title from global chat (no project in scope) refused
 *     4  the workspace never overwrites an edit it did not show: typing on top
 *        of a document that moved (CAS refusal) → conflict banner, revision 2
 *        intact; "load latest" shows it; a clean editor adopts a new revision
 *     5  large-edit preview through the real chat card: renders, changes nothing;
 *        dismiss changes nothing; apply appends exactly one revision; a stale
 *        preview and a preview on a project frozen after it was proposed are
 *        both refused at apply time
 *     6  publication: 01 through the real button; typing afterwards APPENDS a
 *        working revision and never rewrites the published one (file bytes,
 *        hash and revision all unchanged); 02 coexists with 01
 *     7  tasks from the document: exactly-once, in the artifact's project
 *   Session 2 (restart, same database)
 *     8  the artifact reopens from the Notebook with its content, history,
 *        publications and labelled sources; links render labels, never ids
 *     9  the frozen project is still refused
 *
 * Run: node .e2e-tauri/artifact-journey.mjs   (needs a fresh release build)
 */
import { spawn, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import JSZip from 'jszip';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[artifact-journey]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = process.env.GNN_APP_EXE || join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_artifact_journey_${process.pid}.db`);
/**
 * v3.79.23 triage — the disposable run root. `run-journey.ps1` redirects
 * TEMP/TMP (and the app's GUNNARS_DATA_DIR) here, so `os.tmpdir()` IS the
 * isolated root. Everything this harness writes — the SQLite database, the
 * WebView2 profile, the evidence file — stays inside it. Nothing here ever
 * resolves to the production `%APPDATA%\com.gunnar.notebook*`.
 */
const RUN_ROOT = dirname(TEMP_DB);
const EVIDENCE_JSON = join(RUN_ROOT, `journey-evidence-${process.pid}.json`);
const WEBVIEW2_PROFILE = join(RUN_ROOT, `webview2_${process.pid}`);
const FAKE_MODEL_PORT = 18080;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 3.79.0 — a real 4×4 PNG. It is uploaded through the REAL command, copied into
 * app-owned storage, embedded as `visual_evidence` and published into the DOCX —
 * so the native run proves the whole path with actual image bytes, not a label.
 */
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4oaEBRwzEcQDRQxGBSNLB6wAAAABJRU5ErkJggg==';

const failures = [];
let assertions = 0;
const timings = {};
/** Passive diagnostics captured on failure — never required to make a check pass. */
const diagnostics = {};
function check(step, condition, message) {
  assertions += 1;
  if (condition) console.log(`${TAG}   ✓ ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   ❌ ${step}: ${message}`);
  }
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`${TAG} msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer} — major mismatch.`);
      process.exit(2);
    }
  } catch (err) {
    console.warn(`${TAG} could not verify driver/runtime versions: ${err.message}`);
  }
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
  const t0 = Date.now();
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DB_PATH: TEMP_DB,
      GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE,
      // The WebView2 profile (localStorage, IndexedDB) is a mutable path too.
      // `paths::webview_profile_choice` LEAVES an inherited override untouched,
      // so naming a disposable folder here isolates the profile into the run
      // root without touching the user's real one. If a future build ignores
      // the override the snapshot/restore below still protects the user profile.
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW2_PROFILE,
    },
    label: 'artifact-journey',
    mountTimeoutMs: 60000,
  });
  timings.bootMs = Date.now() - t0;
  return session;
}
async function endSession(session) {
  if (!session) return;
  const q = await session.stop();
  if (!q.ok) console.error(`${TAG} session did not reach quiescence: ${JSON.stringify(q.detail)}`);
}

async function setLifecycle(driver, id, lifecycle) {
  const row = await invoke(driver, 'project_lifecycle_set', { id, lifecycle, changedBy: 'e2e', note: 'e2e' });
  if (row?.lifecycle !== lifecycle) throw new Error(`lifecycle ${lifecycle} did not take on ${id}`);
}

/**
 * The release exe runs on the app's REAL WebView2 profile, so its localStorage
 * is the user's. Snapshot every key before the first write and put them back
 * before the last session quits — a harness must leave no trace there.
 */
async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}

/**
 * The Settings UI's two owners, written to agree, and PROVEN to have taken.
 * The autonomous loop and both Outlook watchers are switched OFF for the run: a
 * background cycle would consume the fake model's queued replies out of order,
 * and the inbox watcher would read the real mailbox into the disposable DB.
 */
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
const projectReady = (name) => `//h1[contains(text(), ${JSON.stringify(name)})]`;

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000);
  await driver.wait(until.elementIsVisible(ta), 10000);
}

/** The global chat's textarea — the first one outside the artifact editor (atlas-e2e's rule). */
async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    const inEditor = await driver.executeScript("return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');", a);
    if (!inEditor) return a;
  }
  throw new Error('no chat textarea');
}

async function chat(driver, text, timeoutMs = 45000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 5000, message: 'chat did not start' });
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  return Date.now() - t0;
}

/** The newest assistant bubble in the global chat — what the user actually read. */
async function lastAnswer(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

/**
 * Capture the assistant's answer for a turn that was EXPECTED to change something
 * but may have been refused (v3.79.23 triage). A refusal carries its reason in
 * the answer; without it a failed assertion has no cause. Passive: it never
 * affects any check.
 */
async function recordAnswer(driver, key) {
  try { diagnostics[key] = String((await lastAnswer(driver)) || '').slice(0, 500); }
  catch { diagnostics[key] = '(unreadable)'; }
}

/** An artifact revision's source manifest, whatever shape the wire gave it. */
function manifestOf(detail) {
  const raw = detail?.revision?.sourceManifest;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  return [];
}

async function openWorkspaceArtifact(driver, artifactId) {
  await go(driver, '#/notebook');
  await driver.wait(until.elementLocated(By.css('[data-testid="nb-artifacts-tab"]')), 15000, 'no Notebook artifacts tab');
  await driver.executeScript(`document.querySelector('[data-testid="nb-artifacts-tab"]').click();`);
  const row = await driver.wait(until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${artifactId}"]`)), 15000,
    `artifact ${artifactId} not listed in the workspace`);
  await driver.executeScript('arguments[0].click()', row);
  await driver.wait(until.elementLocated(By.css('[data-testid="artifact-back"]')), 10000, 'the artifact did not open');
  await sleep(600);
}

async function typeIntoFirstParagraph(driver, text) {
  await driver.executeScript(
    `const t = document.querySelector('[data-testid="artifact-block"][data-block-type="paragraph"] textarea');
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(t, arguments[0]);
     t.dispatchEvent(new Event('input', { bubbles: true }));`, text);
}

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * GUNNARS_DB_PATH isolates the DATABASE only: a publication's file is written to
 * the app-data library folder. With GUNNARS_DATA_DIR set (the run root) the app
 * relocates its whole data root, so the library lives at `<root>/library` — the
 * OLD code resolved `%APPDATA%\com.gunnar.notebook\library` (the user's real
 * library) and is deliberately gone. Remove only folders under the ISOLATED
 * root, by kub id, and refuse outright when the root is unknown.
 */
function removeLibraryFolders(kbIds, tag) {
  const appRoot = process.env.GUNNARS_DATA_DIR;
  if (!appRoot) { console.error(`${tag} refusing library cleanup: GUNNARS_DATA_DIR is not set`); return; }
  const root = join(appRoot, 'library');
  for (const id of kbIds) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) continue;
    const dir = join(root, id);
    if (existsSync(dir)) { rmSync(dir, { recursive: true, force: true }); console.log(`${tag} removed test library folder ${id}`); }
  }
}

/** Every mutable path this run resolves, so isolation is auditable afterwards. */
function resolvedPaths() {
  const appRoot = process.env.GUNNARS_DATA_DIR || '';
  return {
    repo: REPO,
    appExe: APP_EXE,
    dataRoot: appRoot || '(unset — GUNNARS_DATA_DIR not set)',
    temp: process.env.TEMP || '',
    tmp: process.env.TMP || '',
    sqlite: TEMP_DB,
    runRoot: RUN_ROOT,
    webviewProfile: WEBVIEW2_PROFILE,
    libraryRoot: appRoot ? join(appRoot, 'library') : '(unresolved — GUNNARS_DATA_DIR not set)',
    backupsRoot: appRoot ? join(appRoot, 'backups') : '',
    logsRoot: appRoot ? join(appRoot, 'logs') : '',
    sourceAssetsRoot: appRoot ? join(appRoot, 'source_assets') : '',
    acceptanceMarker: process.env.GNN_ACCEPTANCE_MODE || '',
    isolated: Boolean(appRoot),
  };
}

/** Written on EVERY exit (pass or fail). Failure evidence is never destroyed. */
function writeEvidence() {
  try {
    writeFileSync(EVIDENCE_JSON, JSON.stringify({
      when: new Date().toISOString(),
      exitCode: failures.length ? 1 : 0,
      assertions,
      failureCount: failures.length,
      failures,
      timings,
      paths: resolvedPaths(),
      diagnostics,
    }, null, 2));
    console.log(`${TAG} evidence written to ${EVIDENCE_JSON}`);
  } catch (e) {
    console.error(`${TAG} could not write evidence: ${e?.message || e}`);
  }
}


// ════════════════════════════════════════════════════════════════════════════
async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(500);

  let session = null;
  let profileSnapshot = null;
  const ids = {};
  try {
    // ═══════════════════════════ SESSION 1 ═══════════════════════════════════
    session = await startSession();
    let driver = session.driver;
    profileSnapshot = await snapshotLocalStorage(driver);
    await useCloudFake(driver);

    const P = await invoke(driver, 'project_create', { data: { name: 'E2E Journey — Framleiðslugólf', status: 'active' } });
    const P2 = await invoke(driver, 'project_create', { data: { name: 'E2E Journey — Annað verkefni', status: 'active' } });
    const PF = await invoke(driver, 'project_create', { data: { name: 'E2E Journey — Frosið', status: 'active' } });
    await setLifecycle(driver, PF.id, 'frozen');
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'E2E Journey KB', description: 'e2e' } });
    ids.kbs = [kb.id];
    await invoke(driver, 'project_link_knowledge_base', { projectId: P.id, knowledgeBaseId: kb.id });
    const rfi = await invoke(driver, 'rfi_create', {
      data: { projectId: P.id, rfiNo: 'RFI-031', subject: 'Undirstöður við lyftugryfju', question: 'Staðfestið járnbendingu við lyftugryfju', status: 'under_review' },
    });
    const decoy = await invoke(driver, 'rfi_create', {
      data: { projectId: P2.id, rfiNo: 'RFI-031', subject: 'DECOY brúarstöpull', question: 'Annað verkefni', status: 'under_review' },
    });
    await invoke(driver, 'task_create', { data: { projectId: P.id, title: 'Rafmagnsrof í sal 2', status: 'todo' } });
    const frozenDoc = await invoke(driver, 'artifact_create', {
      data: { projectId: PF.id, title: 'Frosin áætlun', artifactType: 'execution_plan',
        blocks: [{ id: 'h', type: 'heading', level: 1, text: 'Frosin áætlun' }, { id: 'p', type: 'paragraph', text: 'Óbreytt.' }] },
    });
    const lifecycleRow = await invoke(driver, 'project_get', { id: PF.id });
    check('0-setup', lifecycleRow?.lifecycle === 'frozen', `the frozen fixture is frozen (${lifecycleRow?.lifecycle})`);

    // ── 1. Global chat, named project ────────────────────────────────────────
    await go(driver, '#/');
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue(
      'Bý til áætlunina.\n' + action('create_artifact', {
        title: 'Framkvæmdaáætlun — framleiðslugólf',
        artifactType: 'execution_plan',
        blocks: [
          { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
          { id: 'p1', type: 'paragraph', text: 'Einangrun lagna og rafmagnsrof.' },
          { id: 'e1', type: 'entity_reference', entityType: 'rfi', entityId: rfi.id },
          { id: 'h2', type: 'heading', level: 1, text: 'Niðurrif' },
          { id: 'n1', type: 'numbered_list', items: [{ id: 'a', text: 'Rífa vegg' }, { id: 'b', text: 'Fjarlægja lagnir' }] },
          { id: 'h3', type: 'heading', level: 1, text: 'Framkvæmdir' },
          { id: 't1', type: 'table', columns: ['Aðgerð', 'Ábyrgð'], rows: [{ id: 'r1', cells: ['Panta krana', 'Jón'] }, { id: 'r2', cells: ['Rafmagnsrof', ''] }] },
        ],
      }),
      'Áætlunin er tilbúin sem drög.',
    );
    timings.globalCreateTurnMs = await chat(driver, `Búðu til framkvæmdaáætlun fyrir ${P.name}`);
    const inP = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
    const inP2 = (await invoke(driver, 'artifact_list', { projectId: P2.id })) || [];
    const plan = inP.find((a) => a.title.includes('framleiðslugólf'));
    check('1-global', !!plan, 'the plan landed in the NAMED project from global chat');
    check('1-global', inP2.length === 0, 'nothing landed in the other project');
    // The confirmation must reach the LIVE chat, not only the stored history: a
    // model-driven write's response metadata is what carries the app-verified
    // line (and the preview card), and it must render without a remount.
    const liveVerified = await driver.executeScript("const n=[...document.querySelectorAll('div.justify-start')].pop(); return !!(n && n.querySelector('[data-verified]'));");
    check('1-verified', liveVerified, 'the app-verified confirmation rendered live in the chat');
    ids.plan = plan?.id;
    const req = (await fakeRequests()).find((r) => JSON.stringify(r).includes('Project knowledge for this document'));
    const reqText = JSON.stringify(req ?? {});
    check('1-grounding', !!req, 'the model was shown the project knowledge BEFORE it wrote');
    check('1-grounding', reqText.includes(rfi.id) && reqText.includes('lyftugryfju'), 'the RFI (with its question) was in front of the model');
    check('1-grounding', !reqText.includes('DECOY'), "the other project's same-numbered RFI was not");
    const planDetail = plan ? await invoke(driver, 'artifact_get', { id: plan.id }) : null;
    const manifest = planDetail?.revision?.sourceManifest || [];
    check('1-provenance', manifest.length > 0 && manifest.every((m) => reqText.includes(m.sourceId)),
      `every recorded source (${manifest.length}) was actually in front of the model`);
    check('1-provenance', manifest.every((m) => typeof m.label === 'string' && m.label.length > 0), 'every source carries a label');

    // ── 2. Unresolvable project name creates nothing ───────────────────────
    await fakeReset();
    await fakeQueue(action('create_artifact', { title: 'Ætti ekki að verða til', artifactType: 'checklist', blocks: [{ id: 'h', type: 'heading', level: 1, text: 'X' }] }), 'Búið.');
    await chat(driver, 'Búðu til gátlista fyrir verkefnið Zzyzx Qwerty Ekkitil');
    const all = (await invoke(driver, 'artifact_list', { projectId: null })) || [];
    check('2-unresolved', !all.some((a) => a.title.includes('Ætti ekki')), 'an unresolvable project name created nothing anywhere');

    // ── 3. Frozen project ─────────────────────────────────────────────────
    await fakeReset();
    await fakeQueue(action('read_artifact', { targetName: 'Frosin áætlun' }), 'Hér er efnið.');
    await chat(driver, 'Hvað stendur í Frosin áætlun?');
    const readReq = (await fakeRequests()).map((r) => JSON.stringify(r)).join(' ');
    const readAnswer = await lastAnswer(driver);
    check('3-frozen', readReq.includes('Óbreytt') || readAnswer.includes('Óbreytt'),
      `a frozen project's document can still be READ (answer: ${JSON.stringify(readAnswer.slice(0, 300))})`);
    await fakeReset();
    await fakeQueue(action('publish_artifact', { targetName: 'Frosin áætlun' }), 'Gefið út.');
    await chat(driver, 'Gefðu út Frosin áætlun sem formlegt skjal');
    const frozenPublishAnswer = await lastAnswer(driver);
    await fakeReset();
    await fakeQueue(action('edit_artifact', { targetName: 'Frosin áætlun', ops: [{ op: 'set_title', title: 'Breytt' }] }), 'Breytt.');
    await chat(driver, 'Breyttu titlinum á Frosin áætlun');
    const frozenEditAnswer = await lastAnswer(driver);
    const frozenAfter = await invoke(driver, 'artifact_get', { id: frozenDoc.summary.id });
    check('3-frozen', frozenAfter.summary.currentRevisionNumber === 1 && frozenAfter.summary.title === 'Frosin áætlun',
      'editing a frozen project\'s document by title from global chat was refused');
    // Non-vacuous: the refusal must be the LIFECYCLE reason, not a
    // missing-artifact authority refusal. The document exists and is named
    // exactly ("Frosin áætlun"), so a target miss is impossible; the answer must
    // carry the lifecycle refusal wording ("… is frozen …"), which a bare
    // "Nothing was changed" does not.
    check('3-frozen', /is frozen|er frosið/i.test(frozenEditAnswer),
      `editing was refused for the LIFECYCLE reason (${JSON.stringify(frozenEditAnswer.slice(0, 160))})`);
    check('3-frozen', /is frozen|er frosið/i.test(frozenPublishAnswer),
      `publishing was refused for the LIFECYCLE reason (${JSON.stringify(frozenPublishAnswer.slice(0, 160))})`);
    check('3-frozen', (frozenAfter.publications || []).length === 0, 'publishing it was refused');
    await go(driver, `#/projects/${PF.id}`, projectReady(PF.name));
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue(action('create_artifact', { title: 'Ný í frosnu', artifactType: 'checklist', blocks: [{ id: 'h', type: 'heading', level: 1, text: 'X' }] }), 'Búið.');
    await chat(driver, 'Búðu til gátlista');
    check('3-frozen', ((await invoke(driver, 'artifact_list', { projectId: PF.id })) || []).length === 1, 'creating in a frozen project was refused');

    // ── 4. The workspace never overwrites what it did not show ────────────
    if (ids.plan) {
      await openWorkspaceArtifact(driver, ids.plan);
      const base = await invoke(driver, 'artifact_get', { id: ids.plan });
      await typeIntoFirstParagraph(driver, 'Mín innsláttur sem má ekki skrifa yfir Atlas.');
      // Atlas changes the document through another path while the typing is
      // still in the 1.5 s autosave window (no renderer event reaches the editor).
      const paraId = base.revision.blocks.find((b) => b.type === 'paragraph')?.id;
      const withPara = (blocks, text) => blocks.map((b) => (b.id === paraId ? { ...b, text } : b));
      await invoke(driver, 'artifact_update', {
        data: { id: ids.plan, blocks: withPara(base.revision.blocks, 'Atlas: rafmagnsrof FYRST.'), changeSummary: 'Atlas edit', createdBy: 'atlas' },
      });
      await sleep(3000);
      const afterRace = await invoke(driver, 'artifact_get', { id: ids.plan });
      check('4-cas', afterRace.revision.blocks.find((b) => b.id === paraId)?.text === 'Atlas: rafmagnsrof FYRST.',
        "the editor's stale autosave did NOT overwrite Atlas's revision");
      check('4-cas', (await driver.findElements(By.css('[data-testid="artifact-conflict"]'))).length === 1, 'the conflict is shown to the user');
      await driver.executeScript(`document.querySelector('[data-testid="artifact-conflict-reload"]').click();`);
      await sleep(900);
      const shown = await driver.executeScript(`return document.querySelector('[data-testid="artifact-block"][data-block-type="paragraph"] textarea').value;`);
      check('4-cas', shown === 'Atlas: rafmagnsrof FYRST.', '"load latest" shows the stored revision');
      // A clean editor adopts an external revision on its own.
      const again = await invoke(driver, 'artifact_get', { id: ids.plan });
      await invoke(driver, 'artifact_update', {
        data: { id: ids.plan, blocks: withPara(again.revision.blocks, 'Atlas önnur útgáfa.'), createdBy: 'atlas' },
      });
      await driver.executeScript(`window.dispatchEvent(new CustomEvent('gunnars:data-changed', { detail: { type: 'artifact', action: 'update', id: arguments[0], origin: 'atlas' } }));`, ids.plan);
      await sleep(1500);
      const adopted = await driver.executeScript(`return document.querySelector('[data-testid="artifact-block"][data-block-type="paragraph"] textarea').value;`);
      check('4-adopt', adopted === 'Atlas önnur útgáfa.', `a clean editor adopted the new revision ("${adopted}")`);
      // The editor shows labels, never ids.
      const linkText = await driver.executeScript(`return [...document.querySelectorAll('[data-testid="artifact-link-label"]')].map(e => e.textContent).join('|');`);
      check('4-labels', linkText.includes('RFI-031') && !linkText.includes(rfi.id), `links render labels ("${linkText}")`);

      // An edit asked in the Notebook chat with the document OPEN: the model must
      // be shown that document's block ids — a structured patch cannot name a
      // block it has never seen (found live: every edit guessed ids or stalled).
      const nbInput = await driver.wait(
        until.elementLocated(By.css('textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]')),
        15000, 'no Notebook chat input');
      await fakeReset();
      await fakeQueue('Í lagi.');
      await driver.executeScript(`
        const t = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(t, arguments[1]); t.dispatchEvent(new Event('input', { bubbles: true }));`,
        nbInput, 'Færðu rafmagnsrof fremst í undirbúninginn.');
      await nbInput.sendKeys(Key.ENTER);
      // NOTE: this is the NOTEBOOK input (EnhancedChatPanel), whose `loading` is
      // store-driven and becomes true AFTER the synchronous input-clear — so the
      // durable input-clear signal used for the global chat is NOT safe here.
      // Kept as the original best-effort start (its timeout is swallowed).
      await driver.wait(async () => (await nbInput.getAttribute('disabled')) !== null, 5000).catch(() => undefined);
      await driver.wait(async () => (await nbInput.getAttribute('disabled')) === null, 45000);
      const editReq = (await fakeRequests()).map((r) => JSON.stringify(r)).join(' ');
      const openDoc = await invoke(driver, 'artifact_get', { id: ids.plan });
      const aBlockId = openDoc.revision.blocks.find((b) => b.type === 'paragraph')?.id;
      check('4-open-doc', editReq.includes('The document open on screen') && editReq.includes(`[${aBlockId}]`),
        `an edit turn is shown the open document with its block ids ([${aBlockId}])`);
      await driver.executeScript(`document.querySelector('[data-testid="artifact-back"]').click();`);
      await sleep(800);
    }

    // ── 5. Large-edit preview through the real chat card ──────────────────
    const bigBlocks = [{ id: 'h', type: 'heading', level: 1, text: 'Langt skjal' }];
    for (let i = 1; i <= 12; i++) bigBlocks.push({ id: `p${i}`, type: 'paragraph', text: `Málsgrein ${i}.` });
    const big = await invoke(driver, 'artifact_create', { data: { projectId: P.id, title: 'Langt skjal', artifactType: 'freeform_professional', blocks: bigBlocks } });
    ids.big = big.summary.id;
    // Four deletions is "large" (assessEditSize). Each later proposal names
    // blocks that still exist, so it is refused for the reason under test and
    // not because its patch no longer applies.
    const deleting = (blockIds) => blockIds.map((blockId) => ({ op: 'delete_block', blockId }));
    await go(driver, `#/projects/${P.id}`, projectReady(P.name));
    await openAtlas(driver);
    // v3.79.23 triage — the request must name the document's CURRENT title. The
    // app resolves the named document deterministically; after the 5-stale
    // rename the old title matches nothing, so a follow-up request using it is
    // refused for "the document named does not exist" — a correct fail-closed
    // refusal, not the freeze behaviour under test. Track the live title.
    let bigTitle = 'Langt skjal';
    const previewTurn = async (blockIds = ['p1', 'p2', 'p3', 'p4', 'p5']) => {
      await fakeReset();
      await fakeQueue(action('edit_artifact', { id: ids.big, summary: 'Stytti skjalið', ops: deleting(blockIds) }), 'Tillaga er tilbúin.');
      await chat(driver, `Styttu ${bigTitle}: fjarlægðu fyrstu fimm málsgreinarnar`);
      const cards = await driver.findElements(By.css(`[data-testid="artifact-edit-preview"][data-artifact-id="${ids.big}"]`));
      if (cards.length === 0) console.error(`${TAG}   (no card — answer: ${JSON.stringify((await lastAnswer(driver)).slice(0, 500))})`);
      return cards[cards.length - 1];
    };
    const revOf = async () => (await invoke(driver, 'artifact_get', { id: ids.big })).summary.currentRevisionNumber;

    let card = await previewTurn();
    check('5-preview', !!card, 'a large edit renders the preview card');
    check('5-preview', (await revOf()) === 1, 'the preview changed NOTHING');
    if (card) await driver.executeScript('arguments[0].querySelector(\'[data-testid="artifact-preview-dismiss"]\').click()', card);
    await sleep(600);
    check('5-preview', (await revOf()) === 1, 'dismissing changed nothing');

    card = await previewTurn();
    if (card) await driver.executeScript('arguments[0].querySelector(\'[data-testid="artifact-preview-apply"]\').click()', card);
    await sleep(1500);
    const applied = await invoke(driver, 'artifact_get', { id: ids.big });
    check('5-apply', applied.summary.currentRevisionNumber === 2, 'apply appended exactly ONE revision');
    check('5-apply', applied.revision.blocks.length === 8 && !applied.revision.blocks.some((b) => b.id === 'p1'), 'the previewed deletions are what was applied');

    const later = ['p6', 'p7', 'p8', 'p9'];
    card = await previewTurn(later);
    check('5-stale', !!card, 'a second large proposal renders its card');
    await invoke(driver, 'artifact_update', { data: { id: ids.big, title: 'Langt skjal (breytt)', changeSummary: 'moved on', createdBy: 'user' } });
    bigTitle = 'Langt skjal (breytt)';
    if (card) await driver.executeScript('arguments[0].querySelector(\'[data-testid="artifact-preview-apply"]\').click()', card);
    await sleep(1500);
    const afterStale = await invoke(driver, 'artifact_get', { id: ids.big });
    check('5-stale', afterStale.summary.currentRevisionNumber === 3 && afterStale.revision.blocks.some((b) => b.id === 'p6'),
      'a preview against a revision that has moved on is REFUSED at apply');

    card = await previewTurn(later);
    check('5-lifecycle', !!card, 'a third large proposal renders its card');
    await setLifecycle(driver, P.id, 'frozen');
    if (card) await driver.executeScript('arguments[0].querySelector(\'[data-testid="artifact-preview-apply"]\').click()', card);
    await sleep(1500);
    check('5-lifecycle', (await revOf()) === 3, 'a preview applied AFTER the project was frozen is refused — authority revalidated at write time');
    await setLifecycle(driver, P.id, 'active');

    // ── 5b. Preview-applied provenance (3.76.1, adversarial pre-review) ────
    // An edit big enough to PREVIEW must keep the provenance it adds. Found on
    // 3.75.x: the Apply card forwarded no manifest, so `artifact_update` carried
    // the (empty) current manifest forward and the revision recorded NOTHING of
    // what the edit drew from. 3.76.1 forwards the manifest the executor
    // computed at proposal time; this drives the whole chain — seed, proposal,
    // Apply control, Rust append — and session 2 re-asserts it after a restart.
    const provContact = await invoke(driver, 'contact_create', {
      data: { name: 'E2E Rafvirki', company: 'Verkís', projects: [P.id] },
    });
    ids.provContactId = provContact.id;
    const provAttachment = {
      sourceType: 'communication',
      sourceId: 'e2e-prov-comm',
      label: 'Structural-note.pdf',
      at: Date.UTC(2026, 8, 26, 10, 0),
      note: 'attachment read in this conversation',
      attachment: {
        attachmentIndex: 0,
        fileName: 'Structural-note.pdf',
        format: 'pdf',
        sizeBytes: 1234,
        contentSha256: 'a'.repeat(64),
      },
    };
    const prov = await invoke(driver, 'artifact_create', {
      data: {
        projectId: P.id,
        title: 'Provenance plan',
        artifactType: 'execution_plan',
        blocks: [
          { id: 'q1', type: 'paragraph', text: 'Fyrri málsgrein um framleiðslugólf.' },
          { id: 'q2', type: 'paragraph', text: 'Seinni málsgrein um burðarvirkið.' },
        ],
        sourceManifest: [provAttachment],
      },
    });
    ids.prov = prov.summary.id;
    const provBefore = await invoke(driver, 'artifact_get', { id: ids.prov });
    const provManifestBefore = manifestOf(provBefore);
    check('5b-seeded', provManifestBefore.length === 1 && provManifestBefore[0].attachment?.fileName === 'Structural-note.pdf',
      'the base revision carries a non-empty manifest BEFORE any preview');

    await go(driver, `#/projects/${P.id}`, projectReady(P.name));
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue(
      action('edit_artifact', {
        id: ids.prov,
        summary: 'Tengja og endurskrifa',
        ops: [
          { op: 'replace_block', blockId: 'q1', block: { id: 'q1', type: 'paragraph', text: 'Uppfærð fyrri málsgrein.' } },
          { op: 'insert_blocks', afterId: 'q1', blocks: [{ id: 'qr', type: 'entity_reference', entityType: 'contact', entityId: provContact.id }] },
        ],
      }),
      'Tillagan er tilbúin.'
    );
    await chat(driver, 'Tengdu E2E Rafvirki við Provenance plan og uppfærðu fyrstu málsgreinina');
    const provCards = await driver.findElements(By.css(`[data-testid="artifact-edit-preview"][data-artifact-id="${ids.prov}"]`));
    check('5b-preview', provCards.length > 0, 'the provenance edit renders its preview card');
    if (provCards.length > 0) {
      await driver.executeScript('arguments[0].querySelector(\'[data-testid="artifact-preview-apply"]\').click()', provCards[provCards.length - 1]);
      await sleep(1500);
    }
    const provAfter = await invoke(driver, 'artifact_get', { id: ids.prov });
    const provManifestAfter = manifestOf(provAfter);
    const keptAttachment = provManifestAfter.find((e) => e.attachment?.fileName === 'Structural-note.pdf');
    check('5b-existing', !!keptAttachment && keptAttachment.sourceId === 'e2e-prov-comm' &&
      keptAttachment.attachment.contentSha256 === 'a'.repeat(64) && keptAttachment.attachment.format === 'pdf',
      'the seeded attachment provenance survived the apply, field for field');
    const addedRef = provManifestAfter.find((e) => e.sourceType === 'contact' && e.sourceId === provContact.id);
    check('5b-added', !!addedRef && addedRef.note === 'linked in the document',
      'the link the patch introduced IS recorded — the 3.75.x preview-apply loss is fixed');
    ids.provManifestAfterJson = JSON.stringify(provManifestAfter);

    // ── 6. Publication: 01, typing never rewrites it, then 02 ─────────────
    if (ids.plan) {
      await openWorkspaceArtifact(driver, ids.plan);

      // Download button: absent before any publication exists. Checked here,
      // before the first publish click, so 6-download-appears below is a real
      // before/after — not just "it exists", which a stale render could pass
      // even if the visibility condition were wrong.
      const downloadBeforePublish = await driver.executeScript(
        `return !!document.querySelector('[data-testid="artifact-download"]');`);
      check('6-download-absent', downloadBeforePublish === false,
        'no download button before anything has been published');

      const tPub = Date.now();
      await driver.executeScript(`document.querySelector('[data-testid="artifact-publish"]').click();`);
      let pubs = [];
      for (let i = 0; i < 60 && pubs.length < 1; i++) { await sleep(250); pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: ids.plan })) || []; }
      timings.publishMs = Date.now() - tPub;
      // v3.79.23 triage — passive diagnostics. `artifact_publications = 0` proves
      // nothing was recorded; it does NOT say why. Capture the exact UI/IPC state
      // the failure left behind so the cause is readable without guessing. Never
      // required for any check to pass.
      if (pubs.length === 0) {
        try {
          diagnostics.publish = await driver.executeScript(`
            const btn = document.querySelector('[data-testid="artifact-publish"]');
            const toasts = [...document.querySelectorAll('[role="status"],[data-sonner-toast],[data-radix-toast],li[data-state],.toast,[data-testid="toast"]')]
              .map((e) => (e.innerText || '').trim()).filter(Boolean);
            return {
              button: btn ? { present: true, disabled: !!btn.disabled, text: (btn.textContent || '').trim() } : { present: false },
              toasts: toasts.slice(0, 5),
              bodyTail: (document.body.innerText || '').slice(-700),
            };`);
          const diagDetail = await invoke(driver, 'artifact_get', { id: ids.plan }).catch(() => null);
          const diagPubs = await invoke(driver, 'artifact_publication_list', { artifactId: ids.plan }).catch(() => []);
          diagnostics.publish.artifact = {
            status: diagDetail?.summary?.status ?? null,
            lastPublicationLabel: diagDetail?.summary?.lastPublicationLabel ?? null,
            publicationCount: Array.isArray(diagPubs) ? diagPubs.length : null,
          };
          console.error(`${TAG}   (publish produced NO publication — diagnostics: ${JSON.stringify(diagnostics.publish)})`);
        } catch (diagErr) {
          diagnostics.publish = { error: String(diagErr?.message || diagErr) };
          console.error(`${TAG}   (publish diagnostics could not be captured: ${diagnostics.publish.error})`);
        }
      }
      const p01 = pubs.find((p) => p.documentRevision === '01');
      check('6-publish', !!p01, 'Document Revision 01 was recorded');
      const file01 = p01 ? readFileSync(p01.libraryPath) : Buffer.alloc(0);
      check('6-publish', file01.length > 5000 && sha(file01) === p01?.contentSha256, 'the file on disk IS the recorded hash');
      const rev01Before = p01 ? await invoke(driver, 'artifact_revision_get', { id: p01.revisionId }) : null;

      // Download button: appears once a publication exists, not disabled, and
      // never clicked here — clicking it opens a real OS save dialog outside
      // the WebView, which WebDriver cannot drive (the same reason
      // `generate_document`, the sibling save-dialog command, has never had
      // automated coverage). The DOM contract is what's provable natively;
      // the dialog interaction is verified by manual use after this build.
      await sleep(300);
      const downloadState = await driver.executeScript(`
        const btn = document.querySelector('[data-testid="artifact-download"]');
        return btn ? { present: true, disabled: btn.disabled, text: btn.textContent } : { present: false };
      `);
      check('6-download-appears', downloadState.present === true, 'the download button appears once Document 01 exists');
      check('6-download-enabled', downloadState.present && downloadState.disabled === false, 'it is enabled, not stuck loading');

      await typeIntoFirstParagraph(driver, 'Breytt eftir útgáfu 01.');
      await sleep(2800);
      const afterType = await invoke(driver, 'artifact_get', { id: ids.plan });
      check('6-immutable', afterType.summary.currentRevisionNumber === (p01?.revisionNumber ?? 0) + 1,
        'typing after publication APPENDED a working revision');
      check('6-immutable', afterType.summary.status === 'draft', 'the artifact is a draft again — its current revision is not the published one');
      const rev01After = p01 ? await invoke(driver, 'artifact_revision_get', { id: p01.revisionId }) : null;
      check('6-immutable', JSON.stringify(rev01After?.blocks) === JSON.stringify(rev01Before?.blocks), 'the published revision was NOT rewritten');
      check('6-immutable', p01 && sha(readFileSync(p01.libraryPath)) === p01.contentSha256, 'Document 01 bytes are unchanged');

      await driver.executeScript(`document.querySelector('[data-testid="artifact-publish"]').click();`);
      for (let i = 0; i < 60 && pubs.length < 2; i++) { await sleep(250); pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: ids.plan })) || []; }
      const p02 = pubs.find((p) => p.documentRevision === '02');
      check('6-02', !!p02 && p02.revisionNumber === afterType.summary.currentRevisionNumber, 'Document 02 renders the NEW revision');
      check('6-02', !!p02 && p01 && p02.libraryPath !== p01.libraryPath && existsSync(p01.libraryPath) && existsSync(p02.libraryPath),
        '01 and 02 coexist as separate files');
      ids.p01 = p01; ids.p02 = p02;
      // The formal document never prints an internal id.
      if (p02) {
        const docXml = await (await JSZip.loadAsync(readFileSync(p02.libraryPath))).file('word/document.xml').async('string');
        check('6-docx', docXml.includes('RFI-031') && !docXml.includes(rfi.id), 'the DOCX prints the live RFI label, never its id');
        check('6-docx', docXml.includes('Óstaðfest'), 'an empty cell prints Óstaðfest, not a blank');
        check('6-docx', /<w:numPr>/.test(docXml), 'the numbered list is numbered');
      }
      await driver.executeScript(`document.querySelector('[data-testid="artifact-back"]').click();`);
      await sleep(800);
    }

    // ── 7. Tasks from the document — DEFERRED (P1), never falsely claimed ────
    //
    // 3.79.23 P4-B. `create_artifact_tasks` fans out into MANY task rows, so it
    // is deliberately NOT in the chat single-record authority set — a batch tool
    // must never be matchable by a one-record grant, and admitting it would be
    // blanket task-mutation authority, which the pilot assignment forbids. The
    // app therefore REFUSES it and says so; deriving tasks from a document is
    // deferred to P1. This contract records the DEFERRAL — it must never count a
    // refusal as a success, and the app must never claim tasks it did not create.
    await go(driver, `#/projects/${P.id}`, projectReady(P.name));
    await openAtlas(driver);
    const tasksBefore = ((await invoke(driver, 'task_list', { projectId: P.id })) || []).length;
    await fakeReset();
    await fakeQueue(action('create_artifact_tasks', { id: ids.plan }), 'Búið.');
    await chat(driver, 'Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir í Framkvæmdaáætlun — framleiðslugólf');
    const tasksMid = (await invoke(driver, 'task_list', { projectId: P.id })) || [];
    const answer7 = await lastAnswer(driver);
    await recordAnswer(driver, '7-tasks-deferred');
    check('7-tasks-deferred', tasksMid.length === tasksBefore,
      `P4-B DEFERRED: no tasks were created from the document (${tasksBefore} → ${tasksMid.length})`);
    check('7-tasks-deferred', /did not run .{0,40}create_artifact_tasks|not covered by the request's authority|Nothing was changed/i.test(answer7),
      `the app did NOT falsely claim tasks it did not create (${JSON.stringify(answer7.slice(0, 160))})`);
    check('7-tasks-deferred', ((await invoke(driver, 'project_list', {})) || []).length === 3, 'no PROJECT was created for "verkefni"');

    // ── 7b. Visual evidence (3.79.0) ─────────────────────────────────────────
    //
    // The capability this release exists for, driven through the REAL app: a
    // Notebook image uploaded through the real command (which must copy its
    // bytes into app-owned storage), a Work Product that embeds it as
    // `visual_evidence` through the real executor (which must resolve and STAMP
    // the canonical identity), the workspace rendering the ACTUAL image, and
    // the published DOCX carrying it — after the user's original file is gone.
    {
      const pngPath = join(os.tmpdir(), `gn_e2e_wall_${process.pid}.png`);
      writeFileSync(pngPath, Buffer.from(PNG_B64, 'base64'));
      const expectSha = sha(readFileSync(pngPath));
      const uploaded = await invoke(driver, 'knowledgebase_upload_file', {
        data: { knowledgeBaseId: kb.id, filePath: pngPath, name: 'E2E wall west.png' },
      });
      check('7b-upload', !!uploaded?.id && uploaded?.type === 'image', 'the wall image uploaded as an image source');
      const visDb = new DatabaseSync(TEMP_DB, { readOnly: true });
      const assetRow = visDb.prepare(
        "SELECT a.path, a.sha256 FROM assets a JOIN knowledge_base_documents d ON json_extract(d.metadata, '$.assetId') = a.id WHERE d.id = ?"
      ).get(uploaded.id);
      visDb.close();
      check('7b-managed', !!assetRow && String(assetRow.path).includes('source_assets') && assetRow.sha256 === expectSha,
        'the canonical bytes were copied into app-owned storage under the uploaded hash');
      check('7b-managed', !!assetRow && existsSync(assetRow.path), 'the managed copy exists on disk');
      if (assetRow?.path) ids.assetDir = dirname(assetRow.path);
      // The user's original file may now vanish — resolution must still serve.
      rmSync(pngPath, { force: true });

      await go(driver, `#/projects/${P.id}`, projectReady(P.name));
      await openAtlas(driver);
      await fakeReset();
      await fakeQueue(
        action('create_artifact', {
          projectId: P.id,
          title: 'E2E — Myndgögn',
          artifactType: 'freeform_professional',
          blocks: [
            { id: 'vh', type: 'heading', level: 1, text: 'Ástand' },
            { id: 'vv', type: 'visual_evidence', sourceType: 'source', sourceId: uploaded.id, caption: 'Vesturveggur — eftirlit' },
          ],
        }),
        'Skjalið er til.'
      );
      await chat(driver, 'Búðu til skjal og settu myndina inn sem myndgögn');
      const visArts = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).filter((a) => a.title === 'E2E — Myndgögn');
      await recordAnswer(driver, '7b-artifact');
      check('7b-artifact', visArts.length === 1, 'exactly one work product was created with the image');
      const visDetail = visArts[0] ? await invoke(driver, 'artifact_get', { id: visArts[0].id }) : null;
      const visBlock = (visDetail?.revision?.blocks || []).find((b) => b.type === 'visual_evidence');
      check('7b-stamp', !!visBlock && visBlock.contentSha256 === expectSha && visBlock.imageFormat === 'png',
        'the executor resolved the source and stamped its canonical hash + format onto the block');
      check('7b-manifest', (visDetail?.revision?.sourceManifest || []).some((m) => m.sourceId === uploaded.id && m.visual?.contentSha256 === expectSha),
        'the revision records visual provenance for the embedded image');
      ids.visual = visArts[0]?.id;

      if (ids.visual) {
        await openWorkspaceArtifact(driver, ids.visual);
        const rendered = await driver.executeScript(`
          const figure = document.querySelector('[data-testid="artifact-visual-evidence"]');
          const img = document.querySelector('[data-testid="artifact-visual-image"]');
          return figure ? { state: figure.getAttribute('data-visual-state'), src: img ? img.getAttribute('src') : '', text: figure.innerText } : null;`);
        check('7b-render', rendered?.state === 'ok' && String(rendered?.src || '').startsWith('data:image/png;base64,'),
          'the workspace renders the actual managed image from the canonical resolver');
        check('7b-render', !/C:|source_assets/i.test(String(rendered?.text || '')),
          'the rendered block shows no filesystem path and no managed-storage name');

        // The formal document carries the actual image (presentation derivative).
        await driver.executeScript(`document.querySelector('[data-testid="artifact-publish"]').click();`);
        let visPubs = [];
        for (let i = 0; i < 60 && visPubs.length < 1; i++) {
          await sleep(250);
          visPubs = (await invoke(driver, 'artifact_publication_list', { artifactId: ids.visual })) || [];
        }
        const visPub = visPubs[0];
        check('7b-publish', !!visPub, 'the visual work product published Document 01');
        if (visPub) {
          const zip = await JSZip.loadAsync(readFileSync(visPub.libraryPath));
          const media = Object.keys(zip.files).filter((n) => n.startsWith('word/media/') && !zip.files[n].dir);
          let wallEmbedded = false;
          for (const name of media) {
            const bytes = Buffer.from(await zip.file(name).async('uint8array'));
            if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes.readUInt32BE(16) === 4 && bytes.readUInt32BE(20) === 4) {
              wallEmbedded = true;
            }
          }
          check('7b-publish', wallEmbedded, `the DOCX embeds the 4×4 source image as a media part (${media.length} part(s))`);
          const visXml = await zip.file('word/document.xml').async('string');
          check('7b-publish', visXml.includes('<w:drawing>') && visXml.includes('Vesturveggur'),
            'word/document.xml draws the image with its caption');
        }
        await driver.executeScript(`document.querySelector('[data-testid="artifact-back"]').click();`);
        await sleep(600);
      }
    }

    // ── 8. Phase 1 — structure normalization and the ONE bounded repair ────
    //
    // The live review's limitation 11: each model writes structure its own way,
    // and an unread shape costs a turn. These four checks prove, in the BUILT
    // app, that (a) known variants are read deterministically with NO extra
    // model call, (b) an unread shape gets exactly ONE conversion attempt and
    // is stored when it is content-preserving, (c) a conversion that would
    // change the text is refused whole, and (d) the compatibility telemetry is
    // readable and free of document content.
    {
      await go(driver, `#/projects/${P.id}`, projectReady(P.name));
      await openAtlas(driver);

      // 8a — the D-21 shape, read with no repair call.
      await fakeReset();
      await fakeQueue(
        'Bý til minnispunktana.\n' +
          action('create_artifact', {
            title: 'E2E — Þekkt afbrigði',
            artifactType: 'checklist',
            // No `type`, no ids, the body under `content` — exactly what a live
            // model wrote.
            blocks: [
              { heading: 'Undirbúningur', content: '- Rafmagnsrof\n- Einangrun lagna' },
              { text: 'ATH: staðfesta við viðhaldsstjóra.' },
            ],
          }),
        'Tilbúið.'
      );
      const reqBefore8a = (await fakeRequests()).length;
      await chat(driver, 'Búðu til gátlista fyrir framkvæmdina');
      const reqsAfter8a = await fakeRequests();
      // The background conversation-memory summariser fires between turns once
      // the history crosses its threshold and is NOT part of the turn; exclude
      // it the way 8b identifies the repair request. (The 3.76.1 adversarial
      // pre-review added the 5b provenance turn earlier in this journey, which
      // pushed the history over that threshold — the count must not depend on
      // when the summariser happens to fire.)
      const turnReqs8a = reqsAfter8a
        .slice(reqBefore8a)
        .filter((r) => !JSON.stringify(r).includes('Write a structured memory summary'));
      const variantList = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      const variant = variantList.find((a) => a.title === 'E2E — Þekkt afbrigði');
      check('8a-variant', !!variant, 'a known variant shape was read and stored');
      check('8a-variant', turnReqs8a.length === 1, `reading a known variant costs NO repair call (${turnReqs8a.length} turn request(s))`);
      if (variant) {
        const body = await invoke(driver, 'artifact_get', { id: variant.id });
        const text = (body.revision.blocks || []).map((b) => b.text ?? (b.items || []).map((i) => i.text).join(' ')).join(' ');
        check('8a-variant', /Rafmagnsrof/.test(text) && /staðfesta/.test(text), 'its content survived, as a heading, a list and a paragraph');
      }

      // 8b — an unreadable structure is converted by EXACTLY one repair call.
      await fakeReset();
      await fakeQueue(
        'Hér er skjalið.\n' +
          action('create_artifact', {
            title: 'E2E — Viðgerð',
            artifactType: 'checklist',
            blocks: [{ mystery: { payload: 'ATH: sannreyna burðarþol gólfs fyrir Krones línu.' } }],
          }),
        JSON.stringify([{ id: 'b1', type: 'callout', tone: 'warning', text: 'ATH: sannreyna burðarþol gólfs fyrir Krones línu.' }])
      );
      const reqBefore8b = (await fakeRequests()).length;
      await chat(driver, 'Búðu til gátlista með áherslum');
      const reqs8b = await fakeRequests();
      const repairedList = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      const repaired = repairedList.find((a) => a.title === 'E2E — Viðgerð');
      check('8b-repair', !!repaired, 'an unreadable-but-JSON structure was converted and stored');
      // The turn itself is one request; a follow-up summary is another. What must
      // be TRUE is that exactly ONE request is the repair — that is the
      // no-retry-loop proof, and it is stronger than counting a turn's calls.
      const repairReqs = reqs8b.slice(reqBefore8b).filter((r) =>
        /Convert the structure below into this canonical schema|DATA produced by another tool/i.test(JSON.stringify(r))
      );
      check('8b-repair', repairReqs.length === 1, `exactly ONE repair request was made (${repairReqs.length} of ${reqs8b.length - reqBefore8b} turn request(s))`);
      const repairReq = JSON.stringify(repairReqs[0] ?? {});
      check('8b-repair', /canonical schema|Convert the structure/i.test(repairReq), 'the repair request carried the target schema');
      check('8b-repair', /DATA produced by another tool/.test(repairReq), 'the repair prompt framed the structure as DATA');
      if (repaired) {
        const body = await invoke(driver, 'artifact_get', { id: repaired.id });
        check('8b-repair', JSON.stringify(body.revision.blocks).includes('sannreyna burðarþol'), 'the repaired content is what the model wrote');
      }

      // 8c — a repair that would CHANGE content is refused, and nothing lands.
      const countBefore8c = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).length;
      await fakeReset();
      await fakeQueue(
        'Hér er skjalið.\n' +
          action('create_artifact', {
            title: 'E2E — Á ekki að verða til',
            artifactType: 'checklist',
            blocks: [{ mystery: { payload: 'Nota skal steypu í flokk C30/37.' } }],
          }),
        JSON.stringify([{ id: 'b1', type: 'paragraph', text: 'Nota skal steypu í flokk C35/45.' }])
      );
      await chat(driver, 'Búðu til gátlista úr þessu');
      const answer8c = await lastAnswer(driver);
      const countAfter8c = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).length;
      check('8c-changed', countAfter8c === countBefore8c, `a content-changing conversion created nothing (${countBefore8c} → ${countAfter8c})`);
      check('8c-changed', /couldn't safely|eigi ekki|ekki hægt|Nothing was changed/i.test(answer8c), `the user was told honestly (${JSON.stringify(answer8c.slice(0, 140))})`);
      const noSuch = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).find((a) => a.title === 'E2E — Á ekki að verða til');
      check('8c-changed', !noSuch, 'the refused document does not exist');


      // 8e — 3.70.1: a repair that moves a RELATIONSHIP is refused, with every
      // word intact. This is what 3.70.0 stored: the sorted-multiset fingerprint
      // could not see that the responsibilities had swapped columns, so the
      // built app filed a table saying the wrong person owned the wrong trade.
      const countBefore8e = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).length;
      await fakeReset();
      await fakeQueue(
        'Hér er taflan.\n' +
          action('create_artifact', {
            title: 'E2E — Ábyrgðartafla',
            artifactType: 'checklist',
            blocks: [{ mystery: { headers: ['Aðili', 'Ábyrgð'], grid: [['Gunnar', 'Burðarvirki'], ['Jón', 'Rafmagn']] } }],
          }),
        JSON.stringify([
          {
            id: 't1',
            type: 'table',
            columns: ['Aðili', 'Ábyrgð'],
            rows: [
              { id: 'r1', cells: ['Gunnar', 'Rafmagn'] },
              { id: 'r2', cells: ['Jón', 'Burðarvirki'] },
            ],
          },
        ])
      );
      await chat(driver, 'Búðu til ábyrgðartöflu úr þessu');
      const answer8e = await lastAnswer(driver);
      const after8e = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      check('8e-relationship', after8e.length === countBefore8e, `a transposed table created nothing (${countBefore8e} → ${after8e.length})`);
      check('8e-relationship', !after8e.find((a) => a.title === 'E2E — Ábyrgðartafla'), 'the transposed document does not exist');
      // Non-vacuous: the refusal must come from the STRUCTURE/fingerprint guard
      // ("converting the structure would have altered the text…"), not from an
      // authority or target-resolution refusal — both of which also end with the
      // `Nothing was changed.` contract sentence and would pass a bare regex.
      check('8e-relationship', /couldn't safely apply that document change/i.test(answer8e),
        `the relationship move was refused by the STRUCTURE guard (${JSON.stringify(answer8e.slice(0, 160))})`);
      check('8e-relationship', !/not covered by the request's authority|No .* matching|ekkert .* samsvar/i.test(answer8e),
        'the refusal reached the structure guard, not the authority/target gate');

      // …and the honest conversion of the SAME shape still lands, so the
      // strictness did not buy safety by refusing everything.
      await fakeReset();
      await fakeQueue(
        'Hér er taflan.\n' +
          action('create_artifact', {
            title: 'E2E — Ábyrgðartafla rétt',
            artifactType: 'checklist',
            blocks: [{ mystery: { headers: ['Aðili', 'Ábyrgð'], grid: [['Gunnar', 'Burðarvirki'], ['Jón', 'Rafmagn']] } }],
          }),
        JSON.stringify([
          {
            id: 't1',
            type: 'table',
            columns: ['Aðili', 'Ábyrgð'],
            rows: [
              { id: 'r1', cells: ['Gunnar', 'Burðarvirki'] },
              { id: 'r2', cells: ['Jón', 'Rafmagn'] },
            ],
          },
        ])
      );
      await chat(driver, 'Búðu til ábyrgðartöflu úr þessu, rétt í þetta sinn');
      const right = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).find((a) => a.title === 'E2E — Ábyrgðartafla rétt');
      await recordAnswer(driver, '8e-honest');
      diagnostics['8e-transposed'] = answer8e.slice(0, 400);
      check('8e-relationship', !!right, 'the SAME conversion done honestly is still accepted');
      if (right) {
        const body = await invoke(driver, 'artifact_get', { id: right.id });
        const table = (body.revision.blocks || []).find((b) => b.type === 'table');
        check('8e-relationship', JSON.stringify(table?.rows?.[0]?.cells) === JSON.stringify(['Gunnar', 'Burðarvirki']),
          `the responsibilities are stored as the model wrote them (${JSON.stringify(table?.rows?.[0]?.cells)})`);
      }

      // 8f — AR-002: an Icelandic execution plan whose phases are SECTIONS with
      // their body as an ARRAY under `content`, WRAPPED in one document object.
      // Pre-fix this was "no blocks array was provided" (the wrapper was unread)
      // and, unwrapped, every section body was silently dropped. Both are read
      // now, with no repair call.
      const ar002Sections = [
        {
          heading: '1. Undirbúningur',
          content: [
            { type: 'paragraph', text: 'Mæla gólfhalla undir nýrri Krones línu.' },
            { type: 'bullet_list', items: ['Staðfesta burðarþol gólfs.', 'Fá svar við RFI-031.'] },
          ],
        },
        { type: 'section', title: '2. Niðurrif', content: [{ type: 'paragraph', text: 'Rífa burðarvegg við framleiðslugólf.' }] },
        { heading: '3. Framkvæmdir', content: [{ type: 'numbered_list', items: ['Undirbúa undirstöður fyrir Krones vél.', 'Leggja nýtt gólf.'] }] },
      ];
      await fakeReset();
      await fakeQueue(
        'Hér er áætlunin.\n' +
          action('create_artifact', {
            title: 'E2E — Framkvæmdaáætlun AR-002',
            artifactType: 'execution_plan',
            blocks: { sections: ar002Sections },
          }),
        'Búið.'
      );
      await chat(driver, 'Búðu til ítarlega framkvæmdaáætlun og skiptu henni í undirbúning, niðurrif og framkvæmdir');
      const arWrapped = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).find((a) => a.title === 'E2E — Framkvæmdaáætlun AR-002');
      check('8f-ar002', !!arWrapped, 'the WRAPPED Icelandic execution plan was created (AR-002)');
      if (arWrapped) {
        const body = await invoke(driver, 'artifact_get', { id: arWrapped.id });
        const t = JSON.stringify(body.revision.blocks);
        check('8f-ar002', /Mæla gólfhalla/.test(t) && /Rífa burðarvegg/.test(t) && /Undirbúa undirstöður/.test(t),
          'every phase body reached the stored document');
        check('8f-ar002', !/\[object Object\]/.test(t) && !/undefined/.test(t), 'no undefined or [object Object] in the stored blocks');
        const rt = (body.revision.blocks || []).find((b) => b.type === 'numbered_list');
        check('8f-ar002', !!rt, 'the third phase was read as a numbered list');
      }

      // 8g — the UNWRAPPED section-array form: bodies under `content` arrays must
      // be KEPT, not silently dropped (the pre-fix integrity defect).
      await fakeReset();
      await fakeQueue(
        'Hér er áætlunin.\n' +
          action('create_artifact', {
            title: 'E2E — AR-002 óumbúið',
            artifactType: 'execution_plan',
            blocks: [{ heading: 'Undirbúningur', content: [{ type: 'paragraph', text: 'Sannreyna burðarþol gólfs fyrir Krones.' }] }],
          }),
        'Búið.'
      );
      await chat(driver, 'Búðu til stutta framkvæmdaáætlun fyrir undirbúning');
      const arUnwrapped = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).find((a) => a.title === 'E2E — AR-002 óumbúið');
      check('8g-ar002', !!arUnwrapped, 'the section-array form was created');
      if (arUnwrapped) {
        const body = await invoke(driver, 'artifact_get', { id: arUnwrapped.id });
        check('8g-ar002', /Sannreyna burðarþol gólfs/.test(JSON.stringify(body.revision.blocks)),
          'the section body under `content` was NOT dropped');
        const ids = [];
        for (const b of body.revision.blocks || []) {
          ids.push(b.id);
          for (const it of b.items || []) ids.push(it.id);
          for (const r of b.rows || []) ids.push(r.id);
        }
        check('8g-ar002', ids.every((x) => typeof x === 'string' && x.length > 0) && new Set(ids).size === ids.length,
          'no undefined id and no duplicate id after creation');
      }

      // 8h/8i — the Artifact TYPES that passed Stage-5 Parts 43/44 still create.
      await fakeReset();
      await fakeQueue(
        'Hér er skýrslan.\n' +
          action('create_artifact', {
            title: 'E2E — Vikuskýrsla',
            artifactType: 'weekly_report',
            blocks: [
              { type: 'heading', level: 1, text: 'Vikuskýrsla' },
              { type: 'paragraph', text: 'Staða verkefnis í viku.' },
              { type: 'bullet_list', items: ['Niðurrif í gangi.', 'Breyting á opum til skoðunar.'] },
            ],
          }),
        'Búið.'
      );
      await chat(driver, 'Búðu til vikuskýrslu fyrir verkefnið');
      const weekly = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).find((a) => a.title === 'E2E — Vikuskýrsla');
      await recordAnswer(driver, '8h-part43');
      check('8h-part43', !!weekly, 'the Part 43 weekly-report type still creates');
      if (weekly) {
        const body = await invoke(driver, 'artifact_get', { id: weekly.id });
        check('8h-part43', /Niðurrif í gangi/.test(JSON.stringify(body.revision.blocks)), 'the weekly report carries its content');
      }

      await fakeReset();
      await fakeQueue(
        'Hér er yfirferðin.\n' +
          action('create_artifact', {
            title: 'E2E — Áhættuyfirferð',
            artifactType: 'risk_review',
            blocks: [
              { type: 'heading', level: 1, text: 'Áhættuyfirferð' },
              { type: 'bullet_list', items: ['Gólfþol undir Krones — í eftirliti.'] },
            ],
          }),
        'Búið.'
      );
      await chat(driver, 'Búðu til áhættuyfirferð');
      const riskRev = ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).find((a) => a.title === 'E2E — Áhættuyfirferð');
      await recordAnswer(driver, '8i-part44');
      check('8i-part44', !!riskRev, 'the Part 44 risk-review type still creates');
      if (riskRev) {
        const body = await invoke(driver, 'artifact_get', { id: riskRev.id });
        check('8i-part44', /Gólfþol undir Krones/.test(JSON.stringify(body.revision.blocks)), 'the risk review carries its content');
      }

      // 8d — the telemetry ring is readable, coded, and content-free.
      const events = await driver.executeScript('return (window.__gnArtifactCompat && window.__gnArtifactCompat.events) ? window.__gnArtifactCompat.events() : null;');
      check('8d-telemetry', Array.isArray(events) && events.length > 0, `the compatibility ring is readable (${events ? events.length : 0} events)`);
      const evText = JSON.stringify(events ?? []);
      check('8d-telemetry', /canonical_success|known_variant_normalized|repair_attempted/.test(evText), 'events carry the stable classifications');
      check('8d-telemetry', /repair_content_changed/.test(evText), 'the refused conversion is classified, not silent');
      check('8d-telemetry', !/steypu í flokk|burðarþol gólfs|Rafmagnsrof/.test(evText), 'no document content is in the telemetry');
      const repairEvent = (events ?? []).find((e) => e.classification === 'repair_attempted');
      check('8d-telemetry', repairEvent?.repair?.outcome === 'repair_ok' && repairEvent?.provider === 'openai-compatible',
        `the repair event records its outcome and provider (${repairEvent?.repair?.outcome} / ${repairEvent?.provider})`);
    }

    // ── 10. Authority refusals leave the project untouched (P0-A / P0-C) ──────
    //
    // Native coverage for the chat write-authority guarantees the unit suite
    // pins (`artifactChatAuthority37923.test.ts`, `projectBoundAuthorityConfine37923.test.ts`):
    // a tool call outside THIS turn's authority is REFUSED and changes nothing.
    // The refusals are driven through the REAL chat turn, not an IPC shortcut.
    {
      await go(driver, `#/projects/${P.id}`, projectReady(P.name));
      await openAtlas(driver);
      const counts = async () => ({
        tasks: ((await invoke(driver, 'task_list', { projectId: P.id })) || []).length,
        tasksP2: ((await invoke(driver, 'task_list', { projectId: P2.id })) || []).length,
        rfis: ((await invoke(driver, 'rfi_list', { projectId: P.id })) || []).length,
        artP: ((await invoke(driver, 'artifact_list', { projectId: P.id })) || []).length,
        artP2: ((await invoke(driver, 'artifact_list', { projectId: P2.id })) || []).length,
        pubsProv: ((await invoke(driver, 'artifact_publication_list', { artifactId: ids.prov })) || []).length,
      });
      const before10 = await counts();

      // 10a — an EDIT-worded turn cannot publish the document it names.
      await fakeReset();
      await fakeQueue(action('publish_artifact', { targetName: 'Provenance plan' }), 'Gefið út.');
      await chat(driver, 'Færðu fyrstu málsgreinina ofar í Provenance plan.');
      await recordAnswer(driver, '10a-edit-only-publish');
      const afterEditPublish = await counts();
      check('10-authority', afterEditPublish.pubsProv === before10.pubsProv,
        'a publish tool call on an EDIT-only turn is refused — no publication is created');

      // 10b — a register write naming ANOTHER project is outside this turn's binding.
      await fakeReset();
      await fakeQueue(action('create_task', { projectId: P2.id, title: 'RANGT VERKEFNI' }), 'Búið.');
      await chat(driver, 'Búðu til verkþátt í hinu verkefninu');
      await recordAnswer(driver, '10b-cross-project');
      const afterCrossProject = await counts();
      check('10-authority', afterCrossProject.tasksP2 === before10.tasksP2,
        'a write naming ANOTHER project is refused — the other project acquires no row');

      // 10c — neither refusal wrote any register row in the bound project either.
      const after10 = await counts();
      check('10-authority',
        after10.tasks === before10.tasks && after10.rfis === before10.rfis &&
        after10.artP === before10.artP && after10.artP2 === before10.artP2,
        `the refusal turns changed no register rows (tasks ${before10.tasks}→${after10.tasks}, rfis ${before10.rfis}→${after10.rfis}, artifacts ${before10.artP}→${after10.artP})`);

      // Normal startup, no acceptance mode (the run must not be an acceptance build).
      check('10-authority', !process.env.GNN_ACCEPTANCE_MODE,
        'the run is a NORMAL startup (no GNN_ACCEPTANCE_MODE)');
    }

    // ── Performance: a large document through the real commands and the editor ─
    {
      const blocks = [];
      for (let s = 1; s <= 40; s++) {
        blocks.push({ id: `ph${s}`, type: 'heading', level: 1, text: `Kafli ${s}` });
        for (let p = 1; p <= 8; p++) blocks.push({ id: `pp${s}-${p}`, type: 'paragraph', text: `Málsgrein ${s}.${p} — framkvæmd, eftirlit og úttekt á framleiðslugólfi.`.repeat(3) });
        blocks.push({ id: `pt${s}`, type: 'table', columns: ['Liður', 'Ábyrgð'], rows: [{ id: `pr${s}`, cells: [`Liður ${s}`, 'Verkstjóri'] }] });
      }
      let t = Date.now();
      const bigDoc = await invoke(driver, 'artifact_create', { data: { projectId: P.id, title: 'Afkastaprófun', artifactType: 'freeform_professional', blocks } });
      timings.create400BlocksMs = Date.now() - t;
      t = Date.now();
      await invoke(driver, 'artifact_get', { id: bigDoc.summary.id });
      timings.get400BlocksMs = Date.now() - t;
      t = Date.now();
      await invoke(driver, 'artifact_autosave', { data: { id: bigDoc.summary.id, blocks, baseRevisionId: bigDoc.revision.id } });
      timings.autosave400BlocksMs = Date.now() - t;
      t = Date.now();
      await openWorkspaceArtifact(driver, bigDoc.summary.id);
      await driver.wait(async () => (await driver.findElements(By.css('[data-testid="artifact-block"]'))).length >= blocks.length, 20000);
      timings.openEditor400BlocksMs = Date.now() - t;
      check('perf', timings.openEditor400BlocksMs < 10000, `a ${blocks.length}-block document opens in the editor (${timings.openEditor400BlocksMs} ms)`);
      await driver.executeScript(`document.querySelector('[data-testid="artifact-back"]').click();`);
      await sleep(800);
    }

    // ═══════════════════════════ SESSION 2 — RESTART ══════════════════════════
    console.log(`${TAG} restarting the application (same database) …`);
    await endSession(session);
    session = await startSession();
    driver = session.driver;
    timings.restartBootMs = timings.bootMs;

    if (ids.plan) {
      const tReopen = Date.now();
      await openWorkspaceArtifact(driver, ids.plan);
      timings.reopenAfterRestartMs = Date.now() - tReopen;
      const para = await driver.executeScript(`return document.querySelector('[data-testid="artifact-block"][data-block-type="paragraph"] textarea').value;`);
      check('8-restart', para === 'Breytt eftir útgáfu 01.', `the latest content reopened after a restart ("${para}")`);
      await driver.executeScript(`document.querySelector('[data-testid="artifact-history-toggle"]').click();`);
      await sleep(900);
      const detail = await invoke(driver, 'artifact_get', { id: ids.plan });
      const rows = await driver.findElements(By.css('[data-testid="artifact-revision-row"]'));
      check('8-restart', rows.length === detail.summary.currentRevisionNumber, `the whole history is listed (${rows.length})`);
      check('8-restart', (detail.publications || []).length === 2, 'both publications survived');
      check('8-restart', ids.p01 && sha(readFileSync(ids.p01.libraryPath)) === ids.p01.contentSha256, 'Document 01 is still byte-identical');
      await driver.executeScript(`document.querySelector('[data-testid="artifact-sources-toggle"]').click();`);
      await sleep(600);
      const sourcesText = await driver.executeScript(`const e=document.querySelector('[data-testid="artifact-sources"]'); return e ? e.textContent : '';`);
      check('8-restart', sourcesText.length > 0 && !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(sourcesText), `the sources drawer shows labels, never raw ids (${JSON.stringify(sourcesText.slice(0, 400))})`);
    }
    // 9. Frozen survives the restart (settings persist in SQLite + the profile).
    await go(driver, `#/projects/${PF.id}`, projectReady(PF.name));
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue(action('edit_artifact', { id: frozenDoc.summary.id, ops: [{ op: 'set_title', title: 'Eftir endurræsingu' }] }), 'Búið.');
    await chat(driver, 'Breyttu titlinum á Frosin áætlun');
    const frozenFinal = await invoke(driver, 'artifact_get', { id: frozenDoc.summary.id });
    check('9-restart', frozenFinal.summary.currentRevisionNumber === 1, 'the frozen project is still refused after a restart');

    // 5b-restart — the preview-applied provenance is durable, byte for byte.
    if (ids.prov) {
      const provRestart = await invoke(driver, 'artifact_get', { id: ids.prov });
      const manifestRestart = manifestOf(provRestart);
      check('5b-restart', JSON.stringify(manifestRestart) === ids.provManifestAfterJson,
        `the applied provenance is IDENTICAL across the restart (${manifestRestart.length} source(s))`);
      check('5b-restart', manifestRestart.some((e) => e.sourceType === 'contact' && e.sourceId === ids.provContactId),
        'the link the patch introduced is still recorded after the restart');
      check('5b-restart', manifestRestart.some((e) => e.attachment?.fileName === 'Structural-note.pdf'),
        'the attachment locator survived the restart');
    }

    // 8-restart — visual evidence survived the process restart, byte for byte,
    // even though the user's original upload file was deleted mid-run.
    if (ids.visual) {
      await openWorkspaceArtifact(driver, ids.visual);
      const renderedAgain = await driver.executeScript(`
        const figure = document.querySelector('[data-testid="artifact-visual-evidence"]');
        const img = document.querySelector('[data-testid="artifact-visual-image"]');
        return figure ? { state: figure.getAttribute('data-visual-state'), src: img ? img.getAttribute('src') : '' } : null;`);
      check('8-restart', renderedAgain?.state === 'ok' && String(renderedAgain?.src || '').startsWith('data:image/png;base64,'),
        'the visual evidence still renders after a real process restart (managed bytes, not the user path)');
      await driver.executeScript(`document.querySelector('[data-testid="artifact-back"]').click();`);
      await sleep(600);
    }
  } catch (err) {
    failures.push(`hard failure: ${err?.stack || err}`);
    console.error(`${TAG} hard failure`, err);
  } finally {
    if (session?.driver && profileSnapshot) {
      try { await restoreLocalStorage(session.driver, profileSnapshot); console.log(`${TAG} WebView2 profile localStorage restored`); }
      catch (e) { failures.push(`could not restore the profile's localStorage: ${e?.message || e}`); }
    }
    await endSession(session);
    try { fake.kill(); } catch {}
    if (failures.length === 0) {
      // A PASSING run leaves nothing behind. Cleanup addresses ONLY the isolated
      // root (GUNNARS_DATA_DIR); the production library is never a target.
      removeLibraryFolders(ids.kbs || [], TAG);
      if (ids.assetDir) {
        try { rmSync(ids.assetDir, { recursive: true, force: true }); console.log(`${TAG} removed the isolated source copy`); } catch {}
      }
      for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
    } else {
      // v3.79.23 triage — a FAILING run destroys NOTHING. The isolated database
      // (with its WAL), the library files, the source copies and the WebView2
      // profile are the evidence triage reads; they stay where the run wrote
      // them, under the isolated root, and are never auto-deleted.
      console.error(`${TAG} run FAILED (${failures.length}) — RETAINING evidence under ${RUN_ROOT}`);
      for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) {
        if (existsSync(f)) console.error(`${TAG}   retained: ${f}`);
      }
    }
    writeEvidence();
  }

  console.log(`${TAG} timings: ${JSON.stringify(timings)}`);
  if (failures.length) {
    console.error(`\n${TAG} ❌ ${failures.length} failure(s) of ${assertions} assertions:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(`\n${TAG} ✅ ARTIFACT JOURNEY PASSED — ${assertions} assertions across a real process restart.`);
}

main();
