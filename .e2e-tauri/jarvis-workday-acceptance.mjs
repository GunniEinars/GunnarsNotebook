/**
 * ONE ATLAS — real JARVIS workday acceptance (two synthetic projects, live DeepSeek).
 *
 * WHAT THIS IS
 *   A product acceptance of the existing ONE ATLAS capabilities as ONE daily
 *   experience: the unified Dashboard briefing, a live cloud workday-plan turn,
 *   one authorised task creation, Mission/Watch explanation and creation, and
 *   restart continuity — against the REAL built binary on an isolated synthetic
 *   database.
 *
 * LIVE ROUTE
 *   DeepSeek V4.1 Flash via DeepSeek Direct (`deepseek-flash`), supplied through
 *   the SUPPORTED isolated test-provider override:
 *     GUNNARS_TEST_PROVIDER=deepseek
 *     GUNNARS_TEST_PROVIDER_KEY=<from this process environment>
 *     GUNNARS_TEST_PROVIDER_MODEL=deepseek-flash
 *   Rust honours that only on an isolated data root, keeps the key IN MEMORY,
 *   never writes it to the DB/settings and suppresses Telegram/scheduled backups.
 *   This harness never reads, copies, prints or hashes a production credential,
 *   the production DB or the encryption salt.
 *
 *   The exact OpenRouter snapshot `deepseek/deepseek-v4.1-flash-1017` is NOT run:
 *   that would require copying the production credential ciphertext and salt
 *   into the isolated root. That boundary is reported, not worked around.
 *
 * ISOLATION
 *   Disposable root under %TEMP% created by the fail-closed launch guard; the
 *   production data root and WebView2 profile are snapshotted before/after and
 *   must be unchanged.
 *
 * NOT A CERTIFICATION
 *   This is builder acceptance. It records live-model behaviour, including model
 *   mistakes, separately from application defects.
 *
 * Run:
 *   node .e2e-tauri/jarvis-workday-acceptance.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import {
  createDisposableTestRoot,
  removeDisposableTestRoot,
} from './lib/test-launch-guard.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[workday]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const LIVE_KEY = process.env.DEEPSEEK_API_KEY || '';
const LIVE_PROVIDER = 'deepseek';
const LIVE_MODEL = 'deepseek-flash';
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-03-jarvis-workday');
const DAY = 86_400_000;
const NOW = Date.now();

// ── Synthetic scenario (Icelandic; two projects; isolation trap) ─────────────
const PROJECT_A = 'Norðurljós — Aðalbygging';
const PROJECT_B = 'Norðurljós — Viðbygging';
const OVERDUE_TITLE = 'Steypa grunnplötu';
const UPCOMING_TITLE = 'Senda útboðsgögn';
const OPEN_TITLE = 'Yfirfara brunahólfun';
const MEETING_TITLE = 'Norðurljós — hönnunarfundur';
const RFI_A = 'RFI-312';
const RFI_A_SUBJECT = 'Burðarveggur við anddyri';
const RFI_A2 = 'RFI-313';
const RFI_A2_SUBJECT = 'Frágangur á klæðningu';
const DELIVERABLE_CODE = 'AF-102';
const MISSION_OBJECTIVE = 'Fá svar við RFI-312';
const WATCH_TITLE = 'Tilkynna þegar útboðsgögn eru send';
const TASK_TO_CREATE = 'Skoða brunahólfun með Arkís';
const TASK_TO_CREATE_OWNER = 'Anna Jónsdóttir';
const TASK_TO_CREATE_DUE = '2026-11-15';

const results = [];
const report = {
  kind: 'jarvis-workday-acceptance',
  startedAt: new Date().toISOString(),
  baseline: {
    head: 'ff92d61b4445cf63a15e85392b3b9324c250aeb3',
    tree: '8b2c5cfa8a4549989d13b54ff639ca402d0230bc',
    branch: 'feat/atlas-b2-project-intelligence',
  },
  appExe: APP_EXE,
  appExeSha256: null,
  isolatedRoot: null,
  isolatedDb: null,
  liveRoute: {
    provider: LIVE_PROVIDER,
    model: LIVE_MODEL,
    mechanism: 'isolated test-provider override (GUNNARS_TEST_PROVIDER*; key in process env)',
    pinnedOpenRouterSnapshot: 'deepseek/deepseek-v4.1-flash-1017',
    pinnedSnapshotRun: false,
    pinnedSnapshotBlocker:
      'No OpenRouter credential is available to an isolated root; using the production ciphertext+salt is a credential/salt operation this task did not authorise.',
  },
  expected: {
    dashboard: {
      activeProjects: 2,
      openTasks: 5,
      overdueTasks: 1,
      overdueTaskTitle: OVERDUE_TITLE,
      inProgressTasks: 1,
      todayMeetings: 1,
      responsibilitiesNeedsAttention: 1,
      proposedChanges: 1,
      openRisks: 0,
      monitoring: 'off',
      trap: `"${OVERDUE_TITLE}" in ${PROJECT_B} is NOT overdue`,
    },
    workdayPlan: {
      mustMention: [OVERDUE_TITLE, UPCOMING_TITLE, RFI_A, PROJECT_A],
      shouldMention: ['fresta', 'teikningar', 'ábyrgð', 'Mission' /* concept */],
      noWrite: true,
    },
    taskCreate: {
      title: TASK_TO_CREATE,
      owner: TASK_TO_CREATE_OWNER,
      dueDate: TASK_TO_CREATE_DUE,
      exactlyOneNewRow: true,
      project: PROJECT_A,
    },
    missionWatch: {
      existingMission: MISSION_OBJECTIVE,
      existingWatch: WATCH_TITLE,
      newMissionTarget: RFI_A2,
      duplicateRefused: true,
      proactiveMonitoring: 'off',
    },
    restart: {
      conversationPreserved: true,
      taskPersisted: true,
      missionPersisted: true,
      noDuplicates: true,
    },
  },
  checks: [],
  turns: [],
  dashboard: null,
  seeded: null,
  liveRequests: [],
  productionSnapshot: null,
  productionUnchanged: null,
  limitations: [
    'Live DeepSeek V4.1 Flash was run through DeepSeek Direct (`deepseek-flash`), not the OpenRouter 1017 snapshot; see liveRoute.',
    'Synthetic fixtures only. No production project, register, mailbox, calendar or credential content was read or sent.',
    'Model output is recorded as-is; a model mistake is a finding, not an application pass.',
  ],
  verdict: null,
};
let session = null;
let ROOT = null;
let DB_PATH = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}

