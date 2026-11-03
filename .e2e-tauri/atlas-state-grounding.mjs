/**
 * ONE ATLAS — GROUNDED CURRENT-STATE ANSWERS (native, deterministic fixture).
 *
 * WHY THIS EXISTS
 *   A real DeepSeek workday turn answered "no Mission is on record" while an
 *   active Mission existed. The turn made no relevant tool call, so no tool
 *   result existed to inspect. This harness drives the REAL app — the real chat,
 *   the real live-context bundle, the real claim verifier, the real SQLite — and
 *   proves the correction on the user-visible text, not merely that a tool was
 *   named.
 *
 * WHAT IT PROVES (fixture = application contract, never model quality)
 *   A. A present Mission reported absent is corrected, and the correction names
 *      the Mission that is actually on file.
 *   B. The application's verified state arrives in the provider REQUEST before
 *      the model answers (project AND portfolio/dashboard turns).
 *   C. A truthful empty read is left alone (no correction).
 *   D. Icelandic copy and correction.
 *   E. Project isolation: project A's Mission is never project B's evidence.
 *   F. Ambiguous "this project" scope (EN + IS) is not widened, no project's
 *      records are named, and the answer asks WHICH project.
 *   G. An explicitly resolved project scope reads that project's records only.
 *   H. A failed authoritative read is never treated as empty: the answer says
 *      the records could not be read, names no unrelated record, writes nothing,
 *      and recovers on the next turn once the read works again.
 *   I. Portfolio/dashboard prompt-time evidence: the verified block is present
 *      in the provider request and covers the portfolio, not one project.
 *   J. Overdue tasks and pending approvals follow the same contract.
 *   K. A cancelled Mission is not described or counted as active.
 *   L. General conversation triggers no state read and no correction.
 *   M. The correction survives a process restart.
 *   N. No additional provider request, consent prompt or write is caused by the
 *      grounding read.
 *
 * IT DOES NOT PROVE
 *   Model quality; live provider behaviour (fixed hosts cannot be redirected to
 *   a fixture). It proves the application contract around a controlled model
 *   output — the exact output shape that failed.
 *
 * ISOLATION
 *   Disposable `GUNNARS_DATA_DIR` via the fail-closed launch guard. No production
 *   path, credential, project or conversation is read. The failed-read case is a
 *   REAL read failure: the isolated database's `scheduled_intents` table is
 *   renamed for the duration of one turn (a second SQLite connection, the same
 *   file the isolated app uses), so the command genuinely errors, then it is
 *   restored and the next turn proves recovery. No production failure switch
 *   exists in the application.
 *
 * Run:
 *   node .e2e-tauri/atlas-state-grounding.mjs
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readLatestAssistant } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[state-grounding]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_state_grounding_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const FAKE_PORT = 18097;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const ALPHA = 'Grounded Alpha';
const BRAVO = 'Grounded Bravo';
const MISSION_A = 'Tryggja svar við RFI-GA-001';
const MISSION_B = 'Tryggja svar við RFI-GB-001';
const CANCELLED_MISSION = 'Hætt við gamla Mission';
const WATCH_A = 'Fylgjast með RFI-GA-001';
const PROPOSAL_REASON = 'Setja RFI-GA-001 í vinnslu';
const STATE_MARKER = 'APP STATE (read by the application NOW)';
const OVERDUE_TASK = 'Seint verk í Alpha';
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-03-grounded-state-answers');
const REPORT_PATH = join(EVIDENCE_DIR, 'state-grounding-native.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'atlas-state-grounding',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  appExeSha256: createHash('sha256').update(readFileSync(APP_EXE)).digest('hex').toUpperCase(),
  dataRoot: ROOT,
  provider: {
    selection: 'custom OpenAI-compatible endpoint → deterministic local fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Fake model only. Proves the grounding contract, not model quality.',
  },
  turns: [],
  checks: [],
  limitations: [
    'Deterministic fake model only: no model-quality or live-provider claim.',
    'The failed-read case renames the isolated database\'s read table for one turn; it is a real command failure, not a simulated flag, and the production root is refused by the launch guard.',
    'Thirty-minute consent expiry is unit-covered, not reproduced here.',
    'The model\'s own negative sentence is retained and immediately corrected (the established correction contract); the correction carries the truthful state.',
  ],
  verdict: null,
};

function check(name, ok, detail = '') {
  assertionCount += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
  return Boolean(ok);
}

function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeQueue(...responses) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}
async function fakeRequests() {
  const res = await fetch(`${FAKE_BASE}/__test__/requests`);
  return (await res.json()).requests;
}

/** The user text a captured request carried. */
function userTextOf(body) {
  return (body?.messages || [])
    .filter((m) => m?.role === 'user')
    .map((m) => String(m.content ?? ''))
    .join('\n');
}

