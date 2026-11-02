/**
 * ONE ATLAS Increment 1C — native acceptance for the deterministic PROJECT REVIEW.
 *
 * Drives the REAL built release binary (unbundled, no installer) under:
 *   • a disposable `GUNNARS_DATA_DIR` (SQLite + library + logs),
 *   • a disposable `WEBVIEW2_USER_DATA_FOLDER`,
 *   • a deterministic fake model server behind the LOCAL seam, so ANY provider
 *     or model request would be recorded and fail the zero-request checks.
 *
 * Seeds two synthetic projects through the app's own IPC commands, then types
 * REAL chat requests into the REAL WebView2 UI. Nothing here touches
 * `%APPDATA%`, the production database or a real mailbox.
 *
 * The optional cloud interpretation is exercised by UNIT tests that drive the
 * real consent gate and the real validator with a scripted provider; this
 * harness proves the DETERMINISTIC path end to end, including that it makes no
 * model request at all and changes no register row.
 *
 * Run: node .e2e-tauri/one-atlas-project-review-acceptance.mjs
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
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_one_atlas_review_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-01-one-atlas-project-review');
const DAY = 86_400_000;
const NOW = Date.now();
const FAKE_PORT = 19000 + (process.pid % 900);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const ALPHA_NAME = 'Review Alpha';
const BRAVO_NAME = 'Review Bravo';
const BRAVO_ONLY_TASK = 'BRAVO ONLY — do not leak';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fakeModelBase: FAKE_BASE,
  alphaName: ALPHA_NAME,
  bravoName: BRAVO_NAME,
  checks: results,
  turns: [],
  seeded: null,
  providerRequests: [],
  productionSnapshot: null,
  db: null,
  limitations: [
    'Synthetic local data only; no production project, database or mailbox was read.',
    'The review is deterministic and read-only; it does not sync Outlook or call a model.',
    'The optional cloud interpretation is proven by unit tests with a scripted provider, not natively.',
    'The fake model server records any request; zero requests is the acceptance condition.',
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
    console.error('[review-acceptance] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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

async function fakeRequests() {
  const res = await fetch(`${FAKE_BASE}/__test__/requests`);
  return (await res.json()).requests ?? [];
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
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  return ta;
}

async function beginTurn(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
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
  const applied = await driver.executeScript(
    "return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};"
  );
  if (applied.aiProvider !== 'ollama') {
    throw new Error(`local fake switch did not take: ${JSON.stringify(applied)}`);
  }
}

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Alpha carries one of every reconciliation outcome; Bravo carries a decoy task
 * with the SAME wording as Alpha's candidate, so a cross-project leak would
 * turn the candidate into a false "represented" row.
 */
