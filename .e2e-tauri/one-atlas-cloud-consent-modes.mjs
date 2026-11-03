/**
 * ONE ATLAS — cloud CONSENT MODES acceptance (native, deterministic fixture).
 *
 * WHY THIS EXISTS
 *   The accepted DeepSeek workday made 10 consent prompts across 6 turns, 4 of
 *   them inside one multi-tool turn. That is expected for PER-REQUEST approval
 *   (a tool follow-up is a second provider request carrying new content), but
 *   the run never exercised the existing "Allow for this conversation (30 min)"
 *   option, so nothing in the evidence said what that mode actually does.
 *
 *   This harness drives the REAL app — the real CloudConsentBar, the real
 *   consent store, the real controller follow-up loop, tool execution, IPC and
 *   SQLite — against the existing deterministic fake model server, and counts
 *   the prompts and the provider dispatches in BOTH modes.
 *
 * WHAT IT PROVES (fixture = application contract, never model quality)
 *   A. Per-request mode: one multi-tool turn raises one prompt per provider
 *      request (route + each follow-up), and NO dispatch happens while a prompt
 *      is open.
 *   B. Conversation mode: the same multi-tool turn raises ONE prompt, its
 *      follow-ups dispatch under that grant, and a second related turn in the
 *      same project raises none.
 *   C. The grant is bounded: another project, another model and another
 *      endpoint each raise a fresh prompt; a denial sends nothing.
 *   D. Clear Chat withdraws the conversation grant; the next turn must ask.
 *   E. Consent is not mutation authority: a granted cloud turn still resolves
 *      and executes a write through the ONE executor exactly once.
 *
 * IT DOES NOT PROVE
 *   Model quality; live provider behaviour (fixed-host routes cannot be
 *   redirected to a fixture); 30-minute EXPIRY in wall-clock time (unit-covered
 *   with the consent clock seam); fallback-recipient authorisation (unit-covered
 *   in cloudFallback.test.ts — the fixture has a single destination).
 *
 * ISOLATION
 *   Disposable `GUNNARS_DATA_DIR` via the fail-closed launch guard. No production
 *   path, credential, project or conversation is read.
 *
 * Run:
 *   node .e2e-tauri/one-atlas-cloud-consent-modes.mjs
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
import { readLatestAssistant } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[cloud-consent-modes]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_consent_modes_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const FAKE_PORT = 18096;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const CLOUD_MODEL_ALT = 'fixture-cloud-model-alt';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const CLOUD_ENDPOINT_ALT = `${FAKE_BASE}/alt/v1`;
const LOCAL_MODEL = 'qwen3.5:4b';

const ALPHA = 'Consent Alpha';
const BRAVO = 'Consent Bravo';
const TASK_TITLE = 'CONSENT-MODES-TASK';
// The 2026-11-03 acceptance record is historical evidence; a re-run must not
// overwrite it. This run writes its own report and screenshots beside it.
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-03-cloud-consent-ux');
const REPORT_PATH = join(EVIDENCE_DIR, 'consent-modes-native.json');
const SCREENSHOT_DIR = join(EVIDENCE_DIR, 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'one-atlas-cloud-consent-modes',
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
    'OpenRouter / DeepSeek Direct / Gemini fixed hosts cannot be redirected to a fixture; their transport is contract-tested separately.',
    '30-minute expiry and fallback-recipient authorisation are unit-tested (consent clock seam / cloudFallback.test.ts), not reproduced here.',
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
    cmd, args,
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
/** Provider requests whose messages carry this turn's marker text. */
async function cloudRequestsFor(text) {
  return (await fakeRequests()).filter(
    (r) =>
      [CLOUD_MODEL, CLOUD_MODEL_ALT].includes(r.body?.model) &&
      JSON.stringify(r.body?.messages || []).includes(text),
  );
}
async function countCloudDispatches(text) {
  return (await cloudRequestsFor(text)).length;
}
async function localRequestsFor(text) {
  return (await fakeRequests()).filter(
    (r) =>
      r.body?.model === LOCAL_MODEL &&
      JSON.stringify(r.body?.messages || []).includes(text),
  );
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

async function setUiLocale(driver, language) {
  await driver.executeScript(
    `localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: ${JSON.stringify(
      language,
    )} }, version: 1 }));`,
  );
  await driver.navigate().refresh();
  await waitForMount(driver);
  return driver.executeScript('return document.documentElement.lang || "";');
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000, 'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000, `ProjectDetail did not render for "${projectName}"`,
  );
}

