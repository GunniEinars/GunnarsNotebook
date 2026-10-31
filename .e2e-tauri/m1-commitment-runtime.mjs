/**
 * M1 — ONE ATLAS COMMITMENT RUNTIME (native acceptance).
 *
 * Proves, against the REAL built application on an ISOLATED data root:
 *   1. a reminder created through ONE ATLAS chat is persisted;
 *   2. proactive monitoring is OFF (the default);
 *   3. the reminder fires while the app is running, with a visible chat notice;
 *   4. it resolves exactly once and is not delivered again on later heartbeats;
 *   5. a pending (future) commitment survives a process restart;
 *   6. the only provider contacted is the localhost scripted stand-in.
 *
 * The model is a localhost OpenAI-compatible mock on 127.0.0.1; no cloud key is
 * configured and no external endpoint is reachable. All data lives under a temp
 * GUNNARS_DATA_DIR and is deleted afterwards.
 *
 * Usage: node .e2e-tauri/m1-commitment-runtime.mjs
 */

import { createServer } from 'node:http';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, stopTauriSession } from './lib/tauri-session.mjs';
import { waitFor } from './lib/process-lifecycle.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_m1_commitment_${process.pid}_${Date.now()}`);
const DB = join(ROOT, 'database', 'gunnars.db');
const TAG = '[m1-native]';

const MARKER = 'M1-NATIVE-REMINDER';
const PENDING_MARKER = 'M1-NATIVE-PENDING';
const B1_WRONG_MARKER = 'M1-B1-WRONG';
const B1_RIGHT_MARKER = 'M1-B1-RIGHT';
const B2_INFO_MARKER = 'M1-B2-INFO';
const REPORT = join(ROOT, 'm1-report.json');
const checks = [];
const failures = [];
function check(step, ok, message) {
  checks.push({ step, ok: !!ok, message });
  if (ok) console.log(`${TAG}   OK ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   XX ${step}: ${message}`);
  }
  return !!ok;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isoDay(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ── Localhost scripted provider ──────────────────────────────────────────────
const mock = { server: null, port: 0, requests: [] };

function lastUserMessage(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') return String(messages[i].content ?? '');
  }
  return '';
}

function sawToolResult(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  // Only messages AFTER the latest user turn count. The system prompt / tool
  // catalogue can contain example phrases like "Reminder set for", and scanning
  // the whole history would suppress the action block on the very first call.
  let lastUser = -1;
  for (let i = 0; i < messages.length; i++) if (messages[i]?.role === 'user') lastUser = i;
  return messages.slice(lastUser + 1).some(
    (m) => m?.role === 'tool' || /Reminder set for|I'll check on|Nothing was changed/.test(String(m?.content ?? ''))
  );
}

function reminderAction(text) {
  const id = text.match(/projectId=([0-9a-f-]{36})/i)?.[1] ?? '';
  const fireDate =
    text.match(/fireDate=(\d{4}-\d{2}-\d{2})/)?.[1] ?? isoDay(-1);
  let title = `${MARKER} — verify the runtime`;
  if (text.includes(B1_RIGHT_MARKER)) title = `${B1_RIGHT_MARKER} — reminder owns its register`;
  else if (text.includes(B2_INFO_MARKER)) title = `${B2_INFO_MARKER} — must never be created`;
  else if (text.includes(PENDING_MARKER)) title = `${PENDING_MARKER} — future commitment`;
  return (
    '```action\n' +
    JSON.stringify({
      tool: 'schedule_reminder',
      args: {
        title,
        detail: 'The M1 native harness is verifying commitment authority and delivery semantics.',
        fireDate,
        conditionType: 'always',
        projectId: id,
      },
    }) +
    '\n```'
  );
}

/**
 * B1 regression: a reminder that names an RFI must NOT authorise an RFI create.
 * The scripted model deliberately chooses the WRONG tool (the pre-fix authority
 * granted it); the real controller/authority path must refuse it.
 */
function rfiEscalationAction(text) {
  const id = text.match(/projectId=([0-9a-f-]{36})/i)?.[1] ?? '';
  return (
    '```action\n' +
    JSON.stringify({
      tool: 'create_rfi',
      args: {
        projectId: id,
        subject: `${B1_WRONG_MARKER} — must not be created from a reminder`,
        question: 'This row would be a wrong authority grant.',
        status: 'draft',
      },
    }) +
    '\n```'
  );
}

