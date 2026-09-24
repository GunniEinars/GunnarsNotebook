/**
 * Project Pulse — ONE live-cloud sanity run (brief §38).
 *
 * The deterministic E2E gates deliberately never touch a provider. This is the
 * separate, opt-in run that proves the CLOUD side of the feature against the real
 * thing: a real structured result, real latency, real token usage, real cost.
 *
 * It runs against a COPY of the user's database, never the original, and the
 * provider comes from the app's own settings — nothing is configured here, no key
 * is read or printed, and if this machine is not cloud-enabled the script says so
 * and exits cleanly rather than failing.
 *
 *   node .e2e-tauri/pulse-live-sanity.mjs
 *
 * Not part of `npm run test:e2e:tauri`: the deterministic suite must never depend
 * on a live provider.
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, copyFileSync, rmSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const REAL_DB = join(os.homedir(), 'AppData', 'Roaming', 'com.gunnar.notebook', 'database', 'gunnars.db');
const WORK = join(os.tmpdir(), `gn_pulse_live_${process.pid}`);
const TEMP_DB = join(WORK, 'gunnars.db');

const TD_PORT = 4445;
const NATIVE_PORT = 4446;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function main() {
  if (!existsSync(APP_EXE)) { console.error(`[pulse-live] no built app at ${APP_EXE} — run build.ps1 first`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`[pulse-live] no msedgedriver at ${MSEDGEDRIVER}`); process.exit(2); }
  if (!existsSync(TAURI_DRIVER)) { console.error(`[pulse-live] no tauri-driver at ${TAURI_DRIVER}`); process.exit(2); }
  if (!existsSync(REAL_DB)) { console.error(`[pulse-live] no database at ${REAL_DB} — nothing to review`); process.exit(2); }

  mkdirSync(WORK, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    const src = `${REAL_DB}${suffix}`;
    if (existsSync(src)) copyFileSync(src, `${TEMP_DB}${suffix}`);
  }
  neutraliseOutbound(TEMP_DB, (m) => console.log(`[pulse-live] ${m}`));
  console.log(`[pulse-live] working on a COPY of the database at ${WORK} (the original is never opened)`);

  let td = null;
  let driver = null;
  let exitCode = 0;
  try {
    console.log('[pulse-live] starting tauri-driver (real network — no fake model server) …');
    td = spawn(TAURI_DRIVER, [
      '--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER,
    ], {
      // GUNNARS_DB_PATH points at the COPY. GNN_LLAMA_BASE_URL is deliberately NOT
      // set: this run must reach the real provider, not a seam.
      env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    await sleep(2500);

    const caps = new Capabilities();
    caps.set('tauri:options', { application: APP_EXE });
    caps.setBrowserName('wry');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
    await driver.wait(async () => {
      try {
        return await driver.executeScript("const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;");
      } catch { return false; }
    }, 60000, 'app UI did not mount within 60s');
    console.log('[pulse-live] app mounted ✓');

    // The provider lives in the renderer's persisted store, and the store can
    // still be rehydrating/migrating at this moment — so this is a diagnostic
    // only. The RUN decides the truth: the review itself reports whether cloud
    // synthesis was available, and a non-cloud machine simply gets the
    // deterministic review (the Skill never asks the local 4B).
    let provider = 'unknown';
    const providerDeadline = Date.now() + 20000;
    while (Date.now() < providerDeadline) {
      provider = await driver.executeScript(
        "const raw = localStorage.getItem('gunnars-ai-settings'); const s = raw ? (JSON.parse(raw).state || {}) : {}; return s.aiProvider || 'unknown';",
      );
      if (provider !== 'unknown') break;
      await sleep(1500);
    }
    console.log(`[pulse-live] configured provider on this machine: ${provider}`);
    if (provider === 'ollama') {
      console.log('[pulse-live] this machine is on the fully-local stack, so no provider call will be made.');
      console.log('[pulse-live] The cloud synthesis path is covered by unit tests (accept / invented reference / retry / throw);');
      console.log('[pulse-live] the deterministic review is covered by the native gates. Exiting.');
      return;
    }

    const projects = (await invoke(driver, 'project_list', {})) || [];
    if (projects.length === 0) { console.log('[pulse-live] no projects to review'); return; }
    const project = projects[0];
    console.log(`[pulse-live] reviewing "${project.name}" (${project.id.slice(0, 8)})`);

    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-card"]')), 30000, 'the Pulse card did not render');

    const startedAt = Date.now();
    await driver.findElement(By.css('[data-testid="project-pulse-run"]')).click();
    await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-result"]')), 120000, 'the live review did not return within 120s');
    const elapsedMs = Date.now() - startedAt;

    // Wait for a written review, not the deterministic fallback — the point of a
    // live run is the synthesis.
    let synthesized = false;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      synthesized = (await driver.findElements(By.css('[data-testid="project-pulse-deterministic"]'))).length === 0;
      if (synthesized) break;
      await sleep(1000);
    }

    const headline = (await driver.findElement(By.css('[data-testid="project-pulse-headline"]')).getText()).replace(/\s+/g, ' ');
    const body = (await driver.findElement(By.css('[data-testid="project-pulse-result"]')).getText()).replace(/\s+/g, ' ');

    console.log(`\n[pulse-live] synthesis: ${synthesized ? 'MODEL (live)' : 'deterministic fallback'}`);
    console.log(`[pulse-live] wall-clock: ${elapsedMs} ms`);
    console.log(`[pulse-live] headline: ${headline}`);
    console.log(`[pulse-live] review (first 400 chars): ${body.slice(0, 400)}`);

    // The app's own ledger (`ai_performance_list`, last 24h, newest first).
    // Field names are the Rust wire names: `model_name`, `provider`,
    // `response_time_ms`, `tokens_used` (total), `prompt_tokens` (input),
    // `cost_usd`, `request_type`.
    let rows = [];
    try {
      rows = (await invoke(driver, 'ai_performance_list', {})) || [];
    } catch (e) {
      console.log(`[pulse-live] could not read the performance ledger: ${String(e)}`);
    }
    const list = Array.isArray(rows) ? rows : rows?.items || [];
    // The row this run wrote: the newest, from the moment the review started.
    const mine = list.find((r) => typeof r.timestamp === 'number' && r.timestamp >= startedAt - 5000) || list[0];
    if (mine) {
      const input = mine.prompt_tokens ?? null;
      const total = mine.tokens_used ?? null;
      const output = input !== null && total !== null ? total - input : null;
      console.log(`[pulse-live] provider: ${mine.provider} | model: ${mine.model_name} | request: ${mine.request_type}`);
      console.log(`[pulse-live] input tokens: ${input ?? '?'} | output tokens: ${output ?? '?'} | total: ${total ?? '?'}`);
      console.log(`[pulse-live] provider-reported latency: ${mine.response_time_ms} ms | cost: $${mine.cost_usd}`);
      if (!mine.success) console.log(`[pulse-live] ledger recorded a FAILURE: ${mine.error_message}`);
    } else {
      console.log('[pulse-live] the performance ledger returned no rows');
    }

    if (!synthesized) {
      console.log('\n[pulse-live] NOTE: the run fell back to the deterministic review — the live provider did not produce a usable result. That is a truthful outcome, not a test failure, but it means no synthesis measurement is available.');
      exitCode = 1;
    } else {
      console.log('\n[pulse-live] ✅ one real-cloud Project Pulse completed');
    }
  } catch (err) {
    console.error(`\n[pulse-live] ❌ ${err?.message || err}`);
    exitCode = 1;
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { if (td) td.kill(); } catch {}
    for (const suffix of ['', '-wal', '-shm']) { try { rmSync(`${TEMP_DB}${suffix}`); } catch {} }
    try { rmSync(WORK, { recursive: true, force: true }); } catch {}
  }
  process.exit(exitCode);
}

main().catch((e) => { console.error(e); process.exit(1); });