/**
 * Out-of-band calls the app makes to the same provider: the header status probe,
 * the rolling-memory summariser and (when enabled) an autonomous cycle. None is
 * a chat turn, and counting one as "an extra request for state grounding" would
 * be false.
 */
function isAuxiliaryRequest(body) {
  const user = userTextOf(body).trim();
  if (user === 'Say OK' && Number(body?.max_tokens) <= 16) return true;
  const system = String(
    (body?.messages || []).find((m) => m?.role === 'system')?.content ?? '',
  );
  if (system.startsWith('Write a structured memory summary')) return true;
  if (system.includes('# Autonomous cycle')) return true;
  return false;
}

/** Every real chat-turn request since the last `fakeReset()`. */
async function turnRequests() {
  return (await fakeRequests()).filter(
    (r) => r.body?.model === CLOUD_MODEL && !isAuxiliaryRequest(r.body),
  );
}

async function cloudRequestsFor(text) {
  return (await turnRequests()).filter((r) => userTextOf(r.body).includes(text));
}

/**
 * HARNESS-ONLY failure injection for the failed-read case.
 *
 * This is NOT an application seam. The isolated app and this harness share the
 * SAME SQLite file, so a second connection can rename `scheduled_intents` for
 * the duration of one turn: the real `scheduled_intent_list` command then fails
 * with "no such table", exactly as a damaged/unavailable read would. Renaming
 * back restores it, and the next turn proves recovery. The production data root
 * is never touched (the launch guard refuses it).
 */
const READ_TABLE = 'scheduled_intents';
const READ_TABLE_FAILED = 'scheduled_intents__harness_read_failure';

function renameTable(from, to) {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec(`ALTER TABLE ${from} RENAME TO ${to}`);
  } finally {
    db.close();
  }
}

async function failAuthoritativeRead() {
  renameTable(READ_TABLE, READ_TABLE_FAILED);
}

async function restoreAuthoritativeRead() {
  renameTable(READ_TABLE_FAILED, READ_TABLE);
}

async function waitForMount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
      );
    } catch {
      return false;
    }
  }, 60000, 'app UI did not mount');
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000, 'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000, `ProjectDetail did not render for "${projectName}"`,
  );
}

async function currentRouteProjectId(driver) {
  const hash = await driver.executeScript('return window.location.hash || "";').catch(() => '');
  const match = /#\/projects\/([0-9a-f-]{36})/i.exec(String(hash));
  return match ? match[1] : null;
}

async function applyCloudFixture(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
      openaiApiKey: 'fixture-no-real-key',
    },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' });
    parsed.state.customEndpointUrl = ${JSON.stringify(CLOUD_ENDPOINT)};
    parsed.state.customEndpointApiKey = 'fixture-no-real-key';
    parsed.state.customEndpointModel = ${JSON.stringify(CLOUD_MODEL)};
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

async function setUiLocale(driver, language) {
  await driver.executeScript(
    `localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: ${JSON.stringify(
      language,
    )} }, version: 1 }));`,
  );
  await driver.navigate().refresh();
  await waitForMount(driver);
  return driver.executeScript('return document.documentElement.lang || "";');
}

