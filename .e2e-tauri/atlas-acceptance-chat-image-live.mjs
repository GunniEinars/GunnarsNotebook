/**
 * v3.79.21 — LIVE PASTED / ATTACHED CHAT-IMAGE ACCEPTANCE.
 *
 * The final live-matrix gap: a REAL image attached to the GLOBAL Atlas chat (the
 * paperclip / paste path a user actually uses), answered by the REAL configured
 * Gemini, with the ACTUAL provider/model proven from canonical runtime evidence —
 * never inferred from the configured `cloudProvider`.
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
 *   1. the chat image reaches the provider (the app logs the attempted provider);
 *   2. the ACTUAL provider is gemini and the ACTUAL model is the configured one,
 *      from `ai_model_performance` (provider + model_name + request_type);
 *   3. no OpenRouter call and no cloud->local VISION fallback occurred (no
 *      fallback log, no local vision-model call);
 *   4. a real visual response was returned;
 *   5. no raw image bytes or key material appear in the captured logs.
 *
 * The ordinary (non-image) Gemini chat turn is deliberately NOT part of this
 * harness. On a fresh isolated root the app's chat provider is the default
 * local-only stack (`aiProvider='ollama'`), so `routeTurn` answers the turn's
 * TEXT on the local model ("provider is local-only", atlasRuntime/routing.ts)
 * while the image pre-pass still goes to gemini through the test-provider
 * override. An isolated root therefore makes TWO calls for an image turn and the
 * local one is the ordinary chat ANSWER, not the vision transport. Proving an
 * ordinary CLOUD chat needs a cloud-configured instance, which is its own
 * acceptance concern: `atlas-acceptance-ordinary-chat-live.mjs`.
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
    await driver.wait(async () => { try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); } catch { return false; } }, 90000, 'app UI did not mount');

    // The isolated override must be active and production must be untouched.
    const rootStatus = await invoke(driver, 'data_root_status', {}).catch(() => null);
    check('0-isolated', rootStatus?.isolated === true, `the run is on the isolated data root (${rootStatus?.isolated})`);

    await driver.executeScript(`
      if (!window.__gnChatImageLiveLogs) {
        window.__gnChatImageLiveLogs = [];
        const keep = (args) => {
          const s = args.map((x) => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' ');
          // Broad enough to record WHY a turn produced (or failed to produce) an
          // answer — the model's own response line and the local backend lines —
          // not just the vision lines. Nothing here carries the image bytes or
          // the key, so check 8-no-bytes stays meaningful.
          if (/VisionInput|Cloud vision|Cloud-native|CloudProviderFactory|TestProvider|AgentController|OllamaService|OllamaMetrics|\[Atlas\]/i.test(s)) { if (window.__gnChatImageLiveLogs.length < 4000) window.__gnChatImageLiveLogs.push(s); }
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

    const ta = await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 15000, 'chat input missing');
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
    await driver.executeScript(`const t = arguments[0]; const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; setter.call(t, arguments[1]); t.dispatchEvent(new Event('input', { bubbles: true }));`, ta, 'Hvað sést á myndinni? Lýstu litum og lögun.');
    await sleep(300);
    const t0 = Date.now();
    await ta.sendKeys(Key.ENTER);
    await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });

    // Read the VISIBLE answer only once the turn is terminal AND the assistant
    // body carries text. The previous flow polled `disabled === null` and then
    // read the last assistant bubble ONCE: on an image turn the assistant
    // placeholder is appended only AFTER the (non-streaming) vision pre-pass, so
    // a completion signal that clears early reads an empty placeholder and
    // reports "0 chars" for a turn whose local CPU answer is still generating
    // (a real answer here takes ~2 minutes). State-driven, bounded, DOM
    // re-queried every poll — and it still FAILS a turn that truly never answers.
    report.answer = await waitForAssistantAnswer(driver, { timeoutMs: 300_000 });

    const logs = await driver.executeScript('return (window.__gnChatImageLiveLogs || []);');
    report.logs = logs;
    const all = logs.join('\n');
    // The model's own final line, so the next run can be attributed from
    // canonical evidence rather than from the DOM alone (a truncated preview of
    // the raw response, never the full body).
    report.modelResponse = (all.match(/\[AgentController\] Full response from model: (.*)/) || [])[1] ?? null;
    check('2-cloud-vision-attempted', /Cloud-native vision via gemini/i.test(all), 'the chat image reached the provider (cloud-native vision via gemini)');
    check('3-no-fallback', !/Cloud vision failed|Cloud vision returned empty/i.test(all), 'no cloud→local fallback occurred');

    const calls = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) ?? [];
    report.calls = calls.map((r) => ({ provider: String(r.provider ?? ''), model: String(r.model_name ?? ''), type: String(r.request_type ?? ''), ok: !!r.success, at: Number(r.timestamp ?? 0) })).filter((c) => c.at >= t0);
    const actual = report.calls.find((c) => /gemini/i.test(c.provider) && /gemini/i.test(c.model));
    report.actualProvider = actual?.provider ?? null;
    report.actualModel = actual?.model ?? null;
    check('4-actual-provider', !!actual && actual.provider === 'gemini', `the ACTUAL provider is gemini ("${actual?.provider ?? 'none'}")`);
    check('4-actual-model', !!actual && actual.model.includes(MODEL), `the ACTUAL model is the configured one ("${actual?.model ?? 'none'}" ~ "${MODEL}")`);
    check('5-no-openrouter', !report.calls.some((c) => /openrouter/i.test(c.provider)), 'no OpenRouter call occurred');

    // ── The no-local contract is about the IMAGE-ANALYSIS transport, not about
    // "any local call". On a fresh isolated root the app's chat provider is the
    // default local-only stack (`aiProvider='ollama'`), so an image turn makes
    // TWO calls: gemini for the image PRE-PASS (forced by the test-provider
    // override) and the LOCAL TEXT model for the ordinary chat ANSWER
    // (`routeTurn`: "provider is local-only"). A local image-analysis/fallback
    // call would be provider `ollama` running the VISION model (`qwen3-vl...`);
    // the legitimate local chat answer is provider `llamacpp` running the TEXT
    // model (`qwen3.5:4b`). Asserting "no local call anywhere" would flag that
    // configured local answer as if it were a vision fallback - which is exactly
    // the mis-attribution this refinement removes. The vision transport is
    // already proven cloud by `2-cloud-vision-attempted` + `3-no-fallback`.
    const localCalls = report.calls.filter((c) => /ollama|llamacpp/i.test(c.provider));
    const localVisionCalls = localCalls.filter((c) => /qwen.*vl|llava|vision/i.test(c.model));
    report.localCalls = localCalls;
    report.localVisionCalls = localVisionCalls;
    check('6-no-local', localVisionCalls.length === 0,
      'no LOCAL call acted as the image-analysis/fallback transport ' +
      `(local vision-model calls: ${localVisionCalls.length}; configured local text ` +
      `answer(s), allowed: ${localCalls.map((c) => `${c.provider}/${c.model}/${c.type}`).join(', ') || 'none'})`);

    // `report.answer` was already read above via `waitForAssistantAnswer`, which
    // returns only once the assistant body is non-empty AND the turn is terminal
    // — so this asserts a REAL user-visible visual response, never telemetry.
    check('7-real-response', report.answer.trim().length > 20, `a real visual response was returned (${report.answer.trim().length} chars)`);

    check('8-no-bytes', !/data:image\//.test(all) && !all.includes(KEY), 'no raw image data-URL or key material appears in the captured logs');

    // The ordinary (non-image) cloud chat turn is proven separately, on a
    // CLOUD-configured isolated instance, by
    // `atlas-acceptance-ordinary-chat-live.mjs`. It is deliberately not run in
    // this session: on a fresh isolated root the chat provider is local-only, so
    // it would exercise the local answer path, not the cloud text path this
    // harness does not claim.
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
