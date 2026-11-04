/**
 * ONE ATLAS - P1-02 final closure: non-chat vision import consent.
 *
 * WHY THIS EXISTS
 *   The 2026-11-04 full-system audit named one remaining cloud-egress residual:
 *   `describeImagesForChat` defaulted `allowCloud` to true, so a non-chat image
 *   description (EmailImportDialog) could send image bytes with no applicable
 *   grant. This harness drives the REAL installed-style binary, the REAL
 *   EmailImportDialog and the REAL shared consent bar against a deterministic
 *   localhost provider fixture.
 *
 * WHAT IT PROVES NATIVELY
 *   A. Cloud selected, no consent yet: clicking Analyze shows the ONE consent
 *      prompt and sends NOTHING while it is open.
 *   B. Denial sends ZERO cloud requests and creates NO email-intel row.
 *   C. Approval sends EXACTLY ONE cloud request carrying the pasted email (and
 *      the authorized screenshot part), and the imported row stores the project.
 *   D. A restart inherits no feature consent: a fresh prompt is required.
 *   E. Explicit Local raises no prompt and sends ZERO cloud requests.
 *   F. No register row is written unless the user saves the analyzed record.
 *
 * PROVIDER SEAM
 *   Isolated `GUNNARS_TEST_PROVIDER=openai-compatible` (Rust refuses it on a
 *   production root) + `customEndpointUrl` pointing at the local fixture. The
 *   stored `cloudProvider` is `openrouter` so the real EmailImportDialog takes
 *   its image-capable branch; the ACTUAL service resolved at dispatch is the
 *   override, which is what the consent prompt discloses. No external provider
 *   is contacted and no output validation is bypassed.
 *
 * ISOLATION
 *   Disposable `GUNNARS_DATA_DIR`, disposable WebView2 profile, snapshot/restore
 *   of the ONE localStorage key this harness touches. Production data, the
 *   installed app and credentials are never opened.
 *
 * Run after an unbundled build:
 *   node .e2e-tauri/one-atlas-vision-import-consent.mjs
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
  readConsentBar,
  resolveConsentThroughUi,
  waitForConsentBar,
} from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[p1-02-vision-import]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = createDisposableTestRoot('gn_p1_02_vision_import_');
const PROFILE = join(ROOT, 'webview2-profile');
const FAKE_PORT = 18095;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-vision-import-model';
const LOCAL_MODEL = 'qwen3.5:4b';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const EVIDENCE_DIR = join(
  REPO,
  'docs',
  'acceptance-evidence',
  '2026-11-04-p1-02-vision-import',
);
const REPORT_PATH = join(EVIDENCE_DIR, 'native-vision-import-consent.json');
const SETTINGS_KEY = 'gunnars-ai-settings';
const PROJECT_NAME = 'P1-02 Vision Import Fixture';
const SCREENSHOT_PATH = join(ROOT, 'fixture-screenshot.png');
const EMAIL_MARKER = 'VISION-IMPORT-MARKER';
const EMAIL_TEXT = `From: Fixture Sender <fixture@example.invalid>
Subject: ${EMAIL_MARKER} - lift pit clarification
Date: 2026-11-04

Please confirm the reinforcement around the lift pit. No additional bars are required.
`;

const EXPECTED_CLOUD = {
  provider: 'openai-compatible',
  model: CLOUD_MODEL,
  endpoint: CLOUD_ENDPOINT,
  forbidFallbacks: true,
};

const ANALYSIS_JSON = JSON.stringify({
  senderName: 'Fixture Sender',
  senderEmail: 'fixture@example.invalid',
  senderCompany: 'Fixture Co',
  subject: 'Lift pit clarification',
  emailDate: '2026-11-04',
  summary: 'Confirmation that no additional reinforcement is required around the lift pit.',
  urgency: 'routine',
  suggestedActions: [],
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'p1-02-native-vision-import-consent',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: {
    selection: 'isolated test-provider override (openai-compatible) â†’ localhost fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Deterministic local fixture only. No real provider was contacted.',
  },
  checks: [],
  requests: [],
  limitations: [
    'Fake model only: this proves the application contract, never model quality.',
    'Fixed-host providers (OpenRouter, Gemini, DeepSeek) are not contacted.',
    'No production credential, project, register or conversation is read.',
  ],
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

// A real 1x1 PNG. The EmailImportDialog reads it through the real file input.
const PNG_1x1_RED =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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
const payloadText = (r) => JSON.stringify(r.body?.messages || []);
const isCloudRequest = (r) => r.body?.model === CLOUD_MODEL;
const isLocalRequest = (r) => r.body?.model === LOCAL_MODEL;
async function cloudRequests(marker) {
  return (await fakeRequests()).filter(
    (r) => isCloudRequest(r) && (!marker || payloadText(r).includes(marker)),
  );
}
async function localRequests(marker) {
  return (await fakeRequests()).filter(
    (r) => isLocalRequest(r) && (!marker || payloadText(r).includes(marker)),
  );
}
async function waitForCloudRequests(marker, minimum, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await cloudRequests(marker);
    if (found.length >= minimum) return found;
    if (Date.now() >= deadline) return found;
    await sleep(250);
  }
}
async function waitForLocalRequests(marker, minimum, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await localRequests(marker);
    if (found.length >= minimum) return found;
    if (Date.now() >= deadline) return found;
    await sleep(250);
  }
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

async function openSession(label, { testProvider = true } = {}) {
  const env = {
    GUNNARS_DATA_DIR: ROOT,
    GNN_LLAMA_BASE_URL: FAKE_BASE,
    WEBVIEW2_USER_DATA_FOLDER: PROFILE,
  };
  if (testProvider) {
    // The supported isolated test-provider seam. Rust refuses it on a
    // production root and suppresses external side effects. It is deliberately
    // OFF for the Explicit Local scenario: the override is an explicit cloud
    // intent and would contradict the local-only selection.
    env.GUNNARS_TEST_PROVIDER = 'openai-compatible';
    env.GUNNARS_TEST_PROVIDER_KEY = 'fixture-no-real-key';
    env.GUNNARS_TEST_PROVIDER_MODEL = CLOUD_MODEL;
  }
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env,
    label,
    mountTimeoutMs: 90000,
  });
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
  const state = await driver.executeScript(`
    const raw = localStorage.getItem(${JSON.stringify(SETTINGS_KEY)});
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, url: s.customEndpointUrl, model: s.customEndpointModel };
  `);
  check(
    'cloud-fixture-selection',
    state.aiProvider === 'openrouter' &&
      state.cloudProvider === 'openrouter' &&
      String(state.url).replace(/\/+$/, '') === CLOUD_ENDPOINT &&
      state.model === CLOUD_MODEL,
    JSON.stringify(state),
  );
  const override = await invoke(driver, 'system_test_provider_status', undefined).catch(() => null);
  check(
    'test-provider-override-active',
    Boolean(override && override.active && override.provider === 'openai-compatible'),
    JSON.stringify(override),
  );
}

async function applyLocalFixture(driver) {
  await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
  await driver.executeScript(`
    const raw = localStorage.getItem(${JSON.stringify(SETTINGS_KEY)});
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.aiProvider = 'ollama';
    localStorage.setItem(${JSON.stringify(SETTINGS_KEY)}, JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

/**
 * Open the PROJECT-LOCKED Email tab. The dialog then derives its project from
 * the page (`lockedProjectId`), which is the real project-bound import flow and
 * removes any chance of testing an unselected project. No project dropdown is
 * rendered, so the imported row and the consent grant must carry this project.
 */
