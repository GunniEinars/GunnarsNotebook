/**
 * ONE ATLAS — real cloud-agent acceptance (DeepSeek V4.1 Flash 1017).
 *
 * WHAT THIS PROVES
 *   A bounded, synthetic, ISOLATED native run of the real built application in
 *   which the REAL configured cloud model (never a fixture) is asked to:
 *     A. understand an Icelandic project question and use the project records;
 *     B. orchestrate more than one existing read tool and synthesise the result;
 *     C. perform ONE supported write (create_task) with the real executor, then
 *        show the durable operation log;
 *     D. keep project identity across a project switch and survive a process
 *        restart with the conversation and the model preference intact;
 *     E. (best effort) author a real Work Product through `create_artifact`.
 *   It also executes Settings → Test Model against the same real route and
 *   records what that control actually establishes.
 *
 * WHAT IT DOES NOT PROVE
 *   It is not a model-quality benchmark, and it does not re-certify the meeting
 *   extraction pipeline (the deterministic meeting harness does that). A model
 *   that chooses the wrong tool is recorded as a MODEL finding, separately from
 *   an application-routing finding.
 *
 * ISOLATION
 *   * A disposable data root under %TEMP%; the app creates its own fresh
 *     database, library, logs and WebView2 profile there.
 *   * The production settings row is opened READ-ONLY once, only to copy the
 *     already-encrypted OpenRouter credential as CIPHERTEXT into the fresh DB.
 *   * The production `.encryption_salt` is COPIED (bytes only) into the isolated
 *     root so the app itself can decrypt that ciphertext. This harness never
 *     reads, prints, hashes or otherwise inspects the salt or the credential.
 *   * Outbound credentials other than the cloud credential are cleared.
 *   * No production project, task, register, conversation, mailbox or calendar
 *     record is read or sent. Only synthetic fixtures are created.
 *
 * COST
 *   A small number of real OpenRouter calls on the configured credential. The
 *   run reports the application's own request ledger (provider, model, tokens,
 *   cost when available). No retries are added by the harness.
 *
 * Run:
 *   node .e2e-tauri/one-atlas-cloud-agent-acceptance.mjs
 *   node .e2e-tauri/one-atlas-cloud-agent-acceptance.mjs --skip-artifact
 *   node .e2e-tauri/one-atlas-cloud-agent-acceptance.mjs --skip-settings
 */
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[one-atlas-cloud]';
// The `acceptance` feature is refused in the release profile by build.rs, so a
// native acceptance binary is the DEV-profile one. `GNN_APP_EXE` names the exact
// binary under test (same contract as the other harnesses).
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_one_atlas_cloud_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROD_DB = join(process.env.APPDATA, 'com.gunnar.notebook', 'database', 'gunnars.db');
const PROD_SALT = join(process.env.APPDATA, 'gunnars-notebook', '.encryption_salt');
const REPORT_PATH = join(ROOT, 'one-atlas-cloud-report.json');

const TARGET_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
const SKIP_ARTIFACT = process.argv.includes('--skip-artifact');
const SKIP_SETTINGS = process.argv.includes('--skip-settings');

const ALPHA = 'Alpha Cloud';
const BRAVO = 'Bravo Cloud';
const ALPHA_ONLY = 'ALPHA ONLY — steypa í kjallara';
const BRAVO_ONLY = 'BRAVO ONLY — ekki birta';
const NOW = Date.now();
const DAY = 86_400_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertions = 0;
const failures = [];
const report = {
  kind: 'one-atlas-cloud-agent-acceptance',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  target: { provider: 'openrouter', model: TARGET_MODEL },
  checks: [],
  turns: [],
  settings: null,
  seeded: null,
  modelRequests: null,
  limitations: [
    'Synthetic fixtures only; no production project/register/mailbox content is sent.',
    'The production database is opened read-only only to copy the encrypted credential ciphertext.',
    'A model-quality failure is recorded separately from an application-routing failure.',
  ],
  verdict: null,
};

function check(name, ok, detail = '') {
  assertions += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
  return Boolean(ok);
}

