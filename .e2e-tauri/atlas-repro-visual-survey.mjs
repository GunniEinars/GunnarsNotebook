/**
 * 3.79.2 forensic — REAL-provider visual-survey reproduction with RAW capture.
 *
 * Runs the BUILT application against a WAL-complete COPY of the real database
 * (outbound credentials neutralised, conversations cleared) and replays the
 * EXACT user request that failed in production (read live from the real
 * conversation `doc_analysis_1790670640342`, never from tracked source).
 *
 * Before the turn, `window.fetch` and `console.*` are wrapped IN THE PAGE so
 * the harness can recover, without touching production code:
 *
 *   - every Gemini Direct request body (the prompt + tools the model received);
 *   - every Gemini Direct response stream, verbatim (what the model ACTUALLY
 *     wrote, before any normalization);
 *   - the app's own `[ArtifactStructure]` / `[Atlas]` / `[AgentController]`
 *     log lines;
 *   - the bounded content-free compatibility ring (`window.__gnArtifactCompat`).
 *
 * Everything lands in a report file; nothing is asserted here. This is the
 * evidence-gathering tool, not a gate.
 *
 * Usage:
 *   node .e2e-tauri/atlas-repro-visual-survey.mjs
 *   (optional) GNN_REPRO_RUNS=1  number of fresh sessions (default 1)
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[repro-visual-survey]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const RUN_DIR = join(os.tmpdir(), `gn_repro_visual_survey_${process.pid}`);
const WORK_DB = join(RUN_DIR, 'repro.db');
const OUT_DIR = join(RUN_DIR, 'out');
const TD_PORT = 4464;
const NATIVE_PORT = 4465;
const TURN_MS = 600_000;
const RUNS = Math.max(1, Number(process.env.GNN_REPRO_RUNS || 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The exact failing request, read from the real database — never committed. */
function loadFailingRequest() {
  const db = new DatabaseSync(REAL_DB, { readOnly: true });
  try {
    const row = db
      .prepare('SELECT messages FROM ai_conversations WHERE id = ?')
      .get('doc_analysis_1790670640342');
    if (!row) return null;
    const messages = JSON.parse(row.messages);
    const user = messages.find((m) => m.role === 'user');
    return user ? String(user.content) : null;
  } finally {
    db.close();
  }
}

function prepareCopy() {
  if (!existsSync(REAL_DB)) throw new Error(`no live database at ${REAL_DB}`);
  mkdirSync(OUT_DIR, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(WORK_DB + suffix, { force: true });
    if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, WORK_DB + suffix);
  }
  neutraliseOutbound(WORK_DB, (m) => console.log(`${TAG} ${m}`));
  const db = new DatabaseSync(WORK_DB);
  try {
    db.exec('DELETE FROM ai_conversations');
    db.exec("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'");
  } finally {
    db.close();
  }
}

async function startSession() {
  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    env: { ...process.env, GUNNARS_DB_PATH: WORK_DB },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  await waitMount(driver);
  return { driver, td };
}
async function endSession(s) {
  try { if (s?.driver) await s.driver.quit(); } catch {}
  try { s?.td?.kill(); } catch {}
  await sleep(2500);
}
async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 90000, 'app UI did not mount');
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function installCapture(driver) {
  await driver.executeScript(`
    if (!window.__gnRaw) {
      window.__gnRaw = [];
      window.__gnConsole = [];
      const origFetch = window.fetch.bind(window);
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const rec = { at: Date.now(), url: String(url).replace(/key=[^&]+/, 'key=REDACTED'), request: null, status: null, sse: null, pending: false };
        const isGemini = String(url).includes('generativelanguage.googleapis.com');
        if (isGemini) {
          try { rec.request = init && init.body ? String(init.body) : null; } catch (e) { rec.request = 'unreadable: ' + e; }
          if (window.__gnRaw.length < 60) window.__gnRaw.push(rec);
        }
        return origFetch(input, init).then((res) => {
          if (isGemini) {
            rec.status = res.status;
            rec.pending = true;
            try {
              const clone = res.clone();
              clone.text().then((t) => { rec.sse = t.length > 400000 ? t.slice(0, 400000) + '…TRUNCATED' : t; rec.pending = false; })
                .catch((e) => { rec.sse = 'read failed: ' + String(e); rec.pending = false; });
            } catch (e) { rec.sse = 'clone failed: ' + String(e); rec.pending = false; }
          }
          return res;
        });
      };
      for (const level of ['log', 'warn', 'error']) {
        const orig = console[level].bind(console);
        console[level] = function (...args) {
          try {
            if (window.__gnConsole.length < 8000) {
              window.__gnConsole.push({ level, at: Date.now(), text: args.map((a) => { try { return typeof a === 'string' ? a : JSON.stringify(a); } catch { return String(a); } }).join(' | ').slice(0, 4000) });
            }
          } catch (e) { /* ignore */ }
          return orig(...args);
        };
      }
    }
  `);
}

