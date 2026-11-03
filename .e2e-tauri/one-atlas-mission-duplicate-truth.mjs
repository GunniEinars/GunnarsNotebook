/**
 * ONE ATLAS — duplicate-Mission truthfulness (native, deterministic fixture).
 *
 * WHY THIS EXISTS
 *   The accepted DeepSeek workday recorded one earlier duplicate-Mission run
 *   whose answer said "no Mission is on record" while the durable Mission row
 *   existed, and one final run that produced the handler's correct
 *   "Already monitoring …" refusal. This harness decides which of those the
 *   APPLICATION is responsible for.
 *
 * WHAT IT PROVES (fixture = application contract, never model quality)
 *   1. an authorised Mission is created exactly once, with a verified
 *      app-generated confirmation and a durable row;
 *   2. asking for the SAME Mission again creates NO second row and the turn's
 *      final text is the HANDLER's refusal — not model prose;
 *   3. that refusal names the existing responsibility and never denies it;
 *   4. a refused duplicate produces no "created" confirmation;
 *   5. the model-facing read tool (`list_reminders`) now states the Mission's
 *      status, objective and canonical target, so a later denial has no basis;
 *   6. after a REAL process restart the Mission survives, the duplicate is
 *      still refused, and the row count is unchanged.
 *
 * IT DOES NOT PROVE
 *   Model quality. A model that answers a READ question without calling a tool
 *   can still write a false sentence; that is model prose, and the app's claim
 *   guard covers completed-change claims, not denials of existence.
 *
 * ISOLATION
 *   Disposable `GUNNARS_DATA_DIR` via the fail-closed launch guard.
 *
 * Run:
 *   node .e2e-tauri/one-atlas-mission-duplicate-truth.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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
const TAG = '[mission-duplicate-truth]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_mission_dupe_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const FAKE_PORT = 18097;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;

const PROJECT = 'Mission Duplicate Project';
const RFI_NO = 'RFI-313';
const RFI_SUBJECT = 'Frágangur á klæðningu';
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-03-cloud-conversation-consent');
const REPORT_PATH = join(EVIDENCE_DIR, 'mission-duplicate-native.json');

const MISSION_REQUEST = `Fylgdu ${RFI_NO} eftir þar til henni er svarað.`;
const DUPLICATE_REQUEST = `Fylgdu ${RFI_NO} eftir þar til henni er svarað.`;
const EXPLAIN_REQUEST = 'Hvaða ábyrgð ertu með í þessu verkefni?';

const MISSION_ACTION = `Ég set þessa ábyrgð upp.\n\`\`\`action\n${JSON.stringify({
  name: 'create_mission',
  args: {
    missionType: 'rfi_resolution',
    entityName: RFI_NO,
    objective: `Fá svar við ${RFI_NO}`,
  },
})}\n\`\`\``;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'one-atlas-mission-duplicate-truth',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  appExeSha256: null,
  dataRoot: ROOT,
  provider: { selection: 'custom OpenAI-compatible endpoint → deterministic local fixture', model: CLOUD_MODEL, endpoint: CLOUD_ENDPOINT },
  turns: [],
  checks: [],
  limitations: [
    'Deterministic fake model only: proves the application contract, not model quality.',
    'A model that answers a read question without calling any tool can still write a false sentence; this harness does not — and cannot — prove otherwise.',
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
    (r) =>
      r.body?.model === CLOUD_MODEL &&
      JSON.stringify(r.body?.messages || []).includes(text),
  ).length;
}

function rows(sql, params = []) {
  let handle = null;
  try {
    handle = new DatabaseSync(DB_PATH, { readOnly: true });
    return handle.prepare(sql).all(...params);
  } catch {
    return [];
  } finally {
    try {
      handle?.close();
    } catch {
      /* noop */
    }
  }
}

