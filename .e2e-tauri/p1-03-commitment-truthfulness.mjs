/**
 * P1-03 — Mission and Watch commitment truthfulness (native acceptance).
 *
 * Drives the REAL changed-source Windows binary against an ISOLATED, guarded
 * data root and a deterministic localhost OpenAI-compatible provider. Nothing
 * here reaches a real provider, the production database or the installed app.
 *
 * It proves, through the real chat tool path and the real rendered surfaces:
 *
 *   1. With proactive monitoring OFF, a Mission and three event Watches are
 *      persisted exactly once, start no worker, send no notification and make
 *      no background provider request. Every user-facing surface says SAVED.
 *   2. The creation confirmations never promise work the runtime cannot do.
 *   3. JARVIS's verified current-state block carries the truthful state.
 *   4. Enabling monitoring through the real Dashboard switch makes them
 *      Monitoring / Watching, and disabling it makes them Saved again.
 *   5. An AUTOMATIC pause (an interactive turn) keeps the event layer live: a
 *      watched task completed in that turn fires the Watch, while the Mission
 *      reads Saved — monitoring paused.
 *   6. A MANUAL pause stops the event layer: a watched task completed while
 *      manually paused does NOT fire; a manual resume restores it.
 *   7. FREEZE and CLOSE defer a Mission; REOPEN restores Monitoring. An
 *      unrecognised lifecycle value never reads as Monitoring.
 *   8. A time reminder still runs on the app heartbeat with monitoring OFF,
 *      reports Scheduled, fires exactly once, and never promises work while
 *      the app is closed.
 *   9. Restart preserves the rows and the truthful projection.
 *  10. No autonomous write, no proposal, no JARVIS run, no cloud-consent bypass.
 *
 * Usage:
 *   node .e2e-tauri/p1-03-commitment-truthfulness.mjs
 *
 * Exit code 0 = every assertion held. Evidence is written to
 * docs/acceptance-evidence/2026-11-04-p1-03-native/ (override with
 * P103_EVIDENCE_DIR).
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, stopTauriSession } from './lib/tauri-session.mjs';
import { waitFor } from './lib/process-lifecycle.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, Key, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_p103_${process.pid}_${Date.now()}`);
const DB = join(ROOT, 'database', 'gunnars.db');
const EVIDENCE = process.env.P103_EVIDENCE_DIR
  || join(REPO, 'docs', 'acceptance-evidence', '2026-11-04-p1-03-native');
const REPORT = join(EVIDENCE, 'p1-03-native-report.json');
const TAG = '[p1-03-native]';

const T1 = 'P103-T1 — Steypa í kjallara';
const T2 = 'P103-T2 — Járnbending';
const T3 = 'P103-T3 — Mótavinna';

const checks = [];
const failures = [];
function check(step, ok, message, extra) {
  checks.push({ step, ok: !!ok, message, ...(extra ? { extra } : {}) });
  if (ok) console.log(`${TAG}   OK ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   XX ${step}: ${message}`);
  }
  return !!ok;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Localhost scripted provider ─────────────────────────────────────────────
const mock = { server: null, port: 0, requests: [] };

function messagesOf(body) {
  return Array.isArray(body?.messages) ? body.messages : [];
}
function lastUserMessage(body) {
  const messages = messagesOf(body);
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') return String(messages[i].content ?? '');
  }
  return '';
}
function allContent(body) {
  return messagesOf(body).map((m) => String(m?.content ?? '')).join('\n');
}
function afterLastUser(body) {
  const messages = messagesOf(body);
  let lastUser = -1;
  for (let i = 0; i < messages.length; i++) if (messages[i]?.role === 'user') lastUser = i;
  return messages.slice(lastUser + 1);
}
function sawToolResult(body) {
  return afterLastUser(body).some(
    (m) =>
      m?.role === 'tool' ||
      /Mission created|Watch saved|Watching|Already watching|Reminder set for|Reminder saved|I'll check on|Nothing was changed|activation:/i.test(
        String(m?.content ?? ''),
      ),
  );
}

const CASES = {
  'P103-MISSION': (ids) => ({
    tool: 'create_mission',
    args: {
      missionType: 'rfi_resolution',
      entityName: 'RFI-901',
      objective: 'RFI-901 svarad fyrir steypu',
      projectId: ids.projectId,
    },
  }),
  'P103-WATCH1': (ids) => ({
    tool: 'watch_for_event',
    args: { title: 'Fylgjast med T1', eventType: 'task.completed', entityName: T1, action: 'notify', projectId: ids.projectId },
  }),
  'P103-WATCH2': (ids) => ({
    tool: 'watch_for_event',
    args: { title: 'Fylgjast med T2', eventType: 'task.completed', entityName: T2, action: 'notify', projectId: ids.projectId },
  }),
  'P103-WATCH3': (ids) => ({
    tool: 'watch_for_event',
    args: { title: 'Fylgjast med T3', eventType: 'task.completed', entityName: T3, action: 'notify', projectId: ids.projectId },
  }),
  'P103-COMPLETE1': (ids) => ({ tool: 'update_task', args: { targetName: T1, projectId: ids.projectId, status: 'done' } }),
  'P103-COMPLETE2': (ids) => ({ tool: 'update_task', args: { targetName: T2, projectId: ids.projectId, status: 'done' } }),
  'P103-COMPLETE3': (ids) => ({ tool: 'update_task', args: { targetName: T3, projectId: ids.projectId, status: 'done' } }),
  'P103-REMINDER-DUE': (ids) => ({
    tool: 'schedule_reminder',
    args: {
      title: 'P103-DUE — remidner runtime',
      detail: 'P1-03 native reminder distinction.',
      fireDate: ids.yesterday,
      conditionType: 'always',
      projectId: ids.projectId,
    },
  }),
  'P103-REMINDER-FUTURE': (ids) => ({
    tool: 'schedule_reminder',
    args: {
      title: 'P103-FUTURE — remidner runtime',
      detail: 'P1-03 native reminder distinction.',
      fireDate: ids.tomorrow,
      conditionType: 'always',
      projectId: ids.projectId,
    },
  }),
  'P103-LIST': (ids) => ({ tool: 'list_reminders', args: { projectId: ids.projectId } }),
};

function actionFor(user) {
  const ids = {
    projectId: user.match(/projectId=([0-9a-f-]{36})/i)?.[1] ?? '',
    yesterday: user.match(/yesterday=(\d{4}-\d{2}-\d{2})/)?.[1] ?? '2020-01-01',
    tomorrow: user.match(/tomorrow=(\d{4}-\d{2}-\d{2})/)?.[1] ?? '2099-01-01',
  };
  if (/Nothing was changed|Tool result|Already watching|Already monitoring/i.test(user)) return null;
  const marker = Object.keys(CASES).find((k) => user.includes(k));
  if (!marker) return null;
  return { marker, action: CASES[marker](ids) };
}

/**
 * A faithful fixture for the grounded-state turn: quote the application's own
 * verified block instead of inventing an answer. This proves the block reached
 * the model; it is NOT a model-quality claim.
 */