async function readCapture(driver) {
  return driver.executeAsyncScript(`
    const cb = arguments[arguments.length - 1];
    const wait = [];
    for (const r of (window.__gnRaw || [])) { if (r.pending) wait.push(new Promise((res) => { const t0 = Date.now(); const iv = setInterval(() => { if (!r.pending || Date.now() - t0 > 8000) { clearInterval(iv); res(); } }, 200); })); }
    Promise.all(wait).then(() => cb({
      raw: window.__gnRaw || [],
      console: window.__gnConsole || [],
      compat: (window.__gnArtifactCompat && window.__gnArtifactCompat.events) ? window.__gnArtifactCompat.events() : null,
    }));
  `);
}

async function isolateRun(driver, kbId) {
  await driver.executeScript(`
    const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":29}');
    ai.state = Object.assign({}, ai.state, { autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }
    localStorage.setItem('kb-selection', JSON.stringify({ state: { selectedKbId: arguments[0], activeAnalysisRequestId: null }, version: 1 }));`,
    kbId);
  await driver.navigate().refresh();
  await waitMount(driver);
}

const CHAT_INPUT = 'textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]';

async function openNotebook(driver, kbName) {
  await driver.executeScript(`window.location.hash = '#/notebook';`);
  await driver.wait(until.elementLocated(By.xpath(`//*[contains(text(), ${JSON.stringify(kbName)})]`)), 25000, 'notebook page did not show the KB');
  await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 25000, 'notebook chat input never appeared');
  await sleep(1000);
}

async function openDocSelector(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath(
    "//button[contains(normalize-space(.), 'Öll skjöl') or contains(normalize-space(.), 'All docs')]"
  )), 15000, 'document selector button not found');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  await sleep(400);
}

async function selectDocByFragment(driver, fragment) {
  const input = await driver.wait(until.elementLocated(By.xpath(
    `//label[.//span[contains(text(), ${JSON.stringify(fragment)})]]//input[@type='checkbox']`
  )), 15000, `document containing "${fragment}" not in the selector`);
  await driver.executeScript('arguments[0].click();', input);
  await sleep(400);
  return driver.executeScript('return !!arguments[0].checked;', input);
}

async function closeDocSelector(driver) {
  try {
    const btn = await driver.findElement(By.xpath(
      "//button[contains(normalize-space(.), '2 skjöl') or contains(normalize-space(.), '2 docs')]"
    ));
    await driver.executeScript('arguments[0].click();', btn);
    await sleep(300);
  } catch { /* nicety */ }
}

async function sendTurn(driver, text) {
  const ta = await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 15000, 'chat input missing');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await driver.executeScript(`
    const t = arguments[0];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(t, arguments[1]);
    t.dispatchEvent(new Event('input', { bubbles: true }));`, ta, text);
  await sleep(300);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 15000, 'the turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, TURN_MS, 'the turn did not finish');
  await sleep(2500);
  return Date.now() - t0;
}

