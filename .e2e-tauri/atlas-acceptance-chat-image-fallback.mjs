/**
 * v3.79.21 — NATIVE CONTROLLED CLOUD → LOCAL CHAT-IMAGE FALLBACK.
 *
 * Proves the user-facing chat-image fallback contract on the REAL built app,
 * against a COPY of the real database, with a CONTROLLED cloud failure:
 *
 *   1. the app is configured for CLOUD vision (cloudProvider = gemini) with an
 *      INVALID, isolated credential written only into the disposable copy — the
 *      production credential is never read or modified;
 *   2. a synthetic image is ATTACHED to the global chat (the real file input,
 *      the same path a user's paperclip click drives);
 *   3. the cloud vision attempt is made and FAILS;
 *   4. the failure is classified and the LOCAL qwen3-vl model is used instead;
 *   5. a VISIBLE fallback warning names the attempted provider — the app never
 *      silently claims Gemini analysed the image;
 *   6. the cloud health chip does NOT read "Responding (gemini)" after the
 *      rejected credential.
 *
 * The credential is never logged; only booleans leave the credential layer.
 * Outbound Telegram is neutralised. The localStorage profile is snapshotted and
 * restored.
 *
 * Usage: node .e2e-tauri/atlas-acceptance-chat-image-fallback.mjs
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[chat-image-fallback]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const WORK_DB = join(os.tmpdir(), `gn_chat_image_fallback_${process.pid}.db`);
const OUT_DIR = join(os.tmpdir(), `gn_chat_image_fallback_out_${process.pid}`);
const IMG = join(OUT_DIR, 'synthetic-chat-image.png');

// An obviously invalid, isolated credential. Written ONLY into the disposable
// copy. Never a production key, never logged, never persisted anywhere durable.
const INVALID_GEMINI_KEY = 'AIzaSyGN0INVALID0CONTROLLED0FALLBACK0TEST0KEY';
const TURN_MS = 120_000;
const FALLBACK_WAIT_MS = 90_000;

const report = { startedAt: new Date().toISOString(), checks: [], logs: [], toasts: [], statusTitle: null };
const failures = [];
function check(step, ok, message) {
  report.checks.push({ step, ok: !!ok, message });
  if (ok) console.log(`${TAG}   OK ${step}: ${message}`);
  else { failures.push(`[${step}] ${message}`); console.error(`${TAG}   XX ${step}: ${message}`); }
  return !!ok;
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

const CRC_TABLE = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const t = Buffer.from(type, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); }
function makeScenePng(w, h) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    const row = y * stride + 1;
    for (let x = 0; x < w; x++) {
      // A blue-grey wall with a red band and two dark horizontal bars (ducts),
      // so a local VLM has real content to describe.
      let r = 150, g = 160, b = 175;
      if (y > h * 0.25 && y < h * 0.35) { r = 200; g = 40; b = 40; }
      if ((y > h * 0.55 && y < h * 0.6) || (y > h * 0.72 && y < h * 0.77)) { r = 60; g = 60; b = 70; }
      const o = row + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function startSession() {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: WORK_DB },
    label: 'chat-image-fallback',
    mountTimeoutMs: 90000,
  });
}
async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 90000, 'app UI did not mount');
}

function prepareCopy() {
  if (!existsSync(REAL_DB)) throw new Error(`no live database at ${REAL_DB}`);
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, WORK_DB + suffix);
  }
  neutraliseOutbound(WORK_DB, (m) => console.log(`${TAG} ${m}`));
  const db = new DatabaseSync(WORK_DB);
  try {
    db.exec('DELETE FROM ai_conversations');
    db.exec("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'");
  } finally { db.close(); }
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}
async function isolateRun(driver) {
  await driver.executeScript(`
    const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":29}');
    ai.state = Object.assign({}, ai.state, {
      aiProvider: 'openrouter', cloudProvider: 'gemini',
      autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false,
    });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }`);
  await driver.navigate().refresh();
  await waitMount(driver);
}

async function installLogCapture(driver) {
  await driver.executeScript(`
    if (!window.__gnChatImageLogs) {
      window.__gnChatImageLogs = [];
      const keep = (args) => {
        const flat = args.map((x) => x instanceof Error ? x.message : (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()));
        const joined = flat.join(' ');
        if (/VisionInput|Cloud vision|vision|CloudProviderFactory|gemini/i.test(joined)) {
          if (window.__gnChatImageLogs.length < 4000) window.__gnChatImageLogs.push(joined);
        }
      };
      const ol = console.log.bind(console), ow = console.warn.bind(console), oe = console.error.bind(console);
      console.log = (...a) => { keep(a); ol(...a); };
      console.warn = (...a) => { keep(a); ow(...a); };
      console.error = (...a) => { keep(a); oe(...a); };
    }
    window.__gnChatImageLogs.length = 0;`);
}
async function readLogs(driver) {
  return driver.executeScript('return (window.__gnChatImageLogs || []);');
}

const CHAT_INPUT = 'textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"], textarea';

async function openChat(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  const expanded = await btn.getAttribute('aria-expanded');
  if (expanded !== 'true') { await driver.executeScript('arguments[0].click()', btn); await sleep(600); }
  await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat textarea did not appear');
}

async function attachImage(driver, path) {
  // The real file input is hidden behind the paperclip button; reveal it and
  // hand the driver the path — the same `<input type=file>` a user's click uses.
  await driver.executeScript(`
    const i = document.querySelector('input[type=file][accept="image/*"]');
    if (i) { i.style.display = 'block'; i.style.opacity = '1'; i.style.position = 'fixed'; i.style.top = '0'; i.style.left = '0'; i.style.zIndex = '9999'; }`);
  const input = await driver.wait(until.elementLocated(By.css('input[type=file][accept="image/*"]')), 10000, 'chat file input not found');
  await input.sendKeys(path);
  await driver.wait(async () => {
    try { return await driver.executeScript('return !!document.querySelector(\'img[alt="attachment"]\')'); }
    catch { return false; }
  }, 15000, 'the attached image thumbnail never appeared');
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
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });
}

/** Best-effort wait for the turn to finish (the toast is captured before this). */
async function waitTurnEnd(driver) {
  try {
    const ta = await driver.findElement(By.css(CHAT_INPUT));
    await driver.wait(async () => (await ta.getAttribute('disabled')) === null, TURN_MS, 'the turn did not finish');
  } catch { /* the fallback evidence is already captured */ }
  await sleep(500);
}