async function goToEmails(driver) {
  await driver.executeScript(`window.location.hash = '#/emails';`);
  await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Import Email')]")),
    20000,
    'Email Register did not render',
  );
}

async function openImportDialog(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Import Email')]")),
    15000,
    'Import Email button missing',
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  const dialog = await driver.wait(
    until.elementLocated(By.xpath("//div[@role='dialog']")),
    15000,
    'the email import dialog did not open',
  );
  await driver.wait(until.elementIsVisible(dialog), 10000);
  return dialog;
}

/** Re-acquire the dialog on every use: an analysis re-render can replace the node. */
async function currentDialog(driver) {
  return driver.findElement(By.css('div[role="dialog"]'));
}

async function closeImportDialog(driver) {
  const body = await driver.findElement(By.css('body'));
  await body.sendKeys(Key.ESCAPE);
  await driver.wait(async () => {
    const bars = await driver.findElements(By.css('div[role="dialog"]'));
    return bars.length === 0;
  }, 10000, 'the email import dialog did not close');
}

async function selectProjectInDialog(driver, projectName) {
  const deadline = Date.now() + 20000;
  for (;;) {
    const dialog = await currentDialog(driver);
    const trigger = await dialog.findElement(By.css('button[role="combobox"]'));
    await driver.executeScript('arguments[0].click();', trigger);
    const option = await driver.wait(
      until.elementLocated(
        By.xpath(`//div[@role='option'][contains(., ${JSON.stringify(projectName)})]`),
      ),
      10000,
      `project option "${projectName}" did not render`,
    );
    await driver.executeScript('arguments[0].click();', option);
    await sleep(350);
    const chosen = (await (await currentDialog(driver))
      .findElement(By.css('button[role="combobox"]'))
      .then((el) => el.getText())
      .catch(() => '')) || '';
    if (chosen.includes(projectName)) return;
    if (Date.now() >= deadline) {
      throw new Error(`project selection did not take; trigger="${chosen}"`);
    }
  }
}

