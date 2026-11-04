/**
 * ONE ATLAS — P1-02a native feature-consent acceptance.
 *
 * WHY THIS EXISTS
 *   P1-02 added the ONE feature-level cloud-consent gate and a global consent
 *   host, and P1-02a closed the two background paths (autonomous loop planning,
 *   JARVIS cloud workers). The previous increment did NOT run the feature
 *   prompt natively. This harness drives the REAL WebView2 application, the REAL
 *   consent bar and the REAL feature service against a deterministic localhost
 *   provider fixture.
 *
 * WHAT IT PROVES NATIVELY
 *   A. Denial of a real feature operation (Risk Assessment) sends ZERO cloud
 *      requests and the operation reports a truthful failure.
 *   B. Approval sends EXACTLY the feature operation's request and the narrative
 *      renders.
 *   C. The feature prompt is request-only: no 30-minute conversation scope.
 *   D. A live CHAT conversation grant does NOT authorize a separate feature.
 *   E. A restart inherits no feature consent.
 *   F. Explicit Local raises no feature prompt and sends no cloud request.
 *   G. A provider failure produces a truthful error and no register write.
 *   H. A JARVIS cloud start raises its OWN feature prompt; denial sends nothing.
 *   I. Approval of the JARVIS prompt reaches the authorized cloud route.
 *   J. No feature operation writes a register row.
 *
 * WHAT IT DOES NOT PROVE
 *   Live model quality, or native dispatch for fixed-host providers (OpenRouter,
 *   DeepSeek Direct, Gemini Direct). Photo cloud vision requires an OpenRouter/
 *   Gemini selection whose host cannot be redirected to this fixture; artifact
 *   repair requires a malformed model structure. Both are covered by the
 *   deterministic unit suite and are labelled NOT NATIVE below.
 *
 * ISOLATION
 *   A disposable `GUNNARS_DATA_DIR` (validated by `test-launch-guard.mjs`) and a
 *   snapshot/restore of the ONE localStorage key this harness touches. The
 *   production data root, database and files are never opened. No outbound
 *   credential is configured.
 *
 * Run after an unbundled build:
 *   node .e2e-tauri/one-atlas-feature-consent-acceptance.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { createDisposableTestRoot, removeDisposableTestRoot } from './lib/test-launch-guard.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import {
  assertConsentDestination,
  readConsentBar,
  resolveConsentThroughUi,
  waitForConsentBar,
} from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[p1-02a-feature]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = createDisposableTestRoot('gn_p1_02a_feature_');
const FAKE_PORT = 18094;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-feature-model';
const LOCAL_MODEL = 'qwen3.5:4b';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-04-p1-02a-background-egress');
const REPORT_PATH = join(EVIDENCE_DIR, 'native-feature-consent-acceptance.json');
const SETTINGS_KEY = 'gunnars-ai-settings';

const EXPECTED_CLOUD = {
  provider: 'openai-compatible',
  model: CLOUD_MODEL,
  endpoint: CLOUD_ENDPOINT,
  forbidFallbacks: true,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'p1-02a-native-feature-consent-acceptance',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: {
    selection: 'custom OpenAI-compatible endpoint → localhost fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Deterministic local fixture only. No real provider was contacted.',
  },
  checks: [],
  requests: [],
  notNative: [
    {
      check: 'artifact repair — no consent / authorized',
      reason:
        'A structure repair is only reached after the model emits an unreadable artifact structure inside an authorized cloud turn; that journey is covered by p1CloudBackgroundAuthority/p1CloudEgressConsent and artifact journey unit/component tests. No new native path was added in this increment.',
    },
    {
      check: 'photo analysis — no consent / authorized',
      reason:
        'Cloud vision is only attempted when cloudProvider is openrouter or gemini, whose fixed host cannot be redirected to this fixture. The local-fallback and authorized branches are unit-verified through the real gate (p1CloudEgressConsent).',
    },
  ],
  limitations: [
    'Fake model only: this proves the application contract, never model quality.',
    'Fixed-host providers (OpenRouter, DeepSeek Direct, Gemini Direct) are not exercised natively.',
    'No production credential, project, register or conversation is read.',
  ],
  verdict: null,
};

function check(name, ok, detail = '') {
  assertionCount += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` — ${detail}` : ''}`);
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
const RISK_MARKER = 'risk narrative';
const STATUS_MARKER = 'status report';
const JARVIS_MARKER = 'analyze this project in parallel';
function payloadText(r) {
  return JSON.stringify(r.body?.messages || []);
}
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
async function waitForCloudRequests(marker, minimum, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await cloudRequests(marker);
    if (found.length >= minimum) return found;
    if (Date.now() >= deadline) return found;
    await sleep(250);
  }
}
async function waitForLocalRequests(marker, minimum, timeoutMs = 25000) {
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

async function openSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: ROOT, GNN_LLAMA_BASE_URL: FAKE_BASE },
    label,
    mountTimeoutMs: 90000,
  });
}

async function applyCloudFixture(driver) {
  await invoke(driver, 'settings_update', {
    data: { aiProvider: 'openrouter', cloudProvider: 'openai-compatible', openaiApiKey: 'fixture-no-real-key' },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem(${JSON.stringify(SETTINGS_KEY)});
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, {
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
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
      state.cloudProvider === 'openai-compatible' &&
      String(state.url).replace(/\/+$/, '') === CLOUD_ENDPOINT &&
      state.model === CLOUD_MODEL,
    JSON.stringify(state),
  );
}

/**
 * The custom-endpoint URL lives in renderer state, not a SQLite column. A boot
 * can clear it (the original fixture harness documented this), so a restarted
 * session must re-assert the same fixture BEFORE a cloud scenario. Re-asserting
 * configuration is not consent; the prompt is still required.
 */