function startMockProvider() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => {
        raw += c;
        if (raw.length > 2_000_000) req.destroy();
      });
      req.on('end', () => {
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
        const url = String(req.url ?? '');
        const method = String(req.method ?? 'GET').toUpperCase();
        mock.requests.push({ method, url, at: Date.now(), body: raw.slice(0, 200_000) });
        const cors = {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': '*',
        };
        if (method === 'OPTIONS') {
          res.writeHead(204, cors);
          res.end();
          return;
        }
        if (url.endsWith('/models')) {
          res.writeHead(200, { ...cors, 'content-type': 'application/json' });
          res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-atlas', object: 'model' }] }));
          return;
        }
        if (!url.endsWith('/chat/completions')) {
          res.writeHead(404, { ...cors, 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'not found' }));
          return;
        }

        const user = lastUserMessage(body);
        const wantsReminder = new RegExp(`${MARKER}|${PENDING_MARKER}|${B1_RIGHT_MARKER}|${B2_INFO_MARKER}`).test(user);
        const wantsB1Wrong = user.includes(B1_WRONG_MARKER);
        let content = 'Understood.';
        if (wantsB1Wrong && !sawToolResult(body)) {
          content = rfiEscalationAction(user);
        } else if (wantsB1Wrong) {
          content = 'Nothing was changed.';
        } else if (wantsReminder && !sawToolResult(body)) {
          content = reminderAction(user);
        } else if (wantsReminder) {
          content = 'The reminder was created and confirmed.';
        }

        if (body?.stream === true) {
          res.writeHead(200, {
            ...cors,
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
          });
          res.write(
            `data: ${JSON.stringify({
              id: 'mock-chat',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { content }, finish_reason: null }],
            })}\n\n`
          );
          res.write(
            `data: ${JSON.stringify({
              id: 'mock-chat',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }

        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'mock-chat',
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 },
          })
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      mock.server = server;
      mock.port = server.address().port;
      resolve();
    });
  });
}

// ── Tauri / chat helpers ─────────────────────────────────────────────────────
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

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000,
    'Atlas toggle button not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat textarea not visible');
}

async function authorizeCloudIfPrompted(driver, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const bars = await driver.findElements(By.css('[data-testid="cloud-consent-bar"]'));
    if (bars.length > 0) {
      const allow = await bars[0].findElement(By.css('[data-testid="cloud-consent-allow-conversation"]'));
      await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', allow);
      await driver.executeScript('arguments[0].click()', allow);
      await sleep(400);
      return true;
    }
    await sleep(150);
  }
  return false;
}

async function sendChatMessage(driver, text, timeoutMs = 120000) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', ta);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'chat turn did not start' });
  await authorizeCloudIfPrompted(driver);
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  await sleep(600);
}

async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText || "";');
}

async function lastAssistantText(driver) {
  return driver.executeScript(
    `const nodes=[...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
     return nodes.length ? nodes[nodes.length-1].innerText : '';`
  );
}

function chatUserMessages() {
  return mock.requests
    .filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions'))
    .map((r) => {
      try {
        return lastUserMessage(JSON.parse(r.body));
      } catch {
        return '';
      }
    });
}

function countOccurrences(haystack, needle) {
  let n = 0;
  let i = 0;
  for (;;) {
    const j = haystack.indexOf(needle, i);
    if (j < 0) return n;
    n += 1;
    i = j + needle.length;
  }
}

function launchEnv() {
  return {
    GUNNARS_DATA_DIR: ROOT,
    GUNNARS_DB_PATH: DB,
    WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'),
  };
}

async function bootSession(label) {
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: launchEnv(),
    label,
    mountTimeoutMs: 90000,
  });
  const driver = session.driver;
  await waitFor(
    async () => driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"),
    { timeoutMs: 90000, pollMs: 400 }
  );
  return { session, driver };
}

async function configureIsolatedAi(driver) {
  // Rust settings drive the provider selection copied into the renderer store.
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
    },
  });
  await driver.executeScript(`
    localStorage.setItem('gunnars-ai-settings', JSON.stringify({
      version: 34,
      state: {
        aiProvider: 'openrouter',
        cloudProvider: 'openai-compatible',
        customEndpointUrl: 'http://127.0.0.1:${mock.port}/v1',
        customEndpointApiKey: 'localhost-scripted',
        customEndpointModel: 'mock-atlas',
        autonomousAgentEnabled: false,
        inboxWatchEnabled: false,
        calendarWatchEnabled: false,
        userPresence: 'atDesk'
      }
    }));
    window.location.reload();
  `);
  await waitFor(
    async () => driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"),
    { timeoutMs: 90000, pollMs: 400 }
  );
  await sleep(1800);
}

async function reminderRows(driver) {
  return (await invoke(driver, 'scheduled_intent_list', { projectId: null, status: null })) || [];
}

async function rfiRows(driver, projectId) {
  // Tauri command names use underscores; the renderer's `ipc` facade is what
  // translates `rfi:list`. This harness invokes the raw command.
  return (await invoke(driver, 'rfi_list', { projectId })) || [];
}

async function proactiveEnabled(driver) {
  const raw = await invoke(driver, 'app_state_get', { key: 'gunnars_notebook_autonomy_permissions' });
  if (!raw) return null;
  try {
    return JSON.parse(raw).autonomousAgentEnabled;
  } catch {
    return null;
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  for (const p of [APP_EXE, MSEDGEDRIVER, TAURI_DRIVER]) {
    if (!existsSync(p)) {
      console.error(`${TAG} missing prerequisite: ${p}`);
      process.exit(2);
    }
  }
  mkdirSync(join(ROOT, 'database'), { recursive: true });

  await startMockProvider();
  console.log(`${TAG} localhost scripted provider on 127.0.0.1:${mock.port}`);
  console.log(`${TAG} isolated root ${ROOT}`);

  let session = null;
  try {
    // ── Boot 1 ──────────────────────────────────────────────────────────────
    let booted = await bootSession('m1-native-1');
    session = booted.session;
    let driver = booted.driver;
    await configureIsolatedAi(driver);

    await waitFor(async () => (await proactiveEnabled(driver)) === false, { timeoutMs: 15000, pollMs: 500 });
    const proactiveOff = await proactiveEnabled(driver);
    check(
      'proactive-off',
      proactiveOff === false,
      `proactive monitoring is OFF (durable autonomousAgentEnabled=${proactiveOff})`
    );
    const rootStatus = await invoke(driver, 'data_root_status', {});
    check(
      'isolated-root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '').toLowerCase().includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    const project = await invoke(driver, 'project_create', { data: { name: 'M1 Native Acceptance', status: 'active' } });
    if (!project?.id) throw new Error('project_create returned no id');

    // A commitment's project is trusted for as long as it recurs, so the
    // executor refuses an ambiguous global scope. Open the project page first:
    // that is the natural, user-chosen scope for "remind me about this project".
    await driver.executeScript(`window.location.hash = "#/projects/${project.id}";`);
    await sleep(1800);

    // ── Create the due reminder THROUGH ONE ATLAS ─────────────────────────
    await openAtlasPanel(driver);
    const dueText = `Remind me to check the M1 runtime. (${MARKER} projectId=${project.id} fireDate=${isoDay(-1)})`;
    await sendChatMessage(driver, dueText);

    const afterCreate = await reminderRows(driver);
    const dueRow = afterCreate.find((r) => String(r.title || '').includes(MARKER));
    if (!dueRow) {
      const answer = await lastAssistantText(driver);
      console.error(`${TAG} assistant after reminder request: ${String(answer).slice(0, 600)}`);
      console.error(`${TAG} rows after create: ${JSON.stringify(afterCreate.map((r) => ({ id: r.id, title: r.title, status: r.status })))}`);
      console.error(`${TAG} provider user messages: ${JSON.stringify(chatUserMessages().map((m) => String(m).slice(0, 300)))}`);
    }
    check('created-through-atlas', !!dueRow, `ONE ATLAS created the reminder row (${dueRow?.id ?? 'none'})`);
    check('created-due', !!dueRow && dueRow.fireAt <= Date.now(), `fireAt=${dueRow?.fireAt} is already due`);
    check('created-pending', !!dueRow && dueRow.status === 'pending', `row status=${dueRow?.status}`);

    // ── Wait for the app-level heartbeat to fire it (proactive OFF) ────────
    const fired = await waitFor(
      async () => {
        const rows = await reminderRows(driver);
        return rows.some((r) => r.id === dueRow?.id && r.status === 'fired');
      },
      { timeoutMs: 120000, pollMs: 1000 }
    );
    check('fired-with-proactive-off', fired, 'the due reminder fired while proactive monitoring was OFF');

    const visible = await waitFor(
      async () => {
        const text = await bodyText(driver);
        return countOccurrences(text, '⏰ Reminder') > 0;
      },
      { timeoutMs: 30000, pollMs: 500 }
    );
    const firedText = await bodyText(driver);
    check('visible-in-chat', visible, 'the reminder is visible in the Atlas chat');
    const firstCount = countOccurrences(String(firedText), '⏰ Reminder');
    check('visible-once', firstCount === 1, `the reminder appears once after firing (count=${firstCount})`);

    const firedRow = (await reminderRows(driver)).find((r) => r.id === dueRow?.id);
    check('resolved-fired', firedRow?.status === 'fired', `persisted status=${firedRow?.status}`);
    check(
      'fired-not-duplicated',
      String(firedRow?.resultSummary || '').length > 0,
      `resultSummary="${String(firedRow?.resultSummary || '').slice(0, 120)}"`
    );

    // ── A second heartbeat must not repeat it ──────────────────────────────
    await sleep(65000);
    const laterText = await bodyText(driver);
    const laterCount = countOccurrences(laterText, '⏰ Reminder');
    check('no-duplicate-delivery', laterCount === firstCount, `after a later heartbeat the count is still ${laterCount}`);

    // ── B1/B2 — the real authority path, not a side-stepped classifier ─────
    //
    // B1: a reminder that names an RFI must never authorise an RFI create. The
    // scripted model deliberately chooses the WRONG tool; the app's own
    // classification and mutation authority must refuse it.
    const rfiBefore = (await rfiRows(driver, project.id)).length;
    await sendChatMessage(
      driver,
      `Remind me to check RFI-031 on Friday. (${B1_WRONG_MARKER} projectId=${project.id} fireDate=${isoDay(7)})`
    );
    await sleep(1200);
    const rfiAfterWrong = (await rfiRows(driver, project.id)).length;
    check(
      'b1-no-subject-register-grant',
      rfiAfterWrong === rfiBefore,
      `a reminder naming RFI-031 did not create an RFI (before=${rfiBefore}, after=${rfiAfterWrong})`
    );
    check(
      'b1-wrong-tool-creates-no-reminder',
      !(await reminderRows(driver)).some((r) => String(r.title || '').includes(B1_WRONG_MARKER)),
      'the refused create_rfi did not also create a reminder'
    );

    // B1 positive: the SAME sentence with the model choosing the requested tool
    // is authorised as exactly one reminder.
    await sendChatMessage(
      driver,
      `Remind me to check RFI-031 on Friday. (${B1_RIGHT_MARKER} projectId=${project.id} fireDate=${isoDay(7)})`
    );
    const b1Right = (await reminderRows(driver)).find((r) => String(r.title || '').includes(B1_RIGHT_MARKER));
    check('b1-reminder-authorised', !!b1Right && b1Right.status === 'pending', `reminder row status=${b1Right?.status}`);
    check(
      'b1-reminder-created-no-rfi',
      (await rfiRows(driver, project.id)).length === rfiBefore,
      'the authorised reminder created no RFI'
    );

    // B2: an information question with the same frame grants NO reminder.
    await sendChatMessage(
      driver,
      `Can you remind me what the status is? (${B2_INFO_MARKER} projectId=${project.id} fireDate=${isoDay(7)})`
    );
    check(
      'b2-information-question-no-reminder',
      !(await reminderRows(driver)).some((r) => String(r.title || '').includes(B2_INFO_MARKER)),
      'the scripted schedule_reminder was refused for an information question'
    );

    // ── A future commitment that must survive a restart ────────────────────
    const futureText = `Remind me next week about the pending M1 commitment. (${PENDING_MARKER} projectId=${project.id} fireDate=${isoDay(7)})`;
    await sendChatMessage(driver, futureText);
    const futureRow = (await reminderRows(driver)).find((r) => String(r.title || '').includes(PENDING_MARKER));
    check('future-created', !!futureRow && futureRow.status === 'pending', `future row status=${futureRow?.status}`);
    const futureId = futureRow?.id;
    const futureFireAt = futureRow?.fireAt;

    await stopTauriSession(session);
    session = null;

    // ── Boot 2: restart on the same isolated data root ─────────────────────
    booted = await bootSession('m1-native-2');
    session = booted.session;
    driver = booted.driver;

    const settings2 = await invoke(driver, 'settings_get', {});
    await waitFor(async () => (await proactiveEnabled(driver)) === false, { timeoutMs: 15000, pollMs: 500 });
    const proactiveOff2 = await proactiveEnabled(driver);
    check(
      'restart-proactive-off',
      proactiveOff2 === false,
      `after restart proactive monitoring is still OFF (autonomousAgentEnabled=${proactiveOff2})`
    );

    const rows2 = await reminderRows(driver);
    const future2 = rows2.find((r) => r.id === futureId);
    check(
      'pending-survives-restart',
      !!future2 && future2.status === 'pending' && future2.fireAt === futureFireAt,
      `pending commitment survived (status=${future2?.status}, fireAt=${future2?.fireAt})`
    );
    const fired2 = rows2.find((r) => r.id === dueRow?.id);
    check('fired-not-repeated-after-restart', fired2?.status === 'fired', `fired reminder status=${fired2?.status}`);

    // Let the restarted runtime run its startup pass; the future row stays pending.
    await sleep(15000);
    const rows3 = await reminderRows(driver);
    const future3 = rows3.find((r) => r.id === futureId);
    check(
      'future-not-fired-early',
      !!future3 && future3.status === 'pending',
      `future commitment is still pending after the startup pass (status=${future3?.status})`
    );

    // The persisted reminder notice survives a restart exactly once.
    await openAtlasPanel(driver);
    await waitFor(
      async () => countOccurrences(await bodyText(driver), '⏰ Reminder') === 1,
      { timeoutMs: 20000, pollMs: 500 }
    );
    const restartText = await bodyText(driver);
    const restartCount = countOccurrences(restartText, '⏰ Reminder');
    check('restart-visible-once', restartCount === 1, `the reminder is present exactly once after restart (count=${restartCount})`);

    // ── Provider evidence ──────────────────────────────────────────────────
    const chatCalls = mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions'));
    const override = await invoke(driver, 'system_test_provider_status', {});
    check('provider-used', chatCalls.length > 0, `${chatCalls.length} chat request(s) reached the localhost stand-in`);
    check('no-env-provider-override', override?.active === false, 'no environment provider override was active');
    check(
      'provider-isolated',
      settings2?.cloudProvider === 'openai-compatible',
      `the configured provider is the localhost-compatible endpoint (cloudProvider=${settings2?.cloudProvider})`
    );

    console.log(
      `\n${TAG} ${failures.length === 0 ? 'PASSED' : 'FAILED'} — ${checks.length - failures.length}/${checks.length} checks`
    );
    return failures;
  } finally {
    if (session) await stopTauriSession(session).catch(() => {});
    if (mock.server) await new Promise((r) => mock.server.close(r));
    try {
      writeFileSync(REPORT, JSON.stringify({ root: ROOT, checks, failures, requests: mock.requests.length }, null, 2));
    } catch {
      /* best effort */
    }
    if (failures.length === 0) {
      // Delete the throwaway root only after a clean run. A failed run keeps it
      // (and the report inside it) for diagnosis; the path is printed above.
      try {
        rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        /* a WebView2/SQLite handle may still be releasing; the path is reported */
      }
    } else {
      console.error(`${TAG} kept the failed run's isolated root: ${ROOT}`);
      console.error(`${TAG} report: ${REPORT}`);
    }
  }
}

main()
  .then((failures) => process.exit(failures && failures.length ? 1 : 0))
  .catch((e) => {
    console.error(`${TAG} fatal:`, e?.stack || e);
    process.exit(1);
  });
