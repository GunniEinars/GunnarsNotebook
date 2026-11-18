/** Read-only post-pass: ask OpenRouter for the billed cost of the generations
 *  this benchmark actually produced. The key is used INSIDE the WebView2 page
 *  and never returned to this process. No Settings are changed. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { ProcessLedger, findFreePorts, sleep, waitFor } from './lib/process-lifecycle.mjs';
import { startTauriSession, stopTauriSession } from './lib/tauri-session.mjs';

const { By } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const TAG = '[atlas-jarvis-costs]';
const APP_EXE = process.env.GNN_BENCH_APP_EXE || join(process.env.LOCALAPPDATA || '', 'Gunnars Notebook', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const PROD_SALT_ROOT = join(process.env.APPDATA || '', 'gunnars-notebook');
const REPORT = join(HERE, 'atlas-jarvis-benchmark-report.json');

const report = JSON.parse(readFileSync(REPORT, 'utf8'));
const ids = new Set();
for (const run of report.runs || []) {
  for (const c of run.cases || []) {
    if (run.target?.provider === 'openrouter' && c.providerGenerationId) ids.add(String(c.providerGenerationId));
  }
}
for (const t of report.ttft || []) {
  if (t.target?.provider === 'openrouter' && t.providerGenerationId) ids.add(String(t.providerGenerationId));
}
const allIds = [...ids];
console.log(`${TAG} ${allIds.length} OpenRouter generation id(s) from the report`);
if (!allIds.length) process.exit(0);

const ledger = new ProcessLedger();
const [td, native] = await findFreePorts(2);
let session = null;
try {
  session = await startTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: PROD_SALT_ROOT, GUNNARS_DB_PATH: report.isolatedDb },
    ports: { td, native },
    ledger,
    label: 'atlas-jarvis-costs',
    preexistingAppPids: [],
    mountTimeoutMs: 120000,
  });
  const driver = session.driver;
  await waitFor(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, { timeoutMs: 90000, pollMs: 400 });

  const results = [];
  for (const id of allIds) {
    let out = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      out = await driver.executeAsyncScript(
        `const cb = arguments[arguments.length - 1];
         const id = arguments[0];
         (async () => {
           try {
             const t = window.__TAURI__;
             const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
             const s = await inv('settings_get');
             if (!s.openRouterApiKey) { cb({ error: 'no key' }); return; }
             const r = await fetch('https://openrouter.ai/api/v1/generation?id=' + encodeURIComponent(id), {
               headers: { Authorization: 'Bearer ' + s.openRouterApiKey },
             });
             const text = await r.text();
             if (!r.ok) { cb({ status: r.status, error: text.slice(0, 200) }); return; }
             const j = JSON.parse(text);
             const d = j.data || {};
             cb({
               id,
               total_cost: d.total_cost ?? null,
               provider_name: d.provider_name ?? null,
               model: d.model ?? null,
               tokens_prompt: d.tokens_prompt ?? null,
               tokens_completion: d.tokens_completion ?? null,
               created_at: d.created_at ?? null,
             });
           } catch (e) { cb({ error: String(e) }); }
         })();`,
        id,
      );
      if (out && out.status === 429) { await sleep(3000); continue; }
      break;
    }
    results.push(out || { id, error: 'no result' });
    if (results.length % 20 === 0) console.log(`${TAG} ${results.length}/${allIds.length}`);
    await sleep(1000);
  }

  const byId = new Map(results.map((r) => [r.id, r]));
  let actualTotal = 0;
  const providerNames = new Set();
  for (const run of report.runs || []) {
    if (run.target?.provider !== 'openrouter') continue;
    let sum = 0;
    let known = 0;
    let missing = 0;
    for (const c of run.cases || []) {
      const g = c.providerGenerationId ? byId.get(String(c.providerGenerationId)) : null;
      if (g && typeof g.total_cost === 'number') { sum += g.total_cost; known += 1; if (g.provider_name) providerNames.add(g.provider_name); }
      else missing += 1;
    }
    run.cost = run.cost || {};
    run.cost.actualBilledUsd = Math.round(sum * 1e6) / 1e6;
    run.cost.actualBasis = `OpenRouter generation endpoint; ${known} generation(s) reported, ${missing} without an id (excluded, so this is a floor)`;
    run.cost.actualProviderNames = [...new Set((run.cases || []).map((c) => c.providerGenerationId && byId.get(String(c.providerGenerationId))?.provider_name).filter(Boolean))];
    actualTotal += sum;
  }
  for (const t of report.ttft || []) {
    if (t.target?.provider !== 'openrouter') continue;
    const g = t.providerGenerationId ? byId.get(String(t.providerGenerationId)) : null;
    if (g && typeof g.total_cost === 'number') {
      t.cost = { ...(t.cost || {}), actualBilledUsd: g.total_cost, actualBasis: 'OpenRouter generation endpoint', actualProviderName: g.provider_name ?? null };
      if (g.provider_name) providerNames.add(g.provider_name);
      actualTotal += g.total_cost;
    }
  }
  report.openRouterActualCosts = {
    generationsRequested: allIds.length,
    generationsReported: results.filter((r) => typeof r.total_cost === 'number').length,
    actualTotalUsd: Math.round(actualTotal * 1e6) / 1e6,
    providerNames: [...providerNames],
    results,
    note: 'Completed generations only. A timed-out call without a generation id is excluded, so the figure is a floor, not a final invoice.',
  };
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log(`${TAG} actual OpenRouter total: $${report.openRouterActualCosts.actualTotalUsd} (${report.openRouterActualCosts.generationsReported}/${allIds.length} reported); providers=${[...providerNames].join(', ') || 'not reported'}`);
} finally {
  if (session) await stopTauriSession(session, { cleanupTimeoutMs: 30000 }).catch(() => {});
}