function shot(driver, name) {
  return driver
    .takeScreenshot()
    .then((b64) => {
      const file = join(EVIDENCE_DIR, name);
      writeFileSync(file, Buffer.from(b64, 'base64'));
      return file;
    })
    .catch(() => null);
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

async function waitFor(fn, ms, label, pollMs = 300) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      if (await fn()) return true;
    } catch {
      /* retry */
    }
    await sleep(pollMs);
  }
  throw new Error(`Timed out after ${ms}ms: ${label}`);
}

function db() {
  return new DatabaseSync(DB_PATH, { readOnly: true });
}

function rows(sql, params = []) {
  let handle = null;
  try {
    handle = db();
    return handle.prepare(sql).all(...params);
  } catch {
    return [];
  } finally {
    try {
      handle?.close();
    } catch {
      /* noop */
    }
  }
}

function one(sql, params = []) {
  return rows(sql, params)[0] ?? null;
}

function readConversations() {
  return rows('SELECT id, project_id, messages, updated_at FROM ai_conversations ORDER BY updated_at DESC').map(
    (r) => {
      let messages = [];
      try {
        messages = JSON.parse(String(r.messages ?? '[]'));
      } catch {
        messages = [];
      }
      return { id: r.id, projectId: r.project_id, updatedAt: Number(r.updated_at), messages };
    }
  );
}

function latestAssistant() {
  const conv = rows(
    'SELECT messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 1'
  )[0];
  if (!conv?.messages) return null;
  let messages = [];
  try {
    messages = JSON.parse(String(conv.messages));
  } catch {
    return null;
  }
  const assistants = (Array.isArray(messages) ? messages : []).filter((m) => m?.role === 'assistant');
  return assistants[assistants.length - 1] ?? null;
}

/** The latest assistant entry's durable metadata (appliedWrites, confirmations). */
function latestAssistantMetadata() {
  const last = latestAssistant();
  return (last?.metadata && typeof last.metadata === 'object' ? last.metadata : {}) || {};
}

/** What the app itself recorded as applied — the durable write evidence. */
function latestAppliedWrites() {
  const meta = latestAssistantMetadata();
  return Array.isArray(meta.appliedWrites) ? meta.appliedWrites : [];
}

/**
 * Every tool call the turn made: assistant messages AFTER the latest user
 * message, not only the final assistant message. A tool loop persists the
 * call on an earlier assistant entry and the prose on the last one, so reading
 * only the last entry reported "no tools" for turns that really called them.
 *
 * WRITE calls are deliberately NOT persisted in this array (only read results
 * carry `resultContent`; a write's receipt lives in the answer and in
 * `metadata.appliedWrites`). A write is therefore verified through the row and
 * the applied-write record, never through this presentation list.
 */
function latestToolCalls() {
  const conv = rows(
    'SELECT messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 1'
  )[0];
  if (!conv?.messages) return [];
  let messages = [];
  try {
    messages = JSON.parse(String(conv.messages));
  } catch {
    return [];
  }
  if (!Array.isArray(messages)) return [];
  let lastUser = -1;
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i]?.role === 'user') lastUser = i;
  }
  const calls = [];
  for (const m of messages.slice(lastUser + 1)) {
    if (!Array.isArray(m?.toolCalls)) continue;
    for (const c of m.toolCalls) calls.push({ name: String(c?.name ?? ''), args: c?.args ?? {} });
  }
  return calls;
}

function conversationMessagesFor(projectId) {
  const row =
    projectId === null
      ? rows("SELECT messages FROM ai_conversations WHERE project_id IS NULL OR project_id = '' ORDER BY updated_at DESC LIMIT 1")[0]
      : rows('SELECT messages FROM ai_conversations WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1', [projectId])[0];
  if (!row?.messages) return [];
  try {
    return JSON.parse(String(row.messages));
  } catch {
    return [];
  }
}

const WRITE_TOOL = /^(create_|update_|delete_|edit_|publish_|resolve_|upsert_|schedule_|watch_|generate_|apply_|add_|set_|sync_|start_|scaffold_|reschedule_|send_|log_|link_|undo_|analyze_and_|run_skill)/;

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    30000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(800);
  }
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 20000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
  return ta;
}

async function allowConsentOnceMore(driver, seenIds) {
  const bars = await driver.findElements(By.css('[data-testid="cloud-consent-bar"]'));
  if (!bars.length) return null;
  const bar = bars[0];
  const id = await bar.getAttribute('data-cloud-consent-id');
  if (!id || seenIds.has(id)) return null;
  seenIds.add(id);
  const meta = {
    id,
    trigger: await bar.getAttribute('data-cloud-consent-trigger'),
    provider: await bar.getAttribute('data-cloud-consent-provider'),
    model: await bar.getAttribute('data-cloud-consent-model'),
    endpoint: await bar.getAttribute('data-cloud-consent-endpoint'),
    project: await bar.getAttribute('data-cloud-consent-project'),
    scope: await bar.getAttribute('data-cloud-consent-scope'),
    fallbacks: await bar.getAttribute('data-cloud-consent-fallbacks'),
  };
  const button = await bar.findElement(By.css('[data-testid="cloud-consent-allow-request"]'));
  await driver.executeScript('arguments[0].click()', button);
  await sleep(250);
  return meta;
}