async function readToasts(driver) {
  return driver.executeScript('return [...document.querySelectorAll(\'[data-testid="toast"]\')].map((t) => t.innerText);');
}
async function readCloudStatusTitle(driver) {
  return driver.executeScript(`
    const btns = [...document.querySelectorAll('button[title]')];
    // The header AI-status button's tooltip is the multi-line block naming the
    // cloud line ("Cloud AI:" / "Skýja-AI:"). Prefer it; fall back to any title
    // that names the provider.
    const b = btns.find((x) => /Cloud AI:|Skýja-AI:/i.test(x.getAttribute('title') || ''))
      || btns.find((x) => /gemini/i.test(x.getAttribute('title') || ''));
    return b ? b.getAttribute('title') : null;`);
}

async function main() {
  if (!existsSync(APP_EXE)) { console.error(`${TAG} missing built app`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`${TAG} missing msedgedriver`); process.exit(2); }
  rmSync(WORK_DB, { force: true }); rmSync(`${WORK_DB}-wal`, { force: true }); rmSync(`${WORK_DB}-shm`, { force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(IMG, makeScenePng(640, 480));
  prepareCopy();

  let session = null, profileSnapshot = null;
  try {
    session = await startSession();
    const driver = session.driver;
    await waitMount(driver);
    profileSnapshot = await snapshotLocalStorage(driver);

    // Write the CONTROLLED failure configuration into the disposable copy only.
    await invoke(driver, 'settings_update', {
      data: {
        aiProvider: 'openrouter',
        cloudProvider: 'gemini',
        geminiModel: 'gemini-3.1-flash-lite',
        geminiApiKey: INVALID_GEMINI_KEY,
      },
    });
    await isolateRun(driver);

    // Prove the running app holds the isolated cloud config (booleans only).
    const facts = await driver.executeAsyncScript(`const cb=arguments[arguments.length-1];
      const inv=(window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke)||(window.__TAURI_INTERNALS__&&window.__TAURI_INTERNALS__.invoke);
      Promise.resolve(inv('settings_get')).then((s)=>cb({aiProvider:s&&s.aiProvider,cloudProvider:s&&s.cloudProvider,geminiModel:s&&s.geminiModel,hasGeminiKey:!!(s&&s.geminiApiKey),keyIsIsolated:(s&&s.geminiApiKey)==='${INVALID_GEMINI_KEY}'})).catch((e)=>cb({error:String(e)}));`);
    report.facts = facts;
    check('0-config', facts.aiProvider === 'openrouter' && facts.cloudProvider === 'gemini' && facts.hasGeminiKey === true,
      `the app is configured for CLOUD vision with a stored Gemini credential (cloudProvider=${facts.cloudProvider}, hasKey=${facts.hasGeminiKey})`);
    check('0-isolated-credential', facts.keyIsIsolated === true,
      'the stored Gemini credential is the isolated controlled-failure key — the production credential was not used');

    await installLogCapture(driver);
    await openChat(driver);
    await attachImage(driver, IMG);
    check('1-attached', true, 'a synthetic image was attached through the real chat file input');

    await sendTurn(driver, 'Hvað sést á myndinni?');

    // The cloud attempt + fallback happen in the vision pre-pass, BEFORE the text
    // turn finishes. Poll for BOTH the log line and the short-lived (5 s) visible
    // toast while the turn is still running; read after it finishes would miss it.
    let logs = [];
    let toasts = [];
    const started = Date.now();
    while (Date.now() - started < FALLBACK_WAIT_MS) {
      logs = await readLogs(driver);
      const t = await readToasts(driver);
      if (t.length) toasts = t;
      const failedSeen = logs.some((l) => /Cloud vision failed|Cloud vision returned empty/i.test(l));
      if (failedSeen && toasts.length) break;
      if (failedSeen && Date.now() - started > 25_000) break;
      await sleep(700);
    }
    report.logs = logs;
    report.toasts = toasts;
    const all = logs.join('\n');
    await waitTurnEnd(driver);

    const attempted = /Cloud-native vision via gemini/i.test(all);
    const failed = /Cloud vision failed — falling back to local qwen3-vl/i.test(all) || /Cloud vision returned empty/i.test(all);
    check('2-cloud-attempted', attempted, 'the app ATTEMPTED cloud vision via the selected provider (gemini)');
    check('3-cloud-failed-classified', failed, 'the controlled cloud failure was hit and classified');

    const localModelNamed = /local qwen3-vl/i.test(all);
    check('4-local-fallback', localModelNamed, 'the LOCAL qwen3-vl model read the image instead (truthful local attribution)');

    const toastText = toasts.join('\n');
    check('5-visible-warning', toastText.length > 0 && /gemini/i.test(toastText) && /vision|sjón|sj[oó]n/i.test(toastText),
      `a visible fallback warning names the attempted provider (${toasts.length} toast(s))`);

    report.statusTitle = await readCloudStatusTitle(driver);
    const title = report.statusTitle || '';
    const falselyResponding = /(Responding|Svarar) \(gemini\)/.test(title);
    check('6-health-not-green', !falselyResponding && title.length > 0,
      `the cloud health chip does not read "Responding (gemini)" after the rejection (title="${title.replace(/\n/g, ' | ').slice(0, 160)}")`);
  } catch (err) {
    failures.push(`[fatal] ${err && err.stack ? err.stack : err}`);
    console.error(`${TAG} fatal: ${err && err.stack ? err.stack : err}`);
  } finally {
    try { if (session && profileSnapshot) await restoreLocalStorage(session.driver, profileSnapshot); } catch {}
    try { if (session) { const q = await session.stop(); if (!q.ok) console.error(`${TAG} session did not reach quiescence: ${JSON.stringify(q.detail)}`); } } catch {}
  }

  report.failures = failures;
  writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n${TAG} checks=${report.checks.length} failures=${failures.length} report=${join(OUT_DIR, 'report.json')}`);
  if (failures.length) { console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`); process.exit(1); }
  console.log(`${TAG} ALL PASSED`);
  process.exit(0);
}

main();
