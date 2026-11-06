/**
 * ONE ATLAS — native acceptance for deterministic PROJECT BRIEFING and durable
 * decision evidence (2026-11-06 extension: decision notes, project isolation,
 * zero writes, process restart and a cleared/fresh conversation).
 *
 * Drives the REAL built release binary (unbundled, no installer) under:
 *   • a disposable `GUNNARS_DATA_DIR` (SQLite + library + logs),
 *   • a disposable `WEBVIEW2_USER_DATA_FOLDER`,
 *   • a deterministic fake model server on the local seam, so ANY provider /
 *     model request would be recorded and fail the zero-request checks.
 *
 * Seeds two synthetic projects through the app's own IPC commands, then types
 * REAL chat requests into the REAL WebView2 UI and asserts the deterministic
 * briefing. Nothing here mutates the production data root or profile.
 *
 * Run: node .e2e-tauri/one-atlas-briefing-acceptance.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const ROOT = join(os.tmpdir(), `gn_one_atlas_briefing_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-06-durable-project-intelligence');
const DAY = 86_400_000;
const NOW = Date.now();
const FAKE_PORT = 18000 + (process.pid % 1000);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const ALPHA_NAME = 'Briefing Alpha';
const DECOY_NAME = 'Briefing Decoy';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fakeModelBase: FAKE_BASE,
  alphaName: ALPHA_NAME,
  decoyName: DECOY_NAME,
  checks: results,
  turns: [],
  seeded: null,
  providerRequests: [],
  productionSnapshot: null,
  db: null,
  limitations: [
    'Synthetic local data only; no production project or mailbox was read.',
    'The briefing is deterministic and read-only; it does not fetch email bodies or sync Outlook.',
    'The fake local model server records any model request; zero requests is the acceptance condition.',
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
    console.error('[briefing-acceptance] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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

async function clearConversation(driver) {
  const trigger = await driver.wait(
    until.elementLocated(By.css('[data-testid="atlas-clear"]')),
    15000,
    'Clear Chat control missing'
  );
  await driver.executeScript('arguments[0].click()', trigger);
  await sleep(500);
  // Radix AlertDialog uses role="alertdialog". The page-level Clear trigger is
  // also a button named "Clear", so scope the confirm click to the dialog.
  const confirm = await driver.wait(
    until.elementLocated(
      By.xpath("//*[@role='alertdialog']//button[normalize-space(.)='Clear']")
    ),
    8000,
    'Clear Chat confirmation missing'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await sleep(1200);
  await waitFor(
    async () => (await driver.findElements(By.css('[role="alertdialog"]'))).length === 0,
    15000,
    'Clear Chat confirmation did not close'
  );
  await waitFor(
    async () => {
      try {
        const ta = await chatTextarea(driver);
        return (await ta.isDisplayed()) && (await ta.getAttribute('disabled')) === null;
      } catch {
        return false;
      }
    },
    30000,
    'chat input did not become ready after Clear'
  );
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
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'the turn did not start' });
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

async function appState(driver, key) {
  return invoke(driver, 'app_state_get', { key }).catch(() => null);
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

async function seedProject(
  driver,
  { name, taskPrefix, meetingTitle, commitmentTitle, communicationSubject }
) {
  const project = await invoke(driver, 'project_create', {
    data: { name, status: 'active' },
  });
  if (!project?.id) throw new Error(`project "${name}" was not created`);

  const openA = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${taskPrefix} — open design`,
      status: 'in-progress',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 4 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${taskPrefix} — open review`,
      status: 'todo',
      assignee: 'Björn Sveinsson',
      dueDate: NOW + 6 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${taskPrefix} — overdue survey`,
      status: 'todo',
      assignee: 'Gunnar Einarsson',
      dueDate: NOW - 3 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${taskPrefix} — completed foundation`,
      status: 'done',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW - 2 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${taskPrefix} — completed drawings`,
      status: 'done',
      assignee: 'Björn Sveinsson',
      dueDate: NOW - 1 * DAY,
    },
  });

  await invoke(driver, 'deliverable_create', {
    data: {
      projectId: project.id,
      code: 'BR-01',
      title: `${taskPrefix} — design package`,
      status: 'planned',
      plannedDue: NOW + 7 * DAY,
      phase: 'Hönnun',
    },
  });

  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: meetingTitle,
      data: {
        subtype: 'meeting_minutes',
        language: 'en',
        meetingTitle,
        date: iso(NOW - 5 * DAY),
        attendees: [{ id: 'att-1', name: 'Anna Jónsdóttir', present: true }],
        items: [
          {
            id: 'mi-1',
            itemNo: '1',
            text: 'Send the lift-pit clarification',
            actionBy: 'Anna Jónsdóttir',
            dateRequired: iso(NOW - 2 * DAY),
          },
        ],
      },
    },
  });

  const commitment = await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: project.id,
      kind: 'followup',
      title: commitmentTitle,
      detail: '',
      fireAt: NOW + 2 * DAY,
      conditionType: 'task_open',
      conditionTargetId: openA?.id ?? '',
      action: 'notify',
      commitmentKind: 'deferred',
      triggerKind: 'schedule',
    },
  });
  if (!commitment?.id) throw new Error(`commitment for "${name}" was not created`);

  const upserted = await invoke(driver, 'communication_upsert', {
    data: {
      provider: 'outlook',
      externalId: `briefing-${project.id}`,
      kind: 'email',
      subject: communicationSubject,
      bodyText: 'BODY MUST NOT BE RENDERED IN A BRIEFING',
      timestamp: NOW - 1 * DAY,
      senderName: 'Anna Jónsdóttir',
      senderEmail: 'anna@example.invalid',
    },
  });
  // A DECISION is a project NOTE in this application. The decision note carries
  // the documented title marker; the ordinary note deliberately does not, so the
  // briefing must count it and must not present it as a decision.
  const decisionNote = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `Ákvörðun: BREEAM Excellent — ${name}`,
      content: `Notast verður við BREEAM Excellent fyrir ${name}. Ákvarðanataka: Anna Jónsdóttir, 2026-11-01.`,
    },
  });
  const ordinaryNote = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `${name} — fundargerð 12. ágúst`,
      content: 'Almenn fundarnóta. Hún er ekki ákvörðun og á ekki að birtast sem slík.',
    },
  });
  if (!decisionNote?.id || !ordinaryNote?.id) {
    throw new Error(`notes for "${name}" were not created`);
  }

  if (!upserted?.record?.id) throw new Error(`communication for "${name}" was not created`);
  // Associate first, THEN store the analysis: changing the project re-arms an
  // existing conclusion (the truthful behaviour), so seeding both in one call
  // would leave the row honestly `pending`.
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
    taskIds: [openA?.id],
    commitmentId: commitment.id,
    communicationId: upserted.record.id,
    decisionNoteId: decisionNote.id,
    ordinaryNoteId: ordinaryNote.id,
  };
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
    notes: await count('note_list', { projectId }),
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
  const calls = await performanceSince(driver, start);
  return { answer, toolText, calls, newRequests, elapsedMs: Date.now() - start };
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
    /* no conversation table rows */
  }
  const bookmark = (() => {
    try {
      return db
        .prepare("SELECT value FROM app_state WHERE key = 'project_overview_review_state'")
        .get()?.value ?? null;
    } catch {
      return null;
    }
  })();
  const counts = {
    projects: count('projects'),
    tasks: count('tasks'),
    deliverables: count('project_deliverables'),
    meetingMinutes: count('meeting_minutes'),
    commitments: count('scheduled_intents'),
    communications: count('communications'),
    notes: count('notes'),
    conversations: count('ai_conversations'),
  };
  db.close();
  return { counts, conversations, bookmark };
}