function stateBlockInfo(body) {
  const text = allContent(body);
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  // The first `Missions (N)` line is the compact LEAD (labels only). The
  // per-family FACT line carries the activation in `[brackets]`, and that is the
  // line this acceptance is about.
  const missionLines = lines.filter((l) => /Missions?\s*\(\d+\)/i.test(l));
  const missionLine =
    missionLines.find((l) => /Saved — monitoring off/i.test(l)) ??
    missionLines[0] ??
    lines.find((l) => /\bMissions?:\s*none\b/i.test(l)) ??
    null;
  return {
    hasVerifiedState: missionLines.length > 0,
    missionLine,
    savedLine: lines.find((l) => /Saved — monitoring off/i.test(l)) ?? null,
    promptLength: text.length,
    tail: text.slice(-1600),
  };
}

function stateAnswer(body) {
  const info = stateBlockInfo(body);
  if (info.missionLine) return `According to the app record: ${info.missionLine.replace(/^-\s*/, '')}`;
  return 'The app recorded no verified current state for this question.';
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
        const wantsState = /P103-STATE/.test(user);
        const found = sawToolResult(body) ? null : actionFor(user);
        let content;
        if (wantsState) content = stateAnswer(body);
        else if (found) content = 'Noted.\n```action\n' + JSON.stringify(found.action) + '\n```';
        else content = 'Nothing was changed.';

        mock.requests.push({
          at: Date.now(),
          user,
          wantsState,
          marker: found?.marker ?? null,
          verifiedState: wantsState ? stateAnswer(body) : null,
          stateBlock: wantsState ? stateBlockInfo(body) : null,
          promptText: allContent(body),
          content,
        });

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
            })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({
              id: 'mock-chat',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            })}\n\n`,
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
          }),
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

function chatRequests() {
  return mock.requests.filter((r) => r.user !== 'Say OK');
}
function backgroundRequestsSince(count) {
  return chatRequests().slice(count);
}

// ── Native helpers ─────────────────────────────────────────────────────────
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
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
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
    async () =>
      driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"),
    { timeoutMs: 90000, pollMs: 400 },
  );
  return { session, driver };
}

async function configureIsolatedAi(driver) {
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
      version: 35,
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
    async () =>
      driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"),
    { timeoutMs: 90000, pollMs: 400 },
  );
  await sleep(1800);
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(700);
}

/**
 * After a restart the WebView2 profile normally persists, so the provider
 * settings are already in place. Only rewrite them when the endpoint is absent,
 * which keeps the STORED monitoring permission untouched for the restart check.
 */
async function ensureIsolatedAi(driver) {
  const state = await driver.executeScript(`
    try {
      const raw = localStorage.getItem('gunnars-ai-settings');
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed?.state ?? null;
    } catch { return null; }`);
  if (
    state &&
    state.aiProvider === 'openrouter' &&
    state.cloudProvider === 'openai-compatible' &&
    state.customEndpointUrl === `http://127.0.0.1:${mock.port}/v1`
  ) {
    return;
  }
  await configureIsolatedAi(driver);
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000,
    'Atlas toggle button not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat textarea not visible');
}

async function authorizeCloudIfPrompted(driver, timeoutMs = 12000) {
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

/** Click the denial once if the consent bar is present. Never throws. */
async function clickConsentDenyIfPresent(driver) {
  try {
    const bars = await driver.findElements(By.css('[data-testid="cloud-consent-bar"]'));
    if (bars.length === 0) return false;
    const deny = await bars[0].findElement(By.css('[data-testid="cloud-consent-keep-local"]'));
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', deny);
    await driver.executeScript('arguments[0].click()', deny);
    await sleep(300);
    return true;
  } catch {
    return false;
  }
}

async function denyFeatureConsentIfPrompted(driver, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await clickConsentDenyIfPresent(driver)) return true;
    await sleep(150);
  }
  return false;
}

async function sendChatMessage(driver, text, timeoutMs = 150000) {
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
  await sleep(900);
}

async function reopenProject(driver, projectId) {
  await go(driver, `#/projects/${projectId}`);
  await sleep(1200);
  await openAtlasPanel(driver);
}

const bodyText = async (driver) => String(await driver.executeScript('return document.body.innerText;'));

async function screenshot(driver, name) {
  try {
    const base64 = await driver.takeScreenshot();
    writeFileSync(join(EVIDENCE, `${name}.png`), Buffer.from(base64, 'base64'));
    return `${name}.png`;
  } catch (e) {
    console.error(`${TAG} screenshot ${name} failed: ${e?.message ?? e}`);
    return null;
  }
}

async function dashboardReady(driver) {
  await go(driver, '#/');
  await waitFor(
    async () => driver.executeScript(`return !!document.querySelector('[data-proactive-status] button[role="switch"]');`),
    { timeoutMs: 45000, pollMs: 400 },
  );
  // The panel refreshes commitments on an interval; a remount guarantees a read
  // after the state change rather than waiting for the timer.
  await sleep(1200);
}

async function ensureDashboardExpanded(driver) {
  await driver.executeScript(`
    const root = document.querySelector('[data-proactive-status]');
    const header = root && root.querySelector('[role="button"]');
    if (header && header.getAttribute('aria-expanded') !== 'true') header.click();`);
  await sleep(900);
}

async function proactiveState(driver) {
  return await driver.executeScript(`
    const r = document.querySelector('[data-proactive-status]');
    if (!r) return null;
    return {
      status: r.getAttribute('data-proactive-status'),
      pauseReason: r.getAttribute('data-pause-reason'),
      cancellation: r.getAttribute('data-cancellation-state'),
      text: r.innerText,
    };`);
}

async function dashboardSwitch(driver, desired) {
  await dashboardReady(driver);
  const current = await driver.executeScript(
    `return document.querySelector('[data-proactive-status] button[role="switch"]')
      .getAttribute('aria-checked') === 'true';`,
  );
  if (current !== desired) {
    await driver.executeScript(
      `document.querySelector('[data-proactive-status] button[role="switch"]').click();`,
    );
    await sleep(900);
  }
}

async function clickDashboardPauseOrResume(driver, label) {
  await dashboardReady(driver);
  await ensureDashboardExpanded(driver);
  const button = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//*[@data-proactive-status]//button[contains(., 'Pause') or contains(., 'Resume') or contains(., 'bi\u00f0') or contains(., 'Halda')]",
      ),
    ),
    15000,
    `${label}: Dashboard pause/resume control not found`,
  );
  await button.click();
  await sleep(1200);
}

