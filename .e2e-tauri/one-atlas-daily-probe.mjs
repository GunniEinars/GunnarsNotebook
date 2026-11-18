/**
 * DIAGNOSTIC probe (not a certification): where does a ONE ATLAS conversation live,
 * and does it survive a refresh, a project-page navigation, and a restart?
 *
 * Run: node .e2e-tauri/one-atlas-daily-probe.mjs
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

const { By, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_daily_probe_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const FAKE_PORT = 15200 + (process.pid % 200);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const NOW = Date.now();

let fakeServer = null;
let session = null;
const log = [];

function record(step, extra = {}) {
  let db = null;
  try {
    const d = new DatabaseSync(DB_PATH, { readOnly: true });
    db = d
      .prepare('SELECT id, project_id, length(messages) AS len, messages FROM ai_conversations')
      .all()
      .map((r) => {
        let n = 0;
        try {
          n = JSON.parse(r.messages).length;
        } catch {
          /* ignore */
        }
        return { id: r.id, project_id: r.project_id, messages: n };
      });
    d.close();
  } catch (e) {
    db = `no-db: ${e.message}`;
  }
  log.push({ step, ...extra, db });
  console.log(`[probe] ${step}`, JSON.stringify({ ...extra, db }));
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

async function mount(driver) {
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'mount'
  );
}

async function openAtlas(driver) {
  const btn = await driver.wait(seleniumPkg.until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000);
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(700);
  }
}

async function ask(driver, text) {
  const ta = await driver.wait(seleniumPkg.until.elementLocated(By.css('textarea')), 20000);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'turn start' });
  await waitFor(async () => (await ta.getAttribute('disabled')) === null, 120000, 'turn end');
  await sleep(1500);
  return driver.executeScript(
    "const n=[...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')]; return n.length?n[n.length-1].innerText:'';"
  );
}

async function domMessageCount(driver) {
  return driver.executeScript(
    "return [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')].length;"
  );
}

async function startSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: join(HERE, 'driver', 'msedgedriver.exe'),
    env: { GUNNARS_DATA_DIR: ROOT, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'), GNN_LLAMA_BASE_URL: FAKE_BASE },
    label,
    mountTimeoutMs: 90000,
  });
}

async function main() {
  if (!existsSync(APP_EXE)) throw new Error('build the app first');
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(join(ROOT, 'webview2'), { recursive: true });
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

  try {
    session = await startSession('probe-1');
    const driver = session.driver;
    await mount(driver);
    await driver.executeScript(`
      const s={aiProvider:'ollama',autonomousAgentEnabled:false,inboxWatchEnabled:false,calendarWatchEnabled:false};
      const k='gunnars-ai-settings'; const p=JSON.parse(localStorage.getItem(k)||'{"state":{},"version":32}');
      Object.assign(p.state,s); localStorage.setItem(k, JSON.stringify(p)); localStorage.removeItem('kb-selection');`);
    await driver.navigate().refresh();
    await mount(driver);
    await openAtlas(driver);

    const alpha = await invoke(driver, 'project_create', { data: { name: 'Probe Alpha', status: 'active' } });
    const bravo = await invoke(driver, 'project_create', { data: { name: 'Probe Bravo', status: 'active' } });
    await invoke(driver, 'task_create', {
      data: { projectId: alpha.id, title: 'Alpha task', status: 'todo', assignee: 'A', dueDate: NOW + 86400000 },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: bravo.id, title: 'Bravo task', status: 'todo', assignee: 'B', dueDate: NOW + 86400000 },
    });
    record('after seed', { alpha: alpha.id, bravo: bravo.id });

    const a1 = await ask(driver, 'Give me a complete briefing on Probe Alpha.');
    record('after global briefing #1', {
      domAssistant: await domMessageCount(driver),
      answerHead: a1.split('\n')[0],
    });

    const a2 = await ask(driver, 'What is the status of Probe Alpha?');
    record('after global turn #2', { domAssistant: await domMessageCount(driver), answerHead: a2.split('\n')[0] });

    await driver.navigate().refresh();
    await mount(driver);
    await openAtlas(driver);
    await sleep(2500);
    record('after refresh (still global)', { domAssistant: await domMessageCount(driver) });

    await driver.executeScript(`window.location.hash = '#/projects/${alpha.id}';`);
    await sleep(3000);
    record('on Alpha project page', { domAssistant: await domMessageCount(driver) });
    await openAtlas(driver);

    const a3 = await ask(driver, 'Give me a complete briefing on Probe Alpha.');
    record('after Alpha-page briefing', { domAssistant: await domMessageCount(driver), answerHead: a3.split('\n')[0] });

    await driver.executeScript(`window.location.hash = '#/projects/${bravo.id}';`);
    await sleep(3000);
    record('on Bravo project page', { domAssistant: await domMessageCount(driver) });
    await openAtlas(driver);

    const b1 = await ask(driver, 'Give me a complete briefing on Probe Bravo.');
    record('after Bravo-page briefing', {
      domAssistant: await domMessageCount(driver),
      answerHead: b1.split('\n')[0],
      mentionsBravo: b1.includes('Probe Bravo'),
      mentionsAlpha: b1.includes('Probe Alpha'),
    });

    // The daily-use sequence: leave the project page, go back to the portfolio,
    // and continue the GLOBAL conversation. Does the global history survive?
    await driver.executeScript("window.location.hash = '#/';");
    await sleep(3000);
    record('back on Dashboard (before turn)', {
      domAssistant: await domMessageCount(driver),
      domFirstAssistant: await driver.executeScript(
        "const n=[...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')]; return n.length?n[0].innerText.slice(0,80):'';"
      ),
    });
    await openAtlas(driver);
    const g3 = await ask(driver, 'What is the status of Probe Alpha?');
    record('after global turn on Dashboard', {
      domAssistant: await domMessageCount(driver),
      answerHead: g3.split('\n')[0],
      domFirstAssistant: await driver.executeScript(
        "const n=[...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')]; return n.length?n[0].innerText.slice(0,80):'';"
      ),
    });

    await session.stop();
    session = null;
    session = await startSession('probe-2');
    const driver2 = session.driver;
    await mount(driver2);
    await openAtlas(driver2);
    await sleep(2500);
    record('restart on Dashboard', { domAssistant: await domMessageCount(driver2) });

    await driver2.executeScript(`window.location.hash = '#/projects/${alpha.id}';`);
    await sleep(3000);
    await openAtlas(driver2);
    await sleep(1500);
    record('restart on Alpha page', {
      domAssistant: await domMessageCount(driver2),
      bodyHasAlphaBriefing: (await driver2.executeScript('return document.body.innerText;')).includes(
        'FACTS — from project records'
      ),
    });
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
    writeFileSync(join(REPO, 'docs', 'acceptance-evidence', '2026-11-01-one-atlas-daily-use', 'probe.json'), JSON.stringify(log, null, 2));
    console.log('[probe] root kept:', ROOT);
  }
}

main().catch((e) => {
  console.error('[probe] FATAL', e);
  process.exitCode = 1;
});
