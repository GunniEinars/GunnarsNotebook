/**
 * v3.79.30 FINAL ACCEPTANCE — A. REAL MODEL TOOL SELECTION.
 *
 * One bounded, synthetic, isolated Atlas conversation against the configured
 * DeepSeek provider. NOTHING is scripted: the model chooses the tool and the
 * arguments. The harness only supplies a synthetic project, one coordination
 * gate and one meeting-minutes record, then inspects:
 *
 *   - the tool name and arguments the turn actually ran (`ToolCallSummary`);
 *   - the persisted state read back through IPC.
 *
 * The three capabilities under acceptance:
 *   update_meeting_minutes, list_coordination_readiness,
 *   upsert_coordination_readiness.
 *
 * Provider identity:
 *   default            DeepSeek Direct (`deepseek-flash`, DeepSeek-V4.1-Flash)
 *   --openrouter-1017  the configured OpenRouter credential with the pinned
 *                      `deepseek/deepseek-v4.1-flash-1017` model.
 *
 * --openrouter-1017 uses a FRESH synthetic database. The production settings row
 * is read ONLY for the already-encrypted OpenRouter credential; the credential
 * is copied as ciphertext into the fresh DB, and the app itself decrypts it in
 * place with the machine's production salt. The harness never reads, copies,
 * inspects or hashes `.encryption_salt`, never touches the production database
 * after the read, and never prints the credential.
 *
 * Run (Direct):      DEEPSEEK_API_KEY=... node .e2e-tauri/atlas-master-live-tools.mjs
 * Run (configured):  node .e2e-tauri/atlas-master-live-tools.mjs --openrouter-1017
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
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
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_atlas_live_tools_${process.pid}`);
const KEY = process.env.DEEPSEEK_API_KEY;

const OPENROUTER_MODE = process.argv.includes('--openrouter-1017');
const TARGET_OPENROUTER_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
const PROD_DB = join(process.env.APPDATA, 'com.gunnar.notebook', 'database', 'gunnars.db');
// The HISTORICAL production salt root. The app reads its own salt from here in
// isolated mode; this harness never opens or copies that file.
const PROD_SALT_ROOT = join(process.env.APPDATA, 'gunnars-notebook');
const ISOLATED_DB = join(ROOT, 'gunnars.db');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertions = 0;
const failures = [];
function check(scenario, condition, message) {
  assertions += 1;
  if (condition) {
    console.log(`[atlas-live-tools]   PASS ${scenario}: ${message}`);
  } else {
    failures.push(`[${scenario}] ${message}`);
    console.error(`[atlas-live-tools]   FAIL ${scenario}: ${message}`);
  }
}

function preflight() {
  const missing = [];
  if (!OPENROUTER_MODE && !KEY) missing.push('DEEPSEEK_API_KEY is not set');
  if (OPENROUTER_MODE && !existsSync(PROD_DB)) missing.push(`production settings DB: ${PROD_DB}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[atlas-live-tools] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[atlas-live-tools] driver/runtime MAJOR mismatch: ${driverVer} vs ${runtimeVer}`);
      process.exit(2);
    }
    console.log(`[atlas-live-tools] driver ${driverVer} vs WebView2 ${runtimeVer} OK`);
  } catch (err) {
    console.warn(`[atlas-live-tools] could not verify versions: ${err.message}`);
  }
}

async function invoke(driver, cmd, args) {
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

async function configureDeepSeek(driver) {
  // The durable home for the key is the encrypted settings column, written
  // through the app's own command into THIS isolated database.
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter', // "use a cloud backend"; the provider is cloudProvider
      cloudProvider: 'deepseek',
      deepseekModel: 'deepseek-flash',
      deepseekApiKey: KEY,
    },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state = parsed.state || {};
    parsed.state.aiProvider = 'openrouter';
    parsed.state.cloudProvider = 'deepseek';
    parsed.state.deepseekModel = 'deepseek-flash';
    parsed.state.aiTrustLevel = 'supervised';
    parsed.state.userPresence = 'atDesk';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
    } catch { return false; }
  }, 60000, 'app did not remount after the provider switch');

  const settings = await invoke(driver, 'settings_get');
  check('provider', settings?.cloudProvider === 'deepseek', 'cloud provider is DeepSeek Direct');
  check('provider', settings?.deepseekModel === 'deepseek-flash', 'model id is deepseek-flash (DeepSeek V4.1 Flash)');
  check('provider', !!settings?.deepseekApiKey, 'the configured DeepSeek credential is present in the isolated DB');
  return settings;
}

async function prepareOpenRouterDb() {
  console.log('[atlas-live-tools] seeding a fresh synthetic DB (schema v42) ...');
  let seed = null;
  try {
    seed = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: PROD_SALT_ROOT, GUNNARS_DB_PATH: ISOLATED_DB },
      label: 'atlas-live-tools-schema',
      mountTimeoutMs: 120000,
    });
  } finally {
    if (seed) await seed.stop().catch(() => {});
  }
  if (!existsSync(ISOLATED_DB)) {
    throw new Error('the isolated seed launch did not create GUNNARS_DB_PATH — refusing to touch the production database');
  }

  const prod = new DatabaseSync(PROD_DB, { readOnly: true });
  const prodRow = prod.prepare(
    'SELECT open_router_api_key, open_router_model FROM settings WHERE id=1',
  ).get();
  prod.close();
  if (!prodRow || typeof prodRow.open_router_api_key !== 'string' || prodRow.open_router_api_key.length === 0) {
    throw new Error('the production settings row has no stored OpenRouter credential');
  }

  const temp = new DatabaseSync(ISOLATED_DB);
  const cols = temp.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
  for (const col of ['gemini_api_key', 'deepseek_api_key', 'openai_api_key', 'custom_endpoint_api_key', 'open_router_api_key']) {
    if (col !== 'open_router_api_key' && cols.includes(col)) {
      temp.prepare(`UPDATE settings SET ${col}='' WHERE id=1`).run();
    }
  }
  temp.prepare(
    `UPDATE settings
        SET ai_provider='openrouter', cloud_provider='openrouter',
            open_router_api_key=?, open_router_model=?
      WHERE id=1`,
  ).run(prodRow.open_router_api_key, TARGET_OPENROUTER_MODEL);
  temp.close();
  console.log('[atlas-live-tools] fresh DB now carries the configured OpenRouter credential as CIPHERTEXT only '
    + '(the app decrypts it in place; no salt file was read, copied or hashed by this harness)');
}

async function configureOpenRouter(driver) {
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state = parsed.state || {};
    parsed.state.aiProvider = 'openrouter';
    parsed.state.cloudProvider = 'openrouter';
    parsed.state.openRouterModel = ${JSON.stringify(TARGET_OPENROUTER_MODEL)};
    parsed.state.aiTrustLevel = 'supervised';
    parsed.state.userPresence = 'atDesk';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
    } catch { return false; }
  }, 60000, 'app did not remount after the provider switch');

  const settings = await invoke(driver, 'settings_get');
  const key = settings?.openRouterApiKey;
  const usable = typeof key === 'string' && key.length > 0
    && !key.startsWith('__DECRYPTION_FAILED__:') && !key.startsWith('__ENCRYPTION_FAILED__:');
  check('provider', settings?.cloudProvider === 'openrouter', 'cloud provider is OpenRouter (configured connection)');
  check('provider', settings?.openRouterModel === TARGET_OPENROUTER_MODEL,
    `model id is ${TARGET_OPENROUTER_MODEL}`);
  check('provider', usable, 'the stored OpenRouter credential decrypted in place (no salt copy by the harness)');
  return settings;
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000, `ProjectDetail did not render for "${projectName}"`,
  );
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat textarea not found');
  await driver.wait(until.elementIsVisible(textarea), 15000, 'chat textarea not visible');
}

async function sendChatMessage(driver, text, { timeoutMs = 180000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 15000, 'chat textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 15000, message: 'chat did not start' });
  await driver.wait(async () => {
    const state = await driver.executeScript(
      "const t = document.querySelector('textarea'); return t ? { disabled: t.disabled } : null;"
    );
    return !!state && !state.disabled;
  }, timeoutMs, 'chat turn did not finish');
}

async function summaryCount(driver) {
  return (await driver.findElements(By.css('[data-testid="tool-call-summary"]'))).length;
}

async function readNewToolSummary(driver, previousCount, timeoutMs = 30000) {
  await driver.wait(async () => (await summaryCount(driver)) > previousCount, timeoutMs,
    'the turn produced no ToolCallSummary');
  const all = await driver.findElements(By.css('[data-testid="tool-call-summary"]'));
  const last = all[all.length - 1];
  const toggle = await last.findElement(By.css('[data-testid="tool-call-summary-toggle"]'));
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click();', toggle);
  }
  await sleep(200);
  const details = await last.findElement(By.css('[data-testid="tool-call-summary-details"]'));
  const text = await details.getText();
  console.log('[atlas-live-tools]   tool calls:\n' + text.split('\n').map((l) => '      ' + l).join('\n'));
  return text;
}

async function lastAssistantText(driver) {
  const turns = await driver.findElements(By.xpath(
    "//div[contains(concat(' ', normalize-space(@class), ' '), ' justify-start ') " +
    "and contains(concat(' ', normalize-space(@class), ' '), ' gap-3 ')]",
  ));
  return turns.length ? await turns[turns.length - 1].getText() : '';
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });

  let session;
  try {
    if (OPENROUTER_MODE) await prepareOpenRouterDb();

    console.log(`[atlas-live-tools] launching isolated app (${OPENROUTER_MODE ? 'OpenRouter configured connection' : 'DeepSeek Direct'}, no fake model) ...`);
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: OPENROUTER_MODE
        ? { GUNNARS_DATA_DIR: PROD_SALT_ROOT, GUNNARS_DB_PATH: ISOLATED_DB }
        : { GUNNARS_DATA_DIR: ROOT },
      label: 'atlas-live-tools',
      mountTimeoutMs: 120000,
    });
    const driver = session.driver;

    if (OPENROUTER_MODE) {
      await configureOpenRouter(driver);
    } else {
      // A fresh DB is seeded with defaults, then only this key/model is
      // installed; production settings are never consulted.
      await configureDeepSeek(driver);
    }

    const project = await invoke(driver, 'project_create', {
      data: { name: 'E2E Live Tools — synthetic', status: 'active' },
    });
    check('fixture', !!project?.id, 'synthetic project created');

    const gate = await invoke(driver, 'coordination_milestone_create', {
      data: {
        projectId: project.id,
        name: 'Verkhönnun',
        sequence: 1,
        status: 'active',
        description: 'Synthetic design gate for tool-selection acceptance.',
      },
    });
    check('fixture', !!gate?.id, 'synthetic coordination gate "Verkhönnun" created');

    const iface = await invoke(driver, 'coordination_interface_create', {
      data: {
        projectId: project.id,
        milestoneId: gate.id,
        providerLabel: 'Burður',
        consumerLabel: 'Lagnir',
        title: 'Göt og hulsur í plötum',
        status: 'not_started',
        criticality: 5,
      },
    });
    check('fixture', !!iface?.id, 'synthetic handoff names the canonical discipline "Burður"');

    const minutes = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'Hönnunarfundur',
        summary: 'Synthetic minutes for tool-selection acceptance.',
        data: {
          meetingTitle: 'Hönnunarfundur',
          meetingNo: 'E2E-01',
          date: '2026-10-20',
          location: 'Fundarherbergi 1',
          timeStart: '09:00',
          timeEnd: '10:00',
          language: 'is',
          items: [
            { id: 'itm_e2e_1', itemNo: '1', topic: 'Hönnun', content: 'Farið yfir hönnun burðarvirkis.', actionBy: 'Jón', dateRequired: '2026-10-27' },
          ],
          attendees: ['Jón Jónsson', 'Anna Arnardóttir'],
        },
      },
    });
    check('fixture', !!minutes?.id, 'synthetic meeting minutes created');

    await navigateToProject(driver, project.id, project.name);
    await openAtlasPanel(driver);

    // ── 1. Discover the gate (the model chooses list_coordination) ─────────
    {
      const before = await summaryCount(driver);
      await sendChatMessage(driver, 'Hvaða samræmingargáttir eru skráðar í verkefninu?');
      const calls = await readNewToolSummary(driver, before);
      check('discovery', /list_coordination/.test(calls), 'the model discovered the gate through list_coordination');
    }

    // ── 2. upsert_coordination_readiness ──────────────────────────────────
    {
      const before = await summaryCount(driver);
      await sendChatMessage(
        driver,
        `Skráðu viðbúnað fyrir greinina Burður: 70% á áætlun fyrir gáttina Verkhönnun (gátt id: ${gate.id}).`,
      );
      const calls = await readNewToolSummary(driver, before);
      check('upsert_readiness', /upsert_coordination_readiness/.test(calls),
        'the model invoked upsert_coordination_readiness');
      check('upsert_readiness', /Burður/.test(calls), 'the actual call names the discipline "Burður"');
      check('upsert_readiness', /70/.test(calls), 'the actual call carries percent 70');
      check('upsert_readiness', calls.includes(gate.id), 'the actual call carries the real gate id');

      const rows = await invoke(driver, 'coordination_readiness_list', { projectId: project.id });
      const row = (rows || []).find((r) => r.disciplineLabel === 'Burður' && r.milestoneId === gate.id);
      check('upsert_readiness', !!row, 'the readiness row is persisted in the real database');
      check('upsert_readiness', Number(row?.percent) === 70, `the persisted percent is 70 (got ${row?.percent})`);
      check('upsert_readiness', ['on_track', 'at_risk', 'behind'].includes(row?.status),
        `the persisted status is a real readiness value (got ${row?.status})`);
    }

    // ── 3. list_coordination_readiness ────────────────────────────────────
    {
      // A second, OLDER snapshot the model has never seen. Asking for the
      // trend therefore cannot be answered from the previous turn's tool
      // result; it requires reading the register.
      await invoke(driver, 'coordination_readiness_upsert', {
        data: {
          projectId: project.id,
          disciplineLabel: 'Burður',
          milestoneId: gate.id,
          percent: 40,
          status: 'at_risk',
          recordedDate: '2026-10-01',
        },
      });

      const before = await summaryCount(driver);
      await sendChatMessage(
        driver,
        'Hvaða viðbúnaðarskráningar eru til fyrir Verkhönnun? Sýndu allar dagsetningar og þróunina.',
      );
      const calls = await readNewToolSummary(driver, before);
      check('list_readiness', /list_coordination_readiness/.test(calls),
        'the model invoked list_coordination_readiness');
      const answer = await lastAssistantText(driver);
      check('list_readiness', /Burður/i.test(answer) && /70/.test(answer) && /40/.test(answer),
        `the answer states both persisted rows (Burður 40/70): ${answer.slice(0, 220).replace(/\n/g, ' ')}`);
    }

    // ── 4. update_meeting_minutes ─────────────────────────────────────────
    {
      const beforeMinutes = await invoke(driver, 'meeting_minutes_list', { projectId: project.id });
      const beforeRow = (beforeMinutes || []).find((m) => m.id === minutes.id);
      const beforeData = typeof beforeRow?.data === 'string' ? JSON.parse(beforeRow.data) : (beforeRow?.data || {});

      const before = await summaryCount(driver);
      await sendChatMessage(
        driver,
        'Breyttu fundargerðinni Hönnunarfundur: staðsetningin á að vera Fundarherbergi 2.',
      );
      const calls = await readNewToolSummary(driver, before);
      check('update_minutes', /update_meeting_minutes/.test(calls),
        'the model invoked update_meeting_minutes');
      check('update_minutes', /Fundarherbergi 2/.test(calls),
        'the actual call carries the requested location');

      const afterMinutes = await invoke(driver, 'meeting_minutes_list', { projectId: project.id });
      const afterRow = (afterMinutes || []).find((m) => m.id === minutes.id);
      const afterData = typeof afterRow?.data === 'string' ? JSON.parse(afterRow.data) : (afterRow?.data || {});
      check('update_minutes', afterData?.location === 'Fundarherbergi 2',
        `the persisted location is "Fundarherbergi 2" (got ${afterData?.location})`);
      check('update_minutes', afterData?.meetingTitle === beforeData?.meetingTitle,
        'the meeting title was not changed');
      check('update_minutes', JSON.stringify(afterData?.items) === JSON.stringify(beforeData?.items),
        'the agenda items are byte-identical (the patch did not replace them)');
      check('update_minutes', JSON.stringify(afterData?.attendees) === JSON.stringify(beforeData?.attendees),
        'the attendees are byte-identical');
    }

    // ── Isolation sanity ──────────────────────────────────────────────────
    if (OPENROUTER_MODE) {
      const perf = await invoke(driver, 'ai_performance_list', { hoursBack: 1 });
      const rows = (perf || []).filter(
        (r) => r.provider === 'openrouter' && r.model_name === TARGET_OPENROUTER_MODEL,
      );
      check('provider', rows.length > 0,
        `the configured OpenRouter model ${TARGET_OPENROUTER_MODEL} actually answered (${rows.length} recorded request(s))`);
      check('provider', rows.some((r) => r.success), 'at least one OpenRouter request completed successfully');
    }

    const projects = await invoke(driver, 'project_list');
    check('isolation', (projects || []).every((p) => p.name.startsWith('E2E Live Tools')),
      'the isolated database contains only synthetic fixtures');
  } finally {
    if (session) await session.stop().catch(() => {});
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\n[atlas-live-tools] assertions: ${assertions}, failures: ${failures.length}`);
  if (failures.length) {
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('[atlas-live-tools] ALL PASS');
}

main().catch((err) => {
  console.error('[atlas-live-tools] FATAL', err);
  process.exit(1);
});