async function seedAlpha(driver) {
  const project = await invoke(driver, 'project_create', {
    data: { name: ALPHA_NAME, status: 'active' },
  });
  if (!project?.id) throw new Error('Alpha project was not created');

  const represented = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Senda teikningar til Arkís',
      status: 'in-progress',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 4 * DAY,
    },
  });
  const overdue = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Steypuvinna kjallara',
      status: 'todo',
      assignee: 'Björn Sveinsson',
      dueDate: NOW - 3 * DAY,
    },
  });
  const done = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Loka reikningi vegna jarðvinnu',
      status: 'done',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW - 6 * DAY,
    },
  });
  const referenced = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Uppfæra áætlun',
      status: 'todo',
      assignee: 'Gunnar Einarsson',
      dueDate: NOW + 9 * DAY,
    },
  });

  const meeting = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: 'Alpha design meeting',
      meetingDate: iso(NOW - 5 * DAY),
      data: {
        subtype: 'meeting_minutes',
        language: 'is',
        meetingTitle: 'Alpha design meeting',
        date: iso(NOW - 5 * DAY),
        attendees: [{ id: 'att-1', name: 'Anna Jónsdóttir', present: true }],
        items: [
          {
            id: 'a-1',
            itemNo: '1',
            content: 'Senda teikningar til Arkís',
            actionBy: 'Anna Jónsdóttir',
            dateRequired: iso(NOW - 2 * DAY),
          },
          {
            id: 'a-2',
            itemNo: '2',
            content: 'Tryggja brunahólfun í kjallara',
            actionBy: 'Björn Sveinsson',
            dateRequired: iso(NOW - DAY),
          },
          { id: 'a-3', itemNo: '3', content: 'Ákveðið að fresta steypu' },
          {
            id: 'a-4',
            itemNo: '4',
            content: `Uppfæra áætlun (${referenced.id})`,
            actionBy: 'Gunnar Einarsson',
          },
          { id: 'a-5', itemNo: '5', content: '', topic: '' },
        ],
      },
    },
  });
  if (!meeting?.id) throw new Error('Alpha meeting was not created');

  await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: 'Alpha follow-up meeting',
      meetingDate: iso(NOW - 3 * DAY),
      data: {
        subtype: 'meeting_minutes',
        language: 'is',
        date: iso(NOW - 3 * DAY),
        items: [{ id: 'a2-1', itemNo: '1', content: 'Senda teikningar' }],
      },
    },
  });

  await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: 'Alpha legacy minutes',
      meetingDate: iso(NOW - 40 * DAY),
      data: {
        subtype: 'meeting_minutes',
        language: 'is',
        date: iso(NOW - 40 * DAY),
        decisions: ['Samþykkt að fresta steypu'],
        actionItems: ['Mála samning'],
      },
    },
  });

  // A DELIBERATELY unreadable source: the saved items blob is not an array.
  await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: 'Alpha damaged minutes',
      meetingDate: iso(NOW - 20 * DAY),
      data: { subtype: 'meeting_minutes', date: iso(NOW - 20 * DAY), items: 'not-an-array' },
    },
  });

  const commitment = await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: project.id,
      kind: 'followup',
      title: 'Fylgja eftir steypu á mánudag',
      detail: '',
      fireAt: NOW + 2 * DAY,
      conditionType: 'task_open',
      conditionTargetId: overdue?.id ?? '',
      action: 'notify',
      commitmentKind: 'deferred',
      triggerKind: 'schedule',
    },
  });
  if (!commitment?.id) throw new Error('Alpha commitment was not created');

  const upserted = await invoke(driver, 'communication_upsert', {
    data: {
      provider: 'outlook',
      externalId: `review-${project.id}`,
      kind: 'email',
      subject: 'Alpha — brunahólfun',
      bodyText: 'BODY MUST NOT BE RENDERED IN A REVIEW',
      timestamp: NOW - DAY,
      senderName: 'Anna Jónsdóttir',
      senderEmail: 'anna@example.invalid',
    },
  });
  if (!upserted?.record?.id) throw new Error('Alpha communication was not created');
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
    taskIds: {
      represented: represented?.id,
      overdue: overdue?.id,
      done: done?.id,
      referenced: referenced?.id,
    },
    meetingId: meeting.id,
    commitmentId: commitment.id,
    communicationId: upserted.record.id,
  };
}

async function seedBravo(driver) {
  const project = await invoke(driver, 'project_create', {
    data: { name: BRAVO_NAME, status: 'active' },
  });
  if (!project?.id) throw new Error('Bravo project was not created');
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Tryggja brunahólfun í kjallara',
      status: 'todo',
      assignee: 'Björn Sveinsson',
      dueDate: NOW + 2 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: BRAVO_ONLY_TASK, status: 'todo' },
  });
  const meeting = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: 'Bravo design meeting',
      meetingDate: iso(NOW - 4 * DAY),
      data: {
        subtype: 'meeting_minutes',
        language: 'en',
        date: iso(NOW - 4 * DAY),
        items: [
          { id: 'b-1', itemNo: '1', content: 'Tryggja brunahólfun í kjallara', actionBy: 'Björn' },
        ],
      },
    },
  });
  if (!meeting?.id) throw new Error('Bravo meeting was not created');
  return { project, meetingId: meeting.id };
}

async function snapshotCounts(driver, projectId) {
  const count = async (cmd, args = {}) => {
    const rows = await invoke(driver, cmd, args).catch(() => null);
    return Array.isArray(rows) ? rows.length : null;
  };
  return {
    tasks: await count('task_list', { projectId }),
    deliverables: await count('deliverable_list', { projectId }),
    meetingMinutes: await count('meeting_minutes_list', { projectId }),
    commitments: await count('scheduled_intent_list', { projectId }),
    communications: await count('communication_list', { projectId }),
    rfis: await count('rfi_list', { projectId }),
    risks: await count('risk_list', { projectId }),
    changeOrders: await count('co_list', { projectId }),
  };
}

