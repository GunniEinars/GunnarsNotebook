/**
 * ONE ATLAS Increment 1D — native acceptance for the meeting→task-proposal
 * chat handoff.
 *
 * Drives the REAL built release binary (unbundled, no installer) under:
 *   • a disposable `GUNNARS_DATA_DIR` (SQLite + library + logs),
 *   • a disposable `WEBVIEW2_USER_DATA_FOLDER`,
 *   • a deterministic localhost fake provider behind the cloud seam, so every
 *     provider request is recorded and can be counted.
 *
 * The vertical slice proved here:
 *   ONE ATLAS chat request → deterministic project + meeting resolution →
 *   a visible handoff in the conversation → the EXISTING P-11 review dialog
 *   (mounted with no automatic extraction) → the user's own "Find tasks" →
 *   P-10 cloud consent → exactly one provider request → P-8a proposals →
 *   P-9 per-proposal approval → exactly one task → receipt → re-extraction and
 *   restart with exactly-once state → stale-handoff revalidation.
 *
 * Isolation: `GUNNARS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER` point inside one
 * throwaway root. No production database, settings, credentials or WebView2
 * profile is used. The only provider is a deterministic localhost stand-in —
 * this proves PLUMBING, not real-model extraction quality.
 *
 * Run: node .e2e-tauri/one-atlas-meeting-handoff-acceptance.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[one-atlas-handoff]';
const MSEDGEDRIVER = process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_one_atlas_handoff_${process.pid}_${Date.now()}`);
const DB_ROOT = join(ROOT, 'data');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(
  REPO,
  'docs',
  'acceptance-evidence',
  '2026-11-01-one-atlas-meeting-handoff'
);
const FAKE_PORT = 19600 + (process.pid % 300);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;

const ALPHA_NAME = 'Handoff Alpha';
const BRAVO_NAME = 'Handoff Bravo';
const ALPHA_MEETING_TITLE = 'Handoff Alpha design meeting';
const BRAVO_MEETING_TITLE = 'Handoff Alpha design meeting — Bravo';
const REPRESENTED_TASK = 'Senda teikningar til Arkís';
const BRAVO_ONLY_TOKEN = 'BRAVO ONLY — must never reach Alpha';
/**
 * ONE saved item with TWO independently supported actions. `partial` approves
 * the first and declines the second; `both` approves both. Two runs of this
 * harness (separate disposable roots) prove both outcomes.
 */
const MULTI_MODE = process.env.GNN_MULTI_ACTION_MODE === 'both' ? 'both' : 'partial';
const MULTI_A_TITLE = 'Uppfæra verkáætlun';
const MULTI_B_TITLE = 'Senda tilboðsefni';
const MULTI_ITEM_TEXT =
  'Tvær aðgerðir: Björn Sveinsson uppfærir verkáætlun og Anna Jónsdóttir sendir tilboðsefni.';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  multiActionMode: MULTI_MODE,
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fakeModelBase: FAKE_BASE,
  checks: results,
  turns: [],
  seeded: null,
  providerRequests: [],
  productionSnapshot: null,
  limitations: [
    'Deterministic localhost fixture provider: this proves plumbing, consent, approval, isolation and exactly-once — NOT real-model extraction quality.',
    'Synthetic local data only; no production project, database, credentials or mailbox was read.',
    'The review dialog is the existing P-11 surface; this harness does not re-certify P-10 extraction quality.',
  ],
};
let fakeServer = null;
let session = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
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
    cmd,
    args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function waitFor(predicate, timeoutMs, label, pollMs = 300) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (await predicate()) return true;
    } catch {
      /* retry */
    }
    await sleep(pollMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms: ${label}`);
}

async function fakeReady() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${FAKE_BASE}/__test__/requests`);
      if (res.ok) return;
    } catch {
      /* not ready */
    }
    await sleep(100);
  }
  throw new Error('fake model server did not start');
}

async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}

async function fakeQueue(...responses) {
  const res = await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
  if (!res.ok) throw new Error(`could not queue a fake response (${res.status})`);
}

async function fakeRequests() {
  try {
    const res = await fetch(`${FAKE_BASE}/__test__/requests`);
    if (!res.ok) return [];
    return (await res.json()).requests || [];
  } catch {
    return [];
  }
}

