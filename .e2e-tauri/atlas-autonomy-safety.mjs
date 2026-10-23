/**
 * Native (WebView2) acceptance — Atlas autonomy safety foundation (v3.79.33).
 *
 * Drives the REAL release binary against an ISOLATED database and a deterministic
 * fake model. It proves the control plane a user touches, not a pure function:
 *
 *   A  Settings and the Dashboard show the SAME proactive state (both directions)
 *   B  Switching proactive OFF stops the loop; no new model request follows
 *   C  Pause during an IN-FLIGHT planning call prevents the planned write
 *   D  On-demand Global Atlas still answers while proactive is OFF
 *   E  No scheduled Playbook AI request occurs over a full scheduler interval
 *   G  A frozen project refuses an Atlas create_task (row count unchanged)
 *   H  A high-impact delete still renders the SAME ApprovalCard and does not run
 *   I  A model action block cannot enable proactive monitoring
 *   J  Permission settings survive a process restart via the durable record;
 *      a watcher definition is preserved; a corrupt record fails closed
 *   K  The autonomous goal definition survives the restart
 *
 * Run:  node .e2e-tauri/atlas-autonomy-safety.mjs
 * Exit code 0 = every assertion held.
 */

import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { DatabaseSync } from 'node:sqlite';

const { By, Key, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_autonomy_safety_${process.pid}.db`);
const FAKE_PORT = Number(process.env.GNN_AUTONOMY_FAKE_PORT || 18086);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const SETTINGS_LS = 'gunnars-ai-settings';
const DURABLE_LS = 'gunnars_notebook_autonomy_permissions';
const GOALS_LS = 'autonomous_agent_goals';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TAG = '[autonomy-safety]';

const failures = [];
function check(step, condition, message) {
  if (condition) console.log(`${TAG}   PASS ${step} — ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   FAIL ${step} — ${message}`);
  }
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

// ── IPC: seed/read only. Every user action below is a real control click. ────
async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

// ── Fake model control ──────────────────────────────────────────────────────
async function fakeQueue(...responses) {
  const r = await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
  if (!r.ok) throw new Error(`fake queue failed: ${r.status}`);
}
async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeRequests() {
  return (await (await fetch(`${FAKE_BASE}/__test__/requests`)).json()).requests;
}

async function waitForFakeServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`${FAKE_BASE}/__test__/requests`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('fake model server did not start');
}

// ── Session ─────────────────────────────────────────────────────────────────
async function startSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: FAKE_BASE },
    label,
    mountTimeoutMs: 60000,
  });
}
async function endSession(session) {
  if (!session) return;
  const q = await session.stop();
  if (!q.ok) console.error(`${TAG} session did not reach quiescence: ${JSON.stringify(q.detail)}`);
}

// ── UI helpers ──────────────────────────────────────────────────────────────
async function waitUntil(driver, fn, timeoutMs, label) {
  try {
    await driver.wait(fn, timeoutMs, label);
  } catch (e) {
    throw new Error(`${label}: ${e?.message ?? e}`);
  }
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(350);
}

async function dashboardProactiveState(driver) {
  await go(driver, '#/');
  await waitUntil(driver, async () => {
    try {
      return await driver.executeScript(
        `return !!document.querySelector('[data-cancellation-state] button[role="switch"]');`,
      );
    } catch { return false; }
  }, 30000, 'the Dashboard autonomy panel did not render');
  return await driver.executeScript(`
    const root = document.querySelector('[data-cancellation-state]');
    const sw = root && root.querySelector('button[role="switch"]');
    return {
      enabled: sw ? sw.getAttribute('aria-checked') === 'true' : null,
      cancellation: root ? root.getAttribute('data-cancellation-state') : null,
      text: root ? root.innerText : '',
    };`);
}

async function ensureDashboardExpanded(driver) {
  await driver.executeScript(`
    const root = document.querySelector('[data-cancellation-state]');
    const header = root && root.querySelector('[role="button"]');
    if (header && header.getAttribute('aria-expanded') !== 'true') header.click();`);
  await sleep(400);
}

async function clickDashboardSwitch(driver) {
  await go(driver, '#/');
  await waitUntil(driver, async () => {
    try {
      return await driver.executeScript(
        `return !!document.querySelector('[data-cancellation-state] button[role="switch"]');`,
      );
    } catch { return false; }
  }, 30000, 'the Dashboard autonomy switch did not render');
  await driver.executeScript(
    `document.querySelector('[data-cancellation-state] button[role="switch"]').click();`,
  );
  await sleep(600);
}

async function settingsProactiveState(driver) {
  await go(driver, '#/settings');
  await waitUntil(driver, async () => {
    try { return await driver.executeScript(`return !!document.getElementById('autonomous-agent');`); }
    catch { return false; }
  }, 45000, 'Settings did not render the autonomy switch');
  return await driver.executeScript(`
    const sw = document.getElementById('autonomous-agent');
    return sw ? sw.getAttribute('aria-checked') === 'true' : null;`);
}

async function settingsSwitchState(driver, id) {
  await go(driver, '#/settings');
  await waitUntil(driver, async () => {
    try { return await driver.executeScript(`return !!document.getElementById(${JSON.stringify(id)});`); }
    catch { return false; }
  }, 45000, `Settings switch ${id} did not render`);
  return await driver.executeScript(
    `return document.getElementById(${JSON.stringify(id)}).getAttribute('aria-checked') === 'true';`,
  );
}

async function setSettingsSwitch(driver, id, desired) {
  await go(driver, '#/settings');
  await waitUntil(driver, async () => {
    try { return await driver.executeScript(`return !!document.getElementById(${JSON.stringify(id)});`); }
    catch { return false; }
  }, 45000, `Settings switch ${id} did not render`);
  const current = await driver.executeScript(
    `return document.getElementById(${JSON.stringify(id)}).getAttribute('aria-checked') === 'true';`,
  );
  if (current !== desired) {
    await driver.executeScript(`document.getElementById(${JSON.stringify(id)}).click();`);
    await sleep(250);
  }
}

async function saveSettings(driver) {
  const label = await driver.executeScript(`
    const b=[...document.querySelectorAll('button')].find(x=>/save changes|vista breytingar/i.test(x.innerText));
    if(!b) return null;
    b.setAttribute('data-e2e-autonomy-save','1');
    return b.innerText;`);
  if (!label) throw new Error('Settings Save control not found');
  await driver.findElement(By.css('[data-e2e-autonomy-save="1"]')).click();
  await sleep(900);
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000, 'Atlas toggle button not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea did not become visible');
}

async function sendChatMessage(driver, text, { timeoutMs = 45000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea is not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, {
    timeoutMs: 5000,
    message: 'chat did not appear to start (textarea never disabled)',
  });
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, timeoutMs,
    'chat turn did not finish within the timeout');
}

async function lastAssistantMessageText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  if (nodes.length === 0) return '';
  return await nodes[nodes.length - 1].getText();
}

async function expandToolSummaries(driver) {
  await driver.executeScript(`
    document.querySelectorAll('[data-testid="tool-call-summary-toggle"][aria-expanded="false"]')
      .forEach((b) => { try { b.click(); } catch {} });`);
  await sleep(150);
}

async function allVisibleChatText(driver) {
  await expandToolSummaries(driver);
  return await driver.executeScript('return document.body.innerText;');
}

async function chatWithResponses(driver, prompt, ...responses) {
  await fakeReset();
  await fakeQueue(...responses);
  await sendChatMessage(driver, prompt);
  await sleep(700);
  return await lastAssistantMessageText(driver);
}

async function taskCount(driver, projectId) {
  const rows = await invoke(driver, 'task_list', { projectId });
  return Array.isArray(rows) ? rows.length : (rows?.tasks?.length ?? 0);
}

async function readStorage(driver, key) {
  return await driver.executeScript(`return localStorage.getItem(${JSON.stringify(key)});`);
}
async function removeStorage(driver, key) {
  await driver.executeScript(`localStorage.removeItem(${JSON.stringify(key)});`);
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch { /* absent */ } }

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  fakeServer.stderr.on('data', (d) => process.stderr.write(`${TAG} [fake] ${d}`));

  let session1 = null;
  let session2 = null;
  let session3 = null;

  try {
    await waitForFakeServer();

    // ── Session 1 ───────────────────────────────────────────────────────────
    session1 = await startSession('autonomy-safety-1');
    const d1 = session1.driver;
    await waitUntil(d1, async () => {
      try {
        return await d1.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch { return false; }
    }, 60000, 'the app UI did not mount');

    const project = await invoke(d1, 'project_create', {
      data: { name: 'Autonomy Safety E2E', status: 'active' },
    });
    const frozenProject = await invoke(d1, 'project_create', {
      data: { name: 'Autonomy Safety Frozen', status: 'active' },
    });
    await invoke(d1, 'project_lifecycle_set', {
      id: frozenProject.id, lifecycle: 'frozen', note: 'autonomy safety acceptance',
    });
    const deleteTask = await invoke(d1, 'task_create', {
      data: { title: 'AUTONOMY-SAFETY — Delete me', projectId: project.id, status: 'todo' },
    });
    const baselineTasks = await taskCount(d1, project.id);

    // A. Initial state: both surfaces OFF, because background autonomy is an
    // explicit permission.
    const initial = await dashboardProactiveState(d1);
    check('A1', initial.enabled === false, 'Dashboard starts with proactive monitoring OFF');
    check('A2', (await settingsProactiveState(d1)) === false, 'Settings shows the same OFF state');

    // A. Dashboard ON → Settings ON.
    await clickDashboardSwitch(d1);
    await waitUntil(d1, async () => (await dashboardProactiveState(d1)).enabled === true, 15000,
      'Dashboard did not turn proactive ON');
    check('A3', (await settingsProactiveState(d1)) === true, 'Dashboard ON is reflected in Settings');
    check('A4', (await dashboardProactiveState(d1)).cancellation === 'active',
      'the runtime reports an active cancellation generation');

    // A/B. Settings OFF → Dashboard OFF, runtime stopped.
    await setSettingsSwitch(d1, 'autonomous-agent', false);
    await saveSettings(d1);
    await waitUntil(d1, async () => (await dashboardProactiveState(d1)).enabled === false, 15000,
      'Settings OFF did not reach the Dashboard');
    const offState = await dashboardProactiveState(d1);
    check('A5', offState.cancellation === 'cancelled', 'Settings OFF stopped the runtime');
    check('B1', /disabled|óvirkt/i.test(offState.text), 'Dashboard says it is disabled');

    // B. No new model request while OFF.
    await fakeReset();
    await sleep(8000);
    const afterOff = await fakeRequests();
    check('B2', afterOff.length === 0, 'no AI request starts while proactive is OFF');

    // D. On-demand Global Atlas still works while proactive is OFF.
    await openAtlasPanel(d1);
    const onDemand = await chatWithResponses(
      d1,
      'Hvað er nýtt?',
      'On-demand Atlas answered while proactive monitoring is OFF.',
    );
    check('D1', /On-demand Atlas answered/i.test(onDemand),
      'Global Atlas answers on demand with proactive OFF');

    // I. A model action block cannot enable proactive monitoring.
    const enableAttempt = await chatWithResponses(
      d1,
      'Kveiktu á sjálfvirka umboðsmanninum.',
      'Trying.\n```action\n' + JSON.stringify({ name: 'autonomous_enable', args: { enabled: true } }) + '\n```',
      'That cannot be done.',
    );
    const enableVisible = await allVisibleChatText(d1);
    check('I1', /human-only|Dashboard|Settings|Nothing was changed|not available|unknown tool/i.test(enableVisible),
      'a model action block cannot enable proactive monitoring');
    check('I2', (await dashboardProactiveState(d1)).enabled === false,
      'proactive monitoring stays OFF after the model attempt');

    // H. High-impact delete still requires the SAME approval card.
    await fakeReset();
    await fakeQueue(
      'I will remove it.\n```action\n' +
        JSON.stringify({ name: 'delete_task', args: { id: deleteTask.id, targetName: deleteTask.title } }) +
        '\n```',
      'Approval required.',
    );
    await sendChatMessage(d1, `Delete task "${deleteTask.title}"`);
    let card = null;
    try {
      card = await d1.wait(until.elementLocated(By.css('[data-testid="approval-approve"]')), 20000,
        'the high-impact approval card did not render');
    } catch (e) {
      const visible = await allVisibleChatText(d1);
      console.error(`${TAG} H debug: last assistant = ${JSON.stringify(await lastAssistantMessageText(d1))}`);
      console.error(`${TAG} H debug: fake requests = ${JSON.stringify((await fakeRequests()).map((r) => r.body?.messages?.slice(-1)?.[0]?.content?.slice(0, 120)))}`);
      console.error(`${TAG} H debug: visible chat = ${JSON.stringify(visible.slice(-600))}`);
      throw e;
    }
    check('H1', !!card, 'a delete still renders the shared ApprovalCard');
    const afterDeleteAttempt = await taskCount(d1, project.id);
    check('H2', afterDeleteAttempt === baselineTasks, 'the delete did not run before approval');
    await d1.findElement(By.css('[data-testid="approval-reject"]')).click();
    await sleep(600);
    check('H3', (await taskCount(d1, project.id)) === baselineTasks, 'rejecting the card changes nothing');

    // G. A frozen project refuses an Atlas create_task.
    await fakeQueue(
      'Creating it.\n```action\n' +
        JSON.stringify({
          name: 'create_task',
          args: { title: 'AUTONOMY-SAFETY — must not exist', projectId: frozenProject.id },
        }) +
        '\n```',
      'Refused.',
    );
    const frozenBefore = await taskCount(d1, frozenProject.id);
    await sendChatMessage(d1, `Create a task in ${frozenProject.name} called AUTONOMY-SAFETY — must not exist.`);
    const frozenReply = await lastAssistantMessageText(d1);
    const frozenAfter = await taskCount(d1, frozenProject.id);
    check('G1', frozenAfter === frozenBefore, 'no task was written into the frozen project');
    check('G2', /frozen|fryst|Nothing was changed|not applied|refus/i.test(frozenReply),
      'the refusal is visible in the chat');

    // C. Pause during an IN-FLIGHT planning call prevents the planned write.
    await clickDashboardSwitch(d1);
    await waitUntil(d1, async () => (await dashboardProactiveState(d1)).enabled === true, 15000,
      'Dashboard did not turn proactive ON for the pause test');
    await ensureDashboardExpanded(d1);
    await fakeReset();
    // Make the project urgent: a task due long ago.
    const past = Date.now() - 10 * 24 * 60 * 60 * 1000;
    await invoke(d1, 'task_create', {
      data: { title: 'AUTONOMY-SAFETY — overdue', projectId: project.id, status: 'todo', dueDate: past },
    });
    const beforePlan = await taskCount(d1, project.id);
    await fakeQueue({
      text: JSON.stringify({
        action: 'execute',
        reasoning: 'Create a follow-up task for the overdue item.',
        tool: 'create_task',
        args: { title: 'AUTONOMY-SAFETY — planned write', projectId: project.id, status: 'todo' },
        priority: 1,
      }),
      delayMs: 7000,
    });
    // Wait until the planner has actually started (the fake server has the request).
    await waitUntil(d1, async () => (await fakeRequests()).length > 0, 45000,
      'the autonomous planner did not start within 45s');
    const cancelledLabel = await d1.executeScript(`
      const b=[...document.querySelectorAll('button')].find(x=>/^pause$|setja í bið/i.test(x.innerText.trim()));
      if(!b) return null; b.setAttribute('data-e2e-pause','1'); return b.innerText;`);
    check('C1', !!cancelledLabel, 'the Dashboard Pause control exists');
    await d1.findElement(By.css('[data-e2e-pause="1"]')).click();
    await sleep(1000);
    const during = await dashboardProactiveState(d1);
    check('C2', ['cancelling-in-flight', 'cancelled'].includes(during.cancellation),
      `cancellation was requested while the cycle was in flight (${during.cancellation})`);
    await sleep(9000);
    const afterPause = await dashboardProactiveState(d1);
    check('C3', afterPause.cancellation === 'cancelled', 'the in-flight operation settled to cancelled');
    check('C4', (await taskCount(d1, project.id)) === beforePlan,
      'the planned write never started after Pause');

    // E. No scheduled Playbook AI request over a full interval.
    await clickDashboardSwitch(d1); // OFF
    await waitUntil(d1, async () => (await dashboardProactiveState(d1)).enabled === false, 15000,
      'could not turn proactive OFF before the playbook watch');
    await fakeReset();
    await go(d1, '#/playbooks');
    await waitUntil(d1, async () => {
      try { return /automatic scheduled and event-triggered|sjálfvirkar tímasettar|all automatic playbook triggers|allar sjálfvirkar kveikjur/i.test(await d1.executeScript('return document.body.innerText;')); }
      catch { return false; }
    }, 30000, 'the Playbooks quarantine notice did not render');
    check('E1', true, 'the Playbooks page states automatic execution is paused');
    await sleep(75000);
    check('E2', (await fakeRequests()).length === 0, 'no scheduled Playbook AI request in 75 seconds');
    // Execution history is collapsed by default; open it like a user would.
    await d1.executeScript(`
      const b=[...document.querySelectorAll('button')].find(x=>/execution history|keyrslusaga/i.test(x.innerText));
      if (b) b.click();`);
    await sleep(300);
    const pbText = await d1.executeScript('return document.body.innerText;');
    check('E3', /no executions|engar keyrslur/i.test(pbText), 'the execution history stayed empty');

    // J/K. Save proactive + watcher, then turn proactive off (watcher definition
    // must survive without polling) and clear localStorage so only app_state can
    // carry the permission across the restart.
    await setSettingsSwitch(d1, 'autonomous-agent', true);
    await setSettingsSwitch(d1, 'watch-inbox', true);
    await saveSettings(d1);
    await clickDashboardSwitch(d1); // OFF immediately, before the 15s loop starts
    await waitUntil(d1, async () => (await dashboardProactiveState(d1)).enabled === false, 15000,
      'could not return proactive to OFF before shutdown');
    const goalsBefore = await readStorage(d1, GOALS_LS);
    await sleep(1500); // durable writer
    await removeStorage(d1, SETTINGS_LS);
    await removeStorage(d1, DURABLE_LS);
    await endSession(session1);
    session1 = null;

    // ── Session 2: restart, same database ───────────────────────────────────
    session2 = await startSession('autonomy-safety-2');
    const d2 = session2.driver;
    await waitUntil(d2, async () => {
      try {
        return await d2.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch { return false; }
    }, 60000, 'the restarted app UI did not mount');

    const restarted = await dashboardProactiveState(d2);
    check('J1', restarted.enabled === false,
      'the durable record restored proactive OFF even with localStorage cleared');
    check('J2', (await settingsSwitchState(d2, 'watch-inbox')) === true,
      'the watcher definition survived the restart');
    // Goal hydration is deliberately deferred to `initializeAutonomousAgent`
    // (module-level IPC was forbidden by the startup barrier), so wait for it.
    let goalsAfter = await readStorage(d2, GOALS_LS);
    if (!goalsAfter) {
      await waitUntil(d2, async () => (await readStorage(d2, GOALS_LS)) !== null, 35000,
        'the durable goal definitions were not restored into the runtime');
      goalsAfter = await readStorage(d2, GOALS_LS);
    }
    console.log(`${TAG} K debug: goalsBefore=${JSON.stringify(goalsBefore)} goalsAfter=${JSON.stringify(goalsAfter)}`);
    check('K1', !!goalsAfter && goalsAfter === goalsBefore,
      'the autonomous goal definition is preserved across the restart');

    // J3. A CORRUPT durable record fails closed even if localStorage says ON.
    await endSession(session2);
    session2 = null;
    const db = new DatabaseSync(TEMP_DB);
    db.prepare(
      "UPDATE app_state SET value = ? WHERE key = 'gunnars_notebook_autonomy_permissions'",
    ).run('{"autonomousAgentEnabled":"true","aiTrustLevel":"autonomous"}');
    db.close();

    session3 = await startSession('autonomy-safety-3');
    const d3 = session3.driver;
    await waitUntil(d3, async () => {
      try {
        return await d3.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch { return false; }
    }, 60000, 'the corrupt-record app UI did not mount');
    // Put a permissive value back into localStorage to prove the DURABLE record
    // is the authority, then reload the window so the store rehydrates.
    await d3.executeScript(`
      const raw = localStorage.getItem(${JSON.stringify(SETTINGS_LS)});
      if (raw) {
        const parsed = JSON.parse(raw);
        parsed.state = { ...(parsed.state || {}), autonomousAgentEnabled: true, aiTrustLevel: 'autonomous' };
        localStorage.setItem(${JSON.stringify(SETTINGS_LS)}, JSON.stringify(parsed));
      }`);
    await d3.executeScript('window.location.reload();');
    await sleep(1500);
    const corruptState = await dashboardProactiveState(d3);
    check('J3', corruptState.enabled === false,
      'a corrupt durable permission record fails closed, never enabling autonomy');

    console.log('');
    if (failures.length) {
      console.error(`${TAG} FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
      process.exitCode = 1;
    } else {
      console.log(`${TAG} PASS — every autonomy-safety assertion held.`);
    }
  } finally {
    await endSession(session3);
    await endSession(session2);
    await endSession(session1);
    try { fakeServer.kill(); } catch { /* already gone */ }
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch { /* absent */ } }
  }
}

main().catch((e) => {
  console.error(`${TAG} FATAL: ${e?.stack ?? e}`);
  process.exit(1);
});
