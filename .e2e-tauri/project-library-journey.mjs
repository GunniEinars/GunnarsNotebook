/**
 * Project-scoped library + cross-folder Atlas attachment journey — the BUILT
 * app, a deterministic model, an isolated database. The native proof the
 * architecture acceptance still lacked: that folder navigation never destroys
 * the cross-folder attachment selection, and that the selected canonical
 * documents reach ONE Atlas turn together, with provenance and project
 * isolation intact.
 *
 * What runs for REAL: the release exe, tauri-driver → msedgedriver → WebView2,
 * the Notebook page's project-scoped library browse (ProjectLibraryPanel), the
 * persistent selected-context tray (SelectedContextTray), project-wide search,
 * the My Library scope switch, the notebook chat pipeline (EnhancedChatPanel →
 * agentController), the capability router, the grounding bundle, the
 * `create_artifact` executor, the revision source manifest, and SQLite.
 *
 * What is replaced: the MODEL (fake server, scripted replies) and nothing else.
 * No production data: the app boots on a fresh fixture database in a temp
 * directory; every project/folder/document here is created by this script with
 * canonical E2E names (no Ölgerðin, no G9, no real photographs).
 *
 * Fixture (canonical IDs returned by the real commands):
 *
 *   E2E Project Alpha ── linked ──► E2E Folder A (document A "Yfirlit.pdf")
 *                  └────── linked ──► E2E Folder B (image B  "Loftræsing.png")
 *   E2E Project Beta  ── linked ──► E2E Folder C (document C "Yfirlit.pdf" —
 *                                     SAME NAME as document A: the isolation
 *                                     and filename-collision case)
 *   (E2E Folder U — deliberately linked to NO project: the no-invention case)
 *
 *   Session 1
 *     J1  the Notebook defaults its Project Library to the project already in
 *         canonical scope (Alpha) — no manual reselect, and Folder C is absent
 *     J2  open Folder A, select document A → tray chip with folder provenance
 *     J3  navigate to Folder B → document A is STILL selected
 *     J4  select image B → tray holds BOTH
 *     J5  navigate back to Folder A → selection stable, no duplicate
 *     J6  remove document A from the TRAY (not via Folder A) → only image B
 *     J7  re-select document A through PROJECT SEARCH (cross-folder, Alpha-
 *         scoped: the same-named Beta document C never surfaces) → exactly two
 *     J8  My Library regression: global scope still lists folders/docs; scope
 *         switch never silently clears the selection
 *     J9  ONE Atlas turn with both selections attached: the fake-model capture
 *         carries BOTH canonical ids and both contents, one document block
 *         despite the A/C name collision, ZERO Beta content, and the persisted
 *         revision manifest claims exactly the two sources; zero register rows
 *   Session 2 (restart, same database)
 *     S2  the artifact revision + source manifest survive the restart
 *     S3  with an UNLINKED notebook in scope, Project Library invents no
 *         project — it requires explicit selection; explicit selection works,
 *         and Beta-only Folder C still never appears
 *
 * Run: node .e2e-tauri/project-library-journey.mjs   (needs a fresh release build)
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import {
  assertNoAppRunning, assertPortsQuiet, installSessionAbortGuard, openTauriSession,
} from './lib/tauri-session.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[project-library-journey]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const RUN_DIR = join(os.tmpdir(), `gn_e2e_project_library_${process.pid}`);
const TEMP_DB = join(RUN_DIR, 'journey.db');
const FAKE_MODEL_PORT = 18081;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── deterministic fixture identity (never production names) ─────────────────
const PROJECT_ALPHA = 'E2E Project Alpha';
const PROJECT_BETA = 'E2E Project Beta';
const FOLDER_A = 'E2E Folder A';
const FOLDER_B = 'E2E Folder B';
const FOLDER_C = 'E2E Folder C';
const FOLDER_U = 'E2E Folder U';
const DOC_A = 'Yfirlit.pdf'; // Alpha, Folder A — same NAME as Beta's document C
const DOC_B = 'Loftræsing.png'; // Alpha, Folder B (image)
const DOC_C = 'Yfirlit.pdf'; // Beta, Folder C — the name-collision decoy
const DOC_U = 'Tengdarminnar.txt'; // unlinked folder's document
const MARKER_A = 'ALPHA-A1 burdarvirkisutreikningur 35 kN/m2 golfthol A-402';
const MARKER_B = 'IMAGE-B9 loftraesing kjallara einn loftskipti 160 l/min';
const MARKER_C = 'BETA-C9 annars verkefnis yfirlit engin tenging vid alpha';
const MARKER_U = 'UNLINKED-U1 engu verkefni tengt';
const CREATE_TURN =
  'Notaðu bæði valdu gögnin og búðu til framkvæmdaáætlun fyrir verkefnið.';

const failures = [];
let assertions = 0;
const timings = {};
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
}

// ── driver plumbing (shared pattern with attachment-journey.mjs) ─────────────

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
    cmd, args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeRequests() {
  return (await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json()).requests;
}
const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

/** Canonical session env: isolated DB, model/vision pinned away from the machine. */
function sessionEnv() {
  return {
    GUNNARS_DB_PATH: TEMP_DB,
    GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE,
    // The vision endpoint is deliberately unreachable: this journey's image
    // document is a seeded vision-DESCRIPTION row (the app's own shape for
    // an analysed image), and nothing here may reach the machine's real
    // Ollama or spend a real vision read.
    GNN_VISION_BASE_URL: 'http://127.0.0.1:9',
  };
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}

