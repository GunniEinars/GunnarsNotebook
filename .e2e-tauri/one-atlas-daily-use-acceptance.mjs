/**
 * ONE ATLAS — bounded DAILY-USE product acceptance (Scenarios 1, 2, 3, 5, 6, 7).
 *
 * Drives the REAL built release binary (unbundled, no installer) under a
 * disposable `GUNNARS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`, with a
 * deterministic localhost provider behind both seams. No production database,
 * credentials, profile or mailbox is used, and no external network call is made.
 *
 * This harness is DIAGNOSTIC product acceptance, not a certification: the
 * fixture provider proves PLUMBING and UI behaviour, never semantic quality.
 *
 * Run: node .e2e-tauri/one-atlas-daily-use-acceptance.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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
const TAG = '[daily-use]';
const MSEDGEDRIVER = process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_one_atlas_daily_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-01-one-atlas-daily-use');
const FAKE_PORT = 15700 + (process.pid % 300);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const DAY = 86_400_000;
const NOW = Date.now();

const ALPHA = 'Project Alpha';
const BRAVO = 'Project Bravo';
const ALPHA_MEETING = 'Project Alpha kickoff';
const ALPHA_OLDER = 'Project Alpha kickoff (older)';
const ALPHA_DUPLICATE = 'Project Alpha extra minutes';
const ALPHA_MEETING_DATE = '2026-11-05';
const ALPHA_ONLY = 'ALPHA ONLY — never in Bravo';
const BRAVO_ONLY = 'BRAVO ONLY — never in Alpha';
const REPRESENTED = 'Senda teikningar til Arkís';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fakeModelBase: FAKE_BASE,
  checks: results,
  turns: [],
  ux: {},
  seeded: null,
  providerRequests: [],
  productionSnapshot: null,
  limitations: [
    'Deterministic localhost fixture provider: this proves application plumbing, UI behaviour, consent, approval and isolation — NOT real-model answer quality.',
    'Synthetic local data only; no production project, database, credentials, profile or mailbox was read.',
    'Scenario 4 (AI actions and Undo) is exercised by .e2e-tauri/ai-op-log-acceptance.mjs in the same acceptance run.',
  ],
};
let fakeServer = null;
let session = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}

function note(key, value) {
  report.ux[key] = value;
  console.log(`${TAG} UX ${key}: ${String(value).replace(/\n/g, ' | ').slice(0, 300)}`);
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

const fakeReset = () => fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });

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

const extractionRequests = (rows) => rows.filter((row) => userTextOf(row).includes('CANDIDATES'));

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
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });
  return { ta, start };
}

async function waitIdle(ta, timeoutMs = 180000) {
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    timeoutMs,
    'the turn did not finish'
  );
  await sleep(1200);
}

async function lastAssistant(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

async function lastToolSummary(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

async function performanceSince(driver, since) {
  const rows = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) || [];
  return rows
    .map((r) => ({
      provider: String(r.provider ?? ''),
      model: String(r.model_name ?? ''),
      type: String(r.request_type ?? ''),
      at: Number(r.timestamp ?? 0),
    }))
    .filter((r) => r.at >= since);
}

/** The health-check probe is not a turn request. */
function isStatusProbe(row) {
  const users = (row?.body?.messages || []).filter((m) => m?.role === 'user');
  return (
    users.length === 1 &&
    String(users[0]?.content ?? '').trim() === 'Say OK' &&
    typeof row?.body?.max_tokens === 'number' &&
    row.body.max_tokens <= 16
  );
}

async function runTurn(driver, text) {
  const requestsBefore = (await fakeRequests()).length;
  const { ta, start } = await beginTurn(driver, text);
  const busyObserved = await driver.executeScript(
    'const ta=document.querySelector("textarea"); return ta ? ta.disabled : null;'
  );
  await waitIdle(ta);
  const answer = await lastAssistant(driver);
  const toolText = await lastToolSummary(driver);
  await sleep(400);
  const requestsAfter = await fakeRequests();
  return {
    answer,
    toolText,
    newRequests: requestsAfter.slice(requestsBefore).filter((row) => !isStatusProbe(row)),
    calls: await performanceSince(driver, start),
    elapsedMs: Date.now() - start,
    busyObserved,
  };
}