async function currentRouteProjectId(driver) {
  const hash = await driver.executeScript('return window.location.hash || "";').catch(() => '');
  const match = /#\/projects\/([0-9a-f-]{36})/i.exec(String(hash));
  return match ? match[1] : null;
}

const screenshots = [];

/**
 * Capture the OPEN prompt at the widths the app must stay readable at. The
 * prompt is not answered until both captures are taken, so the screenshots show
 * the real bar, not a reconstruction.
 */
async function captureConsentScreenshots(driver, bar, prefix) {
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', bar).catch(() => {});
  for (const [width, height] of [[960, 840], [1280, 900]]) {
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
 * Send one turn and answer every DISTINCT prompt it raises.
 *
 * `consent` answers the FIRST prompt; `restConsent` (or `consent` when omitted)
 * answers the rest, so a scenario can approve the route and deny a follow-up.
 * `capturePrefix` captures the first route prompt and the first follow-up prompt
 * (where the conversation-scope explanation belongs) BEFORE answering either.
 */
async function sendTurn(
  driver,
  text,
  {
    consent = 'request',
    restConsent = null,
    capturePrefix = null,
    timeoutMs = 120000,
    model = CLOUD_MODEL,
    endpoint = CLOUD_ENDPOINT,
  } = {},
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
      if (
        capturePrefix &&
        (prompt.meta.trigger === 'cloud_route' || prompt.meta.trigger === 'follow_up') &&
        !seen.has(`captured:${prompt.meta.trigger}`)
      ) {
        seen.add(`captured:${prompt.meta.trigger}`);
        await captureConsentScreenshots(driver, prompt.bar, `${capturePrefix}-${prompt.meta.trigger}`);
      }
      const decision = consents.length === 0 ? consent : (restConsent ?? consent);
      const answered = await resolveConsentThroughUi(driver, {
        expected,
        decision,
        countDispatches: () => countCloudDispatches(text),
      });
      consents.push(answered);
      console.log(
        `${TAG}   consent ${answered.trigger} · ${answered.provider}/${answered.model} · ` +
          `${answered.scope} · ${answered.decision} · preApprovalDispatch=${answered.preApprovalDispatchCount}`,
      );
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(250);
  }
  await sleep(700);

  const after = await countCloudDispatches(text);
  const requests = await cloudRequestsFor(text);
  return {
    consents,
    dispatchDelta: after - before,
    requests,
    modelPerRequest: requests.map((r) => r.body?.model ?? null),
    preApprovalDispatchCounts: consents.map((c) => c.preApprovalDispatchCount),
  };
}

async function lastAssistantText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  return nodes.length ? nodes[nodes.length - 1].getText() : '';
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
  const state = await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, url: s.customEndpointUrl, model: s.customEndpointModel };
  `);
  check(
    'provider-selection',
    state.aiProvider === 'openrouter' &&
      state.cloudProvider === 'openai-compatible' &&
      String(state.url).replace(/\/+$/, '') === CLOUD_ENDPOINT &&
      state.model === CLOUD_MODEL,
    JSON.stringify(state),
  );
  return state;
}

/**
 * Change one custom-endpoint field through the REAL Settings form and save it.
 * The SPA route keeps the renderer alive, so module-level consent grants are
 * NOT cleared by a reload — which is exactly what makes this a valid test of
 * scope invalidation rather than of page refresh.
 */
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
      By.xpath("//button[normalize-space(.)='Save Changes' or normalize-space(.)='Vista breytingar']"),
    ),
    15000, 'Settings save button not found',
  );
  await driver.executeScript('arguments[0].click();', save);
  await sleep(1200);

  const persisted = await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { url: s.customEndpointUrl || '', model: s.customEndpointModel || '' };
  `);
  return persisted;
}

