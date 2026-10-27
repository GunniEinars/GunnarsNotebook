/**
 * v3.79.21 — LIVE PASTED / ATTACHED CHAT-IMAGE ACCEPTANCE (CLOUD-CONFIGURED).
 *
 * The final live-matrix gap: a REAL image attached to the GLOBAL Atlas chat (the
 * paperclip / paste path a user actually uses), answered by the REAL configured
 * Gemini, with the ACTUAL provider/model proven from canonical runtime evidence —
 * never inferred from the configured `cloudProvider`.
 *
 * The WHOLE image turn runs on a CLOUD-configured isolated instance. A fresh
 * isolated root boots the DEFAULT chat provider (`aiProvider='ollama'`), so
 * `routeTurn` would answer the turn's TEXT on the LOCAL CPU model while only the
 * image pre-pass reached gemini — the harness then depended on the local model's
 * latency and, after a local timeout, the product presented a recovery choice
 * (Dismiss / Use Cloud) that had to be resolved by hand. That is not the
 * acceptance contract this harness exists to prove. Before the image is
 * submitted the instance is configured for CLOUD through the SAME proven
 * mechanism `atlas-acceptance-ordinary-chat-live.mjs` uses (the SQLite `settings`
 * row via `settings_update` plus the renderer store via localStorage, then a
 * remount), so routeTurn sends the turn CLOUD.
 *
 * Env (required — operator supplied, never committed, never logged):
 *   GUNNARS_TEST_PROVIDER=gemini
 *   GUNNARS_TEST_PROVIDER_KEY=<operator secret>
 *   GUNNARS_TEST_PROVIDER_MODEL=gemini-3.1-flash-lite   (default if unset)
 *
 * The credential is read by the app's Rust `test_provider` override: memory-only,
 * refused on the production root, never persisted, never logged. The whole run is
 * under a fresh isolated GUNNARS_DATA_DIR.
 *
 * Proves:
 *   1. the run is on the isolated data root and the test-provider override is ACTIVE;
 *   2. the instance is CLOUD-configured before the image is submitted;
 *   3. a REAL image was attached through the global chat file input;
 *   4. the chat image reached the provider (cloud-native vision via gemini);
 *   5. the app routed the turn CLOUD (its own decision log);
 *   6. no cloud->local VISION fallback occurred;
 *   7. the ACTUAL provider is gemini and the ACTUAL model is the configured one,
 *      from `ai_model_performance` (provider + model_name + request_type);
 *   8. no OpenRouter call and NO LOCAL MODEL CALL AT ALL occurred for the turn;
 *   9. the image pre-pass AND the final answer are both Gemini cloud operations,
 *      correlated to the submit window by request_type (`chat` = the vision
 *      pre-pass, `stream_chat` = the final streamed answer);
 *  10. the cloud-content authorization bar was resolved once through the REAL
 *      control (an expected step, not a failure); a remaining local-timeout
 *      recovery dialog is still a routing/product failure;
 *  11. a real, non-empty visual response was returned;
 *  12. no raw image bytes or key material appear in the captured logs.
 *
 * Usage: node .e2e-tauri/atlas-acceptance-chat-image-live.mjs
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart, waitForAssistantAnswer } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[chat-image-live]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_chat_image_live_${process.pid}_${Date.now()}`);
const OUT_DIR = join(os.tmpdir(), `gn_chat_image_live_out_${process.pid}`);
const IMG = join(ROOT, 'synthetic-chat-image.png');

const PROVIDER = process.env.GUNNARS_TEST_PROVIDER || '';
const KEY = process.env.GUNNARS_TEST_PROVIDER_KEY || '';
const MODEL = process.env.GUNNARS_TEST_PROVIDER_MODEL || 'gemini-3.1-flash-lite';

// The cloud-configured instance: the same two owners the Settings UI writes.
const CLOUD = { aiProvider: 'openrouter', cloudProvider: 'gemini', geminiModel: MODEL };

// The image turn is entirely cloud now, so this bounds a Gemini vision pre-pass
// plus a Gemini streamed answer — never a multi-minute local CPU generation.
const CLOUD_TURN_TIMEOUT_MS = 120_000;

// The product's local-timeout recovery bar (ChatInterface) and the sentinel the
// controller yields on a strictly-local stall. Their presence means the turn did
// NOT run cloud, so it is a FAILURE to report. The cloud-content authorization
// bar is different: it must appear and be resolved through the real control
// before any bytes leave, and it must be gone once the grant is active.
const CONSENT_RE = /Local model timed out|Staðbundið líkan svaraði ekki í tæka tíð/i;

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

const CRC_TABLE = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const t = Buffer.from(type, 'ascii'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); }
function makeScenePng(w, h) {
  const stride = w * 3 + 1; const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) { raw[y * stride] = 0; const row = y * stride + 1; for (let x = 0; x < w; x++) { let r = 150, g = 160, b = 175; if (y > h * 0.25 && y < h * 0.35) { r = 200; g = 40; b = 40; } if ((y > h * 0.55 && y < h * 0.6) || (y > h * 0.72 && y < h * 0.77)) { r = 60; g = 60; b = 70; } const o = row + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const CHAT_INPUT = 'textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"], textarea';
const ASK = 'Hvað sést á myndinni? Lýstu litum og lögun.';
const isMounted = "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;";

async function waitMount(driver, what) {
  await driver.wait(async () => { try { return await driver.executeScript(isMounted); } catch { return false; } }, 90000, what);
}

async function main() {
  if (!existsSync(APP_EXE)) { console.error(`${TAG} missing built app`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`${TAG} missing msedgedriver`); process.exit(2); }
  if (!PROVIDER || PROVIDER !== 'gemini') { console.error(`${TAG} GUNNARS_TEST_PROVIDER must be "gemini" (got "${PROVIDER}")`); process.exit(2); }
  if (!KEY) { console.error(`${TAG} GUNNARS_TEST_PROVIDER_KEY is required (never logged)`); process.exit(2); }
  console.log(`${TAG} provider=gemini model=${MODEL} key=<set>`);

  mkdirSync(ROOT, { recursive: true });
  writeFileSync(IMG, makeScenePng(640, 480));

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
      label: 'chat-image-live', mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await waitMount(driver, 'app UI did not mount');

    // ── The run must be isolated, and the memory-only override must be active.
    const rootStatus = await invoke(driver, 'data_root_status', {}).catch(() => null);
    check('0-isolated', rootStatus?.isolated === true, `the run is on the isolated data root (${rootStatus?.isolated})`);

    const override = await invoke(driver, 'system_test_provider_status', {}).catch(() => null);
    check('0-override', override?.active === true && override?.provider === 'gemini' && override?.hasKey === true,
      `the isolated test-provider override is ACTIVE (provider=${override?.provider}, hasKey=${override?.hasKey})`);

    // ── Cloud-configure the isolated instance BEFORE the image turn, through the
    // SAME two owners the Settings UI writes, then remount so the running app
    // adopts it. This is the exact mechanism `atlas-acceptance-ordinary-chat-live`
    // proved; it is why routeTurn now sends the whole turn CLOUD.
    await invoke(driver, 'settings_update', { data: CLOUD });
    await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
      Object.assign(parsed.state, ${JSON.stringify(CLOUD)});
      localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));`);
    await driver.navigate().refresh();
    await waitMount(driver, 'app UI did not remount after the cloud switch');

    const effective = await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const s = raw ? (JSON.parse(raw).state || {}) : {};
      return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider };`);
    check('0-cloud-config', effective.aiProvider === 'openrouter' && effective.cloudProvider === 'gemini',
      `the instance is configured for CLOUD chat before submit (aiProvider=${effective.aiProvider}, cloudProvider=${effective.cloudProvider})`);

    // Capture the app's own routing/vision/answer lines for independent evidence.
    // Nothing here carries the image bytes or the key, so `12-no-bytes` stays
    // meaningful. Installed AFTER the remount so the wrapper survives.
    await driver.executeScript(`
      if (!window.__gnChatImageLiveLogs) {
        window.__gnChatImageLiveLogs = [];
        const keep = (args) => {
          const s = args.map((x) => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' ');
          // Record WHY a turn produced (or failed to produce) an answer — the
          // routing decision, the vision line, the model's own response line and
          // any local-backend line — not just the vision lines.
          if (/VisionInput|Cloud vision|Cloud-native|CloudProviderFactory|TestProvider|AgentController|OllamaService|OllamaMetrics|Turn routed|\\[Atlas\\]/i.test(s)) { if (window.__gnChatImageLiveLogs.length < 4000) window.__gnChatImageLiveLogs.push(s); }
        };
        const ol = console.log.bind(console), ow = console.warn.bind(console), oe = console.error.bind(console);
        console.log = (...a) => { keep(a); ol(...a); };
        console.warn = (...a) => { keep(a); ow(...a); };
        console.error = (...a) => { keep(a); oe(...a); };
      }
      window.__gnChatImageLiveLogs.length = 0;`);

    // Open the GLOBAL Atlas chat and attach the image through the real file input.
    const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
    if ((await btn.getAttribute('aria-expanded')) !== 'true') { await driver.executeScript('arguments[0].click()', btn); await sleep(600); }
    await driver.executeScript(`
      const i = document.querySelector('input[type=file][accept="image/*"]');
      if (i) { i.style.display = 'block'; i.style.opacity = '1'; i.style.position = 'fixed'; i.style.top = '0'; i.style.left = '0'; i.style.zIndex = '9999'; }`);
    const input = await driver.wait(until.elementLocated(By.css('input[type=file][accept="image/*"]')), 10000, 'chat file input not found');
    await input.sendKeys(IMG);
    await driver.wait(async () => { try { return await driver.executeScript('return !!document.querySelector(\'img[alt="attachment"]\')'); } catch { return false; } }, 15000, 'the attached image thumbnail never appeared');
    check('1-attached', true, 'a real image was attached through the global chat file input');

    // Send ONE turn with REAL keystrokes and a freshly located textarea. React's
    // controlled input is value-tracked: a synthetic value-set can desync the
    // underlying React state, so this uses the proven scroll/focus/Ctrl+A/Delete/
    // type/Enter pattern the codebase's multi-turn harnesses rely on.
    const ta = await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 15000, 'chat input missing');
    await driver.wait(until.elementIsVisible(ta), 10000, 'chat input is not visible');
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
    await sleep(200);
    await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
    await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
    await ta.sendKeys(Key.DELETE);
    await ta.sendKeys(ASK);
    const t0 = Date.now();
    report.submitAt = t0;
    await ta.sendKeys(Key.ENTER);
    await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });

    // B2 final closure — cloud content is permissioned. The image pre-pass is
    // the first cloud dispatch, so the ONE shared bar opens before any bytes
    // leave. Click "Allow for this conversation" through the REAL control; the
    // same grant then covers the text turn.
    const consentBar = await driver.wait(
      until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')),
      20000,
      'the cloud-content authorization bar did not appear for the image turn'
    );
    const allowConversation = await consentBar.findElement(
      By.css('[data-testid="cloud-consent-allow-conversation"]')
    );
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', allowConversation);
    await driver.executeScript('arguments[0].click()', allowConversation);
    await sleep(400);
    check('0-consent', true, 'the operator authorized cloud for this conversation through the real bar');

    // Read the VISIBLE answer only once the turn is terminal AND the assistant
    // body carries text — bounded, DOM re-queried every poll (the vision pre-pass
    // appends the answer placeholder). The whole turn is cloud now, so the bound
    // is a Gemini vision pre-pass + streamed answer, not a local CPU generation.
    report.answer = await waitForAssistantAnswer(driver, { timeoutMs: CLOUD_TURN_TIMEOUT_MS });

    const logs = await driver.executeScript('return (window.__gnChatImageLiveLogs || []);');
    report.logs = logs;
    const all = logs.join('\n');
    // The model's own final line, so the next run can be attributed from
    // canonical evidence rather than from the DOM alone (a truncated preview of
    // the raw response, never the full body).
    report.modelResponse = (all.match(/\[AgentController\] Full response from model: (.*)/) || [])[1] ?? null;

    check('2-cloud-vision-attempted', /Cloud-native vision via gemini/i.test(all), 'the chat image reached the provider (cloud-native vision via gemini)');
    check('3-routed-cloud', /Turn routed to CLOUD/i.test(all), 'the app routed the turn to CLOUD (its own decision log)');
    check('4-no-fallback', !/Cloud vision failed|Cloud vision returned empty/i.test(all), 'no cloud→local vision fallback occurred');

    // ── Telemetry, correlated to the submit window (t0). The image turn carries
    // TWO logical Gemini operations: the non-streaming VISION pre-pass
    // (`request_type='chat'`) and the streamed FINAL ANSWER
    // (`request_type='stream_chat'`). Both must be present and cloud-attributed,
    // and neither may be a local provider.
    const calls = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) ?? [];
    report.calls = calls.map((r) => ({ provider: String(r.provider ?? ''), model: String(r.model_name ?? ''), type: String(r.request_type ?? ''), ok: !!r.success, at: Number(r.timestamp ?? 0) })).filter((c) => c.at >= t0);
    const geminiCalls = report.calls.filter((c) => /gemini/i.test(c.provider) && /gemini/i.test(c.model));
    const actual = geminiCalls[0];
    report.actualProvider = actual?.provider ?? null;
    report.actualModel = actual?.model ?? null;
    const visionCalls = geminiCalls.filter((c) => c.type === 'chat');
    const answerCalls = geminiCalls.filter((c) => c.type === 'stream_chat');
    report.visionCalls = visionCalls;
    report.answerCalls = answerCalls;

    check('5-actual-provider', !!actual && actual.provider === 'gemini', `the ACTUAL provider is gemini ("${actual?.provider ?? 'none'}")`);
    check('5-actual-model', !!actual && actual.model.includes(MODEL), `the ACTUAL model is the configured one ("${actual?.model ?? 'none'}" ~ "${MODEL}")`);
    check('6-no-openrouter', !report.calls.some((c) => /openrouter/i.test(c.provider)), 'no OpenRouter call occurred');

    // ── NO LOCAL MODEL CALL AT ALL. The root is intentionally CLOUD-configured,
    // so ANY ollama/llamacpp row during the turn means the routing did not hold
    // (or the product fell back locally) — a FAILURE, not a permitted answer.
    const localCalls = report.calls.filter((c) => /ollama|llamacpp/i.test(c.provider));
    report.localCalls = localCalls;
    check('7-no-local', localCalls.length === 0,
      `no local model call occurred during the cloud-configured image turn ` +
      `(local calls: ${localCalls.map((c) => `${c.provider}/${c.model}/${c.type}`).join(', ') || 'none'})`);

    // ── The vision pre-pass and the final answer are BOTH separate cloud ops.
    // `2-cloud-vision-attempted` proves the image reached gemini; the telemetry
    // proves a Gemini non-streaming `chat` row (the pre-pass) AND a Gemini
    // `stream_chat` row (the final answer) landed in the submit window, so one
    // row cannot falsely stand for the whole turn.
    check('8-cloud-vision-telemetry', visionCalls.length >= 1,
      `the Gemini vision pre-pass is present in telemetry (request_type=chat rows: ${visionCalls.length})`);
    check('9-cloud-answer-telemetry', answerCalls.length >= 1,
      `the Gemini final answer is present in telemetry (request_type=stream_chat rows: ${answerCalls.length})`);

    // ── The cloud-content authorization bar must be GONE after the click; a
    // remaining bar means the grant did not resolve. A local-timeout recovery
    // message is still evidence the turn did not stay cloud.
    const consentVisible = await driver.executeScript(`
      const body = document.body ? document.body.innerText : '';
      return !!document.querySelector('[data-testid="cloud-consent-bar"]') ||
        /Local model timed out|Staðbundið líkan svaraði ekki í tæka tíð/i.test(body);`);
    report.consentVisible = !!consentVisible;
    check('10-consent-resolved', !consentVisible && !CONSENT_RE.test(all),
      'the authorization bar was resolved through the real control and the cloud turn proceeded');

    // `report.answer` was read by `waitForAssistantAnswer`, which returns only
    // once the assistant body is non-empty AND the turn is terminal — a REAL
    // user-visible response, never telemetry. A consent marker in the body is not
    // a response and is excluded here as well as by `10-no-consent`.
    check('11-real-response', report.answer.trim().length > 20 && !CONSENT_RE.test(report.answer),
      `a real visual response was returned (${report.answer.trim().length} chars)`);

    check('12-no-bytes', !/data:image\//.test(all) && !all.includes(KEY), 'no raw image data-url or key material appears in the captured logs');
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
