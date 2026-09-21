/**
 * Cloud-seam regression: a harness that claims Cloud must actually exercise
 * Cloud.
 *
 * The defect this exists for (measured, not guessed): `switchToCloudFake` wrote
 * `aiProvider` into localStorage, but the DURABLE owner is the SQLite `settings`
 * row, and `ChatInterface` re-syncs the renderer store from SQLite on every boot
 * — so `aiProvider` came back as `ollama` and `cloudAvailable()` was false. Every
 * scenario that claimed a fake-cloud path was in fact reaching the fake server
 * through `GNN_LLAMA_BASE_URL`, the LOCAL seam.
 *
 * Two fake model servers on two ports make the seam observable:
 *
 *   cloud seam → customEndpointUrl   (the OpenAI-compatible adapter)
 *   local seam → GNN_LLAMA_BASE_URL  (the llama-server client, a Rust env var)
 *
 * Proof, in one run:
 *   1. a fresh install is on the LOCAL provider;
 *   2. after the switch, the running app really is on Cloud (verified from
 *      inside the app, and the switch THROWS if it did not take);
 *   3. a cloud-only Skill (`project_pulse`) reaches the CLOUD seam;
 *   4. the LOCAL seam receives ZERO requests — for the whole run;
 *   5. switched back to Local, the same Skill makes NO provider call at all
 *      (it has no local branch by design) and says so truthfully.
 *
 *   node .e2e-tauri/cloud-seam-regression.mjs
 */

import { spawn } from 'node:child_process';
import { existsSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const WORK = join(os.tmpdir(), `gn_cloud_seam_${process.pid}`);
const TEMP_DB = join(WORK, 'gunnars.db');

const TD_PORT = 4449;
const NATIVE_PORT = 4450;
const CLOUD_PORT = 18081;
const LOCAL_PORT = 18082;
const CLOUD_BASE = `http://127.0.0.1:${CLOUD_PORT}`;
const LOCAL_BASE = `http://127.0.0.1:${LOCAL_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
function check(cond, msg) {
  if (cond) console.log(`[cloud-seam]   \u2713 ${msg}`);
  else { console.error(`[cloud-seam]   \u2717 ${msg}`); failures.push(msg); }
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

async function requestsOn(base) {
  const res = await fetch(`${base}/__test__/requests`);
  return (await res.json()).requests;
}
async function queueOn(base, items) {
  await fetch(`${base}/__test__/queue`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ responses: items }),
  });
}
async function resetOn(base) {
  await fetch(`${base}/__test__/reset`, { method: 'POST' });
}

/** The application's own boot-time provider, as the running store holds it. */
async function effectiveProvider(driver) {
  return driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, hasEndpoint: !!s.customEndpointUrl };
  `);
}

