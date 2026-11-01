/**
 * ONE ATLAS — P1 language acceptance (startup language + deterministic replies).
 *
 * Drives the REAL built release binary (unbundled, no installer) under a
 * disposable `GUNNARS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`, against a
 * deterministic localhost fixture provider. No production database, profile,
 * credentials or mailbox is used.
 *
 * What this proves:
 *   1. a persisted Icelandic interface language is active on the FIRST render,
 *      without opening Settings;
 *   2. a deterministic ONE ATLAS answer to an Icelandic request is Icelandic
 *      (headings, notices, priorities, UNKNOWN wording), and an English request
 *      is English;
 *   3. the review and meeting-handoff surfaces follow the same language;
 *   4. the selection survives a restart in both directions;
 *   5. the project facts, ids, counts and stored titles are IDENTICAL in both
 *      languages, and the whole sequence makes no provider request and writes
 *      no register row.
 *
 * Run: node .e2e-tauri/one-atlas-language-startup.mjs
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
const TAG = '[language-startup]';
const MSEDGEDRIVER = process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_language_startup_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-01-one-atlas-language-startup');
const FAKE_PORT = 15900 + (process.pid % 200);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const DAY = 86_400_000;
const NOW = Date.now();
const PROJECT = 'Language Alpha';
const TASK_TITLE = 'Senda teikningar til Arkís';
const MEETING_TITLE = 'Language Alpha kickoff';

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
  snapshots: {},
  limitations: [
    'Deterministic localhost fixture provider: this proves application plumbing and deterministic rendering, NOT real-model answer quality.',
    'Synthetic local data only; no production project, database, credentials, profile or mailbox was read.',
    'A restart here is a full application reload (fresh renderer + bootstrap). The WebDriver harness owns an ephemeral WebView2 profile per driver session, so disk-level profile persistence is proven by the unit rehydration tests; production keeps its profile between launches.',
    'The Notebook chat surface is not exercised natively here; it shares the same single initialized i18next instance (unit-verified).',
  ],
};
let fakeServer = null;
let session = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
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

async function fakeRequests() {
  try {
    const res = await fetch(`${FAKE_BASE}/__test__/requests`);
    if (!res.ok) return [];
    return (await res.json()).requests || [];
  } catch {
    return [];
  }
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
  await sleep(1200);
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(900);
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(800);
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

async function waitIdle(ta, timeoutMs = 120000) {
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

async function runTurn(driver, text) {
  const before = (await fakeRequests()).length;
  const { ta, start } = await beginTurn(driver, text);
  await waitIdle(ta);
  const answer = await lastAssistant(driver);
  await sleep(400);
  const after = await fakeRequests();
  return {
    answer,
    newRequests: after.slice(before).filter((row) => !isStatusProbe(row)),
    elapsedMs: Date.now() - start,
  };
}

async function setUiLocale(driver, language) {
  await driver.executeScript(
    `localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: ${JSON.stringify(
      language
    )} }, version: 1 }));`
  );
  // Prove it is readable in-process before anything closes.
  const stored = await driver.executeScript("return localStorage.getItem('gunnars-ui-locale')");
  if (!String(stored ?? '').includes(`"${language}"`)) {
    throw new Error(`could not persist the interface language (${String(stored)})`);
  }
  await sleep(1500);
}

/**
 * A full application RELOAD: the WebView2 renderer process is torn down and the
 * bootstrap (`main.tsx` → i18n init → persisted-language apply → first render)
 * runs again from scratch.
 *
 * The WebDriver harness owns an EPHEMERAL WebView2 profile per driver session,
 * so two driver sessions cannot share browser storage. A disk-level process
 * restart is therefore indistinguishable from this reload for the code path
 * under test, and the durable half (zustand persist → localStorage) is covered
 * directly by `uiLanguageStartup.test.ts`. Production keeps its profile between
 * launches, so the same persisted value is read in exactly the same way.
 */
async function restartByReload(driver) {
  await driver.navigate().refresh();
  await mountReady(driver);
}

async function disableBackground(driver) {
  await driver.executeScript(`
    const key = 'gunnars-ai-settings';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem(key, JSON.stringify(parsed));`);
}

