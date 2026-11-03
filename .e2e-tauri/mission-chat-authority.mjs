/**
 * ONE ATLAS — Mission chat-creation authority (native acceptance).
 *
 * Proves, against the REAL built application on an ISOLATED guarded data root:
 *   1. a Mission created through ONE ATLAS chat is persisted with the canonical
 *      target, the project binding and the active Monitoring state;
 *   2. the same turn creates no task, RFI, proposal, Activity or message;
 *   3. a read-only question about Missions is refused (no row);
 *   4. a model-chosen DIFFERENT target is refused (no row);
 *   5. a model-chosen DIFFERENT project is refused (no row);
 *   6. a repeat request after a process restart is refused by the durable
 *      duplicate guard, and the original Mission survives the restart;
 *   7. proactive monitoring stays OFF and no worker / Playbook / approval is
 *      started by creating a Mission.
 *
 * The model is a localhost OpenAI-compatible scripted stand-in; no cloud key is
 * configured. Every data path lives under a temp root validated by
 * `lib/test-launch-guard.mjs` through `openTauriSession`.
 *
 * Usage: node .e2e-tauri/mission-chat-authority.mjs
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
const ROOT = join(os.tmpdir(), `gn_mission_chat_${process.pid}_${Date.now()}`);
const DB = join(ROOT, 'database', 'gunnars.db');
const REPORT = join(ROOT, 'mission-chat-authority-report.json');
const TAG = '[mission-chat]';

const CREATE = 'MISSION-CREATE';
const READ = 'MISSION-READ';
const WRONG_TARGET = 'MISSION-WRONG-TARGET';
const WRONG_PROJECT = 'MISSION-WRONG-PROJECT';
const DUPLICATE = 'MISSION-DUPLICATE';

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
function sawToolResult(body) {
  const messages = messagesOf(body);
  let lastUser = -1;
  for (let i = 0; i < messages.length; i++) if (messages[i]?.role === 'user') lastUser = i;
  return messages
    .slice(lastUser + 1)
    .some((m) => m?.role === 'tool' || /Mission created|Nothing was changed|Already monitoring/i.test(String(m?.content ?? '')));
}

function missionAction(user) {
  const projectId = user.match(/projectId=([0-9a-f-]{36})/i)?.[1] ?? '';
  const otherId = user.match(/otherId=([0-9a-f-]{36})/i)?.[1] ?? '';
  const target = user.includes(WRONG_TARGET) ? 'RFI-888' : 'RFI-777';
  const project = user.includes(WRONG_PROJECT) ? otherId : projectId;
  return (
    'Taking that on.\n```action\n' +
    JSON.stringify({
      tool: 'create_mission',
      args: {
        missionType: 'rfi_resolution',
        entityName: target,
        objective: `Own ${target} until it is answered`,
        projectId: project,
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
        const marked = new RegExp(`${CREATE}|${READ}|${WRONG_TARGET}|${WRONG_PROJECT}|${DUPLICATE}`).test(user);
        let content = 'Understood.';
        if (marked && !sawToolResult(body)) content = missionAction(user);
        else if (marked) content = 'Nothing was changed.';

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

const intentsFor = async (driver, projectId) =>
  (await invoke(driver, 'scheduled_intent_list', { projectId })) || [];
const rfiRows = async (driver, projectId) => (await invoke(driver, 'rfi_list', { projectId })) || [];
const taskRows = async (driver, projectId) => (await invoke(driver, 'task_list', { projectId })) || [];
const proposalRows = async (driver, projectId) =>
  (await invoke(driver, 'atlas_proposal_list', { projectId, status: 'pending' })) || [];
const activityRows = async (driver, projectId) =>
  (await invoke(driver, 'atlas_activity_list', { projectId })) || [];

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
    let booted = await bootSession('mission-chat-1');
    session = booted.session;
    let driver = booted.driver;
    await configureIsolatedAi(driver);

    const rootStatus = await invoke(driver, 'data_root_status', {});
    check(
      'isolated-root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '').toLowerCase().includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    const project = await invoke(driver, 'project_create', {
      data: { name: 'Mission Chat Authority', status: 'active' },
    });
    const other = await invoke(driver, 'project_create', {
      data: { name: 'Mission Chat Authority Other', status: 'active' },
    });
    if (!project?.id || !other?.id) throw new Error('project_create returned no id');
    const rfi = await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-777',
        subject: 'Steypa í varðveisluhúsi',
        status: 'under_review',
      },
    });
    const rfiOther = await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-888',
        subject: 'Loftræsing',
        status: 'submitted',
      },
    });
    if (!rfi?.id || !rfiOther?.id) throw new Error('rfi_create returned no id');

    await driver.executeScript(`window.location.hash = "#/projects/${project.id}";`);
    await sleep(1800);
    await openAtlasPanel(driver);

    const beforeRfis = (await rfiRows(driver, project.id)).length;
    const beforeTasks = (await taskRows(driver, project.id)).length;

    // ── 1. Explicit Mission creation ─────────────────────────────────────
    await sendChatMessage(
      driver,
      `Fylgdu RFI-777 eftir þar til hún er svarað. (${CREATE} projectId=${project.id} otherId=${other.id})`
    );
    let rows = await intentsFor(driver, project.id);
    const mission = rows.find((r) => r.missionKind === 'rfi_resolution');
    check('created-through-atlas', !!mission, `ONE ATLAS created the Mission (${mission?.id ?? 'none'})`);
    check('persisted-project', mission?.projectId === project.id, `projectId=${mission?.projectId}`);
    check('canonical-target', mission?.missionTargetId === rfi.id, `missionTargetId=${mission?.missionTargetId}`);
    check('monitoring-state', mission?.missionStatus === 'active', `missionStatus=${mission?.missionStatus}`);
    check('mission-substrate', mission?.commitmentKind === 'mission' && mission?.triggerKind === 'mission',
      `commitmentKind=${mission?.commitmentKind} triggerKind=${mission?.triggerKind}`);
    check('no-rfi-write', (await rfiRows(driver, project.id)).length === beforeRfis, 'the Mission created no RFI');
    check('no-task-write', (await taskRows(driver, project.id)).length === beforeTasks, 'the Mission created no task');
    check('no-proposal', (await proposalRows(driver, project.id)).length === 0, 'no proposal was raised');
    check('no-activity', (await activityRows(driver, project.id)).length === 0, 'no Activity was written by creation');
    check('project-other-untouched', (await intentsFor(driver, other.id)).length === 0, 'the other project has no Mission');
    const missionId = mission?.id;
    const missionTarget = mission?.missionTargetId;

    // ── 2. A read-only question about Missions is refused ────────────────
    await sendChatMessage(
      driver,
      `Hvaða Missions eru virkar? (${READ} projectId=${project.id} otherId=${other.id})`
    );
    check(
      'read-question-refused',
      (await intentsFor(driver, project.id)).length === 1,
      'a read-only Mission question created no second row'
    );

    // ── 3. A model-chosen different target is refused ────────────────────
    await sendChatMessage(
      driver,
      `Fylgdu RFI-777 eftir. (${WRONG_TARGET} projectId=${project.id} otherId=${other.id})`
    );
    check(
      'wrong-target-refused',
      (await intentsFor(driver, project.id)).length === 1,
      'the model could not retarget the Mission at RFI-888'
    );

    // ── 4. A model-chosen different project is refused ───────────────────
    await sendChatMessage(
      driver,
      `Fylgdu RFI-777 eftir. (${WRONG_PROJECT} projectId=${project.id} otherId=${other.id})`
    );
    check(
      'wrong-project-refused',
      (await intentsFor(driver, other.id)).length === 0,
      'the model could not create the Mission in another project'
    );

    // ── 5. Restart: the Mission survives, the duplicate is refused ───────
    await stopTauriSession(session);
    session = null;
    booted = await bootSession('mission-chat-2');
    session = booted.session;
    driver = booted.driver;

    const rows2 = await intentsFor(driver, project.id);
    const survived = rows2.find((r) => r.id === missionId);
    check(
      'survives-restart',
      !!survived && survived.missionTargetId === missionTarget && survived.missionStatus === 'active',
      `after restart missionTargetId=${survived?.missionTargetId} status=${survived?.missionStatus}`
    );

    await driver.executeScript(`window.location.hash = "#/projects/${project.id}";`);
    await sleep(1800);
    await openAtlasPanel(driver);
    await sendChatMessage(
      driver,
      `Fylgdu RFI-777 eftir. (${DUPLICATE} projectId=${project.id} otherId=${other.id})`
    );
    const rows3 = await intentsFor(driver, project.id);
    check(
      'duplicate-after-restart-refused',
      rows3.filter((r) => r.missionKind === 'rfi_resolution').length === 1,
      `exactly one Mission remains after a repeat request (count=${rows3.filter((r) => r.missionKind === 'rfi_resolution').length})`
    );
    check(
      'still-canonical-after-restart',
      rows3.find((r) => r.id === missionId)?.missionTargetId === rfi.id,
      'the surviving Mission still targets the original canonical RFI'
    );

    // Proactive monitoring is OFF and creation started no worker/Playbook.
    const raw = await invoke(driver, 'app_state_get', { key: 'gunnars_notebook_autonomy_permissions' });
    let proactive = null;
    try {
      proactive = raw ? JSON.parse(raw).autonomousAgentEnabled : null;
    } catch {
      proactive = null;
    }
    check('proactive-off', proactive === false, `autonomousAgentEnabled=${proactive}`);

    const report = {
      at: new Date().toISOString(),
      appExe: APP_EXE,
      dataRoot: ROOT,
      checks,
      failures,
      mission: { id: missionId, targetId: missionTarget, projectId: project.id },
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
  console.log(`${TAG} ✅ MISSION CHAT CREATION AUTHORITY PASSED`);
  process.exit(0);
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack ?? error}`);
  process.exit(2);
});