async function useLocalFake(driver) {
  const settings = {
    aiProvider: 'ollama',
    autonomousAgentEnabled: false,
    inboxWatchEnabled: false,
    calendarWatchEnabled: false,
  };
  await invoke(driver, 'settings_update', { data: settings });
  await driver.executeScript(`
    const key = 'gunnars-ai-settings';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, ${JSON.stringify(settings)});
    localStorage.setItem(key, JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app did not remount after switching to the isolated local model'
  );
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
    'app did not remount after switching to the fake cloud provider'
  );
}

function iso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function minutesData(title, date, items, language = 'en') {
  return {
    subtype: 'meeting_minutes',
    language,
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
  item('a-1', '1', REPRESENTED, 'Anna Jónsdóttir', iso(NOW - 2 * DAY)),
  item('a-2', '2', 'Tryggja brunahólfun í kjallara', 'Björn Sveinsson', iso(NOW + 3 * DAY)),
  item('a-3', '3', 'Mála veggi í anddyri', 'Anna Jónsdóttir'),
  item('a-4', '4', 'Senda áminningu um brunahólfun', 'Björn Sveinsson'),
];

const BRAVO_ITEMS = [item('b-1', '1', `${BRAVO_ONLY} — Svara Arkís`, 'Bravo Person')];

/** Candidate 1 is deliberately NOT proposed: that action already has a task. */
const EXTRACTION_REPLY = JSON.stringify({
  proposals: [
    {
      candidate: 2,
      quote: 'Tryggja brunahólfun í kjallara',
      title: 'Tryggja brunahólfun í kjallara',
      description: 'Björn tryggir brunahólfun í kjallaranum.',
      assignee: 'Björn Sveinsson',
      datePhrase: iso(NOW + 3 * DAY),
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
  ],
});

async function seedAlpha(driver) {
  const project = await invoke(driver, 'project_create', { data: { name: ALPHA, status: 'active' } });
  if (!project?.id) throw new Error('Project Alpha was not created');

  const represented = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: REPRESENTED,
      status: 'in-progress',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 4 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${ALPHA_ONLY} — open review`,
      status: 'todo',
      assignee: 'Björn Sveinsson',
      dueDate: NOW + 6 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Project Alpha — overdue survey',
      status: 'todo',
      assignee: 'Gunnar Einarsson',
      dueDate: NOW - 3 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Project Alpha — completed foundation',
      status: 'done',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW - 2 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Project Alpha — completed drawings',
      status: 'done',
      assignee: 'Björn Sveinsson',
      dueDate: NOW - 1 * DAY,
    },
  });

  await invoke(driver, 'deliverable_create', {
    data: {
      projectId: project.id,
      code: 'BR-01',
      title: 'Project Alpha — design package',
      status: 'planned',
      plannedDue: NOW + 7 * DAY,
      phase: 'Hönnun',
    },
  });

  const meeting = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: ALPHA_MEETING,
      summary: 'Daily-use acceptance meeting',
      data: minutesData(ALPHA_MEETING, ALPHA_MEETING_DATE, ALPHA_ITEMS),
    },
  });
  const older = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: ALPHA_OLDER,
      summary: 'older meeting',
      data: minutesData(ALPHA_OLDER, '2026-10-01', [
        item('o-1', '1', 'Eldri aðgerð sem á ekki að veljast'),
      ]),
    },
  });

  const commitment = await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: project.id,
      kind: 'followup',
      title: 'Project Alpha — chase the drawing issue',
      detail: '',
      fireAt: NOW + 2 * DAY,
      conditionType: 'task_open',
      conditionTargetId: represented?.id ?? '',
      action: 'notify',
      commitmentKind: 'deferred',
      triggerKind: 'schedule',
    },
  });

  const upserted = await invoke(driver, 'communication_upsert', {
    data: {
      provider: 'outlook',
      externalId: `daily-${project.id}`,
      kind: 'email',
      subject: 'Project Alpha recorded correspondence',
      bodyText: 'BODY MUST NOT BE RENDERED IN A BRIEFING',
      timestamp: NOW - 1 * DAY,
      senderName: 'Anna Jónsdóttir',
      senderEmail: 'anna@example.invalid',
    },
  });
  await invoke(driver, 'communication_update', {
    id: upserted.record.id,
    data: { projectId: project.id, associationState: 'trusted' },
  });
  await invoke(driver, 'communication_update', {
    id: upserted.record.id,
    data: {
      analysisState: 'analyzed',
      analysisVersion: '1',
      analysisJson: '{"summary":"Recorded correspondence only","findings":[]}',
      analysisAttempts: 1,
      analysisAt: NOW - 12 * 60 * 60 * 1000,
    },
  });

  return {
    project,
    taskIds: { represented: represented?.id },
    meetingId: meeting?.id,
    olderMeetingId: older?.id,
    commitmentId: commitment?.id,
    communicationId: upserted.record.id,
  };
}