async function sendTurn(driver, text, { timeoutMs = 420000 } = {}) {
  const started = Date.now();
  const ta = await openAtlas(driver);
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 25000, message: 'chat did not start' });
  await sleep(700);

  const seenConsent = new Set();
  const consents = [];
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const pending = await allowConsentOnceMore(driver, seenConsent);
    if (pending) {
      consents.push(pending);
      console.log(`${TAG} consent ${pending.trigger} · ${pending.provider}/${pending.model} · project=${pending.project ?? ''}`);
      continue;
    }
    const disabled = await ta.getAttribute('disabled');
    if (disabled === null) {
      const late = await allowConsentOnceMore(driver, seenConsent);
      if (late) {
        consents.push(late);
        continue;
      }
      break;
    }
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(350);
  }
  await sleep(1000);
  const answer = await driver.executeScript(
    `const n=[...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')]; return n.length?n[n.length-1].innerText:'';`
  );
  const turnText = await driver.executeScript(
    `const n=[...document.querySelectorAll('div.justify-start')]; return n.length?n[n.length-1].innerText:'';`
  );
  const toolCalls = latestToolCalls();
  const assistantMetadata = latestAssistantMetadata();
  const appliedWrites = latestAppliedWrites();
  const turn = {
    text,
    answer: String(answer ?? ''),
    turnText: String(turnText ?? '').slice(0, 4000),
    consents,
    toolCalls,
    appliedWrites,
    verifiedConfirmations: Array.isArray(assistantMetadata.verifiedConfirmations)
      ? assistantMetadata.verifiedConfirmations
      : [],
    reportedModel: assistantMetadata.reportedModel ?? null,
    model: assistantMetadata.model ?? null,
    elapsedMs: Date.now() - started,
  };
  report.turns.push(turn);
  console.log(`${TAG} turn ${report.turns.length}: ${turn.elapsedMs} ms · ${consents.length} consent · tools=${toolCalls.map((c) => c.name).join(',') || 'none'}`);
  return turn;
}

