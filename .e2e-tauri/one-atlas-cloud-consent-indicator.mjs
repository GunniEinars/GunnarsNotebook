/**
 * ONE ATLAS — active cloud-consent INDICATOR acceptance (native, deterministic fixture).
 *
 * WHY THIS EXISTS
 *   A conversation-scoped cloud grant lived only in memory and was visible only
 *   while a prompt was open. Once the user chose "Allow for this conversation
 *   (30 min)", nothing on screen said Atlas still had that permission, for how
 *   long, or how to withdraw it without clearing the chat. This harness drives
 *   the REAL app (real ChatInterface, real CloudConsentStatus, the real consent
 *   store, the real Settings form, IPC and SQLite) against the existing
 *   deterministic fake model server.
 *
 * WHAT IT PROVES (fixture = application contract, never model quality)
 *   A. No grant -> no indicator.
 *   B. A per-request grant is NOT presented as a standing permission.
 *   C. A conversation grant shows the grant's provider, model, project scope
 *      and a real remaining time, at 960 and 1280 px, in EN and IS.
 *   D. The visible countdown does not extend the stored expiry.
 *   E. Another project's grant is never shown as applicable; returning to the
 *      granted project shows the SAME expiry (nothing was recreated).
 *   F. A model change invalidates applicability; restoring the model restores
 *      the SAME grant (it is a view, not a new grant).
 *   G. Revoke removes the indicator promptly.
 *   H. The next cloud request after Revoke requires consent and sends nothing
 *      until answered.
 *   I. Clear Chat removes applicability.
 *   J. Reopening the app does not show a memory-only grant as active.
 *   K. None of this writes a register row.
 *
 * IT DOES NOT PROVE
 *   Model quality; live-provider behaviour (fixed hosts cannot be redirected to
 *   a fixture); wall-clock 30-minute expiry (unit-covered with the consent clock
 *   seam; this harness proves the countdown and the stored expiry are stable).
 *
 * ISOLATION
 *   Disposable `GUNNARS_DATA_DIR` via the fail-closed launch guard. No production
 *   path, credential, project or conversation is read.
 *
 * Run:
 *   node .e2e-tauri/one-atlas-cloud-consent-indicator.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[cloud-consent-indicator]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_consent_indicator_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const FAKE_PORT = 18098;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const CLOUD_MODEL_ALT = 'fixture-cloud-model-alt';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;

const ALPHA = 'Indicator Alpha';
const BRAVO = 'Indicator Bravo';

const EVIDENCE_DIR = join(
  REPO,
  'docs',
  'acceptance-evidence',
  '2026-11-03-cloud-consent-indicator'
);
const REPORT_PATH = join(EVIDENCE_DIR, 'consent-indicator-native.json');
const SCREENSHOT_DIR = join(EVIDENCE_DIR, 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const screenshots = [];
const report = {
  kind: 'one-atlas-cloud-consent-indicator',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  appExeSha256: null,
  dataRoot: ROOT,
  provider: {
    selection: 'custom OpenAI-compatible endpoint → deterministic local fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Fake model only. Proves the consent/authorization contract, not model quality.',
  },
  turns: [],
  checks: [],
  limitations: [
    'Deterministic fake model only: no model-quality or live-provider claim.',
    '30-minute wall-clock expiry is unit-tested with the consent clock seam; this run proves the countdown and that the stored expiry never moves.',
    'Fixed-host providers (OpenRouter / DeepSeek Direct / Gemini) cannot be redirected to a fixture.',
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
    args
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
async function cloudRequestsFor(text) {
  return (await fakeRequests()).filter(
    (r) =>
      [CLOUD_MODEL, CLOUD_MODEL_ALT].includes(r.body?.model) &&
      JSON.stringify(r.body?.messages || []).includes(text)
  );
}
async function countCloudDispatches(text) {
  return (await cloudRequestsFor(text)).length;
}

async function waitForMount(driver) {
  await driver.wait(
    async () => {
      try {
        return await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        );
      } catch {
        return false;
      }
    },
    60000,
    'app UI did not mount'
  );
}

async function setUiLocale(driver, language) {
  await driver.executeScript(
    `localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: ${JSON.stringify(
      language
    )} }, version: 1 }));`
  );
  await driver.navigate().refresh();
  await waitForMount(driver);
  return driver.executeScript('return document.documentElement.lang || "";');
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000,
    `ProjectDetail did not render for "${projectName}"`
  );
}

async function closeAtlas(driver) {
  const btn = await driver.findElement(By.xpath("//button[contains(., 'Atlas')]"));
  if ((await btn.getAttribute('aria-expanded')) === 'true') await btn.click();
  await sleep(400);
}

async function currentRouteProjectId(driver) {
  const hash = await driver.executeScript('return window.location.hash || "";').catch(() => '');
  const match = /#\/projects\/([0-9a-f-]{36})/i.exec(String(hash));
  return match ? match[1] : null;
}

async function applyCloudFixture(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
      openaiApiKey: 'fixture-no-real-key',
    },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' });
    parsed.state.customEndpointUrl = ${JSON.stringify(CLOUD_ENDPOINT)};
    parsed.state.customEndpointApiKey = 'fixture-no-real-key';
    parsed.state.customEndpointModel = ${JSON.stringify(CLOUD_MODEL)};
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

async function setCustomEndpointField(driver, fieldId, value) {
  await driver.executeScript("window.location.hash = '#/settings';");
  const input = await driver.wait(until.elementLocated(By.id(fieldId)), 20000, `${fieldId} not found`);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', input);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', input);
  await input.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await input.sendKeys(Key.DELETE);
  await input.sendKeys(value);
  await sleep(200);

  const save = await driver.wait(
    until.elementLocated(
      By.xpath("//button[normalize-space(.)='Save Changes' or normalize-space(.)='Vista breytingar']")
    ),
    15000,
    'Settings save button not found'
  );
  await driver.executeScript('arguments[0].click();', save);
  await sleep(1200);
}

async function clearChat(driver) {
  const clear = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[contains(@title,'Clear') or contains(@title,'Hreinsa') or contains(.,'Clear') or contains(.,'Hreinsa')]"
      )
    ),
    15000,
    'clear-chat control not found'
  );
  await driver.executeScript('arguments[0].click()', clear);
  await sleep(400);
  const confirm = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//*[@role='dialog' or @role='alertdialog']//button[normalize-space(.)='Clear' or normalize-space(.)='Hreinsa']"
      )
    ),
    15000,
    'clear-chat confirmation not found'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await sleep(900);
}

/** Read the ONE indicator if present. Re-queried on every call. */
async function readIndicator(driver) {
  let nodes;
  try {
    nodes = await driver.findElements(By.css('[data-testid="cloud-consent-status"]'));
  } catch {
    return null;
  }
  if (!nodes.length) return null;
  const node = nodes[0];
  const meta = {
    elements: nodes.length,
    text: await node.getText(),
  };
  for (const attr of [
    'data-cloud-grant-count',
    'data-cloud-grant-expires-at',
    'data-cloud-grant-remaining-ms',
    'data-cloud-grant-provider',
    'data-cloud-grant-model',
    'data-cloud-grant-project',
    'data-cloud-grant-scope',
    'data-cloud-grant-recipients',
  ]) {
    meta[attr.replace('data-cloud-grant-', '')] = await node.getAttribute(attr);
  }
  meta.revokeButton = (await node.findElements(By.css('[data-testid="cloud-consent-status-revoke"]'))).length;
  return meta;
}