function userTextOf(row) {
  const messages = row?.body?.messages;
  if (!Array.isArray(messages)) return '';
  return messages
    .filter((m) => m?.role === 'user')
    .map((m) => String(m?.content ?? ''))
    .join('\n');
}

function isStatusProbe(row) {
  const users = (row?.body?.messages || []).filter((m) => m?.role === 'user');
  return (
    users.length === 1 &&
    String(users[0]?.content ?? '').trim() === 'Say OK' &&
    typeof row?.body?.max_tokens === 'number' &&
    row.body.max_tokens <= 16
  );
}

function extractionRequests(rows) {
  return rows.filter((row) => userTextOf(row).includes('CANDIDATES'));
}

function requestsMentioning(rows, needle) {
  return rows.filter((row) => userTextOf(row).includes(needle));
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(700);
  }
}

async function chatTextarea(driver) {
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 20000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  return ta;
}

async function beginTurn(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(120);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });
  return ta;
}

async function waitIdle(ta, timeoutMs = 180000) {
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    timeoutMs,
    'the turn did not finish'
  );
  await sleep(1200);
}

async function setCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app did not remount after switching to the fake provider'
  );
  const state = await driver.executeScript(
    "return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};"
  );
  if (state.aiProvider !== 'openrouter' || !state.customEndpointUrl) {
    throw new Error(`cloud switch did not take: ${JSON.stringify(state)}`);
  }
}

function minutesData(title, date, items) {
  return {
    subtype: 'meeting_minutes',
    language: 'is',
    meetingTitle: title,
    date,
    meetingNo: '014',
    attendees: [{ id: 'att-1', name: 'Anna Jónsdóttir', present: true }],
    items,
    files: [],
  };
}

function item(id, itemNo, content, actionBy = '', dateRequired = '') {
  return { id, itemNo, topic: '', content, actionBy, dateRequired, isNew: true };
}

const ALPHA_ITEMS = [
  item('a-1', '1', REPRESENTED_TASK, 'Anna Jónsdóttir', '2026-11-10'),
  item('a-2', '2', 'Steypa kjallara fyrir næsta fund', 'Björn Sveinsson', '2026-11-12'),
  item('a-3', '3', 'Mála veggi í anddyri', 'Anna Jónsdóttir'),
  item('a-4', '4', 'Senda áminningu um brunahólfun', 'Björn Sveinsson'),
  item('a-5', '5', MULTI_ITEM_TEXT),
];

const BRAVO_ITEMS = [
  item('b-1', '1', REPRESENTED_TASK, 'Bravo Person', '2026-11-10'),
  item('b-2', '2', 'Steypa kjallara fyrir næsta fund', 'Bravo Person'),
];

/** Candidate 1 is deliberately NOT proposed: that action already has a task. */
const EXTRACTION_REPLY = JSON.stringify({
  proposals: [
    {
      candidate: 2,
      quote: 'Steypa kjallara fyrir næsta fund',
      title: 'Steypa kjallara',
      description: 'Björn steypir kjallara fyrir næsta fund.',
      assignee: 'Björn Sveinsson',
      datePhrase: '2026-11-12',
      certainty: 'confirmed',
    },
    {
      candidate: 3,
      quote: 'Mála veggi í anddyri',
      title: 'Mála veggi í anddyri',
      description: 'Mála þarf veggina í anddyrinu.',
      assignee: 'Anna Jónsdóttir',
      certainty: 'likely',
    },
    {
      candidate: 4,
      quote: 'Senda áminningu um brunahólfun',
      title: 'Senda áminningu um brunahólfun',
      description: 'Björn sendir áminningu um brunahólfun.',
      assignee: 'Björn Sveinsson',
      certainty: 'confirmed',
    },
    // TWO independent actions from ONE saved item — the P-10 multi-action case.
    {
      candidate: 5,
      quote: 'Björn Sveinsson uppfærir verkáætlun',
      title: MULTI_A_TITLE,
      description: 'Björn uppfærir verkáætlunina.',
      assignee: 'Björn Sveinsson',
      certainty: 'confirmed',
    },
    {
      candidate: 5,
      quote: 'Anna Jónsdóttir sendir tilboðsefni',
      title: MULTI_B_TITLE,
      description: 'Anna sendir tilboðsefnið.',
      assignee: 'Anna Jónsdóttir',
      certainty: 'confirmed',
    },
  ],
});

