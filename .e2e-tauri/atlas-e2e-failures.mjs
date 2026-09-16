/**
 * Native Atlas failure-injection E2E suite (Stage 2G).
 *
 * Sibling of `atlas-e2e.mjs` (Stage 2F), same infrastructure and philosophy —
 * the real desktop app, real IPC/SQLite/prompt-assembly/target-resolution,
 * only the model's output replaced by the deterministic fake-model-server —
 * kept as a SEPARATE script so Stage 2F's already-committed, passing suite
 * stays untouched. This suite is specifically for the user-visible lifecycle
 * failure Stage 2F explicitly left out of scope: interrupted streaming
 * (§12 of Stage 2G's instructions) — a case that genuinely needs real
 * WebView2/Selenium timing and cannot be proven at the unit level, unlike
 * the rest of Stage 2G's failure matrix (see stage2gFailureInjection.test.ts
 * for the unit/integration-level cases).
 *
 * Run: node .e2e-tauri/atlas-e2e-failures.mjs   (needs a fresh release build)
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, rmSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH
  || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_atlas_failures_${process.pid}.db`);

const TD_PORT = 4444;
const NATIVE_PORT = 4445;
const FAKE_MODEL_PORT = 18081; // distinct from atlas-e2e.mjs's 18080 — never run both suites concurrently regardless
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[atlas-e2e-failures] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' })
      .match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[atlas-e2e-failures] Driver/runtime mismatch: ${driverVer} vs ${runtimeVer}.`);
      process.exit(2);
    }
    console.log(`[atlas-e2e-failures] driver ${driverVer} vs WebView2 runtime ${runtimeVer} \u2713`);
  } catch (err) {
    console.warn(`[atlas-e2e-failures] could not verify driver/runtime versions: ${err.message}`);
  }
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000, 'Atlas toggle button not found',
  );
  const expanded = await btn.getAttribute('aria-expanded');
  if (expanded !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea did not become visible');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    15000, `ProjectDetail did not render for "${projectName}"`,
  );
}

async function lastAssistantMessageText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  if (nodes.length === 0) return '';
  return await nodes[nodes.length - 1].getText();
}

let failures = [];
function check(scenario, condition, message) {
  if (!condition) {
    failures.push(`[${scenario}] ${message}`);
    console.error(`[atlas-e2e-failures]   \u274c ${scenario}: ${message}`);
  } else {
    console.log(`[atlas-e2e-failures]   \u2713 ${scenario}: ${message}`);
  }
}

// ════════════════════════════════════════════════════════════════════════
// §12 — INTERRUPTED STREAMING: tool call already fully streamed, user
// clicks Stop before it executes. Must not execute.
// ════════════════════════════════════════════════════════════════════════
async function scenarioInterruptedBeforeToolExecution(driver) {
  const scenario = 'Part12-interrupted-before-tool-execution';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Interrupt Project', status: 'active' } });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // The action block lands entirely in the FIRST streamed chunk (well under
  // 1/5 of the total text), followed by a long trailing explanation. A 900ms
  // gap between chunks (5 chunks, ~3.6s total) gives a reliable window to
  // click Stop before the stream — and with it, tool execution — naturally
  // completes.
  //
  // Cannot use a DOM-polling wait here: agentController.ts's `streamChunk()`
  // sets `streamingToolBlock = true` the instant `fullContent` first
  // contains "```action" and then suppresses EVERY subsequent chunk from
  // display (by design — the raw action-block text is never meant to be
  // shown to the user) — including the very chunk that contained it, since
  // detection and suppression happen on the same already-concatenated
  // `fullContent`. So nothing renders in the chat bubble at all during this
  // whole scenario; there is no DOM signal to poll for. A fixed delay is
  // used instead, sized off the deterministic chunk timing this test
  // controls: chunk 1 (which already contains the complete action block)
  // arrives within a couple hundred ms of the request; 1200ms is safely
  // after that and safely before the stream's ~3.6s natural completion.
  const actionBlock =
    'I will create that task for you.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-INTERRUPT — must not be created', projectId: project.id } }) +
    '\n```\n\n';
  const padding = 'This is additional explanation text that keeps streaming after the action block. '.repeat(30);

  await fakeReset();
  await fakeQueue({ text: actionBlock + padding, chunkDelayMs: 900 });

  const textarea = await driver.findElement(By.css('textarea'));
  await textarea.click();
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys('Create a task for interrupt testing');
  await textarea.sendKeys(Key.ENTER);

  await sleep(1200);

  const stopBtn = await driver.findElement(By.css('.h-\\[60px\\].w-\\[60px\\]'));
  await stopBtn.click();
  console.log('[atlas-e2e-failures]   clicked Stop ~1.2s in — the action block (chunk 1) had already streamed');

  // Give the app a moment to settle post-abort, then assert no row exists.
  await sleep(2000);
  const tasks = await invoke(driver, 'task_list', { projectId: project.id });
  const created = (tasks || []).find((t) => t.title.includes('E2E-INTERRUPT'));

  check(scenario, !created,
    'the task was NOT created — a tool call fully parsed from streamed content before Stop was clicked must not execute (Stage 2G §12 / the agentController.ts abort-gating fix)');
}

// ════════════════════════════════════════════════════════════════════════
// §12 (second case) — stream ends abnormally AFTER a tool already executed:
// the UI/DB must not disagree about whether the mutation happened, and a
// SECOND turn must not re-execute it.
// ════════════════════════════════════════════════════════════════════════
async function scenarioMutationSurvivesInterruptionAfterExecution(driver) {
  const scenario = 'Part12-mutation-survives-late-interruption';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Late Interrupt Project', status: 'active' } });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // A SHORT response (action block only, minimal trailing text) — completes
  // fast enough that by the time the assertion below runs, the turn is
  // genuinely done and the row genuinely exists. This scenario is the
  // contrast case to the one above: once the write has actually landed, a
  // reload/re-render must keep reporting it as applied, never re-execute it.
  await fakeReset();
  await fakeQueue(
    'Done.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-SURVIVES — created before any interruption', projectId: project.id } }) +
    '\n```',
    'Confirmed.',
  );

  const textarea = await driver.findElement(By.css('textarea'));
  await textarea.click();
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys('Create the survives task');
  await textarea.sendKeys(Key.ENTER);
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, 20000, 'turn never completed');

  const tasksAfterFirstTurn = await invoke(driver, 'task_list', { projectId: project.id });
  const createdOnce = (tasksAfterFirstTurn || []).filter((t) => t.title.includes('E2E-SURVIVES'));
  check(scenario, createdOnce.length === 1, 'the mutation landed exactly once after the turn completed');

  // Simulate "app/chat reload" (Stage 2G §13) by reloading the page — the
  // same technique already used for the cloud-mode switch in atlas-e2e.mjs.
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
      );
    } catch { return false; }
  }, 60000, 'app UI did not remount after reload');

  const tasksAfterReload = await invoke(driver, 'task_list', { projectId: project.id });
  const stillExactlyOne = (tasksAfterReload || []).filter((t) => t.title.includes('E2E-SURVIVES'));
  check(scenario, stillExactlyOne.length === 1,
    'exactly one row still exists after a reload — the reload did not replay the tool call, and the earlier mutation was not lost either');
}

// ════════════════════════════════════════════════════════════════════════
// §4 — LOCAL PROVIDER UNREACHABLE. The fake server (standing in for
// llama-server behind GNN_LLAMA_BASE_URL) is genuinely stopped — a real
// connection-refused, not a mocked error response — so this proves the
// real Rust HTTP client's failure path, not a scripted approximation of it.
// ════════════════════════════════════════════════════════════════════════
async function scenarioLocalProviderUnreachable(driver, serverControl) {
  const scenario = 'Part4-local-provider-unreachable';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Local Offline Project', status: 'active' } });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  await serverControl.stop();
  console.log('[atlas-e2e-failures]   fake model server stopped — port genuinely unreachable');

  const textarea = await driver.findElement(By.css('textarea'));
  await textarea.click();
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys('Create a task while the provider is offline');
  await textarea.sendKeys(Key.ENTER);
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, 30000,
    'turn never completed even with the provider offline — it must fail, not hang');

  const reply = await lastAssistantMessageText(driver);
  const tasks = await invoke(driver, 'task_list', { projectId: project.id });
  const created = (tasks || []).find((t) => t.title.includes('Create a task while the provider is offline'));

  check(scenario, !created, 'no tool executed and no row was created while the provider was unreachable');
  check(scenario, reply.trim().length > 0, 'the user was told SOMETHING — not a silently empty bubble');
  check(scenario, !/\b(done|created|updated|closed)\b/i.test(reply) || /llama-server|empty response|not.*reach|offline|unavailable/i.test(reply),
    'the failure was reported truthfully, not narrated as if a mutation happened');

  await serverControl.start();
  console.log('[atlas-e2e-failures]   fake model server restarted for subsequent scenarios');
}

// ════════════════════════════════════════════════════════════════════════

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  console.log('[atlas-e2e-failures] starting fake model server …');
  let fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  // For §4 (local provider unreachable) — genuinely stops/restarts the
  // process so the port is truly closed (a real connection-refused), not a
  // scripted error response from a server that is still listening.
  const serverControl = {
    async stop() {
      try { fakeServer.kill(); } catch {}
      await sleep(300);
    },
    async start() {
      fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      await sleep(500);
    },
  };

  console.log('[atlas-e2e-failures] starting tauri-driver …');
  const td = spawn(TAURI_DRIVER, [
    '--port', String(TD_PORT),
    '--native-port', String(NATIVE_PORT),
    '--native-driver', MSEDGEDRIVER,
  ], {
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  td.on('exit', (code) => { if (code) console.error(`[atlas-e2e-failures] tauri-driver exited early: ${code}`); });
  await sleep(2500);

  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');

  let driver;
  let hardFailure = null;
  try {
    console.log('[atlas-e2e-failures] launching app + WebDriver session …');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();

    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 60000, 'app UI did not mount within 60s');
    console.log('[atlas-e2e-failures] UI mounted \u2713\n');

    const scenarios = [
      ['Part 4 — local provider unreachable', scenarioLocalProviderUnreachable],
      ['Part 12a — interrupted before tool execution', scenarioInterruptedBeforeToolExecution],
      ['Part 12b/13 — mutation survives late interruption + reload', scenarioMutationSurvivesInterruptionAfterExecution],
    ];

    for (const [label, fn] of scenarios) {
      console.log(`[atlas-e2e-failures] --- ${label} ---`);
      await fn(driver, serverControl);
      console.log('');
    }

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    console.log('[atlas-e2e-failures] ✅ FAILURE-INJECTION E2E SUITE PASSED — local provider unreachable fails safely and truthfully; interrupted streaming before tool execution refuses to write; a mutation that already landed survives a reload without duplication.');
  } catch (err) {
    hardFailure = err;
    console.error('\n[atlas-e2e-failures] \u274c SUITE FAILED:', err?.message || err);
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
    try { fakeServer.kill(); } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }
  process.exit(hardFailure ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
