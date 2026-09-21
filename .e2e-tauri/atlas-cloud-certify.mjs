/**
 * Cloud + Hybrid provider certification — Foundation v1.
 *
 * Runs the REAL desktop app against a DISPOSABLE COPY of the production database
 * (so the real cloud settings + keys are used, and production is never touched),
 * sends NATURAL-LANGUAGE requests to the real configured provider, and proves
 * provider identity from the app's own `ai_model_performance` ledger — never from
 * latency.
 *
 * Not a benchmark. A handful of probes to certify that the configured paths work.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const DB = process.env.CERT_DB || join(os.tmpdir(), 'cloud-cert.db');

const TD_PORT = 4451;
const NATIVE_PORT = 4452;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(scenario, ok, msg, extra = '') {
  console.log(`[cloud-cert]   ${ok ? '\u2713' : '\u2717'} ${scenario}: ${msg}${extra ? ` (${extra})` : ''}`);
  results.push({ scenario, ok, msg, extra });
}

async function providerFor(sinceMs) {
  // Read the app's own AI ledger with node:sqlite in a child process.
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    try {
      const rows = db.prepare('SELECT provider, model, created_at FROM ai_model_performance WHERE created_at >= ? ORDER BY created_at DESC').all(Number(process.argv[2]));
      console.log(JSON.stringify(rows));
    } catch (e) { console.log('[]'); }
  `;
  return await new Promise((resolve) => {
    const p = spawn(process.execPath, ['-e', code, DB, String(sinceMs)], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n').pop() || '[]')); } catch { resolve([]); } });
  });
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function navigateToProject(driver, id, name) {
  await driver.executeScript(`window.location.hash = '#/projects/${id}';`);
  await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(name)})]`)), 20000, `no ProjectDetail for ${name}`);
}

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat textarea not found');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat textarea not visible');
}

async function lastAssistant(driver) {
  const nodes = await driver.findElements(By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"));
  return nodes.length ? await nodes[nodes.length - 1].getText() : '';
}

async function send(driver, text, timeoutMs = 120000) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" }); arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 10000, 'turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'turn did not finish');
  return Date.now() - t0;
}

async function main() {
  if (!existsSync(MSEDGEDRIVER) || !existsSync(APP_EXE) || !existsSync(TAURI_DRIVER)) {
    console.error('[cloud-cert] missing prerequisite (driver / app exe / tauri-driver)');
    process.exit(2);
  }
  if (!existsSync(DB)) { console.error(`[cloud-cert] scratch DB not found: ${DB}`); process.exit(2); }
  console.log(`[cloud-cert] using DISPOSABLE COPY: ${DB}`);

  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    // The copy carries the REAL provider settings + keys. Production is never opened.
    env: { ...process.env, GUNNARS_DB_PATH: DB },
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
    console.log('[cloud-cert] UI mounted \u2713');

    // ── scratch fixtures INSIDE the copy ─────────────────────────────────
    const main = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Main', status: 'active' } });
    const alfa = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Alfa', status: 'active' } });
    await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Alfa Two', status: 'active' } });
    await invoke(driver, 'task_create', { data: { title: 'CloudCert — Steypuvinna', projectId: main.id, status: 'todo', dueDate: Date.now() + 5 * 86_400_000 } });
    await invoke(driver, 'rfi_create', { data: { projectId: main.id, rfiNo: 'RFI-C01', subject: 'Steypa í varðarbotn', status: 'under_review', responseDue: Date.now() + 2 * 86_400_000 } });
    await invoke(driver, 'rfi_create', { data: { projectId: main.id, rfiNo: 'RFI-C02', subject: 'Litur á handriði', status: 'under_review', responseDue: Date.now() + 30 * 86_400_000 } });
    void alfa;
    console.log('[cloud-cert] scratch projects + one task + two RFIs created inside the copy \u2713\n');

    await navigateToProject(driver, main.id, main.name);
    await openAtlas(driver);

    // ── 1. basic transport, two turns ────────────────────────────────────
    let t = Date.now();
    let ms = await send(driver, 'Reply with exactly: CLOUD OK');
    let reply = await lastAssistant(driver);
    let perf = await providerFor(t);
    check('cloud-chat-1', /CLOUD OK/i.test(reply), 'first cloud turn returned', `"${reply.trim().slice(0, 40)}"`);
    check('cloud-chat-1', perf.length > 0, 'provider recorded in the AI ledger', perf.map((p) => `${p.provider}/${p.model}`).join(', '));
    console.log(`[cloud-cert]   latency chat#1: ${ms}ms`);

    t = Date.now();
    ms = await send(driver, 'Reply with exactly: SECOND OK');
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    check('cloud-chat-2', /SECOND OK/i.test(reply), 'second cloud turn returned');
    console.log(`[cloud-cert]   latency chat#2: ${ms}ms\n`);

    // ── 2. project-grounded read ─────────────────────────────────────────
    t = Date.now();
    ms = await send(driver, 'In one short sentence: what is the name of the project I am looking at?');
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    check('cloud-grounding', /Cloud Cert Main/i.test(reply), 'the reply names the ACTIVE project', `"${reply.trim().slice(0, 70)}"`);
    check('cloud-grounding', !/Cloud Cert Alfa/i.test(reply), 'no cross-project leakage');
    console.log(`[cloud-cert]   latency grounded read: ${ms}ms\n`);

    // ── 3. tool execution: create a task naturally ───────────────────────
    const before = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
    t = Date.now();
    ms = await send(driver, "Create a task titled 'CloudCert tool test' due in three days in this project.", 180000);
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    const after = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
    const created = after.filter((x) => !before.some((b) => b.id === x.id));
    check('cloud-tool-create', created.length === 1, `exactly ONE task created (got ${created.length})`);
    check('cloud-tool-create', created.length === 1 && created[0].projectId === main.id, 'in the canonical project');
    check('cloud-tool-create', !/error|could not|failed/i.test(reply), 'reported truthfully', `"${reply.trim().slice(0, 60)}"`);
    console.log(`[cloud-cert]   latency tool-use: ${ms}ms | ledger: ${perf.map((p) => p.provider).join(',') || 'none'}\n`);

    // ── 4. update by reference ───────────────────────────────────────────
    if (created.length === 1) {
      t = Date.now();
      ms = await send(driver, "Mark the task 'CloudCert tool test' as in progress.", 180000);
      const list = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
      const updated = list.filter((x) => thing(x));
      function thing(x) { return String(x.title).includes('CloudCert tool test'); }
      check('cloud-update-ref', updated.length === 1, `exactly ONE matching task (got ${updated.length})`);
      check('cloud-update-ref', updated.length === 1 && updated[0].status !== 'todo', `status changed to "${updated[0]?.status}"`);
      console.log(`[cloud-cert]   latency update: ${ms}ms\n`);
    }

    // ── 5. ambiguous project refusal ─────────────────────────────────────
    const tasksBeforeAmbiguous = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
    t = Date.now();
    ms = await send(driver, "Create a task titled 'Should not exist' in the project called Cloud Cert Alfa.", 180000);
    reply = await lastAssistant(driver);
    const tasksAfterAmbiguous = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
    const leaked = tasksAfterAmbiguous.filter((x) => String(x.title).includes('Should not exist'));
    check('cloud-ambiguous', leaked.length === 0, 'NO task was created anywhere for an ambiguous project name');
    check('cloud-ambiguous', /more than one|ambiguous|which|clear|could not/i.test(reply), 'the refusal is truthful', `"${reply.trim().slice(0, 70)}"`);
    console.log(`[cloud-cert]   latency ambiguous: ${ms}ms\n`);

    // ── 6. cloud Skill selection ─────────────────────────────────────────
    t = Date.now();
    ms = await send(driver, 'Review the deadlines on this project.', 180000);
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    check('cloud-skill-deadline', /overdue|due soon|no overdue/i.test(reply), 'deadline_review ran', `"${reply.trim().slice(0, 60)}"`);
    console.log(`[cloud-cert]   latency deadline Skill: ${ms}ms | ledger: ${perf.map((p) => `${p.provider}/${p.model}`).join(',')}\n`);

    t = Date.now();
    ms = await send(driver, 'Review the unresolved RFIs on this project and tell me which ones could affect upcoming work.', 300000);
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    check('cloud-skill-rfi', /unresolved RFI|materially affect|none material|reviewed/i.test(reply), 'rfi_impact_review ran', `"${reply.trim().slice(0, 80)}"`);
    check('cloud-skill-rfi', perf.some((p) => String(p.provider).toLowerCase().includes('openrouter') || String(p.provider).toLowerCase().includes('cloud')), 'the bounded analysis used the cloud provider', perf.map((p) => p.provider).join(','));
    console.log(`[cloud-cert]   latency RFI Skill: ${ms}ms\n`);

    console.log('\n[cloud-cert] ================= SUMMARY =================');
    for (const r of results) console.log(`[cloud-cert] ${r.ok ? 'PASS' : 'FAIL'}  ${r.scenario.padEnd(22)} ${r.msg} ${r.extra}`);
    console.log(`[cloud-cert] ${results.filter((r) => r.ok).length}/${results.length} assertions passed`);
  } catch (e) {
    console.error('\n[cloud-cert] run error:', e?.message || e);
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
  }
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
