/**
 * CONVERSATION HISTORY INTEGRITY — native acceptance for the ONE ATLAS P0.
 *
 * The daily-use acceptance reported that switching portfolio → project → portfolio
 * changed a conversation's DURABLE transcript: earlier portfolio messages turned
 * up inside a project conversation, and the portfolio itself shrank from 8
 * messages to 4.
 *
 * This harness proves the repair at the layer that matters: the `ai_conversations`
 * rows in an ISOLATED SQLite database, read back with every message's stable
 * `messageId`, its effective-project tag and its durable conversation owner.
 *
 * A passing screenshot is not evidence here. Every assertion is made against the
 * rows the application actually wrote, before and after navigation and restart.
 *
 * Run:  node .e2e-tauri/conversation-history-integrity.mjs
 * Env:  GNN_APP_EXE (optional), GNN_MSEDGEDRIVER (optional)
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

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[history-integrity]';
const MSEDGEDRIVER = process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_history_integrity_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const FAKE_PORT = 15600 + (process.pid % 200);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;

const ALPHA = 'Project Alpha';
const BRAVO = 'Project Bravo';
const PORTFOLIO_ID = 'default-main-chat';

const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fakeModelBase: FAKE_BASE,
  checks: [],
  snapshots: {},
  turns: [],
};

let session = null;
let fakeServer = null;
let failed = 0;

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 600) });
  if (!ok) failed += 1;
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` :: ${detail}` : ''}`);
}

async function waitFor(fn, ms, label) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      if (await fn()) return true;
    } catch {
      /* retry */
    }
    await sleep(250);
  }
  throw new Error(`timeout: ${label}`);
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

async function mountReady(driver) {
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    90000,
    'app mount'
  );
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    25000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(700);
  }
}

// ── The durable truth ────────────────────────────────────────────────────────
/**
 * Every conversation row, with each message's stable identity and the
 * conversation that OWNS it. `owner` is the durable ownership stamp; `eff`
 * is the effective project the turn resolved to. They are deliberately
 * different facts and the acceptance asserts on both.
 */
function readConversations() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  let rows = [];
  try {
    rows = db.prepare('SELECT id, project_id, messages FROM ai_conversations').all();
  } finally {
    db.close();
  }
  return rows
    .map((row) => {
      let parsed = [];
      try {
        parsed = JSON.parse(row.messages);
      } catch {
        parsed = [];
      }
      return {
        id: String(row.id),
        rowProjectId: row.project_id ?? null,
        messages: (Array.isArray(parsed) ? parsed : []).map((m, i) => ({
          index: i,
          role: String(m?.role ?? ''),
          kind: m?.kind ?? null,
          messageId: typeof m?.messageId === 'string' ? m.messageId : null,
          effectiveProjectId: typeof m?.projectId === 'string' ? m.projectId : null,
          owner: m?.conversationProjectId === undefined ? 'UNSTAMPED' : m.conversationProjectId,
          content: String(m?.content ?? '').slice(0, 80),
        })),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function snapshot(step) {
  const rows = readConversations();
  report.snapshots[step] = rows;
  console.log(`${TAG} durable @ ${step}: ${JSON.stringify(rows.map((r) => ({ id: r.id, n: r.messages.length })))}`);
  return rows;
}

const rowById = (rows, id) => rows.find((r) => r.id === id);
const idsOf = (row) => (row ? row.messages.map((m) => m.messageId) : []);

// ── Turns ────────────────────────────────────────────────────────────────────
async function ask(driver, text) {
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 25000, 'chat input missing');
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const started = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 20000, message: 'turn start' });
  await waitFor(async () => (await ta.getAttribute('disabled')) === null, 180000, 'turn end');
  await sleep(1600);
  const answer = await driver.executeScript(
    "const n=[...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')]; return n.length?n[n.length-1].innerText:'';"
  );
  report.turns.push({ text, elapsedMs: Date.now() - started, head: String(answer).slice(0, 120) });
  return answer;
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(2500);
  await openAtlas(driver);
  await sleep(900);
}

async function fakeQueue(text) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ responses: Array.from({ length: 12 }, () => text) }),
  });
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

