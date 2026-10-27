/**
 * v3.79.21 — LIVE ORDINARY GEMINI ATLAS CHAT (no image).
 *
 * The ordinary-text companion to `atlas-acceptance-chat-image-live.mjs`. That
 * harness proves the chat-image -> gemini VISION transport; this one proves an
 * ordinary TEXT turn is answered by the REAL configured Gemini, on a CLOUD
 * configured isolated instance. The two concerns are deliberately separate: an
 * image turn on a fresh isolated root also makes a LOCAL text call (the chat
 * answer of the default local-only provider), which belongs to neither concern.
 *
 * Env (required - operator supplied, never committed, never logged):
 *   GUNNARS_TEST_PROVIDER=gemini
 *   GUNNARS_TEST_PROVIDER_KEY=<operator secret>
 *   GUNNARS_TEST_PROVIDER_MODEL=gemini-3.1-flash-lite   (default if unset)
 *
 * The credential is read by the app's Rust `test_provider` override: memory-only,
 * refused on the production root, never persisted, never logged. The whole run is
 * under a fresh isolated GUNNARS_DATA_DIR.
 *
 * Proves:
 *   0. the run is on the isolated data root and the override is active;
 *   1. an ordinary text turn is sent through the global chat with REAL keystrokes
 *      (NOT a synthetic value-set, which desyncs React's controlled input on a
 *      second send - the harness/UI-sequencing defect this harness avoids);
 *   2. the ACTUAL provider is gemini and the ACTUAL model is the configured one,
 *      from `ai_model_performance` (provider + model_name + request_type) - never
 *      inferred from settings;
 *   3. no OpenRouter call and no local call occurred for the turn;
 *   4. a real response was returned.
 *
 * Usage: node .e2e-tauri/atlas-acceptance-ordinary-chat-live.mjs
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[ordinary-chat-live]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_ordinary_chat_live_${process.pid}_${Date.now()}`);
const OUT_DIR = join(os.tmpdir(), `gn_ordinary_chat_live_out_${process.pid}`);

const PROVIDER = process.env.GUNNARS_TEST_PROVIDER || '';
const KEY = process.env.GUNNARS_TEST_PROVIDER_KEY || '';
const MODEL = process.env.GUNNARS_TEST_PROVIDER_MODEL || 'gemini-3.1-flash-lite';

// A plain factual ask: it routes to `answer_in_chat` (no register, no document,
// no artifact), so the turn is exactly the ordinary chat path under test.
const ASK = 'Svara\u00f0u \u00ed einni stuttri setningu: hva\u00f0 er h\u00f6fu\u00f0borg \u00cdslands?';
const CHAT_INPUT = 'textarea[aria-label="Innsl\u00e1ttarreitur spjallskilabo\u00f0a"], textarea[aria-label="Chat message input"], textarea';
const TURN_FINISH_MS = 90_000;

const report = { startedAt: new Date().toISOString(), checks: [], logs: [], calls: [], answer: '' };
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

const isMounted = "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;";
async function waitMount(driver, what) {
  await driver.wait(async () => { try { return await driver.executeScript(isMounted); } catch { return false; } }, 90000, what);
}

async function main() {
  if (!existsSync(APP_EXE)) { console.error(`${TAG} missing built app`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`${TAG} missing msedgedriver`); process.exit(2); }
  if (PROVIDER !== 'gemini') { console.error(`${TAG} GUNNARS_TEST_PROVIDER must be "gemini" (got "${PROVIDER}")`); process.exit(2); }
  if (!KEY) { console.error(`${TAG} GUNNARS_TEST_PROVIDER_KEY is required (never logged)`); process.exit(2); }
  console.log(`${TAG} provider=gemini model=${MODEL} key=<set>`);

  mkdirSync(ROOT, { recursive: true });

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'),
        GUNNARS_TEST_PROVIDER: PROVIDER,
        GUNNARS_TEST_PROVIDER_KEY: KEY,
        GUNNARS_TEST_PROVIDER_MODEL: MODEL,
      },
      label: 'ordinary-chat-live', mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await waitMount(driver, 'app UI did not mount');

    const rootStatus = await invoke(driver, 'data_root_status', {}).catch(() => null);
    check('0-isolated', rootStatus?.isolated === true, `the run is on the isolated data root (${rootStatus?.isolated})`);

    const override = await invoke(driver, 'system_test_provider_status', {}).catch(() => null);
    check('0-override', override?.active === true && override?.provider === 'gemini' && override?.hasKey === true,
      `the isolated test-provider override is ACTIVE (provider=${override?.provider}, hasKey=${override?.hasKey})`);

    // A fresh isolated root defaults to the LOCAL-ONLY chat stack
    // (`aiProvider='ollama'`), where `routeTurn` correctly keeps the turn local
    // ("provider is local-only"). Ordinary CLOUD chat therefore requires a
    // cloud-configured instance. Configure it through the SAME two owners the
    // Settings UI writes (the SQLite `settings` row via `settings_update`, and
    // the renderer store via localStorage), then remount so the running app
    // adopts it - exactly the mechanism `atlas-e2e.mjs` proved.
    const cloud = { aiProvider: 'openrouter', cloudProvider: 'gemini', geminiModel: MODEL };
    await invoke(driver, 'settings_update', { data: cloud });
    await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
      Object.assign(parsed.state, ${JSON.stringify(cloud)});
      localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));`);
    await driver.navigate().refresh();
    await waitMount(driver, 'app UI did not remount after the cloud switch');

    const effective = await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const s = raw ? (JSON.parse(raw).state || {}) : {};
      return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider };`);
    check('0-cloud-config', effective.aiProvider === 'openrouter' && effective.cloudProvider === 'gemini',
      `the instance is configured for CLOUD chat (aiProvider=${effective.aiProvider}, cloudProvider=${effective.cloudProvider})`);

    // Capture the app's own routing + cloud lines for independent evidence that
    // the turn took the CLOUD path (the telemetry below is authoritative on the
    // ACTUAL provider; this shows the decision the app made).
    await driver.executeScript(`
      if (!window.__gnOrdinaryChatLogs) {
        window.__gnOrdinaryChatLogs = [];
        const keep = (args) => {
          const s = args.map((x) => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' ');
          if (/Turn routed|AgentController|Cloud|gemini|VisionInput|Atlas/i.test(s)) { if (window.__gnOrdinaryChatLogs.length < 4000) window.__gnOrdinaryChatLogs.push(s); }
        };
        const ol = console.log.bind(console), ow = console.warn.bind(console), oe = console.error.bind(console);
        console.log = (...a) => { keep(a); ol(...a); };
        console.warn = (...a) => { keep(a); ow(...a); };
        console.error = (...a) => { keep(a); oe(...a); };
      }
      window.__gnOrdinaryChatLogs.length = 0;`);

    // Open the GLOBAL Atlas chat (the same paperclip surface a user drives).
    const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
    if ((await btn.getAttribute('aria-expanded')) !== 'true') { await driver.executeScript('arguments[0].click()', btn); await sleep(600); }

    // Send ONE ordinary text turn with REAL keystrokes and a freshly located
    // textarea. React's controlled input is a value-tracked input: a synthetic
    // value-set + `input` event can desync the underlying React state (this is
    // why the codebase's multi-turn harnesses type instead of clear()+assign),
    // so this uses the proven pattern - scroll/focus, Ctrl+A, Delete, type, Enter.
    const ta = await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 15000, 'chat input missing');
    await driver.wait(until.elementIsVisible(ta), 10000, 'chat input is not visible');
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
    await sleep(200);
    await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
    await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
    await ta.sendKeys(Key.DELETE);
    await ta.sendKeys(ASK);
    const t0 = Date.now();
    await ta.sendKeys(Key.ENTER);
    await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the text turn did not start' });

    // B2 final closure — a cloud turn asks before sending content. Authorize
    // this conversation through the REAL control; the same grant covers the
    // rest of the acceptance turn.
    const consentBar = await driver.wait(
      until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')),
      20000,
      'the cloud-content authorization bar did not appear for the text turn'
    );
    const allowConversation = await consentBar.findElement(
      By.css('[data-testid="cloud-consent-allow-conversation"]')
    );
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', allowConversation);
    await driver.executeScript('arguments[0].click()', allowConversation);
    await sleep(400);
    check('0-consent', true, 'the operator authorized cloud for this conversation through the real bar');

    await driver.wait(async () => (await ta.getAttribute('disabled')) === null, TURN_FINISH_MS, 'the text turn did not finish');
    await sleep(1500);

    const logs = await driver.executeScript('return (window.__gnOrdinaryChatLogs || []);');
    report.logs = logs;
    const all = logs.join('\n');
    check('1-routed-cloud', /Turn routed to CLOUD/i.test(all), 'the app routed the turn to CLOUD (its own decision log)');

    const calls = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) ?? [];
    report.calls = calls
      .map((r) => ({ provider: String(r.provider ?? ''), model: String(r.model_name ?? ''), type: String(r.request_type ?? ''), ok: !!r.success, at: Number(r.timestamp ?? 0) }))
      .filter((c) => c.at >= t0);
    const actual = report.calls.find((c) => /gemini/i.test(c.provider) && /gemini/i.test(c.model));
    report.actualProvider = actual?.provider ?? null;
    report.actualModel = actual?.model ?? null;
    check('2-actual-provider', !!actual && actual.provider === 'gemini', `the ACTUAL provider is gemini ("${actual?.provider ?? 'none'}")`);
    check('2-actual-model', !!actual && actual.model.includes(MODEL), `the ACTUAL model is the configured one ("${actual?.model ?? 'none'}" ~ "${MODEL}")`);
    check('3-no-openrouter', !report.calls.some((c) => /openrouter/i.test(c.provider)), 'no OpenRouter call occurred for the text turn');
    check('4-no-local', !report.calls.some((c) => /ollama|llamacpp/i.test(c.provider)), 'no local model call occurred for the text turn');

    report.answer = await driver.executeScript(`
      const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
      return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
    check('5-real-response', (report.answer || '').trim().length > 2, `a real response was returned (${(report.answer || '').trim().length} chars)`);
  } catch (err) {
    failures.push(`[fatal] ${err && err.stack ? err.stack : err}`);
    console.error(`${TAG} fatal: ${err && err.stack ? err.stack : err}`);
  } finally {
    try { if (session) await session.stop(); } catch { /* best effort */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  report.failures = failures;
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n${TAG} checks=${report.checks.length} failures=${failures.length} report=${join(OUT_DIR, 'report.json')}`);
  if (failures.length) { console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`); process.exit(1); }
  console.log(`${TAG} ALL PASSED`);
}

main();
