/**
 * ONE ATLAS - P1-02 native artifact-repair consent.
 *
 * WHY THIS EXISTS
 *   P1-02a recorded artifact structure repair as "not natively driven" because
 *   its fixture could not produce a malformed structure inside an authorized
 *   cloud turn. `artifact-journey.mjs` Phase 1 already has the structurally valid
 *   fixture seam; this focused harness reuses it and adds the consent
 *   interaction P1-02 introduced, so the repair is proven on the BUILT binary:
 *
 *   - denial of the chat turn sends ZERO provider requests and stores nothing;
 *   - approval sends the turn request AND exactly ONE repair request, both to
 *     the authorized recipient, and the repaired content is stored.
 *
 * ISOLATION
 *   Disposable data root and WebView2 profile, deterministic localhost fixture.
 *   No external provider, production data or credential is touched.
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
  resolveConsentThroughUi,
  waitForConsentBar,
} from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[p1-02-artifact-repair]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = createDisposableTestRoot('gn_p1_02_artifact_repair_');
const PROFILE = join(ROOT, 'webview2-profile');
const FAKE_PORT = 18096;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-repair-model';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const EVIDENCE_DIR = join(
  REPO,
  'docs',
  'acceptance-evidence',
  '2026-11-04-p1-02-vision-import',
);
const REPORT_PATH = join(EVIDENCE_DIR, 'native-artifact-repair-consent.json');
const SETTINGS_KEY = 'gunnars-ai-settings';
const PROJECT_NAME = 'P1-02 Repair Fixture';
const REPAIR_TEXT = 'ATH: sannreyna burdarthol golfs fyrir Krones linu.';

const EXPECTED_CLOUD = {
  provider: 'openai-compatible',
  model: CLOUD_MODEL,
  endpoint: CLOUD_ENDPOINT,
  forbidFallbacks: true,
};

const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'p1-02-native-artifact-repair-consent',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: {
    selection: 'custom OpenAI-compatible endpoint -> localhost fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Deterministic local fixture only. No real provider was contacted.',
  },
  checks: [],
  limitations: [
    'Fake model only: this proves the repair authorization contract, not model quality.',
    'The fixture returns the exact structural shapes the real readers consume.',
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
const isRepairRequest = (r) =>
  /Convert the structure below into this canonical schema|DATA produced by another tool/i.test(
    JSON.stringify(r),
  );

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
    data: { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' },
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
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000,
    `ProjectDetail did not render for "${projectName}"`,
  );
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

async function sendTurn(driver, text, decision) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });
  const prompt = await waitForConsentBar(driver, 30000);
  check('consent-prompt-raised', Boolean(prompt), 'the cloud turn asked for consent');
  if (prompt) {
    assertConsentDestination(prompt.meta, EXPECTED_CLOUD);
    check(
      // A CHAT turn correctly offers both scopes; the feature-only rule
      // (request-only) applies to feature operations, not the chat turn.
      'consent-chat-scopes',
      prompt.meta.buttonIds.includes('cloud-consent-allow-conversation') &&
        prompt.meta.buttonIds.includes('cloud-consent-allow-request'),
      `buttons=${prompt.meta.buttonIds.join(',')}`,
    );
    await resolveConsentThroughUi(driver, {
      expected: { ...EXPECTED_CLOUD },
      decision,
    });
  }
  await driver.wait(
    async () => (await ta.getAttribute('disabled')) === null,
    120000,
    'the chat turn did not finish',
  );
  await sleep(1200);
}

async function artifactRows(driver, projectId) {
  return invoke(driver, 'artifact_list', { projectId }).catch(() => []);
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(PROFILE, { recursive: true });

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
      },
      label: 'p1-02-artifact-repair',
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
    await navigateToProject(driver, project.id, PROJECT_NAME);
    await openAtlas(driver);

    const turnReply =
      'Her er skjalid.\n' +
      action('create_artifact', {
        title: 'P1-02 Vidgerd',
        artifactType: 'checklist',
        blocks: [{ mystery: { payload: REPAIR_TEXT } }],
      });
    const repairReply = JSON.stringify([
      { id: 'b1', type: 'callout', tone: 'warning', text: REPAIR_TEXT },
    ]);
// ------------------------------------------------------------------
    await fakeReset();
    await fakeQueue(turnReply, repairReply);
    await sendTurn(driver, 'Búðu til gátlista með áherslum', 'deny');
    const deniedReqs = (await fakeRequests()).filter(isCloudRequest);
    check('denial-zero-requests', deniedReqs.length === 0, `${deniedReqs.length} request(s)`);
    const rowsAfterDenial = await artifactRows(driver, project.id);
    check('denial-nothing-stored', rowsAfterDenial.length === 0, `${rowsAfterDenial.length} artifact(s)`);
// ------------------------------------------------------------------
    await fakeReset();
    await fakeQueue(turnReply, repairReply);
    await sendTurn(driver, 'Búðu til gátlista með áherslum', 'request');
    const approvedReqs = (await fakeRequests()).filter(isCloudRequest);
    const repairReqs = approvedReqs.filter(isRepairRequest);
    check('approval-turn-request', approvedReqs.length >= 1, `${approvedReqs.length} request(s)`);
    check('approval-exactly-one-repair', repairReqs.length === 1, `${repairReqs.length} repair request(s)`);
    const rows = await artifactRows(driver, project.id);
    check('repair-stored-artifact', rows.length === 1, `${rows.length} artifact(s)`);
    if (rows[0]) {
      const body = await invoke(driver, 'artifact_get', { id: rows[0].id });
      check(
        'repair-content-preserved',
        JSON.stringify(body?.revision?.blocks ?? {}).includes('sannreyna burdarthol'),
        'the repaired content is what the model wrote',
      );
    }
    report.requests = {
      approved: approvedReqs.length,
      repair: repairReqs.length,
    };

    if (failures.length > 0) throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    report.verdict = 'P1-02 NATIVE ARTIFACT REPAIR CONSENT ACCEPTANCE PASSED';
  } catch (error) {
    report.verdict = 'P1-02 NATIVE ARTIFACT REPAIR CONSENT ACCEPTANCE FAILED';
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
      removeDisposableTestRoot(ROOT, { purpose: 'P1-02 artifact repair acceptance run root' });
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