function missions() {
  return rows(
    `SELECT id, project_id, commitment_kind, mission_kind, mission_status, mission_objective,
            mission_target_type, mission_target_id, title
       FROM scheduled_intents
      WHERE commitment_kind = 'mission'`,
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

async function sendTurn(driver, text, { consent = 'conversation', timeoutMs = 120000 } = {}) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);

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
        expected: {
          provider: 'openai-compatible',
          model: CLOUD_MODEL,
          endpoint: CLOUD_ENDPOINT,
          forbidFallbacks: true,
        },
        decision: consent,
        countDispatches: () => countCloudDispatches(text),
      });
      consents.push(answered);
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(250);
  }
  await sleep(700);
  const after = await countCloudDispatches(text);
  const requests = (await fakeRequests()).filter(
    (r) =>
      r.body?.model === CLOUD_MODEL &&
      JSON.stringify(r.body?.messages || []).includes(text),
  );
  return { consents, dispatchDelta: after - before, requests };
}

async function applyCloudFixture(driver) {
  await invoke(driver, 'settings_update', {
    data: { aiProvider: 'openrouter', cloudProvider: 'openai-compatible', openaiApiKey: 'fixture-no-real-key' },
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
    session = await openSession('mission-duplicate-1');
    let driver = session.driver;
    await waitForMount(driver);

    const project = await invoke(driver, 'project_create', { data: { name: PROJECT, status: 'active' } });
    await invoke(driver, 'rfi_create', {
      data: { projectId: project.id, rfiNo: RFI_NO, subject: RFI_SUBJECT, status: 'submitted' },
    });
    report.seeded = { projectId: project.id, rfiNo: RFI_NO };

    await applyCloudFixture(driver);
    await navigateToProject(driver, project.id, PROJECT);
    await openAtlas(driver);

    // ── 1: authorised Mission creation ──────────────────────────────────────
    await fakeReset();
    await fakeQueue(MISSION_ACTION);
    const t1 = await sendTurn(driver, MISSION_REQUEST);
    const m1 = missions();
    const durable1 = readLatestAssistant(DB_PATH);
    report.turns.push({ id: 'create', text: MISSION_REQUEST, consents: t1.consents.length, dispatch: t1.dispatchDelta, missionRows: m1.length });
    check('create-one-row', m1.length === 1, `${m1.length} Mission row(s)`);
    check('create-bound', m1[0]?.project_id === project.id && m1[0]?.mission_target_type === 'rfi',
      JSON.stringify({ project: m1[0]?.project_id, target: m1[0]?.mission_target_type }));
    check('create-active', m1[0]?.mission_status === 'active', `status=${m1[0]?.mission_status}`);
    check('create-answer-affirms', /Mission created/i.test(String(durable1?.content ?? '')),
      `"${String(durable1?.content ?? '').slice(0, 120)}"`);
    check('create-verified-confirmation',
      (durable1?.metadata?.verifiedConfirmations ?? []).some((c) => String(c?.tool) === 'create_mission'),
      JSON.stringify((durable1?.metadata?.verifiedConfirmations ?? []).map((c) => c?.text)));
    const missionId = m1[0]?.id;

    // ── 2: the SAME Mission again — no duplicate, truthful refusal ─────────
    await fakeReset();
    await fakeQueue(MISSION_ACTION);
    const t2 = await sendTurn(driver, DUPLICATE_REQUEST);
    const m2 = missions();
    const durable2 = readLatestAssistant(DB_PATH);
    report.turns.push({ id: 'duplicate', text: DUPLICATE_REQUEST, consents: t2.consents.length, dispatch: t2.dispatchDelta, missionRows: m2.length });
    check('duplicate-no-second-row', m2.length === 1, `${m2.length} Mission row(s)`);
    check('duplicate-existing-row-unchanged', m2[0]?.id === missionId, `id=${m2[0]?.id}`);
    check('duplicate-answer-is-handler-refusal',
      /Already monitoring/i.test(String(durable2?.content ?? '')),
      `"${String(durable2?.content ?? '').slice(0, 160)}"`);
    check('duplicate-answer-names-target', String(durable2?.content ?? '').includes(RFI_NO),
      `"${String(durable2?.content ?? '').slice(0, 160)}"`);
    check('duplicate-does-not-deny-existence',
      !/(no mission|ekkert (?:hlutverk|verkefni)|ekki skr[áa]ð|engin(?:n)? ábyrgð|not on record|does not exist)/i.test(String(durable2?.content ?? '')),
      `"${String(durable2?.content ?? '').slice(0, 160)}"`);
    check('duplicate-no-created-confirmation',
      !(durable2?.metadata?.verifiedConfirmations ?? []).some((c) => String(c?.tool) === 'create_mission'),
      JSON.stringify((durable2?.metadata?.verifiedConfirmations ?? []).map((c) => c?.text)));
    check('duplicate-not-recorded-as-applied',
      !(durable2?.metadata?.appliedWrites ?? []).some((w) => String(w?.tool ?? w) === 'create_mission'),
      JSON.stringify((durable2?.metadata?.appliedWrites ?? []).map((w) => w?.tool ?? w)));

    // ── 3: the read tool shows the model the existing Mission ──────────────
    await fakeReset();
    await fakeQueue(
      `Skoða ábyrgðina.\n\`\`\`action\n${JSON.stringify({ name: 'list_reminders', args: {} })}\n\`\`\``,
      'Ábyrgðin er skráð og í gangi.',
    );
    const t3 = await sendTurn(driver, EXPLAIN_REQUEST);
    const followUpRequest = t3.requests.find((r) => {
      const messages = JSON.stringify(r.body?.messages || []);
      return messages.includes(EXPLAIN_REQUEST) && messages.includes('MISSION [');
    });
    const followUpText = JSON.stringify(followUpRequest?.body?.messages ?? []);
    report.turns.push({ id: 'explain', text: EXPLAIN_REQUEST, consents: t3.consents.length, dispatch: t3.dispatchDelta });
    check('read-tool-saw-the-mission', Boolean(followUpRequest),
      'the follow-up provider request carried the Mission facts');
    check('read-tool-states-target', followUpText.includes(`rfi ${m1[0]?.mission_target_id ?? ''}`),
      `target id ${m1[0]?.mission_target_id}`);
    check('read-tool-states-objective', followUpText.includes('Fá svar við ' + RFI_NO),
      'objective stated to the model');
    check('read-tool-states-status', /MISSION \[active\]/.test(followUpText),
      'status stated to the model');

    // ── 4: restart, then the duplicate is still refused ───────────────────
    const beforeRestart = missions();
    await session.stop();
    session = null;
    session = await openSession('mission-duplicate-2');
    driver = session.driver;
    await waitForMount(driver);
    await navigateToProject(driver, project.id, PROJECT);
    await openAtlas(driver);
    const afterRestart = missions();
    report.missionsBeforeRestart = beforeRestart;
    report.missionsAfterRestart = afterRestart;
    check('restart-mission-survives', afterRestart.length === 1 && afterRestart[0]?.id === missionId,
      `${afterRestart.length} row(s), id=${afterRestart[0]?.id}`);

    await fakeReset();
    await fakeQueue(MISSION_ACTION);
    const t4 = await sendTurn(driver, DUPLICATE_REQUEST);
    const m4 = missions();
    const durable4 = readLatestAssistant(DB_PATH);
    report.turns.push({ id: 'duplicate-after-restart', text: DUPLICATE_REQUEST, consents: t4.consents.length, dispatch: t4.dispatchDelta, missionRows: m4.length });
    check('restart-duplicate-no-second-row', m4.length === 1, `${m4.length} Mission row(s)`);
    check('restart-duplicate-truthful',
      /Already monitoring/i.test(String(durable4?.content ?? '')) &&
        !/(no mission|ekkert (?:hlutverk|verkefni)|not on record|does not exist)/i.test(String(durable4?.content ?? '')),
      `"${String(durable4?.content ?? '').slice(0, 160)}"`);

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    report.verdict = 'MISSION DUPLICATE TRUTH ACCEPTED';
  } catch (error) {
    report.verdict = 'MISSION DUPLICATE TRUTH FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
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
    console.log(`\n${TAG} ✅ MISSION DUPLICATE TRUTH ACCEPTED — ${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\n${TAG} ❌ MISSION DUPLICATE TRUTH FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