async function pasteEmailText(driver, text) {
  const dialog = await currentDialog(driver);
  const area = await dialog.findElement(By.css('textarea'));
  await driver.executeScript('arguments[0].focus();', area);
  await area.sendKeys(text);
}

async function attachScreenshot(driver) {
  const dialog = await currentDialog(driver);
  const fileInput = await dialog.findElement(By.css('input[type="file"]'));
  // The real input is visually hidden behind the drop zone. Revealing the input
  // changes no product behaviour; sendKeys is the real file-selection path.
  await driver.executeScript('arguments[0].style.display = "block";', fileInput);
  await fileInput.sendKeys(SCREENSHOT_PATH);
  await driver.wait(
    until.elementLocated(By.xpath("//img[contains(@alt, 'Screenshot') or contains(@alt, 'skjá')]")),
    15000,
    'the attached screenshot thumbnail did not render',
  );
}

async function clickButtonContaining(driver, needles, label) {
  const deadline = Date.now() + 20000;
  let seen = [];
  for (;;) {
    seen = [];
    let dialogs = [];
    try {
      dialogs = await driver.findElements(By.css('div[role="dialog"]'));
    } catch {
      dialogs = [];
    }
    for (const dialog of dialogs) {
      let buttons = [];
      try {
        buttons = await dialog.findElements(By.css('button'));
      } catch {
        buttons = [];
      }
      for (const button of buttons) {
        const text = (await button.getText().catch(() => '')).trim();
        seen.push(text);
        const enabled = await button.isEnabled().catch(() => false);
        const lower = text.toLowerCase();
        if (
          enabled &&
          needles.some((needle) => lower.includes(needle.toLowerCase()))
        ) {
          await driver.executeScript(
            'arguments[0].scrollIntoView({block:"center"}); arguments[0].click();',
            button,
          );
          return true;
        }
      }
    }
    if (Date.now() >= deadline) {
      throw new Error(`${label} button missing; dialog buttons=${JSON.stringify(seen.slice(0, 40))}`);
    }
    await sleep(250);
  }
}

async function clickAnalyze(driver) {
  await clickButtonContaining(driver, ['Analyze Email', 'Greina'], 'Analyze Email');
}

async function waitForAnalysisError(driver, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let nodes = [];
    try {
      const dialog = await currentDialog(driver);
      nodes = await dialog.findElements(
        By.xpath(".//*[contains(@class,'text-destructive') or contains(@class,'destructive')]"),
      );
    } catch {
      nodes = [];
    }
    for (const node of nodes) {
      const text = (await node.getText().catch(() => '')).trim();
      if (text.length > 0) return text;
    }
    if (Date.now() >= deadline) return null;
    await sleep(300);
  }
}

async function waitForAnalysisPreview(driver, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let text = '';
    try {
      const dialog = await currentDialog(driver);
      text = await dialog.getText();
    } catch {
      text = '';
    }
    if (/Lift pit clarification|Fixture Sender/.test(text)) return text;
    if (Date.now() >= deadline) return null;
    await sleep(300);
  }
}

async function clickSave(driver) {
  await clickButtonContaining(driver, ['Save Email Record', 'Vista'], 'Save Email Record');
}

async function readSettingsSnapshot(driver) {
  return driver.executeScript(`return localStorage.getItem(${JSON.stringify(SETTINGS_KEY)});`);
}
async function restoreSettingsSnapshot(driver, snapshot) {
  await driver.executeScript(
    `const v = arguments[0];
     if (v === null || v === undefined) localStorage.removeItem(${JSON.stringify(SETTINGS_KEY)});
     else localStorage.setItem(${JSON.stringify(SETTINGS_KEY)}, v);`,
    snapshot,
  );
}