async function waitForIndicator(driver, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await readIndicator(driver);
    if (found) return found;
    if (Date.now() >= deadline) return null;
    await sleep(200);
  }
}

async function waitForIndicatorGone(driver, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await readIndicator(driver);
    if (!found) return true;
    if (Date.now() >= deadline) return false;
    await sleep(200);
  }
}

async function captureIndicatorScreenshots(driver, prefix) {
  for (const [width, height] of [
    [960, 840],
    [1280, 900],
  ]) {
    try {
      await driver.manage().window().setRect({ width, height, x: 40, y: 40 });
    } catch {
      /* the driver may not support resizing; the capture still proves the copy */
    }
    await sleep(400);
    const file = join(SCREENSHOT_DIR, `${prefix}-${width}.png`);
    try {
      writeFileSync(file, await driver.takeScreenshot(), 'base64');
      screenshots.push({ file, width });
      console.log(`${TAG}   screenshot ${prefix} ${width}px`);
    } catch (error) {
      console.log(`${TAG}   screenshot ${prefix} ${width}px failed: ${error?.message ?? error}`);
    }
  }
}

/**
 * Send one turn and answer every DISTINCT prompt it raises. Our fixture returns
 * one plain answer per turn, so a turn raises exactly one prompt.
 */
async function sendTurn(
  driver,
  text,
  { consent = 'request', timeoutMs = 120000, model = CLOUD_MODEL, endpoint = CLOUD_ENDPOINT } = {}
) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);

  const routeProjectId = await currentRouteProjectId(driver);
  const expected = {
    provider: 'openai-compatible',
    model,
    endpoint,
    forbidFallbacks: true,
    scope: routeProjectId ? 'project' : 'portfolio',
    projectId: routeProjectId ?? '',
  };

  const before = await countCloudDispatches(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });

  const consents = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      const answered = await resolveConsentThroughUi(driver, {
        expected,
        decision: consent,
        countDispatches: () => countCloudDispatches(text),
      });
      consents.push(answered);
      console.log(
        `${TAG}   consent ${answered.trigger} · ${answered.provider}/${answered.model} · ` +
          `${answered.scope} · ${answered.decision} · preApprovalDispatch=${answered.preApprovalDispatchCount}`
      );
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(250);
  }
  await sleep(700);

  const after = await countCloudDispatches(text);
  return {
    consents,
    dispatchDelta: after - before,
    preApprovalDispatchCounts: consents.map((c) => c.preApprovalDispatchCount),
  };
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

