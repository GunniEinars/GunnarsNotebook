/**
 * Phase C M0 — Playbook durable-approval native acceptance (v3.79.36 corrective).
 *
 * Runs the REAL built application (tauri-driver → msedgedriver → release exe →
 * real Tauri IPC → real SQLite → real React DOM) against an isolated data root.
 * Only the model is scripted (fake-model-server.mjs).
 *
 * Proves, on a manual RFI Management run:
 *   1. the in-memory workflow pause is separate from the durable card;
 *   2. the durable card is tagged `playbook:<execId>`, is NOT editable, and is
 *      one-shot;
 *   3. approving executes the action once — a second approval/repeated callback
 *      cannot duplicate it;
 *   4. a pending Playbook card is DISCARDED on restart (the in-memory run is
 *      gone), and nothing is written;
 *   5. cancelling a paused run WITHDRAWS the durable card and writes nothing;
 *   6. the Playbooks page keeps the automatic-execution quarantine banner.
 *
 * Run: node .e2e-tauri/atlas-playbook-approval.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';

const { By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_playbook_approval_${process.pid}`);
const FAKE_MODEL_PORT = Number(process.env.GNN_PLAYBOOK_APPROVAL_FAKE_PORT || 18088);
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const PLAYBOOK_NAME = 'RFI Management';
const LITERAL_PROJECT = '{{context.projectId}}';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
let assertions = 0;
function check(scenario, condition, message) {
  assertions += 1;
  if (!condition) {
    failures += 1;
    console.error(`[playbook-approval]   FAIL ${scenario}: ${message}`);
  } else {
    console.log(`[playbook-approval]   PASS ${scenario}: ${message}`);
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build the release first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[playbook-approval] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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
      console.error(`[playbook-approval] driver/runtime MAJOR mismatch: msedgedriver ${driverVer} vs WebView2 ${runtimeVer}`);
      process.exit(2);
    }
    console.log(`[playbook-approval] driver ${driverVer} vs WebView2 ${runtimeVer} OK`);
  } catch (err) {
    console.warn(`[playbook-approval] could not verify versions: ${err.message}`);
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

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}

async function applyCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state = parsed.state || {};
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.aiTrustLevel = 'supervised';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
    } catch { return false; }
  }, 60000, 'app did not remount after the provider switch');
}

async function selectRadixTrigger(driver, trigger, optionText) {
  await driver.executeScript('arguments[0].click();', trigger);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await sleep(250);
    const options = await driver.findElements(By.css('[role="option"]'));
    for (const option of options) {
      const text = (await option.getText().catch(() => '')).trim();
      if (text === optionText || text.includes(optionText)) {
        await driver.executeScript('arguments[0].click();', option);
        await sleep(400);
        return;
      }
    }
  }
  throw new Error(`option "${optionText}" not found`);
}

async function selectRadix(driver, currentText, optionText) {
  const combos = await driver.findElements(By.css('button[role="combobox"]'));
  let trigger = null;
  for (const combo of combos) {
    const text = await combo.getText().catch(() => '');
    if (text.includes(currentText)) { trigger = combo; break; }
  }
  if (!trigger) throw new Error(`combobox "${currentText}" not found`);
  await selectRadixTrigger(driver, trigger, optionText);
}

async function rfiCounts(driver, projectId) {
  const real = (await invoke(driver, 'rfi_list', { projectId })) || [];
  let literal = [];
  try {
    literal = (await invoke(driver, 'rfi_list', { projectId: LITERAL_PROJECT })) || [];
  } catch {
    // The command may reject a non-existent project id; that is still evidence
    // that nothing was written under the unresolved template.
    literal = [];
  }
  return { real: real.length, literal: literal.length, total: real.length + literal.length };
}

async function pendingPlaybookCards(driver) {
  const rows = (await invoke(driver, 'agent_approval_list')) || [];
  return rows.filter((r) => String(r.goalId ?? '').startsWith('playbook:'));
}

async function waitForDurableCard(driver, timeoutMs = 45000) {
  // The card lives inside the Atlas panel's EXPANDED content.
  await driver.executeScript(`
    const headers = [...document.querySelectorAll('[role="button"][aria-expanded]')];
    for (const el of headers) {
      const text = el.innerText || '';
      if (text.includes('Autonomous Agent')) {
        if (el.getAttribute('aria-expanded') !== 'true') el.click();
        break;
      }
    }
  `);
  await sleep(400);
  const approve = await driver.wait(
    until.elementLocated(By.css('[data-testid="approval-approve"]')),
    timeoutMs,
    'durable Playbook approval card did not render',
  );
  await driver.wait(until.elementIsVisible(approve), timeoutMs, 'durable approval card is not visible');
  return approve;
}

async function waitForCardGone(driver, timeoutMs = 20000) {
  await driver.wait(async () => {
    try {
      return (await driver.findElements(By.css('[data-testid="approval-approve"]'))).length === 0;
    } catch { return true; }
  }, timeoutMs, 'approval card did not disappear');
}

/**
 * Start the RFI Management playbook from CatchUp with the project selected,
 * queue the two analysis responses, and approve the IN-MEMORY pause.
 * Returns after the durable card is expected (not waited for).
 */
