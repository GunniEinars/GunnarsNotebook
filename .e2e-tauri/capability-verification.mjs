/**
 * Native (WebView2) acceptance — Atlas compatibility verification (Phase 2).
 *
 * WHAT THIS PROVES, AND WHY IT IS A SCRIPT AND NOT A UNIT TEST
 *
 * The unit suite proves the runner's classifications and the store's staleness
 * rules. Only the built app can prove the things the acceptance contract names:
 * the card renders honest states, a run is user-initiated, a result persists
 * across a REAL restart, a result for a different model never masquerades as
 * the current one, killing the app mid-run leaves NO partial record, and
 * explicit Local verification makes ZERO cloud requests.
 *
 * Two configurations, both on disposable databases:
 *
 *   PART A (default, zero provider cost): a temp DB, a deliberate FAKE
 *   OpenRouter key. Every probe fails at the provider boundary — which is
 *   exactly what makes the identity, persistence, restart and
 *   no-partial-record assertions meaningful, with no spend.
 *
 *   PART B: a temp DB with no cloud credentials at all and provider = Local.
 *   The artifact dimensions must render `not_applicable` (the tools are not
 *   offered to the local model), and the app's own AI-requests ledger must show
 *   no cloud row at all in the run window.
 *
 *   PART C (--live, only when passed): a COPY of the real database with the
 *   user's configured credentials — a REAL verification run, reported as facts.
 *   Outbound credentials are neutralised first; no key crosses the driver
 *   boundary.
 *
 * Run: node .e2e-tauri/capability-verification.mjs
 *      node .e2e-tauri/capability-verification.mjs --live
 * Exit code 0 = every assertion held.
 */

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { DatabaseSync } from 'node:sqlite';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(os.homedir(), 'AppData', 'Roaming', 'com.gunnar.notebook', 'database', 'gunnars.db');
const TD_PORT = 4449;
const NATIVE_PORT = 4450;
const LIVE = process.argv.includes('--live');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
function check(label, condition, detail = '') {
  const ok = !!condition;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} — ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures.push(label);
  return ok;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[capability] missing:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
}

// ── Generic WebDriver boot/quit ──────────────────────────────────────────────

async function boot(dbPath, { tag, fresh = false }) {
  // `fresh` is the FIRST boot of a part. A restart must reuse the same database —
  // deleting it on every boot wiped the evidence the restart checks look for.
  if (fresh) {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        rmSync(dbPath + suffix);
      } catch {}
    }
  }
  const td = spawn(
    TAURI_DRIVER,
    ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER],
    { env: { ...process.env, GUNNARS_DB_PATH: dbPath }, stdio: ['ignore', 'inherit', 'inherit'] },
  );
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  const waitFor = async (fn, timeoutMs, label) => {
    try {
      await driver.wait(fn, timeoutMs, label);
    } catch (e) {
      throw new Error(`[${tag}] ${label}: ${e?.message ?? e}`);
    }
  };
  await waitFor(
    async () => {
      try {
        return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
      } catch {
        return false;
      }
    },
    60000,
    'the app UI did not mount',
  );
  return { driver, td, waitFor };
}

async function quit(driver, td) {
  try {
    await driver?.quit();
  } catch {}
  try {
    td?.kill();
  } catch {}
  await sleep(2500);
}

// ── Settings helpers ─────────────────────────────────────────────────────────

async function openSettings(driver, waitFor) {
  await driver.executeScript("window.location.hash = '#/settings';");
  // Language-agnostic readiness: the provider select itself, not a label.
  await waitFor(
    async () => {
      try {
        return await driver.executeScript(
          "return !!document.querySelector('[data-testid=ai-provider-select]');",
        );
      } catch {
        return false;
      }
    },
    45000,
    'Settings did not render',
  );
  await driver.executeScript(
    "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
  );
  await sleep(300);
}

/**
 * Pick an option in a Radix Select by INDEX.
 *
 * Index, not text: the app's interface language is the user's (Icelandic on
 * this machine), and the option labels differ per language. Radix renders only
 * the open select's items, so the index is deterministic per trigger.
 */