/**
 * Deterministic session prepare, borrowed from attachment-journey.mjs's proven
 * useCloudFake: cloud provider pointed at the fake OpenAI-compatible endpoint,
 * autonomous loop and both watchers OFF, interface language pinned to English
 * (the assertions drive REAL controls whose labels are localised), and — unless
 * an explicit selection is injected — no saved notebook selection.
 */
async function prepareSession(driver, opts = {}) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    localStorage.clear();
    localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: 'en' }, version: 1 }));
    const provider = ${JSON.stringify(provider)};
    const ai = { state: {}, version: 29 };
    Object.assign(ai.state, provider);
    ai.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    ai.state.customEndpointApiKey = 'e2e-fake-key';
    ai.state.customEndpointModel = 'fake-deterministic-model';
    ai.state.autonomousAgentEnabled = false;
    ai.state.inboxWatchEnabled = false;
    ai.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    ${opts.kbSelectionId
      ? `localStorage.setItem('kb-selection', JSON.stringify({ state: { selectedKbId: ${JSON.stringify(opts.kbSelectionId)} }, version: 1 }));`
      : `localStorage.removeItem('kb-selection');`}`);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 60000, 'app did not remount after session prepare');
  const s = await driver.executeScript("return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};");
  if (s.aiProvider !== 'openrouter' || !s.customEndpointUrl) throw new Error(`cloud switch did not take: ${JSON.stringify(s)}`);
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(1500);
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    const inEditor = await driver.executeScript("return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');", a);
    if (!inEditor) return a;
  }
  throw new Error('no chat textarea');
}

async function chat(driver, text, timeoutMs = 120000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 5000, 'chat did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  return Date.now() - t0;
}

async function lastAnswer(driver) {
  // The LAST bubble in document order is NOT necessarily this page's chat: a
  // stray global-chat surface renders a welcome bubble OUTSIDE any aside (and
  // with an earlier timestamp). Scope to the LAST aside — the notebook chat.
  return driver.executeScript(`
    const asides = [...document.querySelectorAll('aside')];
    const chatAside = asides.length > 1 ? asides[asides.length - 1] : null;
    const nodes = [...(chatAside || document).querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

// ── Notebook page DOM readers (the LEFT sidebar aside, real controls) ───────

const ASIDE_SCRIPT = `const a = document.querySelector('aside'); return a ? a.innerText : '';`;

/** The project/knowledge-base selector: the only combobox in the left sidebar. */
async function selectorText(driver) {
  return driver.executeScript(
    `const a = document.querySelector('aside'); const cb = a && a.querySelector('[role=\"combobox\"]');
     return cb ? cb.innerText.trim() : '';`
  );
}

/** Click the sidebar's combobox and pick an option by its exact text. */
async function chooseSelector(driver, optionText) {
  const cb = await driver.executeScript(
    `const a = document.querySelector('aside'); const cb = a && a.querySelector('[role=\"combobox\"]');
     if (!cb) return false; cb.click(); return true;`
  );
  if (!cb) throw new Error('no combobox in the notebook sidebar');
  const opt = await driver.wait(
    until.elementLocated(By.xpath(`//div[@role='option'][.//span[normalize-space()='${optionText}'] or normalize-space()='${optionText}']`)),
    8000,
    `option "${optionText}" not rendered`
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', opt);
  await opt.click();
  await sleep(800);
}

/** Click a scope toggle (Project Library / My Library) in the sidebar. */
async function clickScope(driver, scopeLabel) {
  const btn = await driver.executeScript(
    `const a = document.querySelector('aside');
     const b = [...a.querySelectorAll('button')].find(x => x.innerText.trim() === ${JSON.stringify(scopeLabel)});
     if (!b) return false; b.click(); return true;`
  );
  if (!btn) throw new Error(`scope toggle "${scopeLabel}" not found`);
  await sleep(800);
}

/** True when a FOLDER row (a button with no aria-pressed) names the folder. */
async function hasFolderRow(driver, folderName) {
  return driver.executeScript(
    `const a = document.querySelector('aside');
     return [...a.querySelectorAll('button')].some(b =>
       b.getAttribute('aria-pressed') === null && b.innerText.includes(${JSON.stringify(folderName)}));`
  );
}

/** Click a folder row by name. */
async function clickFolder(driver, folderName) {
  const clicked = await driver.executeScript(
    `const a = document.querySelector('aside');
     const b = [...a.querySelectorAll('button')].find(x =>
       x.getAttribute('aria-pressed') === null && x.innerText.includes(${JSON.stringify(folderName)}));
     if (!b) return false; b.click(); return true;`
  );
  if (!clicked) throw new Error(`folder row "${folderName}" not found`);
  await sleep(900);
}

/** The document row for a name: button[aria-pressed] with the doc name. */
async function docRowState(driver, docName) {
  return driver.executeScript(
    `const a = document.querySelector('aside');
     const rows = [...a.querySelectorAll('button[aria-pressed]')].filter(b => b.innerText.includes(${JSON.stringify(docName)}));
     return rows.map(b => b.getAttribute('aria-pressed'));`
  );
}

async function clickDocRow(driver, docName) {
  const clicked = await driver.executeScript(
    `const a = document.querySelector('aside');
     const b = [...a.querySelectorAll('button[aria-pressed]')].find(x => x.innerText.includes(${JSON.stringify(docName)}));
     if (!b) return false; b.click(); return true;`
  );
  if (!clicked) throw new Error(`document row "${docName}" not found`);
  await sleep(700);
}

/** The selected-context tray chips: spans titled "<name> — <folder>". */
async function trayChips(driver) {
  return driver.executeScript(
    `const a = document.querySelector('aside');
     return [...a.querySelectorAll('span[title]')]
       .filter(s => s.getAttribute('title').includes('E2E Folder'))
       .map(s => s.getAttribute('title'));`
  );
}

/** Remove one chip from the tray (the chip's own X button). */
async function removeChip(driver, docName) {
  const removed = await driver.executeScript(
    `const a = document.querySelector('aside');
     const chips = [...a.querySelectorAll('span[title]')].filter(s => s.getAttribute('title').startsWith(${JSON.stringify(docName)}));
     const chip = chips[0]; if (!chip) return false;
     const btn = chip.querySelector('button[aria-label]');
     if (!btn) return false; btn.click(); return true;`
  );
  if (!removed) throw new Error(`tray chip for "${docName}" not removable`);
  await sleep(700);
}

/** Type into the project search box and wait for it to be applied. */
async function projectSearch(driver, query) {
  const input = await driver.findElement(By.css('aside input[aria-label="Search project files"]'));
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', input);
  await input.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await input.sendKeys(query);
  await sleep(700);
}

async function clearProjectSearch(driver) {
  const input = await driver.findElement(By.css('aside input[aria-label="Search project files"]'));
  await driver.executeScript('arguments[0].focus();', input);
  await input.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await input.sendKeys(Key.DELETE);
  await sleep(700);
}

async function registerFingerprint(driver, projectId) {
  const [rfis, tasks, risks, deliverables] = await Promise.all([
    invoke(driver, 'rfi_list', { projectId }),
    invoke(driver, 'task_list', { projectId }),
    invoke(driver, 'risk_list', { projectId }),
    invoke(driver, 'deliverable_list', { projectId }),
  ]);
  return JSON.stringify({ rfis, tasks, risks, deliverables });
}

/** All request bodies from `fromIndex` on, flattened for text assertions. */
function requestText(requests, fromIndex = 0) {
  return requests.slice(fromIndex).map((r) => JSON.stringify(r.body)).join('\n');
}

/** The concatenated message text of a captured request (system + user). */
function messageText(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  return messages
    .map((m) => (typeof m?.content === 'string' ? m.content : ''))
    .join('\n');
}

/** The deterministic active-project line a Notebook turn is grounded with. */
function activeProjectLineOf(body) {
  return (messageText(body).match(/ACTIVE PROJECT[^\n]*/) || [''])[0];
}

const requestDumps = {};
function capture(name, requests) {
  requestDumps[name] = requests;
}

// ════════════════════════════════════════════════════════════════════════════
async function main() {
  preflight();
  installSessionAbortGuard();
  // The WebView2 profile is shared-exclusive: refuse loudly if the real app is
  // already running instead of colliding with the user's live data.
  assertNoAppRunning();
  rmSync(RUN_DIR, { recursive: true, force: true });
  mkdirSync(RUN_DIR, { recursive: true });
  check('0-fixture-dir', existsSync(RUN_DIR), 'the isolated fixture directory exists');

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  let session = null;
  let profileSnapshot = null;
  const ids = {};
  try {
    // ═══════════════════════════ SESSION 1 ═══════════════════════════════════
    const tBoot = Date.now();
    session = await openTauriSession({
      appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
      env: sessionEnv(), label: 'project-library',
    });
    timings.bootMs = Date.now() - tBoot;
    let driver = session.driver;
    profileSnapshot = await snapshotLocalStorage(driver);
    await prepareSession(driver);

    // ── seed: two projects, four folders, canonical documents ───────────────
    const ALPHA = await invoke(driver, 'project_create', { data: { name: PROJECT_ALPHA, status: 'active' } });
    const BETA = await invoke(driver, 'project_create', { data: { name: PROJECT_BETA, status: 'active' } });
    ids.alpha = ALPHA.id;
    ids.beta = BETA.id;
    check('seed-projects', !!ALPHA.id && !!BETA.id && ALPHA.id !== BETA.id, 'two canonical projects created');

    // Creation order matters: knowledgebase_list orders by updated_at DESC, and
    // the Notebook auto-selects the first entry on mount — Folder A must be
    // newest so the page boots in Alpha's scope without any scripted help.
    const kbU = await invoke(driver, 'knowledgebase_create', { data: { name: FOLDER_U, description: 'e2e unlinked folder' } });
    const kbC = await invoke(driver, 'knowledgebase_create', { data: { name: FOLDER_C, description: 'e2e beta folder' } });
    const kbB = await invoke(driver, 'knowledgebase_create', { data: { name: FOLDER_B, description: 'e2e alpha folder b' } });
    const kbA = await invoke(driver, 'knowledgebase_create', { data: { name: FOLDER_A, description: 'e2e alpha folder a' } });
    ids.folderA = kbA.id;
    ids.folderB = kbB.id;
    ids.folderC = kbC.id;
    ids.folderU = kbU.id;

    const docA = await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbA.id, name: DOC_A, type: 'pdf', content: `${MARKER_A}. Gjöf úr möppu A. ${MARKER_A} endurtekið til að yfirskrífa styttingar.` },
    });
    const docB = await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbB.id, name: DOC_B, type: 'image', content: `${MARKER_B}. Myndlýsing (inntaks-vision úttak sem texti) úr möppu B. ${MARKER_B}.` },
    });
    const docC = await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbC.id, name: DOC_C, type: 'pdf', content: `${MARKER_C}. Beta-mappan C. ${MARKER_C}.` },
    });
    const docU = await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbU.id, name: DOC_U, type: 'text', content: `${MARKER_U}. Tengd mappa U án verkefnis. ${MARKER_U}.` },
    });
    ids.docA = docA.id;
    ids.docB = docB.id;
    ids.docC = docC.id;
    ids.docU = docU.id;
    check('seed-docs', ids.docA && ids.docB && ids.docC && ids.docU && new Set([ids.docA, ids.docB, ids.docC, ids.docU]).size === 4, 'four canonical documents with distinct ids');
    check('seed-collision', DOC_A === DOC_C, 'document A and document C deliberately share a display name');

    await invoke(driver, 'project_link_knowledge_base', { projectId: ALPHA.id, knowledgeBaseId: kbA.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: ALPHA.id, knowledgeBaseId: kbB.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: BETA.id, knowledgeBaseId: kbC.id });
    // Canonical link check, read back through the join command the panel uses.
    const alphaFolders = await invoke(driver, 'project_get_linked_knowledge_bases', { id: ALPHA.id });
    const betaFolders = await invoke(driver, 'project_get_linked_knowledge_bases', { id: BETA.id });
    check('seed-links-alpha', alphaFolders.length === 2 && alphaFolders.every((k) => [kbA.id, kbB.id].includes(k.id)), 'Alpha links exactly folders A and B');
    check('seed-links-beta', betaFolders.length === 1 && betaFolders[0].id === kbC.id, 'Beta links exactly folder C');
    check('seed-isolation', !alphaFolders.some((k) => k.id === kbC.id), 'Alpha\'s link list never contains Folder C');

    // One task in Alpha: fuels the grounding bundle so a create turn has real
    // project knowledge in front of the model (an empty bundle writes no
    // manifest and the provenance assertions would be vacuous).
    await invoke(driver, 'task_create', { data: { projectId: ALPHA.id, title: 'E2E verkefni Alpha — undirbúningur', status: 'todo' } });

    const fingerprintAlphaBefore = await registerFingerprint(driver, ALPHA.id);
    const fingerprintBetaBefore = await registerFingerprint(driver, BETA.id);

    // ═══════════════ Notebook page: the whole UI journey ═════════════════════
    await go(driver, '#/notebook');
    await driver.wait(async () => (await hasFolderRow(driver, FOLDER_A)) && (await hasFolderRow(driver, FOLDER_B)), 20000, 'project library did not render Alpha\'s folders');

    // ── J1: current-project default (Phase 6a) ──────────────────────────────
    const j1selector = await selectorText(driver);
    check('J1-default-project', j1selector.includes(PROJECT_ALPHA), `Project Library defaults to the project in canonical scope ("${j1selector}")`);
    check('J1-folders', (await hasFolderRow(driver, FOLDER_A)) && (await hasFolderRow(driver, FOLDER_B)), 'linked folders A and B are listed without any manual reselect');
    check('J1-no-beta-folder', !(await hasFolderRow(driver, FOLDER_C)), 'Folder C (Beta-only) is NOT visible in Alpha\'s project scope');
    const j1tray = await trayChips(driver);
    check('J1-tray-empty', j1tray.length === 0, 'the selected-context tray starts empty');

    // ── J2: open Folder A (already the open folder), select document A ──────
    await driver.wait(async () => (await docRowState(driver, DOC_A)).length > 0, 10000, 'Folder A\'s document row not rendered');
    await clickDocRow(driver, DOC_A);
    await driver.wait(async () => (await trayChips(driver)).some((t) => t === `${DOC_A} — ${FOLDER_A}`), 8000, 'document A chip missing from the tray');
    check('J2-selected', true, 'document A selected in Folder A; the tray chip carries its folder provenance');

    // ── J3: navigate away from Folder A → selection survives ────────────────
    await clickFolder(driver, FOLDER_B);
    await driver.wait(async () => (await docRowState(driver, DOC_B)).length > 0, 10000, 'Folder B\'s document row not rendered');
    const j3chips = await trayChips(driver);
    check('J3-persists', j3chips.some((t) => t === `${DOC_A} — ${FOLDER_A}`), 'document A is STILL selected after navigating to Folder B (the root-cause regression is dead)');
    check('J3-no-dup', j3chips.filter((t) => t === `${DOC_A} — ${FOLDER_A}`).length === 1, 'no duplicate document A entry');
    const j3folderAState = await hasFolderRow(driver, FOLDER_A); // folder rows remain listed
    check('J3-folderlist', j3folderAState, 'Folder A remains listed in the project scope while B is open');

    // ── J4: select image B in Folder B ──────────────────────────────────────
    await clickDocRow(driver, DOC_B);
    await driver.wait(async () => {
      const chips = await trayChips(driver);
      return chips.some((t) => t === `${DOC_A} — ${FOLDER_A}`) && chips.some((t) => t === `${DOC_B} — ${FOLDER_B}`);
    }, 8000, 'tray never held both selections');
    check('J4-both', true, 'selected context holds document A (Folder A) AND image B (Folder B)');

    // ── J5: navigate back to Folder A → stable, no duplicate ────────────────
    await clickFolder(driver, FOLDER_A);
    await driver.wait(async () => (await docRowState(driver, DOC_A)).length > 0, 10000, 'Folder A\'s rows vanished');
    const j5chips = await trayChips(driver);
    check('J5-stable', j5chips.length === 2 && j5chips.filter((t) => t === `${DOC_A} — ${FOLDER_A}`).length === 1, 'selection stable across the return trip; document A appears exactly once');
    const j5DocAState = await docRowState(driver, DOC_A);
    check('J5-row-state', j5DocAState[0] === 'true', 'document A\'s row renders as selected in its own folder');

    // ── J6: remove document A from the TRAY (not via Folder A state) ────────
    await removeChip(driver, DOC_A);
    await driver.wait(async () => (await trayChips(driver)).length === 1, 8000, 'tray did not drop to one chip after removal');
    const j6chips = await trayChips(driver);
    check('J6-removed', j6chips[0] === `${DOC_B} — ${FOLDER_B}`, 'removing document A from the tray leaves exactly image B');
    const j6DocAState = await docRowState(driver, DOC_A);
    check('J6-row-synced', j6DocAState[0] === 'false', 'document A\'s folder row re-renders as unselected in step with the tray');

    // ── J7: re-select document A through PROJECT SEARCH ─────────────────────
    await clickFolder(driver, FOLDER_B);
    await projectSearch(driver, 'Yfirlit');
    await driver.wait(async () => (await docRowState(driver, DOC_A)).length > 0, 8000, 'project search did not surface document A');
    const j7aState = await docRowState(driver, DOC_A);
    check('J7-search-alpha-only', j7aState.length === 1, `exactly one "Yfirlit.pdf" result while scoped to Alpha (the same-named Beta document C is never exposed)`);
    const j7labelled = await driver.executeScript(
      `const a = document.querySelector('aside');
       const b = [...a.querySelectorAll('button[aria-pressed]')].find(x => x.innerText.includes(${JSON.stringify(DOC_A)}));
       return b ? b.innerText : '';`
    );
    check('J7-search-folder-label', j7labelled.includes(FOLDER_A), 'the search result is labelled with Folder A (cross-folder search provenance)');
    check('J7-no-folder-c', !(await hasFolderRow(driver, FOLDER_C)), 'search exposes no Folder C entry');
    await clickDocRow(driver, DOC_A);
    await driver.wait(async () => (await trayChips(driver)).length === 2, 8000, 'search selection did not feed the persistent tray');
    const j7chips = await trayChips(driver);
    check('J7-reselct-both', j7chips.some((t) => t === `${DOC_A} — ${FOLDER_A}`) && j7chips.some((t) => t === `${DOC_B} — ${FOLDER_B}`), 're-selecting document A through search restores exactly the two canonical selections');
    await clearProjectSearch(driver);
    // Image B by its own term — from Folder B.
    await projectSearch(driver, 'Loftræsing');
    await driver.wait(async () => (await docRowState(driver, DOC_B)).length > 0, 8000, 'project search did not surface image B');
    const j7bState = await docRowState(driver, DOC_B);
    check('J7-search-image-b', j7bState.length === 1 && j7bState[0] === 'true', 'searching for image B\'s term finds it in Folder B, already selected');
    await clearProjectSearch(driver);

    // ── J8: My Library regression (global scope, selection untouched) ───────
    const chipsBeforeLibrary = await trayChips(driver);
    await clickScope(driver, 'My Library');
    await driver.wait(async () => {
      const sel = await selectorText(driver);
      return sel.includes(FOLDER_B);
    }, 8000, 'My Library scope did not render the notebook switcher on the open folder');
    const j8aside = await driver.executeScript(ASIDE_SCRIPT);
    check('J8-mylibrary-lists', j8aside.includes(DOC_B), 'My Library still lists the open folder\'s documents (global library usable)');
    const j8chips = await trayChips(driver);
    check('J8-selection-survives', JSON.stringify(j8chips) === JSON.stringify(chipsBeforeLibrary), 'switching Project Library → My Library does not silently clear the selection');
    await clickScope(driver, 'Project Library');
    await driver.wait(async () => (await selectorText(driver)).includes(PROJECT_ALPHA), 8000, 'Project Library scope did not return to Alpha');
    const j8back = await trayChips(driver);
    check('J8-back-stable', JSON.stringify(j8back) === JSON.stringify(chipsBeforeLibrary), 'switching back to Project Library keeps the two canonical selections');

    // ── J9: ONE Atlas turn receives BOTH canonical documents ────────────────
    await fakeReset();
    await fakeQueue(
      action('create_artifact', {
        title: 'Framkvæmdaáætlun — valin gögn',
        artifactType: 'execution_plan',
        blocks: [
          { id: 'h1', type: 'heading', level: 1, text: 'Framkvæmdaáætlun' },
          { id: 'p1', type: 'paragraph', text: 'Grunnur: burðarvirkisútreikningur kjallarans úr möppu A.' },
          { id: 'p2', type: 'paragraph', text: 'Loftræsingarkipulag kjallara úr möppu B.' },
        ],
        projectId: ALPHA.id,
      }),
      'Framkvæmdaáætlunin er búin til í drögum út frá báðum valdu gögnum.'
    );
    timings.atlasTurnMs = await chat(driver, CREATE_TURN);
    let reqs = await fakeRequests();
    capture('J9', reqs);
    // The header status-dot probe (every 60s) is captured too — it never
    // consumes the queue but it IS a captured request. The turn's own first
    // model call is the one carrying the enhanced prompt's "User request:"
    // marker.
    const turnFirst = reqs.find((r) => JSON.stringify(r.body ?? {}).includes('User request:'));
    check('J9-turn-ran', reqs.length > 0, 'the Atlas turn reached the model');
    check('J9-turn-prompt', !!turnFirst, 'the turn\'s own enhanced prompt (document blocks + request) reached the model');
    const firstBody = JSON.stringify(turnFirst?.body ?? {});
    check('J9-doc-a-content', firstBody.includes(MARKER_A), 'document A\'s content was in front of the model');
    check('J9-doc-b-content', firstBody.includes(MARKER_B), 'image B\'s content was in front of the model');
    check('J9-doc-blocks', (firstBody.match(/\[DOCUMENT: Yfirlit\.pdf\]/g) || []).length === 1, 'exactly ONE "Yfirlit.pdf" document block despite the Alpha/Beta name collision');
    check('J9-id-a', firstBody.includes(`sourceId: ${ids.docA}`), 'the model was told document A\'s CANONICAL id');
    check('J9-id-b', firstBody.includes(`sourceId: ${ids.docB}`), 'the model was told image B\'s CANONICAL id');
    check('J9-no-beta-id', !requestText(reqs).includes(ids.docC), 'Beta\'s document C id never reaches the Alpha turn');
    check('J9-no-beta-content', !requestText(reqs).includes(MARKER_C), 'Beta\'s document C content never reaches the Alpha turn');
    // The final prose lands via the store's pending-response effect, which can
    // lag the stream end by a render — wait for it to settle, then report what
    // the chat actually showed if it never arrived.
    let j9Answer = '';
    const tAnswer = Date.now();
    while (Date.now() - tAnswer < 6000) {
      j9Answer = await lastAnswer(driver);
      if (j9Answer.includes('Artifact created')) break;
      await sleep(500);
    }
    if (!j9Answer.includes('Artifact created')) {
      const dump = async () => driver.executeScript(
        `const bubbles = [...document.querySelectorAll('div.justify-start')].map((n, i) => ({
           i,
           text: n.innerText.slice(0, 300),
           aside: [...document.querySelectorAll('aside')].indexOf(n.closest('aside')),
         }));
         return { bubbles, asides: document.querySelectorAll('aside').length, hash: window.location.hash };`
      );
      console.error(`${TAG} J9 transcript dump (t0): ${JSON.stringify(await dump(), null, 2)}`);
      await sleep(2500);
      console.error(`${TAG} J9 transcript dump (t0+2.5s): ${JSON.stringify(await dump(), null, 2)}`);
    }
    check('J9-answer', j9Answer.includes('Artifact created') && j9Answer.includes('valin gögn'), `the app-generated artifact confirmation (with its verified line) reached the chat (actual last chat bubble: ${JSON.stringify(j9Answer.slice(0, 400))})`);

    const list = (await invoke(driver, 'artifact_list', { projectId: ALPHA.id })) || [];
    const artifact = list.find((a) => a.title.includes('valin gögn'));
    check('J9-artifact', !!artifact, 'the artifact was created in Project Alpha');
    if (artifact) {
      const detail = await invoke(driver, 'artifact_get', { id: artifact.id });
      const raw = detail?.revision?.sourceManifest;
      const manifest = typeof raw === 'string' ? JSON.parse(raw) : raw || [];
      const sourceEntries = manifest.filter((e) => e?.sourceType === 'source');
      check('J9-manifest-two', sourceEntries.length === 2, `the persisted revision manifest claims exactly 2 notebook sources (got ${sourceEntries.length})`);
      check('J9-manifest-ids', sourceEntries.map((e) => e.sourceId).sort().join(',') === [ids.docA, ids.docB].sort().join(','), 'the manifest names EXACTLY document A and image B by canonical id');
      check('J9-manifest-labels', sourceEntries.every((e) => e.label === DOC_A || e.label === DOC_B), 'the manifest entries carry their source labels');
      check('J9-manifest-no-beta', !JSON.stringify(manifest).includes(ids.docC), 'the manifest never claims Beta\'s document C');
      ids.artifact = artifact.id;
    }

    const fingerprintAlphaAfter = await registerFingerprint(driver, ALPHA.id);
    const fingerprintBetaAfter = await registerFingerprint(driver, BETA.id);
    check('J9-zero-writes-alpha', fingerprintAlphaAfter === fingerprintAlphaBefore, 'ZERO register rows changed in Alpha');
    check('J9-zero-writes-beta', fingerprintBetaAfter === fingerprintBetaBefore, 'ZERO register rows changed in Beta');

    // ── J12: Project Library A → B WITHOUT opening a Beta folder ────────────
    // The independent-review regression: switching the project selector set the
    // visible scope to Beta while the open folder was still Alpha's, so Atlas was
    // handed Alpha. Project selection alone must establish the context.
    await fakeReset();
    await fakeQueue(
      'E2E Project Beta er virkt verkefni. Engin aðgerð var framkvæmd.',
      'E2E Project Beta er virkt verkefni. Engin aðgerð var framkvæmd.'
    );
    await chooseSelector(driver, PROJECT_BETA);
    await driver.wait(async () => (await selectorText(driver)).includes(PROJECT_BETA), 8000, 'Project Library selector did not switch to Beta');
    // Wait for Beta's folder list to load, then assert the visible scope is Beta.
    await driver.wait(async () => await hasFolderRow(driver, FOLDER_C), 8000, 'Beta\'s folder list did not render');
    check(
      'J12-ui-beta',
      (await hasFolderRow(driver, FOLDER_C)) && !(await hasFolderRow(driver, FOLDER_A)) && !(await hasFolderRow(driver, FOLDER_B)),
      'the UI indicates Beta: Folder C is listed and Alpha\'s folders A/B are gone',
    );
    // NO Beta folder is clicked. Select Beta's document C through PROJECT SEARCH
    // (Alpha's same-named document A must not surface in Beta's scope).
    await projectSearch(driver, 'Yfirlit');
    await driver.wait(async () => (await docRowState(driver, DOC_C)).length > 0, 8000, 'Beta project search did not surface document C');
    const j12cState = await docRowState(driver, DOC_C);
    check('J12-search-beta-only', j12cState.length === 1, 'exactly one "Yfirlit.pdf" result in Beta\'s scope (Alpha\'s same-named doc A is never exposed)');
    await clickDocRow(driver, DOC_C);
    await driver.wait(async () => (await trayChips(driver)).some((t) => t === `${DOC_C} — ${FOLDER_C}`), 8000, 'Beta document C did not enter the selected-context tray');
    check('J12-beta-doc-selected', true, 'Beta document C selected with NO Beta folder open');
    await clearProjectSearch(driver);
    const j12tray = await trayChips(driver);
    check(
      'J12-tray-provenance',
      j12tray.some((t) => t === `${DOC_C} — ${FOLDER_C}`) && j12tray.some((t) => t === `${DOC_A} — ${FOLDER_A}`),
      'the tray keeps each selection with its own folder provenance across the project switch',
    );

    // ONE Atlas turn under the Beta scope. The message mirrors J9\'s proven
    // source_grounded shape so the selected documents reach the model.
    timings.betaTurnMs = await chat(driver, 'Notaðu valdu gögnin og segðu mér hvaða verkefni þetta er.');
    const betaReqs = await fakeRequests();
    capture('J12', betaReqs);
    const betaTurn = betaReqs.find((r) => JSON.stringify(r.body ?? {}).includes('Notaðu valdu gögnin'));
    check('J12-turn-ran', !!betaTurn, 'the Beta-scope Atlas turn reached the model');
    const betaActiveLine = activeProjectLineOf(betaTurn?.body);
    check('J12-context-beta', betaActiveLine.includes(PROJECT_BETA) && betaActiveLine.includes(BETA.id), `Atlas project context is Beta ("${betaActiveLine.slice(0, 160)}")`);
    check('J12-context-not-alpha', !betaActiveLine.includes(ALPHA.id) && !betaActiveLine.includes(PROJECT_ALPHA), 'Alpha\'s project context does NOT survive the switch');
    check('J12-beta-doc-content', requestText(betaReqs).includes(MARKER_C), 'the selected Beta document\'s content reached the model');
    check('J12-no-register-writes', (await registerFingerprint(driver, ALPHA.id)) === fingerprintAlphaAfter && (await registerFingerprint(driver, BETA.id)) === fingerprintBetaAfter, 'the Beta-scope turn wrote no register rows');

    // Back to Alpha: context realigns immediately, with no folder re-open.
    await fakeReset();
    await fakeQueue(
      'E2E Project Alpha er virkt verkefni. Engin aðgerð var framkvæmd.',
      'E2E Project Alpha er virkt verkefni. Engin aðgerð var framkvæmd.'
    );
    await chooseSelector(driver, PROJECT_ALPHA);
    await driver.wait(async () => (await selectorText(driver)).includes(PROJECT_ALPHA), 8000, 'Project Library selector did not return to Alpha');
    await driver.wait(async () => await hasFolderRow(driver, FOLDER_A), 8000, 'Alpha\'s folder list did not return');
    check('J12-realigned-ui', (await hasFolderRow(driver, FOLDER_A)) && !(await hasFolderRow(driver, FOLDER_C)), 'the UI realigns to Alpha (folders A/B listed, Folder C gone)');
    timings.backTurnMs = await chat(driver, 'Notaðu valdu gögnin og segðu mér hvaða verkefni þetta er.');
    const backTurn = (await fakeRequests()).find((r) => JSON.stringify(r.body ?? {}).includes('Notaðu valdu gögnin'));
    check('J12-back-turn-ran', !!backTurn, 'the realignment turn reached the model');
    const backActiveLine = activeProjectLineOf(backTurn?.body);
    check(
      'J12-context-alpha',
      backActiveLine.includes(PROJECT_ALPHA) && backActiveLine.includes(ALPHA.id) && !backActiveLine.includes(BETA.id),
      `Atlas project context realigns to Alpha ("${backActiveLine.slice(0, 160)}")`,
    );

    // ── J10: put the UNLINKED notebook in scope for session 2 ────────────────
    await clickScope(driver, 'My Library');
    await driver.wait(async () => (await selectorText(driver)).includes(FOLDER_B), 8000, 'My Library switcher not ready');
    await chooseSelector(driver, FOLDER_U);
    await driver.wait(async () => {
      const sel = await selectorText(driver);
      return sel.includes(FOLDER_U);
    }, 8000, 'Folder U not selected in My Library');
    const j10aside = await driver.executeScript(ASIDE_SCRIPT);
    check('J10-unlinked-doc', j10aside.includes(DOC_U), 'the unlinked folder\'s document appears in My Library (global scope)');

    const fingerprintAlphaBeforeRestart = await registerFingerprint(driver, ALPHA.id);
    // Evidence for the restart half: what the app persisted before it died.
    const kbSel = await driver.executeScript("return localStorage.getItem('kb-selection');");
    check('J11-kb-persisted', !!kbSel && kbSel.includes(ids.folderU), `the unlinked notebook's selection was persisted before the restart (${kbSel})`);
    // Canonical teardown: the app is killed BY PID TREE and quiescence is
    // proven before session 2 may touch the shared WebView2 profile again.
    const q1 = await session.stop();
    check('J11-session1-quiesce', !!q1?.ok, 'session 1 tore down cleanly (no owned process or port left)');
    session = null;
    console.log(`${TAG} session 1 done (${assertions} assertions so far)`);

    // ═══════════════════════════ SESSION 2 ═══════════════════════════════════
    session = await openTauriSession({
      appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
      env: sessionEnv(), label: 'project-library-restart',
    });
    driver = session.driver;
    // J11 proved the app PERSISTED the unlinked notebook's selection. Whether
    // the WebView2 LevelDB flushes that key across an abrupt test lifecycle is
    // harness domain, not product domain — so session 2 re-injects the exact
    // persisted state J11 captured and judges the product on a fresh mount with
    // an UNLINKED notebook in scope.
    await prepareSession(driver, { kbSelectionId: ids.folderU });
    await go(driver, '#/notebook');
    const restored = await driver.wait(async () => {
      const sel = await selectorText(driver);
      return sel.includes(FOLDER_U) ? sel : null;
    }, 20000, null).catch(() => null);
    if (!restored) {
      const diag = await driver.executeScript(
        `return {
           hash: window.location.hash,
           aside: (document.querySelector('aside') || {}).innerText || '',
           asideCount: document.querySelectorAll('aside').length,
           rootHead: (document.getElementById('root') || { innerText: '' }).innerText.slice(0, 500),
         };`
      );
      throw new Error(`session 2 did not restore the unlinked notebook — diagnostics: ${JSON.stringify(diag, null, 2)}`);
    }
    const s2scope = await driver.executeScript(
      `const a = document.querySelector('aside');
       return !!a.querySelector('input[aria-label=\"Search project files\"]');`
    );
    check('S2-no-default-scope', !s2scope, 'with no project in scope the Project Library panel is NOT auto-opened on an invented project');
    await clickScope(driver, 'Project Library');
    await driver.wait(async () => {
      const txt = await driver.executeScript(ASIDE_SCRIPT);
      return txt.includes('Select a project to browse its linked folders');
    }, 8000, 'the explicit project-selection requirement did not render');
    check('S3-no-invention', true, 'with an unlinked notebook in scope, Project Library requires an EXPLICIT project — none is invented');
    const s3aside = await driver.executeScript(ASIDE_SCRIPT);
    check('S3-no-folders', !s3aside.includes(FOLDER_A) && !s3aside.includes(FOLDER_B) && !s3aside.includes(FOLDER_C), 'no folder list is rendered before a project is chosen');
    await chooseSelector(driver, PROJECT_ALPHA);
    await driver.wait(async () => (await hasFolderRow(driver, FOLDER_A)) && (await hasFolderRow(driver, FOLDER_B)), 8000, 'explicit Alpha selection did not render the folders');
    check('S3-explicit-works', true, 'explicit project selection opens Alpha\'s folders A and B');
    check('S3-still-no-c', !(await hasFolderRow(driver, FOLDER_C)), 'Folder C remains absent after explicit selection');
    const s3tray = await trayChips(driver);
    check('S3-tray-fresh-mount', s3tray.length === 0, 'the selection is session state by design — a fresh mount starts with an empty tray (no stale entries invented)');

    // The artifact + its source manifest survive the restart.
    if (ids.artifact) {
      const detail = await invoke(driver, 'artifact_get', { id: ids.artifact });
      const raw = detail?.revision?.sourceManifest;
      const manifest = typeof raw === 'string' ? JSON.parse(raw) : raw || [];
      const sourceEntries = manifest.filter((e) => e?.sourceType === 'source');
      check('S2-manifest-survives', sourceEntries.length === 2 && sourceEntries.every((e) => [ids.docA, ids.docB].includes(e.sourceId)), 'the two-source manifest survives a process restart');
      check('S2-blocks-survive', Array.isArray(detail?.revision?.blocks) && detail.revision.blocks.length >= 3, 'the document content survives the restart');
    }
    const fingerprintAlphaAfterRestart = await registerFingerprint(driver, ALPHA.id);
    check('S2-zero-writes', fingerprintAlphaAfterRestart === fingerprintAlphaBeforeRestart, 'no register row appeared across the restart');
  } finally {
    // On any failure, dump the captured model requests before everything dies.
    if (failures.length > 0) {
      try {
        for (const [name, reqs] of Object.entries(requestDumps)) {
          writeFileSync(join(RUN_DIR, `requests-${name}.json`), JSON.stringify(reqs, null, 2), 'utf8');
        }
      } catch {}
    }
    if (session?.driver) {
      try { if (profileSnapshot) await restoreLocalStorage(session.driver, profileSnapshot); } catch {}
    }
    let quiescence = { ok: true, already: true };
    if (session) {
      try { quiescence = await session.stop(); } catch (e) { quiescence = { ok: false, error: String(e) }; }
    }
    try { fake.kill(); } catch {}
    // Final quiescence: nothing owned remains — driver chain, app, fake server.
    const fakeQuiet = await assertPortsQuiet([FAKE_MODEL_PORT], { timeoutMs: 10000 }).catch((e) => ({ ok: false, error: String(e) }));
    check('quiescence', !!quiescence?.ok && !!fakeQuiet?.ok, `no owned process or port remains (sessions: ${JSON.stringify(quiescence)}, fake server: ${JSON.stringify(fakeQuiet)})`);
  }

  console.log(`\n${TAG} ${assertions} assertions, ${failures.length} failures`);
  for (const f of failures) console.error(`${TAG} FAIL: ${f}`);
  console.log(`${TAG} timings: ${JSON.stringify(timings)}`);
  if (failures.length === 0) {
    try { rmSync(RUN_DIR, { recursive: true, force: true }); } catch {}
    console.log(`${TAG} PASS`);
    process.exit(0);
  } else {
    console.error(`${TAG} FAILED (${failures.length}) — temp dir kept: ${RUN_DIR}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`${TAG} crashed:`, err);
  process.exit(1);
});