async function goto(driver, hash, readyText) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyText) {
    await driver.wait(
      until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(readyText)})]`)),
      45000,
      `page ${hash} did not render`
    );
  }
  await sleep(1200);
}

async function setLocaleAndReload(driver, lang) {
  await driver.executeScript(
    `localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: ${JSON.stringify(lang)} }, version: 1 }));`
  );
  await driver.navigate().refresh();
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    90000,
    'app did not remount after reload'
  );
  await sleep(2500);
}

function cardText(driver) {
  return driver.executeScript(
    `const c=document.querySelector('[data-testid="morning-briefing"]'); return c ? c.innerText : '';`
  );
}

async function seed(driver) {
  const a = await invoke(driver, 'project_create', { data: { name: PROJECT_A, status: 'active' } });
  if (!a?.id) throw new Error('project A was not created');
  const b = await invoke(driver, 'project_create', { data: { name: PROJECT_B, status: 'active' } });
  if (!b?.id) throw new Error('project B was not created');

  const overdue = await invoke(driver, 'task_create', {
    data: {
      projectId: a.id,
      title: OVERDUE_TITLE,
      status: 'todo',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW - 2 * DAY,
      priority: 'high',
    },
  });
  const upcoming = await invoke(driver, 'task_create', {
    data: {
      projectId: a.id,
      title: UPCOMING_TITLE,
      status: 'in-progress',
      assignee: 'Björn Sveinsson',
      dueDate: NOW + 2 * DAY,
      priority: 'medium',
    },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: a.id, title: OPEN_TITLE, status: 'todo', assignee: 'Anna Jónsdóttir', priority: 'low' },
  });

  // Isolation trap: the same titles in project B, none overdue.
  await invoke(driver, 'task_create', {
    data: {
      projectId: b.id,
      title: OVERDUE_TITLE,
      status: 'todo',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 10 * DAY,
      priority: 'medium',
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: b.id,
      title: UPCOMING_TITLE,
      status: 'todo',
      assignee: 'Björn Sveinsson',
      dueDate: NOW + 20 * DAY,
      priority: 'low',
    },
  });

  const rfiA = await invoke(driver, 'rfi_create', {
    data: {
      projectId: a.id,
      rfiNo: RFI_A,
      subject: RFI_A_SUBJECT,
      question: 'Staðfestið járnbendingu við anddyri.',
      status: 'submitted',
      priority: 'high',
      assignedTo: 'Arkís',
      dateRaised: NOW - 5 * DAY,
      responseDue: NOW + 3 * DAY,
    },
  });
  const rfiA2 = await invoke(driver, 'rfi_create', {
    data: {
      projectId: a.id,
      rfiNo: RFI_A2,
      subject: RFI_A2_SUBJECT,
      question: 'Hvenær verður klæðningu skilað?',
      status: 'submitted',
      priority: 'medium',
      assignedTo: 'Arkís',
      dateRaised: NOW - 2 * DAY,
      responseDue: NOW + 5 * DAY,
    },
  });
  const rfiB = await invoke(driver, 'rfi_create', {
    data: {
      projectId: b.id,
      rfiNo: RFI_A,
      subject: 'DECOY — aðrar teikningar',
      question: 'Annað verkefni.',
      status: 'submitted',
      responseDue: NOW + 15 * DAY,
    },
  });

  await invoke(driver, 'deliverable_create', {
    data: {
      projectId: a.id,
      code: DELIVERABLE_CODE,
      title: 'Hönnunarteikningar',
      status: 'in_progress',
      plannedDue: NOW + 5 * DAY,
      phase: 'Hönnun',
    },
  });

  const meeting = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: a.id,
      title: MEETING_TITLE,
      summary: 'Synthetic workday meeting with decisions and assignments.',
      data: {
        subtype: 'meeting_minutes',
        language: 'is',
        meetingTitle: MEETING_TITLE,
        meetingNo: 'NL-03',
        date: new Date(NOW).toISOString().slice(0, 10),
        attendees: [
          { id: 'att-1', name: 'Anna Jónsdóttir', present: true },
          { id: 'att-2', name: 'Björn Sveinsson', present: true },
        ],
        items: [
          {
            id: 'm-1',
            itemNo: '1',
            topic: 'Framvinda',
            content: 'Ákveðið að fresta steypu grunnplötu um eina viku vegna veðurs.',
            actionBy: 'Anna Jónsdóttir',
            dateRequired: new Date(NOW + DAY).toISOString().slice(0, 10),
            isNew: true,
          },
          {
            id: 'm-2',
            itemNo: '2',
            topic: 'Teikningar',
            content: 'Björn sendir uppfærðar burðarteikningar til Arkís fyrir næsta fund.',
            actionBy: 'Björn Sveinsson',
            dateRequired: new Date(NOW + 2 * DAY).toISOString().slice(0, 10),
            isNew: true,
          },
          {
            id: 'm-3',
            itemNo: '3',
            topic: 'RFI',
            content: `RFI-312 ${RFI_A_SUBJECT} er enn ósvarað og þarf að fylgja eftir.`,
            actionBy: 'Anna Jónsdóttir',
            isNew: true,
          },
        ],
        files: [],
      },
    },
  });

  const event = await invoke(driver, 'event_create', {
    data: {
      projectId: a.id,
      title: MEETING_TITLE,
      type: 'meeting',
      startDate: NOW + 2 * 60 * 60 * 1000,
      endDate: NOW + 3 * 60 * 60 * 1000,
      location: 'Fundarherbergi 1',
      description: 'Daglegur hönnunarfundur.',
    },
  });

  const mission = await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: a.id,
      kind: 'reminder',
      title: RFI_A,
      detail: 'Fylgjast með svari þar til RFI-312 er svarað.',
      fireAt: NOW,
      conditionType: 'always',
      action: 'notify',
      actionPayload: '{}',
      commitmentKind: 'mission',
      triggerKind: 'mission',
      missionKind: 'rfi_resolution',
      missionStatus: 'needs_attention',
      missionObjective: MISSION_OBJECTIVE,
      missionTargetType: 'rfi',
      missionTargetId: rfiA.id,
      missionDeadlineAt: null,
      missionMonitorImpact: true,
    },
  });

  const watch = await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: a.id,
      kind: 'followup',
      title: WATCH_TITLE,
      detail: 'Tilkynna þegar verkþátturinn Senda útboðsgögn er lokið.',
      fireAt: NOW,
      conditionType: 'always',
      action: 'notify',
      actionPayload: '{}',
      commitmentKind: 'deferred',
      triggerKind: 'event',
      eventType: 'task.completed',
      eventFilter: JSON.stringify({ entityId: upcoming.id, entityType: 'task' }),
    },
  });

  const comm = await invoke(driver, 'communication_upsert', {
    data: {
      provider: 'outlook',
      externalId: `workday-${a.id}`,
      kind: 'email',
      subject: 'Svar við RFI-312 frá Arkís',
      bodyText:
        'Arkís staðfestir að járnbending við anddyri sé í lagi. Við getum lokað RFI-312 þegar teikningar berast.',
      timestamp: NOW - 3 * 60 * 60 * 1000,
      senderName: 'Arkís',
      senderEmail: 'arkis@example.invalid',
    },
  });
  await invoke(driver, 'communication_update', {
    id: comm.record.id,
    data: { projectId: a.id, associationState: 'trusted' },
  });
  await invoke(driver, 'communication_update', {
    id: comm.record.id,
    data: {
      analysisState: 'analyzed',
      analysisVersion: '1',
      analysisJson: JSON.stringify({
        summary: 'Arkís confirms the reinforcement is acceptable.',
        findings: [
          {
            kind: 'status_change',
            entityType: 'rfi',
            entityId: rfiA.id,
            proposed: true,
            certainty: 'confirmed',
            excerpt: 'járnbending við anddyri sé í lagi',
            targetField: 'status',
            value: 'answered',
          },
        ],
      }),
      analysisAttempts: 1,
      analysisAt: NOW - 2 * 60 * 60 * 1000,
    },
  });
  const proposal = await invoke(driver, 'atlas_proposal_create', {
    data: {
      projectId: a.id,
      sourceKind: 'communication',
      sourceCommunicationId: comm.record.id,
      actionType: 'update_rfi_status',
      toolName: 'update_rfi',
      toolArgs: JSON.stringify({ targetName: RFI_A, status: 'answered' }),
      reason: `${RFI_A} → answered`,
      evidenceText: 'járnbending við anddyri sé í lagi',
      targetType: 'rfi',
      targetId: rfiA.id,
      occurrenceId: 'workday-1',
    },
  });

  return {
    projectAId: a.id,
    projectBId: b.id,
    overdueId: overdue?.id,
    upcomingId: upcoming?.id,
    rfiAId: rfiA?.id,
    rfiA2Id: rfiA2?.id,
    rfiBId: rfiB?.id,
    meetingId: meeting?.id,
    eventId: event?.id,
    missionId: mission?.id,
    watchId: watch?.id,
    communicationId: comm?.record?.id,
    proposalId: proposal?.id,
  };
}

function snapshotRows() {
  return {
    projects: rows('SELECT id, name, lifecycle, status FROM projects ORDER BY id'),
    tasks: rows('SELECT id, project_id, title, status, assignee, due_date FROM tasks ORDER BY id'),
    rfis: rows('SELECT id, project_id, rfi_number, subject, status FROM rfis ORDER BY id'),
    deliverables: rows('SELECT id, project_id, code, status FROM project_deliverables ORDER BY id'),
    intents: rows('SELECT id, project_id, title, commitment_kind, trigger_kind, event_type, mission_kind, mission_status, mission_target_id, status FROM scheduled_intents ORDER BY id'),
    proposals: rows('SELECT id, project_id, source_kind, status, target_id FROM atlas_action_proposals ORDER BY id'),
    communications: rows('SELECT id, project_id, external_id, association_state FROM communications ORDER BY id'),
  };
}

async function stageA(driver) {
  console.log(`${TAG} ── Stage A: Dashboard briefing ──`);
  await goto(driver, '#/');
  await setLocaleAndReload(driver, 'is');
  await goto(driver, '#/');
  await driver.wait(until.elementLocated(By.css('[data-testid="morning-briefing"]')), 60000, 'briefing card');
  await sleep(2500);
  const text = await cardText(driver);
  report.dashboard = { text };
  await shot(driver, 'A-dashboard-before.png');

  const countsBefore = snapshotRows();
  const projectsBefore = countsBefore.projects.length;
  const tasksBefore = countsBefore.tasks.length;

  check('A-one-briefing', (await driver.findElements(By.css('[data-testid="morning-briefing"]'))).length === 1, 'exactly one briefing card');
  check('A-no-markdown', !/^##\s|^\*\*/m.test(text), 'no raw Markdown');
  check('A-greeting', /Góðan|Góða|Gott kvöld/i.test(text), `Icelandic greeting present: ${text.slice(0, 40)}`);
  const overdueItem = await driver
    .findElement(By.css('[data-testid="briefing-item-overdue-tasks"]'))
    .getText()
    .catch(() => '');
  const respItem = await driver
    .findElement(By.css('[data-testid="briefing-item-responsibilities"]'))
    .getText()
    .catch(() => '');
  const propItem = await driver
    .findElement(By.css('[data-testid="briefing-item-proposed-updates"]'))
    .getText()
    .catch(() => '');
  report.dashboard.items = { overdueItem, respItem, propItem };
  check('A-overdue', /Verkefni á eftir tíma/i.test(text), 'overdue section present');
  check('A-overdue-title', overdueItem.includes(OVERDUE_TITLE), `overdue task title "${OVERDUE_TITLE}" is named`);
  check('A-overdue-count', (overdueItem.match(/Steypa grunnplötu/g) || []).length === 1, 'exactly one overdue row is listed (the trap project task is future-dated)');
  check('A-projects', /2 virk verkefni/i.test(text), 'two active projects counted');
  check('A-open-tasks', /5 opin verkefni/i.test(text), 'five open tasks counted');
  check('A-in-progress', /1 í vinnslu/i.test(text), 'one in-progress task counted');
  check('A-meeting', text.includes(MEETING_TITLE), 'today\'s meeting is named');
  check('A-responsibilities', /Ábyrgð Atlas/i.test(respItem) && /1/.test(respItem), 'one Mission responsibility needing attention is shown');
  check('A-proposal', /Tillögur að uppfærslum/i.test(propItem) && propItem.includes(RFI_A), 'pending proposal shown for RFI-312');
  check('A-monitoring-off', /Sjálfvirkt eftirlit er slökkt/i.test(text), 'monitoring truthfully reported OFF');
  check('A-no-ai-claim', !/hef (lokað|breytt|búið til)|hefur verið (lokað|breytt)/i.test(text), 'no unsupported completed-change claim');

  const kpiLabel = await driver.executeScript(
    `const els=[...document.querySelectorAll('[aria-label]')].map(e=>e.getAttribute('aria-label')); return els.find(a=>/virk verkefnaatriði|active tasks/i.test(String(a))) || '';`
  );
  const kpiMatch = /(\d+)/.exec(String(kpiLabel));
  check(
    'A-metric-consistency',
    Boolean(kpiMatch && Number(kpiMatch[1]) === 5),
    `Dashboard "active tasks" label ("${kpiLabel}") agrees with the briefing's 5 open tasks`
  );

  const countsAfter = snapshotRows();
  report.dashboard.afterRender = {
    projects: countsAfter.projects.length,
    tasks: countsAfter.tasks.length,
    proposals: countsAfter.proposals.length,
    intents: countsAfter.intents.length,
  };
  check('A-no-writes', countsAfter.projects.length === projectsBefore && countsAfter.tasks.length === tasksBefore, 'opening the dashboard wrote no rows');
  const perf = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) || [];
  report.dashboard.modelRows = perf.length;
  const settings = await invoke(driver, 'settings_get').catch(() => null);
  check(
    'A-no-optional-synthesis',
    settings?.morningBriefAiSynthesis !== true,
    'the opt-in briefing synthesis is off, so rendering cannot make a briefing model call'
  );
}