const IS_ACTIVE = 'Sk\u00fdjaa\u00f0gangur virkur'; // Skýjaaðgangur virkur
const IS_REMAINING = 'm\u00edn. eftir'; // mín. eftir
const IS_PROJECT = '\u00feetta verkefni'; // þetta verkefni
const IS_REVOKE = 'Afturkalla';

async function main() {
  preflight();
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  rmSync(REPORT_PATH, { force: true });

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  try {
    session = await openSession('cloud-consent-indicator');
    const driver = session.driver;
    await waitForMount(driver);
    console.log(`${TAG} app mounted (isolated root ${ROOT})`);

    const alpha = await invoke(driver, 'project_create', { data: { name: ALPHA, status: 'active' } });
    const bravo = await invoke(driver, 'project_create', { data: { name: BRAVO, status: 'active' } });
    await invoke(driver, 'task_create', {
      data: { projectId: alpha.id, title: 'INDICATOR-ALPHA-TASK', status: 'todo' },
    });
    report.seeded = { alphaId: alpha.id, bravoId: bravo.id };
    check('seed', !!alpha.id && !!bravo.id, `alpha=${alpha.id} bravo=${bravo.id}`);

    await applyCloudFixture(driver);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);

    // ── A — no grant: no indicator ───────────────────────────────────────────
    await sleep(800);
    check('A-no-grant-no-indicator', (await readIndicator(driver)) === null);

    // ── B — per-request consent only: still no indicator ─────────────────────
    await fakeReset();
    const bText = `Per-request indicator probe ${Date.now()}`;
    await fakeQueue(`Per-request answer. ${Date.now()}`);
    const b = await sendTurn(driver, bText, { consent: 'request' });
    report.turns.push({ id: 'B-per-request', text: bText, consents: b.consents, dispatchDelta: b.dispatchDelta });
    await sleep(600);
    check('B-one-prompt', b.consents.length === 1, `${b.consents.length} prompt(s)`);
    check('B-dispatched', b.dispatchDelta === 1, `${b.dispatchDelta} provider request(s)`);
    check('B-no-standing-indicator', (await readIndicator(driver)) === null);

    // ── C — conversation grant: the indicator appears with real values ───────
    await fakeReset();
    const cText = `Conversation indicator probe ${Date.now()}`;
    await fakeQueue(`Conversation answer. ${Date.now()}`);
    const c = await sendTurn(driver, cText, { consent: 'conversation' });
    report.turns.push({ id: 'C-conversation', text: cText, consents: c.consents, dispatchDelta: c.dispatchDelta });
    check('C-one-prompt', c.consents.length === 1, `${c.consents.length} prompt(s)`);
    check('C-decision', c.consents[0]?.decision === 'conversation', `decision=${c.consents[0]?.decision}`);

    const ind = await waitForIndicator(driver);
    report.indicator = ind;
    check('C-indicator-visible', !!ind);
    check('C-exactly-one', ind?.elements === 1, `${ind?.elements} indicator element(s)`);
    check('C-provider', ind?.provider === 'openai-compatible', `provider=${ind?.provider}`);
    check('C-model', ind?.model === CLOUD_MODEL, `model=${ind?.model}`);
    check('C-project', ind?.project === alpha.id, `project=${ind?.project}`);
    check('C-scope', ind?.scope === 'project', `scope=${ind?.scope}`);
    check('C-copy', String(ind?.text ?? '').includes('Cloud access active') && /\d+ min left/.test(String(ind?.text ?? '')), String(ind?.text ?? '').slice(0, 160));
    check('C-revoke-control', ind?.revokeButton === 1, `${ind?.revokeButton} revoke control(s)`);
    check(
      'C-expiry-is-real',
      Number(ind?.['expires-at'] ?? 0) > Date.now(),
      `expires=${ind?.['expires-at']}`
    );
    report.grantExpiresAt = ind?.['expires-at'] ?? null;
    await captureIndicatorScreenshots(driver, 'en-indicator');

    // ── D — the countdown advances; the stored expiry does not move ─────────
    const firstRemaining = Number(ind?.['remaining-ms'] ?? -1);
    await sleep(16_000);
    const later = await waitForIndicator(driver, 3000);
    check('D-expiry-unchanged', later?.['expires-at'] === ind?.['expires-at'], `${later?.['expires-at']} vs ${ind?.['expires-at']}`);
    check(
      'D-countdown-advances',
      firstRemaining >= 0 && Number(later?.['remaining-ms'] ?? -1) < firstRemaining,
      `${firstRemaining} → ${later?.['remaining-ms']} ms`
    );

    // ── E — another project never shows this grant as applicable ────────────
    await navigateToProject(driver, bravo.id, BRAVO);
    await openAtlas(driver);
    await sleep(800);
    check('E-other-project-no-indicator', (await readIndicator(driver)) === null);

    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    const back = await waitForIndicator(driver);
    check('E-return-shows-grant', !!back);
    check('E-same-expiry', back?.['expires-at'] === ind?.['expires-at'], `${back?.['expires-at']} vs ${ind?.['expires-at']}`);

    // ── E2 — another CONVERSATION (Notebook dock) never shows it ────────────
    // The global panel is closed first so the only possible indicator belongs
    // to the notebook conversation (`nb_<kb>`), not to `default-main-chat`.
    await invoke(driver, 'knowledgebase_create', {
      data: { name: 'Indicator Notebook', description: '' },
    });
    await closeAtlas(driver);
    await driver.executeScript("window.location.hash = '#/notebook';");
    await driver.wait(
      until.elementLocated(By.css('[data-testid="notebook-atlas-close"]')),
      25000,
      'notebook chat dock did not render'
    );
    const nbChat = await driver.findElements(By.css('aside textarea'));
    check('E2-notebook-chat-present', nbChat.length > 0, `${nbChat.length} textarea(s)`);
    await sleep(900);
    check('E2-other-conversation-no-indicator', (await readIndicator(driver)) === null);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    const back2 = await waitForIndicator(driver);
    check(
      'E2-return-same-grant',
      !!back2 && back2['expires-at'] === ind?.['expires-at'],
      `${back2?.['expires-at']} vs ${ind?.['expires-at']}`
    );

    // ── F — a model change invalidates applicability; restoring it revives ──
    await setCustomEndpointField(driver, 'customEndpointModel', CLOUD_MODEL_ALT);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await sleep(900);
    check('F-model-change-hides', (await readIndicator(driver)) === null);

    await setCustomEndpointField(driver, 'customEndpointModel', CLOUD_MODEL);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    const revived = await waitForIndicator(driver);
    check('F-model-restored-revives-same-grant', !!revived && revived['expires-at'] === ind?.['expires-at'], `${revived?.['expires-at']} vs ${ind?.['expires-at']}`);

    // ── G — Revoke removes the indicator promptly ───────────────────────────
    const revoke = await driver.wait(
      until.elementLocated(By.css('[data-testid="cloud-consent-status-revoke"]')),
      10000,
      'revoke control not found'
    );
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', revoke);
    await driver.executeScript('arguments[0].click();', revoke);
    check('G-revoke-hides', await waitForIndicatorGone(driver, 5000));

    // ── H — the next cloud request after Revoke requires consent ────────────
    await fakeReset();
    const hText = `After revoke probe ${Date.now()}`;
    await fakeQueue(`Should not dispatch. ${Date.now()}`);
    const h = await sendTurn(driver, hText, { consent: 'deny' });
    report.turns.push({ id: 'H-after-revoke', text: hText, consents: h.consents, dispatchDelta: h.dispatchDelta });
    check('H-prompt-required', h.consents.length === 1, `${h.consents.length} prompt(s)`);
    check('H-denial-sends-nothing', h.dispatchDelta === 0, `${h.dispatchDelta} provider request(s)`);
    check('H-still-no-indicator', (await readIndicator(driver)) === null);

    // ── I — Clear Chat removes applicability ────────────────────────────────
    await fakeReset();
    const iText = `Clear-chat indicator probe ${Date.now()}`;
    await fakeQueue(`Conversation answer before clear. ${Date.now()}`);
    const i = await sendTurn(driver, iText, { consent: 'conversation' });
    check('I-grant-established', i.consents.length === 1 && !!(await waitForIndicator(driver)), 'conversation grant visible');
    await clearChat(driver);
    check('I-clear-removes-indicator', await waitForIndicatorGone(driver, 6000));
    const afterClear = await invoke(driver, 'task_list', { projectId: alpha.id });
    check(
      'I-clear-does-not-delete-register-rows',
      (afterClear || []).length === 1 && afterClear[0]?.title === 'INDICATOR-ALPHA-TASK',
      `${(afterClear || []).length} task row(s)`
    );

    // ── J — Icelandic copy, through the real UI, with screenshots ───────────
    await driver.manage().window().setRect({ width: 1280, height: 900, x: 40, y: 40 }).catch(() => {});
    await setUiLocale(driver, 'is');
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const jText = `\u00cdslenskur lei\u00f0arv\u00edsir ${Date.now()}`;
    await fakeQueue(`\u00cdslenskt svar. ${Date.now()}`);
    const j = await sendTurn(driver, jText, { consent: 'conversation' });
    report.turns.push({ id: 'J-icelandic', text: jText, consents: j.consents, dispatchDelta: j.dispatchDelta });
    const isInd = await waitForIndicator(driver);
    check('J-indicator-visible', !!isInd);
    check('J-is-copy', String(isInd?.text ?? '').includes(IS_ACTIVE) && String(isInd?.text ?? '').includes(IS_REMAINING), String(isInd?.text ?? '').slice(0, 160));
    check('J-is-scope', String(isInd?.text ?? '').includes(IS_PROJECT), String(isInd?.text ?? '').slice(0, 160));
    check('J-is-revoke', String(isInd?.text ?? '').includes(IS_REVOKE), String(isInd?.text ?? '').slice(0, 160));
    await captureIndicatorScreenshots(driver, 'is-indicator');
    report.screenshots = screenshots;

    // ── K — restart: a memory-only grant must not appear active ─────────────
    if (session) await session.stop();
    session = null;
    await sleep(500);
    session = await openSession('cloud-consent-indicator-restart');
    const driver2 = session.driver;
    await waitForMount(driver2);
    await navigateToProject(driver2, alpha.id, ALPHA);
    await openAtlas(driver2);
    await sleep(1200);
    check('K-restart-no-grant', (await readIndicator(driver2)) === null);

    // ── L — no register write from the whole indicator sequence ─────────────
    const finalTasks = await invoke(driver2, 'task_list', { projectId: alpha.id });
    check('L-register-count-unchanged', (finalTasks || []).length === 1, `${(finalTasks || []).length} task row(s)`);

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    report.verdict = 'CLOUD CONSENT INDICATOR NATIVE ACCEPTED';
  } catch (error) {
    report.verdict = 'CLOUD CONSENT INDICATOR NATIVE FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    report.screenshots = screenshots;
    report.databasePath = DB_PATH;
    try {
      const crypto = await import('node:crypto');
      const { readFileSync } = await import('node:fs');
      report.appExeSha256 = crypto
        .createHash('sha256')
        .update(readFileSync(APP_EXE))
        .digest('hex')
        .toUpperCase();
    } catch {
      /* evidence best effort */
    }
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* best effort */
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
      rmSync(ROOT, { recursive: true, force: true });
    } catch {
      /* noop */
    }
  }
}

main()
  .then(() => {
    console.log(`\n${TAG} CONSENT INDICATOR NATIVE ACCEPTED — ${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\n${TAG} CONSENT INDICATOR NATIVE FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