async function navLabel(driver, href) {
  return driver.executeScript(`
    const links = [...document.querySelectorAll('a')];
    const link = links.find((a) => (a.getAttribute('href') || '').includes(${JSON.stringify(href)}));
    return link ? (link.getAttribute('title') || link.innerText || '').trim() : '';`);
}

async function uiProbe(driver) {
  return driver.executeScript(`
    const stored = localStorage.getItem('gunnars-ui-locale');
    const links = [...document.querySelectorAll('a')];
    const link = links.find((a) => (a.getAttribute('href') || '').includes('/projects'));
    const h1 = document.querySelector('h1');
    return {
      stored,
      projectsTitle: link ? (link.getAttribute('title') || link.innerText || '') : '',
      heading: h1 ? h1.innerText.trim() : '',
    };`);
}

function minutesData(title, date, items) {
  return {
    subtype: 'meeting_minutes',
    language: 'is',
    meetingTitle: title,
    date,
    meetingNo: '001',
    attendees: [{ id: 'att-1', name: 'Anna Jónsdóttir', present: true }],
    items,
    files: [],
  };
}

function item(id, itemNo, content, actionBy = '', dateRequired = '') {
  return { id, itemNo, topic: '', content, actionBy, dateRequired, isNew: true };
}

function iso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

async function seed(driver) {
  const project = await invoke(driver, 'project_create', {
    data: { name: PROJECT, status: 'active' },
  });
  if (!project?.id) throw new Error('project was not created');

  const represented = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: TASK_TITLE,
      status: 'in-progress',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 4 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Language Alpha — overdue survey',
      status: 'todo',
      assignee: 'Björn Sveinsson',
      dueDate: NOW - 3 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: 'Language Alpha — completed foundation',
      status: 'done',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW - 2 * DAY,
    },
  });

  await invoke(driver, 'deliverable_create', {
    data: {
      projectId: project.id,
      code: 'LP-01',
      title: 'Language Alpha — design package',
      status: 'planned',
      plannedDue: NOW + 7 * DAY,
      phase: 'Hönnun',
    },
  });

  const meeting = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: project.id,
      title: MEETING_TITLE,
      summary: 'language acceptance meeting',
      data: minutesData(MEETING_TITLE, iso(NOW - DAY), [
        item('li-1', '1', TASK_TITLE, 'Anna Jónsdóttir', iso(NOW + 2 * DAY)),
        item('li-2', '2', 'Tryggja brunahólfun í kjallara', 'Björn Sveinsson', iso(NOW - 2 * DAY)),
        item('li-3', '3', 'Mála veggi í anddyri', 'Anna Jónsdóttir'),
      ]),
    },
  });

  await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: project.id,
      kind: 'followup',
      title: 'Language Alpha — chase the drawing issue',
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
      externalId: `lang-${project.id}`,
      kind: 'email',
      subject: 'Language Alpha recorded correspondence',
      bodyText: 'BODY MUST NOT BE RENDERED',
      timestamp: NOW - DAY,
      senderName: 'Anna Jónsdóttir',
      senderEmail: 'anna@example.invalid',
    },
  });
  await invoke(driver, 'communication_update', {
    id: upserted.record.id,
    data: { projectId: project.id, associationState: 'trusted' },
  });

  return { projectId: project.id, meetingId: meeting?.id, representedTaskId: represented?.id };
}

function readDb() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const one = (sql, ...args) => {
      try {
        return db.prepare(sql).get(...args);
      } catch {
        return null;
      }
    };
    const all = (sql, ...args) => {
      try {
        return db.prepare(sql).all(...args);
      } catch {
        return [];
      }
    };
    const project = one('SELECT id, name FROM projects ORDER BY name LIMIT 1');
    const counts = {
      projects: one('SELECT COUNT(*) AS n FROM projects')?.n ?? 0,
      tasks: one('SELECT COUNT(*) AS n FROM tasks')?.n ?? 0,
      deliverables: one('SELECT COUNT(*) AS n FROM project_deliverables')?.n ?? 0,
      meetingMinutes: one('SELECT COUNT(*) AS n FROM meeting_minutes')?.n ?? 0,
      commitments: one('SELECT COUNT(*) AS n FROM scheduled_intents')?.n ?? 0,
      communications: one('SELECT COUNT(*) AS n FROM communications')?.n ?? 0,
      proposals: one('SELECT COUNT(*) AS n FROM atlas_action_proposals')?.n ?? 0,
    };
    const tasks = all('SELECT id, title, status FROM tasks ORDER BY id');
    const conversations = all(
      'SELECT id, project_id, messages FROM ai_conversations ORDER BY id'
    ).map((row) => {
      let messages = [];
      try {
        messages = JSON.parse(String(row.messages ?? '[]'));
      } catch {
        messages = [];
      }
      return {
        id: String(row.id),
        projectId: row.project_id,
        messages: messages.map((m) => ({
          messageId: m?.messageId ?? null,
          role: m?.role ?? null,
          content: String(m?.content ?? ''),
          conversationProjectId: m?.conversationProjectId ?? null,
        })),
      };
    });
    return { project, counts, tasks, conversations };
  } finally {
    db.close();
  }
}