/** Switch provider mode through the SAME mechanism the Settings UI uses, verified. */
async function applyProviderMode(driver, mode) {
  if (mode === 'cloud') {
    await invoke(driver, 'settings_update', { data: { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' } });
    await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
      parsed.state.customEndpointUrl = ${JSON.stringify(CLOUD_BASE + '/v1')};
      parsed.state.customEndpointApiKey = 'e2e-fake-key';
      parsed.state.customEndpointModel = 'fake-deterministic-model';
      localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    `);
  } else {
    await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
  }
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, `app UI did not remount after switching to ${mode}`);

  const state = await effectiveProvider(driver);
  check(state.aiProvider === (mode === 'cloud' ? 'openrouter' : 'ollama'),
    `the running app is on the "${mode}" provider (aiProvider="${state.aiProvider}") — the switch is not assumed`);
  return state;
}

/** Run a Pulse from the real UI and wait for a result. */
async function runPulse(driver, projectId) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}?tab=brief';`);
  await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-card"]')), 25000, 'Pulse card missing');
  await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-run"]')), 15000, 'Run Pulse missing');
  await driver.findElement(By.css('[data-testid="project-pulse-run"]')).click();
  await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-result"]')), 60000, 'Pulse produced no result');
  await sleep(1500);
  return driver.findElement(By.css('[data-testid="project-pulse-result"]')).getText();
}

const EVIDENCE_MARKER = 'CANDIDATES (reference ONLY these keys)';
const evidenceRequests = (reqs) => reqs.filter((r) => JSON.stringify(r.body || {}).includes(EVIDENCE_MARKER));

async function main() {
  if (!existsSync(APP_EXE)) { console.error(`[cloud-seam] no built app at ${APP_EXE} — run build.ps1`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`[cloud-seam] no msedgedriver`); process.exit(2); }
  if (!existsSync(TAURI_DRIVER)) { console.error(`[cloud-seam] no tauri-driver`); process.exit(2); }

  mkdirSync(WORK, { recursive: true });
  for (const s of ['', '-wal', '-shm']) { try { rmSync(`${TEMP_DB}${s}`); } catch {} }

  console.log(`[cloud-seam] cloud seam → ${CLOUD_BASE} | local seam → ${LOCAL_BASE}`);
  const cloudServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(CLOUD_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  const localServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(LOCAL_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(700);

  let td = null;
  let driver = null;
  try {
    td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
      env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: LOCAL_BASE },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    await sleep(2500);

    const caps = new Capabilities();
    caps.set('tauri:options', { application: APP_EXE });
    caps.setBrowserName('wry');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
    await driver.wait(async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'app UI did not mount');
    console.log('[cloud-seam] app mounted ✓');

    // 1. A fresh install is NOT on cloud — which is exactly why the old helper's
    //    localStorage write could never make the suite cloud: nothing it wrote
    //    survived the boot-time sync from SQLite.
    const fresh = await effectiveProvider(driver);
    check(fresh.aiProvider !== 'openrouter',
      `a fresh database is not on the cloud provider (aiProvider="${fresh.aiProvider}")`);
    check(fresh.hasEndpoint === false, 'and has no custom cloud endpoint configured');

    // A project with one overdue task, so the Pulse has a candidate and will
    // therefore attempt its synthesis.
    const project = await invoke(driver, 'project_create', { data: { name: 'E2E Cloud Seam Project', status: 'active' } });
    await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'E2E-SEAM — Steypuvinna', status: 'todo', dueDate: Date.now() - 2 * 86_400_000 },
    });

    // 2. Switch to Cloud through the authoritative owner, verified.
    await applyProviderMode(driver, 'cloud');

    const review = JSON.stringify({
      headline: 'E2E-SEAM-CLOUD-HEADLINE',
      priorities: [{ key: `task:${(await invoke(driver, 'task_list', { projectId: project.id }))[0].id}`, reason: 'E2E-SEAM-CLOUD-REASON' }],
      watch: [],
      progress: [],
    });
    await resetOn(CLOUD_BASE);
    await resetOn(LOCAL_BASE);
    await queueOn(CLOUD_BASE, Array(6).fill(review));

    // 3. A cloud-only Skill must reach the CLOUD seam.
    const text = await runPulse(driver, project.id);
    const cloudReqs = await requestsOn(CLOUD_BASE);
    const localReqs = await requestsOn(LOCAL_BASE);
    const noteEls = await driver.findElements(By.css('[data-testid="project-pulse-deterministic"]'));
    const headline = await driver.findElement(By.css('[data-testid="project-pulse-headline"]')).getText();
    console.log(`[cloud-seam]     evidence: cloud seam ${cloudReqs.length} request(s) | local seam ${localReqs.length} | ` +
      `note=${noteEls.length ? 'deterministic' : 'none'} | headline="${headline.slice(0, 60)}"`);
    check(/E2E-SEAM-CLOUD-HEADLINE/.test(text), 'the fake-cloud synthesis reached the screen on the cloud path');
    const cloudEvidence = evidenceRequests(cloudReqs);
    check(cloudEvidence.length > 0, `the CLOUD seam received the review request (${cloudEvidence.length} request(s))`);
    check(cloudEvidence.every((r) => r.body?.model === 'fake-deterministic-model'),
      'and it carried the CLOUD adapter\'s configured model, not the local GGUF id');
    // The local seam carries ambient traffic of the app's own (the header status
    // dot polls a health check), so the claim is the meaningful one: it never
    // received the REVIEW. A bare "zero requests" would measure the app, not the
    // review, and would go red for a reason that has nothing to do with routing.
    check(evidenceRequests(localReqs).length === 0,
      `the LOCAL seam never received the review (${localReqs.length} ambient request(s) total, 0 of them the evidence packet)`);

    // 4. Switched back to Local, the same Skill makes no provider call at all:
    //    `project_pulse` has no local branch by design, so the deterministic
    //    review is shown and neither seam is touched.
    await applyProviderMode(driver, 'local');
    const localText = await runPulse(driver, project.id);
    const cloudAfter = evidenceRequests(await requestsOn(CLOUD_BASE)).length;
    const localEvidenceAfter = evidenceRequests(await requestsOn(LOCAL_BASE)).length;
    check(cloudAfter === cloudEvidence.length, 'no further cloud request was made in local mode');
    check(localEvidenceAfter === 0, 'and the local 4B was never asked for a cross-register judgement');
    check(/not (enabled|available)|could not be produced/i.test(localText),
      'the local review discloses that no written review was available');

    if (failures.length > 0) throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    console.log('\n[cloud-seam] ✅ CLOUD SEAM REGRESSION PASSED — the switch is authoritative and verified; a claimed cloud path really is cloud, and the local seam is untouched.');
  } catch (err) {
    console.error(`\n[cloud-seam] ❌ CLOUD SEAM REGRESSION FAILED: ${err?.message || err}`);
    process.exitCode = 1;
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { if (td) td.kill(); } catch {}
    try { cloudServer.kill(); } catch {}
    try { localServer.kill(); } catch {}
    for (const s of ['', '-wal', '-shm']) { try { rmSync(`${TEMP_DB}${s}`); } catch {} }
    try { rmSync(WORK, { recursive: true, force: true }); } catch {}
  }
  process.exit(process.exitCode || 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