async function startRfiRun(driver, project) {
  await driver.executeScript("window.location.hash = '#/catchup';");
  await driver.wait(
    until.elementLocated(By.xpath("//*[contains(text(), 'Catch Up') or contains(text(), 'Catch-Up')]")),
    15000,
    'CatchUp page did not render',
  );
  await sleep(800);
  // The PlaybookEngine is initialized on a deferred boot timer; wait for the
  // manual-run card and its playbook combobox before touching the UI.
  await driver.wait(async () => {
    try {
      const combos = await driver.findElements(By.css('button[role="combobox"]'));
      for (const combo of combos) {
        const text = await combo.getText().catch(() => '');
        if (text.includes('Select playbook')) return true;
      }
      return false;
    } catch { return false; }
  }, 30000, 'Playbook engine / manual-run card did not become ready');

  await selectRadix(driver, 'Auto-detect project', project.name);

  // Scope to the manual "Run Playbook" card. After a run, CatchUp also renders
  // analysis/action cards with their own Execute buttons; a document-wide
  // search picked one of those and its unrelated combobox.
  const runCard = await driver.wait(
    until.elementLocated(
      By.xpath("//span[contains(normalize-space(.), 'Run Playbook')]/ancestor::div[contains(@class,'rounded-lg')][1]"),
    ),
    15000,
    'Run Playbook card not found',
  );
  const executeBtn = await runCard.findElement(
    By.xpath(".//button[contains(normalize-space(.), 'Execute')]"),
  );
  const playbookTrigger = await runCard.findElement(By.css('button[role="combobox"]'));
  await selectRadixTrigger(driver, playbookTrigger, PLAYBOOK_NAME);
  const selectedPlaybook = (await playbookTrigger.getText().catch(() => '')).trim();
  if (!selectedPlaybook.includes(PLAYBOOK_NAME)) {
    throw new Error(`playbook selector is "${selectedPlaybook}", not "${PLAYBOOK_NAME}"`);
  }

  await fakeReset();
  await fakeQueue(
    JSON.stringify({
      rfiNumber: 'RFI-E2E-999',
      subject: 'E2E Playbook durable approval',
      question: 'Does the durable approval write exactly once?',
      specReference: 'E2E-SPEC-1',
      raisedBy: 'E2E Author',
      sentTo: 'E2E Reviewer',
      // Every `{{steps.parse-rfi-input.*}}` argument must resolve; the engine
      // now refuses a step whose args still contain a literal template.
      dueDate: '2026-11-01',
      responseDueDate: '2026-11-01',
      priority: 'normal',
      costImpact: false,
      category: 'design',
      expectedResponseDays: 7,
    }),
    JSON.stringify({ followupDate: '2026-11-01', followupReason: 'E2E follow-up' }),
    JSON.stringify({ responseReceived: false }),
  );

  await driver.executeScript(
    'arguments[0].scrollIntoView({block:"center"}); arguments[0].click();',
    executeBtn,
  );

  // The Playbook's OWN pause (not authorization) appears in CatchUp.
  await driver.wait(
    until.elementLocated(By.xpath("//*[contains(text(), 'Pending Approvals')]")),
    20000,
    'CatchUp pending approval section did not render',
  );
  const approveButtons = await driver.findElements(By.xpath("//button[normalize-space(.)='Approve']"));
  if (approveButtons.length === 0) throw new Error('in-memory Approve button not found');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', approveButtons[0]);
  await sleep(500);
}

async function openDashboard(driver) {
  await driver.executeScript("window.location.hash = '#/';");
  await sleep(1200);
}