async function runTurn(driver, text) {
  const requestsBefore = (await fakeRequests()).length;
  const { ta, start } = await beginTurn(driver, text);
  await waitIdle(ta);
  const answer = await lastAssistant(driver);
  const toolText = await lastToolSummary(driver);
  await sleep(400);
  const requestsAfter = await fakeRequests();
  const newRequests = requestsAfter.slice(requestsBefore);
  return { answer, toolText, newRequests, elapsedMs: Date.now() - start };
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
    /* no conversation rows */
  }
  const bookmark = (() => {
    try {
      return (
        db
          .prepare("SELECT value FROM app_state WHERE key = 'project_overview_review_state'")
          .get()?.value ?? null
      );
    } catch {
      return null;
    }
  })();
  const counts = {
    projects: count('projects'),
    tasks: count('tasks'),
    meetingMinutes: count('meeting_minutes'),
    commitments: count('scheduled_intents'),
    communications: count('communications'),
    conversations: count('ai_conversations'),
  };
  db.close();
  return { counts, conversations, bookmark };
}

/** The last assistant message persisted for the review turn. */
function lastAssistantMessage(conversations) {
  for (const conversation of [...conversations].reverse()) {
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    for (const message of [...messages].reverse()) {
      if (message?.role === 'assistant') return message;
    }
  }
  return null;
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  report.productionSnapshot = { before: productionBefore };

  console.log('[review-acceptance] starting fake model server');
  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  await fakeReady();

  let fatal = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
        GNN_LLAMA_BASE_URL: FAKE_BASE,
      },
      label: 'one-atlas-project-review',
      mountTimeoutMs: 90000,
    });
    console.log('[review-acceptance] app session open');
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

    console.log('[review-acceptance] switching to the isolated Local model seam');
    await useLocalFake(driver);
    console.log('[review-acceptance] Local seam active');

    console.log('[review-acceptance] seeding Alpha');
    const alpha = await seedAlpha(driver);
    console.log('[review-acceptance] seeding Bravo');
    const bravo = await seedBravo(driver);
    console.log('[review-acceptance] seeded');
    report.seeded = { alpha, bravo };
    check('seeded two distinct synthetic projects', Boolean(alpha.project.id && bravo.project.id));
    check(
      'Alpha and Bravo are different projects with a lookalike task',
      alpha.project.id !== bravo.project.id
    );

    // A successful mailbox read, so the review is COMPLETE and may advance the
    // review baseline (an unknown coverage is deliberately partial).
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

    const before = await snapshotCounts(driver, alpha.project.id);
    const beforeRequests = (await fakeRequests()).length;

    await openAtlas(driver);

    // ── The review turn ─────────────────────────────────────────────────────
    console.log('[review-acceptance] review turn start');
    const reviewTurn = await runTurn(
      driver,
      'Review Project Review Alpha and identify unresolved actions.'
    );
    console.log('[review-acceptance] review turn done', reviewTurn.elapsedMs);
    report.turns.push({ kind: 'review', text: reviewTurn.answer, elapsedMs: reviewTurn.elapsedMs });

    check(
      'the review answer carries the deterministic review sections',
      /PROJECT REVIEW — RECORDED MEETING ACTIONS/.test(reviewTurn.answer) &&
        /RECORDED ACTIONS ALREADY REPRESENTED BY A TASK/.test(reviewTurn.answer) &&
        /POTENTIALLY UNREPRESENTED ACTIONS/.test(reviewTurn.answer) &&
        /ITEMS REQUIRING ATTENTION/.test(reviewTurn.answer) &&
        /EVIDENCE READ FOR THIS REVIEW/.test(reviewTurn.answer)
    );
    check(
      'the review answer keeps the briefing facts above the review',
      /FACTS — from project records/.test(reviewTurn.answer) &&
        /COMMITMENTS — RECORDED RESPONSIBILITIES/.test(reviewTurn.answer) &&
        reviewTurn.answer.indexOf('FACTS — from project records') <
          reviewTurn.answer.indexOf('PROJECT REVIEW — RECORDED MEETING ACTIONS')
    );
    check(
      'an action represented by a task is shown with its task and basis',
      reviewTurn.answer.includes('Senda teikningar til Arkís') &&
        reviewTurn.answer.includes(`task ID: ${alpha.taskIds.represented}`) &&
        /the wording matches exactly/.test(reviewTurn.answer)
    );
    check(
      'a contained action is matched strongly',
      /the wording is contained in the task title/.test(reviewTurn.answer)
    );
    check(
      'an explicit stored task id in the minutes is matched as a stored reference',
      reviewTurn.answer.includes(`task ID: ${alpha.taskIds.referenced}`) &&
        /the item names this task id/.test(reviewTurn.answer)
    );
    check(
      'an action with no matching task is a CANDIDATE, not a missing task',
      reviewTurn.answer.includes('Tryggja brunahólfun í kjallara') &&
        /candidate, not proof that a task is missing/.test(reviewTurn.answer) &&
        !/\bmissing task\b/.test(reviewTurn.answer)
    );
    check(
      'the candidate names the real meeting id (source reference)',
      reviewTurn.answer.includes(`meeting ID: ${alpha.meetingId}`)
    );
    check(
      'the decision with no owner is counted as not-an-action, not an action',
      /1 recorded as a decision\/note rather than an assignment/.test(reviewTurn.answer)
    );
    check(
      'the unreadable meeting is an explicit UNKNOWN, never zero actions',
      /could not be read at all/.test(reviewTurn.answer) &&
        /UNKNOWN, not zero/.test(reviewTurn.answer)
    );
    check(
      'the legacy meeting record is disclosed as report-only',
      /legacy decisions\/actionItems shape/.test(reviewTurn.answer)
    );
    check(
      'the malformed saved item is disclosed, not silently dropped',
      /structurally unreadable/.test(reviewTurn.answer)
    );
    check(
      'NO Bravo data appears in the Alpha review',
      !reviewTurn.answer.includes(BRAVO_NAME) &&
        !reviewTurn.answer.includes(BRAVO_ONLY_TASK) &&
        !reviewTurn.answer.includes('Bravo design meeting')
    );
    check(
      'no model or provider request was made for the deterministic review',
      reviewTurn.newRequests.length === 0,
      `${reviewTurn.newRequests.length} request(s)`
    );

    const after = await snapshotCounts(driver, alpha.project.id);
    check(
      'the review changed no register row',
      JSON.stringify(before) === JSON.stringify(after),
      `${JSON.stringify(before)} → ${JSON.stringify(after)}`
    );

    const state1 = readDb();
    report.db = state1;
    const persisted = lastAssistantMessage(state1.conversations);
    check(
      'durable conversation metadata records the review mode',
      persisted?.metadata?.overviewMode === 'review' &&
        persisted?.metadata?.review === true &&
        persisted?.metadata?.readOnly === true,
      JSON.stringify(persisted?.metadata ?? null)
    );
    check(
      'durable metadata says no interpretation ran',
      persisted?.metadata?.aiInterpretation?.status === 'not_requested'
    );
    check(
      'the transient evidence packet was NOT persisted',
      !JSON.stringify(state1.conversations).includes('reviewAnalysis') &&
        !JSON.stringify(state1.conversations).includes('deterministic_facts')
    );
    check(
      'the review advanced the completed-review baseline',
      (() => {
        const parsed = JSON.parse(state1.bookmark ?? '{}');
        return Boolean(parsed?.projects?.[alpha.project.id]);
      })()
    );

    // ── An explicit AI request in Local is honest and stays local ───────────
    const aiTurn = await runTurn(
      driver,
      'Review Project Review Alpha with AI and identify unresolved actions.'
    );
    report.turns.push({ kind: 'review-local-ai', text: aiTurn.answer });
    check(
      'an AI request in Local shows the deterministic review and says no model ran',
      /PROJECT REVIEW — RECORDED MEETING ACTIONS/.test(aiTurn.answer) &&
        /Atlas is set to Local mode/.test(aiTurn.answer) &&
        !/UNVERIFIED MODEL READING/.test(aiTurn.answer)
    );
    check(
      'the Local AI request made no model request',
      aiTurn.newRequests.length === 0,
      `${aiTurn.newRequests.length} request(s)`
    );
    const state2 = readDb();
    const aiPersisted = lastAssistantMessage(state2.conversations);
    check(
      'the Local AI request records aiInterpretation = local_only',
      aiPersisted?.metadata?.aiInterpretation?.status === 'local_only'
    );

    // ── Existing status and briefing behaviour is unchanged ────────────────
    const statusTurn = await runTurn(driver, 'What is the status of the project Review Alpha?');
    report.turns.push({ kind: 'status', text: statusTurn.answer });
    check(
      'status mode is unchanged: facts, no review sections',
      /FACTS — from project records/.test(statusTurn.answer) &&
        !/PROJECT REVIEW — RECORDED MEETING ACTIONS/.test(statusTurn.answer)
    );
    check('status mode made no model request', statusTurn.newRequests.length === 0);

    const briefingTurn = await runTurn(driver, 'Give me a complete briefing on Review Alpha');
    report.turns.push({ kind: 'briefing', text: briefingTurn.answer });
    check(
      'briefing mode is unchanged: commitments, no review sections',
      /COMMITMENTS — RECORDED RESPONSIBILITIES/.test(briefingTurn.answer) &&
        !/PROJECT REVIEW — RECORDED MEETING ACTIONS/.test(briefingTurn.answer)
    );
    check('briefing mode made no model request', briefingTurn.newRequests.length === 0);

    const statusIs = await runTurn(driver, 'Hvað er staðan á verkefninu Review Alpha?');
    report.turns.push({ kind: 'status-is', text: statusIs.answer });
    check(
      'Icelandic status routing is unchanged',
      /STAÐREYNDIR — úr verkefnaskrám/.test(statusIs.answer) &&
        !/PROJECT REVIEW — RECORDED MEETING ACTIONS/.test(statusIs.answer)
    );

    const state3 = readDb();
    check(
      'no register row was created by any of the review turns',
      state3.counts.tasks === state1.counts.tasks &&
        state3.counts.meetingMinutes === state1.counts.meetingMinutes &&
        state3.counts.commitments === state1.counts.commitments
    );

    // The fake model server must have received nothing at all.
    report.providerRequests = await fakeRequests();
    check(
      'ZERO model requests across the whole native run',
      report.providerRequests.length === beforeRequests,
      `${report.providerRequests.length - beforeRequests} new request(s)`
    );

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const productionDiff = compareProductionSnapshot(productionBefore, productionAfter);
    check(
      'production data and profile are untouched',
      !productionDiff.dataChanged && !productionDiff.localChanged,
      JSON.stringify({ dataChanged: productionDiff.dataChanged, localChanged: productionDiff.localChanged })
    );
  } catch (error) {
    fatal = error;
    console.error('[review-acceptance] FATAL:', error);
  } finally {
    try {
      if (session) await session.stop();
    } catch (error) {
      console.error('[review-acceptance] session close failed:', error);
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
        '# ONE ATLAS Increment 1C — native project-review acceptance',
        '',
        `- App: \`${APP_EXE}\``,
        `- Isolated data root: \`${ROOT}\``,
        `- Isolated WebView2 profile: \`${WEBVIEW_PROFILE}\``,
        `- Fake model seam: \`${FAKE_BASE}\` (local)`,
        `- Started: ${report.startedAt}`,
        `- Finished: ${report.finishedAt}`,
        '',
        `## Result: ${report.failed === 0 && !report.fatal ? 'PASS' : 'FAIL'} (${passed}/${results.length})`,
        '',
        '| Check | Result | Detail |',
        '| --- | --- | --- |',
        ...results.map((r) => `| ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${String(r.detail ?? '').replace(/\|/g, '\\|')} |`),
        '',
        '## Limitations',
        '',
        ...report.limitations.map((line) => `- ${line}`),
        '',
      ].join('\n')
    );
    console.log(`\n[review-acceptance] ${passed}/${results.length} checks passed`);
    console.log(`[review-acceptance] evidence: ${EVIDENCE_DIR}`);
    if (report.failed > 0 || fatal) process.exitCode = 1;
  }
}

main();