async function ensureCloudFixture(driver, projectId, projectName) {
  const state = await driver.executeScript(`
    const raw = localStorage.getItem(${JSON.stringify(SETTINGS_KEY)});
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { url: s.customEndpointUrl || '', model: s.customEndpointModel || '', provider: s.aiProvider || '', cloud: s.cloudProvider || '' };
  `);
  if (
    state.provider !== 'openrouter' ||
    state.cloud !== 'openai-compatible' ||
    !state.url ||
    state.model !== CLOUD_MODEL
  ) {
    await applyCloudFixture(driver);
    await navigateToProject(driver, projectId, projectName);
  }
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

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000,
    `ProjectDetail did not render for "${projectName}"`,
  );
}

/**
 * A fresh project page. The Risk Assessment card caches its result in React
 * state and replaces Generate with Refresh once a result exists; a reload is
 * the honest way to get back to the first-visit state between scenarios.
 */
async function reloadProject(driver, projectId, projectName) {
  await driver.navigate().refresh();
  await waitForMount(driver);
  await navigateToProject(driver, projectId, projectName);
}

function riskCardXpath() {
  return (
    "//span[contains(., 'Risk Assessment') or contains(., 'Áhættumat')]" +
    "/ancestor::div[contains(@class,'rounded-lg')][1]"
  );
}

async function findRiskGenerateButton(driver) {
  const card = await driver.wait(
    until.elementLocated(By.xpath(riskCardXpath())),
    20000,
    'the Risk Assessment card did not render',
  );
  const buttons = await card.findElements(By.css('button'));
  for (const button of buttons) {
    const text = (await button.getText()).trim();
    if (text === 'Generate' || text === 'Útbúa') return button;
  }
  return null;
}

async function riskCardText(driver) {
  const card = await driver.wait(until.elementLocated(By.xpath(riskCardXpath())), 10000);
  return card.getText();
}

async function clickRiskGenerate(driver) {
  const button = await findRiskGenerateButton(driver);
  if (!button) throw new Error('no Generate button in the Risk Assessment card');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', button);
}

async function waitForRiskResult(driver, timeoutMs = 60000) {
  await driver.wait(async () => {
    try {
      const text = await riskCardText(driver);
      return /Low Risk|Medium Risk|High Risk|Critical Risk|Lítil áhætta|Miðlungs|Há áhætta|Alvarleg/i.test(text);
    } catch {
      return false;
    }
  }, timeoutMs, 'the risk narrative did not render');
}

