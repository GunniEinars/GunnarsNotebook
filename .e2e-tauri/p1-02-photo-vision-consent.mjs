/**
 * ONE ATLAS — P1-02 native PHOTO cloud-vision consent.
 *
 * P1-02a recorded photo cloud vision as "not natively drivable" because its
 * fixed-host provider could not be redirected. That premise is no longer the
 * only option: the application already supports the isolated
 * `GUNNARS_TEST_PROVIDER` seam, which Rust refuses on a production root. This
 * harness runs the REAL Photo Documentation UI and the REAL consent bar against
 * a localhost OpenAI-compatible fixture:
 *
 *   - denial sends ZERO cloud requests and no image bytes leave the machine;
 *   - approval sends EXACTLY ONE request, carrying an image part;
 *   - the prompt is request-only (never a 30-minute feature grant);
 *   - no register row is written.
 *
 * ISOLATION
 *   Disposable data root + WebView2 profile. No external provider, production
 *   data or credential is touched.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { createDisposableTestRoot, removeDisposableTestRoot } from './lib/test-launch-guard.mjs';
import {
  assertConsentDestination,
  resolveConsentThroughUi,
  waitForConsentBar,
} from './lib/cloud-consent.mjs';

const { By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[p1-02-photo-vision]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = createDisposableTestRoot('gn_p1_02_photo_vision_');
const PROFILE = join(ROOT, 'webview2-profile');
const FAKE_PORT = 18097;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-photo-vision-model';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-04-p1-02-vision-import');
const REPORT_PATH = join(EVIDENCE_DIR, 'native-photo-vision-consent.json');
const SETTINGS_KEY = 'gunnars-ai-settings';
const PROJECT_NAME = 'P1-02 Photo Vision Fixture';
const PHOTO_NAME = 'fixture-photo.png';
const PHOTO_PATH = join(ROOT, PHOTO_NAME);

const EXPECTED_CLOUD = {
  provider: 'openai-compatible',
  model: CLOUD_MODEL,
  endpoint: CLOUD_ENDPOINT,
  forbidFallbacks: true,
};

const PNG_1x1_RED =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'p1-02-native-photo-vision-consent',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: {
    selection: 'isolated test-provider override (openai-compatible) -> localhost fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Deterministic local fixture only. No real provider was contacted.',
  },
  checks: [],
  verdict: null,
};

function check(name, ok, detail = '') {
  assertionCount += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` - ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` - ${detail}` : ''}`);
  }
  return Boolean(ok);
}

function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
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
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeQueue(...responses) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}
async function fakeRequests() {
  const res = await fetch(`${FAKE_BASE}/__test__/requests`);
  return (await res.json()).requests;
}
const isCloudRequest = (r) => r.body?.model === CLOUD_MODEL;
async function cloudRequests() {
  return (await fakeRequests()).filter(isCloudRequest);
}

async function waitForMount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
      );
    } catch {
      return false;
    }
  }, 60000, 'app UI did not mount');
}

async function applyCloudFixture(driver) {
  await invoke(driver, 'settings_update', {
    data: { aiProvider: 'openrouter', cloudProvider: 'openrouter' },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem(${JSON.stringify(SETTINGS_KEY)});
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, {
      aiProvider: 'openrouter',
      cloudProvider: 'openrouter',
      customEndpointUrl: ${JSON.stringify(CLOUD_ENDPOINT)},
      customEndpointApiKey: 'fixture-no-real-key',
      customEndpointModel: ${JSON.stringify(CLOUD_MODEL)},
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
    });
    localStorage.setItem(${JSON.stringify(SETTINGS_KEY)}, JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

async function clickByText(driver, xpath, label, timeoutMs = 20000) {
  const el = await driver.wait(until.elementLocated(By.xpath(xpath)), timeoutMs, `${label} missing`);
  await driver.wait(until.elementIsVisible(el), 10000, `${label} is not visible`).catch(() => {});
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', el);
  await el.click().catch(async () => {
    await driver.executeScript('arguments[0].click();', el);
  });
}

/** Click a button whose trimmed text starts with one of `prefixes`. */
async function clickButtonByPrefix(driver, prefixes, label) {
  const deadline = Date.now() + 25000;
  for (;;) {
    const result = await driver.executeScript(
      `const prefixes = arguments[0].map((p) => p.toLowerCase());
       const buttons = [...document.querySelectorAll('button')];
       const b = buttons.find((x) =>
         prefixes.some((p) => x.innerText.trim().toLowerCase().includes(p)),
       );
       if (!b) return { found: '', texts: buttons.map((x) => x.innerText.trim()).filter(Boolean) };
       b.scrollIntoView({ block: 'center' });
       b.click();
       return { found: b.innerText.trim(), texts: [] };`,
      prefixes,
    );
    if (result && result.found) return result.found;
    if (Date.now() >= deadline) {
      throw new Error(`${label} button missing; buttons=${JSON.stringify(result?.texts ?? [])}`);
    }
    await sleep(250);
  }
}