async function emailRows(driver, projectId) {
  return invoke(driver, 'email_intel_list', { projectId }).catch(() => []);
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(PROFILE, { recursive: true });
  writeFileSync(SCREENSHOT_PATH, Buffer.from(PNG_1x1_RED, 'base64'));

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  let settingsSnapshot = null;
  try {
    session = await openSession('p1-02-vision-import-1');
    let driver = session.driver;
    await waitForMount(driver);
    settingsSnapshot = await readSettingsSnapshot(driver);
    console.log(`${TAG} app mounted (isolated root ${ROOT})`);

    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active' },
    });
    report.project = { id: project.id, name: PROJECT_NAME };

    await applyCloudFixture(driver);
    await goToEmails(driver);

    // â”€â”€ A. Prompt first; nothing leaves while it is open â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    await fakeReset();
    await openImportDialog(driver);
    await selectProjectInDialog(driver, PROJECT_NAME);
    await pasteEmailText(driver, EMAIL_TEXT);
    await attachScreenshot(driver);
    await clickAnalyze(driver);

    const firstPrompt = await waitForConsentBar(driver, 30000);
    check('A1-consent-prompt', Boolean(firstPrompt), 'the email import asked for cloud consent');
    if (firstPrompt) {
      assertConsentDestination(firstPrompt.meta, EXPECTED_CLOUD);
      check(
        'A2-project-bound',
        String(firstPrompt.meta.project) === String(project.id),
        `project=${firstPrompt.meta.project}`,
      );
      check(
        'A2b-request-only',
        !firstPrompt.meta.buttonIds.includes('cloud-consent-allow-conversation'),
        `buttons=${firstPrompt.meta.buttonIds.join(',')}`,
      );
      const before = (await cloudRequests(EMAIL_MARKER)).length;
      await sleep(400);
      const after = (await cloudRequests(EMAIL_MARKER)).length;
      check('A3-no-dispatch-while-pending', before === 0 && after === 0, `${before} â†’ ${after}`);
      await resolveConsentThroughUi(driver, {
        expected: { ...EXPECTED_CLOUD },
        decision: 'deny',
      });
    }

    // â”€â”€ B. Denial: zero cloud requests, no imported row â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const deniedError = await waitForAnalysisError(driver, 60000);
    const deniedCloud = await cloudRequests(EMAIL_MARKER);
    check('B1-denial-zero-cloud', deniedCloud.length === 0, `${deniedCloud.length} cloud request(s)`);
    check(
      'B2-denial-truthful',
      Boolean(deniedError) && /not authorized|nothing was sent|ekkert/i.test(deniedError),
      `"${String(deniedError ?? '').slice(0, 140)}"`,
    );
    const rowsAfterDenial = await emailRows(driver, project.id);
    check('B3-denial-no-row', rowsAfterDenial.length === 0, `${rowsAfterDenial.length} row(s)`);

    // â”€â”€ C. Approval: exactly one request, project-bound imported row â”€â”€â”€â”€â”€â”€â”€
    // The same dialog after a denial: the user simply tries again. The project
    // selection made for A is still in force, so the imported row must carry it.
    await fakeReset();
    await fakeQueue(ANALYSIS_JSON);
    await clickAnalyze(driver);
    const approvePrompt = await waitForConsentBar(driver, 30000);
    check('C1-prompt-again-after-denial', Boolean(approvePrompt), 'a denial left no standing grant');
    if (approvePrompt) {
      assertConsentDestination(approvePrompt.meta, EXPECTED_CLOUD);
      await resolveConsentThroughUi(driver, {
        expected: { ...EXPECTED_CLOUD },
        decision: 'request',
      });
    }
    const preview = await waitForAnalysisPreview(driver, 60000);
    check('C2-analysis-preview', Boolean(preview), 'the analyzed email preview rendered');
    const approvedCloud = await waitForCloudRequests(EMAIL_MARKER, 1, 30000);
    check('C3-exactly-one-cloud', approvedCloud.length === 1, `${approvedCloud.length} cloud request(s)`);
    const approvedBody = JSON.stringify(approvedCloud[0]?.body ?? {});
    check('C4-email-carried', approvedBody.includes(EMAIL_MARKER), 'the pasted email reached the authorized route');
    check(
      'C5-image-carried-under-grant',
      /data:image|image_url|"image"/i.test(approvedBody),
      'the authorized screenshot part reached the same request',
    );

    await clickSave(driver);
    await sleep(2500);
    const allRows = await invoke(driver, 'email_intel_list', {}).catch(() => []);
    const rowsAfterSave = (allRows || []).filter((row) => row.projectId === project.id);
    check(
      'C6-one-imported-row',
      rowsAfterSave.length === 1,
      `${rowsAfterSave.length} project row(s); all=${JSON.stringify(
        (allRows || []).map((row) => ({ p: row.projectId, s: row.subject })),
      )}`,
    );
    if (rowsAfterSave[0]) {
      check(
        'C7-project-bound',
        rowsAfterSave[0].projectId === project.id,
        `projectId=${rowsAfterSave[0].projectId}`,
      );
      check(
        'C8-subject-stored',
        /Lift pit clarification/.test(String(rowsAfterSave[0].subject ?? '')),
        `subject="${rowsAfterSave[0].subject}"`,
      );
    }
    report.requests.approvedVisionImport = approvedCloud.length;

    // â”€â”€ D. A restart inherits no feature consent â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    await session.stop();
    session = null;
    session = await openSession('p1-02-vision-import-2');
    driver = session.driver;
    await waitForMount(driver);
    // A boot can clear the renderer-only custom endpoint. Re-assert the SAME
    // fixture before the restart scenario; configuration is not consent.
    await applyCloudFixture(driver);
    await goToEmails(driver);
    await fakeReset();
    await openImportDialog(driver);
    await selectProjectInDialog(driver, PROJECT_NAME);
    await pasteEmailText(driver, EMAIL_TEXT);
    await clickAnalyze(driver);
    const restartPrompt = await waitForConsentBar(driver, 30000);
    check('D1-restart-requires-consent', Boolean(restartPrompt), 'the restart raised a fresh prompt');
    if (restartPrompt) {
      assertConsentDestination(restartPrompt.meta, EXPECTED_CLOUD);
      await resolveConsentThroughUi(driver, {
        expected: { ...EXPECTED_CLOUD },
        decision: 'deny',
      });
    }
    await sleep(1200);
    const restartCloud = await cloudRequests(EMAIL_MARKER);
    check('D2-restart-denial-zero-cloud', restartCloud.length === 0, `${restartCloud.length} cloud request(s)`);

    // â”€â”€ E. Explicit Local: no prompt, no cloud â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    // A fresh process WITHOUT the cloud test-provider override: the override is
    // an explicit cloud intent and must not be active for an Explicit Local run.
    await session.stop();
    session = null;
    session = await openSession('p1-02-vision-import-3', { testProvider: false });
    driver = session.driver;
    await waitForMount(driver);
    await applyLocalFixture(driver);
    await goToEmails(driver);
    await fakeReset();
    await fakeQueue(ANALYSIS_JSON);
    await openImportDialog(driver);
    await selectProjectInDialog(driver, PROJECT_NAME);
    await pasteEmailText(driver, EMAIL_TEXT);
    await clickAnalyze(driver);
    await sleep(1200);
    check('E1-local-no-prompt', !(await readConsentBar(driver)), 'Explicit Local raised no cloud prompt');
    const localCloud = await cloudRequests(EMAIL_MARKER);
    // The only local inference this dialog uses is the fixed Ollama endpoint
    // (127.0.0.1:11434), which this isolated run does not provide. The honest
    // requirement is a TRUTHFUL failure, never a silent cloud request.
    const localError = await waitForAnalysisError(driver, 60000);
    check(
      'E2-local-truthful-outcome',
      Boolean(localError),
      `"${String(localError ?? '').slice(0, 160)}"`,
    );
    check('E3-local-zero-cloud', localCloud.length === 0, `${localCloud.length} cloud request(s)`);

    // F. No register rows were invented by the harness itself.
    const finalRows = await emailRows(driver, project.id);
    check('F1-no-unexpected-row', finalRows.length === rowsAfterSave.length, `${finalRows.length} row(s)`);

    report.requests.localImport = 0;
    if (failures.length > 0) throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    report.verdict = 'P1-02 NATIVE VISION IMPORT CONSENT ACCEPTANCE PASSED';
  } catch (error) {
    report.verdict = 'P1-02 NATIVE VISION IMPORT CONSENT ACCEPTANCE FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    try {
      if (session && settingsSnapshot !== null) {
        await restoreSettingsSnapshot(session.driver, settingsSnapshot);
        await session.driver.navigate().refresh().catch(() => {});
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
      removeDisposableTestRoot(ROOT, { purpose: 'P1-02 vision import acceptance run root' });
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