async function pickOptionByIndex(driver, triggerTestId, index) {
  const trigger = await driver.findElement(By.css(`[data-testid="${triggerTestId}"]`));
  await trigger.click();
  await sleep(450);
  const options = await driver.findElements(By.css("[role='option']"));
  if (options.length <= index) throw new Error(`${triggerTestId}: no option at index ${index}`);
  await options[index].click();
  await sleep(600);
}

// AI provider select order: 0 Local · 1 Hybrid · 2 Cloud.
async function setAiProvider(driver, cloud) {
  await pickOptionByIndex(driver, 'ai-provider-select', cloud ? 2 : 0);
}

/** Re-select the on-screen cloud target after any restart (the temp DB never saved one). */
async function ensureCloudTarget(driver) {
  await setAiProvider(driver, true);
  await setCloudProvider(driver, 0);
  await sleep(500);
}

// Cloud provider select order: 0 OpenRouter · 1 Gemini Direct · 2 DeepSeek · 3 custom.
async function setCloudProvider(driver, index) {
  await pickOptionByIndex(driver, 'cloud-provider-select', index);
}

async function readRows(driver) {
  return driver.executeScript(`
    return [...document.querySelectorAll('[data-testid="capability-row"]')].map(r => ({
      dimension: r.getAttribute('data-dimension'),
      state: r.getAttribute('data-state'),
      code: r.getAttribute('data-code') || '',
      stage: r.getAttribute('data-stage') || '',
      text: r.innerText.replace(/\\n/g, ' | '),
    }));`);
}

async function readCard(driver) {
  return driver.executeScript(`
    const c = document.querySelector('[data-testid=atlas-compatibility-card]');
    if (!c) return null;
    const btn = c.querySelector('[data-testid=capability-verify-button]');
    const last = c.querySelector('[data-testid=capability-last-checked]');
    return { running: c.getAttribute('data-running'), buttonText: btn ? btn.innerText : '', lastChecked: last ? last.innerText : '' };`);
}

async function waitRun(driver, waitFor, timeoutMs, label) {
  await waitFor(
    async () => (await readCard(driver))?.running === 'true',
    timeoutMs,
    `${label}: the run never started`,
  );
  await waitFor(
    async () => (await readCard(driver))?.running === 'false',
    timeoutMs,
    `${label}: the run never finished`,
  );
}

// ── Part A — identity, persistence, restart, no partial record ───────────────