async function installConsoleCapture(driver) {
  await driver.executeScript(`
    if (!window.__gnE2ELogs) {
      window.__gnE2ELogs = [];
      const push = (level) => (...args) => {
        try { window.__gnE2ELogs.push(level + ' ' + args.map((a) => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')); } catch {}
      };
      const origLog = console.log.bind(console);
      const origWarn = console.warn.bind(console);
      console.log = (...args) => { push('LOG')(...args); origLog(...args); };
      console.warn = (...args) => { push('WARN')(...args); origWarn(...args); };
    }
  `);
}

async function dumpAppLogs(driver) {
  const logs = await driver.executeScript('return (window.__gnE2ELogs || []).slice(-160).join("\\n");').catch(() => '');
  console.log('[playbook-approval] app log tail:\n' + logs);
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });

  console.log('[playbook-approval] starting fake model server …');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);
  // Fail fast on a port collision instead of surfacing it as a model failure.
  try {
    const res = await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
    if (!res.ok) throw new Error(`reset returned ${res.status}`);
  } catch (err) {
    console.error(`[playbook-approval] fake model server not reachable on ${FAKE_MODEL_BASE}: ${err.message}`);
    try { fakeServer.kill(); } catch { /* noop */ }
    process.exit(2);
  }

  let session;
  let driver;
  try {
    const launch = async (label) => openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT },
      label,
      mountTimeoutMs: 120000,
    });

    session = await launch('playbook-approval-1');
    driver = session.driver;
    await applyCloudFake(driver);
    await installConsoleCapture(driver);

    const project = await invoke(driver, 'project_create', {
      data: { name: 'E2E Playbook Approval (disposable)', status: 'active' },
    });
    check('setup', !!project?.id, 'isolated project created');

    // ── 1. Durable card: tagged, non-editable, one-shot ───────────────────
    {
      const S = 'durable-card';
      const before = await rfiCounts(driver, project.id);
      await startRfiRun(driver, project);
      await openDashboard(driver);
      await sleep(8000);
      console.log('[playbook-approval] approvals after run:',
        JSON.stringify(await pendingPlaybookCards(driver).catch((e) => String(e))));
      console.log('[playbook-approval] rfis after run:', JSON.stringify(await rfiCounts(driver, project.id).catch((e) => String(e))));
      console.log('[playbook-approval] dashboard text:',
        (await driver.executeScript('return document.body.innerText').catch(() => '')).slice(0, 1500));

      await waitForDurableCard(driver);
      check(S, true, 'the durable ApprovalCard rendered for the Playbook register create');
      check(
        S,
        (await driver.findElements(By.css('[data-testid="approval-edit"]'))).length === 0,
        'the card is NOT editable (argument-bound)',
      );

      const pending = await pendingPlaybookCards(driver);
      check(S, pending.length === 1, `exactly one pending Playbook card (${pending.length})`);
      check(
        S,
        String(pending[0]?.goalId ?? '').startsWith('playbook:'),
        'the card is tagged as Playbook-owned for restart discard',
      );
      const target = await driver.findElements(By.css('[data-testid="approval-target"]'));
      const targetText = target.length ? await target[0].getText() : '';
      check(S, targetText.length > 0, `the card names a resolved target (${JSON.stringify(targetText.slice(0, 90))})`);

      // Double-click the approve control: two synchronous handler invocations
      // reach executeApprovedAction before React can disable the button. The
      // one-shot claim must allow exactly one write.
      await driver.executeScript(
        'const b=arguments[0]; b.scrollIntoView({block:"center"}); b.click(); b.click();',
        await driver.findElement(By.css('[data-testid="approval-approve"]')),
      );
      await waitForCardGone(driver);
      // The approved action runs in executeApprovedAction, before the Playbook
      // continuation. Poll so a slow write is not mistaken for no write.
      await driver.wait(async () => {
        try { return (await rfiCounts(driver, project.id)).total > before.total; } catch { return false; }
      }, 30000, 'the approved register create did not land');

      const after = await rfiCounts(driver, project.id);
      const wrote = after.total - before.total;
      check(S, wrote === 1, `approval executed the register create exactly once (${wrote})`);
      check(S, (await pendingPlaybookCards(driver)).length === 0, 'the executed card is no longer pending');

      // A second approve invocation must not duplicate the write.
      await sleep(3000);
      const later = await rfiCounts(driver, project.id);
      check(S, later.total === after.total, 'a repeated approve click did not duplicate the write');
    }

    // ── 2. Restart: pending Playbook card is discarded; nothing written ───
    {
      const S = 'restart';
      // Let the first run's post-approval continuation settle before resetting
      // the fake queue; otherwise its in-flight AI request can consume the
      // second run's queued parse response.
      await sleep(6000);
      const before = await rfiCounts(driver, project.id);
      await startRfiRun(driver, project);
      await openDashboard(driver);
      await sleep(8000);
      console.log('[playbook-approval] restart approvals after run:',
        JSON.stringify(await pendingPlaybookCards(driver).catch((e) => String(e))));
      console.log('[playbook-approval] restart rfis:',
        JSON.stringify(await rfiCounts(driver, project.id).catch((e) => String(e))));
      console.log('[playbook-approval] restart dashboard text:',
        (await driver.executeScript('return document.body.innerText').catch(() => '')).slice(0, 1200));
      await dumpAppLogs(driver);
      await waitForDurableCard(driver);
      check(S, (await pendingPlaybookCards(driver)).length === 1, 'a card is pending before the restart');

      console.log('[playbook-approval] restarting with a pending Playbook card …');
      await session.stop().catch(() => {});
      session = await launch('playbook-approval-2');
      driver = session.driver;
      // A new process hydrates settings from the DB, which does not carry the
      // harness's custom endpoint. Re-apply the fake provider before the next
      // Playbook run, exactly as the first session did.
      await applyCloudFake(driver);
      await installConsoleCapture(driver);
      // The boot approval load (which discards playbook-tagged cards) is a
      // deferred startup effect. Wait for it to settle BEFORE starting the next
      // run, or its stale row set can delete a card created after it begins.
      await sleep(8000);

      // Boot discards the tagged card because the in-memory run is gone.
      await driver.wait(async () => {
        try { return (await pendingPlaybookCards(driver)).length === 0; } catch { return false; }
      }, 20000, 'the Playbook card was not discarded after restart');

      check(S, (await pendingPlaybookCards(driver)).length === 0, 'the Playbook card is gone after restart');
      const after = await rfiCounts(driver, project.id);
      check(S, after.total === before.total, 'restart did not execute the pending write');
    }

    // ── 3. Cancellation: withdraws the durable card, writes nothing ───────
    {
      const S = 'cancel';
      await sleep(6000);
      const before = await rfiCounts(driver, project.id);
      await startRfiRun(driver, project);
      await openDashboard(driver);
      await sleep(8000);
      console.log('[playbook-approval] cancel approvals after run:',
        JSON.stringify(await pendingPlaybookCards(driver).catch((e) => String(e))));
      console.log('[playbook-approval] cancel rfis:',
        JSON.stringify(await rfiCounts(driver, project.id).catch((e) => String(e))));
      await dumpAppLogs(driver);
      try {
        await waitForDurableCard(driver);
      } catch (err) {
        await dumpAppLogs(driver);
        throw err;
      }
      check(S, (await pendingPlaybookCards(driver)).length === 1, 'a card is pending before cancellation');

      await driver.executeScript("window.location.hash = '#/playbooks';");
      await sleep(800);
      const clicked = await driver.executeScript(`
        const buttons = [...document.querySelectorAll('[data-testid="playbook-cancel"]')];
        for (const b of buttons) {
          let el = b;
          for (let i = 0; i < 10 && el; i++) {
            if (el.innerText && el.innerText.includes(${JSON.stringify(PLAYBOOK_NAME)})) { b.click(); return true; }
            el = el.parentElement;
          }
        }
        return false;`);
      check(S, clicked === true, 'the paused run exposes a Cancel control');
      await sleep(1200);

      check(S, (await pendingPlaybookCards(driver)).length === 0, 'cancellation withdrew the durable card');
      const after = await rfiCounts(driver, project.id);
      check(S, after.total === before.total, 'cancellation wrote nothing');
    }

    // ── 4. Quarantine remains visible on the Playbooks page ───────────────
    {
      const S = 'quarantine';
      const body = await driver.executeScript("return document.body.innerText;");
      const quarantined = /quarantin|automatic execution.*(paused|disabled)|automatic.*not.*run/i.test(body);
      check(S, quarantined, 'the Playbooks page still states that automatic execution is paused');
    }
  } catch (err) {
    failures += 1;
    console.error('[playbook-approval] UNCAUGHT:', err && err.stack ? err.stack : err);
  } finally {
    try { await session?.stop(); } catch { /* noop */ }
    try { fakeServer.kill(); } catch { /* noop */ }
    if (!process.env.GNN_KEEP_E2E_ROOT) {
      try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
    }
  }

  console.log(`\n[playbook-approval] ${failures === 0 ? 'ALL CHECKS PASSED' : 'FAILURES: ' + failures} — ${assertions} assertions`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