async function main() {
  if (!existsSync(APP_EXE)) throw new Error(`build the app first: ${APP_EXE}`);
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(WEBVIEW_PROFILE, { recursive: true });

  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(`${FAKE_BASE}/__test__/requests`)).ok) break;
    } catch {
      /* wait */
    }
    await sleep(100);
  }
  await fakeQueue('OK');

  try {
    session = await startSession('history-integrity-1');
    let driver = session.driver;
    await mountReady(driver);

    // Deterministic local mode: no cloud provider, no external network.
    await invoke(driver, 'settings_update', {
      data: {
        aiProvider: 'ollama',
        autonomousAgentEnabled: false,
        inboxWatchEnabled: false,
        calendarWatchEnabled: false,
      },
    });
    await driver.executeScript(`
      const key='gunnars-ai-settings';
      const parsed=JSON.parse(localStorage.getItem(key)||'{"state":{},"version":32}');
      Object.assign(parsed.state,{aiProvider:'ollama',autonomousAgentEnabled:false,inboxWatchEnabled:false,calendarWatchEnabled:false});
      localStorage.setItem(key, JSON.stringify(parsed));
      localStorage.removeItem('kb-selection');`);
    await driver.navigate().refresh();
    await mountReady(driver);
    await openAtlas(driver);

    const alpha = await invoke(driver, 'project_create', { data: { name: ALPHA, status: 'active' } });
    const bravo = await invoke(driver, 'project_create', { data: { name: BRAVO, status: 'active' } });
    if (!alpha?.id || !bravo?.id) throw new Error('synthetic projects were not created');
    await invoke(driver, 'task_create', {
      data: {
        projectId: alpha.id,
        title: 'Alpha — steypa grunn',
        status: 'todo',
        assignee: 'Anna Jónsdóttir',
        dueDate: Date.now() + 86400000,
      },
    });
    await invoke(driver, 'task_create', {
      data: {
        projectId: bravo.id,
        title: 'Bravo — frágangur',
        status: 'todo',
        assignee: 'Björn Sveinsson',
        dueDate: Date.now() + 86400000,
      },
    });
    const ALPHA_ROW = `${PORTFOLIO_ID}::${alpha.id}`;
    const BRAVO_ROW = `${PORTFOLIO_ID}::${bravo.id}`;
    report.projects = { alpha: alpha.id, bravo: bravo.id };

    // ── 1. Three portfolio turns, every one naming Alpha ───────────────────
    await ask(driver, 'Give me a complete briefing on Project Alpha.');
    await ask(driver, 'What is the status of Project Alpha?');
    await ask(driver, 'Review Project Alpha and identify potentially unresolved meeting actions.');
    let rows = snapshot('1. after three portfolio turns');
    const portfolio = rowById(rows, PORTFOLIO_ID);
    check(
      '1. the portfolio conversation holds the three turns it was given',
      portfolio?.messages.length === 6,
      `messages=${portfolio?.messages.length}`
    );
    const portfolioIds = idsOf(portfolio);
    check(
      '1b. every durable message has a stable id',
      portfolioIds.length === 6 && portfolioIds.every((id) => typeof id === 'string' && id),
      JSON.stringify(portfolioIds)
    );
    check(
      '1c. a portfolio turn that NAMES a project is still owned by the portfolio',
      (portfolio?.messages ?? []).every((m) => m.owner === null),
      JSON.stringify((portfolio?.messages ?? []).map((m) => m.owner))
    );

    // ── 2. Open Alpha: its conversation must be EMPTY of portfolio history ──
    await go(driver, `#/projects/${alpha.id}`);
    await ask(driver, 'Give me a complete briefing on Project Alpha.');
    rows = snapshot('2. after one Alpha-page turn');
    const alphaRow = rowById(rows, ALPHA_ROW);
    check(
      '2. the Alpha conversation contains ONLY its own turn (no portfolio copies)',
      alphaRow?.messages.length === 2,
      `messages=${alphaRow?.messages.length}`
    );
    const alphaIds = idsOf(alphaRow);
    check(
      '2b. no portfolio message id was copied into the Alpha conversation',
      alphaIds.every((id) => !portfolioIds.includes(id)),
      `alpha=${JSON.stringify(alphaIds)} portfolio=${JSON.stringify(portfolioIds)}`
    );
    check(
      '2c. the portfolio transcript is unchanged by the Alpha turn',
      JSON.stringify(idsOf(rowById(rows, PORTFOLIO_ID))) === JSON.stringify(portfolioIds),
      `now=${JSON.stringify(idsOf(rowById(rows, PORTFOLIO_ID)))}`
    );

    // ── 3. Back to the portfolio: the earlier turns must survive ───────────
    await go(driver, '#/');
    await ask(driver, 'What is the status of Project Alpha?');
    rows = snapshot('3. after returning to the portfolio');
    const portfolioAfter = rowById(rows, PORTFOLIO_ID);
    check(
      '3. the portfolio kept the original six messages and appended the new turn',
      portfolioAfter?.messages.length === 8,
      `messages=${portfolioAfter?.messages.length}`
    );
    check(
      '3b. every earlier portfolio message kept its exact identity and order',
      JSON.stringify(idsOf(portfolioAfter).slice(0, 6)) === JSON.stringify(portfolioIds),
      JSON.stringify(idsOf(portfolioAfter))
    );

    // ── 4. Cross the model-window threshold (this is where truncation bit) ─
    await ask(driver, 'Give me a complete briefing on Project Alpha.');
    rows = snapshot('4. after a fifth portfolio turn');
    const portfolioLong = rowById(rows, PORTFOLIO_ID);
    check(
      '4. a longer conversation is not truncated on save',
      portfolioLong?.messages.length === 10,
      `messages=${portfolioLong?.messages.length}`
    );
    check(
      '4b. no earlier message was dropped',
      JSON.stringify(idsOf(portfolioLong).slice(0, 6)) === JSON.stringify(portfolioIds),
      JSON.stringify(idsOf(portfolioLong))
    );

    // ── 5. Bravo is a third, distinct conversation ─────────────────────────
    await go(driver, `#/projects/${bravo.id}`);
    await ask(driver, 'Give me a complete briefing on Project Bravo.');
    rows = snapshot('5. after one Bravo-page turn');
    const bravoRow = rowById(rows, BRAVO_ROW);
    check(
      '5. the Bravo conversation holds only its own turn',
      bravoRow?.messages.length === 2,
      `messages=${bravoRow?.messages.length}`
    );
    check(
      '5b. Bravo inherited neither the portfolio nor Alpha history',
      idsOf(bravoRow).every((id) => !portfolioIds.includes(id) && !alphaIds.includes(id)),
      JSON.stringify(idsOf(bravoRow))
    );

    // ── 6. Alpha → Bravo → Alpha restores each conversation ────────────────
    await go(driver, `#/projects/${alpha.id}`);
    const alphaDom = await driver.executeScript('return document.body.innerText;');
    rows = snapshot('6. back on the Alpha page');
    check(
      '6. returning to Alpha shows the Alpha conversation, not the portfolio',
      idsOf(rowById(rows, ALPHA_ROW)).length === 2 &&
        (alphaDom.includes(ALPHA) || alphaDom.includes('Project:')),
      `messages=${idsOf(rowById(rows, ALPHA_ROW)).length}`
    );

    // ── 7. No message appears in two conversations ─────────────────────────
    const allIds = [];
    for (const row of rows) for (const id of idsOf(row)) if (id) allIds.push(id);
    check(
      '7. no message id appears in more than one conversation',
      new Set(allIds).size === allIds.length,
      `${allIds.length} ids / ${new Set(allIds).size} unique`
    );

    // ── 8. Restart: every conversation resumes with the same identities ────
    const beforeRestart = snapshot('8. before restart');
    await session.stop();
    session = null;
    session = await startSession('history-integrity-2');
    driver = session.driver;
    await mountReady(driver);
    await openAtlas(driver);
    await sleep(2500);
    const afterRestart = snapshot('8. after restart');
    check(
      '8. every conversation resumes with exactly the same message ids',
      JSON.stringify(afterRestart.map((r) => ({ id: r.id, ids: idsOf(r) }))) ===
        JSON.stringify(beforeRestart.map((r) => ({ id: r.id, ids: idsOf(r) }))),
      JSON.stringify(afterRestart.map((r) => ({ id: r.id, n: r.messages.length })))
    );
    check(
      '8b. the portfolio transcript survived the restart complete',
      rowById(afterRestart, PORTFOLIO_ID)?.messages.length === 10,
      `messages=${rowById(afterRestart, PORTFOLIO_ID)?.messages.length}`
    );

    // ── 9. Explicit Clear is final, and survives a restart ─────────────────
    await go(driver, `#/projects/${bravo.id}`);
    await openAtlas(driver);
    const clearBtn = await driver.wait(
      until.elementLocated(By.css('[data-testid="atlas-clear"]')),
      20000,
      'Clear control not found'
    );
    // A Radix trigger opens on pointerdown, so a synthetic click() does nothing.
    await clearBtn.click();
    const dialog = await driver.wait(
      until.elementLocated(By.css('[role="alertdialog"]')),
      15000,
      'Clear confirmation did not open'
    );
    const dialogButtons = await dialog.findElements(By.css('button'));
    await dialogButtons[dialogButtons.length - 1].click();
    await waitFor(
      async () => (readConversations().find((r) => r.id === BRAVO_ROW)?.messages.length ?? 0) === 0,
      30000,
      'the Bravo conversation was not durably cleared'
    );
    rows = snapshot('9. after clearing the Bravo conversation');
    check(
      '9. an explicit Clear durably empties that conversation only',
      rowById(rows, BRAVO_ROW)?.messages.length === 0 &&
        rowById(rows, ALPHA_ROW)?.messages.length === 2 &&
        rowById(rows, PORTFOLIO_ID)?.messages.length === 10,
      JSON.stringify(rows.map((r) => ({ id: r.id, n: r.messages.length })))
    );

    await session.stop();
    session = null;
    session = await startSession('history-integrity-3');
    driver = session.driver;
    await mountReady(driver);
    await go(driver, `#/projects/${bravo.id}`);
    rows = snapshot('9b. after restart following the clear');
    check(
      '9b. the cleared conversation stays cleared after a restart',
      rowById(rows, BRAVO_ROW)?.messages.length === 0,
      `messages=${rowById(rows, BRAVO_ROW)?.messages.length}`
    );

    // ── 10. A cleared conversation resumes with ONLY the new turn ──────────
    await ask(driver, 'Give me a complete briefing on Project Bravo.');
    rows = snapshot('10. after a turn in the cleared conversation');
    const bravoAfterClear = rowById(rows, BRAVO_ROW);
    check(
      '10. the cleared conversation holds only the new turn',
      bravoAfterClear?.messages.length === 2,
      `messages=${bravoAfterClear?.messages.length}`
    );
    check(
      '10b. no pre-clear message was resurrected',
      idsOf(bravoAfterClear).every((id) => !idsOf(bravoRow).includes(id)),
      JSON.stringify(idsOf(bravoAfterClear))
    );
    check(
      '10c. the other conversations were untouched by the clear and the new turn',
      rowById(rows, ALPHA_ROW)?.messages.length === 2 &&
        rowById(rows, PORTFOLIO_ID)?.messages.length === 10,
      JSON.stringify(rows.map((r) => ({ id: r.id, n: r.messages.length })))
    );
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
    report.failed = failed;
    report.passed = report.checks.filter((c) => c.ok).length;
    report.finishedAt = new Date().toISOString();
    const out = join(REPO, 'docs', 'acceptance-evidence', '2026-11-01-one-atlas-conversation-history');
    mkdirSync(out, { recursive: true });
    writeFileSync(
      join(out, process.env.GNN_EVIDENCE_FILE || 'conversation-history-integrity.json'),
      JSON.stringify(report, null, 2)
    );
    console.log(`${TAG} ${report.passed}/${report.checks.length} passed (failed=${failed})`);
    console.log(`${TAG} evidence: ${out}`);
    console.log(`${TAG} isolated root kept: ${ROOT}`);
    if (failed > 0) process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(`${TAG} FATAL`, e);
  process.exitCode = 1;
});
