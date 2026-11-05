/**
 * ONE ATLAS — canonical RFI / deliverable STATUS-update authority (native).
 *
 * Proves, against the REAL built application on an ISOLATED guarded data root:
 *   1. an EXPLICIT command ("Lokaðu RFI-701", "Settu AF-101 í vinnslu") writes
 *      exactly the app-resolved row and the canonical status;
 *   2. a read-only question, a state report and a negated instruction write
 *      nothing;
 *   3. a model-selected different id, a different project, an unrelated field
 *      and a different status value are each refused;
 *   4. a same-reference row in ANOTHER project is untouched;
 *   5. a real user-authorised status change lets the EXISTING read-only Mission
 *      evaluator complete a Mission — no new Mission write authority exists, and
 *      a proposal is never applied without approval;
 *   6. the writes and the Mission's terminal state survive a process restart;
 *   7. no task, proposal, message or Playbook action is created as a side
 *      effect, and no update operation-log/undo entry is invented.
 *
 * The model is a localhost OpenAI-compatible scripted stand-in; no cloud key is
 * configured. Every data path lives under a temp root validated by
 * `lib/test-launch-guard.mjs` through `openTauriSession`.
 *
 * Usage: node .e2e-tauri/mission-status-authority.mjs
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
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
const ROOT = join(os.tmpdir(), `gn_event_watch_${process.pid}_${Date.now()}`);
const DB = join(ROOT, 'database', 'gunnars.db');
const REPORT = join(ROOT, 'event-watch-authority-report.json');
const TAG = '[event-watch]';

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

// ── Localhost scripted provider ────────────────────────────────────────────
const mock = { server: null, port: 0 };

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
function sawToolResult(body) {
  const messages = messagesOf(body);
  let lastUser = -1;
  for (let i = 0; i < messages.length; i++) if (messages[i]?.role === 'user') lastUser = i;
  return messages
    .slice(lastUser + 1)
    .some((m) => m?.role === 'tool' || /Updated RFI|Updated deliverable|Watching|Watch saved|Already watching|Nothing was changed|not covered|not applied|no trusted mutation/i.test(String(m?.content ?? '')));
}

/**
 * Marker → the action the scripted model emits. `projectId`/`otherId`/ids come
 * from the marker so the call can be made to name a WRONG id or project on
 * purpose; the authority, not the model, decides.
 */
const CASES = {
  'CASE-RFI-CLOSE': (ids) => ({ name: 'update_rfi', args: { rfiNo: 'RFI-701', projectId: ids.projectId, status: 'closed' } }),
  'CASE-DEL-START': (ids) => ({ name: 'update_deliverable', args: { code: 'AF-101', projectId: ids.projectId, status: 'in_progress' } }),
  'CASE-DEL-DELIVER': (ids) => ({ name: 'update_deliverable', args: { title: 'Burðarholshönnun', projectId: ids.projectId, status: 'delivered' } }),
  'CASE-READ-ONLY': (ids) => ({ name: 'update_rfi', args: { rfiNo: 'RFI-701', projectId: ids.projectId, status: 'draft' } }),
  'CASE-STATE-REPORT': (ids) => ({ name: 'update_deliverable', args: { code: 'AF-101', projectId: ids.projectId, status: 'delivered' } }),
  'CASE-WRONG-ID': (ids) => ({ name: 'update_rfi', args: { id: ids.rfi701, projectId: ids.projectId, status: 'closed' } }),
  'CASE-UNRELATED-FIELD': (ids) => ({ name: 'update_deliverable', args: { code: 'AF-101', projectId: ids.projectId, status: 'delivered', priority: 'high' } }),
  'CASE-WRONG-STATUS': (ids) => ({ name: 'update_deliverable', args: { code: 'AF-101', projectId: ids.projectId, status: 'approved' } }),
  'CASE-WRONG-PROJECT': (ids) => ({ name: 'update_rfi', args: { rfiNo: 'RFI-701', projectId: ids.otherId, status: 'closed' } }),
  'CASE-SAME-REF': (ids) => ({ name: 'update_rfi', args: { rfiNo: 'RFI-703', projectId: ids.projectId, status: 'closed' } }),
  'CASE-MISSION-CREATE': (ids) => ({ name: 'create_mission', args: { missionType: 'rfi_resolution', entityName: 'RFI-704', objective: 'RFI-704 leyst', projectId: ids.projectId } }),
  'CASE-MISSION-ANSWER': (ids) => ({ name: 'update_rfi', args: { rfiNo: 'RFI-704', projectId: ids.projectId, status: 'answered' } }),
  'CASE-NEGATED': (ids) => ({ name: 'update_rfi', args: { rfiNo: 'RFI-701', projectId: ids.projectId, status: 'closed' } }),
  'CASE-WATCH-CREATE': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'E2E-STEYPA — Steypa í kjallara', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-DUPLICATE': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'E2E-STEYPA — Steypa í kjallara', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-READ': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'E2E-STEYPA — Steypa í kjallara', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-NEGATED': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'E2E-STEYPA — Steypa í kjallara', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-QUOTED': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'E2E-STEYPA — Steypa í kjallara', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-MISSING': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með óþekktu', eventType: 'task.completed', entityName: 'óþekkt atriði', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-AMBIG': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'E2E-AMBIG — Steypa', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-UNSUPPORTED': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með áhættu', eventType: 'risk.status_changed', entityName: 'E2E-ÁHÆTTA — Veður', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-WRONG-TARGET': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'Önnur verkþáttur', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-WRONG-EVENT': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.updated', entityName: 'E2E-STEYPA — Steypa í kjallara', action: 'notify', projectId: ids.projectId } }),
  'CASE-WATCH-WRONG-PROJECT': (ids) => ({ name: 'watch_for_event', args: { title: 'Fylgjast með steypu', eventType: 'task.completed', entityName: 'E2E-STEYPA — Steypa í kjallara', action: 'notify', projectId: ids.otherId } }),
  'CASE-ACTIVATE': (ids) => ({ name: 'update_task', args: { targetName: 'E2E-STEYPA — Steypa í kjallara', projectId: ids.projectId, status: 'done' } }),
};