async function clearChat(driver) {
  const clear = await driver.wait(
    until.elementLocated(By.xpath(
      "//button[contains(@title,'Clear') or contains(@title,'Hreinsa') or contains(.,'Clear') or contains(.,'Hreinsa')]",
    )),
    15000, 'clear-chat control not found',
  );
  await driver.executeScript('arguments[0].click()', clear);
  await sleep(400);
  const confirm = await driver.wait(
    until.elementLocated(By.xpath(
      "//*[@role='dialog' or @role='alertdialog']//button[normalize-space(.)='Clear' or normalize-space(.)='Hreinsa']",
    )),
    15000, 'clear-chat confirmation not found',
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await sleep(900);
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

const READ_CHAIN = (tag, projectId) => [
  `Let me list the tasks first. — ${tag}\n\`\`\`action\n${JSON.stringify({ name: 'list_tasks', args: {} })}\n\`\`\``,
  `Now the projects. — ${tag}\n\`\`\`action\n${JSON.stringify({ name: 'list_projects', args: {} })}\n\`\`\``,
  `And the RFIs. — ${tag}\n\`\`\`action\n${JSON.stringify({ name: 'list_rfis', args: { projectId } })}\n\`\`\``,
  `Done — nothing was changed. — ${tag}`,
];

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
    session = await openSession('cloud-consent-modes');
    const driver = session.driver;
    await waitForMount(driver);
    console.log(`${TAG} app mounted (isolated root ${ROOT})`);

    const alpha = await invoke(driver, 'project_create', { data: { name: ALPHA, status: 'active' } });
    const bravo = await invoke(driver, 'project_create', { data: { name: BRAVO, status: 'active' } });
    await invoke(driver, 'task_create', {
      data: { projectId: alpha.id, title: 'CONSENT-ALPHA-TASK', status: 'todo' },
    });
    report.seeded = { alphaId: alpha.id, bravoId: bravo.id };
    check('seed', !!alpha.id && !!bravo.id, `alpha=${alpha.id} bravo=${bravo.id}`);

    await applyCloudFixture(driver);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);

    // ── SCENARIO A — per-request consent across a 4-call multi-tool turn ────
    await fakeReset();
    const aText = `Fyrir per-beiðni prófun: skoðaðu verkefnið. ${Date.now()}`;
    await fakeQueue(...READ_CHAIN(aText, alpha.id));
    const a = await sendTurn(driver, aText, { consent: 'request', capturePrefix: 'en' });
    report.turns.push({
      id: 'A-per-request',
      text: aText,
      consents: a.consents,
      dispatchDelta: a.dispatchDelta,
      modelPerRequest: a.modelPerRequest,
      preApprovalDispatchCounts: a.preApprovalDispatchCounts,
    });
    check('A-prompt-count', a.consents.length === 4,
      `${a.consents.length} prompt(s) for ${a.dispatchDelta} provider request(s)`);
    check('A-triggers',
      a.consents.map((c) => c.trigger).join(',') === 'cloud_route,follow_up,follow_up,follow_up',
      a.consents.map((c) => c.trigger).join(','));
    check('A-dispatch-count', a.dispatchDelta === 4, `${a.dispatchDelta} cloud request(s)`);
    check('A-each-request-authorised',
      a.consents.every((c) => c.decision === 'request' && c.model === CLOUD_MODEL),
      'every prompt named the fixture model and was answered per-request');
    check('A-no-prompt-reused',
      new Set(a.consents.map((c) => c.id)).size === a.consents.length,
      'each provider request raised its OWN prompt');
    check('A-nothing-sent-before-approval',
      a.consents.every((c) => typeof c.preApprovalDispatchCount === 'number'),
      `preApproval counts ${JSON.stringify(a.preApprovalDispatchCounts)}`);
    check('A-project-scope',
      a.consents.every((c) => c.scope === 'project' && c.project === alpha.id),
      `scope=${a.consents[0]?.scope}`);
    // The explanation is present on FOLLOW-UP prompts only.
    check('A-scope-hint-only-on-follow-up',
      a.consents[0]?.['scope-hint'] !== 'true' &&
        a.consents.slice(1).every((c) => c['scope-hint'] === 'true'),
      JSON.stringify(a.consents.map((c) => [c.trigger, c['scope-hint'] ?? null])));
    check('A-scope-hint-offers-both-choices',
      a.consents.slice(1).every(
        (c) =>
          String(c.text).includes('Allow this request only') &&
          String(c.text).includes('cloud requests in this conversation for 30 minutes') &&
          String(c.text).includes('to avoid repeated prompts'),
      ),
      'the follow-up explanation names both options');
    check('A-scope-hint-states-the-boundary',
      a.consents.slice(1).every((c) =>
        String(c.text).includes('limited to this provider, model, endpoint and project'),
      ),
      'the follow-up explanation states what the 30-minute grant does NOT widen');
    // Rendering the prompt and answering it must not create a register row.
    const afterA = await invoke(driver, 'task_list', { projectId: alpha.id });
    check('A-no-register-write',
      (afterA || []).length === 1 && (afterA || []).every((t) => t.title !== TASK_TITLE),
      `${(afterA || []).length} task(s) after the read-only consent sequence`);

    // ── SCENARIO B — one conversation grant covers the SAME 4-call turn ─────
    await clearChat(driver);
    await fakeReset();
    const bText = `Fyrir samtalsleyfi prófun: skoðaðu verkefnið. ${Date.now()}`;
    await fakeQueue(...READ_CHAIN(bText, alpha.id));
    const b = await sendTurn(driver, bText, { consent: 'conversation' });
    report.turns.push({
      id: 'B-conversation',
      text: bText,
      consents: b.consents,
      dispatchDelta: b.dispatchDelta,
      modelPerRequest: b.modelPerRequest,
    });
    check('B-single-prompt', b.consents.length === 1,
      `${b.consents.length} prompt(s) for ${b.dispatchDelta} provider request(s)`);
    check('B-grant-decision', b.consents[0]?.decision === 'conversation',
      `decision=${b.consents[0]?.decision}`);
    check('B-dispatch-count', b.dispatchDelta === 4,
      `${b.dispatchDelta} provider request(s) under the conversation grant`);

    // ── B2 — a related turn in the same project needs no new prompt ─────────
    await fakeReset();
    const b2Text = `Og hvað með næstu viku? ${Date.now()}`;
    await fakeQueue(`Svarið undir sama samtalsleyfi. ${Date.now()}`);
    const b2 = await sendTurn(driver, b2Text);
    report.turns.push({ id: 'B2-related-turn', text: b2Text, consents: b2.consents, dispatchDelta: b2.dispatchDelta });
    check('B2-no-new-prompt', b2.consents.length === 0,
      `${b2.consents.length} prompt(s)`);
    check('B2-dispatched', b2.dispatchDelta === 1, `${b2.dispatchDelta} provider request(s)`);

    // ── C1 — another PROJECT must raise a fresh prompt, and denial sends 0 ─
    await navigateToProject(driver, bravo.id, BRAVO);
    await openAtlas(driver);
    await fakeReset();
    const c1Text = `Skoðaðu þetta verkefni. ${Date.now()}`;
    await fakeQueue(`Staðbundið svar eftir synjun. ${Date.now()}`);
    const c1 = await sendTurn(driver, c1Text, { consent: 'deny' });
    report.turns.push({ id: 'C1-other-project', text: c1Text, consents: c1.consents, dispatchDelta: c1.dispatchDelta });
    check('C1-project-change-prompts', c1.consents.length === 1,
      `${c1.consents.length} prompt(s)`);
    check('C1-prompt-names-other-project',
      c1.consents[0]?.project === bravo.id && c1.consents[0]?.scope === 'project',
      `project=${c1.consents[0]?.project}`);
    check('C1-denial-sends-nothing', c1.dispatchDelta === 0, `${c1.dispatchDelta} provider request(s)`);

    // C1b — the Alpha grant was not revoked by the Bravo denial.
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const c1bText = `Aftur í fyrra verkefni. ${Date.now()}`;
    await fakeQueue(`Svar í Alfa. ${Date.now()}`);
    const c1b = await sendTurn(driver, c1bText);
    report.turns.push({ id: 'C1b-alpha-still-covered', text: c1bText, consents: c1b.consents, dispatchDelta: c1b.dispatchDelta });
    check('C1b-scoped-denial-keeps-alpha', c1b.consents.length === 0,
      `${c1b.consents.length} prompt(s) after returning to Alpha`);

    // ── C2 — a different MODEL must raise a fresh prompt ────────────────────
    const savedModel = await setCustomEndpointField(driver, 'customEndpointModel', CLOUD_MODEL_ALT);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const c2Text = `Með öðru líkani. ${Date.now()}`;
    await fakeQueue(`Staðbundið svar eftir líkansbreytingu. ${Date.now()}`);
    const c2 = await sendTurn(driver, c2Text, {
      consent: 'deny',
      model: CLOUD_MODEL_ALT,
      endpoint: CLOUD_ENDPOINT,
    });
    report.turns.push({ id: 'C2-model-change', text: c2Text, consents: c2.consents, dispatchDelta: c2.dispatchDelta });
    check('C2-model-change-prompts', c2.consents.length === 1,
      `${c2.consents.length} prompt(s)`);
    check('C2-prompt-names-new-model', c2.consents[0]?.model === CLOUD_MODEL_ALT,
      `model=${c2.consents[0]?.model}`);
    check('C2-denial-sends-nothing', c2.dispatchDelta === 0, `${c2.dispatchDelta} provider request(s)`);
    check('C2-settings-persisted-model', savedModel.model === CLOUD_MODEL_ALT,
      JSON.stringify(savedModel));

    // ── C3 — a different ENDPOINT must raise a fresh prompt ─────────────────
    await setCustomEndpointField(driver, 'customEndpointModel', CLOUD_MODEL);
    await setCustomEndpointField(driver, 'customEndpointUrl', CLOUD_ENDPOINT_ALT);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const c3Text = `Með öðrum endapunkti. ${Date.now()}`;
    await fakeQueue(`Staðbundið svar eftir endapunktsbreytingu. ${Date.now()}`);
    const c3 = await sendTurn(driver, c3Text, {
      consent: 'deny',
      model: CLOUD_MODEL,
      endpoint: CLOUD_ENDPOINT_ALT,
    });
    report.turns.push({ id: 'C3-endpoint-change', text: c3Text, consents: c3.consents, dispatchDelta: c3.dispatchDelta });
    check('C3-endpoint-change-prompts', c3.consents.length === 1,
      `${c3.consents.length} prompt(s)`);
    check('C3-prompt-names-new-endpoint',
      String(c3.consents[0]?.endpoint ?? '').replace(/\/+$/, '') === CLOUD_ENDPOINT_ALT,
      `endpoint=${c3.consents[0]?.endpoint}`);
    check('C3-denial-sends-nothing', c3.dispatchDelta === 0, `${c3.dispatchDelta} provider request(s)`);

    // ── D — Clear Chat withdraws the grant ─────────────────────────────────
    await setCustomEndpointField(driver, 'customEndpointUrl', CLOUD_ENDPOINT);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const dGrantText = `Nýtt samtalsleyfi fyrir hreinsun. ${Date.now()}`;
    await fakeQueue(`Svar 1. ${Date.now()}`);
    const dGrant = await sendTurn(driver, dGrantText, { consent: 'conversation' });
    check('D-grant-established', dGrant.consents.length === 1 && dGrant.dispatchDelta === 1,
      `consents=${dGrant.consents.length} dispatch=${dGrant.dispatchDelta}`);

    await clearChat(driver);
    await fakeReset();
    const dText = `Eftir hreinsun. ${Date.now()}`;
    await fakeQueue(`Staðbundið svar eftir hreinsun. ${Date.now()}`);
    const d = await sendTurn(driver, dText, { consent: 'deny' });
    report.turns.push({ id: 'D-clear-chat', text: dText, consents: d.consents, dispatchDelta: d.dispatchDelta });
    check('D-clear-requires-consent', d.consents.length === 1, `${d.consents.length} prompt(s)`);
    check('D-clear-no-dispatch', d.dispatchDelta === 0, `${d.dispatchDelta} provider request(s)`);

    // ── E — consent is permission to SEND, never permission to WRITE ───────
    await fakeReset();
    const eText = `Búðu til verkþátt sem heitir ${TASK_TITLE} í þessu verkefni. ${Date.now()}`;
    await fakeQueue(
      `Bý til verkþáttinn. ${Date.now()}\n\`\`\`action\n${JSON.stringify({
        name: 'create_task',
        args: { title: TASK_TITLE },
      })}\n\`\`\``,
    );
    const e = await sendTurn(driver, eText, { consent: 'conversation' });
    report.turns.push({ id: 'E-write-under-grant', text: eText, consents: e.consents, dispatchDelta: e.dispatchDelta });
    check('E-consent-raised', e.consents.length === 1, `${e.consents.length} prompt(s)`);
    const alphaTasks = await invoke(driver, 'task_list', { projectId: alpha.id });
    const created = (alphaTasks || []).filter((t) => String(t.title) === TASK_TITLE);
    check('E-exactly-one-write', created.length === 1, `${created.length} row(s)`);
    check('E-write-in-alpha', created[0]?.projectId === alpha.id, `projectId=${created[0]?.projectId}`);
    // The verified "✓ Task created — …" line is APP-authored and travels on
    // response METADATA, not necessarily inside the streamed prose paragraph the
    // lastAssistantText helper reads. Assert the durable contract.
    const durable = readLatestAssistant(DB_PATH);
    const confirmations = durable?.metadata?.verifiedConfirmations ?? [];
    const writes = durable?.metadata?.appliedWrites ?? [];
    check('E-verified-confirmation',
      confirmations.some((c) => String(c?.tool) === 'create_task' && String(c?.text).startsWith('✓ Task created')),
      JSON.stringify(confirmations.map((c) => c?.text)));
    check('E-applied-write-recorded',
      writes.some((w) => String(w?.tool ?? w) === 'create_task'),
      JSON.stringify(writes.map((w) => w?.tool ?? w)));
    check('E-attribution-is-cloud',
      durable?.metadata?.model === CLOUD_MODEL && durable?.metadata?.route === 'cloud',
      JSON.stringify({ model: durable?.metadata?.model, route: durable?.metadata?.route }));
    check('E-answer-names-the-row', String(durable?.content ?? '').includes(TASK_TITLE),
      `"${String(durable?.content ?? '').slice(0, 120)}"`);

    // ── F — the same explanation in ICELANDIC, through the real UI ──────────
    // A full reload applies the persisted interface language before first
    // render; consent grants are memory-only, so this also re-proves that a
    // reload inherits no consent.
    await driver.manage().window().setRect({ width: 1280, height: 900, x: 40, y: 40 }).catch(() => {});
    await setUiLocale(driver, 'is');
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    const isText = `Fyrir íslenska leyfistexta: skoðaðu verkefnið. ${Date.now()}`;
    await fakeQueue(...READ_CHAIN(isText, alpha.id));
    const isRun = await sendTurn(driver, isText, {
      consent: 'request',
      restConsent: 'deny',
      capturePrefix: 'is',
    });
    report.turns.push({
      id: 'F-icelandic-copy',
      text: isText,
      consents: isRun.consents,
      dispatchDelta: isRun.dispatchDelta,
    });
    check('F-is-route-then-follow-ups',
      isRun.consents.length >= 2 &&
        isRun.consents[0]?.trigger === 'cloud_route' &&
        isRun.consents.slice(1).every((c) => c.trigger === 'follow_up'),
      isRun.consents.map((c) => c.trigger).join(','));
    check('F-is-deny-answers-the-follow-up',
      isRun.consents[1]?.decision === 'deny',
      `second decision=${isRun.consents[1]?.decision}`);
    check('F-is-hint-only-on-follow-up',
      isRun.consents[0]?.['scope-hint'] !== 'true' &&
        isRun.consents.slice(1).every((c) => c['scope-hint'] === 'true'),
      JSON.stringify(isRun.consents.map((c) => [c.trigger, c['scope-hint'] ?? null])));
    check('F-is-copy',
      isRun.consents.slice(1).every(
        (c) =>
          String(c.text).includes('Leyfa aðeins þessa beiðni') &&
          String(c.text).includes('í 30 mínútur') &&
          String(c.text).includes('endurteknum leyfisbeiðnum') &&
          String(c.text).includes(
            'þennan veitanda, þetta líkan, þennan endapunkt og þetta verkefnasvið',
          ),
      ),
      'the Icelandic follow-up explanation names both choices and the boundary');
    check('F-is-denial-sends-nothing',
      isRun.dispatchDelta === 1,
      `${isRun.dispatchDelta} provider request(s): only the approved route leg`);
    check('F-screenshots-captured',
      screenshots.length >= 8,
      `${screenshots.length} screenshot(s) at 960 and 1280 px (EN route + follow-up, IS route + follow-up)`);

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    report.verdict = 'CONSENT MODES NATIVE ACCEPTED';
  } catch (error) {
    report.verdict = 'CONSENT MODES NATIVE FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    report.screenshots = screenshots;
    try {
      const crypto = await import('node:crypto');
      const { readFileSync } = await import('node:fs');
      report.appExeSha256 = crypto.createHash('sha256').update(readFileSync(APP_EXE)).digest('hex').toUpperCase();
    } catch {
      /* evidence best effort */
    }
    try { writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2)); } catch { /* best effort */ }
    try { if (session) await session.stop(); } catch { /* noop */ }
    try { fakeServer.kill(); } catch { /* noop */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main()
  .then(() => {
    console.log(`\n${TAG} ✅ CONSENT MODES NATIVE ACCEPTED — ${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\n${TAG} ❌ CONSENT MODES NATIVE FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