async function openIsolatedSession() {
  const opened = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: ROOT,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
      GNN_LLAMA_BASE_URL: FAKE_BASE,
    },
    label: 'one-atlas-fresh-conversation',
    mountTimeoutMs: 90000,
  });
  await waitFor(
    async () =>
      await opened.driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app UI did not mount'
  );
  return opened;
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  report.productionSnapshot = { before: productionBefore };

  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  await fakeReady();

  let fatal = null;
  try {
    session = await openIsolatedSession();
    let driver = session.driver;

    const rootStatus = await invoke(driver, 'data_root_status');
    check(
      'isolated data root is the throwaway root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    await useLocalFake(driver);
    await openAtlas(driver);

    const alpha = await seedProject(driver, {
      name: ALPHA_NAME,
      taskPrefix: 'Briefing Alpha',
      meetingTitle: 'Briefing Alpha kickoff',
      commitmentTitle: 'Briefing Alpha — chase the lift-pit answer',
      communicationSubject: 'Briefing Alpha recorded correspondence',
    });
    const decoy = await seedProject(driver, {
      name: DECOY_NAME,
      taskPrefix: 'Briefing Decoy',
      meetingTitle: 'Briefing Decoy kickoff',
      commitmentTitle: 'Briefing Decoy — unrelated commitment',
      communicationSubject: 'Briefing Decoy recorded correspondence',
    });
    report.seeded = { alpha: alpha.project.id, decoy: decoy.project.id };
    check('two synthetic projects seeded', !!alpha.project.id && !!decoy.project.id);
    check('distinct project identities', alpha.project.id !== decoy.project.id);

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

    const beforeAlpha = await snapshotCounts(driver, alpha.project.id);
    const beforeDecoy = await snapshotCounts(driver, decoy.project.id);

    // ── 1. English briefing ────────────────────────────────────────────────
    const enText =
      'Give me a complete briefing on Briefing Alpha. What has happened recently, what is still open, what requires attention, and what should I do next?';
    const en = await runTurn(driver, enText);
    report.turns.push({ id: 'briefing-en', text: enText, ...en });
    check(
      'EN briefing: correct project identity',
      en.answer.includes(`Project: "${ALPHA_NAME}"`) && !en.answer.includes(DECOY_NAME),
      en.answer.slice(0, 240)
    );
    check(
      'EN briefing: correct open/completed/overdue counts',
      /Tasks: 5 tasks — 3 open, 2 done, 0 archived; 1 overdue, 0 blocked/.test(en.answer),
      en.answer.match(/Tasks:[^\n]*/)?.[0] ?? ''
    );
    check(
      'EN briefing: meeting minutes and outstanding action',
      en.answer.includes('Briefing Alpha kickoff') &&
        en.answer.includes('item 1') &&
        /do not track/.test(en.answer),
      en.answer.match(/DECISIONS[^\n]*\n(?:[^\n]*\n){0,6}/)?.[0] ?? ''
    );
    check(
      'EN briefing: project-scoped commitment with persisted status and no invented deadline',
      en.answer.includes('Briefing Alpha — chase the lift-pit answer') &&
        en.answer.includes('persisted status: pending') &&
        en.answer.includes('condition evaluated') &&
        en.answer.includes('not a due date'),
      en.answer.match(/COMMITMENTS[\s\S]*?(?=\n\n|$)/)?.[0]?.slice(0, 500) ?? ''
    );
    check(
      'EN briefing: recorded correspondence without body',
      en.answer.includes('Briefing Alpha recorded correspondence') &&
        en.answer.includes('interpretation stored') &&
        !en.answer.includes('BODY MUST NOT BE RENDERED'),
      en.answer.match(/RECENT CORRESPONDENCE[\s\S]*?(?=\n\n|$)/)?.[0]?.slice(0, 500) ?? ''
    );
    check(
      'EN briefing: recorded decision note is shown with its id and decider',
      en.answer.includes('RECORDED DECISIONS — PROJECT NOTES') &&
        en.answer.includes('Ákvörðun: BREEAM Excellent — Briefing Alpha') &&
        en.answer.includes('Anna Jónsdóttir') &&
        en.answer.includes(`[id:${alpha.decisionNoteId}]`) &&
        en.answer.includes('not a formal approval record'),
      en.answer.match(/RECORDED DECISIONS[\s\S]*?(?=\n\n|$)/)?.[0]?.slice(0, 700) ?? ''
    );
    check(
      'EN briefing: ordinary note is counted, never promoted to a decision',
      en.answer.includes('1 other project note(s) are recorded and are NOT presented as decisions') &&
        !en.answer.includes('Briefing Alpha — fundargerð 12. ágúst') &&
        !en.answer.includes('Almenn fundarnóta'),
      en.answer.match(/RECORDED DECISIONS[\s\S]*?(?=\n\n|$)/)?.[0]?.slice(0, 700) ?? ''
    );
    check(
      'EN briefing: honest mailbox freshness and coverage limitation',
      en.answer.includes('the read succeeded') &&
        en.answer.includes('does not prove complete coverage for this project'),
      en.answer.match(/Mailbox:[^\n]*/)?.[0] ?? ''
    );
    check(
      'EN briefing: deterministic priorities are labelled as suggestions',
      en.answer.includes('PRIORITIES — deterministic calculation') &&
        en.answer.includes('suggestions, not facts and not changes'),
      en.answer.match(/PRIORITIES[^\n]*/)?.[0] ?? ''
    );
    check('EN briefing: no Decoy data', !/Briefing Decoy|DECOY/.test(en.answer));
    check(
      'EN briefing: zero provider/model requests',
      en.newRequests.length === 0 && en.calls.length === 0,
      JSON.stringify({ fake: en.newRequests.map((r) => r.path), calls: en.calls })
    );
    check(
      'EN briefing: deterministic tool executed',
      /get_project_overview/.test(en.toolText),
      en.toolText.slice(0, 300)
    );

    // ── 2. Icelandic briefing ──────────────────────────────────────────────
    const isText = 'Gefðu mér heildstæða samantekt á verkefni Briefing Alpha';
    const is = await runTurn(driver, isText);
    report.turns.push({ id: 'briefing-is', text: isText, ...is });
    check(
      'IS briefing: correct project and required sections',
      is.answer.includes(`Verkefni: "${ALPHA_NAME}"`) &&
        is.answer.includes('SKULDBINDINGAR — SKRÁÐAR ÁBYRGÐIR') &&
        is.answer.includes('NÝLEG SAMSKIPTI — SKRÁÐAR STAÐREYNDIR') &&
        !is.answer.includes(DECOY_NAME),
      is.answer.slice(0, 260)
    );
    check(
      'IS briefing: project-scoped commitment and recorded correspondence',
      is.answer.includes('Briefing Alpha — chase the lift-pit answer') &&
        is.answer.includes('Briefing Alpha recorded correspondence')
    );
    check(
      'IS briefing: recorded decision section and note',
      is.answer.includes('SKRÁÐAR ÁKVARÐANIR — VERKEFNISNÓTUR') &&
        is.answer.includes('Ákvörðun: BREEAM Excellent — Briefing Alpha') &&
        !is.answer.includes('Briefing Decoy')
    );
    check(
      'IS briefing: zero provider/model requests',
      is.newRequests.length === 0 && is.calls.length === 0,
      JSON.stringify({ fake: is.newRequests.map((r) => r.path), calls: is.calls })
    );

    // ── 3. Existing status request remains compact ─────────────────────────
    const statusText = 'Hvað er staðan á verkefninu Briefing Alpha?';
    const status = await runTurn(driver, statusText);
    report.turns.push({ id: 'status-compact', text: statusText, ...status });
    check(
      'status request still returns the compact overview',
      status.answer.includes('STAÐREYNDIR — úr verkefnaskrám') &&
        !status.answer.includes('SKULDBINDINGAR — SKRÁÐAR ÁBYRGÐIR') &&
        !status.answer.includes('NÝLEG SAMSKIPTI — SKRÁÐAR STAÐREYNDIR'),
      status.answer.slice(0, 240)
    );
    check(
      'status request: zero provider/model requests',
      status.newRequests.length === 0 && status.calls.length === 0,
      JSON.stringify({ fake: status.newRequests.map((r) => r.path), calls: status.calls })
    );

    const bookmark = JSON.parse((await appState(driver, 'project_overview_review_state')) || '{}');
    check(
      'review bookmark advanced for the completed briefing',
      !!bookmark?.projects?.[alpha.project.id],
      JSON.stringify(bookmark?.projects?.[alpha.project.id] ?? null)
    );

    const afterAlpha = await snapshotCounts(driver, alpha.project.id);
    const afterDecoy = await snapshotCounts(driver, decoy.project.id);
    check(
      'alpha register counts unchanged by the briefing turns',
      JSON.stringify(beforeAlpha) === JSON.stringify(afterAlpha),
      JSON.stringify({ before: beforeAlpha, after: afterAlpha })
    );
    check(
      'decoy register counts unchanged by the alpha turns',
      JSON.stringify(beforeDecoy) === JSON.stringify(afterDecoy),
      JSON.stringify({ before: beforeDecoy, after: afterDecoy })
    );

    // ── 4. Unavailable source is visibly UNKNOWN, not empty ────────────────
    await invoke(driver, 'app_state_set', {
      key: 'communication_sync_state',
      value: JSON.stringify({
        lastInboxSyncAt: 0,
        lastCalendarSyncAt: 0,
        lastInboxScanned: 0,
        lastCalendarScanned: 0,
        inboxCatchUp: null,
        lastCatchUpIncomplete: { at: NOW - 60 * 60 * 1000, reason: 'Outlook is not running', batches: 1, fetched: 0 },
        lastInboxAttemptAt: NOW - 60 * 60 * 1000,
        lastInboxOk: false,
        lastInboxReason: 'Outlook is not running',
        lastCalendarAttemptAt: 0,
        lastCalendarOk: false,
        lastCalendarReason: '',
      }),
    });
    const failText = 'Give me a complete briefing on Briefing Decoy';
    const failed = await runTurn(driver, failText);
    report.turns.push({ id: 'briefing-mail-unavailable', text: failText, ...failed });
    check(
      'unavailable mailbox is reported as FAILED/UNKNOWN, not empty correspondence',
      failed.answer.includes('FAILED') &&
        failed.answer.includes('A failed read is not an empty mailbox') &&
        !failed.answer.includes('This is not a claim that nothing new exists'),
      failed.answer.match(/RECENT CORRESPONDENCE[\s\S]*?(?=\n\n|$)/)?.[0]?.slice(0, 700) ?? ''
    );
    check(
      'unavailable source: zero provider/model requests',
      failed.newRequests.length === 0 && failed.calls.length === 0,
      JSON.stringify({ fake: failed.newRequests.map((r) => r.path), calls: failed.calls })
    );
    const bookmarkAfterFailure = JSON.parse(
      (await appState(driver, 'project_overview_review_state')) || '{}'
    );
    check(
      'a briefing with unknown mailbox coverage does not advance the decoy baseline',
      !bookmarkAfterFailure?.projects?.[decoy.project.id],
      JSON.stringify(bookmarkAfterFailure?.projects?.[decoy.project.id] ?? null)
    );

    // ── 5. Restart, then a completely fresh conversation ───────────────────
    await session.stop();
    session = null;
    await sleep(1800);
    session = await openIsolatedSession();
    driver = session.driver;
    await openAtlas(driver);
    // Clear the restored transcript through the REAL control: this turn must be
    // answered from durable SQLite records, not from the creating conversation.
    await clearConversation(driver);

    const freshText =
      'Give me a complete briefing on Briefing Alpha: key decisions, unresolved items, risks and next actions.';
    const fresh = await runTurn(driver, freshText);
    report.turns.push({ id: 'briefing-after-restart', text: freshText, ...fresh });
    check(
      'restart + fresh turn: the recorded decision is still the durable evidence',
      fresh.answer.includes('RECORDED DECISIONS — PROJECT NOTES') &&
        fresh.answer.includes('Ákvörðun: BREEAM Excellent — Briefing Alpha') &&
        fresh.answer.includes(`[id:${alpha.decisionNoteId}]`) &&
        fresh.answer.includes('not a formal approval record') &&
        !fresh.answer.includes('Briefing Decoy'),
      fresh.answer.match(/RECORDED DECISIONS[\s\S]*?(?=\n\n|$)/)?.[0]?.slice(0, 700) ?? ''
    );
    check(
      'restart + fresh turn: unresolved work is still visible (task/RFI prompt)',
      /Tasks: 5 tasks — 3 open, 2 done, 0 archived; 1 overdue, 0 blocked/.test(fresh.answer) &&
        fresh.answer.includes('PRIORITIES — deterministic calculation'),
      fresh.answer.match(/Tasks:[^\n]*/)?.[0] ?? ''
    );
    check(
      'restart + fresh turn: zero provider/model requests',
      fresh.newRequests.length === 0 && fresh.calls.length === 0,
      JSON.stringify({ fake: fresh.newRequests.map((r) => r.path), calls: fresh.calls })
    );
    const afterRestartAlpha = await snapshotCounts(driver, alpha.project.id);
    check(
      'restart + fresh turn: no register or note write',
      JSON.stringify(afterRestartAlpha) === JSON.stringify(beforeAlpha),
      JSON.stringify({ before: beforeAlpha, after: afterRestartAlpha })
    );

    // The durable-clear transcript now holds the fresh briefing. Run the
    // compact status request here too, so the post-mortem can prove it
    // persisted in the SAME fresh conversation.
    const freshStatusText = 'Hvað er staðan á verkefninu Briefing Alpha?';
    const freshStatus = await runTurn(driver, freshStatusText);
    report.turns.push({ id: 'status-after-restart', text: freshStatusText, ...freshStatus });
    check(
      'restart + fresh turn: compact status remains status mode',
      freshStatus.answer.includes('STAÐREYNDIR — úr verkefnaskrám') &&
        !freshStatus.answer.includes('SKULDBINDINGAR — SKRÁÐAR ÁBYRGÐIR') &&
        !freshStatus.answer.includes('NÝLEG SAMSKIPTI — SKRÁÐAR STAÐREYNDIR'),
      freshStatus.answer.slice(0, 240)
    );
    check(
      'restart + fresh turn: status request made zero provider/model requests',
      freshStatus.newRequests.length === 0 && freshStatus.calls.length === 0,
      JSON.stringify({ fake: freshStatus.newRequests.map((r) => r.path), calls: freshStatus.calls })
    );

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    check(
      'production data root and profile untouched',
      !compareProductionSnapshot(productionBefore, productionAfter).changed,
      JSON.stringify(compareProductionSnapshot(productionBefore, productionAfter))
    );
  } catch (error) {
    fatal = error;
    console.error(`[briefing-acceptance] FATAL: ${error?.stack ?? error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    try {
      if (fakeServer) fakeServer.kill();
    } catch {
      /* best effort */
    }
    await sleep(1200);
    try {
      report.db = readDb();
    } catch (error) {
      report.dbError = String(error);
    }
  }

  // ── Durable conversation / metadata (database is now quiescent) ──────────
  try {
    const conversations = report.db?.conversations ?? [];
    const answerAfter = (needle) => {
      for (const conversation of conversations) {
        const messages = conversation.messages;
        for (let i = 0; i < messages.length; i += 1) {
          const user = messages[i];
          if (user?.role !== 'user' || typeof user.content !== 'string') continue;
          if (!user.content.includes(needle)) continue;
          const assistant = messages
            .slice(i + 1)
            .find((message) => message?.role === 'assistant');
          if (assistant) return assistant;
        }
      }
      return null;
    };
    const briefingAnswer = answerAfter('Give me a complete briefing on Briefing Alpha');
    const statusAnswer = answerAfter('Hvað er staðan á verkefninu Briefing Alpha?');
    check('briefing assistant answer persisted durably', !!briefingAnswer);
    check(
      'persisted briefing metadata is app-owned and deterministic',
      briefingAnswer?.metadata?.deterministic === true &&
        briefingAnswer?.metadata?.projectOverview === true &&
        briefingAnswer?.metadata?.overviewMode === 'briefing' &&
        briefingAnswer?.metadata?.briefing === true &&
        briefingAnswer?.metadata?.projectId === report.seeded?.alpha,
      JSON.stringify({
        deterministic: briefingAnswer?.metadata?.deterministic,
        projectOverview: briefingAnswer?.metadata?.projectOverview,
        overviewMode: briefingAnswer?.metadata?.overviewMode,
        briefing: briefingAnswer?.metadata?.briefing,
        projectId: briefingAnswer?.metadata?.projectId,
      })
    );
    check('compact status answer persisted', !!statusAnswer);
    check(
      'persisted status metadata is status mode',
      statusAnswer?.metadata?.overviewMode === 'status' &&
        statusAnswer?.metadata?.briefing === undefined,
      JSON.stringify(statusAnswer?.metadata ?? null)
    );
    const bookmarkFinal = (() => {
      try {
        return JSON.parse(report.db?.bookmark ?? '{}');
      } catch {
        return {};
      }
    })();
    check(
      'final bookmark contains the alpha briefing review mark',
      !!bookmarkFinal?.projects?.[report.seeded?.alpha]
    );
    report.bookmarkFinal = report.db?.bookmark ?? null;
  } catch (error) {
    check('durable conversation inspection', false, String(error));
  }

  report.finishedAt = new Date().toISOString();
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(join(EVIDENCE_DIR, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    `\n[briefing-acceptance] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`
  );
  console.log(`[briefing-acceptance] evidence: ${join(EVIDENCE_DIR, 'report.json')}`);
  if (report.verdict !== 'PASS') process.exit(1);
}

await main();