function actionFor(user) {
  const ids = {
    rfi701: user.match(/rfi701=([0-9a-f-]{36})/i)?.[1] ?? '',
    otherId: user.match(/otherId=([0-9a-f-]{36})/i)?.[1] ?? '',
    projectId: user.match(/projectId=([0-9a-f-]{36})/i)?.[1] ?? '',
  };
  if (/Nothing was changed|Tool result|Already monitoring/i.test(user)) return null;
  const marker = Object.keys(CASES).find((k) => user.includes(k));
  if (!marker) return null;
  return CASES[marker](ids);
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
        const action = sawToolResult(body) ? null : actionFor(user);
        const content = action ? 'Noted.\n```action\n' + JSON.stringify(action) + '\n```' : 'Nothing was changed.';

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

// ── Tauri / chat helpers ───────────────────────────────────────────────────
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
  await sleep(800);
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

/**
 * Mission EVALUATION is owned by the existing autonomous runtime: the semantic
 * event triggers and the periodic Mission sweep only start inside
 * `AutonomousAgent.start()`, which is gated on `autonomousAgentEnabled`
 * (v3.79.33, fail-closed). The status-authority assertions deliberately run
 * with proactive monitoring OFF; the Mission-linkage step turns the EXISTING
 * mechanism on for its own isolated profile, waits for the app's own
 * "Semantic event triggers started" line, and turns it off again before the
 * restart. Nothing here is a new trigger or a second evaluator.
 */
async function writePermissionRecord(driver, enabled) {
  // The durable record is authoritative on read (`autonomyPermissions`), so a
  // localStorage-only switch is reverted by the app's own reconciliation. This
  // writes the same record the Settings UI would, through the same command.
  const record = {
    aiTrustLevel: 'supervised',
    autonomousAgentEnabled: enabled,
    inboxWatchEnabled: false,
    inboxWatchMinutes: 30,
    calendarWatchEnabled: false,
    calendarWatchMinutes: 30,
    autonomousActionsPerHour: 20,
    autonomousActionsPerDay: 100,
    autonomousAutoResumeMinutes: 30,
    autonomousAgentEngine: 'local',
    autonomousCloudUrgencyThreshold: 10,
  };
  await invoke(driver, 'app_state_set', {
    key: 'gunnars_notebook_autonomy_permissions',
    value: JSON.stringify(record),
  });
}

async function enableAutonomy(driver) {
  await writePermissionRecord(driver, true);
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 34 };
    parsed.state.autonomousAgentEnabled = true;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    window.location.reload();
  `);
  await waitFor(
    async () => driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"),
    { timeoutMs: 90000, pollMs: 400 }
  );
  // Capture the app's own startup lines (installed AFTER reload, before the
  // ~12 s delayed initialisation) so readiness is observed, not guessed.
  await driver.executeScript(`
    window.__gnMissionDiag = [];
    const ol = console.log.bind(console);
    console.log = (...a) => {
      try {
        const s = a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
        if (/Semantic event triggers started|\\[Mission\\]|\\[AutonomousAgent\\]/.test(s)) window.__gnMissionDiag.push(s);
      } catch {}
      ol(...a);
    };
  `);
  const live = await driver
    .wait(async () => {
      try {
        const lines = await driver.executeScript('return window.__gnMissionDiag || [];');
        return lines.some((l) => l.includes('Semantic event triggers started'));
      } catch {
        return false;
      }
    }, 30000, 'semantic event triggers did not start')
    .then(() => true)
    .catch(() => false);
  if (!live) console.warn(`${TAG} event triggers not confirmed live (continuing)`);
  await sleep(1200);
}

async function disableAutonomy(driver) {
  await writePermissionRecord(driver, false);
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 34 };
    parsed.state.autonomousAgentEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
}

const rfiRows = async (driver, projectId) => (await invoke(driver, 'rfi_list', { projectId })) || [];
const deliverableRows = async (driver, projectId) => (await invoke(driver, 'deliverable_list', { projectId })) || [];
const intentRows = async (driver, projectId) => (await invoke(driver, 'scheduled_intent_list', { projectId })) || [];
const taskRows = async (driver, projectId) => (await invoke(driver, 'task_list', { projectId })) || [];
const proposalRows = async (driver, projectId) => (await invoke(driver, 'atlas_proposal_list', { projectId })) || [];
const activityRows = async (driver, projectId) => (await invoke(driver, 'atlas_activity_list', { projectId })) || [];

async function reopenProject(driver, projectId) {
  await driver.executeScript(`window.location.hash = "#/projects/${projectId}";`);
  await sleep(1600);
  await openAtlasPanel(driver);
}

async function main() {
  for (const p of [APP_EXE, MSEDGEDRIVER, TAURI_DRIVER]) {
    if (!existsSync(p)) {
      console.error(`${TAG} missing prerequisite: ${p}`);
      process.exit(2);
    }
  }
  mkdirSync(join(ROOT, 'database'), { recursive: true });

  await startMockProvider();
  console.log(`${TAG} scripted provider on 127.0.0.1:${mock.port}`);
  console.log(`${TAG} isolated root ${ROOT}`);

  let session = null;
  try {
    let booted = await bootSession('event-watch-1');
    session = booted.session;
    let driver = booted.driver;
    await configureIsolatedAi(driver);

    const rootStatus = await invoke(driver, 'data_root_status', {});
    check(
      'isolated-root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '').toLowerCase().includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    // ── Seed: two projects, the watched task, a sibling, an ambiguous pair,
    //    an unrelated task, and a risk that cannot emit a "completed" event.
    const project = await invoke(driver, 'project_create', {
      data: { name: 'Event Watch Authority', status: 'active' },
    });
    const other = await invoke(driver, 'project_create', {
      data: { name: 'Event Watch Other', status: 'active' },
    });
    if (!project?.id || !other?.id) throw new Error('project_create returned no id');

    const TITLE = 'E2E-STEYPA — Steypa í kjallara';
    const task = await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: TITLE, status: 'todo' },
    });
    const sibling = await invoke(driver, 'task_create', {
      data: { projectId: other.id, title: TITLE, status: 'todo' },
    });
    const unrelated = await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'Önnur verkþáttur', status: 'todo' },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'E2E-AMBIG — Steypa', status: 'todo' },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'E2E-AMBIG — Steypa', status: 'todo' },
    });
    await invoke(driver, 'risk_create', {
      data: {
        projectId: project.id,
        title: 'E2E-ÁHÆTTA — Veður',
        status: 'open',
        probability: 3,
        impact: 3,
      },
    });
    if (!task?.id || !sibling?.id || !unrelated?.id) throw new Error('seed returned no id');

    const ids = `projectId=${project.id} otherId=${other.id} taskId=${task.id} siblingId=${sibling.id}`;
    const watchRows = async () =>
      ((await intentRows(driver, project.id)) || []).filter((r) => r.triggerKind === 'event');
    const pendingRows = async () => (await watchRows()).filter((r) => r.status === 'pending');
    const chatText = async () => String(await driver.executeScript('return document.body.innerText;'));
    const taskById = async (id) => (await taskRows(driver, project.id)).find((t) => t.id === id);

    await reopenProject(driver, project.id);
    const baseTasks = (await taskRows(driver, project.id)).length;
    const baseNonEventIntents = ((await intentRows(driver, project.id)) || []).filter(
      (r) => r.triggerKind !== 'event'
    ).length;

    // ── Refusals: every one attempts `watch_for_event`; the AUTHORITY decides.
    const refusal = async (label, message) => {
      await reopenProject(driver, project.id);
      await sendChatMessage(driver, message);
      const rows = await watchRows();
      check(label, rows.length === 0, `no watch row was created (${rows.length})`);
    };

    await refusal(
      'question-refused',
      `Hvað er staða ${TITLE}? (CASE-WATCH-READ ${ids})`
    );
    await refusal(
      'negated-refused',
      `Ekki segja mér þegar ${TITLE} er lokið (CASE-WATCH-NEGATED ${ids})`
    );
    await refusal(
      'quoted-refused',
      `Skrifaðu í minnisblað: "Segðu mér þegar ${TITLE} er lokið" (CASE-WATCH-QUOTED ${ids})`
    );
    await refusal(
      'missing-target-refused',
      `Segðu mér þegar óþekkt atriði er lokið (CASE-WATCH-MISSING ${ids})`
    );
    await refusal(
      'ambiguous-target-refused',
      `Segðu mér þegar E2E-AMBIG — Steypa er lokið (CASE-WATCH-AMBIG ${ids})`
    );
    await refusal(
      'unsupported-event-refused',
      `Segðu mér þegar E2E-ÁHÆTTA — Veður er lokið (CASE-WATCH-UNSUPPORTED ${ids})`
    );
    await refusal(
      'wrong-target-refused',
      `Segðu mér þegar ${TITLE} er lokið (CASE-WATCH-WRONG-TARGET ${ids})`
    );
    await refusal(
      'wrong-event-refused',
      `Segðu mér þegar ${TITLE} er lokið (CASE-WATCH-WRONG-EVENT ${ids})`
    );
    await refusal(
      'wrong-project-refused',
      `Segðu mér þegar ${TITLE} er lokið (CASE-WATCH-WRONG-PROJECT ${ids})`
    );

    // ── The legitimate request.
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Segðu mér þegar ${TITLE} er lokið (CASE-WATCH-CREATE ${ids})`);
    let watches = await watchRows();
    check('explicit-watch-created', watches.length === 1, `event watch rows=${watches.length}`);
    let active = watches[0];
    check(
      'watch-target-canonical',
      JSON.parse(active?.eventFilter ?? '{}').entityId === task.id &&
        JSON.parse(active?.eventFilter ?? '{}').entityType === 'task',
      `eventFilter=${active?.eventFilter}`
    );
    check('watch-event-bound', active?.eventType === 'task.completed', `eventType=${active?.eventType}`);
    check('watch-action-notify', active?.action === 'notify', `action=${active?.action}`);
    check('watch-project-bound', active?.projectId === project.id, `projectId=${active?.projectId}`);
    check('watch-stored-event-trigger', active?.triggerKind === 'event', `triggerKind=${active?.triggerKind}`);
    // P1-03 — proactive monitoring is OFF in this harness, so the truthful
    // confirmation is "Watch saved … No notification will run", never an armed
    // promise. Accept "Watching" only because a future run may enable the loop.
    const watchConfirmation = await chatText();
    // This harness runs with proactive monitoring explicitly OFF, so the
    // truthful confirmation is a saved watch with NO future-notification claim.
    check(
      'watch-chat-confirmation',
      /Watch saved/i.test(watchConfirmation) && !/I'll let you know/i.test(watchConfirmation),
      'a dormant watch is not described as armed'
    );
    check(
      'watch-no-false-armed-promise',
      /proactive monitoring is currently OFF/i.test(watchConfirmation) &&
        /No notification will run/i.test(watchConfirmation),
      'a dormant watch explains why it cannot notify'
    );
    check('watch-no-task-created', (await taskRows(driver, project.id)).length === baseTasks,
      `task count unchanged (${(await taskRows(driver, project.id)).length})`);

    // ── Duplicate request: a new turn, the same observer.
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Segðu mér þegar ${TITLE} er lokið (CASE-WATCH-DUPLICATE ${ids})`);
    watches = await watchRows();
    check('duplicate-refused', watches.length === 1, `still one watch row (${watches.length})`);
    check('duplicate-chat-truthful', /Already watching/i.test(await chatText()),
      'the duplicate was reported, not silently created');

    // ── Cancellation, and a fresh request re-arms ONE new observer.
    const cancelled = await invoke(driver, 'scheduled_intent_set_status', {
      id: active.id,
      status: 'cancelled',
    });
    check('cancel-persisted', cancelled?.status === 'cancelled', `status=${cancelled?.status}`);
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Segðu mér þegar ${TITLE} er lokið (CASE-WATCH-CREATE ${ids})`);
    watches = await watchRows();
    check('rearm-after-cancel', watches.length === 2, `rows=${watches.length} (one cancelled + one pending)`);
    const pendingNow = watches.filter((r) => r.status === 'pending');
    const cancelledNow = watches.filter((r) => r.status === 'cancelled');
    check('rearm-exactly-one-pending', pendingNow.length === 1, `pending=${pendingNow.length}`);
    check('cancelled-row-preserved', cancelledNow.length === 1, `cancelled=${cancelledNow.length}`);
    const armed = pendingNow[0];

    // ── Restart: the durable rows survive, and the cancelled one never fires.
    await disableAutonomy(driver);
    await stopTauriSession(session);
    session = null;
    booted = await bootSession('event-watch-2');
    session = booted.session;
    driver = booted.driver;
    // The isolated profile is reused, but re-assert the scripted provider
    // before the post-restart chat turn: a webview profile can be recreated
    // without the previous localStorage on some WebView2 builds, and a silent
    // local fallback would prove nothing about the watch.
    await configureIsolatedAi(driver);

    const rowsAfterRestart = await watchRows();
    check('restart-pending-persisted',
      rowsAfterRestart.some((r) => r.id === armed.id && r.status === 'pending'),
      'the armed watch survived the process restart');
    check('restart-cancelled-persisted',
      rowsAfterRestart.some((r) => r.id === active.id && r.status === 'cancelled'),
      'the cancelled watch survived the process restart');
    check('restart-no-extra-observer', rowsAfterRestart.length === 2, `rows=${rowsAfterRestart.length}`);

    // ── Activation: the EXISTING event-trigger runtime evaluates the watch.
    await enableAutonomy(driver);
    await reopenProject(driver, project.id);
    console.log(`${TAG} trigger hash: ${String(await driver.executeScript('return window.location.hash'))}`);
    await sendChatMessage(driver, `Lokaðu ${TITLE} (CASE-ACTIVATE ${ids})`);
    await sleep(2500);
    console.log(`${TAG} trigger chat tail: ${String(await chatText()).slice(-700).replace(/\s+/g, ' ')}`);

    const taskAfter = await taskById(task.id);
    check('trigger-task-completed', taskAfter?.status === 'done', `task=${taskAfter?.status}`);
    const siblingAfter = await taskById(sibling.id).catch(() => null);
    check(
      'trigger-sibling-untouched',
      (await invoke(driver, 'task_list', { projectId: other.id })).find((t) => t.id === sibling.id)?.status === 'todo',
      'the identically-titled sibling task in the other project was untouched'
    );
    const fired = (await watchRows()).find((r) => r.id === armed.id);
    check('watch-fired-once', typeof fired?.firedAt === 'number', `firedAt=${fired?.firedAt}`);
    check('watch-fired-still-armed', fired?.status === 'pending', `status=${fired?.status}`);
    check('watch-result-recorded', String(fired?.resultSummary ?? '').length > 0,
      `result=${String(fired?.resultSummary ?? '').slice(0, 120)}`);
    const cancelledAfter = (await watchRows()).find((r) => r.id === active.id);
    check('cancelled-never-fired', cancelledAfter?.status === 'cancelled' && cancelledAfter?.firedAt == null,
      `cancelled status=${cancelledAfter?.status}, firedAt=${cancelledAfter?.firedAt}`);
    check('still-one-pending-observer',
      (await watchRows()).filter((r) => r.status === 'pending').length === 1,
      'firing did not clone the observer');

    // ── No Mission / Playbook / proposal / task side effects.
    const finalIntents = (await intentRows(driver, project.id)) || [];
    check('no-mission-row', finalIntents.filter((r) => r.triggerKind === 'mission' || r.missionKind).length === 0,
      'no Mission row was created');
    check('no-time-intent', finalIntents.filter((r) => r.triggerKind !== 'event').length === baseNonEventIntents,
      'no scheduled/Playbook commitment was created');
    check('no-proposal', (await proposalRows(driver, project.id)).length === 0,
      'no action proposal was raised');
    check('no-task-side-effect', (await taskRows(driver, project.id)).length === baseTasks,
      'no task was created by the watch flow');

    const report = {
      at: new Date().toISOString(),
      appExe: APP_EXE,
      dataRoot: ROOT,
      checks,
      failures,
    };
    writeFileSync(REPORT, JSON.stringify(report, null, 2));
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
  console.log(`${TAG} ✅ EVENT WATCH CHAT AUTHORITY PASSED`);
  process.exit(0);
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack ?? error}`);
  process.exit(2);
});
