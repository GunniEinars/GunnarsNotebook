/**
 * E2E — compact native tool-result presentation (v3.79.20).
 *
 * Reproduces the reported defect and proves the fix, on the REAL built app:
 *
 *   BEFORE: asking Atlas to list a project's tasks dropped the whole listing
 *   (one line per row, each with its canonical id) straight into the assistant
 *   message body, and the only summary was a row of tool NAMES.
 *
 *   AFTER: the body is the model's synthesis; the listing is a compact,
 *   expandable summary with a correct row count, collapsed by default
 *   (`aria-expanded="false"`), keyboard-operable, and expanding it reveals the
 *   COMPLETE result — every row, every id.
 *
 * The model still receives the full structured result (asserted from the fake
 * model server's captured requests), so this is presentation only.
 *
 * Isolation (Part 4): boots with `GUNNARS_DATA_DIR=<temp root>` +
 * `WEBVIEW2_USER_DATA_FOLDER`, and the production root is never referenced.
 *
 * Run: node .e2e-tauri/tool-result-compact.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const FAKE_PORT = 18082;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const TASK_COUNT = 24;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[tool-result] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[tool-result] Driver/runtime mismatch: msedgedriver ${driverVer} vs WebView2 ${runtimeVer}.`);
      process.exit(2);
    }
    console.log(`[tool-result] driver ${driverVer} vs WebView2 runtime ${runtimeVer} \u2713`);
  } catch (err) {
    console.warn(`[tool-result] could not verify driver/runtime versions: ${err.message}`);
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

async function fakeQueue(...responses) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses: [...responses, 'Done.'] }),
  });
}
async function fakeReset() { await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' }); }
async function fakeRequests() { return (await (await fetch(`${FAKE_BASE}/__test__/requests`)).json()).requests || []; }

async function applyLocalProvider(driver) {
  await invoke(driver, 'settings_update', {
    data: { aiProvider: 'ollama', autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
    parsed.state.aiProvider = 'ollama';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'remount after local provider switch');
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
}

async function sendChatMessage(driver, text, { timeoutMs = 45000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 5000, message: 'chat did not start' });
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    15000, `ProjectDetail did not render for "${projectName}"`,
  );
}

/** Text of the LAST assistant bubble (the turn under test). */
async function lastAssistantText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  if (nodes.length === 0) return '';
  return await nodes[nodes.length - 1].getText();
}

const toggleSel = '[data-testid="tool-call-summary-toggle"]';
const detailsSel = '[data-testid="tool-call-summary-details"]';
const countSel = '[data-testid="tool-call-summary-count"]';

