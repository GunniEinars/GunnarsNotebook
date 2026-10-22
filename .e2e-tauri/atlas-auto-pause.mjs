/**
 * Native (WebView2) acceptance — proactive auto-pause (v3.79.33 corrective).
 *
 * Drives the REAL release binary against an ISOLATED database and a deterministic
 * fake model. Every action below is a real control (or a real chat turn); IPC is
 * used only to seed the project and notebook.
 *
 *   A  a Global Atlas turn pauses proactive work AT TURN START, before any write
 *   B  a Notebook Atlas turn does the same
 *   C  automatic resume happens after the configured inactivity delay
 *   D  manual Pause survives the same delay (never auto-resumed)
 *   E  turning monitoring OFF shows Disabled and never restarts
 *   F  the Dashboard exposes the truthful status/reason attributes
 *
 * Run:  node .e2e-tauri/atlas-auto-pause.mjs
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

const { By, Key, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_auto_pause_${process.pid}.db`);
const FAKE_PORT = Number(process.env.GNN_AUTO_PAUSE_FAKE_PORT || 18087);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const RESUME_MS = 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TAG = '[auto-pause]';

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

async function dashboardReady(driver) {
  await go(driver, '#/');
  await waitUntil(driver, async () => {
    try {
      return await driver.executeScript(
        `return !!document.querySelector('[data-proactive-status] button[role="switch"]');`,
      );
    } catch { return false; }
  }, 30000, 'the Dashboard autonomy panel did not render');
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
    await sleep(700);
  }
}

async function ensureDashboardExpanded(driver) {
  await driver.executeScript(`
    const root = document.querySelector('[data-proactive-status]');
    const header = root && root.querySelector('[role="button"]');
    if (header && header.getAttribute('aria-expanded') !== 'true') header.click();`);
  await sleep(500);
}

async function openSettings(driver) {
  await go(driver, '#/settings');
  await waitUntil(driver, async () => {
    try { return await driver.executeScript(`return !!document.getElementById('autonomous-agent');`); }
    catch { return false; }
  }, 45000, 'Settings did not render the autonomy switch');
}

async function setAutoResumeMinutes(driver, minutes) {
  await openSettings(driver);
  const found = await driver.executeScript(`
    const label = [...document.querySelectorAll('label')]
      .find((l) => /auto-resume delay|bið fyrir sjálfvirka/i.test(l.innerText));
    if (!label) return false;
    const box = label.closest('.grid');
    const input = box && box.querySelector('input[type="number"]');
    if (!input) return false;
    input.setAttribute('data-e2e-auto-resume', '1');
    return true;`);
  if (!found) throw new Error('auto-resume numeric field not found');
  const input = await driver.findElement(By.css('[data-e2e-auto-resume="1"]'));
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', input);
  await sleep(150);
  await input.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await input.sendKeys(Key.DELETE);
  await input.sendKeys(String(minutes));
  await input.sendKeys(Key.TAB);
  await sleep(300);
}

async function setSettingsSwitch(driver, id, desired) {
  await openSettings(driver);
  const current = await driver.executeScript(
    `return document.getElementById(${JSON.stringify(id)}).getAttribute('aria-checked') === 'true';`,
  );
  if (current !== desired) {
    await driver.executeScript(`document.getElementById(${JSON.stringify(id)}).click();`);
    await sleep(250);
  }
}

async function saveSettings(driver) {
  const ok = await driver.executeScript(`
    const b = [...document.querySelectorAll('button')]
      .find((x) => /save changes|vista breytingar/i.test(x.innerText));
    if (!b) return false;
    b.setAttribute('data-e2e-auto-pause-save', '1');
    return true;`);
  if (!ok) throw new Error('Settings Save control not found');
  await driver.findElement(By.css('[data-e2e-auto-pause-save="1"]')).click();
  await sleep(900);
}

async function visibleTextarea(driver) {
  const marked = await driver.executeScript(`
    const all = [...document.querySelectorAll('textarea')].filter(
      (t) => t.offsetParent !== null && !t.disabled,
    );
    // Prefer the Notebook chat input by its own aria-label/placeholder, so a
    // still-open Global Atlas overlay cannot be mistaken for Notebook Atlas.
    const notebook = all.find((t) => {
      const text = ((t.getAttribute('aria-label') || '') + ' ' + (t.placeholder || '')).toLowerCase();
      return text.includes('chat message input') || text.includes('innsláttarreitur')
        || text.includes('about docs') || text.includes('um skjöl');
    });
    const el = notebook || all[0];
    if (!el) return false;
    el.setAttribute('data-e2e-auto-pause-input', '1');
    return true;`);
  if (!marked) throw new Error('no visible chat textarea');
  return await driver.findElement(By.css('[data-e2e-auto-pause-input="1"]'));
}

async function closeGlobalAtlasPanel(driver) {
  const closed = await driver.executeScript(`
    const btn = [...document.querySelectorAll('button')]
      .find((b) => /atlas/i.test(b.innerText) && b.getAttribute('aria-expanded') === 'true');
    if (!btn) return false;
    btn.click();
    return true;`);
  if (closed) await sleep(500);
}

async function sendWithoutWaiting(driver, text) {
  const textarea = await visibleTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, {
    timeoutMs: 6000,
    message: 'the chat turn did not start (textarea never disabled)',
  });
  return textarea;
}

async function waitTurnFinished(driver, textarea, timeoutMs = 60000) {
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, timeoutMs,
    'chat turn did not finish');
}

async function waitStatus(driver, expected, timeoutMs, label) {
  await waitUntil(driver, async () => {
    const st = await proactiveState(driver);
    return st?.status === expected;
  }, timeoutMs, label);
  return await proactiveState(driver);
}

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch { /* absent */ } }

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  fakeServer.stderr.on('data', (d) => process.stderr.write(`${TAG} [fake] ${d}`));

  let session = null;
  try {
    await waitForFakeServer();
    session = await startSession('auto-pause');
    const d = session.driver;
    await waitUntil(d, async () => {
      try {
        return await d.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch { return false; }
    }, 60000, 'the app UI did not mount');

    const project = await invoke(d, 'project_create', {
      data: { name: 'Auto-pause E2E', status: 'active' },
    });
    await invoke(d, 'knowledgebase_create', {
      data: { name: 'Auto-pause Notebook', description: 'native acceptance' },
    });

    // Configure a 1-minute auto-resume and enable proactive monitoring through
    // the REAL Settings controls, then save.
    await setAutoResumeMinutes(d, 1);
    await setSettingsSwitch(d, 'autonomous-agent', true);
    await saveSettings(d);

    await dashboardReady(d);
    let st = await waitStatus(d, 'running', 20000, 'proactive monitoring did not start');
    check('F1', st.status === 'running', `Dashboard reports running (${st.status})`);

    // ── A. Global Atlas turn ────────────────────────────────────────────────
    await fakeReset();
    await fakeQueue({ text: 'Global turn finished.', delayMs: 9000 });
    const globalInput = await sendWithoutWaiting(d, 'Hvað er nýjast í verkefninu?');
    const duringGlobal = await waitStatus(d, 'auto-paused', 5000,
      'Global Atlas did not auto-pause proactive work');
    check('A1', duringGlobal.pauseReason === 'automatic',
      `Global turn paused with the automatic reason (${duringGlobal.pauseReason})`);
    check('A2', duringGlobal.cancellation === 'cancelled',
      'the proactive cancellation token was cancelled at turn start');
    check('A3', Boolean(await globalInput.getAttribute('disabled')),
      'the operator turn was still running while proactive work was paused');
    check('F2', /auto-paused|sjálfvirkt/i.test(duringGlobal.text),
      'the Dashboard label names the automatic pause');
    await waitTurnFinished(d, globalInput);
    check('A4', (await proactiveState(d))?.status === 'auto-paused',
      'proactive work stays paused after the interactive turn ends');

    // ── C. Automatic resume after the configured delay ─────────────────────
    st = await waitStatus(d, 'running', RESUME_MS + 20000,
      'proactive work did not auto-resume after inactivity');
    check('C1', st.status === 'running', 'automatic resume happened after 1 minute of inactivity');
    check('C2', st.pauseReason === '', `the pause reason was cleared (${st.pauseReason})`);

    // ── B. Notebook Atlas turn ──────────────────────────────────────────────
    // The Dashboard panel is NOT mounted on the Notebook route, so the status
    // is read by navigating to the Dashboard immediately after the turn starts.
    // That is also how a user would check it; the pause is durable state.
    await closeGlobalAtlasPanel(d);
    await go(d, '#/notebook');
    await waitUntil(d, async () => {
      try {
        return await d.executeScript(
          `return [...document.querySelectorAll('textarea')].some((t) => t.offsetParent !== null);`,
        );
      } catch { return false; }
    }, 45000, 'the Notebook chat did not render');
    await sleep(1200); // let the notebook list select its first knowledge base
    await fakeReset();
    await fakeQueue({ text: 'Notebook turn finished.', delayMs: 9000 });
    const notebookInput = await sendWithoutWaiting(d, 'Hvað segja heimildirnar?');
    check('B0', Boolean(await notebookInput.getAttribute('disabled')),
      'the Notebook turn started');
    await sleep(500);
    await dashboardReady(d);
    const duringNotebook = await waitStatus(d, 'auto-paused', 5000,
      'Notebook Atlas did not auto-pause proactive work');
    check('B1', duringNotebook.pauseReason === 'automatic',
      `Notebook turn paused with the automatic reason (${duringNotebook.pauseReason})`);
    check('B2', duringNotebook.cancellation === 'cancelled',
      'the proactive token was cancelled for the Notebook turn');
    st = await waitStatus(d, 'running', RESUME_MS + 20000,
      'proactive work did not resume after the Notebook turn');
    check('C3', st.status === 'running', 'automatic resume works after a Notebook turn');

    // ── D. Manual Pause survives the same delay ────────────────────────────
    await dashboardReady(d);
    await ensureDashboardExpanded(d);
    const pauseButton = await d.wait(
      until.elementLocated(By.xpath("//button[contains(., 'Pause') or contains(., 'bið')]")),
      15000, 'Dashboard Pause control not found',
    );
    await pauseButton.click();
    st = await waitStatus(d, 'manual-paused', 10000, 'manual Pause did not take effect');
    check('D1', st.pauseReason === 'manual', `manual Pause recorded (${st.pauseReason})`);
    check('F3', /manual|notanda/i.test(st.text), 'the Dashboard label names the manual pause');
    await sleep(RESUME_MS + 10000);
    st = await proactiveState(d);
    check('D2', st?.status === 'manual-paused', 'manual Pause was NOT auto-resumed after the delay');

    // ── E. OFF is disabled and never restarts ──────────────────────────────
    await dashboardSwitch(d, false);
    st = await waitStatus(d, 'disabled', 15000, 'turning monitoring OFF did not report disabled');
    check('E1', st.status === 'disabled', 'Dashboard reports Disabled');
    await sleep(RESUME_MS + 5000);
    st = await proactiveState(d);
    check('E2', st?.status === 'disabled', 'monitoring stayed off; no automatic resume');

    // IPC read-back: no register row was written by any of this.
    const tasks = await invoke(d, 'task_list', { projectId: project.id });
    check('E3', Array.isArray(tasks) && tasks.length === 0,
      'no task was created by the paused proactive work');

    console.log('');
    if (failures.length) {
      console.error(`${TAG} FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
      process.exitCode = 1;
    } else {
      console.log(`${TAG} PASS — every proactive auto-pause assertion held.`);
    }
  } finally {
    await endSession(session);
    try { fakeServer.kill(); } catch { /* already gone */ }
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch { /* absent */ } }
  }
}

main().catch((e) => {
  console.error(`${TAG} FATAL: ${e?.stack ?? e}`);
  process.exit(1);
});