async function lastAnswerText(driver) {
  return driver.executeScript(function () {
    const ta = [...document.querySelectorAll('textarea')].find((t) =>
      /Innsláttarreitur spjallskilaboða|Chat message input/.test(t.getAttribute('aria-label') || ''));
    let panel = ta || null;
    while (panel && !panel.querySelector('div.justify-start')) panel = panel.parentElement;
    const nodes = panel ? [...panel.querySelectorAll('div.justify-start')] : [];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';
  });
}

async function main() {
  if (!existsSync(APP_EXE)) { console.error(`${TAG} missing built app — run the release build first`); process.exit(2); }
  const request = loadFailingRequest();
  if (!request) { console.error(`${TAG} could not read the failing request from ${REAL_DB}`); process.exit(2); }
  console.log(`${TAG} loaded the real failing request (${request.length} chars)`);

  const summary = { startedAt: new Date().toISOString(), requestChars: request.length, runs: [] };
  for (let run = 1; run <= RUNS; run += 1) {
    console.log(`\n${TAG} ═══ run ${run}/${RUNS} ═══`);
    prepareCopy();
    let session = null;
    const runReport = { run };
    try {
      session = await startSession();
      const driver = session.driver;
      await installCapture(driver);
      const kbs = (await invoke(driver, 'knowledgebase_list', {})) || [];
      const kb = kbs.find((k) => String(k.name || '').includes('Ölgerðin'));
      if (!kb) throw new Error('Ölgerðin KB not found');
      const linkDb = new DatabaseSync(WORK_DB, { readOnly: true });
      const linkRow = linkDb.prepare('SELECT project_id FROM project_knowledge_bases WHERE knowledge_base_id = ? LIMIT 1').get(kb.id);
      linkDb.close();
      const projectId = linkRow?.project_id;
      if (!projectId) throw new Error('KB has no linked project');
      runReport.kb = { id: kb.id, name: kb.name, projectId };

      await isolateRun(driver, kb.id);
      await installCapture(driver);
      await openNotebook(driver, kb.name);
      const beforeArts = ((await invoke(driver, 'artifact_list', { projectId })) || []).map((a) => a.id);
      await openDocSelector(driver);
      const sel = [];
      sel.push(await selectDocByFragment(driver, 'Léttur veggur (austur)'));
      sel.push(await selectDocByFragment(driver, 'Léttur veggur (Vestur)'));
      runReport.selected = sel;
      await closeDocSelector(driver);

      const turnMs = await sendTurn(driver, request);
      runReport.turnMs = turnMs;
      runReport.answer = (await lastAnswerText(driver)).slice(0, 6000);
      const afterArts = ((await invoke(driver, 'artifact_list', { projectId })) || []);
      runReport.artifacts = afterArts.map((a) => ({ id: a.id, title: a.title, type: a.artifactType, created: a.createdAt }));
      runReport.newArtifacts = afterArts.filter((a) => !beforeArts.includes(a.id)).map((a) => a.id);

      const capture = await readCapture(driver);
      runReport.raw = capture.raw;
      runReport.console = (capture.console || []).filter((l) =>
        /ArtifactStructure|\[Atlas\]|GeminiService|AgentController|artifact|Artifact/.test(l.text)
      ).slice(-500);
      runReport.compat = capture.compat;
      for (const r of runReport.raw) {
        if (r.request) {
          try { r.requestJson = JSON.parse(r.request); } catch { r.requestJson = null; }
          r.request = undefined;
        }
      }
    } catch (err) {
      runReport.fatal = err && err.stack ? err.stack : String(err);
      console.error(`${TAG} fatal: ${runReport.fatal}`);
    } finally {
      try { await endSession(session); } catch {}
    }
    summary.runs.push(runReport);
    writeFileSync(join(OUT_DIR, `run-${run}.json`), JSON.stringify(runReport, null, 2), 'utf8');
    console.log(`${TAG} run ${run}: artifacts=${(runReport.newArtifacts || []).length} answer="${String(runReport.answer || '').slice(0, 200).replace(/\n/g, ' / ')}"`);
  }
  writeFileSync(join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\n${TAG} reports in ${OUT_DIR}`);
  process.exit(0);
}

main();