function writeReport() {
  try {
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`${TAG} report: ${REPORT_PATH}`);
  } catch (e) {
    console.error(`${TAG} report write failed: ${String(e)}`);
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (!existsSync(PROD_DB)) missing.push(`production settings DB ${PROD_DB}`);
  if (!existsSync(PROD_SALT)) missing.push(`production salt ${PROD_SALT}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`${TAG} driver/runtime MAJOR mismatch: ${driverVer} vs ${runtimeVer}`);
      process.exit(2);
    }
    console.log(`${TAG} driver ${driverVer} vs WebView2 ${runtimeVer} OK`);
  } catch (err) {
    console.warn(`${TAG} could not verify versions: ${err.message}`);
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

async function waitFor(fn, timeoutMs, label, pollMs = 250) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let value;
    try { value = await fn(); } catch { value = null; }
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(label);
    await sleep(pollMs);
  }
}

/** The durable tool calls of the newest assistant message (the chat UI collapses them). */
function readLatestAssistantToolCalls() {
  if (!existsSync(DB_PATH)) return [];
  let db = null;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    const row = db.prepare('SELECT messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 1').get();
    if (!row?.messages) return [];
    const messages = JSON.parse(String(row.messages));
    const assistants = (Array.isArray(messages) ? messages : []).filter((m) => m?.role === 'assistant');
    const last = assistants[assistants.length - 1];
    return Array.isArray(last?.toolCalls)
      ? last.toolCalls.map((c) => ({ name: String(c?.name ?? ''), args: c?.args ?? {} }))
      : [];
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

/** Read the app's durable AI operation log from the ISOLATED database (WAL-safe read). */
function readOperationLogForEntity(entityId) {
  if (!entityId || !existsSync(DB_PATH)) return null;
  let db = null;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    return db.prepare(
      'SELECT id, tool_name, entity_type, entity_id, action, undo_data FROM ai_operations_log WHERE entity_id = ? ORDER BY ts DESC LIMIT 1',
    ).get(entityId) ?? null;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

/**
 * Create the isolated database with the app itself, then copy ONLY the
 * encrypted OpenRouter credential (ciphertext) from the production settings
 * row. The salt is copied as bytes so the app can decrypt in place.
 */
async function prepareIsolatedDb() {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(join(ROOT, 'webview2'), { recursive: true });
  // Ordinary `GUNNARS_DATA_DIR` isolation (NOT the acceptance feature): the app
  // derives its salt from this root, so the production salt is copied in before
  // the first launch and the copied ciphertext decrypts.
  copyFileSync(PROD_SALT, join(ROOT, '.encryption_salt'));

  let seed = null;
  try {
    seed = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT },
      label: 'one-atlas-cloud-seed',
      mountTimeoutMs: 120000,
      // A dev-profile acceptance binary starts slower than the release build;
      // the WebDriver session handshake is not the app's readiness signal.
      sessionTimeoutMs: 180000,
    });
    // ── The FRESH-INSTALL defaults, read before anything is configured ──────
    // ONE ATLAS is cloud-first: a new settings row must select the cloud route,
    // not the local model. A user's stored choice is never rewritten later.
    const fresh = await invoke(seed.driver, 'settings_get').catch(() => null);
    report.freshDefaults = {
      aiProvider: fresh?.aiProvider ?? null,
      cloudProvider: fresh?.cloudProvider ?? null,
      openRouterModel: fresh?.openRouterModel ?? null,
    };
    check(
      'defaults',
      fresh?.aiProvider === 'openrouter' && fresh?.cloudProvider === 'openrouter',
      `fresh install is cloud-first (${fresh?.aiProvider}/${fresh?.cloudProvider})`
    );
  } finally {
    if (seed) await seed.stop().catch(() => {});
  }
  if (!existsSync(DB_PATH)) throw new Error('the isolated seed launch did not create the database — refusing to continue');

  const prod = new DatabaseSync(PROD_DB, { readOnly: true });
  let row;
  try {
    row = prod.prepare('SELECT open_router_api_key FROM settings WHERE id=1').get();
  } finally {
    prod.close();
  }
  if (!row || typeof row.open_router_api_key !== 'string' || row.open_router_api_key.length === 0) {
    throw new Error('the production settings row has no stored OpenRouter credential');
  }

  const temp = new DatabaseSync(DB_PATH);
  try {
    const cols = temp.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
    for (const col of ['gemini_api_key', 'deepseek_api_key', 'openai_api_key', 'custom_endpoint_api_key']) {
      if (cols.includes(col)) temp.prepare(`UPDATE settings SET ${col}='' WHERE id=1`).run();
    }
    temp.prepare(
      `UPDATE settings
          SET ai_provider='openrouter', cloud_provider='openrouter',
              open_router_api_key=?, open_router_model=?
        WHERE id=1`,
    ).run(row.open_router_api_key, TARGET_MODEL);
  } finally {
    temp.close();
  }
  console.log(`${TAG} isolated DB seeded; encrypted credential copied as CIPHERTEXT only`);
}

async function startSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: ROOT },
    label,
    mountTimeoutMs: 120000,
    sessionTimeoutMs: 180000,
  });
}

async function configureUi(driver) {
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 34 };
    parsed.state = parsed.state || {};
    parsed.state.aiProvider = 'openrouter';
    parsed.state.cloudProvider = 'openrouter';
    parsed.state.openRouterModel = ${JSON.stringify(TARGET_MODEL)};
    parsed.state.aiTrustLevel = 'supervised';
    parsed.state.userPresence = 'atDesk';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitFor(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
    } catch { return false; }
  }, 60000, 'app did not remount after the provider configuration');
  const settings = await invoke(driver, 'settings_get');
  report.settings = {
    aiProvider: settings?.aiProvider ?? null,
    cloudProvider: settings?.cloudProvider ?? null,
    openRouterModel: settings?.openRouterModel ?? null,
    openRouterCredentialUsable:
      typeof settings?.openRouterApiKey === 'string'
      && settings.openRouterApiKey.length > 0
      && !settings.openRouterApiKey.startsWith('__DECRYPTION_FAILED__:')
      && !settings.openRouterApiKey.startsWith('__ENCRYPTION_FAILED__:'),
    deepseekCredentialConfigured: !!settings?.deepseekApiKey,
  };
  check('identity', settings?.cloudProvider === 'openrouter', 'cloud provider is OpenRouter (configured connection)');
  check('identity', settings?.openRouterModel === TARGET_MODEL, `model id is ${TARGET_MODEL}`);
  check('identity', report.settings.openRouterCredentialUsable, 'the configured credential decrypted in place (value never read)');
  check('identity', report.settings.deepseekCredentialConfigured === false, 'other provider credentials are empty in the isolated DB');
}

async function navigateTo(hash, readySelector, label) {
  const driver = currentDriver;
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await driver.wait(until.elementLocated(By.css(readySelector)), 30000, label);
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    30000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(700);
  }
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 20000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}

async function allowConsent(driver, timeoutMs = 30000) {
  try {
    await driver.wait(until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')), timeoutMs, 'no consent prompt');
  } catch {
    return null;
  }
  const bar = await driver.findElement(By.css('[data-testid="cloud-consent-bar"]'));
  const id = await bar.getAttribute('data-cloud-consent-id');
  const meta = {
    id,
    trigger: await bar.getAttribute('data-cloud-consent-trigger'),
    provider: await bar.getAttribute('data-cloud-consent-provider'),
    model: await bar.getAttribute('data-cloud-consent-model'),
    project: await bar.getAttribute('data-cloud-consent-project'),
    scope: await bar.getAttribute('data-cloud-consent-scope'),
    fallbacks: await bar.getAttribute('data-cloud-consent-fallbacks'),
  };
  await (await driver.findElement(By.css('[data-testid="cloud-consent-allow-request"]'))).click();
  await sleep(250);
  return meta;
}

/** Click every DISTINCT consent prompt that appears while a turn runs to completion. */
async function allowConsentOnceMore(driver, seenIds) {
  const bars = await driver.findElements(By.css('[data-testid="cloud-consent-bar"]'));
  if (!bars.length) return null;
  const bar = bars[0];
  const id = await bar.getAttribute('data-cloud-consent-id');
  if (!id || seenIds.has(id)) return null;
  seenIds.add(id);
  const meta = {
    id,
    trigger: await bar.getAttribute('data-cloud-consent-trigger'),
    provider: await bar.getAttribute('data-cloud-consent-provider'),
    model: await bar.getAttribute('data-cloud-consent-model'),
    project: await bar.getAttribute('data-cloud-consent-project'),
    scope: await bar.getAttribute('data-cloud-consent-scope'),
    fallbacks: await bar.getAttribute('data-cloud-consent-fallbacks'),
  };
  const button = await bar.findElement(By.css('[data-testid="cloud-consent-allow-request"]'));
  await driver.executeScript('arguments[0].click()', button);
  await sleep(250);
  return meta;
}

async function sendTurn(driver, text, { timeoutMs = 300000 } = {}) {
  const started = Date.now();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 20000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 20000, message: 'chat did not start' });
  await sleep(700);

  // A turn may need MORE than one grant: the primary cloud call, then a
  // follow-up continuation after tool results. Each prompt is bound to its own
  // content, so every distinct prompt is answered by the operator here.
  const seenConsent = new Set();
  const consents = [];
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const pending = await allowConsentOnceMore(driver, seenConsent);
    if (pending) {
      consents.push(pending);
      console.log(`${TAG} consent ${pending.trigger} · ${pending.provider}/${pending.model}`);
      continue;
    }
    const disabled = await ta.getAttribute('disabled');
    if (disabled === null) {
      // One last check: the bar can arrive in the same frame the input clears.
      const late = await allowConsentOnceMore(driver, seenConsent);
      if (late) { consents.push(late); continue; }
      break;
    }
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(350);
  }
  await sleep(900);

  const answer = await driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
  const turnText = await driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
  const elapsedMs = Date.now() - started;
  const toolCalls = readLatestAssistantToolCalls();
  report.turns.push({ text, consents, elapsedMs, answer, turnText, toolCalls });
  console.log(`${TAG} turn ${report.turns.length}: ${elapsedMs} ms · ${consents.length} consent prompt(s) · ${toolCalls.length} durable tool call(s)`);
  return { answer: String(answer ?? ''), turnText: String(turnText ?? ''), consent: consents[0] ?? null, consents, toolCalls, elapsedMs };
}

async function seed(driver) {
  const alpha = await invoke(driver, 'project_create', { data: { name: ALPHA, status: 'active' } });
  if (!alpha?.id) throw new Error('Alpha project was not created');

  const overdue = await invoke(driver, 'task_create', {
    data: { projectId: alpha.id, title: ALPHA_ONLY, status: 'in-progress', assignee: 'Anna Jónsdóttir', dueDate: NOW - 2 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: alpha.id, title: 'Senda teikningar til Arkís', status: 'todo', assignee: 'Jón Jónsson', dueDate: NOW + 3 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: alpha.id, title: 'Klára burðarútreikning', status: 'done', assignee: 'Anna Jónsdóttir', dueDate: NOW - 1 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: alpha.id, title: 'Yfirfara brunahólfun í kjallara', status: 'todo', assignee: 'Gunnar Einarsson', dueDate: NOW + 6 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: alpha.id, title: 'Samræma loftræsingu', status: 'blocked', assignee: 'Jón Jónsson', dueDate: NOW + 9 * DAY },
  });

  const risk = await invoke(driver, 'risk_create', {
    data: {
      projectId: alpha.id,
      title: 'Seinkun á steypu vegna veðurs',
      status: 'open',
      likelihood: 5,
      impact: 5,
      owner: 'Anna Jónsdóttir',
      dueDate: NOW + 4 * DAY,
      mitigation: 'Tryggja upphitun og varasteypu.',
    },
  });
  await invoke(driver, 'rfi_create', {
    data: {
      projectId: alpha.id,
      rfiNo: 'RFI-101',
      subject: 'Burðarvirki við kjallaraop',
      status: 'submitted',
      priority: 'high',
      assignedTo: 'Arkís',
      dateRaised: NOW - 5 * DAY,
      responseDue: NOW - 1 * DAY,
    },
  });
  await invoke(driver, 'deliverable_create', {
    data: { projectId: alpha.id, code: 'BR-01', title: 'Hönnun burðarvirkis', status: 'in_progress', plannedDue: NOW + 7 * DAY, phase: 'Hönnun' },
  });

  const meeting = await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId: alpha.id,
      title: 'Alpha Cloud hönnunarfundur',
      summary: 'Synthetic meeting for cloud-agent acceptance.',
      data: {
        meetingTitle: 'Alpha Cloud hönnunarfundur',
        meetingNo: 'AC-01',
        date: '2026-10-28',
        location: 'Fundarherbergi 1',
        language: 'is',
        items: [
          { id: 'ac-itm-1', itemNo: '1', topic: 'Steypa', content: 'Anna fylgir eftir steypu í kjallara.', actionBy: 'Anna Jónsdóttir', dateRequired: '2026-11-05' },
          { id: 'ac-itm-2', itemNo: '2', topic: 'Teikningar', content: 'Jón sendir teikningar til Arkís.', actionBy: 'Jón Jónsson', dateRequired: '2026-11-08' },
        ],
        attendees: ['Anna Jónsdóttir', 'Jón Jónsson'],
      },
    },
  });

  const commitment = await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: alpha.id,
      kind: 'followup',
      title: 'Alpha Cloud — fylgja eftir steypu',
      detail: '',
      fireAt: NOW + 2 * DAY,
      conditionType: 'task_open',
      conditionTargetId: overdue?.id ?? '',
      action: 'notify',
      commitmentKind: 'deferred',
      triggerKind: 'schedule',
    },
  });

  const bravo = await invoke(driver, 'project_create', { data: { name: BRAVO, status: 'active' } });
  if (!bravo?.id) throw new Error('Bravo project was not created');
  await invoke(driver, 'task_create', {
    data: { projectId: bravo.id, title: BRAVO_ONLY, status: 'todo', assignee: 'Bravo Owner', dueDate: NOW - 2 * DAY },
  });
  await invoke(driver, 'risk_create', {
    data: { projectId: bravo.id, title: `${BRAVO_ONLY} — áhætta`, status: 'open', likelihood: 4, impact: 4, owner: 'Bravo Owner' },
  });

  report.seeded = {
    alphaId: alpha.id,
    bravoId: bravo.id,
    overdueTaskId: overdue?.id ?? null,
    riskId: risk?.id ?? null,
    meetingId: meeting?.id ?? null,
    commitmentId: commitment?.id ?? null,
    alphaTasks: 5,
  };
  check('fixture', !!alpha.id && !!bravo.id, 'two synthetic projects created');
  check('fixture', !!risk?.id && !!meeting?.id && !!commitment?.id, 'synthetic risk, meeting and commitment created');
}

async function settingsTestModel(driver) {
  await driver.executeScript("window.location.hash = '#/settings';");
  await driver.wait(async () => (await driver.executeScript("return document.body.innerText.includes('Test Model') || document.body.innerText.includes('Prófa') || document.body.innerText.includes('Prófa módel');")), 30000, 'Settings did not render');
  await sleep(2500); // the mount-time plain probe, if any

  const bodyBefore = await driver.executeScript('return document.body.innerText;');
  check('settings', /DeepSeek V4\.1 Flash/i.test(bodyBefore), 'Settings shows the selected DeepSeek V4.1 Flash model');
  check('settings', bodyBefore.includes(TARGET_MODEL), 'Settings shows the pinned model id');

  const buttons = await driver.findElements(By.xpath("//button[contains(., 'Test Model') or contains(., 'Prófa módel') or contains(., 'Prófa')]"));
  if (!buttons.length) {
    check('settings', false, 'the Test Model button was not found');
    return;
  }
  await driver.executeScript('arguments[0].click()', buttons[0]);
  let verdict = '';
  try {
    await waitFor(async () => {
      const text = await driver.executeScript('return document.body.innerText;');
      if (/tool calling verified|verkfæraköll staðfest/i.test(text)) { verdict = 'tool-calling-verified'; return true; }
      if (/tool calling NOT verified|verkfæraköll ekki staðfest/i.test(text)) { verdict = 'tool-calling-not-verified'; return true; }
      if (/Not responding|Ekki svarar/i.test(text)) { verdict = 'not-responding'; return true; }
      return false;
    }, 120000, 'Test Model produced no terminal state');
  } catch (e) {
    verdict = `timeout: ${e.message}`;
  }
  check('settings', verdict === 'tool-calling-verified', `Test Model verdict: ${verdict}`);
  report.settingsTestModel = verdict;
}

async function main() {
  preflight();
  let session = null;
  try {
    await prepareIsolatedDb();
    session = await startSession('one-atlas-cloud-1');
    let driver = session.driver;
    currentDriver = driver;

    const root = await invoke(driver, 'data_root_status');
    check('isolation', String(root?.root ?? '').toLowerCase().includes(ROOT.toLowerCase()), JSON.stringify(root));
    await configureUi(driver);
    await seed(driver);

    if (!SKIP_SETTINGS) await settingsTestModel(driver);

    await driver.executeScript(`window.location.hash = '#/projects/${report.seeded.alphaId}';`);
    await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(ALPHA)})]`)), 30000, 'Alpha page did not render');
    await openAtlas(driver);

    // ── A. Icelandic understanding + project grounding (real model) ─────────
    {
      const t = await sendTurn(driver, 'Hvaða opna áhættu er skráð í Alpha Cloud og hver á að fylgja henni eftir?');
      check('A_understanding', /list_risk/i.test(t.turnText), 'the model selected a risk read tool');
      check('A_understanding', /Seinkun|veður/i.test(t.answer), 'the answer names the recorded risk');
      check('A_understanding', /Anna/i.test(t.answer), 'the answer names the recorded owner');
      check('A_understanding', !/BRAVO ONLY/i.test(t.answer + t.turnText), 'no Bravo data in the Alpha answer');
      check('A_understanding', t.consent?.project === report.seeded.alphaId, 'cloud consent was bound to the Alpha project');
      check('A_understanding', t.consent?.model === TARGET_MODEL, 'cloud consent named the pinned model');
    }

    // ── B. Multi-tool reasoning (real model) ───────────────────────────────
    {
      const t = await sendTurn(driver, 'Berðu saman verkefnin í Alpha Cloud við skráðar skuldbindingar og skilaðu stuttri aðgerðaáætlun fyrir næstu viku.');
      const names = t.toolCalls.map((c) => c.name).filter(Boolean);
      const distinct = [...new Set(names)];
      // The chat UI collapses a run of calls to "Action: list_risks +8", so the
      // DURABLE assistant message is the authority on how many tools ran.
      const uiBonus = Number((t.turnText.match(/\+(\d+)/) || [])[1] || 0);
      const totalCalls = Math.max(names.length, 1 + uiBonus);
      check('B_multi_tool', distinct.length >= 2 || totalCalls >= 2, `the turn used ${totalCalls} tool call(s), distinct: ${distinct.join(', ') || '(collapsed in UI)'}`);
      check('B_multi_tool', /steyp|Anna|teikning/i.test(t.answer), 'the answer synthesises the recorded work, not a generic reply');
      check('B_multi_tool', !/BRAVO ONLY/i.test(t.answer + t.turnText), 'no Bravo data in the Alpha synthesis');
    }

    // ── C. One supported write (real model → real executor) ────────────────
    {
      const before = await invoke(driver, 'task_list', { projectId: report.seeded.alphaId });
      const t = await sendTurn(driver, 'Búðu til verkþátt í Alpha Cloud sem heitir "Steypa í kjallara 2", ábyrgð Anna Jónsdóttir, skiladagur 15.11.2026.');
      const after = await invoke(driver, 'task_list', { projectId: report.seeded.alphaId });
      const created = (after || []).filter((x) => !(before || []).some((b) => b.id === x.id));
      const createCall = t.toolCalls.find((c) => c.name === 'create_task');
      check('C_write', /create_task/i.test(t.turnText), 'the model selected create_task');
      check('C_write', created.length === 1, `exactly one task row was created (got ${created.length})`);
      const row = created[0];
      check('C_write', /Steypa í kjallara 2/i.test(String(row?.title ?? '')), `the created title is correct (${row?.title})`);
      check('C_write', String(row?.assignee ?? '').includes('Anna'), `the assignee is correct (${row?.assignee}; model args: ${JSON.stringify(createCall?.args ?? null)})`);
      check('C_write', new Date(Number(row?.dueDate ?? 0)).toISOString().startsWith('2026-11-15'), `the due date is correct (${row?.dueDate}; model args: ${JSON.stringify(createCall?.args ?? null)})`);
      check('C_write', row?.projectId === report.seeded.alphaId, 'the row belongs to Alpha, not another project');
      check('C_write', !JSON.stringify(after).includes('BRAVO ONLY'), 'no Bravo row was created');
      report.write = {
        taskId: row?.id ?? null,
        title: row?.title ?? null,
        assignee: row?.assignee ?? null,
        dueDate: row?.dueDate ?? null,
        modelArgs: createCall?.args ?? null,
        toolText: t.turnText.slice(0, 1200),
      };

      const opRow = readOperationLogForEntity(row?.id);
      check('C_write', !!opRow, 'the write is recorded in the durable AI operation log');
      if (opRow) {
        const parsed = (() => { try { return JSON.parse(opRow.undo_data || '{}'); } catch { return {}; } })();
        check('C_write', parsed?.undoAction === 'delete' || parsed?.undoAction === 'update', `the operation log carries an undo recipe (${parsed?.undoAction})`);
        report.write.operationLogId = opRow.id;
      }
    }

    // ── D. Project identity + continuity across a switch and restart ───────
    {
      const alphaHistoryBefore = await invoke(driver, 'conversation_list').catch(() => []);
      await driver.executeScript(`window.location.hash = '#/projects/${report.seeded.bravoId}';`);
      await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(BRAVO)})]`)), 30000, 'Bravo page did not render');
      await openAtlas(driver);
      const bt = await sendTurn(driver, 'Hvað er í gangi í þessu verkefni?');
      check('D_identity', !/ALPHA ONLY|Steypa í kjallara|Seinkun á steypu/i.test(bt.answer + bt.turnText), 'the Bravo conversation discloses no Alpha record');
      check('D_identity', bt.consent?.project === report.seeded.bravoId, 'consent was bound to Bravo');

      await driver.executeScript(`window.location.hash = '#/projects/${report.seeded.alphaId}';`);
      await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(ALPHA)})]`)), 30000, 'Alpha page did not return');
      await openAtlas(driver);
      const at = await sendTurn(driver, 'Hvað var niðurstaðan varðandi steypuna sem við ræddum áðan?');
      check('D_continuity', /Steypa í kjallara 2|steypu/i.test(at.answer), 'the returned Alpha conversation recalls the earlier work');

      const convBefore = await invoke(driver, 'conversation_list').catch(() => []);
      report.conversationsBeforeRestart = (convBefore || []).map((c) => ({ id: c?.id, messageCount: c?.messageCount ?? c?.messages?.length ?? null }));

      await session.stop();
      session = await startSession('one-atlas-cloud-2');
      driver = session.driver;
      currentDriver = driver;
      await waitFor(async () => {
        try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); } catch { return false; }
      }, 60000, 'app did not remount after restart');

      const settings = await invoke(driver, 'settings_get');
      check('D_restart', settings?.cloudProvider === 'openrouter', 'the cloud provider survived the restart');
      check('D_restart', settings?.openRouterModel === TARGET_MODEL, 'the pinned model survived the restart');

      const convAfter = await invoke(driver, 'conversation_list').catch(() => []);
      const beforeIds = new Set((convBefore || []).map((c) => c?.id));
      const afterIds = new Set((convAfter || []).map((c) => c?.id));
      check('D_restart', beforeIds.size === afterIds.size && [...beforeIds].every((id) => afterIds.has(id)), 'conversation identities are unchanged by the restart');

      const alphaConv = (convAfter || []).find((c) => String(c?.projectId ?? '') === report.seeded.alphaId);
      if (alphaConv?.id) {
        const loaded = await invoke(driver, 'conversation_load', { id: alphaConv.id }).catch(() => null);
        const messages = loaded?.messages ?? (loaded?.body ? (() => { try { return JSON.parse(loaded.body)?.messages ?? []; } catch { return []; } })() : []);
        const userText = (messages || []).filter((m) => m?.role === 'user').map((m) => String(m.content ?? '')).join('\n');
        check('D_restart', /Steypa í kjallara 2|aðgerðaáætlun/i.test(userText), 'durable Alpha messages are present after the restart');
        const ids = (messages || []).map((m) => m?.messageId ?? m?.id).filter(Boolean);
        check('D_restart', ids.length > 0 && ids.length === new Set(ids).size, `durable message identities are present and unique (${ids.length} ids)`);

        // ── Model attribution survives the restart ────────────────────────
        // A cloud turn must be attributed to the model that answered. The live
        // defect wrote `qwen3.5:4b` (the configured LOCAL model) onto DeepSeek
        // turns; the AI ledger and the consent audit disagreed with the message.
        const metaOf = (m) => {
          const raw = m?.metadata;
          if (raw && typeof raw === 'object') return raw;
          if (typeof raw === 'string') {
            try { return JSON.parse(raw); } catch { return null; }
          }
          return null;
        };
        const attributed = (messages || [])
          .filter((m) => m?.role === 'assistant')
          .map((m) => ({ content: String(m?.content ?? ''), meta: metaOf(m) }))
          .filter((x) => x.meta);
        check('D_restart', attributed.length > 0, `durable assistant metadata is present (${attributed.length})`);
        const cloudAttributed = attributed.filter((x) => x.meta.route === 'cloud');
        check('D_restart', cloudAttributed.length > 0, `cloud turns carry a cloud route (${cloudAttributed.length})`);
        check(
          'D_restart',
          cloudAttributed.every((x) => x.meta.provider !== 'local' && String(x.meta.model) !== 'qwen3.5:4b'),
          `no cloud turn is attributed to the local model (${[...new Set(cloudAttributed.map((x) => x.meta.model))].join(', ')})`
        );
        check(
          'D_restart',
          cloudAttributed.some((x) => String(x.meta.model) === TARGET_MODEL || String(x.meta.reportedModel ?? '').includes('deepseek')),
          'a cloud turn names the configured DeepSeek model'
        );
        const writeMeta = attributed.find((x) => /Steypa í kjallara 2/i.test(x.content));
        check(
          'D_restart',
          !!writeMeta && String(writeMeta.meta.provider) === 'openrouter' && String(writeMeta.meta.model) === TARGET_MODEL,
          `the task-write turn is attributed to OpenRouter/${TARGET_MODEL} (${writeMeta ? JSON.stringify(writeMeta.meta) : 'no metadata'})`
        );
        report.attribution = attributed.map((x) => ({ content: x.content.slice(0, 80), meta: x.meta }));
        report.restartConversation = { conversationId: alphaConv.id, messages: messages.length };
      } else {
        check('D_restart', false, 'the Alpha conversation could not be located after restart');
      }
    }

    // ── E. Work Product authoring (best effort, real model) ────────────────
    if (!SKIP_ARTIFACT) {
      await driver.executeScript(`window.location.hash = '#/projects/${report.seeded.alphaId}';`);
      await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(ALPHA)})]`)), 30000, 'Alpha page did not render');
      await openAtlas(driver);
      const t = await sendTurn(driver, 'Búðu til vinnuskjal í Alpha Cloud sem heitir "Framvinda steypu" með tveimur köflum: "Staða" og "Næstu skref". Notaðu það sem er skráð í verkefninu.');
      // The chat UI collapses/omits the follow-up tool call; the durable tool
      // record is the authority on what actually ran.
      check(
        'E_artifact',
        (t.toolCalls || []).some((c) => /^create_artifact$/.test(String(c?.name ?? ''))) ||
          /create_artifact/i.test(t.turnText),
        'the model selected create_artifact'
      );
      const artifacts = await invoke(driver, 'artifact_list', { projectId: report.seeded.alphaId }).catch(() => null);
      const made = (artifacts || []).find((a) => /Framvinda steypu/i.test(String(a?.title ?? '')));
      check('E_artifact', !!made, 'the Work Product exists in the project');
      if (made?.id) {
        const full = await invoke(driver, 'artifact_get', { id: made.id }).catch(() => null);
        const text = JSON.stringify(full?.currentRevision?.blocks ?? full?.revision?.blocks ?? full ?? '');
        check('E_artifact', /Staða/i.test(text) && /Næstu skref/i.test(text), 'the Work Product carries the requested sections');
        report.artifact = { id: made.id, title: made.title };
      }
    }

    // ── Provider ledger summary ────────────────────────────────────────────
    const perf = await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => []);
    const rows = (perf || []).filter((r) => String(r.provider) === 'openrouter');
    const streamRows = rows.filter((r) => String(r.request_type) === 'stream_chat');
    const otherRows = rows.filter((r) => String(r.model_name) !== TARGET_MODEL);
    report.modelRequests = {
      total: rows.length,
      modelNames: [...new Set(rows.map((r) => String(r.model_name)))],
      successful: rows.filter((r) => r.success).length,
      failed: rows.filter((r) => !r.success).length,
      inputTokens: rows.reduce((s, r) => s + Number(r.input_tokens ?? 0), 0),
      outputTokens: rows.reduce((s, r) => s + Number(r.output_tokens ?? 0), 0),
      estimatedCostUsd: rows.reduce((s, r) => s + Number(r.estimated_cost ?? 0), 0),
      nonTargetRows: otherRows.map((r) => ({ model: r.model_name, requestType: r.request_type })),
      rows: rows.map((r) => ({
        provider: r.provider, model: r.model_name, requestType: r.request_type,
        success: r.success, totalMs: r.total_response_time_ms,
        inputTokens: r.input_tokens, outputTokens: r.output_tokens, cost: r.estimated_cost,
      })),
    };
    check('ledger', streamRows.length > 0, 'the app recorded real OpenRouter streamed turns');
    check('ledger', streamRows.every((r) => String(r.model_name) === TARGET_MODEL), `every streamed Atlas turn used the pinned model (${[...new Set(streamRows.map((r) => r.model_name))].join(', ')})`);
    check('ledger', streamRows.every((r) => r.success), 'every streamed Atlas turn completed successfully');
    if (otherRows.length) {
      console.log(`${TAG} note: ${otherRows.length} non-target request(s) recorded (health probe / boot default): ${JSON.stringify(report.modelRequests.nonTargetRows)}`);
    }

    const projects = await invoke(driver, 'project_list');
    check('isolation', (projects || []).every((p) => [ALPHA, BRAVO].includes(p.name)), 'the isolated database contains only the synthetic projects');
  } catch (e) {
    check('fatal', false, String(e?.message ?? e));
    console.error(`${TAG} FATAL`, e);
    report.fatal = String(e?.stack ?? e);
  } finally {
    if (session) await session.stop().catch(() => {});
    report.assertions = assertions;
    report.failures = failures;
    report.verdict = failures.length ? 'FAIL' : 'PASS';
    report.finishedAt = new Date().toISOString();
    writeReport();
  }

  console.log(`\n${TAG} assertions: ${assertions}, failures: ${failures.length}`);
  if (failures.length) {
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`${TAG} ALL PASS`);
}

let currentDriver = null;
main().catch((err) => {
  console.error(`${TAG} FATAL`, err);
  process.exit(1);
});
