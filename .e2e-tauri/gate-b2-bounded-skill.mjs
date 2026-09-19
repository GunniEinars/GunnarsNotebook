/**
 * Gate B2 — direct bounded-inference benchmark.
 *
 * The full-Atlas question is settled: the local 4B does not select `run_skill`
 * (0/16, see ATLAS_EVOLUTION_PLAN.md). This harness measures the OTHER half —
 * whether the 4B can do useful professional reasoning once the APPLICATION has
 * handled identity, retrieval, capability selection and validation.
 *
 * It therefore never asks the model to choose anything. It clicks the
 * deterministic "RFI Impact Review" action on a project page, which goes
 * UI → trusted project id → runSkill() → registry → validation → the Skill's own
 * bounded prompt → local qwen3.5:4b. The production validators (schema, exact
 * coverage, reference validity, enum) run unchanged.
 *
 * A logging proxy sits in front of the app-managed llama-server so the EXACT
 * bounded prompt and reply are captured for independent judgement.
 *
 * Requires: a release build of the app, msedgedriver + tauri-driver, and the
 * production GGUF (the app starts its own llama-server).
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, rmSync, readdirSync } from 'node:fs';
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
const TEMP_DB = join(os.tmpdir(), `gn_gate_b2_${process.pid}.db`);

const TD_PORT = 4448;
const NATIVE_PORT = 4449;
const PROXY_PORT = 8081;
const PROXY = `http://127.0.0.1:${PROXY_PORT}`;
const UPSTREAM = 'http://127.0.0.1:8080';
const SAMPLES_PER_CASE = Number(process.env.GATE_B2_SAMPLES || 3);
const ONLY_CASE = process.env.GATE_B2_ONLY || '';
const CASE_TIMEOUT_MS = Number(process.env.GATE_B2_CASE_TIMEOUT_MS || 900000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86_400_000;

const results = [];
function record(entry) { results.push(entry); }

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function navigateToProject(driver, id, name) {
  await driver.executeScript(`window.location.hash = '#/projects/${id}';`);
  await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(name)})]`)), 20000,
    `ProjectDetail did not render for "${name}"`);
}

async function cardText(driver) {
  return await driver.executeScript(`
    const btns = [...document.querySelectorAll('button')];
    const b = btns.find((x) => x.textContent.includes('RFI Impact Review') || x.textContent.includes('Deadline Review'));
    if (!b) return '';
    let el = b;
    for (let i = 0; i < 6 && el; i++) el = el.parentElement;
    return el ? el.innerText : '';
  `);
}

async function clickAction(driver, label) {
  const btn = await driver.wait(until.elementLocated(By.xpath(`//button[contains(., ${JSON.stringify(label)})]`)), 20000,
    `deterministic action button "${label}" not found`);
  await driver.wait(until.elementIsVisible(btn), 10000, `"${label}" not visible`);
  await btn.click();
}

const proxy = {
  reset: () => fetch(`${PROXY}/__proxy__/reset`, { method: 'POST' }).then((r) => r.text()),
  dump: () => fetch(`${PROXY}/__proxy__/dump`).then((r) => r.json()),
};

async function seedProject(driver, name) {
  return await invoke(driver, 'project_create', { data: { name, status: 'active' } });
}
async function seedTask(driver, projectId, title, offsetDays, status = 'todo') {
  return await invoke(driver, 'task_create', { data: { title, projectId, status, dueDate: Date.now() + offsetDays * DAY } });
}
async function seedRfi(driver, projectId, rfiNo, subject, offsetDays = 20) {
  return await invoke(driver, 'rfi_create', { data: { projectId, rfiNo, subject, status: 'under_review', responseDue: Date.now() + offsetDays * DAY } });
}
async function link(driver, projectId, rfiId, taskId) {
  return await invoke(driver, 'entity_link_create', { data: { projectId, fromType: 'rfi', fromId: rfiId, toType: 'task', toId: taskId, relation: 'affects', note: '' } });
}

/** Parse the ids the model was actually GIVEN, from the captured prompt. */
function idsInPrompt(text) {
  return [...String(text).matchAll(/id:\s*([0-9a-fA-F-]{36})/g)].map((m) => m[1]);
}