async function partA() {
  console.log('\n══ PART A — temp DB, deliberate fake cloud key ══');
  const db = join(os.tmpdir(), `gn_capability_a_${process.pid}.db`);
  let { driver, td, waitFor } = await boot(db, { tag: 'A', fresh: true });
  try {
    await openSettings(driver, waitFor);
    await setAiProvider(driver, true);
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    const card = await readCard(driver);
    check('the compatibility card renders on the AI & Models tab', !!card);

    const key = await driver.findElement(By.css('#orApiKey'));
    await key.sendKeys('sk-or-v1-e2e-capability-not-a-real-key');
    await sleep(400);

    let rows = await readRows(driver);
    check('every dimension starts unverified for an unrun model', rows.length === 6 && rows.every((r) => r.state === 'unverified'), rows.map((r) => `${r.dimension}:${r.state}`).join(','));

    // ── Kill mid-run: no partial record may survive ─────────────────────────
    const verifyBtn = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
    await verifyBtn.click();
    await waitFor(async () => (await readCard(driver))?.running === 'true', 10000, 'the run did not start');
    console.log('  [kill] a run is in progress — killing the app before it finishes');
    await quit(driver, td);
    ({ driver, td, waitFor } = await boot(db, { tag: 'A2' })); // same database
    await openSettings(driver, waitFor);
    // The temp DB never had a provider SAVED, so the fresh app is Local by
    // default: re-select the on-screen cloud target before reading the card.
    await ensureCloudTarget(driver);
    rows = await readRows(driver);
    check(
      'an app killed mid-verification leaves NO record — never a partially verified model',
      rows.length === 6 && rows.every((r) => r.state === 'unverified'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
    const afterKillCard = await readCard(driver);
    check(
      'the last-checked line carries no completed timestamp after the kill',
      !/\d{4}/.test(afterKillCard.lastChecked),
      afterKillCard.lastChecked,
    );

    // ── A completed run with the fake key: failed honestly, then persisted ──
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    const key2 = await driver.findElement(By.css('#orApiKey'));
    await key2.sendKeys('sk-or-v1-e2e-capability-not-a-real-key');
    await sleep(300);
    const verify2 = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
    await verify2.click();
    await waitRun(driver, waitFor, 240000, 'fake-key run');
    rows = await readRows(driver);
    check(
      'a provider that rejects every request fails EVERY dimension',
      rows.length === 6 && rows.every((r) => r.state === 'failed'),
      rows.map((r) => `${r.dimension}:${r.state}:${r.code}`).join(','),
    );
    check(
      'the failure is classified, not a naked error',
      rows.every((r) => r.code && r.code.length > 0),
      rows.map((r) => r.code).join(','),
    );
    const doneCard = await readCard(driver);
    check('a completed run records when it happened', /\d{1,2}[.:]\d{2}/.test(doneCard.lastChecked) || /\d{4}/.test(doneCard.lastChecked), doneCard.lastChecked);

    // ── Restart: the record survives ────────────────────────────────────────
    await quit(driver, td);
    ({ driver, td, waitFor } = await boot(db, { tag: 'A3' })); // same database
    await openSettings(driver, waitFor);
    await ensureCloudTarget(driver);
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    rows = await readRows(driver);
    check(
      'the result survives a REAL restart, identically',
      rows.length === 6 && rows.every((r) => r.state === 'failed'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
    await setCloudProvider(driver, 1); // Gemini Direct
    rows = await readRows(driver);
    check(
      'switching the provider does NOT show the OpenRouter result as the new one',
      rows.length === 6 && rows.every((r) => r.state === 'unverified'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
    await setCloudProvider(driver, 0); // OpenRouter
    rows = await readRows(driver);
    check(
      'switching back, the earlier result reappears (identity and versions still match)',
      rows.length === 6 && rows.every((r) => r.state === 'failed'),
      rows.map((r) => `${r.dimension}:${r.state}`).join(','),
    );
  } finally {
    await quit(driver, td);
  }
}

// ── Part B — explicit Local is a hard boundary ───────────────────────────────

async function partB() {
  console.log('\n══ PART B — temp DB, no cloud credentials, provider = Local ══');
  const db = join(os.tmpdir(), `gn_capability_b_${process.pid}.db`);
  const { driver, td, waitFor } = await boot(db, { tag: 'B', fresh: true });
  try {
    await openSettings(driver, waitFor);
    await setAiProvider(driver, false);
    await driver.executeScript(
      "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
    );
    const note = await driver.executeScript(
      "return !!document.querySelector('[data-testid=capability-local-note]');",
    );
    check('the Local card explains the cloud-only document limitation', note === true);

    const runStart = Date.now();
    const verify = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
    await verify.click();
    // The local model on CPU can be genuinely slow; bound generously.
    // The local model on CPU is genuinely slow and the bound has to allow for it:
    // ~54 tok/s prefill against the assembled local directive, eight requests
    // (conversation, two tool-use, two reads, the follow-ups). 600 s was not
    // enough and the run overran its own bound, which reads as a harness failure
    // rather than as a measurement.
    await waitRun(driver, waitFor, 1_500_000, 'local run');
    const rows = await readRows(driver);
    const byDim = Object.fromEntries(rows.map((r) => [r.dimension, r]));
    check(
      'artifact dimensions are NOT APPLICABLE on Local — never a fake pass, never a failure',
      byDim.artifact_create?.state === 'not_applicable' && byDim.artifact_edit?.state === 'not_applicable',
      `create=${byDim.artifact_create?.state}, edit=${byDim.artifact_edit?.state}`,
    );
    check(
      'the dimensions Local CAN exercise reached a terminal state',
      ['conversation', 'tool_use', 'tool_result_followup', 'canonical_read'].every((d) =>
        ['verified', 'failed'].includes(byDim[d]?.state),
      ),
      ['conversation', 'tool_use', 'tool_result_followup', 'canonical_read'].map((d) => `${d}:${byDim[d]?.state}`).join(','),
    );

    // ── The app's own ledger: no cloud request in the window ────────────────
    const perf = await driver.executeScript(`
      return window.__TAURI__.core.invoke('ai_performance_list', { hoursBack: 1 });`);
    const inWindow = (perf ?? []).filter((r) => Number(r.timestamp) >= runStart - 5000);
    const cloudRows = inWindow.filter((r) => ['openrouter', 'gemini', 'deepseek', 'openai-compatible'].includes(String(r.provider)));
    check(
      'the AI-requests ledger holds ZERO cloud requests for the whole Local verification',
      cloudRows.length === 0,
      `window rows=${inWindow.length}, cloud rows=${cloudRows.length}`,
    );
    console.log(
      `  [ledger] ${inWindow.length} request(s) in the window: ${inWindow.map((r) => r.provider).join(', ') || '(none logged — the local server may be unavailable)'}`,
    );
  } finally {
    await quit(driver, td);
  }
}

// ── Part C — live, real providers (opt-in) ───────────────────────────────────

/**
 * The arms the brief asks for. `null` = leave the copy as configured.
 * Each arm boots ITS OWN copy of the real database: the run's record lands in a
 * disposable app_state and no key ever leaves the webview.
 */
const ARMS = {
  configured: null,
  'or-flash-lite': { provider: 'openrouter', model: 'google/gemini-3.1-flash-lite' },
  'or-3.5-flash': { provider: 'openrouter', model: 'google/gemini-3.5-flash' },
  'or-glm': { provider: 'openrouter', model: 'z-ai/glm-5.3-flash' },
  'or-luna': { provider: 'openrouter', model: 'openai/gpt-5.6-luna' },
  deepseek: { provider: 'deepseek', model: 'deepseek-flash' },
  'gemini-direct': { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
};

function patchCopyForArm(dbPath, arm) {
  if (!arm) return;
  const db = new DatabaseSync(dbPath);
  try {
    const column = { openrouter: 'open_router_model', gemini: 'gemini_model', deepseek: 'deepseek_model' }[
      arm.provider
    ];
    db.prepare('UPDATE settings SET cloud_provider = ?').run(arm.provider);
    if (column) db.prepare(`UPDATE settings SET ${column} = ?`).run(arm.model);
    console.log(`  [live] copy configured: ${arm.provider} / ${arm.model}`);
  } finally {
    db.close();
  }
}

async function partC() {
  console.log('\n══ PART C — LIVE verification on copies of the real database ══');
  if (!existsSync(REAL_DB)) {
    console.log('  [skip] the live database is not present');
    return;
  }
  const requested = [];
  for (let i = 0; i < process.argv.length; i++) {
    if (process.argv[i] === '--arm' && process.argv[i + 1]) requested.push(process.argv[i + 1]);
  }
  const armNames = requested.length > 0 ? requested : ['configured'];
  const report = { startedAt: new Date().toISOString(), arms: [] };
  let didOrdinaryChat = false;

  for (const armName of armNames) {
    const arm = ARMS[armName];
    if (armName !== 'configured' && arm === undefined) {
      console.log(`  [skip] unknown arm "${armName}"`);
      continue;
    }
    console.log(`\n── live arm: ${armName} (${arm ? `${arm.provider}/${arm.model}` : 'as configured'}) ──`);
    const db = join(os.tmpdir(), `gn_capability_live_${armName.replace(/[^a-z0-9]+/gi, '_')}_${process.pid}.db`);
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        rmSync(db + suffix);
      } catch {}
      if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, db + suffix);
    }
    neutraliseOutbound(db, (m) => console.log(`  [live] ${m}`));
    patchCopyForArm(db, arm);

    const { driver, td, waitFor } = await boot(db, { tag: `LIVE-${armName}` });
    try {
      await openSettings(driver, waitFor);
      // The on-screen provider/model is the verification target. If the copy
      // was patched, confirm the page actually shows it — otherwise the result
      // would belong to a different identity than the one probed.
      const onScreen = await driver.executeScript(`
        const t = document.querySelector('[data-testid=model-picker-trigger]');
        return t ? t.innerText.replace(/\\n/g, ' ') : '';`);
      console.log(`  [live] on screen: ${onScreen.trim()}`);

      await driver.executeScript(
        "const c=document.querySelector('[data-testid=atlas-compatibility-card]'); if(c) c.scrollIntoView({block:'center'});",
      );
      const verify = await driver.findElement(By.css('[data-testid="capability-verify-button"]'));
      const startedAt = Date.now();
      await verify.click();
      await waitRun(driver, waitFor, 1_200_000, `live run ${armName}`);
      const rows = await readRows(driver);
      const elapsedMs = Date.now() - startedAt;
      const armResult = {
        arm: armName,
        provider: arm?.provider ?? 'configured',
        model: arm?.model ?? null,
        onScreen: onScreen.trim(),
        dimensions: Object.fromEntries(rows.map((r) => [r.dimension, { state: r.state, code: r.code || null, stage: r.stage || null }])),
        elapsedMs,
      };
      report.arms.push(armResult);
      console.log('  [live] dimensions: ' + JSON.stringify(armResult.dimensions));
      check(`${armName}: a record exists for every dimension`, rows.length === 6);
      check(
        `${armName}: no dimension was left unverified`,
        rows.every((r) => ['verified', 'failed', 'not_applicable'].includes(r.state)),
        rows.map((r) => `${r.dimension}:${r.state}`).join(','),
      );

      // One ordinary Atlas request after verification — on the FIRST arm only —
      // proving the verifier did not alter normal provider behaviour. Proven
      // through the app's own ledger, not by scraping prose out of the DOM.
      // Non-fatal by design: this check is supplementary, and aborting the arm
      // sequence because a textarea was covered would lose the real evidence.
      if (!didOrdinaryChat) {
        didOrdinaryChat = true;
        console.log('  [live] one ordinary chat turn after verification…');
        try {
          await driver.executeScript("window.location.hash = '#/';");
          await sleep(1500);
          const chatStart = Date.now();
          const hasInput = await driver.executeScript(`
            const els = [...document.querySelectorAll('textarea')];
            const el = els.find(t => t.offsetParent !== null && !t.disabled && !t.readOnly);
            if (!el) return false;
            el.setAttribute('data-e2e-chat','1');
            return true;`);
          if (hasInput) {
            // Set the value through the native setter and click Send through the
            // DOM: WebDriver's interactability rules are stricter than the app's,
            // and this step must not be able to abort the run.
            await driver.executeScript(`
              const el = document.querySelector('[data-e2e-chat]');
              const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
              setter.call(el, 'Svaraðu í einni setningu: hvað er 2 + 2?');
              el.dispatchEvent(new Event('input', { bubbles: true }));
              return true;`);
            const sent = await driver.executeScript(`
              const btn = document.querySelector('button svg.lucide-send')?.closest('button')
                || [...document.querySelectorAll('button')].find(b => /send|senda/i.test(b.getAttribute('aria-label') || ''));
              if (btn) btn.click();
              return !!btn;`);
            if (!sent) {
              const input = await driver.findElement(By.css('[data-e2e-chat="1"]'));
              await input.sendKeys(Key.ENTER);
            }
            const answered = await waitFor(
              async () => {
                try {
                  const perf = await driver.executeScript(
                    `return window.__TAURI__.core.invoke('ai_performance_list', { hoursBack: 1 });`,
                  );
                  return (perf ?? []).some(
                    (r) =>
                      Number(r.timestamp) >= chatStart &&
                      r.success === true &&
                      String(r.request_type || '').includes('chat'),
                  );
                } catch {
                  return false;
                }
              },
              180000,
              'no successful ordinary chat request after verification',
            )
              .then(() => true)
              .catch(() => false);
            check('an ordinary Atlas request still answers after verification (ledger: one successful chat row)', answered);
          } else {
            console.log('  [live] the chat input was not found — skipping the post-verification chat check');
          }
        } catch (e) {
          console.log(`  [live] the post-verification chat check could not run: ${String(e).slice(0, 160)}`);
        }
      }
    } finally {
      await quit(driver, td);
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          rmSync(db + suffix);
        } catch {}
      }
    }
  }

  try {
    writeFileSync(join(HERE, 'capability-live-report.json'), JSON.stringify(report, null, 2));
    console.log('  [live] report written: .e2e-tauri/capability-live-report.json');
  } catch {}
}

async function main() {
  preflight();
  await partA();
  await partB();
  if (LIVE) await partC();
  console.log(`\n[capability] ${failures.length === 0 ? 'ALL CHECKS PASSED' : `FAILURES: ${failures.join(' | ')}`}`);
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('\n[capability] harness aborted:', e?.stack ?? e);
  process.exit(1);
});