async function main() {
  preflight();
  const dataRoot = join(os.tmpdir(), `gn_toolresult_${process.pid}_${Date.now()}`);
  mkdirSync(dataRoot, { recursive: true });

  console.log('[tool-result] starting fake model server ...');
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(500);

  let session;
  let passed = 0;
  try {
    session = await openTauriSession({
      appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: dataRoot,
        WEBVIEW2_USER_DATA_FOLDER: join(dataRoot, 'webview2'),
        GNN_LLAMA_BASE_URL: FAKE_BASE,
      },
      label: 'tool-result', mountTimeoutMs: 60000,
    });
    const driver = session.driver;
    await driver.wait(async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'UI did not mount');

    // Part 4 — the app must be on the isolated root, never production.
    const rootStatus = await invoke(driver, 'data_root_status', {}).catch(() => null);
    check('production isolation: data_root_status.isolated', rootStatus?.isolated === true, JSON.stringify(rootStatus));

    await applyLocalProvider(driver);

    const project = await invoke(driver, 'project_create', { data: { name: 'Tool Result Compact', status: 'active' } });
    const createdIds = [];
    for (let i = 0; i < TASK_COUNT; i++) {
      const t = await invoke(driver, 'task_create', {
        data: { title: `Verkþáttur ${String(i + 1).padStart(2, '0')}`, projectId: project.id, status: 'todo' },
      });
      createdIds.push(t.id);
    }
    const lastId = createdIds[createdIds.length - 1];

    await navigateToProject(driver, project.id, project.name);
    await openAtlasPanel(driver);

    // The REAL local protocol: prose and the action block in ONE response.
    await fakeReset();
    await fakeQueue(
      'Hér eru verkþættirnir.\n```action\n' + JSON.stringify({ name: 'list_tasks', args: {} }) + '\n```',
      'Þetta er listinn; allir verkþættir eru skráðir.',
    );
    await sendChatMessage(driver, 'Listaðu verkþættina í þessu verkefni.');

    // ── 1B — the model received the COMPLETE structured result ──────────────
    const reqs = await fakeRequests();
    const modelSawLastId = reqs.some((r) => JSON.stringify(r.body?.messages ?? []).includes(lastId));
    check('model received the full structured result (last row id present)', modelSawLastId, `calls=${reqs.length}`);

    // ── Default state: compact body, collapsed summary ─────────────────────
    const bodyText = await lastAssistantText(driver);
    check('assistant body does NOT contain the raw rows (no "(ID:")', !bodyText.includes('(ID:'), `body="${bodyText.slice(0, 120)}"`);

    const toggle = await driver.findElement(By.css(toggleSel));
    check('compact tool summary is visible', await toggle.isDisplayed());
    check('collapsed by default (aria-expanded=false)', (await toggle.getAttribute('aria-expanded')) === 'false');
    const detailsBefore = await driver.findElements(By.css(detailsSel));
    check('details are not in the DOM while collapsed', detailsBefore.length === 0);

    const countEl = await driver.findElements(By.css(countSel));
    const countText = countEl.length ? await countEl[0].getText() : '';
    check('row count is correct', /24/.test(countText), `count="${countText}"`);

    // ── Expand: complete result is revealed ────────────────────────────────
    await toggle.click();
    await driver.wait(async () => (await driver.findElement(By.css(toggleSel)).getAttribute('aria-expanded')) === 'true', 5000, 'did not expand');
    check('aria-expanded updates to true on expand', true);
    const detailText = await (await driver.findElement(By.css(detailsSel))).getText();
    const revealedAll = createdIds.every((id) => detailText.includes(id));
    check('expanding reveals the COMPLETE result (every row id)', revealedAll, `len=${detailText.length}`);
    check('expanded result carries the last canonical id', detailText.includes(lastId));

    // ── Collapse again ─────────────────────────────────────────────────────
    await (await driver.findElement(By.css(toggleSel))).click();
    await driver.wait(async () => (await driver.findElement(By.css(toggleSel)).getAttribute('aria-expanded')) === 'false', 5000, 'did not collapse');
    const detailsAfter = await driver.findElements(By.css(detailsSel));
    check('collapsing hides the detailed rows again', detailsAfter.length === 0);

    // ── Keyboard accessibility ─────────────────────────────────────────────
    const kbToggle = await driver.findElement(By.css(toggleSel));
    await driver.executeScript('arguments[0].focus();', kbToggle);
    await kbToggle.sendKeys(Key.ENTER);
    await sleep(200);
    const kbExpanded = (await driver.findElement(By.css(toggleSel)).getAttribute('aria-expanded')) === 'true';
    check('expand control is keyboard-accessible (Enter toggles it)', kbExpanded);

    // No production path was referenced by this run.
    const norm = (p) => String(p || '').replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase();
    check('data root is the isolated temp root', norm(rootStatus?.root) === norm(dataRoot), `root=${rootStatus?.root}`);
  } catch (e) {
    check('tool-result harness completed', false, String((e && e.stack) || e));
  } finally {
    try { if (session) await session.stop({ cleanupTimeoutMs: 30000 }); } catch { /* best effort */ }
    try { fake.kill(); } catch { /* best effort */ }
  }

  const failed = results.filter((r) => !r.ok);
  passed = results.length - failed.length;
  console.log(`\n[tool-result] ${passed}/${results.length} checks passed`);
  if (failed.length) {
    console.error(`[tool-result] FAILED: ${failed.map((f) => f.name).join('; ')}`);
    process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