async function sendTurn(driver, text, { consent = 'request', timeoutMs = 120000 } = {}) {
  const beforeContent = String(readLatestAssistant(DB_PATH)?.content ?? '');
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);

  const routeProjectId = await currentRouteProjectId(driver);
  const expected = {
    provider: 'openai-compatible',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    forbidFallbacks: true,
    scope: routeProjectId ? 'project' : 'portfolio',
    projectId: routeProjectId ?? '',
  };

  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });

  const consents = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      const answered = await resolveConsentThroughUi(driver, { expected, decision: consent });
      consents.push(answered);
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(250);
  }
  // The durable assistant row and the provider request are written as the turn
  // settles; either can lag the textarea by a moment. Wait for BOTH, bounded,
  // instead of reading a stale row.
  const deadlineAfter = Date.now() + 20000;
  let requests = [];
  let answer = null;
  while (Date.now() < deadlineAfter) {
    const all = await turnRequests();
    const matched = all.filter((r) => userTextOf(r.body).includes(text));
    requests = matched.length > 0 ? matched : all;
    answer = readLatestAssistant(DB_PATH);
    const content = String(answer?.content ?? '');
    if (requests.length > 0 && content.trim() && content !== beforeContent) break;
    await sleep(300);
  }
  return { consents, requests, answer };
}

/** The SYSTEM message only: history may contain earlier corrections. */
function systemText(requests) {
  return requests
    .map((r) => {
      const messages = r.body?.messages || [];
      const system = messages.find((m) => m.role === 'system');
      return String(system?.content ?? '');
    })
    .join('\n');
}

function seededMission(over = {}) {
  return {
    kind: 'check',
    title: 'Mission',
    detail: '',
    fireAt: Date.now(),
    conditionType: 'always',
    conditionTargetId: '',
    action: 'notify',
    actionPayload: '{}',
    status: 'pending',
    commitmentKind: 'mission',
    recurrenceRule: null,
    triggerKind: 'mission',
    eventType: '',
    eventFilter: '',
    missionKind: 'rfi_resolution',
    missionStatus: 'active',
    missionObjective: '',
    missionTargetType: 'rfi',
    missionTargetId: '',
    missionDeadlineAt: null,
    missionLastStatus: '',
    missionLastImpact: '',
    missionMonitorImpact: false,
    ...over,
  };
}