async function commitmentSnapshot(driver) {
  return await driver.executeScript(`
    const section = document.querySelector('[data-testid="atlas-commitments-section"]');
    if (!section) return null;
    const rows = [...section.querySelectorAll('[data-testid="atlas-commitment-row"]')].map((r) => ({
      intentId: r.getAttribute('data-intent-id'),
      status: r.getAttribute('data-status'),
      kind: r.getAttribute('data-commitment-kind'),
      activation: r.getAttribute('data-activation'),
      activeNow: r.getAttribute('data-active-now'),
      text: r.innerText,
    }));
    return {
      present: true,
      dormant: !!section.querySelector('[data-testid="atlas-commitments-dormant"]'),
      heading: section.innerText.split('\\n')[0],
      rows,
    };`);
}

/**
 * Navigate to the Dashboard, expand the agent panel and read the Commitments
 * section. `reload` remounts the page so the panel re-reads the live runtime.
 */
async function readCommitments(driver) {
  // Force a REMOUNT: navigating to the hash that is already current does not
  // re-run the section's one-shot load, and a stale read would silently pass a
  // truthfulness assertion. Hop through another route first.
  await go(driver, '#/rfis');
  await sleep(400);
  await dashboardReady(driver);
  await ensureDashboardExpanded(driver);
  await waitFor(async () => {
    const s = await commitmentSnapshot(driver);
    return !!s && s.rows.length > 0;
  }, { timeoutMs: 25000, pollMs: 400 });
  return await commitmentSnapshot(driver);
}

async function morningBrief(driver) {
  await dashboardReady(driver);
  // Wait for the loading skeleton (aria-busy="true") to settle before reading.
  await waitFor(async () => {
    const busy = await driver.executeScript(`
      const el = document.querySelector('[data-testid="morning-briefing"]');
      return !el || el.getAttribute('aria-busy') !== 'true';`);
    return !!busy;
  }, { timeoutMs: 45000, pollMs: 500 });
  return await driver.executeScript(`
    const card = document.querySelector('[data-testid="morning-briefing"]');
    const resp = document.querySelector('[data-testid="briefing-responsibilities"]');
    const pill = document.querySelector('[data-testid="briefing-monitoring"]');
    return {
      card: !!card,
      responsibilities: resp ? resp.innerText : null,
      monitoring: pill ? pill.innerText : null,
      text: card ? card.innerText : '',
    };`);
}

async function rfiBadge(driver, projectId) {
  // Remount the register so the Mission/runtime read happens after the change.
  await go(driver, '#/');
  await sleep(400);
  await go(driver, `#/rfis?projectId=${projectId}`);
  await sleep(600);
  await waitFor(async () => {
    try {
      return (await driver.findElements(By.css('[data-testid="rfi-atlas-cell"]'))).length > 0;
    } catch {
      return false;
    }
  }, { timeoutMs: 30000, pollMs: 500 });
  return await driver.executeScript(`
    const cells = [...document.querySelectorAll('[data-testid="rfi-atlas-cell"]')];
    const badges = [...document.querySelectorAll('[data-testid="rfi-atlas"]')].map((b) => ({
      state: b.getAttribute('data-atlas-state'),
      text: b.innerText,
    }));
    return { cells: cells.length, badges };`);
}

const intentRows = async (driver, projectId) =>
  (await invoke(driver, 'scheduled_intent_list', { projectId })) || [];
const allIntentRows = async (driver) => (await invoke(driver, 'scheduled_intent_list', undefined)) || [];
const taskRows = async (driver, projectId) => (await invoke(driver, 'task_list', { projectId })) || [];
const proposalRows = async (driver, projectId) =>
  (await invoke(driver, 'atlas_proposal_list', { projectId })) || [];
const activityRows = async (driver, projectId) =>
  (await invoke(driver, 'atlas_activity_list', { projectId })) || [];

function missionRow(rows, marker) {
  return rows.find((r) => r.commitmentKind === 'mission' && String(r.title ?? '').includes(marker));
}
function watchRows(rows, title) {
  return rows.filter((r) => r.triggerKind === 'event' && (title ? String(r.title ?? '').includes(title) : true));
}
function reminderRows(rows) {
  return rows.filter((r) => r.commitmentKind === 'deferred');
}
const dayOffset = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

async function waitForFired(driver, projectId, intentId, timeoutMs = 20000) {
  const ok = await waitFor(
    async () => {
      const row = (await intentRows(driver, projectId)).find((r) => r.id === intentId);
      return !!row && typeof row.firedAt === 'number';
    },
    { timeoutMs, pollMs: 500 },
  );
  const row = (await intentRows(driver, projectId)).find((r) => r.id === intentId);
  return { ok, row };
}

async function waitForNeverFired(driver, projectId, intentId, ms = 8000) {
  await sleep(ms);
  const row = (await intentRows(driver, projectId)).find((r) => r.id === intentId);
  return { row, fired: !!row && typeof row.firedAt === 'number' };
}