async function seedBravo(driver) {
  const project = await invoke(driver, 'project_create', { data: { name: BRAVO, status: 'active' } });
  if (!project?.id) throw new Error('Project Bravo was not created');
  const task = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${BRAVO_ONLY} — open inspection`,
      status: 'todo',
      assignee: 'Bravo Person',
      dueDate: NOW + 2 * DAY,
    },
  });
  const meeting = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: 'Project Bravo kickoff',
      summary: 'bravo decoy',
      data: minutesData('Project Bravo kickoff', '2026-11-06', BRAVO_ITEMS),
    },
  });
  const upserted = await invoke(driver, 'communication_upsert', {
    data: {
      provider: 'outlook',
      externalId: `daily-${project.id}`,
      kind: 'email',
      subject: 'Project Bravo recorded correspondence',
      bodyText: 'BRAVO BODY',
      timestamp: NOW - 1 * DAY,
      senderName: 'Bravo Person',
      senderEmail: 'bravo@example.invalid',
    },
  });
  await invoke(driver, 'communication_update', {
    id: upserted.record.id,
    data: { projectId: project.id, associationState: 'trusted' },
  });
  await invoke(driver, 'communication_update', {
    id: upserted.record.id,
    data: {
      analysisState: 'analyzed',
      analysisVersion: '1',
      analysisJson: '{"summary":"Bravo correspondence","findings":[]}',
      analysisAttempts: 1,
      analysisAt: NOW - 12 * 60 * 60 * 1000,
    },
  });
  return { project, taskId: task?.id, meetingId: meeting?.id };
}

async function snapshotCounts(driver, projectId) {
  const count = async (cmd, args = {}) => {
    const rows = await invoke(driver, cmd, args).catch(() => null);
    return Array.isArray(rows) ? rows.length : null;
  };
  return {
    projects: await count('project_list'),
    tasks: await count('task_list', { projectId }),
    deliverables: await count('deliverable_list', { projectId }),
    meetingMinutes: await count('meeting_minutes_list', { projectId }),
    commitments: await count('scheduled_intent_list', { projectId }),
    communications: await count('communication_list', { projectId }),
  };
}

function readDb() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const count = (table) => {
    try {
      return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
    } catch {
      return null;
    }
  };
  const conversations = [];
  try {
    for (const row of db.prepare('SELECT id, messages FROM ai_conversations').all()) {
      try {
        conversations.push({ id: row.id, messages: JSON.parse(row.messages) });
      } catch {
        conversations.push({ id: row.id, messages: [] });
      }
    }
  } catch {
    /* no conversation rows yet */
  }
  const counts = {
    projects: count('projects'),
    tasks: count('tasks'),
    meetingMinutes: count('meeting_minutes'),
    commitments: count('scheduled_intents'),
    communications: count('communications'),
    conversations: count('ai_conversations'),
    proposals: count('atlas_action_proposals'),
    operations: count('agent_action_log'),
  };
  db.close();
  return { counts, conversations };
}

/** Every durable conversation with its message count and last user turn. */
function conversationState() {
  const { conversations } = readDb();
  return conversations
    .map((c) => ({
      id: c.id,
      messages: c.messages.length,
      lastUser: String(
        [...c.messages].reverse().find((m) => m.role === 'user')?.content ?? ''
      ).slice(0, 90),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function recordConversations(step) {
  const state = conversationState();
  report.conversations = report.conversations || {};
  report.conversations[step] = state;
  console.log(`${TAG} conversations @ ${step}: ${JSON.stringify(state)}`);
  return state;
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

const bodyText = (driver) => driver.executeScript('return document.body.innerText;');

async function go(driver, hash, readyText) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyText) {
    await waitFor(async () => (await bodyText(driver)).includes(readyText), 25000, `text "${readyText}"`);
  }
  await sleep(500);
}

async function handoffCard(driver) {
  const nodes = await driver.findElements(By.css('[data-testid="meeting-review-handoff"]'));
  return nodes.length ? nodes[nodes.length - 1] : null;
}

const reviewCards = (driver) => driver.findElements(By.css('[data-testid="meeting-proposal-card"]'));

async function cardByTitle(driver, title) {
  for (const card of await reviewCards(driver)) {
    const node = await card
      .findElement(By.css('[data-testid="meeting-proposal-title"]'))
      .catch(() => null);
    if (node && (await node.getText()).includes(title)) return card;
  }
  return null;
}

async function clickCard(driver, title, testId) {
  const card = await cardByTitle(driver, title);
  if (!card) throw new Error(`proposal card "${title}" not found`);
  await driver.executeScript(
    'arguments[0].click()',
    await card.findElement(By.css(`[data-testid="${testId}"]`))
  );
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
  const bar = await driver.findElement(By.css('[data-testid="cloud-consent-bar"]'));
  const trigger = await bar.getAttribute('data-cloud-consent-trigger');
  await (await driver.findElement(By.css('[data-testid="cloud-consent-allow-request"]'))).click();
  return trigger;
}

async function allowConsentIfPresent(driver, timeoutMs = 8000) {
  try {
    await driver.wait(
      until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')),
      timeoutMs,
      'no consent prompt'
    );
  } catch {
    return null;
  }
  const bar = await driver.findElement(By.css('[data-testid="cloud-consent-bar"]'));
  const trigger = await bar.getAttribute('data-cloud-consent-trigger');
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
  await sleep(600);
}

async function startSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: ROOT,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
      GNN_LLAMA_BASE_URL: FAKE_BASE,
    },
    label,
    mountTimeoutMs: 90000,
  });
}

async function mountReady(driver) {
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app UI did not mount'
  );
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(WEBVIEW_PROFILE, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  report.productionSnapshot = { before: productionBefore };

  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  fakeServer.stdout.on('data', (d) => process.stdout.write(`[fake] ${d}`));
  fakeServer.stderr.on('data', (d) => process.stderr.write(`[fake] ${d}`));
  await fakeReady();

  let fatal = null;
  try {
    session = await startSession('daily-use-1');
    const driver = session.driver;
    await mountReady(driver);

    const rootStatus = await invoke(driver, 'data_root_status');
    check(
      'isolated data root is the throwaway root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    // ONE cloud provider for the whole session (a localhost fixture): the
    // deterministic routes must still issue ZERO requests, and the meeting
    // extraction later needs the cloud consent gate. A mid-session provider
    // switch is not part of a daily-use sequence.
    await setCloudFake(driver);
    await openAtlas(driver);

    const alpha = await seedAlpha(driver);
    const bravo = await seedBravo(driver);
    report.seeded = {
      alphaProjectId: alpha.project.id,
      bravoProjectId: bravo.project.id,
      alphaMeetingId: alpha.meetingId,
      alphaOlderMeetingId: alpha.olderMeetingId,
      bravoMeetingId: bravo.meetingId,
      representedTaskId: alpha.taskIds.represented,
      bravoTaskId: bravo.taskId,
    };
    check(
      'two synthetic projects seeded (Alpha with a meeting and a represented task, Bravo with decoys)',
      Boolean(alpha.project.id && bravo.project.id && alpha.meetingId && bravo.meetingId)
    );
    const alphaTasks = await taskRows(driver, alpha.project.id);
    check(
      'Alpha starts with exactly its five seeded tasks',
      alphaTasks.length === 5,
      `tasks=${alphaTasks.length}`
    );

    await invoke(driver, 'app_state_set', {
      key: 'communication_sync_state',
      value: JSON.stringify({
        lastInboxSyncAt: NOW - 30 * 60 * 1000,
        lastCalendarSyncAt: 0,
        lastInboxScanned: 20,
        lastCalendarScanned: 0,
        inboxCatchUp: null,
        lastCatchUpIncomplete: null,
        lastInboxAttemptAt: NOW - 30 * 60 * 1000,
        lastInboxOk: true,
        lastInboxReason: '',
        lastCalendarAttemptAt: 0,
        lastCalendarOk: false,
        lastCalendarReason: '',
      }),
    });

    const beforeAnyTurn = readDb();
    const alphaCountsBefore = await snapshotCounts(driver, alpha.project.id);

    // ═══ Scenario 1 — project briefing ═════════════════════════════════════
    console.log(`${TAG} Scenario 1 — briefing`);
    const briefingText =
      'Atlas, give me a complete briefing on Project Alpha. What is open, what needs attention, and what has happened recently?';
    const briefing = await runTurn(driver, briefingText);
    report.turns.push({ id: 's1-briefing', text: briefingText, answer: briefing.answer, elapsedMs: briefing.elapsedMs });
    check(
      'S1 briefing: correct project resolution',
      briefing.answer.includes(`Project: "${ALPHA}"`) && !briefing.answer.includes(BRAVO),
      briefing.answer.slice(0, 200)
    );
    check(
      'S1 briefing: accurate open/completed/overdue task counts',
      /Tasks: 5 tasks — 3 open, 2 done, 0 archived; 1 overdue, 0 blocked/.test(briefing.answer),
      briefing.answer.match(/Tasks:[^\n]*/)?.[0] ?? ''
    );
    check(
      'S1 briefing: meeting minutes and outstanding action are accurate',
      briefing.answer.includes(ALPHA_MEETING) && /item 1/.test(briefing.answer),
      briefing.answer.match(/DECISIONS[^\n]*\n(?:[^\n]*\n){0,5}/)?.[0] ?? ''
    );
    check(
      'S1 briefing: the recorded commitment is disclosed with persisted status',
      briefing.answer.includes('Project Alpha — chase the drawing issue') &&
        /persisted status/i.test(briefing.answer)
    );
    check(
      'S1 briefing: available correspondence is disclosed, body not rendered',
      briefing.answer.includes('Project Alpha recorded correspondence') &&
        !briefing.answer.includes('BODY MUST NOT BE RENDERED')
    );
    check(
      'S1 briefing: mailbox coverage limitation is stated honestly',
      /the read succeeded/i.test(briefing.answer) &&
        /does not prove complete coverage for this project/i.test(briefing.answer),
      briefing.answer.match(/Mailbox:[^\n]*/)?.[0] ?? ''
    );
    check(
      'S1 briefing: no unintended writes and no model request',
      briefing.newRequests.length === 0 && /\b(get_project_overview)\b/.test(briefing.toolText),
      `${briefing.newRequests.length} request(s)`
    );
    note('s1_briefing_readable', {
      elapsedMs: briefing.elapsedMs,
      sections: (briefing.answer.match(/^[A-Z][A-Z —–-]{4,}$/gm) || []).slice(0, 8),
      firstLines: briefing.answer.split('\n').slice(0, 6),
      inputDisabledDuringTurn: briefing.busyObserved,
    });

    const briefingIs = await runTurn(driver, 'Gefðu mér heildstæða samantekt á verkefni Project Alpha.');
    report.turns.push({ id: 's1-briefing-is', answer: briefingIs.answer });
    check(
      'S1 Icelandic briefing: same deterministic facts, routable in Icelandic',
      briefingIs.answer.includes(`Verkefni: "${ALPHA}"`) && /Verkþættir:/.test(briefingIs.answer)
    );
    note('s1_icelandic_answer_language', {
      heading: briefingIs.answer.split('\n')[0],
      usesEnglishHeading: /FACTS|COMMITMENTS|RECENT CORRESPONDENCE/.test(briefingIs.answer),
    });

    // ═══ Scenario 2 — evidence-grounded project review ═════════════════════
    console.log(`${TAG} Scenario 2 — project review`);
    const reviewText =
      'Review Project Alpha and identify potentially unresolved meeting actions.';
    const review = await runTurn(driver, reviewText);
    report.turns.push({ id: 's2-review', text: reviewText, answer: review.answer, elapsedMs: review.elapsedMs });
    check(
      'S2 review: deterministic review sections present',
      /PROJECT REVIEW — RECORDED MEETING ACTIONS/.test(review.answer) &&
        /RECORDED ACTIONS ALREADY REPRESENTED BY A TASK/.test(review.answer) &&
        /POTENTIALLY UNREPRESENTED ACTIONS/.test(review.answer) &&
        /EVIDENCE READ FOR THIS REVIEW/.test(review.answer)
    );
    check(
      'S2 review: an already-represented action is not presented as missing',
      review.answer.includes(REPRESENTED) &&
        /already represented|wording matches exactly|task ID:/i.test(review.answer)
    );
    check(
      'S2 review: an unresolved action is a CANDIDATE, not a fact',
      review.answer.includes('Tryggja brunahólfun í kjallara') &&
        /candidate, not proof that a task is missing/i.test(review.answer) &&
        !/\bmissing task\b/.test(review.answer)
    );
    check(
      'S2 review: evidence traceability names the meeting record',
      review.answer.includes(`meeting ID: ${alpha.meetingId}`)
    );
    check(
      'S2 review: no foreign-project data and no model request',
      !review.answer.includes(BRAVO) && !review.answer.includes(BRAVO_ONLY) && review.newRequests.length === 0
    );
    note('s2_review_readable', {
      elapsedMs: review.elapsedMs,
      candidateLine: (review.answer.match(/Potentially unrepresented[\s\S]{0,240}/i) || [''])[0],
    });

    const afterAnalysisTurns = await snapshotCounts(driver, alpha.project.id);
    check(
      'S1+S2 changed no register row',
      JSON.stringify(alphaCountsBefore) === JSON.stringify(afterAnalysisTurns),
      `${JSON.stringify(alphaCountsBefore)} → ${JSON.stringify(afterAnalysisTurns)}`
    );

    // ═══ Scenario 6a — switching projects keeps each context private ═══════
    console.log(`${TAG} Scenario 6a — project switching`);
    await driver.navigate().refresh();
    await mountReady(driver);
    await openAtlas(driver);
    await sleep(1200);
    recordConversations('after S1+S2');

    await go(driver, `#/projects/${alpha.project.id}`, 'Project Alpha');
    await openAtlas(driver);
    const alphaPageBriefing = await runTurn(
      driver,
      'Atlas, give me a complete briefing on Project Alpha. What is open and what needs attention?'
    );
    report.turns.push({ id: 's6-alpha-page', answer: alphaPageBriefing.answer });
    check(
      'S6: on the Alpha page the Alpha conversation answers about Alpha',
      alphaPageBriefing.answer.includes(`Project: "${ALPHA}"`) && !alphaPageBriefing.answer.includes(BRAVO_ONLY)
    );
    recordConversations('on Alpha page');

    await go(driver, `#/projects/${bravo.project.id}`, 'Project Bravo');
    await openAtlas(driver);
    const bravoBriefing = await runTurn(
      driver,
      'Atlas, give me a complete briefing on Project Bravo. What is open and what needs attention?'
    );
    report.turns.push({ id: 's6-bravo', answer: bravoBriefing.answer });
    check(
      'S6: switching to the Bravo page gives a Bravo conversation',
      bravoBriefing.answer.includes(`Project: "${BRAVO}"`) && !bravoBriefing.answer.includes(ALPHA_ONLY)
    );
    check(
      'S6: no Alpha task, meeting or commitment leaks into the Bravo answer',
      !bravoBriefing.answer.includes(REPRESENTED) &&
        !bravoBriefing.answer.includes('Project Alpha — chase the drawing issue')
    );
    const bravoAlphaAsk = await runTurn(driver, 'Give me a complete briefing on Project Alpha.');
    report.turns.push({ id: 's6-bravo-asks-alpha', answer: bravoAlphaAsk.answer });
    check(
      'S6: in the Bravo conversation a named OTHER project is refused truthfully',
      /Project Bravo conversation/i.test(bravoAlphaAsk.answer) &&
        /Nothing was changed/i.test(bravoAlphaAsk.answer) &&
        !bravoAlphaAsk.answer.includes(`Project: "${ALPHA}"`)
    );
    recordConversations('on Bravo page');

    await go(driver, '#/');
    await openAtlas(driver);
    await fakeReset();

    const handoffText =
      'Review the latest meeting minutes for Project Alpha and show me the task proposals.';
    const tasksBeforeHandoff = await taskRows(driver, alpha.project.id);
    const handoff = await runTurn(driver, handoffText);
    recordConversations('after the handoff turn');
    report.turns.push({ id: 's3-handoff', text: handoffText, answer: handoff.answer, elapsedMs: handoff.elapsedMs });

    const card = await driver.wait(
      until.elementLocated(By.css('[data-testid="meeting-review-handoff"]')),
      25000,
      'the handoff card did not render'
    );
    await waitFor(
      async () => (await card.getAttribute('data-state')) === 'ready',
      20000,
      'the handoff card did not finish revalidating'
    );
    const cardText = await card.getText();
    check(
      'S3: correct meeting selected (latest, named and dated)',
      cardText.includes(ALPHA_MEETING) && cardText.includes('05.11.2026') && cardText.includes(ALPHA)
    );
    check(
      'S3: handoff is visible and says nothing has run yet',
      /No extraction has run/i.test(cardText)
    );
    check(
      'S3: handoff turn made no provider request and created nothing',
      extractionRequests(handoff.newRequests).length === 0 &&
        (await taskRows(driver, alpha.project.id)).length === tasksBeforeHandoff.length,
      `${extractionRequests(handoff.newRequests).length} extraction request(s)`
    );

    await fakeQueue(EXTRACTION_REPLY, EXTRACTION_REPLY, EXTRACTION_REPLY);
    await openReviewFromHandoff(driver);
    await sleep(2500);
    check(
      'S3: the existing P-11 panel opens with NO automatic extraction',
      Boolean(await driver.findElement(By.css('[data-testid="meeting-task-review"]'))) &&
        extractionRequests(await fakeRequests()).length === 0
    );

    const findControl = await waitFindEnabled(driver);
    await findControl.click();
    const trigger = await allowConsent(driver);
    check('S3: extraction consent gate is the meeting-extraction trigger', trigger === 'meeting_extraction', trigger);
    await waitFor(async () => (await reviewCards(driver)).length >= 3, 60000, 'the proposals did not render');
    const extraction = extractionRequests(await fakeRequests());
    check('S3: exactly one extraction request after consent', extraction.length === 1, `n=${extraction.length}`);

    const stored = await proposalPage(driver, alpha.meetingId);
    check(
      'S3: proposals persisted and the represented action is not proposed again',
      (stored.items ?? []).length >= 3 &&
        !(stored.items ?? []).some((p) => String(p.toolArgs ?? '').includes(REPRESENTED)),
      `n=${(stored.items ?? []).length}`
    );
    check(
      'S3: extraction created no task',
      (await taskRows(driver, alpha.project.id)).length === tasksBeforeHandoff.length
    );
    // The review dialog only — the dashboard behind it legitimately lists both
    // projects, so the whole body text is not evidence of leakage.
    const dialog = await driver.findElement(By.css('[role="dialog"]'));
    const dialogText = await dialog.getText();
    check(
      'S3: Bravo decoy data never appears in the Alpha review',
      !dialogText.includes(BRAVO_ONLY) && !dialogText.includes('Project Bravo')
    );
    const quoteNode = await cardByTitle(driver, 'Tryggja brunahólfun í kjallara');
    const quoteText = quoteNode
      ? await (await quoteNode.findElement(By.css('[data-testid="meeting-proposal-quote"]'))).getText()
      : '';
    check(
      'S3: every proposal shows its evidence quote (case-insensitive verbatim)',
      quoteText.toLowerCase().includes('tryggja brunahólfun í kjallara'),
      quoteText.slice(0, 120)
    );
    note('s3_proposal_review', {
      cardCount: (await reviewCards(driver)).length,
      uncertainMarked: (await bodyText(driver)).toLowerCase().includes('likely'),
      quote: quoteText.slice(0, 160),
    });

    await clickCard(driver, 'Tryggja brunahólfun í kjallara', 'meeting-proposal-approve');
    await waitCardStatus(driver, 'Tryggja brunahólfun í kjallara', 'applied');
    const tasksAfterApprove = await taskRows(driver, alpha.project.id);
    const appliedRow = (stored.items ?? []).find((p) => p.status === 'pending');
    check(
      'S3: exactly one task created by the approved proposal',
      tasksAfterApprove.length === tasksBeforeHandoff.length + 1,
      `tasks=${tasksAfterApprove.length}`
    );
    check(
      'S3: the created task belongs to Alpha and matches the proposal receipt',
      tasksAfterApprove.some((t) => t.title === 'Tryggja brunahólfun í kjallara' && t.projectId === alpha.project.id)
    );
    check('S3: the UI reports the real creation', /Task created/i.test(await bodyText(driver)));

    await clickCard(driver, 'Mála veggi í anddyri', 'meeting-proposal-reject');
    await waitCardStatus(driver, 'Mála veggi í anddyri', 'denied');
    check(
      'S3: a declined proposal creates nothing',
      (await taskRows(driver, alpha.project.id)).length === tasksBeforeHandoff.length + 1
    );
    check(
      'S3: an unapproved proposal stays pending and creates nothing',
      (await proposalPage(driver, alpha.meetingId)).items.some((p) => p.status === 'pending')
    );
    check(
      'S3: Bravo tasks were never touched',
      (await taskRows(driver, bravo.project.id)).length === 1
    );
    await closeDialog(driver);
    void appliedRow;

    // ═══ Scenario 6b — ambiguous meeting reference is refused ══════════════
    console.log(`${TAG} Scenario 6b — ambiguity refusal`);
    const duplicate = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: alpha.project.id,
        title: ALPHA_DUPLICATE,
        summary: 'same-date duplicate for the ambiguity check',
        data: minutesData(ALPHA_DUPLICATE, ALPHA_MEETING_DATE, [
          item('d-1', '1', 'Óskýr aðgerð sem á ekki að veljast'),
        ]),
      },
    });
    if (!duplicate?.id) throw new Error('duplicate meeting was not created');
    const ambiguous = await runTurn(
      driver,
      'Review the latest meeting minutes for Project Alpha and show me the task proposals.'
    );
    report.turns.push({ id: 's6-ambiguous', answer: ambiguous.answer });
    check(
      'S6: two meetings on the newest date are refused, not guessed',
      /will not choose between them/i.test(ambiguous.answer) &&
        /Nothing was changed/i.test(ambiguous.answer)
    );
    recordConversations('after the ambiguous turn');
    note('s6_ambiguous_message', ambiguous.answer.replace(/\n/g, ' | ').slice(0, 320));
    await invoke(driver, 'meeting_minutes_delete', { id: duplicate.id });

    // ═══ Scenario 5 — persistence across a restart ════════════════════════
    console.log(`${TAG} Scenario 5 — restart persistence`);
    recordConversations('before restart');

    const beforeRestart = readDb();
    const byId = (state, id) => state.conversations.find((c) => c.id === id);
    const globalBefore = byId(beforeRestart, 'default-main-chat');
    // DURABLE integrity, not UI text: every message in every conversation is
    // identifiable, and no message identity is shared between two conversations
    // (the defect copied six portfolio messages into the Alpha row).
    const durableIds = [];
    for (const conversation of beforeRestart.conversations) {
      for (const message of conversation.messages ?? []) {
        if (typeof message?.messageId === 'string' && message.messageId) {
          durableIds.push(message.messageId);
        }
      }
    }
    check(
      'S5: every durable message carries a stable identity',
      beforeRestart.conversations.every((c) =>
        (c.messages ?? []).every((m) => typeof m?.messageId === 'string' && m.messageId)
      )
    );
    check(
      'S5: no durable message identity is shared by two conversations',
      durableIds.length > 0 && new Set(durableIds).size === durableIds.length,
      `${durableIds.length} ids / ${new Set(durableIds).size} unique`
    );
    check(
      'S5: the portfolio transcript still contains the turns made earlier in this session',
      Boolean(globalBefore) &&
        globalBefore.messages.some((m) =>
          String(m.content ?? '').includes('Atlas, give me a complete briefing on Project Alpha')
        ),
      `global messages=${globalBefore?.messages?.length ?? 0}`
    );

    await session.stop();
    session = null;
    session = await startSession('daily-use-2');
    const driver2 = session.driver;
    await mountReady(driver2);
    await openAtlas(driver2);
    await sleep(2500);
    recordConversations('after restart (Dashboard)');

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
    check(
      'S5: the handoff metadata still resolves after restart',
      (await restoredCard.getText()).includes(ALPHA)
    );
    const afterRestart = readDb();
    const globalAfter = byId(afterRestart, 'default-main-chat');
    check(
      'S5: the same conversation resumes with exactly the same messages',
      Boolean(globalAfter) &&
        JSON.stringify(globalAfter.messages) === JSON.stringify(globalBefore.messages),
      `${globalBefore?.messages?.length ?? 0} → ${globalAfter?.messages?.length ?? 0}`
    );
    // Duplication is an IDENTITY question, and the durable row now carries the
    // stable `messageId` that answers it. Content equality cannot: the durable
    // copy of a long answer is capped for the model window (a 6 KB deterministic
    // briefing is stored as ~2 KB), so two DIFFERENT turns can share an identical
    // prefix — which is not a duplicated message.
    const assistantMessages = (globalAfter?.messages ?? []).filter((m) => m.role === 'assistant');
    const assistantIds = assistantMessages.map((m) => String(m.messageId ?? ''));
    check(
      'S5: no assistant message was duplicated by the restart',
      assistantIds.length > 0 &&
        assistantIds.every((id) => id.length > 0) &&
        new Set(assistantIds).size === assistantIds.length,
      `${assistantMessages.length} assistant messages`
    );
    check(
      'S5: the resumed chat still shows the deterministic briefing and handoff',
      (await bodyText(driver2)).includes('FACTS — from project records') &&
        (await bodyText(driver2)).includes('MEETING SELECTED FOR REVIEW')
    );

    await fakeReset();
    await openReviewFromHandoff(driver2);
    await waitFor(async () => (await reviewCards(driver2)).length >= 2, 30000, 'review state did not restore');
    await waitCardStatus(driver2, 'Tryggja brunahólfun í kjallara', 'applied');
    await waitCardStatus(driver2, 'Mála veggi í anddyri', 'denied');
    check('S5: proposal outcomes (applied/denied) remain durable', true);
    check(
      'S5: restart does not create the task again or re-run extraction',
      (await taskRows(driver2, alpha.project.id)).length === tasksBeforeHandoff.length + 1 &&
        extractionRequests(await fakeRequests()).length === 0
    );
    await closeDialog(driver2);

    // ── A project-scoped conversation also resumes ─────────────────────────
    await go(driver2, `#/projects/${bravo.project.id}`, 'Project Bravo');
    await openAtlas(driver2);
    await sleep(1500);
    const bravoRestored = await bodyText(driver2);
    check(
      'S5: the Bravo project conversation resumes after restart',
      bravoRestored.includes(`Project: "${BRAVO}"`) && !bravoRestored.includes(ALPHA_ONLY)
    );
    recordConversations('after restart (Bravo page)');
    await go(driver2, '#/');
    await openAtlas(driver2);
    await sleep(1200);

    // ═══ Scenario 5b — a stale meeting reference fails safely ═════════════
    const deleted = await invoke(driver2, 'meeting_minutes_delete', { id: alpha.meetingId });
    check('S5: the referenced meeting was deleted for the stale check', deleted === 1 || deleted === true, String(deleted));
    await driver2.navigate().refresh();
    await mountReady(driver2);
    await openAtlas(driver2);
    await sleep(2500);
    const staleCard = await driver2.wait(
      until.elementLocated(By.css('[data-testid="meeting-review-handoff"]')),
      30000,
      'the persisted handoff did not return after the stale reload'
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
    check(
      'S5: a stale meeting reference says the handoff is no longer available',
      /no longer available/i.test(await staleCard.getText())
    );
    check(
      'S5: a stale handoff offers no review control',
      (await driver2.findElements(By.css('[data-testid="meeting-review-handoff-open"]'))).length === 0
    );

    // ═══ Scenario 7 — Icelandic UI labels on the handoff card ═════════════
    console.log(`${TAG} Scenario 7 — Icelandic surface`);
    await driver2.executeScript(`
      localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: 'is' }, version: 1 }));`);
    await driver2.navigate().refresh();
    await mountReady(driver2);
    await openAtlas(driver2);
    await sleep(1500);
    const icelandicHandoff = await runTurn(
      driver2,
      'Farðu yfir síðustu fundargerðina í verkefni Project Bravo og sýndu mér verkþáttatillögurnar.'
    );
    report.turns.push({ id: 's7-icelandic-handoff', answer: icelandicHandoff.answer });
    await waitFor(async () => Boolean(await handoffCard(driver2)), 25000, 'the Icelandic handoff card did not render');
    await waitFor(
      async () => {
        const c = await handoffCard(driver2);
        return Boolean(c) && (await c.getAttribute('data-state')) === 'ready';
      },
      20000,
      'the Icelandic handoff card did not revalidate'
    );
    const bravoCard = await handoffCard(driver2);
    const isCardTextAtFirst = await bravoCard.getText();
    check(
      'S7: Icelandic request routes to the right project and meeting',
      isCardTextAtFirst.includes(BRAVO) && isCardTextAtFirst.includes('Project Bravo kickoff'),
      isCardTextAtFirst.replace(/\n/g, ' | ').slice(0, 160)
    );
    const labelsOnBoot = isCardTextAtFirst.includes('Fundur valinn til yfirferðar');

    // Does the persisted interface language apply after a restart, or only once
    // the Settings page has been opened in this session? Visiting Settings
    // imports the locale store, which re-applies the stored language.
    await go(driver2, '#/settings');
    await sleep(2500);
    await go(driver2, '#/');
    await openAtlas(driver2);
    await sleep(1500);
    const afterSettingsCard = await handoffCard(driver2);
    const isCardTextAfterSettings = afterSettingsCard ? await afterSettingsCard.getText() : '';

    check(
      'S7: handoff card labels render in Icelandic',
      labelsOnBoot || isCardTextAfterSettings.includes('Fundur valinn til yfirferðar'),
      labelsOnBoot
        ? 'Icelandic on first render after restart'
        : isCardTextAfterSettings.includes('Fundur valinn til yfirferðar')
          ? 'Icelandic only AFTER visiting Settings (startup rehydration gap)'
          : isCardTextAfterSettings.replace(/\n/g, ' | ').slice(0, 160)
    );
    check(
      'S7: the stored interface language applies on startup without opening Settings',
      labelsOnBoot,
      labelsOnBoot ? 'applied at boot' : 'English until Settings is opened'
    );
    note('s7_icelandic', {
      cardOnBoot: isCardTextAtFirst.replace(/\n/g, ' | ').slice(0, 400),
      cardAfterSettings: isCardTextAfterSettings.replace(/\n/g, ' | ').slice(0, 400),
      labelsOnBoot,
      chatReply: icelandicHandoff.answer.replace(/\n/g, ' | ').slice(0, 400),
      chatReplyIsEnglish: /MEETING SELECTED FOR REVIEW|This meeting is selected/i.test(icelandicHandoff.answer),
    });

    // ═══ Final truth checks ════════════════════════════════════════════════
    const finalDb = readDb();
    report.db = finalDb.counts;
    check(
      'the whole acceptance created exactly one task and one applied proposal',
      finalDb.counts.tasks === beforeAnyTurn.counts.tasks + 1
    );
    const expectedConversations = [
      'default-main-chat',
      `default-main-chat::${alpha.project.id}`,
      `default-main-chat::${bravo.project.id}`,
    ].sort();
    const actualConversations = finalDb.conversations.map((c) => c.id).sort();
    check(
      'no conversation was duplicated by restarts or navigation',
      JSON.stringify(actualConversations) === JSON.stringify(expectedConversations),
      JSON.stringify(actualConversations)
    );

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
    writeFileSync(join(EVIDENCE_DIR, 'report.json'), JSON.stringify(report, null, 2));
    writeFileSync(
      join(EVIDENCE_DIR, 'summary.md'),
      [
        '# ONE ATLAS — daily-use product acceptance (2026-11-01)',
        '',
        `- App: \`${APP_EXE}\``,
        `- Isolated data root: \`${ROOT}\``,
        `- Isolated WebView2 profile: \`${WEBVIEW_PROFILE}\``,
        `- Fake provider: \`${FAKE_BASE}\` (local + cloud seams)`,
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
