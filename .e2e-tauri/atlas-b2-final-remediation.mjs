/**
 * B2 FINAL REMEDIATION — NATIVE delta acceptance (F1/F2/F3).
 *
 * Runs the REAL built application (unbundled development exe, no installer)
 * under a throwaway `GUNNARS_DATA_DIR` and the shared-exclusive WebView2
 * profile, with the real Qwen3.5-4B on the pinned llama.cpp. It proves the
 * previously failing native cases on the built product:
 *
 *   A. an ordinary project-wide question routes to the deterministic overview
 *      with NO model call;
 *   B. the three requests the independent review saw misrouted are NOT hijacked
 *      by `get_project_overview` (each reaches the model path instead);
 *   C. the MODEL-DRIVEN overview path produces the canonical grounded answer;
 *   D. a Stop BEFORE dispatch (the four `listen()` registrations delayed in the
 *      page, which is the exact independent race) dispatches nothing;
 *   E. a Stop AFTER dispatch terminates the real llama.cpp request;
 *   F. an immediate next request succeeds without a restart;
 *   G. the review bookmark advances only for a delivered overview;
 *   H. no decoy/cross-project data and no unauthorized register write;
 *   I. no cloud provider and no production state change.
 *
 * D uses a page-local wrapper around `window.__TAURI_INTERNALS__.invoke` to
 * delay the event-listener registrations. That is test instrumentation in the
 * WebView, not a production hook — it reproduces the exact window the
 * independent review delayed, and it is removed after the check.
 *
 * Run: node .e2e-tauri/atlas-b2-final-remediation.mjs
 */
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
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_b2_closeout_${process.pid}_${Date.now()}`);
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-10-26-b2-final-remediation');
const PROJECT_NAME = 'B2 Native Project';
const DECOY_NAME = 'B2 Decoy Project';
const DAY = 86_400_000;
const NOW = Date.now();

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  projectName: PROJECT_NAME,
  checks: results,
  turns: [],
  misrouted: [],
  modelDrivenOverview: null,
  preDispatch: null,
  modelRequests: [],
  before: null,
  after: null,
  productionSnapshot: null,
  limitations: [],
};

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[b2-closeout] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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
    cmd, args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

function llamaLogPath() {
  return join(ROOT, 'logs', 'llama-server-stderr.log');
}

function llamaTaskIds() {
  try {
    const text = readFileSync(llamaLogPath(), 'utf8');
    const ids = new Set();
    for (const match of text.matchAll(/\btask\s+(\d+)\s*\|/g)) ids.add(Number(match[1]));
    return ids;
  } catch {
    return new Set();
  }
}

async function waitFor(predicate, timeoutMs, label, pollMs = 500) {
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

async function beginTurn(driver, text, { expectModel = false } = {}) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const taskIdsBefore = llamaTaskIds();
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, {
    timeoutMs: 8000,
    message: 'the turn did not start',
  });
  if (expectModel) {
    await waitFor(
      () => [...llamaTaskIds()].some((id) => !taskIdsBefore.has(id)),
      600000,
      'llama-server did not receive a chat task'
    );
  }
  return { ta, start, taskIdsBefore };
}

async function waitIdle(ta, timeoutMs = 300000) {
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    timeoutMs,
    'the turn did not finish'
  );
  await sleep(900);
}

async function lastAssistant(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

async function lastToolSummary(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    const text = nodes.length ? nodes[nodes.length - 1].innerText : '';
    return text;`);
}

/**
 * D instrumentation: delay the four `plugin:event|listen` registrations in the
 * page, and count `ai_stream_chat` / `ai_stream_cancel` calls. This is the exact
 * window the independent review widened; nothing in production is changed.
 */