async function startSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: DB_ROOT,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
      GNN_LLAMA_BASE_URL: FAKE_BASE,
    },
    label,
    mountTimeoutMs: 90000,
  });
}

async function stopSession(active) {
  if (!active) return;
  const q = await active.stop();
  if (!q.ok) console.warn(`${TAG} session did not reach quiescence`, q.detail);
}

async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText;');
}

async function go(driver, hash, readyText) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyText) {
    await waitFor(async () => (await bodyText(driver)).includes(readyText), 25000, `text "${readyText}"`);
  }
  await sleep(400);
}

function iso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

async function taskRows(driver, projectId) {
  return (await invoke(driver, 'task_list', { projectId })) || [];
}

async function proposalPage(driver, meetingId) {
  return invoke(driver, 'atlas_meeting_proposal_list', {
    meetingId,
    status: null,
    limit: 100,
    offset: 0,
  });
}

async function handoffCard(driver) {
  const nodes = await driver.findElements(By.css('[data-testid="meeting-review-handoff"]'));
  return nodes.length ? nodes[nodes.length - 1] : null;
}

async function reviewCards(driver) {
  return driver.findElements(By.css('[data-testid="meeting-proposal-card"]'));
}

async function cardByTitle(driver, title) {
  for (const card of await reviewCards(driver)) {
    const node = await card.findElement(By.css('[data-testid="meeting-proposal-title"]')).catch(() => null);
    if (node && (await node.getText()).includes(title)) return card;
  }
  return null;
}

async function clickCard(driver, title, testId) {
  const card = await cardByTitle(driver, title);
  if (!card) throw new Error(`proposal card "${title}" not found`);
  const btn = await card.findElement(By.css(`[data-testid="${testId}"]`));
  await driver.executeScript('arguments[0].click()', btn);
}

async function waitCardStatus(driver, title, status, timeoutMs = 45000) {
  await waitFor(
    async () => {
      const card = await cardByTitle(driver, title);
      return Boolean(card) && (await card.getAttribute('data-status')) === status;
    },
    timeoutMs,
    `proposal "${title}" did not reach ${status}`
  );
}

async function openReviewFromHandoff(driver) {
  const open = await driver.wait(
    until.elementLocated(By.css('[data-testid="meeting-review-handoff-open"]')),
    20000,
    'the handoff open control did not render'
  );
  await driver.executeScript('arguments[0].click()', open);
  await driver.wait(
    until.elementLocated(By.css('[data-testid="meeting-task-review"]')),
    20000,
    'the P-11 review dialog did not open'
  );
  await sleep(400);
}

async function waitFindEnabled(driver) {
  await waitFor(
    async () => {
      const nodes = await driver.findElements(By.css('[data-testid="meeting-task-find"]'));
      return nodes.length > 0 && (await nodes[0].isEnabled());
    },
    30000,
    'the extraction control did not become enabled'
  );
  return driver.findElement(By.css('[data-testid="meeting-task-find"]'));
}

async function allowConsent(driver) {
  await driver.wait(
    until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')),
    30000,
    'the cloud consent bar did not render'
  );
  const trigger = await (await driver.findElement(By.css('[data-testid="cloud-consent-bar"]'))).getAttribute(
    'data-cloud-consent-trigger'
  );
  await (await driver.findElement(By.css('[data-testid="cloud-consent-allow-request"]'))).click();
  return trigger;
}

async function allowConsentIfPresent(driver, timeoutMs = 8000) {
  try {
    await driver.wait(
      until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')),
      timeoutMs,
      'no consent prompt (a live one-request grant for the identical payload may cover it)'
    );
  } catch {
    return null;
  }
  const trigger = await (await driver.findElement(By.css('[data-testid="cloud-consent-bar"]'))).getAttribute(
    'data-cloud-consent-trigger'
  );
  await (await driver.findElement(By.css('[data-testid="cloud-consent-allow-request"]'))).click();
  return trigger;
}