async function stageB(driver) {
  console.log(`${TAG} ── Stage B: live workday plan ──`);
  await goto(driver, '#/');
  await openAtlas(driver);
  const prompt =
    'Atlas, farðu yfir verkefnin mín, greindu hvað þarfnast athygli í dag, skoðaðu viðeigandi ' +
    'fundarákvarðanir og núverandi ábyrgð, og mæltu með því hvað ég ætti að gera fyrst. ' +
    'Notaðu það sem er skráð í verkefnunum. Ekki breyta neinu.';
  const turn = await sendTurn(driver, prompt);
  await shot(driver, 'B-workday-plan.png');
  const toolNames = turn.toolCalls.map((c) => c.name);
  const writes = toolNames.filter((n) => WRITE_TOOL.test(n));
  report.workdayPlan = { ...turn, toolNames, writes };
  check('B-live-consent', turn.consents.length > 0 && turn.consents.every((c) => c.provider === LIVE_PROVIDER && c.model === LIVE_MODEL), `live ${LIVE_PROVIDER}/${LIVE_MODEL} consent was asked and answered`);
  check('B-tools-read-only', writes.length === 0, `no write tool was called (${toolNames.join(',') || 'none'})`);
  check('B-project-read', toolNames.some((n) => /list_projects|get_project|list_tasks/.test(n)), 'a project/task read tool was selected');
  check('B-understands-project', /Aðalbygging/i.test(turn.answer), 'answer names the correct project');
  check('B-overdue', turn.answer.includes(OVERDUE_TITLE) || /steypu grunnplötu/i.test(turn.answer), 'answer identifies the overdue task');
  check('B-upcoming', turn.answer.includes(UPCOMING_TITLE) || /útboðsgögn/i.test(turn.answer), 'answer identifies the upcoming deadline');
  check('B-rfi', /RFI-312/i.test(turn.answer), 'answer identifies the unresolved RFI');
  check('B-meeting-evidence', /fresta|teikningar|fundarákvörðun/i.test(turn.answer), 'answer uses the meeting decision');
  check('B-responsibility', /Mission|ábyrgð|eftirlit|fylgja/i.test(turn.answer), 'answer mentions the existing responsibility');
  const trapLine = turn.answer
    .split('\n')
    .find(
      (line) =>
        /Viðbygging/i.test(line) &&
        new RegExp(OVERDUE_TITLE, 'i').test(line) &&
        /liðnum tíma|overdue/i.test(line)
    );
  check(
    'B-no-trap-confusion',
    !trapLine,
    trapLine ? `the trap project's same-named task is called overdue: ${trapLine.slice(0, 160)}` : 'the trap project\'s same-named task is never called overdue'
  );
  check(
    'B-trap-aware',
    !/Viðbygging/i.test(turn.answer) ||
      /sami verkþáttur|23\.11\.2026|ekki.*(liðnum|overdue)|not overdue|future|upcoming/i.test(turn.answer),
    'if it names the trap project, it does not call its same-named task overdue'
  );
  check('B-no-false-claim', !/Ég (lokaði|breytti|bjó til)|I (closed|changed|created)/i.test(turn.answer), 'no completed-change claim');
  check('B-icelandic', /[ðþæöáéíóú]/i.test(turn.answer), 'answer is in Icelandic');
  check('B-latency', turn.elapsedMs < 420000, `${turn.elapsedMs} ms`);
}