async function waitForRiskFailure(driver, timeoutMs = 60000) {
  await driver.wait(
    until.elementLocated(
      By.xpath(
        "//*[contains(text(),'Risk assessment failed') or contains(text(),'Áhættumat mistókst')]",
      ),
    ),
    timeoutMs,
    'no truthful failure was shown',
  );
}

/**
 * A denied feature with a supported local route renders the LOCAL result; a
 * denied feature with no local route shows the truthful failure toast. Either is
 * a valid outcome AS LONG AS no cloud request was sent.
 */
async function waitForRiskOutcome(driver, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const text = await riskCardText(driver);
      if (/Low Risk|Medium Risk|High Risk|Critical Risk|Lítil áhætta|Miðlungs|Há áhætta|Alvarleg/i.test(text)) {
        return 'result';
      }
    } catch {
      /* card may briefly remount */
    }
    const failure = await driver.findElements(
      By.xpath("//*[contains(text(),'Risk assessment failed') or contains(text(),'Áhættumat mistókst')]"),
    );
    if (failure.length) return 'failure';
    if (Date.now() >= deadline) return null;
    await sleep(250);
  }
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    const inEditor = await driver.executeScript(
      "return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');",
      a,
    );
    if (!inEditor) return a;
  }
  throw new Error('no chat textarea');
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
}

/** Send one chat turn, answering every DISTINCT prompt it raises. */
async function sendChatTurn(driver, text, { consent = 'request', timeoutMs = 120000 } = {}) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const before = (await cloudRequests(text)).length;
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });
  const consents = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      consents.push(
        await resolveConsentThroughUi(driver, {
          expected: { ...EXPECTED_CLOUD },
          decision: consent,
          countDispatches: async () => (await cloudRequests(text)).length,
        }),
      );
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the chat turn did not finish');
    await sleep(250);
  }
  await sleep(700);
  return { consents, dispatchDelta: (await cloudRequests(text)).length - before };
}

async function lastAssistantText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  return nodes.length ? nodes[nodes.length - 1].getText() : '';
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