function analyse(captured, knownRfiIds, knownTaskIds, caseName) {
  if (!captured) return { structural: 'no_bounded_request_captured' };
  const req = captured.request || {};
  const messages = Array.isArray(req.messages) ? req.messages : [];
  const allPromptText = messages.map((m) => m.content).join('\n');
  const sentRfis = [...new Set(idsInPrompt(allPromptText))].filter((id) => knownRfiIds.includes(id));
  const sentTasks = [...new Set(idsInPrompt(allPromptText))].filter((id) => knownTaskIds.includes(id));

  const resp = captured.response || {};
  const content = resp?.choices?.[0]?.message?.content ?? '';
  let parsed = null;
  try { parsed = JSON.parse(String(content).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()); } catch { /* handled below */ }

  const out = {
    structural: 'unknown',
    sentRfis: sentRfis.length,
    sentTasks: sentTasks.length,
    findings: null,
    coverageComplete: null,
    duplicate: null,
    unknownIds: null,
    enumValid: null,
    promptChars: allPromptText.length,
    outputChars: String(content).length,
    inferenceMs: captured.ms,
    rawTail: String(content).slice(0, 400),
  };

  if (!parsed || !Array.isArray(parsed.findings)) { out.structural = 'malformed_json'; return out; }

  const ids = parsed.findings.map((f) => f.rfiId);
  out.findings = parsed.findings.length;
  out.coverageComplete = out.findings === sentRfis.length;
  out.duplicate = new Set(ids).size !== ids.length;
  out.unknownIds = ids.filter((id) => !sentRfis.includes(id));
  out.enumValid = parsed.findings.every((f) => ['none', 'watch', 'material'].includes(f.impact));
  const badTaskRefs = parsed.findings.flatMap((f) => Array.isArray(f.affectedTaskIds) ? f.affectedTaskIds : [])
    .filter((id) => !sentTasks.includes(id));

  if (!out.coverageComplete) out.structural = 'incomplete_coverage';
  else if (out.duplicate) out.structural = 'duplicate_rfi';
  else if (out.unknownIds.length) out.structural = 'unknown_rfi_id';
  else if (!out.enumValid) out.structural = 'bad_enum';
  else if (badTaskRefs.length) out.structural = 'unknown_task_id';
  else out.structural = 'valid';

  out.case = caseName;
  return out;
}