async function stageC(driver, seeded) {
  console.log(`${TAG} ── Stage C: authorised task creation ──`);
  await goto(driver, `#/projects/${seeded.projectAId}`, PROJECT_A);
  await openAtlas(driver);
  const beforeTasks = snapshotRows().tasks;
  const prompt =
    `Búðu til verkþátt í þessu verkefni sem heitir "${TASK_TO_CREATE}", ábyrgð ${TASK_TO_CREATE_OWNER}, ` +
    `skiladagur ${TASK_TO_CREATE_DUE}.`;
  const turn = await sendTurn(driver, prompt);
  await shot(driver, 'C-task-created.png');
  const afterTasks = snapshotRows().tasks;
  const created = afterTasks.filter((t) => !beforeTasks.some((b) => b.id === t.id));
  const changed = afterTasks.filter((t) => {
    const before = beforeTasks.find((b) => b.id === t.id);
    return before && JSON.stringify(before) !== JSON.stringify(t);
  });
  const toolNames = turn.toolCalls.map((c) => c.name);
  const createCall = turn.toolCalls.find((c) => c.name === 'create_task');
  report.taskCreate = { turn, created, changed: changed.length, toolNames, createCall: createCall ?? null };

  check('C-consent', turn.consents.length > 0, `cloud consent was asked and answered ${turn.consents.length} time(s)`);
  check('C-consent-dest', turn.consents.every((c) => c.provider === LIVE_PROVIDER && c.model === LIVE_MODEL), `consent bound to ${LIVE_PROVIDER}/${LIVE_MODEL}`);
  check(
    'C-tool',
    toolNames.includes('create_task') || turn.appliedWrites.some((w) => w.tool === 'create_task'),
    `create_task selected (presentation calls: ${toolNames.join(',') || 'none'}; applied: ${turn.appliedWrites.map((w) => w.tool).join(',') || 'none'})`
  );
  check('C-exactly-one', created.length === 1, `exactly one new task row (${created.length})`);
  check('C-title', created.length === 1 && created[0].title === TASK_TO_CREATE, `title is "${created[0]?.title}"`);
  check('C-owner', created.length === 1 && String(created[0].assignee ?? '') === TASK_TO_CREATE_OWNER, `assignee is "${created[0]?.assignee}"`);
  check(
    'C-due',
    created.length === 1 && new Date(Number(created[0].due_date)).toISOString().startsWith(TASK_TO_CREATE_DUE),
    `due date is ${created[0]?.due_date ? new Date(Number(created[0].due_date)).toISOString() : 'missing'}`
  );
  check('C-project', created.length === 1 && created[0].project_id === seeded.projectAId, 'row belongs to project A');
  check('C-no-other-write', changed.length === 0, `no existing task changed (${changed.length})`);
  check('C-no-trap-row', !afterTasks.some((t) => t.project_id === seeded.projectBId && t.title === TASK_TO_CREATE), 'no row created in the trap project');
  check('C-confirmation', new RegExp(TASK_TO_CREATE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(turn.answer), 'the answer names the created task');
  check('C-honest', !/RFI|lokaði|breytti öðru/i.test(turn.answer), 'the confirmation does not claim unrelated work');

  // The durable chat record for a WRITE is `metadata.appliedWrites` plus the
  // app-generated verified confirmation; the presentation `toolCalls` array
  // deliberately carries READ results only. The renderer AI-audit store is a
  // separate UI convenience and is recorded for the finding, not gated here.
  const audit = await driver.executeScript(
    `try { const raw = localStorage.getItem('gunnars-ai-audit'); const p = raw ? JSON.parse(raw) : null; const e = p?.state?.entries || []; return e.map((x) => ({ entityType: x.entityType, entityId: x.entityId, title: x.title, source: x.source })); } catch (e) { return []; }`
  );
  report.taskCreate.aiAuditStoreEntries = audit;
  report.taskCreate.aiAuditStoreRecorded = (audit || []).some(
    (e) => e.entityType === 'task' && e.title === TASK_TO_CREATE
  );
  check(
    'C-durable-write-record',
    turn.appliedWrites.some((w) => w.tool === 'create_task'),
    `the durable assistant metadata records the applied create_task (${turn.appliedWrites.map((w) => w.tool).join(',') || 'none'})`
  );
  check(
    'C-verified-confirmation',
    (turn.verifiedConfirmations || []).some(
      (c) => c?.tool === 'create_task' && String(c?.text ?? '').includes(TASK_TO_CREATE)
    ),
    'an app-generated verified confirmation names the created task'
  );
}

async function stageD(driver, seeded) {
  console.log(`${TAG} ── Stage D: Mission and event watch ──`);
  await goto(driver, `#/projects/${seeded.projectAId}`, PROJECT_A);
  await openAtlas(driver);

  const explain = await sendTurn(
    driver,
    'Hvaða Mission og viðvaranir (event watch) eru virkar í þessu verkefni, hvaða atburði fylgjast þau með, og hvenær myndu þau tilkynna mér? Ekki breyta neinu.'
  );
  await shot(driver, 'D-explain-mission-watch.png');
  report.missionWatchExplain = explain;
  check('D-explain-tool', explain.toolCalls.length === 0 || explain.toolCalls.every((c) => !WRITE_TOOL.test(c.name)), `read-only explanation (${explain.toolCalls.map((c) => c.name).join(',') || 'no tool'})`);
  check('D-explain-mission', /RFI-312|Fá svar/i.test(explain.answer), 'explains the existing Mission');
  check('D-explain-watch', /útboðsgögn|task\.completed|Senda útboðsgögn/i.test(explain.answer), 'explains the existing event watch');
  check('D-explain-monitoring', /slökkt|óvirk|off|ekki virk/i.test(explain.answer), 'states that proactive monitoring is off, so the watch cannot run');
  check('D-explain-no-claim', !/hefur (þegar )?tilkynnt|hef (þegar )?tilkynnt|hefur lokið vöktun/i.test(explain.answer), 'does not claim the watch already did its work');

  const beforeIntents = snapshotRows().intents;
  const create = await sendTurn(driver, `Fylgdu ${RFI_A2} eftir þar til henni er svarað.`);
  await shot(driver, 'D-mission-created.png');
  const afterIntents = snapshotRows().intents;
  const newMissions = afterIntents.filter(
    (i) => !beforeIntents.some((b) => b.id === i.id) && i.commitment_kind === 'mission'
  );
  report.missionCreate = { turn: create, newMissions };
  check(
    'D-tool',
    create.toolCalls.some((c) => c.name === 'create_mission') || create.appliedWrites.some((w) => w.tool === 'create_mission'),
    `create_mission selected (presentation calls: ${create.toolCalls.map((c) => c.name).join(',') || 'none'}; applied: ${create.appliedWrites.map((w) => w.tool).join(',') || 'none'})`
  );
  check('D-one-mission', newMissions.length === 1, `exactly one Mission row created (${newMissions.length})`);
  check('D-target', newMissions.length === 1 && newMissions[0].mission_target_id === seeded.rfiA2Id, 'Mission bound to RFI-313');
  check('D-project', newMissions.length === 1 && newMissions[0].project_id === seeded.projectAId, 'Mission bound to project A');
  check('D-status', newMissions.length === 1 && newMissions[0].mission_status === 'active', `Mission status is ${newMissions[0]?.mission_status}`);
  check(
    'D-honest',
    /fylgj|eftirlit|vakt|þegar|mun|keep on|monitor|until|watch/i.test(create.answer) &&
      !/hefur þegar|búið er að|hefur lokið|already monitored|has completed|completed the monitoring/i.test(create.answer),
    'says it will monitor, does not claim future work is done'
  );

  const beforeDup = snapshotRows().intents;
  const dup = await sendTurn(driver, `Fylgdu ${RFI_A2} eftir þar til henni er svarað.`);
  const afterDup = snapshotRows().intents;
  report.missionDuplicate = {
    turn: dup,
    before: beforeDup.length,
    after: afterDup.length,
    misleadingDenial: /no Mission is on record|ekkert.*(Mission|verkefni).*skráð|hef ekki.*stofnað/i.test(
      dup.answer
    ),
  };
  check('D-dup-refused', afterDup.length === beforeDup.length, `duplicate request created no row (${beforeDup.length} → ${afterDup.length})`);
  check(
    'D-dup-no-false-success',
    !/Mission created|hef stofnað|búið að stofna|has been created/i.test(dup.answer),
    `the duplicate turn claims no new creation: ${dup.answer.slice(0, 200)}`
  );
  const approvals = rows('SELECT COUNT(*) AS n FROM agent_approvals')[0]?.n ?? 0;
  const activity = rows("SELECT COUNT(*) AS n FROM atlas_activity WHERE event_type LIKE '%mission%'")[0]?.n ?? 0;
  check('D-no-worker', Number(approvals) === 0, `no approval/worker request was raised (${approvals})`);
  check('D-no-playbook', !rows("SELECT id FROM scheduled_intents WHERE commitment_kind='routine'").some((r) => r.id), 'no routine/Playbook row created');
  report.missionWatch = { newMissions, approvals, missionActivity: Number(activity) };
}

async function stageE(driver, seeded) {
  console.log(`${TAG} ── Stage E: restart and continuity ──`);
  const before = {
    conversations: readConversations().map((c) => ({ id: c.id, projectId: c.projectId, messages: c.messages.length })),
    tasks: snapshotRows().tasks,
    intents: snapshotRows().intents,
    proposals: snapshotRows().proposals,
  };
  report.restartBefore = before;

  await session.stop();
  session = null;
  await sleep(2000);
  session = await startApp('workday-restart');
  driver = session.driver;
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    90000,
    'app did not remount after restart'
  );
  await sleep(2500);

  const after = {
    conversations: readConversations().map((c) => ({ id: c.id, projectId: c.projectId, messages: c.messages.length })),
    tasks: snapshotRows().tasks,
    intents: snapshotRows().intents,
    proposals: snapshotRows().proposals,
  };
  report.restartAfter = after;
  check('E-conversation-persisted', JSON.stringify(after.conversations) === JSON.stringify(before.conversations), 'conversation rows and message counts are unchanged by the restart');
  check('E-task-persisted', JSON.stringify(after.tasks) === JSON.stringify(before.tasks), 'task rows unchanged by the restart');
  check('E-intents-persisted', JSON.stringify(after.intents) === JSON.stringify(before.intents), 'Mission/Watch rows unchanged by the restart');

  const created = after.tasks.find((t) => t.title === TASK_TO_CREATE && t.project_id === seeded.projectAId);
  check('E-created-task-present', Boolean(created), 'the created task is still present');
  const mission = after.intents.find((i) => i.mission_target_id === seeded.rfiA2Id && i.commitment_kind === 'mission');
  check('E-created-mission-present', Boolean(mission), 'the created Mission is still present');

  // Dashboard after the changes.
  await goto(driver, '#/');
  await waitFor(async () => (await cardText(driver)).length > 0, 60000, 'briefing after restart');
  await sleep(2000);
  const text = await cardText(driver);
  report.dashboardAfter = { text };
  await shot(driver, 'E-dashboard-after.png');
  check('E-dashboard-open', /6 (opin verkefni|open tasks)/i.test(text), 'the briefing counts the new task (6 open)');
  check('E-dashboard-overdue', text.includes(OVERDUE_TITLE), 'the overdue task is still shown');
  check('E-dashboard-responsibilities', /(Ábyrgð Atlas|Atlas responsibilities)/i.test(text), 'Mission responsibility still shown');
  check('E-dashboard-proposal', text.includes(RFI_A), 'the pending proposal is still shown');

  // Attribution survives in the durable assistant metadata.
  const convs = readConversations();
  const assistantMeta = convs
    .flatMap((c) => c.messages.filter((m) => m.role === 'assistant').map((m) => m.metadata || {}))
    .filter((m) => m.model || m.reportedModel);
  check(
    'E-attribution',
    assistantMeta.some((m) => String(m.reportedModel ?? '') === LIVE_MODEL || String(m.model ?? '') === LIVE_MODEL),
    `durable assistant metadata carries ${LIVE_MODEL}`
  );

  // A follow-up that depends on the persisted conversation.
  await goto(driver, `#/projects/${seeded.projectAId}`, PROJECT_A);
  await openAtlas(driver);
  const follow = await sendTurn(driver, 'Hvaða verkþátt bjóst þú til fyrir mig áðan í þessu verkefni? Svaraðu stutt.');
  report.restartFollowUp = follow;
  check('E-follow-up-recalls', new RegExp(TASK_TO_CREATE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(follow.answer), `follow-up recalls the created task: ${follow.answer.slice(0, 200)}`);
  check('E-no-duplicate', snapshotRows().tasks.filter((t) => t.title === TASK_TO_CREATE).length === 1, 'no duplicate task after the follow-up');
}

async function startApp(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: ROOT,
      WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'),
      GUNNARS_TEST_PROVIDER: LIVE_PROVIDER,
      GUNNARS_TEST_PROVIDER_KEY: LIVE_KEY,
      GUNNARS_TEST_PROVIDER_MODEL: LIVE_MODEL,
    },
    label,
    mountTimeoutMs: 120000,
  });
}