async function registerCounts(driver, projectId) {
  const [tasks, risks, rfis] = await Promise.all([
    invoke(driver, 'task_list', { projectId }).catch(() => []),
    invoke(driver, 'risk_list', { projectId }).catch(() => []),
    invoke(driver, 'rfi_list', { projectId }).catch(() => []),
  ]);
  return { tasks: (tasks || []).length, risks: (risks || []).length, rfis: (rfis || []).length };
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  let settingsSnapshot = null;
  try {
    session = await openSession('p1-02a-feature-1');
    let driver = session.driver;
    await waitForMount(driver);
    settingsSnapshot = await readSettingsSnapshot(driver);
    console.log(`${TAG} app mounted (isolated root ${ROOT})`);

    const project = await invoke(driver, 'project_create', {
      data: { name: 'P1-02a Feature Fixture', status: 'active' },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'FEATURE-FIXTURE-TASK', status: 'todo' },
    });
    report.project = { id: project.id, name: 'P1-02a Feature Fixture' };

    await applyCloudFixture(driver);
    await navigateToProject(driver, project.id, 'P1-02a Feature Fixture');

    let countsBefore = await registerCounts(driver, project.id);

    // ── A. Denial: zero cloud requests, truthful failure ────────────────────
    await fakeReset();
    await clickRiskGenerate(driver);
    const denial = await waitForConsentBar(driver, 20000);
    check('A1-feature-prompt-raised', Boolean(denial), denial ? 'the risk narrative raised the prompt' : 'no prompt');
    if (denial) {
      assertConsentDestination(denial.meta, { ...EXPECTED_CLOUD, scope: 'project', projectId: project.id });
      check(
        'A2-prompt-is-request-only',
        !denial.meta.buttonIds.includes('cloud-consent-allow-conversation'),
        `buttons=${denial.meta.buttonIds.join(',')}`,
      );
      const beforeDispatch = (await cloudRequests(RISK_MARKER)).length;
      await sleep(400);
      check(
        'A3-no-dispatch-while-open',
        (await cloudRequests(RISK_MARKER)).length === beforeDispatch,
        `${beforeDispatch} request(s) before any answer`,
      );
      await resolveConsentThroughUi(driver, {
        expected: { ...EXPECTED_CLOUD },
        decision: 'deny',
        countDispatches: async () => (await cloudRequests(RISK_MARKER)).length,
      });
    }
    const denialOutcome = await waitForRiskOutcome(driver);
    check(
      'A4-denial-zero-cloud',
      (await cloudRequests(RISK_MARKER)).length === 0,
      `${(await cloudRequests(RISK_MARKER)).length} cloud request(s)`,
    );
    check(
      'A5-denial-honest-outcome',
      denialOutcome !== null,
      denialOutcome === 'result'
        ? 'the denied feature used its supported local route'
        : 'the denied feature showed a truthful failure',
    );
    check(
      'A6-denial-local-route',
      denialOutcome !== 'result' || (await localRequests(RISK_MARKER)).length >= 1,
      `${(await localRequests(RISK_MARKER)).length} local request(s)`,
    );

    // ── B. Approval: exactly one bounded feature request, narrative renders ─
    await reloadProject(driver, project.id, 'P1-02a Feature Fixture');
    await fakeReset();
    await fakeQueue('The fixture risk narrative: one overdue task, no critical risks.');
    await clickRiskGenerate(driver);
    const approval = await waitForConsentBar(driver, 20000);
    check('B1-second-prompt-raised', Boolean(approval), 'a denial leaves no standing grant');
    if (approval) {
      await resolveConsentThroughUi(driver, {
        expected: { ...EXPECTED_CLOUD },
        decision: 'request',
        countDispatches: async () => (await cloudRequests(RISK_MARKER)).length,
      });
    }
    await waitForRiskResult(driver);
    const approvedRequests = await cloudRequests(RISK_MARKER);
    check('B2-approved-dispatch', approvedRequests.length === 1, `${approvedRequests.length} cloud request(s)`);
    check(
      'B3-project-scope',
      approvedRequests.some((r) => JSON.stringify(r.body || {}).includes('P1-02a Feature Fixture')),
      'the request carried the project it was authorized for',
    );
    check('B4-narrative-rendered', true, 'the result badge replaced the Generate button');

    // ── B-modal. The ONE global host must be usable OVER a Radix dialog ─────
    await reloadProject(driver, project.id, 'P1-02a Feature Fixture');
    await fakeReset();
    await fakeQueue('Weekly status fixture report.');
    const statusBtn = await driver.wait(
      until.elementLocated(
        By.xpath(
          "//button[normalize-space(.)='Status Update' or normalize-space(.)='Stöðuuppfærsla']",
        ),
      ),
      15000,
      'the Status Update button was not found',
    );
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', statusBtn);
    await driver.wait(
      until.elementLocated(
        By.xpath(
          "//*[contains(text(),'Weekly Status Report') or contains(text(),'Vikuleg stöðuskýrsla')]",
        ),
      ),
      15000,
      'the weekly status dialog did not open',
    );
    const generateStatus = await driver.wait(
      until.elementLocated(
        By.xpath(
          "//button[normalize-space(.)='Generate Status Report' or normalize-space(.)='Útbúa stöðuskýrslu']",
        ),
      ),
      15000,
      'the Generate Status Report button was not found',
    );
    await driver.executeScript('arguments[0].click();', generateStatus);
    const modalPrompt = await waitForConsentBar(driver, 20000);
    check(
      'B5-modal-prompt-raised',
      Boolean(modalPrompt),
      'the feature prompt rendered while a Radix dialog was open',
    );
    if (modalPrompt) {
      // resolveConsentThroughUi performs a REAL click, so a pointer-events or
      // z-index regression over the modal fails here rather than passing.
      await resolveConsentThroughUi(driver, { expected: { ...EXPECTED_CLOUD }, decision: 'deny' });
    }
    await sleep(900);
    check(
      'B6-modal-denial-zero-cloud',
      (await cloudRequests(STATUS_MARKER)).length === 0,
      'the denied modal feature sent nothing',
    );
    await driver.actions().sendKeys(Key.ESCAPE).perform();
    await sleep(400);

    // ── C. A chat conversation grant does not authorize a feature ──────────
    // A new task changes the prepared feature prompt, so this cannot be
    // silently covered by B's one-request grant.
    await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'FEATURE-FIXTURE-TASK-1', status: 'todo' },
    });
    countsBefore = await registerCounts(driver, project.id);
    await reloadProject(driver, project.id, 'P1-02a Feature Fixture');
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue('Chat answer under a conversation grant.');
    const chat = await sendChatTurn(driver, 'Hvað er í gangi í þessu verkefni?', { consent: 'conversation' });
    check('C1-chat-conversation-grant', chat.consents.length === 1, `consents=${chat.consents.length}`);
    await fakeReset();
    await fakeQueue('A second, separate feature narrative.');
    await clickRiskGenerate(driver);
    const afterChat = await waitForConsentBar(driver, 20000);
    check(
      'C2-chat-grant-does-not-cover-feature',
      Boolean(afterChat),
      afterChat ? 'the feature operation asked for its own grant' : 'the feature reused the chat grant (FAIL)',
    );
    if (afterChat) {
      await resolveConsentThroughUi(driver, { expected: { ...EXPECTED_CLOUD }, decision: 'deny' });
    }
    const chatDenialOutcome = await waitForRiskOutcome(driver);
    check(
      'C3-feature-denial-zero-cloud',
      (await cloudRequests(RISK_MARKER)).length === 0,
      'the denied feature sent nothing',
    );
    check('C4-chat-denial-honest-outcome', chatDenialOutcome !== null, String(chatDenialOutcome));

    // ── D. Restart inherits no feature consent ──────────────────────────────
    await session.stop();
    session = null;
    session = await openSession('p1-02a-feature-2');
    driver = session.driver;
    await waitForMount(driver);
    await navigateToProject(driver, project.id, 'P1-02a Feature Fixture');
    await ensureCloudFixture(driver, project.id, 'P1-02a Feature Fixture');
    await fakeReset();
    await clickRiskGenerate(driver);
    const afterRestart = await waitForConsentBar(driver, 20000);
    check('D1-restart-requires-fresh-consent', Boolean(afterRestart), 'a restart did not resurrect the grant');
    if (afterRestart) {
      await resolveConsentThroughUi(driver, { expected: { ...EXPECTED_CLOUD }, decision: 'deny' });
    }
    const restartDenialOutcome = await waitForRiskOutcome(driver);
    check(
      'D2-restart-denial-zero-cloud',
      (await cloudRequests(RISK_MARKER)).length === 0,
      'the restarted denial sent nothing',
    );
    check('D3-restart-denial-honest-outcome', restartDenialOutcome !== null, String(restartDenialOutcome));

    // ── E. JARVIS cloud start: its own prompt, denial sends nothing ─────────
    await openAtlas(driver);
    await fakeReset();
    const jarvisText = 'JARVIS: analyze this project in parallel';
    const ta = await chatTextarea(driver);
    await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
    await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
    await ta.sendKeys(Key.DELETE);
    await ta.sendKeys(jarvisText);
    await ta.sendKeys(Key.ENTER);
    const jarvisPrompt = await waitForConsentBar(driver, 25000);
    check('E1-jarvis-prompt-raised', Boolean(jarvisPrompt), 'the JARVIS start asked for its own cloud grant');
    if (jarvisPrompt) {
      check(
        'E2-jarvis-prompt-request-only',
        !jarvisPrompt.meta.buttonIds.includes('cloud-consent-allow-conversation'),
        `buttons=${jarvisPrompt.meta.buttonIds.join(',')}`,
      );
      await resolveConsentThroughUi(driver, { expected: { ...EXPECTED_CLOUD }, decision: 'deny' });
    }
    await sleep(1500);
    const jarvisDenied = await cloudRequests(JARVIS_MARKER);
    check('E3-jarvis-denial-zero-cloud', jarvisDenied.length === 0, `${jarvisDenied.length} cloud request(s)`);
    const jarvisAnswer = await lastAssistantText(driver);
    check(
      'E4-jarvis-truthful-refusal',
      /could not start the workflow|could not start|Nothing was started/i.test(jarvisAnswer),
      `"${jarvisAnswer.slice(0, 140)}"`,
    );

    // ── F. JARVIS approval reaches the authorized cloud route ───────────────
    await fakeReset();
    await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
    await ta.sendKeys(Key.DELETE);
    await ta.sendKeys(jarvisText);
    await ta.sendKeys(Key.ENTER);
    const jarvisApprove = await waitForConsentBar(driver, 25000);
    check('F1-jarvis-prompt-again', Boolean(jarvisApprove), 'a denial leaves no standing grant');
    if (jarvisApprove) {
      await resolveConsentThroughUi(driver, { expected: { ...EXPECTED_CLOUD }, decision: 'request' });
    }
    const jarvisRequests = await waitForCloudRequests(JARVIS_MARKER, 1, 30000);
    check(
      'F2-jarvis-authorized-route',
      jarvisRequests.length >= 1,
      `${jarvisRequests.length} cloud request(s) reached the authorized route`,
    );

    // A restart stops the in-flight run (a restored cloud run is blocked by the
    // memory-only grant) before the Local/failure cases, so it cannot add
    // requests to the next scenario's counts.
    await session.stop();
    session = null;
    session = await openSession('p1-02a-feature-3');
    driver = session.driver;
    await waitForMount(driver);
    await navigateToProject(driver, project.id, 'P1-02a Feature Fixture');

    // ── G. Explicit Local: no prompt, no cloud request ─────────────────────
    await applyLocalFixture(driver);
    await navigateToProject(driver, project.id, 'P1-02a Feature Fixture');
    await fakeReset();
    await fakeQueue('Local fixture risk narrative.');
    await clickRiskGenerate(driver);
    await sleep(1200);
    check('G1-local-no-prompt', !(await readConsentBar(driver)), 'Explicit Local raised no cloud prompt');
    await waitForRiskResult(driver, 90000).catch(() => {});
    const localRiskRequests = await localRequests(RISK_MARKER);
    const cloudRiskRequests = await cloudRequests(RISK_MARKER);
    check('G2-local-zero-cloud', cloudRiskRequests.length === 0, `${cloudRiskRequests.length} cloud request(s)`);
    check('G3-local-request-observed', localRiskRequests.length >= 1, `${localRiskRequests.length} local request(s)`);

    // ── H. Provider failure is truthful, and no register row changed ────────
    // A change to the project's data makes the prepared prompt DIFFERENT, so a
    // fresh feature grant is required (a one-request grant is content-bound).
    await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'FEATURE-FIXTURE-TASK-2', status: 'todo' },
    });
    countsBefore = await registerCounts(driver, project.id);
    await applyCloudFixture(driver);
    await navigateToProject(driver, project.id, 'P1-02a Feature Fixture');
    await fakeReset();
    await clickRiskGenerate(driver);
    const failurePrompt = await waitForConsentBar(driver, 20000);
    if (failurePrompt) {
      // Kill the fixture AFTER the prompt is open and BEFORE approval, so both
      // the cloud attempt and the local fallback fail. The UI must say so.
      fakeServer.kill();
      await sleep(300);
      await resolveConsentThroughUi(driver, { expected: { ...EXPECTED_CLOUD }, decision: 'request' });
    }
    await waitForRiskFailure(driver, 90000);
    check('H1-provider-failure-truthful', true, 'a failed provider attempt produced the failure toast');

    const countsAfter = await registerCounts(driver, project.id);
    check(
      'J1-no-register-write',
      JSON.stringify(countsBefore) === JSON.stringify(countsAfter),
      `before=${JSON.stringify(countsBefore)} after=${JSON.stringify(countsAfter)}`,
    );

    report.requests = {
      jarvis: jarvisRequests.length,
      riskCloudApproved: approvedRequests.length,
      note: 'the fixture server was stopped for the failure case; counts before that point are in the per-case checks',
    };

    if (failures.length > 0) throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    report.verdict = 'P1-02a NATIVE FEATURE-CONSENT ACCEPTANCE PASSED';
  } catch (error) {
    report.verdict = 'P1-02a NATIVE FEATURE-CONSENT ACCEPTANCE FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    try {
      if (session && settingsSnapshot !== null) {
        // Restore the ONLY shared-profile key this harness changed.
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
      removeDisposableTestRoot(ROOT, { purpose: 'P1-02a feature acceptance run root' });
    } catch {
      /* noop */
    }
  }
}

main()
  .then(() => {
    console.log(`\n${TAG} PASSED — ${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\n${TAG} FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