async function selectInterfaceLanguage(driver, labelTexts) {
  // The Atlas panel overlays the page; close it before using Settings.
  const atlasBtn = await driver.findElements(By.xpath("//button[contains(., 'Atlas')]"));
  if (atlasBtn.length && (await atlasBtn[0].getAttribute('aria-expanded')) === 'true') {
    await atlasBtn[0].click();
    await sleep(600);
  }
  await go(driver, '#/settings');
  await waitFor(
    async () => (await driver.findElements(By.css('[role="tab"]'))).length > 0,
    40000,
    'Settings tabs did not render'
  );
  // The interface-language control lives on the DISPLAY tab. Radix tabs and
  // selects respond to real pointer events, so use Selenium's native click.
  const tabs = await driver.findElements(By.css('[role="tab"]'));
  for (const tab of tabs) {
    const text = (await tab.getText()).trim();
    if (['Display', 'Birting'].includes(text)) {
      await tab.click();
      await sleep(1200);
      break;
    }
  }
  await waitFor(
    async () => (await driver.findElements(By.css('#uiLanguage'))).length > 0,
    30000,
    'interface-language control did not render'
  );
  const trigger = await driver.findElement(By.css('#uiLanguage'));
  await trigger.click();
  await sleep(700);
  const options = await driver.findElements(By.css('[role="option"]'));
  for (const option of options) {
    const text = (await option.getText()).trim();
    if (labelTexts.includes(text)) {
      await option.click();
      await sleep(1500);
      return text;
    }
  }
  return '';
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  const productionBefore = collectProductionSnapshot();

  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  fakeServer.stdout.on('data', (d) => process.stdout.write(`[fake] ${d}`));
  fakeServer.stderr.on('data', (d) => process.stderr.write(`[fake] ${d}`));
  await fakeReady();

  let fatal = null;
  try {
    // ── 0. First launch (English default) — seed the synthetic project ──────
    session = await startSession('language-1');
    let driver = session.driver;
    await mountReady(driver);
    check(
      'isolated data root is the throwaway root',
      String((await invoke(driver, 'data_root_status'))?.root ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase())
    );
    await disableBackground(driver);
    const seeded = await seed(driver);
    const seededDb = readDb();
    report.snapshots.seeded = seededDb.counts;
    check(
      'synthetic project seeded with a meeting, tasks, a commitment and one email',
      seededDb.counts.tasks === 3 &&
        seededDb.counts.deliverables === 1 &&
        seededDb.counts.meetingMinutes === 1 &&
        seededDb.counts.commitments === 1 &&
        seededDb.counts.communications === 1,
      JSON.stringify(seededDb.counts)
    );

    // ── 1. An Icelandic preference is persisted, then the app RESTARTS ──────
    await setUiLocale(driver, 'is');
    await disableBackground(driver);
    await restartByReload(driver);

    // ── 2. Icelandic UI appears WITHOUT opening Settings ────────────────────
    const probeIs = await uiProbe(driver);
    report.snapshots.icelandicBoot = probeIs;
    check(
      'the app did not visit Settings to initialize the language',
      !String(await driver.executeScript('return location.hash')).includes('/settings')
    );
    check(
      'the persisted preference is still present after the restart reload',
      String(probeIs.stored ?? '').includes('"is"'),
      String(probeIs.stored ?? '')
    );
    check(
      'Icelandic UI is active on the first render after restart',
      probeIs.projectsTitle === 'Verkefni' || probeIs.heading === 'Yfirlit',
      `projects title="${probeIs.projectsTitle}" heading="${probeIs.heading}"`
    );

    // ── 3+4. Icelandic deterministic briefing ───────────────────────────────
    await go(driver, '#/');
    await openAtlas(driver);
    const briefingIs = await runTurn(
      driver,
      'Gefðu mér heildstæða samantekt á verkefni Language Alpha.'
    );
    report.turns.push({ id: 'briefing-is', answer: briefingIs.answer });
    check(
      'Icelandic briefing headings and notices are Icelandic',
      briefingIs.answer.includes('STAÐREYNDIR — úr verkefnaskrám') &&
        briefingIs.answer.includes('STAÐREYNDIR — FJÖLDI ÚR VERKEFNASSKRÁM') &&
        briefingIs.answer.includes('FORGANGSRÖÐUN — ákvörðuð útreikningi') &&
        briefingIs.answer.includes('AÐEINS LESIÐ: engu var breytt') &&
        !briefingIs.answer.includes('FACTS — from project records'),
      briefingIs.answer.split('\n')[0]
    );
    check(
      'the Icelandic briefing keeps project facts and stored titles verbatim',
      briefingIs.answer.includes(`Verkefni: "${PROJECT}"`) && briefingIs.answer.includes(TASK_TITLE),
      briefingIs.answer.split('\n').slice(0, 3).join(' | ').slice(0, 240)
    );
    check(
      'the deterministic Icelandic briefing issued no provider request',
      briefingIs.newRequests.length === 0,
      `${briefingIs.newRequests.length} request(s)`
    );

    // The REPLY language follows the AI response-language rule ('auto' = the
    // user's own message), independently of the interface language.
    const briefingEnWhileIs = await runTurn(
      driver,
      'Give me a complete briefing on project Language Alpha.'
    );
    report.turns.push({ id: 'briefing-en-while-ui-is', answer: briefingEnWhileIs.answer });
    check(
      'an English request gets an English answer even under an Icelandic UI',
      briefingEnWhileIs.answer.includes('FACTS — from project records') &&
        !briefingEnWhileIs.answer.includes('STAÐREYNDIR — úr verkefnaskrám'),
      briefingEnWhileIs.answer.split('\n')[0]
    );

    // ── 5. Review + meeting handoff surfaces ────────────────────────────────
    const reviewIs = await runTurn(
      driver,
      'Farðu yfir verkefni Language Alpha og finndu óleyst mál.'
    );
    report.turns.push({ id: 'review-is', answer: reviewIs.answer });
    check(
      'Icelandic project review sections and uncertainty wording',
      reviewIs.answer.includes('VERKEFNAYFIRFERÐ') &&
        reviewIs.answer.includes('ÓVISSAR SKRÁÐAR AÐGERÐIR') &&
        reviewIs.answer.includes('ÁKVARÐANIR OG UPPLÝSINGABEIÐNIR'),
      reviewIs.answer.split('\n').find((l) => l.includes('VERKEFNAYFIRFERÐ')) ?? ''
    );

    const handoffIs = await runTurn(
      driver,
      'Farðu yfir síðustu fundargerðina í verkefni Language Alpha og sýndu mér verkþáttatillögurnar.'
    );
    report.turns.push({ id: 'handoff-is', answer: handoffIs.answer });
    check(
      'Icelandic meeting-review handoff prose',
      handoffIs.answer.includes('FUNDUR VALINN TIL YFIRFERÐAR') &&
        handoffIs.answer.includes(MEETING_TITLE) &&
        !handoffIs.answer.includes('MEETING SELECTED FOR REVIEW'),
      handoffIs.answer.split('\n')[0]
    );
    await waitFor(
      async () => (await driver.findElements(By.css('[data-testid="meeting-review-handoff"]'))).length > 0,
      25000,
      'the handoff card did not render'
    );
    const cardText = await (
      await driver.findElements(By.css('[data-testid="meeting-review-handoff"]'))
    )
      .at(-1)
      .getText();
    check(
      'the handoff card labels are Icelandic',
      cardText.includes('Fundur valinn til yfirferðar') && cardText.includes('Verkefni:'),
      cardText.replace(/\n/g, ' | ').slice(0, 200)
    );
    const openControl = await driver.findElements(By.css('[data-testid="meeting-review-handoff-open"]'));
    if (openControl.length > 0) {
      await driver.executeScript('arguments[0].click()', openControl[0]);
      await waitFor(
        async () => (await driver.findElements(By.css('[data-testid="meeting-task-review"]'))).length > 0,
        20000,
        'the review panel did not open'
      );
      await sleep(500);
      const panelText = await driver
        .findElement(By.css('[data-testid="meeting-task-review"]'))
        .getText();
      check(
        'the opened review panel is Icelandic',
        panelText.includes('Verkefnatillögur úr fundargerð'),
        panelText.replace(/\n/g, ' | ').slice(0, 200)
      );
      await driver.executeScript(`
        const dialog = document.querySelector('[data-testid="meeting-task-review"]');
        const buttons = dialog ? [...dialog.querySelectorAll('button')] : [];
        const close = buttons.find((b) => /loka|close/i.test(b.textContent || ''));
        if (close) close.click();`);
      await sleep(700);
    }

    // ── 6. Restart keeps Icelandic, still without Settings ─────────────────
    const beforeRestartDb = readDb();
    const beforeRestartConversations = beforeRestartDb.conversations;
    await restartByReload(driver);
    const probeIs2 = await uiProbe(driver);
    report.snapshots.icelandicSecondBoot = probeIs2;
    check(
      'Icelandic persists across an application restart (full bootstrap reload)',
      probeIs2.projectsTitle === 'Verkefni' || probeIs2.heading === 'Yfirlit',
      `projects title="${probeIs2.projectsTitle}" heading="${probeIs2.heading}"`
    );
    await openAtlas(driver);
    const briefingIs2 = await runTurn(
      driver,
      'Gefðu mér heildstæða samantekt á verkefni Language Alpha.'
    );
    report.turns.push({ id: 'briefing-is-restart', answer: briefingIs2.answer });
    check(
      'the restarted app still answers deterministically in Icelandic',
      briefingIs2.answer.includes('STAÐREYNDIR — úr verkefnaskrám') &&
        !briefingIs2.answer.includes('FACTS — from project records')
    );

    // ── 7+8. Switch to English through Settings, verify immediately ────────
    const chosen = await selectInterfaceLanguage(driver, ['Enska', 'English']);
    check('the English option was selectable in Settings', chosen !== '', chosen);
    const probeEn = await uiProbe(driver);
    check(
      'switching to English updates the UI immediately',
      probeEn.projectsTitle === 'Projects',
      `projects title="${probeEn.projectsTitle}"`
    );
    await go(driver, '#/');
    await openAtlas(driver);
    const briefingEn = await runTurn(
      driver,
      'Give me a complete briefing on project Language Alpha.'
    );
    report.turns.push({ id: 'briefing-en', answer: briefingEn.answer });
    check(
      'English deterministic headings and notices remain English',
      briefingEn.answer.includes('FACTS — from project records') &&
        briefingEn.answer.includes('PRIORITIES — deterministic calculation') &&
        !briefingEn.answer.includes('STAÐREYNDIR'),
      briefingEn.answer.split('\n')[0]
    );
    check(
      'the English briefing keeps the same project facts and titles',
      briefingEn.answer.includes(`Project: "${PROJECT}"`) && briefingEn.answer.includes(TASK_TITLE),
      briefingEn.answer.split('\n').slice(0, 3).join(' | ').slice(0, 240)
    );

    // ── 9. English persists across a restart ────────────────────────────────
    await restartByReload(driver);
    const probeEn2 = await uiProbe(driver);
    report.snapshots.englishSecondBoot = probeEn2;
    check(
      'English persists across an application restart (full bootstrap reload)',
      probeEn2.projectsTitle === 'Projects',
      `projects title="${probeEn2.projectsTitle}"`
    );
    await openAtlas(driver);
    const briefingEn2 = await runTurn(
      driver,
      'Give me a complete briefing on project Language Alpha.'
    );
    report.turns.push({ id: 'briefing-en-restart', answer: briefingEn2.answer });
    check(
      'the restarted app answers in English',
      briefingEn2.answer.includes('FACTS — from project records'),
      briefingEn2.answer.split('\n')[0]
    );

    // Requirement 4: an Icelandic request must get an Icelandic deterministic
    // answer even though the application was opened in English.
    const briefingIsWhileEn = await runTurn(
      driver,
      'Gefðu mér heildstæða samantekt á verkefni Language Alpha.'
    );
    report.turns.push({ id: 'briefing-is-while-ui-en', answer: briefingIsWhileEn.answer });
    check(
      'an Icelandic request gets an Icelandic answer even though the app is in English',
      briefingIsWhileEn.answer.includes('STAÐREYNDIR — úr verkefnaskrám') &&
        !briefingIsWhileEn.answer.includes('FACTS — from project records'),
      briefingIsWhileEn.answer.split('\n')[0]
    );

    // ── 10. Facts identical; no register write; no provider request ────────
    const finalDb = readDb();
    report.snapshots.final = finalDb.counts;
    check(
      'register row counts are unchanged by the whole language sequence',
      JSON.stringify(finalDb.counts) === JSON.stringify(seededDb.counts),
      `${JSON.stringify(seededDb.counts)} → ${JSON.stringify(finalDb.counts)}`
    );
    check(
      'stored task titles and statuses are unchanged',
      JSON.stringify(finalDb.tasks) === JSON.stringify(seededDb.tasks),
      `${finalDb.tasks.length} task(s)`
    );
    const factCount = (text) => Number((text.match(/(?:Verkþættir|Tasks):\s*(\d+)/) || [])[1] ?? -1);
    const isCount = factCount(briefingIs.answer);
    const enCount = factCount(briefingEn.answer);
    check(
      'both languages report the SAME task total',
      isCount > 0 && isCount === enCount,
      `is=${isCount} en=${enCount}`
    );
    check(
      'every message keeps a stable identity and no conversation duplicates',
      (() => {
        const ids = finalDb.conversations.flatMap((c) =>
          c.messages.map((m) => m.messageId).filter(Boolean)
        );
        return ids.length > 0 && new Set(ids).size === ids.length;
      })(),
      `${finalDb.conversations.reduce((n, c) => n + c.messages.length, 0)} message(s)`
    );
    check(
      'the conversation transcript was not truncated by the language switches',
      (() => {
        const portfolio = (rows) =>
          rows.find((c) => c.id === 'default-main-chat')?.messages.length ?? 0;
        return portfolio(finalDb.conversations) >= 6;
      })(),
      `portfolio messages=${finalDb.conversations.find((c) => c.id === 'default-main-chat')?.messages.length ?? 0}`
    );
    check(
      'no provider request was made by any deterministic turn',
      [...briefingIs.newRequests, ...reviewIs.newRequests, ...handoffIs.newRequests,
        ...briefingEnWhileIs.newRequests, ...briefingEn.newRequests, ...briefingEn2.newRequests,
        ...briefingIsWhileEn.newRequests].length === 0
    );
    report.snapshots.conversationsBeforeRestart = beforeRestartConversations.map((c) => ({
      id: c.id,
      count: c.messages.length,
    }));

    // ── 11. Production untouched ───────────────────────────────────────────
    const productionAfter = collectProductionSnapshot();
    const prod = compareProductionSnapshot(productionBefore, productionAfter);
    check('production data and profile are untouched', prod.dataChanged === false && prod.localChanged === false, JSON.stringify(prod));
  } catch (error) {
    fatal = error;
    console.error(`${TAG} FATAL:`, error);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* ignore */
    }
    try {
      if (fakeServer) fakeServer.kill();
    } catch {
      /* ignore */
    }
  }

  report.finishedAt = new Date().toISOString();
  report.failures = results.filter((r) => !r.ok).length;
  report.result = fatal ? 'ERROR' : report.failures === 0 ? 'PASS' : 'FAIL';
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  writeFileSync(join(EVIDENCE_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(
    `\n${TAG} ${report.result}: ${results.length - report.failures}/${results.length} checks passed`
  );
  if (fatal) console.error(fatal.stack || String(fatal));
  process.exit(report.result === 'PASS' ? 0 : 1);
}

main();