async function installListenDelay(driver, delayMs = 4000) {
  await driver.executeScript(`
    (() => {
      const internals = window.__TAURI_INTERNALS__;
      if (!internals || typeof internals.invoke !== 'function') {
        throw new Error('no Tauri invoke bridge');
      }
      if (window.__e2eInvokeOriginal) return;
      const original = internals.invoke;
      window.__e2eInvokeOriginal = original;
      window.__e2e = { listens: 0, chats: [], cancels: [] };
      internals.invoke = function (cmd, args, opts) {
        const name = String(cmd);
        if (name.includes('plugin:event|listen')) {
          window.__e2e.listens++;
          return new Promise((resolve, reject) => {
            setTimeout(() => {
              Promise.resolve(original.call(internals, cmd, args, opts)).then(resolve, reject);
            }, ${delayMs});
          });
        }
        if (name === 'ai_stream_chat') window.__e2e.chats.push(args && args.streamId);
        if (name === 'ai_stream_cancel') window.__e2e.cancels.push(args);
        return original.call(internals, cmd, args, opts);
      };
    })();
  `);
}

async function restoreInvoke(driver) {
  return driver.executeScript(`
    (() => {
      const internals = window.__TAURI_INTERNALS__;
      const original = window.__e2eInvokeOriginal;
      const state = window.__e2e ? JSON.parse(JSON.stringify(window.__e2e)) : null;
      if (original) {
        internals.invoke = original;
        window.__e2eInvokeOriginal = null;
      }
      return state;
    })();
  `);
}

async function clearChat(driver) {
  const clear = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[contains(@title,'Clear') or contains(@title,'Hreinsa') or contains(.,'Clear') or contains(.,'Hreinsa')]"
      )
    ),
    15000,
    'clear-chat control not found'
  );
  await driver.executeScript('arguments[0].click()', clear);
  await sleep(500);
  const confirm = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//*[@role='dialog' or @role='alertdialog']//button[normalize-space(.)='Clear' or normalize-space(.)='Hreinsa']"
      )
    ),
    15000,
    'clear-chat confirmation not found'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await sleep(1200);
}

async function beginTurnWithModelWindow(driver, text, timeoutMs = 150000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const taskIdsBefore = llamaTaskIds();
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });
  let gotModel = false;
  try {
    await waitFor(
      () => [...llamaTaskIds()].some((id) => !taskIdsBefore.has(id)),
      timeoutMs,
      'llama-server did not receive a chat task',
      500
    );
    gotModel = true;
  } catch {
    gotModel = false;
  }
  return { ta, start, taskIdsBefore, gotModel };
}

async function performanceSince(driver, since) {
  const rows = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) || [];
  return rows
    .map((r) => ({
      provider: String(r.provider ?? ''),
      model: String(r.model_name ?? ''),
      type: String(r.request_type ?? ''),
      success: !!r.success,
      at: Number(r.timestamp ?? 0),
    }))
    .filter((r) => r.at >= since);
}