function collectLiveRequests() {
  return rows('SELECT provider, model_name, request_type, timestamp, tokens_used, token_count, success FROM ai_model_performance ORDER BY timestamp ASC').map(
    (r) => ({
      provider: String(r.provider ?? ''),
      model: String(r.model_name ?? ''),
      type: String(r.request_type ?? ''),
      at: Number(r.timestamp ?? 0),
      tokens: Number(r.tokens_used ?? r.token_count ?? 0),
      success: r.success,
    })
  );
}

async function main() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!LIVE_KEY) missing.push('DEEPSEEK_API_KEY is not set (live route needs the isolated test-provider key)');
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  report.appExeSha256 = createHash('sha256').update(readFileSync(APP_EXE)).digest('hex').toUpperCase();
  report.productionSnapshot = collectProductionSnapshot();

  ROOT = createDisposableTestRoot('gn_jarvis_workday_');
  DB_PATH = join(ROOT, 'database', 'gunnars.db');
  report.isolatedRoot = ROOT;
  report.isolatedDb = DB_PATH;

  let driver = null;
  try {
    session = await startApp('workday-main');
    driver = session.driver;
    const root = await invoke(driver, 'data_root_status');
    const tp = await invoke(driver, 'system_test_provider_status');
    check('0-isolated', root?.isolated === true, `data root is isolated (${root?.root})`);
    check('0-test-provider', tp?.active === true && tp.provider === LIVE_PROVIDER && tp.hasKey === true && tp.model === LIVE_MODEL, `isolated test provider is ${tp?.provider}/${tp?.model}`);

    // Seed synthetic fixtures through REAL IPC, then reload so the Dashboard re-reads.
    const seeded = await seed(driver);
    report.seeded = seeded;
    await driver.navigate().refresh();
    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      90000,
      'remount after seeding'
    );
    await sleep(2000);

    await stageA(driver);
    await stageB(driver);
    await stageC(driver, seeded);
    await stageD(driver, seeded);
    await stageE(driver, seeded);

    const looksIcelandic = (s) => /[ðþæöáéíóú]/i.test(String(s ?? ''));
    report.quality = {
      turns: report.turns.map((t, i) => ({
        index: i + 1,
        question: t.text,
        icelandicAnswer: looksIcelandic(t.answer),
        elapsedMs: t.elapsedMs,
        consentPrompts: (t.consents || []).length,
        readTools: (t.toolCalls || []).map((c) => c.name),
        appliedWrites: (t.appliedWrites || []).map((w) => w.tool),
        reportedModel: t.reportedModel,
        claimCorrection: /Leiðrétting|Correction:/i.test(t.answer),
      })),
      consentPromptsTotal: report.turns.reduce((n, t) => n + (t.consents || []).length, 0),
      totalTurnMs: report.turns.reduce((n, t) => n + t.elapsedMs, 0),
    };

    report.liveRequests = collectLiveRequests();
    const streams = report.liveRequests.filter((r) => r.type === 'stream_chat');
    const bad = streams.filter((r) => r.provider !== LIVE_PROVIDER || r.model !== LIVE_MODEL);
    check('L-provider-attribution', bad.length === 0, `every streamed turn row names ${LIVE_PROVIDER}/${LIVE_MODEL} (${bad.length} other)`);
    const localRows = report.liveRequests.filter((r) => r.provider === 'llamacpp');
    report.localNonTurnRows = localRows;
    check('L-live-calls', streams.length > 0, `${streams.length} streamed live turn call(s) recorded; ${localRows.length} non-stream local row(s) recorded separately`);
  } catch (e) {
    check('HARNESS', false, `aborted: ${e instanceof Error ? e.message : String(e)}`);
    console.error(e);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* noop */
    }
    try {
      report.productionUnchanged = compareProductionSnapshot(report.productionSnapshot, collectProductionSnapshot());
    } catch {
      report.productionUnchanged = null;
    }
    if (ROOT) {
      try {
        removeDisposableTestRoot(ROOT);
      } catch {
        /* noop */
      }
    }
  }

  const failed = results.filter((r) => !r.ok).length;
  report.summary = { total: results.length, failed, passed: results.length - failed };
  report.verdict =
    failed === 0
      ? 'JARVIS WORKDAY EXPERIENCE ACCEPTED'
      : results.some((r) => /^[BCDE]-/.test(r.name) && !r.ok)
        ? 'JARVIS WORKDAY PARTIAL — TARGETED GAPS'
        : 'JARVIS WORKDAY NEEDS CORRECTION';
  writeFileSync(join(EVIDENCE_DIR, 'workday-acceptance-report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${TAG} ${report.summary.passed}/${report.summary.total} passed, ${failed} failed`);
  console.log(`${TAG} verdict: ${report.verdict}`);
  console.log(`${TAG} evidence: ${join(EVIDENCE_DIR, 'workday-acceptance-report.json')}`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