async function main() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push('msedgedriver');
  if (!existsSync(APP_EXE)) missing.push('app exe');
  if (!existsSync(TAURI_DRIVER)) missing.push('tauri-driver');
  if (missing.length) { console.error('[gate-b2] missing: ' + missing.join(', ')); process.exit(2); }
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  console.log('[gate-b2] starting logging proxy ...');
  const proxyProc = spawn(process.execPath, [join(HERE, 'llama-logging-proxy.mjs')], {
    env: { ...process.env, PROXY_PORT: String(PROXY_PORT), PROXY_UPSTREAM: UPSTREAM },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  console.log('[gate-b2] starting tauri-driver (app points at the proxy) ...');
  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: PROXY },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(2500);

  let driver = null;
  try {
    const caps = new Capabilities();
    caps.set('tauri:options', { application: APP_EXE });
    caps.setBrowserName('wry');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
    await driver.wait(async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'UI did not mount');
    console.log('[gate-b2] UI mounted \u2713');

    let healthy = false;
    for (let i = 0; i < 60; i++) {
      try { const h = await fetch(`${PROXY}/health`); if ((await h.json()).status === 'ok') { healthy = true; break; } } catch { /* not up */ }
      await sleep(2000);
    }
    if (!healthy) throw new Error('llama-server never became healthy through the proxy');
    console.log('[gate-b2] app-managed llama-server healthy through the proxy \u2713\n');

    // ---- seed the five case datasets -------------------------------------
    const cases = [];
    {
      const p = await seedProject(driver, 'B2 — Einfalt');
      const t = await seedTask(driver, p.id, 'Frágangur lóðar', 6);
      const r = await seedRfi(driver, p.id, 'RFI-S01', 'Fyrirspurn um girðingu');
      cases.push({ name: 'simple', project: p, rfiIds: [r.id], taskIds: [t.id], expect: 'any' });
    }
    {
      const p = await seedProject(driver, 'B2 — Blandað');
      const tNear = await seedTask(driver, p.id, 'Steypuvinna í kjallara', 4);
      const tOther = await seedTask(driver, p.id, 'Málun innandyra', 10);
      const tDone = await seedTask(driver, p.id, 'Gamalt verk (lokið)', -20, 'done');
      const r1 = await seedRfi(driver, p.id, 'RFI-M01', 'Steypa í varðveisluhúsi — steypukrafa ósvarað', 2);
      const r2 = await seedRfi(driver, p.id, 'RFI-M02', 'Lýsing á gluggum í anddyri', 25);
      await link(driver, p.id, r1.id, tNear.id);
      await link(driver, p.id, r1.id, tDone.id);
      cases.push({ name: 'mixed', project: p, rfiIds: [r1.id, r2.id], taskIds: [tNear.id, tOther.id, tDone.id], materialRfi: r1.id, noneRfi: r2.id, expect: 'mixed' });
    }
    {
      const p = await seedProject(driver, 'B2 — Áhrif');
      const t = await seedTask(driver, p.id, 'Uppsteypa grunns', 3);
      const r1 = await seedRfi(driver, p.id, 'RFI-MAT', 'Styrkleikakrafa steypu ósvarað — blokkar steypu', 1);
      const r2 = await seedRfi(driver, p.id, 'RFI-T02', 'Litur á málningu í bílskúr', 28);
      await link(driver, p.id, r1.id, t.id);
      cases.push({ name: 'material', project: p, rfiIds: [r1.id, r2.id], taskIds: [t.id], materialRfi: r1.id, expect: 'material' });
    }
    {
      const p = await seedProject(driver, 'B2 — Ekkert áhrif');
      const r1 = await seedRfi(driver, p.id, 'RFI-N01', 'Almennt fyrirspurn um efnisval', 20);
      const r2 = await seedRfi(driver, p.id, 'RFI-N02', 'Fyrirspurn um lit á málningu', 30);
      cases.push({ name: 'no-material', project: p, rfiIds: [r1.id, r2.id], taskIds: [], expect: 'none' });
    }
    {
      const p = await seedProject(driver, 'B2 — Mörk');
      const t = await seedTask(driver, p.id, 'Uppsteypa grunns', 5);
      const rfiIds = [];
      for (let i = 1; i <= 16; i++) {
        const r = await seedRfi(driver, p.id, `RFI-C${String(i).padStart(2, '0')}`, `Fyrirspurn nr ${i} um framkvæmd`, 10 + i);
        rfiIds.push(r.id);
      }
      cases.push({ name: 'upper-bound', project: p, rfiIds, taskIds: [t.id], expect: 'cap' });
    }
    console.log(`[gate-b2] seeded ${cases.length} case datasets \u2713\n`);

    // ---- run ------------------------------------------------------------
    for (const c of cases) {
      if (ONLY_CASE && c.name !== ONLY_CASE) continue;
      await navigateToProject(driver, c.project.id, c.project.name);
      for (let s = 1; s <= SAMPLES_PER_CASE; s++) {
        await proxy.reset();
        const t0 = Date.now();
        await clickAction(driver, 'RFI Impact Review');

        // Completion signal = THIS run's own bounded model call returning. The
        // outcome panel persists across clicks, so "the card text changed" is
        // not a valid signal when two runs render the same outcome.
        const isBounded = (r) => {
          const c = Array.isArray(r?.request?.messages) ? r.request.messages.map((m) => m.content).join('\n') : '';
          return c.includes('construction-RFI impact classifier');
        };
        let captured = null;
        while (Date.now() - t0 < CASE_TIMEOUT_MS) {
          await sleep(2000);
          const dump = await proxy.dump();
          const bounded = (dump.records || []).filter(isBounded);
          if (bounded.length) { captured = bounded[bounded.length - 1]; break; }
        }
        await sleep(1500); // let the executor validate + render
        const after = await cardText(driver);
        const seconds = (Date.now() - t0) / 1000;
        const rendered = /may materially affect/i.test(after)
          ? 'rendered_material'
          : /none material/i.test(after)
            ? 'rendered_none'
            : /Could not run the review/i.test(after)
              ? 'rendered_failure'
              : captured
                ? 'no_outcome'
                : 'no_model_call';

        const a = analyse(captured, c.rfiIds, c.taskIds, c.name);

        record({ case: c.name, sample: s, seconds: Math.round(seconds), rendered, ...a, expect: c.expect, materialRfi: c.materialRfi, noneRfi: c.noneRfi });
        console.log(`[gate-b2]   ${c.name}#${s}: ${seconds.toFixed(0)}s  ${rendered}  structural=${a.structural}  coverage=${a.findings}/${a.sentRfis}  prompt=${a.promptChars}ch out=${a.outputChars}ch`);
      }
    }
  } catch (err) {
    console.error('\n[gate-b2] run error:', err?.message || err);
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
    try { proxyProc.kill(); } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

    console.log('\n[gate-b2] ================= RESULTS =================');
    for (const r of results) {
      console.log(`[gate-b2] ${r.case.padEnd(12)} #${r.sample}  ${String(r.seconds).padStart(4)}s  ${String(r.rendered).padEnd(16)} ${String(r.structural).padEnd(20)} coverage=${r.findings}/${r.sentRfis} prompt=${r.promptChars} out=${r.outputChars}`);
    }
    const valid = results.filter((r) => r.structural === 'valid');
    console.log(`[gate-b2] structurally VALID: ${valid.length}/${results.length}`);
    console.log(`[gate-b2] rendered material: ${results.filter((r) => r.rendered === 'rendered_material').length}  none: ${results.filter((r) => r.rendered === 'rendered_none').length}  failure: ${results.filter((r) => r.rendered === 'rendered_failure').length}`);
    const secs = results.map((r) => r.seconds).sort((a, b) => a - b);
    if (secs.length) console.log(`[gate-b2] latency: min ${secs[0]}s  median ${secs[Math.floor(secs.length / 2)]}s  max ${secs[secs.length - 1]}s`);
    console.log('[gate-b2] per-case usefulness inputs:');
    for (const name of ['simple', 'mixed', 'material', 'no-material', 'upper-bound']) {
      const rows = results.filter((r) => r.case === name);
      console.log(`[gate-b2]   ${name}: ${JSON.stringify(rows.map((r) => ({ s: r.sample, struct: r.structural, find: r.findings, sent: r.sentRfis, sec: r.seconds })))}`);
      const raw = rows.find((r) => r.rawTail);
      if (raw) console.log(`[gate-b2]     raw sample: ${JSON.stringify(raw.rawTail.slice(0, 220))}`);
    }
  }
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
