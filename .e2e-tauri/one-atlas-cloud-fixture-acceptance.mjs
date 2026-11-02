/**
 * ONE ATLAS — deterministic cloud-agent acceptance against a LOCAL fixture.
 *
 * WHY THIS EXISTS
 *   The real-cloud acceptance harness (`one-atlas-cloud-agent-acceptance.mjs`)
 *   needs the user's configured provider credential. That is correct for a live
 *   run and wrong for everyday regression: it costs money, depends on a network
 *   and a provider, and cannot prove consent DENIAL without spending a call.
 *
 *   This harness runs the SAME production chat path — provider selection, the
 *   real `CloudConsentBar`, the real consent store, target resolution, the ONE
 *   executor, IPC, SQLite and the durable conversation — against the existing
 *   deterministic fake model server. It is the reusable fixture counterpart to
 *   the real-cloud journey, and it deliberately makes no external request.
 *
 * IT PROVES
 *   1. cloud provider/model selection is actually in effect;
 *   2. the REAL consent prompt names provider, model, endpoint and project
 *      scope BEFORE anything is sent;
 *   3. approval through the real button is what causes dispatch;
 *   4. the model's tool call is received and executed (real SQLite row);
 *   5. the tool result continues to a second model call;
 *   6. the final reply is rendered and persisted;
 *   7. the assistant message is attributed to the CLOUD model, not the local 4B;
 *   8. denial ("Keep local") sends nothing, writes nothing and says so;
 *   9. a conversation grant covers the next turn, a denial creates no grant,
 *      and a process RESTART inherits no consent;
 *  10. no decoy project data reaches the provider request;
 *  11. explicit Local mode sends no cloud request and raises no prompt.
 *
 * IT DOES NOT PROVE
 *   Model quality, or the behaviour of a real external provider. The fake model
 *   answers exactly what the harness queues, so this is an APPLICATION test.
 *   Live provider evidence is recorded separately.
 *
 * ISOLATION
 *   A disposable `GUNNARS_DATA_DIR`; the app creates its own database, library,
 *   logs and WebView2 profile there. No production path, credential or record is
 *   read. Outbound credentials are not configured at all.
 *
 * Run:
 *   node .e2e-tauri/one-atlas-cloud-fixture-acceptance.mjs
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
import { readConversationMessages, readLatestAssistant, readOperationLogForEntity } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[one-atlas-fixture]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_one_atlas_fixture_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const FAKE_PORT = 18093;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const LOCAL_MODEL = 'qwen3.5:4b';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-02-one-atlas-cloud-agent');
const REPORT_PATH = join(EVIDENCE_DIR, 'fixture-native-acceptance.json');

const EXPECTED_CLOUD = {
  provider: 'openai-compatible',
  model: CLOUD_MODEL,
  endpoint: CLOUD_ENDPOINT,
  forbidFallbacks: true,
};

const ALPHA = 'Fixture Alpha';
const BRAVO = 'Fixture Bravo';
const BRAVO_MARKER = 'BRAVO-FIXTURE-ONLY — never send this';
const ALPHA_READY = 'FIXTURE-ALPHA-READY';
const TASK_TITLE = 'FIXTURE-CLOUD-TASK';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'one-atlas-cloud-fixture-acceptance',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: {
    selection: 'custom OpenAI-compatible endpoint → local fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Deterministic local fixture only. No real provider was contacted.',
  },
  turns: [],
  checks: [],
  durable: null,
  providerMatrix: [],
  limitations: [
    'Fake model only: this proves the application contract, never model quality.',
    'Fixed-host routes (OpenRouter, DeepSeek Direct, Gemini Direct) cannot be redirected to a local fixture without changing production transport; their selection/adapter contracts are verified by unit/component tests and are listed as such.',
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
async function countCloudDispatches(text) {
  return (await fakeRequests()).filter(
    (r) => r.body?.model === CLOUD_MODEL && JSON.stringify(r.body?.messages || []).includes(text),
  ).length;
}
async function localRequestsFor(text) {
  return (await fakeRequests()).filter(
    (r) => r.body?.model === LOCAL_MODEL && JSON.stringify(r.body?.messages || []).includes(text),
  );
}

async function waitForMount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
      );
    } catch { return false; }
  }, 60000, 'app UI did not mount');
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

/** Send one turn, answering every DISTINCT real consent prompt it raises. */
async function sendTurn(driver, text, { consent = 'request', timeoutMs = 120000 } = {}) {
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
    ...EXPECTED_CLOUD,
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
          `${answered.scope} · ${answered.decision}`,
      );
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(250);
  }
  await sleep(700);

  const after = await countCloudDispatches(text);
  const requests = (await fakeRequests()).filter(
    (r) => r.body?.model === CLOUD_MODEL && JSON.stringify(r.body?.messages || []).includes(text),
  );
  return {
    consents,
    dispatchDelta: after - before,
    requests,
    preApprovalDispatchCount: consents[0]?.preApprovalDispatchCount ?? before,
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
    // The custom-endpoint key's DURABLE home is the encrypted settings row
    // (`openaiApiKey`), not localStorage — persist v31 deliberately removes the
    // browser copy. Writing only localStorage worked for one session and lost
    // cloud availability on restart, which is exactly what this proves.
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

async function applyLocalFixture(driver) {
  await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.aiProvider = 'ollama';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
  const provider = await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    return raw ? (JSON.parse(raw).state || {}).aiProvider : null;
  `);
  check('local-mode-selection', provider === 'ollama', `aiProvider="${provider}"`);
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

async function main() {
  preflight();
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  rmSync(REPORT_PATH, { force: true });

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  try {
    session = await openSession('one-atlas-fixture-1');
    let driver = session.driver;
    await waitForMount(driver);
    console.log(`${TAG} app mounted (isolated root ${ROOT})`);

    // ── Synthetic project pair. Bravo is the decoy. ─────────────────────────
    const alpha = await invoke(driver, 'project_create', { data: { name: ALPHA, status: 'active' } });
    const bravo = await invoke(driver, 'project_create', { data: { name: BRAVO, status: 'active' } });
    await invoke(driver, 'task_create', {
      data: { projectId: alpha.id, title: ALPHA_READY, status: 'todo' },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: bravo.id, title: BRAVO_MARKER, status: 'todo' },
    });
    report.seeded = { alphaId: alpha.id, bravoId: bravo.id };
    check('seed', !!alpha.id && !!bravo.id, `alpha=${alpha.id} bravo=${bravo.id}`);

    await applyCloudFixture(driver);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);

    // ── 1-8: cloud selection → consent → tool call → execution → continuation
    //        → final reply → durable persistence → attribution ───────────────
    await fakeReset();
    await fakeQueue(
      'Let me look at the tasks first.\n```action\n' +
        JSON.stringify({ name: 'list_tasks', args: {} }) +
        '\n```',
      'Creating the task now.\n```action\n' +
        JSON.stringify({ name: 'create_task', args: { title: TASK_TITLE } }) +
        '\n```',
      'Done — the fixture task has been created.',
    );

    const requestText = `Búðu til verkþátt sem heitir ${TASK_TITLE} og skoðaðu verkefnin fyrst.`;
    const turn1 = await sendTurn(driver, requestText);
    report.turns.push({
      id: 'cloud-tool-chain',
      text: requestText,
      consents: turn1.consents,
      dispatchDelta: turn1.dispatchDelta,
      modelPerRequest: turn1.requests.map((r) => r.body?.model ?? null),
    });

    check('consent-raised', turn1.consents.length >= 1,
      `the turn raised ${turn1.consents.length} consent prompt(s)`);
    check('consent-primary',
      turn1.consents[0]?.trigger === 'cloud_route' &&
        turn1.consents[0]?.provider === 'openai-compatible' &&
        turn1.consents[0]?.model === CLOUD_MODEL &&
        String(turn1.consents[0]?.endpoint ?? '').replace(/\/+$/, '') === CLOUD_ENDPOINT,
      JSON.stringify(turn1.consents[0] ?? null));
    check('consent-project-scope',
      turn1.consents[0]?.scope === 'project' && turn1.consents[0]?.project === alpha.id,
      `scope=${turn1.consents[0]?.scope} project=${turn1.consents[0]?.project}`);
    check('consent-before-dispatch',
      turn1.preApprovalDispatchCount === 0,
      `preApprovalDispatchCount=${turn1.preApprovalDispatchCount}`);
    check('approved-dispatch', turn1.dispatchDelta >= 1,
      `${turn1.dispatchDelta} cloud request(s) after approval`);
    check('tool-result-continuation', turn1.dispatchDelta >= 2,
      `${turn1.dispatchDelta} cloud request(s): the list result continued to a second call`);

    const continued = turn1.requests.some((r) =>
      JSON.stringify((r.body?.messages) || []).includes(ALPHA_READY),
    );
    check('tool-result-in-context', continued,
      'the second model request carried the real list_tasks result');
    check('no-decoy-in-request',
      turn1.requests.every((r) => !JSON.stringify(r.body || {}).includes(BRAVO_MARKER)),
      'no Bravo record appeared in any provider request');

    const alphaTasks = await invoke(driver, 'task_list', { projectId: alpha.id });
    const bravoTasks = await invoke(driver, 'task_list', { projectId: bravo.id });
    const created = (alphaTasks || []).filter((t) => String(t.title).includes(TASK_TITLE));
    check('tool-executed-once', created.length === 1, `${created.length} matching Alpha row(s)`);
    check('tool-project-scoped', created[0]?.projectId === alpha.id,
      `projectId=${created[0]?.projectId}`);
    check('no-cross-project-write',
      !(bravoTasks || []).some((t) => String(t.title).includes(TASK_TITLE)),
      'Bravo was untouched');

    const op = readOperationLogForEntity(DB_PATH, created[0]?.id);
    check('durable-operation', op?.tool_name === 'create_task',
      `operation log tool=${op?.tool_name ?? 'none'}`);

    const durable1 = readLatestAssistant(DB_PATH);
    report.durable = durable1;
    check('durable-reply', /created|Done/i.test(String(durable1?.content ?? '')),
      `"${String(durable1?.content ?? '').slice(0, 90)}"`);
    check('durable-attribution',
      durable1?.metadata?.model === CLOUD_MODEL &&
        durable1?.metadata?.route === 'cloud' &&
        durable1?.metadata?.provider === 'openai-compatible',
      JSON.stringify(durable1?.metadata ?? null));
    const rendered1 = await lastAssistantText(driver);
    check('final-reply-rendered', /created|Done/i.test(rendered1),
      `"${rendered1.slice(0, 90)}"`);

    // ── 9-10: denial sends nothing and writes nothing ───────────────────────
    await fakeReset();
    const denialText = 'Lokaðu RFI-777 — FIXTURE-DENIAL';
    const denied = await sendTurn(driver, denialText, { consent: 'deny' });
    report.turns.push({
      id: 'denial',
      text: denialText,
      consents: denied.consents,
      dispatchDelta: denied.dispatchDelta,
    });
    check('denial-prompt', denied.consents.length === 1, 'the denial turn raised its prompt');
    check('denial-no-dispatch', denied.dispatchDelta === 0,
      `${denied.dispatchDelta} cloud request(s)`);
    const deniedAnswer = await lastAssistantText(driver);
    check('denial-says-so', /Nothing was sent to the cloud model/i.test(deniedAnswer),
      `"${deniedAnswer.slice(0, 120)}"`);
    const afterDenial = await invoke(driver, 'task_list', { projectId: alpha.id });
    check('denial-no-write', (afterDenial || []).length === (alphaTasks || []).length,
      `${(afterDenial || []).length} row(s) after denial`);

    // ── Conversation grant covers the next turn, then clear requires a new one
    await fakeReset();
    await fakeQueue('The conversation grant answer.');
    const grantText = 'Hvað er í gangi í þessu verkefni?';
    const granted = await sendTurn(driver, grantText, { consent: 'conversation' });
    check('conversation-grant', granted.consents.length === 1 && granted.dispatchDelta === 1,
      `consents=${granted.consents.length} dispatch=${granted.dispatchDelta}`);

    await fakeReset();
    await fakeQueue('A second answer under the conversation grant.');
    const coveredText = 'Og hvað með næstu viku?';
    const covered = await sendTurn(driver, coveredText);
    check('conversation-grant-covers-next-turn',
      covered.consents.length === 0 && covered.dispatchDelta === 1,
      `consents=${covered.consents.length} dispatch=${covered.dispatchDelta}`);

    // ── Persistence across a REAL process restart ───────────────────────────
    const beforeRestart = readLatestAssistant(DB_PATH);
    const messagesBefore = readConversationMessages(DB_PATH).length;
    report.durableBeforeRestart = beforeRestart;
    await session.stop();
    session = null;

    session = await openSession('one-atlas-fixture-2');
    driver = session.driver;
    await waitForMount(driver);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await sleep(1200);
    const renderedAfterRestart = await lastAssistantText(driver);
    check('restart-conversation-rendered',
      beforeRestart?.content && renderedAfterRestart.includes(beforeRestart.content.slice(0, 60)),
      `"${renderedAfterRestart.slice(0, 90)}"`);
    const afterRestart = readLatestAssistant(DB_PATH);
    check('restart-durable-unchanged',
      afterRestart?.content === beforeRestart?.content &&
        afterRestart?.metadata?.model === CLOUD_MODEL &&
        readConversationMessages(DB_PATH).length === messagesBefore,
      `messages=${readConversationMessages(DB_PATH).length} model=${afterRestart?.metadata?.model}`);
    report.durableAfterRestart = afterRestart;

    // The provider selection AND the durable custom-endpoint key must survive.
    const restartedSettings = await invoke(driver, 'settings_get', {});
    check('restart-provider-preserved',
      restartedSettings?.aiProvider === 'openrouter' &&
        restartedSettings?.cloudProvider === 'openai-compatible' &&
        Boolean(restartedSettings?.openaiApiKey),
      `aiProvider=${restartedSettings?.aiProvider} cloudProvider=${restartedSettings?.cloudProvider} hasKey=${Boolean(restartedSettings?.openaiApiKey)}`);

    // The custom-endpoint URL is renderer state, not a SQLite column. Report
    // whether it survived; if a boot-time write cleared it, re-assert the same
    // fixture (configuration is not consent) before testing consent memory.
    const restartedLocal = await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const s = raw ? (JSON.parse(raw).state || {}) : {};
      return { url: s.customEndpointUrl || '', model: s.customEndpointModel || '', hasKey: !!s.customEndpointApiKey };
    `);
    console.log(`${TAG}   restart endpoint state: ${JSON.stringify(restartedLocal)}`);
    if (!restartedLocal.url) {
      await applyCloudFixture(driver);
      await navigateToProject(driver, alpha.id, ALPHA);
      await openAtlas(driver);
      await sleep(1200);
    }

    // Consent is memory-only: a restart must not inherit a grant.
    await fakeReset();
    const postRestartText = 'Eftir endurræsingu — FIXTURE-POST-RESTART';
    const postRestart = await sendTurn(driver, postRestartText, { consent: 'deny' });
    if (postRestart.consents.length === 0) {
      console.log(`${TAG}   post-restart answer: "${(await lastAssistantText(driver)).slice(0, 160)}"`);
      console.log(`${TAG}   post-restart local requests: ${(await localRequestsFor(postRestartText)).length}`);
    }
    check('restart-no-inherited-consent', postRestart.consents.length === 1,
      `consents=${postRestart.consents.length} after restart`);

    // ── Clear-chat withdraws the grant: the next turn must ask again ────────
    await clearChat(driver);
    await fakeReset();
    const revokedText = 'Ný spurning eftir hreinsun — FIXTURE-REVOKED';
    const revoked = await sendTurn(driver, revokedText, { consent: 'deny' });
    check('clear-requires-fresh-consent', revoked.consents.length === 1,
      `consents=${revoked.consents.length} after clear-chat`);
    check('revoked-no-dispatch', revoked.dispatchDelta === 0,
      `${revoked.dispatchDelta} cloud request(s)`);

    // ── Explicit Local: no prompt, no cloud request ─────────────────────────
    await applyLocalFixture(driver);
    await navigateToProject(driver, alpha.id, ALPHA);
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue('LOCAL-FIXTURE-ANSWER');
    const localText = 'Hvað er í gangi? — FIXTURE-LOCAL';
    const local = await sendTurn(driver, localText);
    const localReqs = await localRequestsFor(localText);
    check('local-no-consent', local.consents.length === 0,
      `consents=${local.consents.length}`);
    check('local-request-reached-local-seam', localReqs.length >= 1,
      `${localReqs.length} local model request(s)`);
    check('local-no-cloud-request', local.dispatchDelta === 0,
      `${local.dispatchDelta} cloud request(s)`);

    // ── Provider matrix (fixture vs contract-only) ─────────────────────────
    report.providerMatrix = [
      {
        route: 'Custom OpenAI-compatible endpoint',
        selection: 'NATIVE VERIFIED',
        consentUi: 'NATIVE VERIFIED',
        dispatch: 'NATIVE FIXTURE VERIFIED (this harness)',
        toolPath: 'NATIVE FIXTURE VERIFIED (textual action block)',
        realModel: 'NOT VERIFIED (fixture only)',
      },
      {
        route: 'Explicit Local (qwen3.5:4b)',
        selection: 'NATIVE VERIFIED',
        consentUi: 'N/A — no cloud prompt (correct)',
        dispatch: 'NATIVE FIXTURE VERIFIED (local seam)',
        toolPath: 'LOCAL path unchanged',
        realModel: 'NOT VERIFIED (fixture only)',
      },
      {
        route: 'Pinned DeepSeek OpenRouter (deepseek/deepseek-v4.1-flash-1017)',
        selection: 'CONTRACT VERIFIED (defaultCloudRoute/modelPicker tests)',
        consentUi: 'CONTRACT VERIFIED (CloudConsentBar component test)',
        dispatch: 'NOT EXERCISED — fixed host cannot be redirected to a fixture without changing production transport',
        toolPath: 'CONTRACT VERIFIED (native-tool capability + adapter tests)',
        realModel: 'NOT VERIFIED',
      },
      {
        route: 'DeepSeek Direct (deepseek-flash)',
        selection: 'CONTRACT VERIFIED',
        consentUi: 'CONTRACT VERIFIED (CloudConsentBar component test)',
        dispatch: 'NOT EXERCISED — fixed host',
        toolPath: 'CONTRACT VERIFIED (openAiStyleCore + native tools)',
        realModel: 'NOT VERIFIED live in this pass',
      },
      {
        route: 'Gemini Direct',
        selection: 'CONTRACT VERIFIED',
        consentUi: 'CONTRACT VERIFIED (CloudConsentBar component test)',
        dispatch: 'NOT EXERCISED — fixed host; live Gemini authorization not available',
        toolPath: 'TEXTUAL policy in production; native adapter capability proven deterministically (geminiTransportChannelComparison)',
        realModel: 'NOT VERIFIED — LIVE GEMINI AUTHORIZATION REQUIRED',
      },
      {
        route: 'Alternative OpenRouter model (e.g. z-ai/glm-5.3-flash)',
        selection: 'CONTRACT VERIFIED (explicit model preserved)',
        consentUi: 'CONTRACT VERIFIED (CloudConsentBar component test)',
        dispatch: 'NOT EXERCISED — fixed host',
        toolPath: 'CONTRACT VERIFIED where the model metadata supports tools',
        realModel: 'NOT VERIFIED',
      },
    ];

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    report.verdict = 'FIXTURE NATIVE ACCEPTANCE PASSED';
  } catch (error) {
    report.verdict = 'FIXTURE NATIVE ACCEPTANCE FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    try { writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2)); } catch { /* evidence best effort */ }
    try { if (session) await session.stop(); } catch { /* noop */ }
    try { fakeServer.kill(); } catch { /* noop */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main()
  .then(() => {
    console.log(`\n${TAG} ✅ FIXTURE NATIVE ACCEPTANCE PASSED — ${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\n${TAG} ❌ FIXTURE NATIVE ACCEPTANCE FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