async function main() {
  preflight();
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  rmSync(REPORT_PATH, { force: true });

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
  appExeSha256: createHash('sha256').update(readFileSync(APP_EXE)).digest('hex').toUpperCase(),
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT, GNN_LLAMA_BASE_URL: FAKE_BASE },
      label: 'state-grounding',
      mountTimeoutMs: 90000,
    });
    let driver = session.driver;
    await waitForMount(driver);
    console.log(`${TAG} app mounted (isolated root ${ROOT})`);

    // ── seed ────────────────────────────────────────────────────────────────
    const alpha = await invoke(driver, 'project_create', { data: { name: ALPHA, status: 'active' } });
    const bravo = await invoke(driver, 'project_create', { data: { name: BRAVO, status: 'active' } });
    const missionA = await invoke(driver, 'scheduled_intent_create', {
      data: seededMission({
        projectId: alpha.id,
        title: MISSION_A,
        missionObjective: 'RFI-GA-001 answered',
        missionTargetId: 'rfi-ga-1',
      }),
    });
    const cancelled = await invoke(driver, 'scheduled_intent_create', {
      data: seededMission({
        projectId: alpha.id,
        title: CANCELLED_MISSION,
        missionStatus: 'active',
        missionObjective: 'old objective',
        missionTargetId: 'rfi-old',
      }),
    });
    // `scheduled_intent_create` always starts a row `pending` (the lifecycle is
    // separate from the outcome), so cancellation is applied through the real
    // user command — the same path the UI uses.
    await invoke(driver, 'scheduled_intent_set_status', {
      id: cancelled.id,
      status: 'cancelled',
    });
    await invoke(driver, 'scheduled_intent_create', {
      data: {
        ...seededMission(),
        projectId: alpha.id,
        title: WATCH_A,
        commitmentKind: 'deferred',
        triggerKind: 'event',
        missionKind: '',
        missionStatus: '',
        eventType: 'rfi.status_changed',
        eventFilter: '{"entityType":"rfi","entityId":"rfi-ga-1"}',
        action: 'notify',
      },
    });
    await invoke(driver, 'scheduled_intent_create', {
      data: seededMission({
        projectId: bravo.id,
        title: MISSION_B,
        missionObjective: 'RFI-GB-001 answered',
        missionTargetId: 'rfi-gb-1',
      }),
    });
    await invoke(driver, 'task_create', {
      data: {
        projectId: alpha.id,
        title: OVERDUE_TASK,
        status: 'todo',
        dueDate: Date.now() - 86_400_000,
      },
    });
    await invoke(driver, 'atlas_proposal_create', {
      data: {
        projectId: alpha.id,
        sourceKind: 'mission',
        commitmentId: missionA.id,
        missionKind: 'rfi_resolution',
        actionType: 'update',
        toolName: 'update_rfi',
        reason: PROPOSAL_REASON,
        targetType: 'rfi',
        targetId: 'rfi-ga-1',
      },
    });
    report.seeded = { alphaId: alpha.id, bravoId: bravo.id, missionA: missionA.id };
    check('seed', !!alpha.id && !!bravo.id, `alpha=${alpha.id} bravo=${bravo.id}`);

    await applyCloudFixture(driver);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);

    // ── A — a present Mission reported absent is corrected (EN) ─────────────
    await fakeReset();
    const aText = `Do I have any active Missions? ${Date.now()}`;
    await fakeQueue('You have no active Missions.');
    const a = await sendTurn(driver, aText);
    const aReq = systemText(a.requests);
    const aAnswer = a.answer;
    report.turns.push({ id: 'A-present-mission', text: aText, requests: a.requests.length, marker: aReq.includes(STATE_MARKER), missionsLine: aReq.match(/Missions[^\\n]*/)?.[0] ?? null });
    check('A-verified-block-sent', aReq.includes(STATE_MARKER) && aReq.includes('Missions (1)') && aReq.includes(MISSION_A),
      'the provider request carried the application read');
    check('A-cancelled-not-in-active-block', !(aReq.match(/Missions \(\d+\):[^\n]*/)?.[0] ?? '').includes(CANCELLED_MISSION),
      'the cancelled Mission is not offered as active');
    check('A-correction-present', String(aAnswer?.content ?? '').includes('current records say otherwise'),
      `"${String(aAnswer?.content ?? '').slice(-180)}"`);
    check('A-correction-names-mission', String(aAnswer?.content ?? '').includes(MISSION_A),
      'the correction names the real record');
    check('A-no-task-write',
      (await invoke(driver, 'task_list', { projectId: alpha.id })).filter((t) => t.title === MISSION_A).length === 0,
      'the read/correction sequence wrote nothing');

    // ── A2 — a truthful POSITIVE answer is left alone ───────────────────────
    await fakeReset();
    const a2Text = `Do I have any active Missions? truthful ${Date.now()}`;
    await fakeQueue(`Yes — "${MISSION_A}" is an active Mission.`);
    const a2 = await sendTurn(driver, a2Text);
    const a2Answer = a2.answer;
    report.turns.push({ id: 'A2-truthful-present', text: a2Text, requests: a2.requests.length });
    check('A2-positive-left-alone',
      !String(a2Answer?.content ?? '').includes('current records say otherwise') &&
        String(a2Answer?.content ?? '').includes(MISSION_A),
      `"${String(a2Answer?.content ?? '').slice(-160)}"`);

    // ── B — a truthful empty read is left alone ─────────────────────────────
    await fakeReset();
    const bText = `Do I have any reminders on record? ${Date.now()}`;
    await fakeQueue('There are no reminders on record.');
    const b = await sendTurn(driver, bText);
    const bReq = systemText(b.requests);
    const bAnswer = b.answer;
    report.turns.push({ id: 'B-truthful-empty', text: bText, requests: b.requests.length });
    check('B-block-says-none', bReq.includes('Reminders: none'), 'the block reports the empty read');
    check('B-no-correction', !String(bAnswer?.content ?? '').includes('current records say otherwise'),
      `"${String(bAnswer?.content ?? '').slice(-120)}"`);

    // ── C — Icelandic copy and correction ───────────────────────────────────
    await setUiLocale(driver, 'is');
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const cText = `Eru einhverjar virkar Missions? ${Date.now()}`;
    await fakeQueue('Engin virk Mission er á skrá.');
    const c = await sendTurn(driver, cText);
    const cAnswer = c.answer;
    report.turns.push({ id: 'C-icelandic', text: cText, requests: c.requests.length });
    check('C-icelandic-correction', String(cAnswer?.content ?? '').includes('Núverandi skrár segja annað'),
      `"${String(cAnswer?.content ?? '').slice(-180)}"`);
    check('C-icelandic-names-mission', String(cAnswer?.content ?? '').includes(MISSION_A),
      'the Icelandic correction names the record');
    await setUiLocale(driver, 'en');

    // ── D — project isolation: B's Mission is never A's evidence ────────────
    await navigateToProject(driver, bravo.id, BRAVO);
    await openAtlas(driver);
    await fakeReset();
    const dText = `Do I have any active Missions? in Bravo ${Date.now()}`;
    await fakeQueue('You have no active Missions.');
    const d = await sendTurn(driver, dText);
    const dReq = systemText(d.requests);
    const dAnswer = d.answer;
    report.turns.push({ id: 'D-project-isolation', text: dText, requests: d.requests.length });
    check('D-block-has-bravo', dReq.includes(MISSION_B), 'Bravo read its own Mission');
    check('D-block-has-no-alpha', !dReq.includes(MISSION_A), 'Alpha never entered Bravo evidence');
    check('D-correction-names-bravo', String(dAnswer?.content ?? '').includes(MISSION_B));
    check('D-correction-not-alpha', !String(dAnswer?.content ?? '').includes(MISSION_A));

    // ── E — portfolio/dashboard PROMPT-TIME evidence ────────────────────────
    // A dashboard turn has no project binding, so the verified block must be
    // PORTFOLIO-scoped and must still reach the provider request before the
    // model answers. (The 2026-11-03 build dropped it here: a canonical
    // candidate defaults to `project` scope and the bundle discards a
    // project-scoped candidate with no project id.)
    await driver.executeScript("window.location.hash = '#/dashboard';");
    await sleep(1400);
    await openAtlas(driver);
    await fakeReset();
    const eText = `Do I have any active Missions? ${Date.now()}`;
    await fakeQueue('No, there are no active Missions.');
    const e = await sendTurn(driver, eText);
    const eReq = systemText(e.requests);
    const eAnswer = e.answer;
    report.turns.push({
      id: 'E-portfolio-prompt-time',
      text: eText,
      requests: e.requests.length,
      consents: e.consents.length,
      promptBlockPresent: eReq.includes(STATE_MARKER),
      promptScopeLine: eReq.match(/Scope:[^\n]*/)?.[0] ?? null,
    });
    check('E-portfolio-prompt-block', eReq.includes(STATE_MARKER),
      'the verified state reached the provider on a portfolio turn');
    check('E-portfolio-scope-line', /Scope:\s*all projects/i.test(eReq),
      eReq.match(/Scope:[^\n]*/)?.[0] ?? 'no scope line');
    check('E-portfolio-has-alpha', eReq.includes(MISSION_A));
    check('E-portfolio-has-bravo', eReq.includes(MISSION_B));
    check('E-portfolio-one-request', e.requests.length === 1, `requests=${e.requests.length}`);
    check('E-portfolio-one-consent', e.consents.length === e.requests.length,
      `consents=${e.consents.length} requests=${e.requests.length}`);
    check(
      'E-portfolio-correction',
      String(eAnswer?.content ?? '').includes(MISSION_A) &&
        String(eAnswer?.content ?? '').includes(MISSION_B),
      `"${String(eAnswer?.content ?? '').slice(-240)}"`,
    );

    // ── F — AMBIGUOUS "this project" scope (EN) ─────────────────────────────
    // No project is bound on the dashboard. The question says "this project",
    // so the app must NOT pick one, must NOT widen to the portfolio, must NOT
    // name any project's records, and must ask WHICH project.
    await fakeReset();
    const fText = `Do I have an active Mission in this project? ${Date.now()}`;
    await fakeQueue('You have no active Missions.');
    const f = await sendTurn(driver, fText);
    const fReq = systemText(f.requests);
    const fAnswer = f.answer;
    report.turns.push({ id: 'F-ambiguous-scope-en', text: fText, requests: f.requests.length });
    check('F-ambiguous-prompt-block', fReq.includes(STATE_MARKER));
    check('F-ambiguous-scope-not-established', /Scope:\s*scope NOT established/i.test(fReq),
      fReq.match(/Scope:[^\n]*/)?.[0] ?? 'no scope line');
    check('F-ambiguous-asks-which-project',
      /Tell me which project/i.test(String(fAnswer?.content ?? '')) &&
        /cannot confirm/i.test(String(fAnswer?.content ?? '')),
      `"${String(fAnswer?.content ?? '').slice(-240)}"`);
    check('F-ambiguous-names-no-records',
      !String(fAnswer?.content ?? '').includes(MISSION_A) &&
        !String(fAnswer?.content ?? '').includes(MISSION_B),
      'an unresolved scope must not expose any project\'s records');
    check('F-ambiguous-no-write',
      (await invoke(driver, 'task_list', { projectId: alpha.id })).filter(
        (t) => String(t.title).includes('Mission'),
      ).length === 0);

    // ── G — AMBIGUOUS "this project" scope (Icelandic) ──────────────────────
    await setUiLocale(driver, 'is');
    await driver.executeScript("window.location.hash = '#/dashboard';");
    await sleep(1400);
    await openAtlas(driver);
    await fakeReset();
    const gText = `Er einhver virk Mission í þessu verkefni? ${Date.now()}`;
    await fakeQueue('Engin virk Mission er á skrá.');
    const g = await sendTurn(driver, gText);
    const gAnswer = g.answer;
    report.turns.push({ id: 'G-ambiguous-scope-is', text: gText, requests: g.requests.length });
    check('G-ambiguous-asks-which-project-is',
      /hvaða verkefni/i.test(String(gAnswer?.content ?? '')) &&
        !String(gAnswer?.content ?? '').includes(MISSION_A) &&
        !String(gAnswer?.content ?? '').includes(MISSION_B),
      `"${String(gAnswer?.content ?? '').slice(-240)}"`);
    await setUiLocale(driver, 'en');

    // ── H — an explicitly resolved project scope reads that project only ────
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const hText = `Do I have an active Mission in this project? ${Date.now()}`;
    await fakeQueue('You have no active Missions.');
    const h = await sendTurn(driver, hText);
    const hReq = systemText(h.requests);
    const hAnswer = h.answer;
    report.turns.push({ id: 'H-explicit-project-scope', text: hText, requests: h.requests.length });
    check('H-project-scope-line', /Scope:\s*current project/i.test(hReq),
      hReq.match(/Scope:[^\n]*/)?.[0] ?? 'no scope line');
    check('H-project-block-has-alpha', hReq.includes(MISSION_A));
    check('H-project-block-no-bravo', !hReq.includes(MISSION_B));
    check('H-project-correction-names-alpha', String(hAnswer?.content ?? '').includes(MISSION_A));
    check('H-project-correction-not-bravo', !String(hAnswer?.content ?? '').includes(MISSION_B));

    // ── I — a FAILED authoritative read, then RECOVERY ──────────────────────
    // The isolated database's read table is renamed for ONE turn, so the read
    // genuinely fails; it is restored before anything else runs.
    const intentsBefore = (await invoke(driver, 'scheduled_intent_list', {})).length;
    const tasksBefore = (await invoke(driver, 'task_list', { projectId: alpha.id })).length;
    const iText = `Do I have any active Missions? failed-read ${Date.now()}`;
    let i;
    try {
      await failAuthoritativeRead();
      await fakeReset();
      await fakeQueue('You have no active Missions.');
      i = await sendTurn(driver, iText);
    } finally {
      await restoreAuthoritativeRead();
    }
    const iReq = systemText(i.requests);
    const iAnswer = i.answer;
    report.turns.push({ id: 'I-failed-read', text: iText, requests: i.requests.length });
    check('I-failed-read-prompt-block', iReq.includes(STATE_MARKER));
    check('I-failed-read-says-could-not-read', /could NOT read/i.test(iReq),
      iReq.match(/could NOT read[^\n]*/)?.[0] ?? 'no failure line');
    check('I-failed-read-answer-uncertain',
      /could not read the current records/i.test(String(iAnswer?.content ?? '')),
      `"${String(iAnswer?.content ?? '').slice(-240)}"`);
    check('I-failed-read-names-no-records',
      !String(iAnswer?.content ?? '').includes(MISSION_A) &&
        !String(iAnswer?.content ?? '').includes(MISSION_B));
    check('I-failed-read-no-write',
      (await invoke(driver, 'scheduled_intent_list', {})).length === intentsBefore &&
        (await invoke(driver, 'task_list', { projectId: alpha.id })).length === tasksBefore,
      `intents ${intentsBefore}→${(await invoke(driver, 'scheduled_intent_list', {})).length}`);
    check('I-failed-read-one-request', i.requests.length === 1, `requests=${i.requests.length}`);

    // Recovery: the SAME question, after the read works again.
    await fakeReset();
    const i2Text = `Do I have any active Missions? recovered ${Date.now()}`;
    await fakeQueue('You have no active Missions.');
    const i2 = await sendTurn(driver, i2Text);
    const i2Req = systemText(i2.requests);
    const i2Answer = i2.answer;
    report.turns.push({ id: 'I2-recovered', text: i2Text, requests: i2.requests.length });
    check('I2-recovered-prompt-block', i2Req.includes(MISSION_A) && !i2Req.includes('could NOT read'),
      'the normal read is back');
    check('I2-recovered-correction', String(i2Answer?.content ?? '').includes(MISSION_A),
      `"${String(i2Answer?.content ?? '').slice(-200)}"`);

    // ── J — overdue tasks ──────────────────────────────────────────────────
    await fakeReset();
    const jText = `List the tasks that are overdue. ${Date.now()}`;
    await fakeQueue(`Yes, "${OVERDUE_TASK}" is overdue.`);
    const j = await sendTurn(driver, jText);
    const jAnswer = j.answer;
    report.turns.push({ id: 'J-overdue-task', text: jText, requests: j.requests.length });
    check('J-positive-answer-names-task', String(jAnswer?.content ?? '').includes(OVERDUE_TASK),
      `"${String(jAnswer?.content ?? '').slice(-180)}"`);

    // ── K — pending approvals ──────────────────────────────────────────────
    await fakeReset();
    const kText = `Is anything waiting for my approval? ${Date.now()}`;
    await fakeQueue('There are no pending approvals.');
    const k = await sendTurn(driver, kText);
    const kAnswer = k.answer;
    report.turns.push({ id: 'K-pending-approval', text: kText, requests: k.requests.length });
    check('K-correction-names-proposal', String(kAnswer?.content ?? '').includes(PROPOSAL_REASON),
      `"${String(kAnswer?.content ?? '').slice(-180)}"`);

    // ── L — a cancelled Mission is never reported as active ─────────────────
    await fakeReset();
    const lText = `Do I have any cancelled Missions? ${Date.now()}`;
    await fakeQueue('You have no cancelled Missions.');
    const l = await sendTurn(driver, lText);
    const lAnswer = l.answer;
    report.turns.push({ id: 'L-cancelled', text: lText, requests: l.requests.length });
    check('L-cancelled-listed-cancelled',
      String(lAnswer?.content ?? '').includes(CANCELLED_MISSION) &&
        String(lAnswer?.content ?? '').includes('[cancelled]'),
      `"${String(lAnswer?.content ?? '').slice(-180)}"`);

    // ── M — general conversation pays no read and earns no correction ───────
    await fakeReset();
    const mText = `What is a Mission? ${Date.now()}`;
    await fakeQueue('A Mission is a responsibility Atlas keeps for an outcome until it is achieved.');
    const m = await sendTurn(driver, mText);
    const mReq = systemText(m.requests);
    const mAnswer = m.answer;
    report.turns.push({ id: 'M-general-conversation', text: mText, requests: m.requests.length });
    check('M-no-state-read', !mReq.includes(STATE_MARKER),
      'no state block was injected');
    check('M-no-correction', !String(mAnswer?.content ?? '').includes('current records say otherwise'));

    // ── N — the mission's own "Is Atlas watching …?" phrasing ───────────────
    await fakeReset();
    const nText = `Is Atlas watching RFI-GA-001? ${Date.now()}`;
    await fakeQueue('Atlas is not watching RFI-GA-001.');
    const n = await sendTurn(driver, nText);
    const nReq = systemText(n.requests);
    const nAnswer = n.answer;
    report.turns.push({ id: 'N-watch-presence', text: nText, requests: n.requests.length });
    check('N-watch-block', nReq.includes(WATCH_A), 'the verified block lists the pending Watch');
    check('N-watch-correction', String(nAnswer?.content ?? '').includes(WATCH_A),
      `"${String(nAnswer?.content ?? '').slice(-180)}"`);

    // ── O — the correction survives a process restart ───────────────────────
    const intentsAtEnd = (await invoke(driver, 'scheduled_intent_list', {})).length;
    const tasksAtEnd = (await invoke(driver, 'task_list', { projectId: alpha.id })).length;
    check('O-no-unintended-writes',
      intentsAtEnd === intentsBefore && tasksAtEnd === tasksBefore,
      `intents ${intentsBefore}→${intentsAtEnd}, tasks ${tasksBefore}→${tasksAtEnd}`);

    await session.stop();
    session = await openTauriSession({
      appExe: APP_EXE,
  appExeSha256: createHash('sha256').update(readFileSync(APP_EXE)).digest('hex').toUpperCase(),
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT, GNN_LLAMA_BASE_URL: FAKE_BASE },
      label: 'state-grounding-restart',
      mountTimeoutMs: 90000,
    });
    driver = session.driver;
    await waitForMount(driver);
    // The harness configures the isolated app's provider; re-apply it after the
    // restart so this turn is the same cloud route as every other case. (The
    // durable DATA is what must survive; the fixture configuration is the test's.)
    await applyCloudFixture(driver);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const oText = `Do I have any active Missions? after restart ${Date.now()}`;
    await fakeQueue('You have no active Missions.');
    const o = await sendTurn(driver, oText);
    const oReq = systemText(o.requests);
    const oAnswer = o.answer;
    report.turns.push({ id: 'O-restart', text: oText, requests: o.requests.length });
    check('O-restart-prompt-block', oReq.includes(STATE_MARKER) && oReq.includes(MISSION_A));
    check('O-restart-correction', String(oAnswer?.content ?? '').includes(MISSION_A),
      `"${String(oAnswer?.content ?? '').slice(-180)}"`);

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* ignore */
    }
    try {
      fakeServer.kill();
    } catch {
      /* ignore */
    }
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    report.verdict =
      failures.length === 0
        ? 'GROUNDED STATE ANSWERS ACCEPTED (fixture-native contract)'
        : `${failures.length} failure(s)`;
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* the console still has the result */
    }
    try {
      rmSync(ROOT, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  if (failures.length > 0) {
    console.error(`${TAG} ❌ STATE GROUNDING FAILED: ${failures.length} assertion(s)`);
    process.exit(1);
  }
  console.log(`${TAG} ✅ GROUNDED STATE ANSWERS ACCEPTED — ${assertionCount} assertions`);
}

main().catch((error) => {
  console.error(`\n${TAG} ❌ STATE GROUNDING FAILED: ${error?.message ?? error}`);
  process.exit(1);
});