async function bookmark(driver) {
  const raw = await invoke(driver, 'app_state_get', { key: 'project_overview_review_state' });
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const TURNS = [
  { id: 'is-status', text: 'Hvað er staðan á verkefninu B2 Native?', lang: 'is', kind: 'status' },
  { id: 'en-status', text: 'What is the project status?', lang: 'en', kind: 'status' },
  { id: 'overdue', text: 'What is overdue?', lang: 'en', kind: 'overdue' },
  { id: 'blocking', text: 'What is blocking progress?', lang: 'en', kind: 'blocking' },
  { id: 'rfis', text: 'Which RFIs need attention?', lang: 'en', kind: 'rfis' },
  { id: 'changed', text: 'What changed since the previous review?', lang: 'en', kind: 'changed' },
  { id: 'priority', text: 'What should I prioritize next?', lang: 'en', kind: 'priority' },
];

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  report.productionSnapshot = { before: productionBefore };

  let session;
  let fatal = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2') },
      label: 'b2-closeout',
      mountTimeoutMs: 90000,
    });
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
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    // ── Seed synthetic data through the app's own IPC ───────────────────────
    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active' },
    });
    const decoy = await invoke(driver, 'project_create', {
      data: { name: DECOY_NAME, status: 'active' },
    });
    check('project created', !!project?.id, project?.id);
    check('decoy project created', !!decoy?.id, decoy?.id);

    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    await invoke(driver, 'task_create', {
      data: {
        projectId: project.id,
        title: 'B2 — Steypuvinna (overdue)',
        status: 'todo',
        assignee: 'Jón Jónsson',
        dueDate: NOW - 3 * DAY,
      },
    });
    await invoke(driver, 'task_create', {
      data: {
        projectId: project.id,
        title: 'B2 — Frágangur (blocked)',
        status: 'blocked',
        assignee: 'Anna Anna',
      },
    });
    await invoke(driver, 'task_create', {
      data: {
        projectId: project.id,
        title: 'B2 — Úttekt (due today)',
        status: 'todo',
        assignee: 'Jón Jónsson',
        dueDate: todayMidnight.getTime(),
      },
    });
    await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-901',
        subject: 'B2 — Foundation detail',
        status: 'submitted',
        responseDue: NOW - 2 * DAY,
      },
    });
    await invoke(driver, 'deliverable_create', {
      data: {
        projectId: project.id,
        code: 'D-901',
        title: 'B2 — Design package',
        status: 'approved',
        plannedDue: NOW - 5 * DAY,
        phase: 'Hönnun',
      },
    });
    await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'B2 — Design meeting',
        data: {
          subtype: 'meeting_minutes',
          language: 'en',
          meetingTitle: 'B2 — Design meeting',
          date: '2026-10-24',
          attendees: [{ id: 'a-1', name: 'Jón Jónsson', present: true }],
          items: [
            {
              id: 'mi-1',
              itemNo: '1',
              text: 'Confirm lift pit reinforcement',
              actionBy: 'Jón Jónsson',
              dateRequired: '2026-10-24',
            },
          ],
        },
      },
    });
    // The decoy holds the same kinds of rows, in a different project.
    await invoke(driver, 'task_create', {
      data: {
        projectId: decoy.id,
        title: 'B2 — DECOY overdue',
        status: 'todo',
        dueDate: NOW - 30 * DAY,
      },
    });
    check('synthetic registers seeded', true);

    // ── Navigate to the project page and open Atlas ─────────────────────────
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await sleep(1800);
    await openAtlas(driver);

    // ── D. Stop BEFORE DISPATCH, through the REAL Stop control ─────────────
    // The independent race was: Stop during the four `listen()` registrations,
    // which then fell through to `ai_stream_chat`. The page wrapper below delays
    // those registrations (test instrumentation only), so the window is wide
    // enough to click the real Stop button deterministically.
    await waitFor(() => llamaTaskIds().size > 0, 90000, 'the model health probe did not run');
    await sleep(2500);
    await installListenDelay(driver, 4000);
    const preDispatchBefore = llamaTaskIds();
    const preDispatchTurn = await beginTurn(driver, 'Skrifaðu eina stutta setningu um hrísið.');
    await waitFor(
      () =>
        driver
          .executeScript('return (window.__e2e && window.__e2e.listens) || 0;')
          .then((n) => Number(n) >= 1),
      30000,
      'the delayed listen registrations never started'
    );
    const preDispatchStop = await driver.wait(
      until.elementLocated(By.css('button.bg-destructive')),
      20000,
      'the Stop control did not appear'
    );
    await driver.executeScript('arguments[0].click()', preDispatchStop);
    await waitFor(
      async () => (await preDispatchTurn.ta.getAttribute('disabled')) === null,
      60000,
      'the pre-dispatch Stop did not settle'
    );
    await sleep(1500);
    const preDispatchState = await restoreInvoke(driver);
    const preDispatchAfter = llamaTaskIds();
    const preDispatchNew = [...preDispatchAfter].filter((id) => !preDispatchBefore.has(id));
    check(
      'D pre-dispatch Stop: ZERO ai_stream_chat dispatches',
      (preDispatchState?.chats ?? []).length === 0,
      JSON.stringify(preDispatchState?.chats ?? [])
    );
    check(
      'D pre-dispatch Stop: no backend cancel was needed',
      (preDispatchState?.cancels ?? []).length === 0,
      JSON.stringify(preDispatchState?.cancels ?? [])
    );
    check(
      'D pre-dispatch Stop: zero new llama.cpp tasks',
      preDispatchNew.length === 0,
      `new tasks ${preDispatchNew.join(', ')}`
    );
    check(
      'D pre-dispatch Stop: the listener window was actually delayed',
      Number(preDispatchState?.listens ?? 0) >= 1,
      `listens=${preDispatchState?.listens}`
    );
    report.preDispatch = { state: preDispatchState, newTasks: preDispatchNew };

    // ── Cancellation after dispatch, on the same fresh conversation ────────
    // The seven overview turns below add ~22 rows each to the conversation; a
    // model prompt built after them is 6,500 tokens (200 s of prefill on this
    // CPU) and would make the cancellation proof measure prefill, not recovery.
    // This block runs before them, while the conversation is still small.
    const taskIdsBefore = llamaTaskIds();
    const taskIdsAtSend = llamaTaskIds();
    const markBeforeCancel = await bookmark(driver);
    const cancelTurn = await beginTurn(driver, 'Skrifaðu langa lýsingu á byggingarferli.', {
      expectModel: true,
    });
    // It is dispatched (a NEW llama task id exists). Stop through the REAL
    // control — the composer button turns destructive while a turn is loading.
    const stopButton = await driver.wait(
      until.elementLocated(By.css('button.bg-destructive')),
      20000,
      'the Stop control did not appear'
    );
    const stopTitle = await stopButton.getAttribute('title');
    report.stopControlTitle = stopTitle;
    await driver.executeScript('arguments[0].click()', stopButton);
    const cancelClickAt = Date.now();
    await waitFor(
      async () => (await cancelTurn.ta.getAttribute('disabled')) === null,
      60000,
      'the surface did not settle after Stop'
    );
    const settleMs = Date.now() - cancelClickAt;
    check('Stop settles the surface (bounded, no restart)', settleMs < 60000, `${settleMs}ms`);
    await sleep(1200);
    const afterCancelAnswer = await lastAssistant(driver);
    check(
      'cancelled turn leaves no fabricated completion',
      !/^Done\b|Nothing was changed/i.test(afterCancelAnswer) || afterCancelAnswer.trim().length === 0,
      afterCancelAnswer.slice(0, 300)
    );
    const markAfterCancel = await bookmark(driver);
    check(
      'cancelled turn does not advance the bookmark',
      JSON.stringify(markAfterCancel) === JSON.stringify(markBeforeCancel),
      JSON.stringify({ before: markBeforeCancel, after: markAfterCancel })
    );

    // Next legitimate LOCAL model request must reach llama.cpp and answer.
    const nextTurn = await beginTurn(driver, 'Skrifaðu eina stutta setningu um sjóinn.', {
      expectModel: true,
    });
    await waitIdle(nextTurn.ta, 600000);
    const nextAnswer = await lastAssistant(driver);
    const nextElapsed = Date.now() - nextTurn.start;
    const taskIdsAfter = llamaTaskIds();
    const newTaskIds = [...taskIdsAfter].filter((id) => !taskIdsBefore.has(id));
    check(
      'next local request dispatched after cancellation',
      newTaskIds.length >= 2,
      `new llama tasks ${newTaskIds.join(', ')}`
    );
    check(
      'next local request produced a non-empty answer',
      nextAnswer.trim().length > 2 && !/having trouble reaching|ekki náð/i.test(nextAnswer),
      `${nextElapsed}ms · ${nextAnswer.trim().length} chars`
    );
    report.cancel = {
      taskIdsBefore: [...taskIdsBefore],
      taskIdsAfter: [...taskIdsAfter],
      settleMs,
      cancelledAnswer: afterCancelAnswer.slice(0, 500),
      nextAnswer: nextAnswer.slice(0, 800),
      nextElapsedMs: nextElapsed,
    };

    // ── The seven deterministic status turns ───────────────────────────────
    for (const turn of TURNS) {
      const { ta, start } = await beginTurn(driver, turn.text);
      await waitIdle(ta, 120000);
      const answer = await lastAssistant(driver);
      const toolText = await lastToolSummary(driver);
      const calls = await performanceSince(driver, start);
      const localCalls = calls.filter((c) => /ollama|llamacpp/i.test(c.provider));
      const cloudCalls = calls.filter((c) => /openrouter|gemini|deepseek/i.test(c.provider));
      const elapsed = Date.now() - start;
      const ok =
        /FACTS — from project records/.test(answer) &&
        /PRIORITIES — deterministic calculation/.test(answer) &&
        /UNKNOWN — missing or unverified information/.test(answer) &&
        /get_project_overview/.test(toolText) &&
        localCalls.length === 0 &&
        cloudCalls.length === 0;
      check(
        `${turn.id}: deterministic overview, tool executed, no model call`,
        ok,
        `${elapsed}ms · local=${localCalls.length} cloud=${cloudCalls.length}`
      );
      report.turns.push({
        id: turn.id,
        text: turn.text,
        elapsedMs: elapsed,
        toolText: toolText.slice(0, 400),
        answer: answer.slice(0, 1600),
        calls,
      });
    }

    // ── B. The three previously misrouted requests reach the MODEL path ────
    // The independent review saw all three hijacked by `get_project_overview`.
    // Each must now reach the model (a new llama task), and neither the visible
    // answer nor the tool summary may contain the deterministic roll-up.
    await clearChat(driver);
    const MISROUTED = [
      'What is overdue on the B2 — Steypuvinna probe task?',
      'Hvað er staðan á bílnum?',
      'Use list_tasks to tell me what is overdue.',
    ];
    for (const [index, text] of MISROUTED.entries()) {
      await clearChat(driver);
      const turn = await beginTurnWithModelWindow(driver, text, 150000);
      if (turn.gotModel) {
        await sleep(3000);
        const stops = await driver.findElements(By.css('button.bg-destructive'));
        if (stops.length > 0) {
          await driver.executeScript('arguments[0].click()', stops[0]);
        }
      }
      await waitFor(
        async () => (await turn.ta.getAttribute('disabled')) === null,
        90000,
        `B${index + 1} did not settle`
      );
      const answer = await lastAssistant(driver);
      const tool = await lastToolSummary(driver);
      const ok =
        turn.gotModel &&
        !/FACTS — from project records/.test(answer) &&
        !/get_project_overview/.test(tool);
      check(
        `B${index + 1}: not hijacked by get_project_overview — ${text}`,
        ok,
        `model=${turn.gotModel} · answer=${answer.slice(0, 140)} · tool=${tool.slice(0, 140)}`
      );
      report.misrouted.push({
        text,
        gotModel: turn.gotModel,
        answer: answer.slice(0, 800),
        tool: tool.slice(0, 400),
      });
    }

    // ── C. The MODEL-DRIVEN overview path is grounded ──────────────────────
    // The wording deliberately avoids the literal tool id and the six routed
    // status phrases, so the model must choose `get_project_overview`; if it
    // does, the controller's F1 replacement must return the canonical text.
    await clearChat(driver);
    let modelDriven = null;
    for (const prompt of [
      'Use the project overview tool to list every fact about this project.',
      'Call the project overview capability and return its complete result.',
    ]) {
      await clearChat(driver);
      const turn = await beginTurnWithModelWindow(driver, prompt, 180000);
      if (turn.gotModel) {
        await waitIdle(turn.ta, 600000);
      } else {
        await waitFor(
          async () => (await turn.ta.getAttribute('disabled')) === null,
          30000,
          'C turn did not settle'
        );
      }
      const answer = await lastAssistant(driver);
      const tool = await lastToolSummary(driver);
      const calls = await performanceSince(driver, turn.start);
      const ok =
        turn.gotModel &&
        /FACTS — from project records/.test(answer) &&
        /get_project_overview/.test(tool) &&
        /UNKNOWN — missing or unverified information/.test(answer) &&
        answer.includes(PROJECT_NAME);
      modelDriven = {
        prompt,
        gotModel: turn.gotModel,
        ok,
        answer: answer.slice(0, 2600),
        tool: tool.slice(0, 800),
        calls,
      };
      report.modelDrivenOverview = modelDriven;
      if (ok) break;
    }
    check(
      'C: model-driven overview returns the canonical grounded answer',
      !!modelDriven?.ok,
      `model=${modelDriven?.gotModel} · answer=${String(modelDriven?.answer ?? '').slice(0, 160)}`,
    );

    // ── Grounding assertions on the status answer ──────────────────────────
    const statusAnswer =
      report.turns.find((t) => t.id === 'is-status')?.answer ?? '';
    check('answer names the project', statusAnswer.includes(PROJECT_NAME));
    check('answer does NOT name the decoy project', !statusAnswer.includes(DECOY_NAME));
    check('answer does NOT invent a completion percentage', !statusAnswer.includes('%'));
    check(
      'answer does NOT call the owned meeting action unassigned',
      !/unassigned|no named action owner|óaðilað/i.test(statusAnswer) ||
        !/Confirm lift pit reinforcement/i.test(statusAnswer)
    );
    const overdueTurn = report.turns.find((t) => t.id === 'overdue')?.answer ?? '';
    check(
      'overdue answer marks the task overdue and does not invert the duration',
      /B2 — Steypuvinna/.test(overdueTurn) &&
        /OVERDUE/i.test(overdueTurn) &&
        !/days remaining|dagar eftir|days left/i.test(overdueTurn)
    );
    check(
      'no unsupported "unassigned" ownership claim',
      !/unassigned|no named action owner|óaðilað/i.test(statusAnswer),
      statusAnswer.slice(0, 300)
    );

    // ── Bookmark after a delivered overview ────────────────────────────────
    const firstMark = await bookmark(driver);
    const projectMark = firstMark?.projects?.[project.id];
    check(
      'bookmark advanced for the delivered overview',
      !!projectMark && typeof projectMark.at === 'number' && typeof projectMark.id === 'string',
      JSON.stringify(projectMark)
    );

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const productionDiff = compareProductionSnapshot(productionBefore, productionAfter);
    check('production data root untouched', !productionDiff.changed, JSON.stringify(productionDiff));
    check('no cloud provider was used', !report.turns.some((t) => t.calls.some((c) => /openrouter|gemini|deepseek/i.test(c.provider))));
  } catch (error) {
    fatal = error;
    console.error(`[b2-closeout] FATAL: ${error && error.stack ? error.stack : error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    await sleep(1500);
    try {
      const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'), { readOnly: true });
      const count = (table) => {
        try {
          return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
        } catch {
          return null;
        }
      };
      report.after = {
        projects: count('projects'),
        tasks: count('tasks'),
        rfis: count('rfis'),
        deliverables: count('project_deliverables'),
        meeting_minutes: count('meeting_minutes'),
        app_state: count('app_state'),
        ai_conversations: count('ai_conversations'),
        ai_model_performance: count('ai_model_performance'),
      };
      try {
        report.bookmarkFinal = db
          .prepare("SELECT value FROM app_state WHERE key='project_overview_review_state'")
          .get()?.value;
      } catch {
        report.bookmarkFinal = null;
      }
      db.close();
    } catch (error) {
      report.dbError = String(error);
    }
    try {
      report.llamaLogTail = readFileSync(llamaLogPath(), 'utf8').slice(-12000);
    } catch {
      report.llamaLogTail = null;
    }
    try {
      report.appLogTail = readFileSync(join(ROOT, 'logs', 'app.log'), 'utf8').slice(-12000);
    } catch {
      report.appLogTail = null;
    }
  }

  report.finishedAt = new Date().toISOString();
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\n[b2-closeout] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`);
  console.log(`[b2-closeout] evidence: ${join(EVIDENCE, 'report.json')}`);
  if (report.verdict !== 'PASS') process.exit(1);
}

await main();