async function closeDialog(driver) {
  await driver.executeScript(`
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) return;
    const buttons = [...dialog.querySelectorAll('button')];
    const close = buttons.find((b) => b.textContent.trim() === 'Close');
    if (close) close.click();`);
  await sleep(500);
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(DB_ROOT, { recursive: true });
  mkdirSync(WEBVIEW_PROFILE, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  report.productionSnapshot = { before: productionBefore };

  console.log(`${TAG} starting fake provider`);
  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  fakeServer.stdout.on('data', (d) => process.stdout.write(`[fake] ${d}`));
  fakeServer.stderr.on('data', (d) => process.stderr.write(`[fake] ${d}`));
  await fakeReady();

  let fatal = null;
  try {
    session = await startSession('one-atlas-handoff-1');
    const driver = session.driver;
    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      60000,
      'app UI did not mount'
    );

    const rootStatus = await invoke(driver, 'data_root_status');
    check(
      'isolated data root is the throwaway root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '').includes(ROOT),
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '')
    );

    await setCloudFake(driver);
    await openAtlas(driver);

    // ── Seed ────────────────────────────────────────────────────────────────
    const alpha = await invoke(driver, 'project_create', {
      data: { name: ALPHA_NAME, status: 'active' },
    });
    if (!alpha?.id) throw new Error('Alpha project was not created');
    const bravo = await invoke(driver, 'project_create', {
      data: { name: BRAVO_NAME, status: 'active' },
    });
    if (!bravo?.id) throw new Error('Bravo project was not created');

    const represented = await invoke(driver, 'task_create', {
      data: {
        projectId: alpha.id,
        title: REPRESENTED_TASK,
        status: 'todo',
        assignee: 'Anna Jónsdóttir',
        dueDate: Date.now() + 5 * 86_400_000,
      },
    });
    const bravoTask = await invoke(driver, 'task_create', {
      data: {
        projectId: bravo.id,
        title: `Steypa kjallara (${BRAVO_ONLY_TOKEN})`,
        status: 'todo',
        assignee: 'Bravo Person',
      },
    });
    const alphaMeeting = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: alpha.id,
        title: ALPHA_MEETING_TITLE,
        summary: 'Increment 1D native acceptance',
        data: minutesData(ALPHA_MEETING_TITLE, '2026-11-05', ALPHA_ITEMS),
      },
    });
    const alphaOlder = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: alpha.id,
        title: 'Handoff Alpha kickoff',
        summary: 'older meeting',
        data: minutesData('Handoff Alpha kickoff', '2026-10-01', [
          item('o-1', '1', 'Eldri aðgerð sem á ekki að veljast'),
        ]),
      },
    });
    const bravoMeeting = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: bravo.id,
        title: BRAVO_MEETING_TITLE,
        summary: 'bravo decoy',
        data: minutesData(BRAVO_MEETING_TITLE, '2026-11-06', BRAVO_ITEMS),
      },
    });
    report.seeded = {
      alphaProjectId: alpha.id,
      bravoProjectId: bravo.id,
      alphaMeetingId: alphaMeeting?.id,
      alphaOlderMeetingId: alphaOlder?.id,
      bravoMeetingId: bravoMeeting?.id,
      representedTaskId: represented?.id,
      bravoTaskId: bravoTask?.id,
    };
    check(
      'seeded two projects with lookalike meetings and overlapping tasks',
      Boolean(alphaMeeting?.id && bravoMeeting?.id && alphaOlder?.id)
    );

    const alphaTasksBefore = await taskRows(driver, alpha.id);
    const bravoTasksBefore = await taskRows(driver, bravo.id);
    check('Alpha starts with exactly the represented task', alphaTasksBefore.length === 1);
    check('Bravo has its decoy task', bravoTasksBefore.some((t) => t.id === bravoTask.id));

    // ── The real ONE ATLAS chat turn ────────────────────────────────────────
    await fakeReset();
    const requestsBeforeTurn = (await fakeRequests()).length;
    const REQUEST = `Review the latest meeting minutes in Project ${ALPHA_NAME} and show proposed tasks.`;
    console.log(`${TAG} chat turn start`);
    const ta = await beginTurn(driver, REQUEST);
    await waitIdle(ta);
    console.log(`${TAG} chat turn done`);
    report.turns.push({ kind: 'handoff', request: REQUEST });

    const card = await driver.wait(
      until.elementLocated(By.css('[data-testid="meeting-review-handoff"]')),
      25000,
      'the handoff card did not render in the conversation'
    );
    await waitFor(
      async () => (await card.getAttribute('data-state')) === 'ready',
      20000,
      'the handoff card did not finish revalidating'
    );
    const cardText = await card.getText();
    check('handoff is visible in the conversation', Boolean(card));
    check('handoff names the resolved project', cardText.includes(ALPHA_NAME), cardText.split('\n')[0]);
    check('handoff names the resolved meeting', cardText.includes(ALPHA_MEETING_TITLE));
    check('handoff names the meeting date', cardText.includes('05.11.2026'));
    check(
      'handoff says nothing has run yet',
      /No extraction has run/i.test(await bodyText(driver))
    );

    const requestsAfterTurn = await fakeRequests();
    const turnExtraction = extractionRequests(requestsAfterTurn);
    check(
      'the handoff turn issued NO extraction provider request',
      turnExtraction.length === 0,
      `${turnExtraction.length} extraction request(s)`
    );
    check(
      'the handoff turn was not sent to a model at all',
      requestsMentioning(requestsAfterTurn.slice(requestsBeforeTurn), ALPHA_MEETING_TITLE).length === 0
    );

    const alphaTasksAfterTurn = await taskRows(driver, alpha.id);
    const alphaProposalsAfterTurn = await proposalPage(driver, alphaMeeting.id);
    check(
      'the handoff alone created no task',
      alphaTasksAfterTurn.length === alphaTasksBefore.length
    );
    check(
      'the handoff alone created no proposal',
      (alphaProposalsAfterTurn.items ?? []).length === 0,
      `proposals=${(alphaProposalsAfterTurn.items ?? []).length}`
    );

    // ── Opening the EXISTING P-11 surface must not extract ──────────────────
    await fakeReset();
    await fakeQueue(EXTRACTION_REPLY, EXTRACTION_REPLY, EXTRACTION_REPLY);
    await openReviewFromHandoff(driver);
    check(
      'the handoff opened the existing P-11 review surface',
      Boolean(await driver.findElement(By.css('[data-testid="meeting-task-review"]')))
    );
    await sleep(2500);
    check(
      'opening the review surface issued NO provider request',
      extractionRequests(await fakeRequests()).length === 0,
      `${extractionRequests(await fakeRequests()).length} extraction request(s)`
    );
    check(
      'the panel offers the user its own extraction control',
      Boolean(await driver.findElement(By.css('[data-testid="meeting-task-find"]')))
    );

    // ── The user's own "Find tasks" → consent → one provider request ────────
    const beforeConsent = extractionRequests(await fakeRequests()).length;
    const findControl = await waitFindEnabled(driver);
    await findControl.click();
    const trigger = await allowConsent(driver);
    check('consent request is the meeting-extraction trigger', trigger === 'meeting_extraction', trigger);
    check('no extraction request was sent before consent', beforeConsent === 0);

    await waitFor(async () => (await reviewCards(driver)).length >= 5, 60000, 'the proposals did not render');
    const extraction = extractionRequests(await fakeRequests());
    check('exactly one extraction provider request after consent', extraction.length === 1, `n=${extraction.length}`);

    const stored = await proposalPage(driver, alphaMeeting.id);
    check('P-8a persisted the proposals', (stored.items ?? []).length >= 5, `n=${(stored.items ?? []).length}`);
    check(
      'the represented action is not proposed as a new task',
      !(stored.items ?? []).some((p) => String(p.toolArgs ?? '').includes(REPRESENTED_TASK))
    );
    const multiRows = (stored.items ?? []).filter((p) => p.sourceItemToken === 'id:a-5');
    check(
      'TWO proposals are stored from ONE saved item',
      multiRows.length === 2,
      `rows=${multiRows.length}`
    );
    check(
      'each of the two actions cites its OWN evidence',
      new Set(multiRows.map((p) => p.sourceQuote)).size === 2 &&
        new Set(multiRows.map((p) => p.sourceQuoteOffset)).size === 2,
      multiRows.map((p) => p.sourceQuoteOffset).join(',')
    );
    check(
      'both proposals keep the same saved provenance',
      multiRows.every((p) => p.sourceMeetingId === alphaMeeting.id && p.projectId === alpha.id)
    );
    const tasksAfterExtraction = await taskRows(driver, alpha.id);
    check(
      'extraction created no task',
      tasksAfterExtraction.length === alphaTasksBefore.length,
      `tasks=${tasksAfterExtraction.length}`
    );
    check(
      'Bravo decoy data never appears in the Alpha review',
      !(await bodyText(driver)).includes('Bravo') && !(await bodyText(driver)).includes(BRAVO_ONLY_TOKEN)
    );
    check(
      'the uncertain candidate is marked as uncertain',
      (await bodyText(driver)).toLowerCase().includes('likely')
    );

    // ── The two actions from ONE item: partial approval, or both approved ──
    await clickCard(driver, MULTI_A_TITLE, 'meeting-proposal-approve');
    await waitCardStatus(driver, MULTI_A_TITLE, 'applied');
    const tasksAfterApproveA = await taskRows(driver, alpha.id);
    check(
      'approving action A creates exactly one task',
      tasksAfterApproveA.length === alphaTasksBefore.length + 1,
      `tasks=${tasksAfterApproveA.length}`
    );
    const taskA = tasksAfterApproveA.find((t) => t.title === MULTI_A_TITLE);
    check('task A carries the approved title', Boolean(taskA));
    check('task A carries its own owner', taskA?.assignee === 'björn sveinsson', String(taskA?.assignee));
    const rowA = (await proposalPage(driver, alphaMeeting.id)).items.find(
      (p) => String(p.toolArgs ?? '').includes(MULTI_A_TITLE)
    );
    check(
      'action A receipt and task agree',
      Boolean(rowA) && rowA.status === 'applied' && rowA.resultId === taskA?.id,
      rowA ? `${rowA.status}:${rowA.resultId}` : 'missing'
    );

    let tasksAfterDecisions = tasksAfterApproveA;
    if (MULTI_MODE === 'both') {
      await clickCard(driver, MULTI_B_TITLE, 'meeting-proposal-approve');
      await waitCardStatus(driver, MULTI_B_TITLE, 'applied');
      tasksAfterDecisions = await taskRows(driver, alpha.id);
      check(
        'independently approving action B creates a SECOND task',
        tasksAfterDecisions.length === alphaTasksBefore.length + 2,
        `tasks=${tasksAfterDecisions.length}`
      );
      const taskB = tasksAfterDecisions.find((t) => t.title === MULTI_B_TITLE);
      check('task B carries the approved title', Boolean(taskB));
      check('task B carries its own owner', taskB?.assignee === 'anna jónsdóttir', String(taskB?.assignee));
      check('the two independently approved tasks have distinct ids', Boolean(taskA && taskB) && taskA.id !== taskB.id);
      const rowB = (await proposalPage(driver, alphaMeeting.id)).items.find(
        (p) => String(p.toolArgs ?? '').includes(MULTI_B_TITLE)
      );
      check(
        'action B receipt and task agree',
        Boolean(rowB) && rowB.status === 'applied' && rowB.resultId === taskB?.id,
        rowB ? `${rowB.status}:${rowB.resultId}` : 'missing'
      );
    } else {
      await clickCard(driver, MULTI_B_TITLE, 'meeting-proposal-reject');
      await waitCardStatus(driver, MULTI_B_TITLE, 'denied');
      tasksAfterDecisions = await taskRows(driver, alpha.id);
      check(
        'declining action B creates no task',
        tasksAfterDecisions.length === alphaTasksBefore.length + 1,
        `tasks=${tasksAfterDecisions.length}`
      );
      const rowB = (await proposalPage(driver, alphaMeeting.id)).items.find(
        (p) => String(p.toolArgs ?? '').includes(MULTI_B_TITLE)
      );
      check('action B is recorded as denied, not applied', rowB?.status === 'denied', String(rowB?.status));
    }
    const pendingRows = (await proposalPage(driver, alphaMeeting.id)).items.filter((p) => p.status === 'pending');
    check('unapproved proposals stay pending and create nothing', pendingRows.length >= 3, `pending=${pendingRows.length}`);
    const bravoTasksAfter = await taskRows(driver, bravo.id);
    check('Bravo tasks were never touched', bravoTasksAfter.length === bravoTasksBefore.length);

    // ── Re-extraction must not duplicate the applied proposal or the task ──
    await closeDialog(driver);
    await fakeReset();
    await fakeQueue(EXTRACTION_REPLY, EXTRACTION_REPLY);
    const proposalCountBefore = (await proposalPage(driver, alphaMeeting.id)).items.length;
    await openReviewFromHandoff(driver);
    const findControl2 = await waitFindEnabled(driver);
    await findControl2.click();
    // The identical payload is covered by the live one-request grant for up to
    // 30 minutes (the documented P-10/cloudConsent contract), so a second
    // prompt is legitimate but not required. Either way, the SAME gate decided.
    const secondTrigger = await allowConsentIfPresent(driver);
    check(
      're-extraction used the existing consent gate (prompt or a live identical-payload grant)',
      secondTrigger === null || secondTrigger === 'meeting_extraction',
      secondTrigger === null ? 'live identical-payload grant' : secondTrigger
    );
    await sleep(6000);
    const tasksAfterReextract = await taskRows(driver, alpha.id);
    const proposalsAfterReextract = await proposalPage(driver, alphaMeeting.id);
    check(
      're-extraction does not duplicate the applied task',
      tasksAfterReextract.length === tasksAfterDecisions.length,
      `tasks=${tasksAfterReextract.length}`
    );
    check(
      're-extraction does not duplicate proposals',
      proposalsAfterReextract.items.length === proposalCountBefore,
      `${proposalCountBefore} → ${proposalsAfterReextract.items.length}`
    );
    const appliedAfterReextract = proposalsAfterReextract.items.filter((p) => p.status === 'applied');
    check(
      'the previously applied proposal(s) are still exactly the approved rows',
      appliedAfterReextract.length === (MULTI_MODE === 'both' ? 2 : 1),
      `applied=${appliedAfterReextract.length}`
    );
    check(
      'the two actions from one item are still exactly two rows',
      proposalsAfterReextract.items.filter((p) => p.sourceItemToken === 'id:a-5').length === 2
    );
    await closeDialog(driver);

    // ── Restart: the handoff, the review state and exactly-once survive ────
    console.log(`${TAG} restarting the app against the same isolated root`);
    await stopSession(session);
    session = null;
    session = await startSession('one-atlas-handoff-2');
    const driver2 = session.driver;
    await waitFor(
      async () =>
        await driver2.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      60000,
      'app did not mount after restart'
    );
    await openAtlas(driver2);
    await sleep(2500);
    const restoredCard = await driver2.wait(
      until.elementLocated(By.css('[data-testid="meeting-review-handoff"]')),
      30000,
      'the persisted handoff did not return after restart'
    );
    await waitFor(
      async () => (await restoredCard.getAttribute('data-state')) === 'ready',
      20000,
      'the restored handoff did not revalidate'
    );
    check('the handoff is restored from durable conversation metadata', Boolean(restoredCard));

    await fakeReset();
    await openReviewFromHandoff(driver2);
    await waitFor(async () => (await reviewCards(driver2)).length >= 5, 30000, 'the review state did not restore');
    await waitCardStatus(driver2, MULTI_A_TITLE, 'applied');
    await waitCardStatus(driver2, MULTI_B_TITLE, MULTI_MODE === 'both' ? 'applied' : 'denied');
    check('proposal state survives a restart', true);
    check(
      'restart does not recreate the task(s)',
      (await taskRows(driver2, alpha.id)).length === alphaTasksBefore.length + (MULTI_MODE === 'both' ? 2 : 1),
      `tasks=${(await taskRows(driver2, alpha.id)).length}`
    );
    check(
      'restart does not re-run extraction automatically',
      extractionRequests(await fakeRequests()).length === 0
    );
    await closeDialog(driver2);

    // ── A persisted handoff revalidates: delete the meeting, reload ────────
    const deleted = await invoke(driver2, 'meeting_minutes_delete', { id: alphaMeeting.id });
    check('the acceptance meeting was deleted for the stale check', deleted === 1 || deleted === true, String(deleted));
    await driver2.navigate().refresh();
    await waitFor(
      async () =>
        await driver2.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      60000,
      'app did not remount after the stale reload'
    );
    await openAtlas(driver2);
    await sleep(2500);
    const staleCard = await driver2.wait(
      until.elementLocated(By.css('[data-testid="meeting-review-handoff"]')),
      30000,
      'the persisted handoff did not return after reload'
    );
    await waitFor(
      async () =>
        Boolean(
          await driver2.executeScript(
            "return !!document.querySelector('[data-testid=\"meeting-review-handoff-unavailable\"]');"
          )
        ),
      25000,
      'the stale handoff was not reported'
    );
    const staleText = await staleCard.getText();
    check(
      'an old handoff whose meeting was deleted says so',
      /no longer available/i.test(staleText) && /deleted/i.test(staleText),
      staleText.replace(/\n/g, ' | ').slice(0, 160)
    );
    check(
      'a stale handoff offers no review control',
      (await driver2.findElements(By.css('[data-testid="meeting-review-handoff-open"]'))).length === 0
    );

    // ── Production must be untouched ───────────────────────────────────────
    report.providerRequests = await fakeRequests();
    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const productionDiff = compareProductionSnapshot(productionBefore, productionAfter);
    check(
      'production data and profile are untouched',
      !productionDiff.dataChanged && !productionDiff.localChanged,
      JSON.stringify({
        dataChanged: productionDiff.dataChanged,
        localChanged: productionDiff.localChanged,
      })
    );
  } catch (error) {
    fatal = error;
    console.error(`${TAG} FATAL:`, error);
  } finally {
    try {
      if (session) await session.stop();
    } catch (error) {
      console.error(`${TAG} session close failed:`, error);
    }
    try {
      if (fakeServer) fakeServer.kill();
    } catch {
      /* already gone */
    }
    const passed = results.filter((r) => r.ok).length;
    report.finishedAt = new Date().toISOString();
    report.passed = passed;
    report.failed = results.length - passed;
    report.fatal = fatal ? String(fatal) : null;
    writeFileSync(
      join(EVIDENCE_DIR, `p10-multi-action-${MULTI_MODE}.json`),
      JSON.stringify(report, null, 2)
    );
    writeFileSync(
      join(EVIDENCE_DIR, `p10-multi-action-${MULTI_MODE}.md`),
      [
        '# ONE ATLAS — native P-10 multi-action acceptance',
        '',
        `- Mode: **${MULTI_MODE}** (${MULTI_MODE === 'both' ? 'both actions approved' : 'A approved, B declined'})`,
        `- App: \`${APP_EXE}\``,
        `- Isolated data root: \`${ROOT}\``,
        `- Isolated WebView2 profile: \`${WEBVIEW_PROFILE}\``,
        `- Fake provider: \`${FAKE_BASE}\` (cloud seam)`,
        `- Started: ${report.startedAt}`,
        `- Finished: ${report.finishedAt}`,
        '',
        `## Result: ${report.failed === 0 && !report.fatal ? 'PASS' : 'FAIL'} (${passed}/${results.length})`,
        '',
        '| Check | Result | Detail |',
        '| --- | --- | --- |',
        ...results.map(
          (r) => `| ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${String(r.detail ?? '').replace(/\|/g, '\\|')} |`
        ),
        '',
        '## Limitations',
        '',
        ...report.limitations.map((line) => `- ${line}`),
        '',
      ].join('\n')
    );
    console.log(`\n${TAG} ${passed}/${results.length} checks passed`);
    console.log(`${TAG} evidence: ${EVIDENCE_DIR}`);
    if (report.failed > 0 || fatal) {
      console.log(`${TAG} kept the isolated root for inspection: ${ROOT}`);
      process.exitCode = 1;
    } else {
      rmSync(ROOT, { recursive: true, force: true });
    }
  }
}

main();