// ── Run ────────────────────────────────────────────────────────────────────
async function main() {
  for (const p of [APP_EXE, MSEDGEDRIVER, TAURI_DRIVER]) {
    if (!existsSync(p)) {
      console.error(`${TAG} missing prerequisite: ${p}`);
      process.exit(2);
    }
  }
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });

  await startMockProvider();
  console.log(`${TAG} scripted provider on 127.0.0.1:${mock.port}`);
  console.log(`${TAG} isolated root ${ROOT}`);
  console.log(`${TAG} evidence ${EVIDENCE}`);

  let session = null;
  let project = null;
  let unknownProject = null;
  let mission = null;
  let w1 = null;
  let w2 = null;
  let w3 = null;
  const result = { startedAt: new Date().toISOString(), appExe: APP_EXE, dataRoot: ROOT, phases: {} };

  try {
    let booted = await bootSession('p103-1');
    session = booted.session;
    let driver = booted.driver;
    await configureIsolatedAi(driver);

    const rootStatus = await invoke(driver, 'data_root_status', {});
    check(
      'isolated-root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '').toLowerCase().includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus),
    );
    const exeInfo = (() => {
      try {
        return statSync(APP_EXE);
      } catch {
        return null;
      }
    })();
    result.appExeBytes = exeInfo?.size ?? null;

    // ── Seed ───────────────────────────────────────────────────────────────
    project = await invoke(driver, 'project_create', {
      data: { name: 'P1-03 Commitment Truthfulness', status: 'active' },
    });
    if (!project?.id) throw new Error('project_create returned no id');
    const rfi = await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-901',
        subject: 'P103 — Steypa í kjallara',
        question: 'Hvernig á að steypa í kjallara?',
        status: 'under_review',
        sentTo: 'Hönnuður',
      },
    });
    if (!rfi?.id) throw new Error('rfi_create returned no id');
    for (const title of [T1, T2, T3]) {
      const created = await invoke(driver, 'task_create', {
        data: { projectId: project.id, title, status: 'todo' },
      });
      if (!created?.id) throw new Error(`task_create returned no id for ${title}`);
    }

    await reopenProject(driver, project.id);
    const ids = `projectId=${project.id}`;

    // ════════════════════════════════════════════════════════════════════
    // PHASE A — monitoring OFF
    // ════════════════════════════════════════════════════════════════════
    const offState = await inviteProactiveState(driver);
    check('off-default', offState === false, `monitoring is OFF by default (enabled=${offState})`);

    await sendChatMessage(driver, `Fylgdu RFI-901 eftir þar til henni er svarað. (P103-MISSION ${ids})`);
    let rows = await intentRows(driver, project.id);
    mission = missionRow(rows, '');
    check('mission-one-row', rows.filter((r) => r.commitmentKind === 'mission').length === 1, `missions=${rows.filter((r) => r.commitmentKind === 'mission').length}`);
    check('mission-persisted', mission?.status === 'pending' && mission?.missionStatus === 'active', `status=${mission?.status} outcome=${mission?.missionStatus}`);
    check('mission-target', mission?.missionTargetId === rfi.id, `missionTargetId=${mission?.missionTargetId}`);
    let text = await bodyText(driver);
    check('mission-confirmation-saved', /Mission created/i.test(text) && /proactive monitoring is currently OFF/i.test(text), 'Mission confirmation states dormancy');
    check('mission-confirmation-no-promise', !/I'll keep on/i.test(text), 'Mission confirmation does not promise ongoing work');
    result.phases.missionOff = { id: mission?.id, status: mission?.status, missionStatus: mission?.missionStatus };

    // A SECOND request for the same responsibility must refuse truthfully: the
    // row exists, but "already monitoring" is false while the evaluator is off.
    await sendChatMessage(driver, `Fylgdu RFI-901 eftir þar til henni er svarað. (P103-MISSION-DUP ${ids})`);
    rows = await intentRows(driver, project.id);
    check(
      'mission-duplicate-no-second-row',
      rows.filter((r) => r.commitmentKind === 'mission').length === 1,
      `missions=${rows.filter((r) => r.commitmentKind === 'mission').length}`,
    );
    text = await bodyText(driver);
    const dupMissionText = text.slice(-1600);
    check('mission-duplicate-truthful', /already saved/i.test(text) && !/Already monitoring/i.test(text), dupMissionText);
    result.phases.dupMissionText = dupMissionText;

    const beforeWatchRequests = chatRequests().length;
    await sendChatMessage(driver, `Segðu mér þegar ${T1} er lokið. (P103-WATCH1 ${ids})`);
    await sendChatMessage(driver, `Segðu mér þegar ${T2} er lokið. (P103-WATCH2 ${ids})`);
    await sendChatMessage(driver, `Segðu mér þegar ${T3} er lokið. (P103-WATCH3 ${ids})`);
    rows = await intentRows(driver, project.id);
    const watches = watchRows(rows).filter((r) => r.status === 'pending');
    check('watch-three-rows', watches.length === 3, `pending event watches=${watches.length}`);
    w1 = watches.find((r) => String(r.title).includes('T1'));
    w2 = watches.find((r) => String(r.title).includes('T2'));
    w3 = watches.find((r) => String(r.title).includes('T3'));
    check('watch-action-notify', watches.every((w) => w.action === 'notify'), 'all watches are notification-only');
    check('watch-event-bound', watches.every((w) => w.eventType === 'task.completed'), 'all watches bind task.completed');
    text = await bodyText(driver);
    check('watch-confirmation-saved', /Watch saved/i.test(text) && /No notification will run/i.test(text), 'Watch confirmation states dormancy');
    check('watch-confirmation-no-promise', !/I'll let you know/i.test(text), 'Watch confirmation does not promise a notification');
    result.phases.watchesOff = { ids: [w1?.id, w2?.id, w3?.id], count: watches.length };
    result.phases.watchRequestCount = chatRequests().length - beforeWatchRequests;

    // The same duplicate check for a Watch.
    await sendChatMessage(driver, `Segðu mér þegar ${T1} er lokið. (P103-WATCH1-DUP ${ids})`);
    rows = await intentRows(driver, project.id);
    check(
      'watch-duplicate-no-second-row',
      rows.filter((r) => r.triggerKind === 'event' && String(r.title).includes('T1')).length === 1,
      `T1 watches=${rows.filter((r) => r.triggerKind === 'event' && String(r.title).includes('T1')).length}`,
    );
    text = await bodyText(driver);
    check('watch-duplicate-truthful', /already saved/i.test(text) && !/Already watching/i.test(text), 'the duplicate reply does not claim an armed watch');

    if (process.env.P103_FAST === '1') {
      result.finishedAt = new Date().toISOString();
      result.checks = checks;
      result.failures = failures;
      writeFileSync(REPORT, JSON.stringify(result, null, 2));
      console.log(`${TAG} FAST stop — duplicate diagnostics written`);
      return;
    }

    // No background dispatch once the creation turns have ended. Only the
    // header health check ("Say OK") is an allowed recurring request.
    const afterCreation = chatRequests().length;
    await sleep(6000);
    const background = chatRequests().slice(afterCreation);
    const unexpected = background.filter((r) => !r.wantsState && r.marker === null && r.user !== 'Say OK');
    check(
      'off-no-background-dispatch',
      unexpected.length === 0,
      `no background request after creation (${unexpected.length}${unexpected.length ? `: ${unexpected.map((r) => r.user.slice(0, 60)).join(' | ')}` : ''})`,
    );

    // Commitments panel
    let snap = await readCommitments(driver);
    const missionRowOnScreen = snap.rows.find((r) => r.kind === 'mission');
    const watchRowsOnScreen = snap.rows.filter((r) => r.kind === 'routine');
    check('panel-dormant-notice', snap.dormant === true, 'Commitments panel says monitoring is off');
    check('panel-mission-saved', missionRowOnScreen?.activation === 'saved' && missionRowOnScreen?.activeNow === 'false', `activation=${missionRowOnScreen?.activation} activeNow=${missionRowOnScreen?.activeNow}`);
    check('panel-mission-label', /Saved — monitoring off/i.test(missionRowOnScreen?.text ?? ''), missionRowOnScreen?.text?.slice(0, 120));
    check('panel-watches-saved', watchRowsOnScreen.length >= 3 && watchRowsOnScreen.every((r) => r.activation === 'saved' && r.activeNow === 'false'), `watches=${watchRowsOnScreen.length}`);
    check('panel-watches-not-watching', watchRowsOnScreen.every((r) => !/^Watching$/im.test(r.text)), 'no watch renders as Watching');
    await screenshot(driver, 'phase-a-monitoring-off-dashboard');
    result.phases.dashboardOff = snap;

    // Morning Brief
    const brief = await morningBrief(driver);
    check('brief-card', brief.card === true, 'the unified Morning Brief renders');
    check('brief-responsibilities-saved', /saved — monitoring off/i.test(brief.responsibilities ?? ''), brief.responsibilities ?? '(absent)');
    check('brief-no-ongoing-claim', !/ongoing/i.test(brief.responsibilities ?? ''), 'the responsibility line does not say ongoing');
    check('brief-monitoring-off', /off|slökkt|disabled/i.test(brief.monitoring ?? ''), brief.monitoring ?? '(absent)');
    result.phases.morningBriefOff = brief;

    // Register badge
    const badge = await rfiBadge(driver, project.id);
    check('rfi-badge-present', badge.badges.length > 0, `badges=${badge.badges.length}`);
    check('rfi-badge-saved', badge.badges.every((b) => b.state === 'saved'), JSON.stringify(badge.badges));
    check('rfi-badge-not-monitoring', badge.badges.every((b) => !/^Monitoring$/i.test(b.text)), JSON.stringify(badge.badges));
    result.phases.rfiBadgeOff = badge;

    // Project Pulse (deterministic path, no cloud candidate)
    await go(driver, `#/projects/${project.id}?tab=brief`);
    await sleep(2000);
    const runPulse = await driver.findElements(By.css('[data-testid="project-pulse-run"]'));
    if (runPulse.length > 0) {
      await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', runPulse[0]);
      // The deterministic path makes no provider call; if the project DOES have
      // candidates, decline the feature consent so the same deterministic review
      // renders. Polled, so the click lands whenever the bar appears.
      for (let i = 0; i < 70; i += 1) {
        await clickConsentDenyIfPresent(driver);
        try {
          const done = await driver.executeScript(`
            const counts = document.querySelector('[data-testid="project-pulse-counts"]');
            const err = document.querySelector('[data-testid="project-pulse-error"]');
            return !!counts || !!err;`);
          if (done) break;
        } catch { /* page changing */ }
        await sleep(700);
      }
    }
    const pulse = await driver.executeScript(`
      const counts = document.querySelector('[data-testid="project-pulse-counts"]');
      const err = document.querySelector('[data-testid="project-pulse-error"]');
      const stale = document.querySelector('[data-testid="project-pulse-monitoring-stale"]');
      return { counts: counts ? counts.innerText : null, error: err ? err.innerText : null, stale: !!stale };`);
    check('pulse-rendered', !!pulse.counts, `counts=${pulse.counts ? 'present' : `absent (${pulse.error ?? 'no error'})`}`);
    check('pulse-saved-wording', /saved Atlas responsibility|not evaluating/i.test(pulse.counts ?? ''), pulse.counts?.split('\n')[0] ?? '(absent)');
    check('pulse-no-monitoring-claim', !/Atlas is monitoring \d+ item/i.test(pulse.counts ?? ''), 'Pulse does not claim active monitoring');
    result.phases.pulseOff = pulse;

    // JARVIS grounded current state
    await reopenProject(driver, project.id);
    const beforeState = chatRequests().length;
    await sendChatMessage(driver, `Do I have any active Missions? (P103-STATE ${ids})`);
    const stateRequest = chatRequests().slice(beforeState).find((r) => r.wantsState);
    check('state-request-carried-verified-block', !!stateRequest?.stateBlock?.hasVerifiedState, stateRequest?.stateBlock ? `promptLength=${stateRequest.stateBlock.promptLength}` : 'no state request');
    check(
      'state-block-truthful',
      /Missions?\s*\(\d+\)/i.test(stateRequest?.stateBlock?.missionLine ?? '') &&
        /Saved — monitoring off/i.test(stateRequest?.stateBlock?.missionLine ?? '') &&
        !/\[active\]/i.test(stateRequest?.stateBlock?.missionLine ?? ''),
      stateRequest?.stateBlock?.missionLine ?? '(no Missions line captured)',
    );
    text = await bodyText(driver);
    check('state-answer-rendered', /Saved — monitoring off/i.test(text), 'the answer carries the truthful saved state');
    result.phases.stateAnswer = {
      missionLine: stateRequest?.stateBlock?.missionLine ?? null,
      savedLine: stateRequest?.stateBlock?.savedLine ?? null,
      hasVerifiedState: stateRequest?.stateBlock?.hasVerifiedState ?? false,
    };

    // ════════════════════════════════════════════════════════════════════
    // PHASE B — monitoring ON
    // ════════════════════════════════════════════════════════════════════
    await dashboardSwitch(driver, true);
    await waitFor(
      async () => {
        const st = await proactiveState(driver);
        return st?.status === 'running';
      },
      { timeoutMs: 30000, pollMs: 500 },
    );
    let st = await proactiveState(driver);
    check('monitoring-on-running', st?.status === 'running', `status=${st?.status}`);

    snap = await readCommitments(driver);
    const missionOn = snap.rows.find((r) => r.kind === 'mission');
    const watchesOn = snap.rows.filter((r) => r.kind === 'routine');
    check('panel-on-mission-monitoring', missionOn?.activation === 'monitoring' && missionOn?.activeNow === 'true', `activation=${missionOn?.activation}`);
    check('panel-on-watch-watching', watchesOn.length >= 3 && watchesOn.every((r) => r.activation === 'monitoring' && /Watching/i.test(r.text)), `watches=${watchesOn.length}`);
    check('panel-on-no-dormant-notice', snap.dormant === false, 'the dormant notice is gone while monitoring runs');
    await screenshot(driver, 'phase-b-monitoring-on-dashboard');
    result.phases.dashboardOn = snap;

    const briefOn = await morningBrief(driver);
    check('brief-on-ongoing', /ongoing/i.test(briefOn.responsibilities ?? ''), briefOn.responsibilities ?? '(absent)');
    const badgeOn = await rfiBadge(driver, project.id);
    check('rfi-badge-monitoring', badgeOn.badges.length > 0 && badgeOn.badges.every((b) => b.state === 'monitoring'), JSON.stringify(badgeOn.badges));
    result.phases.rfiBadgeOn = badgeOn;

    // ════════════════════════════════════════════════════════════════════
    // PHASE C — automatic pause keeps the event layer; Mission reads Saved
    // ════════════════════════════════════════════════════════════════════
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Lokaðu ${T1}. (P103-COMPLETE1 ${ids})`);
    st = await proactiveState(driver).catch(() => null);
    await dashboardReady(driver);
    st = await proactiveState(driver);
    check('auto-pause-after-turn', st?.status === 'auto-paused' && st?.pauseReason === 'automatic', `status=${st?.status} reason=${st?.pauseReason}`);
    const fired1 = await waitForFired(driver, project.id, w1.id);
    check('auto-pause-watch-fired', fired1.ok, `firedAt=${fired1.row?.firedAt}`);
    check('auto-pause-watch-still-armed', fired1.row?.status === 'pending', `status=${fired1.row?.status}`);
    check('auto-pause-watch-result', String(fired1.row?.resultSummary ?? '').length > 0, String(fired1.row?.resultSummary ?? '').slice(0, 120));
    snap = await readCommitments(driver);
    const missionPaused = snap.rows.find((r) => r.kind === 'mission');
    const watchPaused = snap.rows.filter((r) => r.kind === 'routine');
    check('auto-pause-mission-saved', missionPaused?.activation === 'saved' && /Saved — monitoring paused/i.test(missionPaused?.text ?? ''), `activation=${missionPaused?.activation}`);
    check('auto-pause-watches-still-watching', watchPaused.every((r) => r.activation === 'monitoring'), `watches=${watchPaused.map((r) => r.activation).join(',')}`);
    await screenshot(driver, 'phase-c-automatic-pause');
    result.phases.autoPause = { state: st, mission: missionPaused, watches: watchPaused, firedWatch: fired1.row };

    // ════════════════════════════════════════════════════════════════════
    // PHASE D — manual pause stops the event layer; resume restores it
    // ════════════════════════════════════════════════════════════════════
    // The Dashboard exposes Resume while auto-paused; resume manually to get a
    // running loop, then take a MANUAL pause from it.
    await clickDashboardPauseOrResume(driver, 'resume-after-auto');
    await waitFor(
      async () => {
        const s = await proactiveState(driver);
        return s?.status === 'running';
      },
      { timeoutMs: 20000, pollMs: 500 },
    );
    await clickDashboardPauseOrResume(driver, 'manual-pause');
    await waitFor(
      async () => {
        const s = await proactiveState(driver);
        return s?.status === 'manual-paused';
      },
      { timeoutMs: 20000, pollMs: 500 },
    );
    st = await proactiveState(driver);
    check('manual-pause-state', st?.status === 'manual-paused' && st?.pauseReason === 'manual', `status=${st?.status} reason=${st?.pauseReason}`);
    snap = await readCommitments(driver);
    const watchesManual = snap.rows.filter((r) => r.kind === 'routine');
    check('manual-pause-watches-saved', watchesManual.every((r) => r.activation === 'saved'), `watches=${watchesManual.map((r) => r.activation).join(',')}`);
    check('manual-pause-no-watching-label', watchesManual.every((r) => !/^Watching$/im.test(r.text)), 'no watch renders as Watching while manually paused');
    await screenshot(driver, 'phase-d-manual-pause');

    // A watched task completed while manually paused must NOT fire.
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Lokaðu ${T2}. (P103-COMPLETE2 ${ids})`);
    const never2 = await waitForNeverFired(driver, project.id, w2.id, 8000);
    check('manual-pause-no-fire', never2.fired === false, `firedAt=${never2.row?.firedAt}`);
    st = await proactiveState(driver).catch(() => null);
    await dashboardReady(driver);
    st = await proactiveState(driver);
    check('manual-pause-not-upgraded', st?.status === 'manual-paused' && st?.pauseReason === 'manual', `status=${st?.status} reason=${st?.pauseReason}`);

    // Manual resume restores the event layer, and the next watched completion fires.
    await clickDashboardPauseOrResume(driver, 'manual-resume');
    await waitFor(
      async () => {
        const s = await proactiveState(driver);
        return s?.status === 'running';
      },
      { timeoutMs: 20000, pollMs: 500 },
    );
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Lokaðu ${T3}. (P103-COMPLETE3 ${ids})`);
    const fired3 = await waitForFired(driver, project.id, w3.id);
    check('manual-resume-watch-fired', fired3.ok, `firedAt=${fired3.row?.firedAt}`);
    result.phases.manualPause = { nonFired: never2.row, firedAfterResume: fired3.row };

    // ════════════════════════════════════════════════════════════════════
    // PHASE E — project lifecycle
    // ════════════════════════════════════════════════════════════════════
    await dashboardReady(driver);
    let checkSt = await proactiveState(driver);
    if (checkSt?.status !== 'running') {
      await clickDashboardPauseOrResume(driver, 'resume-before-lifecycle');
      await waitFor(
        async () => {
          const s = await proactiveState(driver);
          return s?.status === 'running';
        },
        { timeoutMs: 20000, pollMs: 500 },
      );
      checkSt = await proactiveState(driver);
    }
    check('lifecycle-loop-running', checkSt?.status === 'running', `status=${checkSt?.status}`);
    await freezeProject(driver, project.id, 'frozen');
    snap = await readCommitments(driver);
    const frozenMission = snap.rows.find((r) => r.kind === 'mission');
    check('frozen-mission-parked', frozenMission?.activation === 'saved' && /parked/i.test(frozenMission?.text ?? ''), `activation=${frozenMission?.activation} text=${frozenMission?.text?.slice(0, 90)}`);
    const frozenBadge = await rfiBadge(driver, project.id);
    check('frozen-badge-agrees', frozenBadge.badges.length > 0 && frozenBadge.badges.every((b) => b.state === 'saved'), JSON.stringify(frozenBadge.badges));

    await freezeProject(driver, project.id, 'closed');
    snap = await readCommitments(driver);
    const closedMission = snap.rows.find((r) => r.kind === 'mission');
    check('closed-mission-parked', closedMission?.activation === 'saved' && /Saved — project parked/i.test(closedMission?.text ?? ''), `activation=${closedMission?.activation} text=${closedMission?.text?.slice(0, 90)}`);

    await freezeProject(driver, project.id, 'active');
    snap = await readCommitments(driver);
    const reopenedMission = snap.rows.find((r) => r.kind === 'mission');
    check('reopened-mission-monitoring', reopenedMission?.activation === 'monitoring', `activation=${reopenedMission?.activation}`);
    result.phases.lifecycle = { frozen: frozenMission, closed: closedMission, reopened: reopenedMission };

    // Unrecognised lifecycle. N-01 now REFUSES an unknown value at
    // `project_create` and refuses to ARM a Mission on an unknown state, so the
    // only way such a value can exist is an out-of-band write to the store (a
    // hand-edited backup or a direct edit) — which the app never trusts. Seed
    // the project and its Mission while it is ACTIVE, then corrupt the stored
    // lifecycle the way real corruption enters, and prove the projection still
    // fails closed.
    unknownProject = await invoke(driver, 'project_create', {
      data: { name: 'P1-03 Unknown Lifecycle', status: 'active' },
    });
    if (!unknownProject?.id) throw new Error('project_create returned no id');
    const unknownRfi = await invoke(driver, 'rfi_create', {
      data: {
        projectId: unknownProject.id,
        rfiNo: 'RFI-902',
        subject: 'P103 unknown lifecycle',
        question: 'Does an unrecognised lifecycle read as monitoring?',
        status: 'under_review',
      },
    });
    await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: unknownProject.id,
        title: 'P103-UNKNOWN — seeded Mission',
        commitmentKind: 'mission',
        triggerKind: 'mission',
        missionKind: 'rfi_resolution',
        missionStatus: 'active',
        missionTargetType: 'rfi',
        missionTargetId: unknownRfi.id,
        missionObjective: 'A Mission on a project with an unrecognised lifecycle',
        action: 'notify',
        conditionType: 'always',
      },
    });
    // Out-of-band corruption (the documented residual): a DIRECT edit to the
    // authority column. Both `project_create` and `project_lifecycle_set`
    // validate now, so this is the only door left for an untrusted value.
    {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(DB);
      try {
        db.prepare("UPDATE projects SET lifecycle = 'froze' WHERE id = ?").run(unknownProject.id);
      } finally {
        db.close();
      }
    }
    // N-01 persistence boundary: a NEW Mission on that unrecognised state is
    // refused by the command itself, not merely hidden by a surface.
    let unknownCreateRefused = false;
    try {
      await invoke(driver, 'scheduled_intent_create', {
        data: {
          projectId: unknownProject.id,
          title: 'P103-UNKNOWN — refused probe',
          commitmentKind: 'mission',
          triggerKind: 'mission',
          missionKind: 'rfi_resolution',
          missionStatus: 'active',
          missionTargetType: 'rfi',
          missionTargetId: unknownRfi.id,
          missionObjective: 'A second Mission that must be refused',
          action: 'notify',
          conditionType: 'always',
        },
      });
    } catch (e) {
      unknownCreateRefused = /unrecognised|Nothing was changed/i.test(String(e));
    }
    check(
      'unknown-lifecycle-mission-refused',
      unknownCreateRefused,
      'a new Mission on an unrecognised lifecycle is refused at the command boundary',
    );
    snap = await readCommitments(driver);
    const unknownMission = snap.rows.find((r) => String(r.text).includes('P103-UNKNOWN'));
    check('unknown-lifecycle-not-monitoring', unknownMission?.activation === 'saved' && unknownMission?.activeNow === 'false', `activation=${unknownMission?.activation} text=${unknownMission?.text?.slice(0, 90)}`);
    check(
      'unknown-lifecycle-label',
      /Saved — project state unknown/i.test(unknownMission?.text ?? '') &&
        !/project parked/i.test(unknownMission?.text ?? ''),
      unknownMission?.text?.slice(0, 120),
    );
    result.phases.unknownLifecycle = unknownMission;

    // ════════════════════════════════════════════════════════════════════
    // PHASE F — time reminder with monitoring OFF
    // ════════════════════════════════════════════════════════════════════
    await dashboardSwitch(driver, false);
    await waitFor(
      async () => {
        const s = await proactiveState(driver);
        return s?.status === 'disabled';
      },
      { timeoutMs: 20000, pollMs: 500 },
    );
    await reopenProject(driver, project.id);
    await sendChatMessage(
      driver,
      `Remind me to check the P103 runtime tomorrow. (P103-REMINDER-FUTURE ${ids} tomorrow=${dayOffset(1)})`,
    );
    rows = await intentRows(driver, project.id);
    const future = reminderRows(rows).find((r) => String(r.title).includes('P103-FUTURE'));
    check('reminder-created', !!future && future.status === 'pending', `status=${future?.status}`);
    text = await bodyText(driver);
    check('reminder-no-closed-app-promise', /while Gunnars Notebook is running|reminder runner/i.test(text), 'the confirmation scopes the promise to the running app');

    const beforeList = chatRequests().length;
    await sendChatMessage(driver, `Hvaða áminningar eru virkar? (P103-LIST ${ids})`);
    const listRequest = chatRequests().slice(beforeList).find((r) => r.marker === 'P103-LIST');
    const listResult = (() => {
      // The tool RESULT is carried in the follow-up request, not in the request
      // that asked for the tool. Search the newest captured prompt that carries
      // the output line.
      for (let i = mock.requests.length - 1; i >= 0; i--) {
        if (/activation: Scheduled/i.test(mock.requests[i].promptText ?? '')) return mock.requests[i];
      }
      return null;
    })();
    check('list-reminders-request', !!listRequest, 'list_reminders was requested through the real tool path');
    check('list-reminders-activation', !!listResult, 'the tool output reports activation: Scheduled');
    result.phases.reminder = { future, listCaptured: listResult?.promptText?.slice(-1200) ?? null };

    await sendChatMessage(
      driver,
      `Remind me to check the P103 runtime now. (P103-REMINDER-DUE ${ids} yesterday=${dayOffset(-1)})`,
    );
    rows = await intentRows(driver, project.id);
    const due = reminderRows(rows).find((r) => String(r.title).includes('P103-DUE'));
    // It is due immediately and the heartbeat may already have fired it between
    // the tool result and this read; either state is the created row.
    check('due-reminder-created', !!due && (due.status === 'pending' || due.status === 'fired'), `status=${due?.status}`);
    const firedDue = await waitForFired(driver, project.id, due.id, 90000);
    check('due-reminder-fired-with-monitoring-off', firedDue.ok, `firedAt=${firedDue.row?.firedAt}`);
    const dueAgain = (await intentRows(driver, project.id)).find((r) => r.id === due.id);
    check('due-reminder-fires-once', dueAgain?.status === 'fired', `status=${dueAgain?.status}`);

    // ════════════════════════════════════════════════════════════════════
    // PHASE G — no authority expansion / no side effects
    // ════════════════════════════════════════════════════════════════════
    const finalIntentRows = await intentRows(driver, project.id);
    const tasks = await taskRows(driver, project.id);
    const proposals = await proposalRows(driver, project.id);
    const approvals = (await invoke(driver, 'agent_approval_list', {})) || [];
    check('no-duplicate-mission', finalIntentRows.filter((r) => r.commitmentKind === 'mission').length === 1, `missions=${finalIntentRows.filter((r) => r.commitmentKind === 'mission').length}`);
    check('no-duplicate-watches', watchRows(finalIntentRows).length === 3, `watches=${watchRows(finalIntentRows).length}`);
    check('no-extra-intents', finalIntentRows.length === 6, `intents=${finalIntentRows.length} (1 mission + 3 watches + 2 reminders)`);
    check('no-proposal', proposals.length === 0, `proposals=${proposals.length}`);
    check('no-approval', approvals.length === 0, `approvals=${approvals.length}`);
    check('tasks-only-seeded', tasks.length === 3, `tasks=${tasks.length}`);
    result.phases.noExpansion = {
      intents: finalIntentRows.length,
      tasks: tasks.length,
      proposals: proposals.length,
      approvals: approvals.length,
    };

    // ════════════════════════════════════════════════════════════════════
    // PHASE E2 — the onboarding "Monitor selected" path on a FROZEN project
    // ════════════════════════════════════════════════════════════════════
    // This surface creates Missions through `ipc.scheduledIntent.create`
    // (not the tool executor), so the lifecycle gate is NOT on this path. The
    // Mission is deferred by the evaluator. Whatever the authority gap is, the
    // CONFIRMATION must not say Atlas is now monitoring it.
    await dashboardSwitch(driver, true);
    await waitFor(
      async () => {
        const s = await proactiveState(driver);
        return s?.status === 'running';
      },
      { timeoutMs: 30000, pollMs: 500 },
    );
    await freezeProject(driver, project.id, 'frozen');
    await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-903',
        subject: 'P103 — parked project setup candidate',
        question: 'Should a parked project claim monitoring?',
        status: 'under_review',
        sentTo: 'Hönnuður',
      },
    });
    await go(driver, `#/projects/${project.id}?tab=brief`);
    await sleep(2500);
    const missionsBeforeSetup = (await intentRows(driver, project.id)).filter(
      (r) => r.commitmentKind === 'mission',
    ).length;
    const setupCard = await driver.findElements(By.css('[data-testid="atlas-monitoring-setup"]'));
    let setupCandidateCount = 0;
    let setupOutcome = null;
    if (setupCard.length > 0) {
      setupCandidateCount = (await driver.findElements(By.css('[data-testid="setup-candidate"]'))).length;
      if (setupCandidateCount > 0) {
        // Tick every selectable candidate directly. The group "select all" button
        // toggles from component state, and a click immediately after render can
        // race that state; checking each box is deterministic.
        const boxes = await driver.findElements(By.css('[data-testid="setup-candidate-checkbox"]'));
        for (const box of boxes) {
          try {
            if (!(await box.isSelected())) {
              await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click()', box);
            }
          } catch { /* a re-render replaced the element */ }
        }
        await sleep(800);
        const apply = await driver.findElements(By.css('[data-testid="atlas-monitoring-apply"]'));
        if (apply.length > 0) {
          const enabled = await apply[0].isEnabled();
          if (enabled) {
            await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click()', apply[0]);
            await waitFor(async () => {
              const els = await driver.findElements(By.css('[data-testid="atlas-monitoring-outcome"]'));
              return els.length > 0;
            }, { timeoutMs: 40000, pollMs: 500 });
            setupOutcome = String(
              await driver.executeScript(
                `const el = document.querySelector('[data-testid="atlas-monitoring-outcome"]'); return el ? el.innerText : '';`,
              ),
            );
          }
        }
      }
    }
    const missionsAfterSetup = (await intentRows(driver, project.id)).filter(
      (r) => r.commitmentKind === 'mission',
    );
    const setupSummary = (setupOutcome ?? '').split('\n')[0] ?? '';
    const setupFull = setupOutcome ?? '';
    check('frozen-setup-attempted', setupCandidateCount > 0, `candidates=${setupCandidateCount}`);
    check(
      'frozen-setup-no-active-claim',
      !!setupOutcome && !/now monitoring/i.test(setupFull),
      setupSummary || '(no outcome — apply did not run)',
    );
    check(
      'frozen-setup-truthful-saved',
      // N-01: onboarding on a parked project is now REFUSED before persistence,
      // so the truthful outcome is either "saved — parked/not evaluating" (an
      // already-saved row) or "could not be added" with the frozen/closed reason
      // and "Nothing was changed." Both say a truthful state; neither claims work.
      !!setupOutcome &&
        (/saved|not evaluating|parked/i.test(setupSummary) ||
          (/could not be added/i.test(setupSummary) &&
            /frozen|closed|Nothing was changed/i.test(setupFull))),
      (setupFull || '(no outcome)').slice(0, 220),
    );
    check(
      'frozen-setup-created-no-mission',
      missionsAfterSetup.length === missionsBeforeSetup,
      `missions ${missionsBeforeSetup} → ${missionsAfterSetup.length} (a parked project must arm nothing)`,
    );
    await screenshot(driver, 'phase-e2-frozen-monitor-selected');
    result.phases.frozenSetup = {
      candidateCount: setupCandidateCount,
      outcome: setupOutcome,
      missionRowsBefore: missionsBeforeSetup,
      missionRows: missionsAfterSetup.length,
    };

    // Restore the project and turn monitoring off before the reminders phase.
    await freezeProject(driver, project.id, 'active');
    await dashboardSwitch(driver, false);

    // ════════════════════════════════════════════════════════════════════
    // PHASE H — restart preserves rows and the truthful projection
    // ════════════════════════════════════════════════════════════════════
    const beforeRestart = { missionId: mission.id, w1: w1.id, w2: w2.id, w3: w3.id, count: finalIntentRows.length };
    await stopTauriSession(session);
    session = null;
    booted = await bootSession('p103-2');
    session = booted.session;
    driver = booted.driver;
    await ensureIsolatedAi(driver);
    const afterRestart = await allIntentRows(driver);
    check('restart-rows-preserved', afterRestart.length >= beforeRestart.count, `rows=${afterRestart.length} before=${beforeRestart.count}`);
    check(
      'restart-ids-preserved',
      afterRestart.some((r) => r.id === beforeRestart.missionId) &&
        afterRestart.some((r) => r.id === beforeRestart.w1) &&
        afterRestart.some((r) => r.id === beforeRestart.w2) &&
        afterRestart.some((r) => r.id === beforeRestart.w3),
      'every commitment id survived the restart',
    );
    const restartedState = await inviteProactiveState(driver);
    check('restart-monitoring-off', restartedState === false, `monitoring enabled=${restartedState}`);
    snap = await readCommitments(driver);
    const restartedMission = snap.rows.find((r) => r.kind === 'mission');
    const restartedWatches = snap.rows.filter((r) => r.kind === 'routine');
    check('restart-mission-saved', restartedMission?.activation === 'saved', `activation=${restartedMission?.activation}`);
    check('restart-watches-saved', restartedWatches.every((r) => r.activation === 'saved'), `watches=${restartedWatches.map((r) => r.activation).join(',')}`);
    await screenshot(driver, 'phase-h-after-restart');
    result.phases.afterRestart = { count: afterRestart.length, mission: restartedMission, watches: restartedWatches };

    result.finishedAt = new Date().toISOString();
    result.checks = checks;
    result.failures = failures;
    writeFileSync(REPORT, JSON.stringify(result, null, 2));
    console.log(`${TAG} report ${REPORT}`);
  } finally {
    if (session) {
      try {
        await stopTauriSession(session);
      } catch {}
    }
    if (mock.server) mock.server.close();
  }

  console.log(`${TAG} ${checks.filter((c) => c.ok).length}/${checks.length} checks passed`);
  if (failures.length) {
    console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`${TAG} ✅ P1-03 COMMITMENT TRUTHFULNESS NATIVE ACCEPTANCE PASSED`);
  process.exit(0);
}

/** Read the ONE permission as the app holds it (not a UI guess). */
async function inviteProactiveState(driver) {
  const value = await driver.executeScript(`
    try {
      const raw = localStorage.getItem('gunnars-ai-settings');
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed?.state?.autonomousAgentEnabled === true;
    } catch { return false; }`);
  return value === true;
}

async function freezeProject(driver, id, lifecycle) {
  const row = await invoke(driver, 'project_lifecycle_set', {
    id,
    lifecycle,
    changedBy: 'p1-03-native',
    note: `P1-03 native acceptance: ${lifecycle}`,
  });
  if (row?.lifecycle !== lifecycle) throw new Error(`lifecycle set failed: ${JSON.stringify(row)}`);
  return row;
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack ?? error}`);
  try {
    mkdirSync(EVIDENCE, { recursive: true });
    writeFileSync(REPORT, JSON.stringify({ fatal: String(error?.stack ?? error), checks, failures }, null, 2));
  } catch {}
  process.exit(2);
});