async function clickPhotoCard(driver) {
  for (let i = 0; i < 160; i += 1) {
    const opened = await driver.executeScript(
      `const name = arguments[0];
       let node = [...document.querySelectorAll('button')]
         .find((b) => b.innerText && b.innerText.includes(name));
       if (!node) {
         const label = [...document.querySelectorAll('.text-xs')]
           .find((d) => d.innerText && d.innerText.includes(name));
         node = label ? label.closest('button') : null;
       }
       if (!node) {
         node = [...document.querySelectorAll('div.cursor-pointer')]
           .find((d) => d.innerText && d.innerText.includes(name));
       }
       if (!node) return false;
       node.scrollIntoView({ block: 'center' });
       node.click();
       return true;`,
      PHOTO_NAME,
    );
    if (opened) return true;
    await sleep(250);
  }
  return false;
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(PROFILE, { recursive: true });
  writeFileSync(PHOTO_PATH, Buffer.from(PNG_1x1_RED, 'base64'));

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  let settingsSnapshot = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GNN_LLAMA_BASE_URL: FAKE_BASE,
        WEBVIEW2_USER_DATA_FOLDER: PROFILE,
        GUNNARS_TEST_PROVIDER: 'openai-compatible',
        GUNNARS_TEST_PROVIDER_KEY: 'fixture-no-real-key',
        GUNNARS_TEST_PROVIDER_MODEL: CLOUD_MODEL,
      },
      label: 'p1-02-photo-vision',
      mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await waitForMount(driver);
    settingsSnapshot = await driver.executeScript(
      `return localStorage.getItem(${JSON.stringify(SETTINGS_KEY)});`,
    );

    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active' },
    });
    report.project = { id: project.id, name: PROJECT_NAME };
    await applyCloudFixture(driver);

    // Open the project's real Photo Documentation tab.
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}';`);
    await driver.wait(
      until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(PROJECT_NAME)})]`)),
      20000,
      'project page did not render',
    );
    await clickByText(driver, "//button[@role='tab'][contains(., 'Photos')]", 'Photos tab');
    await clickByText(driver, "//button[contains(., 'Upload')]", 'Upload button');

    const fileInput = await driver.wait(
      until.elementLocated(By.css('input[type="file"][accept*="image"]')),
      15000,
      'photo file input missing',
    );
    await driver.executeScript('arguments[0].style.display = "block";', fileInput);
    await fileInput.sendKeys(PHOTO_PATH);

    // processFiles saves the file + row, then switches to the grid.
    let stored = [];
    for (let i = 0; i < 120 && stored.length === 0; i += 1) {
      stored = await invoke(driver, 'site_photo_list', undefined).catch(() => []);
      if (!stored || stored.length === 0) await sleep(250);
    }
    check('U1-photo-recorded', (stored || []).length === 1, `${(stored || []).length} photo row(s)`);
    const opened = await clickPhotoCard(driver);
    check('U2-photo-card-opened', opened, 'the uploaded photo card opened its detail view');
    if (!opened) throw new Error('the uploaded photo card did not render');
    await sleep(600);

    // ── Denial ─────────────────────────────────────────────────────────────
    await fakeReset();
    await clickButtonByPrefix(driver, ['Analyze', 'Re-analyze', 'Greina'], 'Analyze');
    const denyPrompt = await waitForConsentBar(driver, 30000);
    check('A1-photo-elicit-prompt', Boolean(denyPrompt), 'photo analysis asked for cloud consent');
    if (denyPrompt) {
      assertConsentDestination(denyPrompt.meta, EXPECTED_CLOUD);
      check(
        'A2-feature-request-only',
        !denyPrompt.meta.buttonIds.includes('cloud-consent-allow-conversation'),
        `buttons=${denyPrompt.meta.buttonIds.join(',')}`,
      );
      check(
        'A3-project-bound',
        String(denyPrompt.meta.project) === String(project.id),
        `project=${denyPrompt.meta.project}`,
      );
      const before = (await cloudRequests()).length;
      await sleep(400);
      const after = (await cloudRequests()).length;
      check('A4-no-dispatch-while-pending', before === 0 && after === 0, `${before} -> ${after}`);
      await resolveConsentThroughUi(driver, {
        expected: { ...EXPECTED_CLOUD },
        decision: 'deny',
      });
    }
    await sleep(1500);
    const deniedCloud = await cloudRequests();
    check('B1-denial-zero-cloud', deniedCloud.length === 0, `${deniedCloud.length} cloud request(s)`);
    // Denial correctly falls back to local vision, which on this isolated run
    // has no Ollama endpoint and can wait for its own 300s timeout. Reload to
    // reset the view before the approval scenario.
    await driver.navigate().refresh();
    await waitForMount(driver);
    await clickByText(driver, "//button[@role='tab'][contains(., 'Photos')]", 'Photos tab');
    await clickPhotoCard(driver);
    await sleep(600);

    // ── Approval ───────────────────────────────────────────────────────────
    await fakeReset();
    await fakeQueue(
      'DETECTED ELEMENTS: concrete wall, lift pit\n' +
        'ACTIVITIES: inspection\n' +
        'SAFETY: hard hat and safety vest present; no hazard\n' +
        'QUALITY: good\n' +
        'CAPTION: Site inspection photo.',
    );
    // The first analysis ended in a failure; the visible control becomes
    // Re-analyze. Accept either label.
    await clickButtonByPrefix(driver, ['Analyze', 'Re-analyze', 'Greina'], 'Analyze again');
    const approvePrompt = await waitForConsentBar(driver, 30000);
    check('C1-prompt-again', Boolean(approvePrompt), 'a denial left no standing grant');
    if (approvePrompt) {
      assertConsentDestination(approvePrompt.meta, EXPECTED_CLOUD);
      await resolveConsentThroughUi(driver, {
        expected: { ...EXPECTED_CLOUD },
        decision: 'request',
      });
    }
    let approved = [];
    for (let i = 0; i < 120 && approved.length === 0; i += 1) {
      approved = await cloudRequests();
      if (approved.length === 0) await sleep(250);
    }
    check('C2-exactly-one-cloud', approved.length === 1, `${approved.length} cloud request(s)`);
    const approvedBody = JSON.stringify(approved[0]?.body ?? {});
    check(
      'C3-image-bytes-carried',
      /data:image|image_url|"image"/i.test(approvedBody),
      'the authorized image part reached the fixture',
    );

    const counts = await Promise.all([
      invoke(driver, 'task_list', { projectId: project.id }).catch(() => []),
      invoke(driver, 'risk_list', { projectId: project.id }).catch(() => []),
      invoke(driver, 'rfi_list', { projectId: project.id }).catch(() => []),
    ]);
    check(
      'D1-no-register-write',
      counts.every((rows) => (rows || []).length === 0),
      JSON.stringify(counts.map((rows) => (rows || []).length)),
    );

    report.requests = { approved: approved.length };
    if (failures.length > 0) throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    report.verdict = 'P1-02 NATIVE PHOTO VISION CONSENT ACCEPTANCE PASSED';
  } catch (error) {
    report.verdict = 'P1-02 NATIVE PHOTO VISION CONSENT ACCEPTANCE FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    try {
      if (session && settingsSnapshot !== null) {
        await session.driver.executeScript(
          `localStorage.setItem(${JSON.stringify(SETTINGS_KEY)}, arguments[0]);`,
          settingsSnapshot,
        );
      }
    } catch {
      /* best effort */
    }
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* evidence best effort */
    }
    try {
      if (session) await session.stop();
    } catch {
      /* noop */
    }
    try {
      fakeServer.kill();
    } catch {
      /* noop */
    }
    try {
      removeDisposableTestRoot(ROOT, { purpose: 'P1-02 photo vision acceptance run root' });
    } catch {
      /* noop */
    }
  }
}

main()
  .then(() => {
    console.log(`\n${TAG} PASSED - ${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\n${TAG} FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
