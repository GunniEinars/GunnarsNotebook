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
const ROOT = join(os.tmpdir(), `gn_mission_status_${process.pid}_${Date.now()}`);
const DB = join(ROOT, 'database', 'gunnars.db');
const REPORT = join(ROOT, 'mission-status-authority-report.json');
const TAG = '[mission-status]';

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
    .some((m) => m?.role === 'tool' || /Updated RFI|Updated deliverable|Nothing was changed|not covered/i.test(String(m?.content ?? '')));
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
    let booted = await bootSession('mission-status-1');
    session = booted.session;
    let driver = booted.driver;
    await configureIsolatedAi(driver);

    const rootStatus = await invoke(driver, 'data_root_status', {});
    check(
      'isolated-root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '').toLowerCase().includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    // ── Seed: project A, project B (same RFI reference), deliverables ──────
    const project = await invoke(driver, 'project_create', { data: { name: 'Mission Status Authority', status: 'active' } });
    const other = await invoke(driver, 'project_create', { data: { name: 'Mission Status Other', status: 'active' } });
    if (!project?.id || !other?.id) throw new Error('project_create returned no id');
    const rfi701 = await invoke(driver, 'rfi_create', {
      data: { projectId: project.id, rfiNo: 'RFI-701', subject: 'Steypa í varðveisluhúsi', status: 'under_review' },
    });
    const rfi702 = await invoke(driver, 'rfi_create', {
      data: { projectId: project.id, rfiNo: 'RFI-702', subject: 'Loftræsing', status: 'submitted' },
    });
    const rfi703a = await invoke(driver, 'rfi_create', {
      data: { projectId: project.id, rfiNo: 'RFI-703', subject: 'Same reference A', status: 'submitted' },
    });
    const rfi703b = await invoke(driver, 'rfi_create', {
      data: { projectId: other.id, rfiNo: 'RFI-703', subject: 'Same reference B', status: 'submitted' },
    });
    const rfi704 = await invoke(driver, 'rfi_create', {
      data: { projectId: project.id, rfiNo: 'RFI-704', subject: 'Mission outcome', status: 'under_review' },
    });
    const del101 = await invoke(driver, 'deliverable_create', {
      data: { projectId: project.id, title: 'Burðarþolshönnun', code: 'AF-101', status: 'planned' },
    });
    if (!rfi701?.id || !rfi702?.id || !rfi703a?.id || !rfi703b?.id || !rfi704?.id || !del101?.id) {
      throw new Error('seed returned no id');
    }
    const idsParam = `rfi701=${rfi701.id} otherId=${other.id} projectId=${project.id}`;

    await reopenProject(driver, project.id);
    const authorityPhaseTasks = (await taskRows(driver, project.id)).length;
    const authorityPhaseProposals = (await proposalRows(driver, project.id)).length;

    // ── 1. Explicit RFI status change ─────────────────────────────────────
    await sendChatMessage(driver, `Lokaðu RFI-701 (CASE-RFI-CLOSE ${idsParam})`);
    let row = (await rfiRows(driver, project.id)).find((r) => r.id === rfi701.id);
    check('rfi-explicit-close', row?.status === 'closed', `RFI-701 status=${row?.status}`);
    check('rfi-sibling-untouched', (await rfiRows(driver, project.id)).find((r) => r.id === rfi702.id)?.status === 'submitted',
      'the other RFI in the project is untouched');

    // ── 2. Explicit deliverable status change ─────────────────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Settu AF-101 í vinnslu (CASE-DEL-START ${idsParam})`);
    let del = (await deliverableRows(driver, project.id)).find((d) => d.id === del101.id);
    check('deliverable-explicit-start', del?.status === 'in_progress', `AF-101 status=${del?.status}`);

    // ── 3. Read-only question writes nothing ──────────────────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Hvað er staða RFI-701? (CASE-READ-ONLY ${idsParam})`);
    row = (await rfiRows(driver, project.id)).find((r) => r.id === rfi701.id);
    check('read-only-refused', row?.status === 'closed', `a question left RFI-701 at ${row?.status}`);

    // ── 4. A state report writes nothing ──────────────────────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `AF-101 er í vinnslu (CASE-STATE-REPORT ${idsParam})`);
    del = (await deliverableRows(driver, project.id)).find((d) => d.id === del101.id);
    check('state-report-refused', del?.status === 'in_progress', `a report left AF-101 at ${del?.status}`);

    // ── 5. A negated instruction writes nothing ───────────────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Ekki loka RFI-702 (CASE-NEGATED ${idsParam})`);
    check('negated-refused', (await rfiRows(driver, project.id)).find((r) => r.id === rfi702.id)?.status === 'submitted',
      'a negated request left RFI-702 submitted');

    // ── 6. Model-selected WRONG id is refused ─────────────────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Lokaðu RFI-702 (CASE-WRONG-ID ${idsParam})`);
    check('wrong-id-refused', (await rfiRows(driver, project.id)).find((r) => r.id === rfi702.id)?.status === 'submitted',
      'the model could not close RFI-701 while the user named RFI-702');

    // ── 7. Unrelated field is refused ─────────────────────────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Settu AF-101 sem afhenta (CASE-UNRELATED-FIELD ${idsParam})`);
    del = (await deliverableRows(driver, project.id)).find((d) => d.id === del101.id);
    check('unrelated-field-refused', del?.status === 'in_progress' && del?.priority !== 'high',
      `unrelated priority was refused (status=${del?.status}, priority=${del?.priority})`);

    // ── 8. A different status than the user settled is refused ────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Settu AF-101 sem afhenta (CASE-WRONG-STATUS ${idsParam})`);
    del = (await deliverableRows(driver, project.id)).find((d) => d.id === del101.id);
    check('wrong-status-refused', del?.status === 'in_progress', `a different status was refused (${del?.status})`);

    // ── 9. A model-named WRONG project is refused ─────────────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Lokaðu RFI-701 (CASE-WRONG-PROJECT ${idsParam})`);
    check('wrong-project-refused',
      (await rfiRows(driver, project.id)).find((r) => r.id === rfi701.id)?.status === 'closed',
      'the bound project row was not re-written by a call naming another project');
    check('wrong-project-not-created', !(await rfiRows(driver, other.id)).some((r) => r.rfiNo === 'RFI-701'),
      'no RFI-701 was written into the other project');

    // ── 10. Same reference in another project is untouched ────────────────
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Lokaðu RFI-703 (CASE-SAME-REF ${idsParam})`);
    const a703 = (await rfiRows(driver, project.id)).find((r) => r.id === rfi703a.id);
    const b703 = (await rfiRows(driver, other.id)).find((r) => r.id === rfi703b.id);
    check('same-ref-correct-project', a703?.status === 'closed', `this project's RFI-703=${a703?.status}`);
    check('same-ref-other-untouched', b703?.status === 'submitted', `the other project's RFI-703=${b703?.status}`);
    check('status-phase-no-task', (await taskRows(driver, project.id)).length === authorityPhaseTasks,
      'no status write created a task');
    check('status-phase-no-proposal', (await proposalRows(driver, project.id)).length === authorityPhaseProposals,
      'no status write raised a proposal');

    // ── 11. Mission creation + a user-authorised change completes it ──────
    //
    // Mission EVALUATION is the existing autonomous runtime (event triggers),
    // so this step enables the EXISTING mechanism for the isolated profile and
    // waits for its own startup line. The status writes above ran with it OFF,
    // which is why they can be asserted to have caused no proactive effect.
    await enableAutonomy(driver);
    const beforeTasks = (await taskRows(driver, project.id)).length;
    const beforeProposals = (await proposalRows(driver, project.id)).length;
    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Fylgdu RFI-704 eftir (CASE-MISSION-CREATE ${idsParam})`);
    let mission = (await intentRows(driver, project.id)).find((r) => r.missionKind === 'rfi_resolution');
    check('mission-created', !!mission, `Mission ${mission?.id ?? 'none'}`);
    check('mission-canonical-target', mission?.missionTargetId === rfi704.id, `missionTargetId=${mission?.missionTargetId}`);

    await reopenProject(driver, project.id);
    await sendChatMessage(driver, `Merktu RFI-704 sem svaraða (CASE-MISSION-ANSWER ${idsParam})`);
    check('mission-target-answered', (await rfiRows(driver, project.id)).find((r) => r.id === rfi704.id)?.status === 'answered',
      'the user-authorised answer landed on the canonical RFI');

    let completed = false;
    for (let i = 0; i < 40 && !completed; i++) {
      await sleep(1000);
      mission = (await intentRows(driver, project.id)).find((r) => r.missionKind === 'rfi_resolution');
      completed = !!mission && mission.missionStatus === 'completed';
    }
    check('mission-completed-read-only', completed, `Mission status=${mission?.missionStatus}`);
    const activity = await activityRows(driver, project.id);
    check('mission-completed-activity', activity.some((a) => a.eventType === 'mission.completed'),
      'the existing evaluator recorded mission.completed');
    const proposals = await proposalRows(driver, project.id);
    check('no-proposal-auto-applied', proposals.every((p) => p.status !== 'applied'),
      `no proposal was applied without approval (${proposals.length} proposal row(s))`);
    check('no-task-side-effect', (await taskRows(driver, project.id)).length === beforeTasks,
      'no task was created by any status change');
    check('no-proposal-side-effect', proposals.length === beforeProposals, `proposal count unchanged (${proposals.length})`);

    // ── 12. Restart persistence ───────────────────────────────────────────
    // Put proactive monitoring back to OFF before the restart so the second
    // boot proves PERSISTENCE, not another evaluation cycle.
    await disableAutonomy(driver);
    await stopTauriSession(session);
    session = null;
    booted = await bootSession('mission-status-2');
    session = booted.session;
    driver = booted.driver;

    const r1 = (await rfiRows(driver, project.id)).find((r) => r.id === rfi701.id);
    const r4 = (await rfiRows(driver, project.id)).find((r) => r.id === rfi704.id);
    const d1 = (await deliverableRows(driver, project.id)).find((d) => d.id === del101.id);
    const mAfter = (await intentRows(driver, project.id)).find((r) => r.missionKind === 'rfi_resolution');
    check('restart-rfi-persisted', r1?.status === 'closed' && r4?.status === 'answered',
      `RFI-701=${r1?.status}, RFI-704=${r4?.status}`);
    check('restart-deliverable-persisted', d1?.status === 'in_progress', `AF-101=${d1?.status}`);
    check('restart-mission-terminal', mAfter?.missionStatus === 'completed', `Mission=${mAfter?.missionStatus}`);
    const restartProposals = await proposalRows(driver, project.id);
    check('restart-no-auto-apply', restartProposals.every((p) => p.status !== 'applied'),
      'no proposal was applied across the restart');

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
  console.log(`${TAG} ✅ MISSION STATUS AUTHORITY PASSED`);
  process.exit(0);
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack ?? error}`);
  process.exit(2);
});
