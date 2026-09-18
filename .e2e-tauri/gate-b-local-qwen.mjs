/**
 * Gate B - the real local model, not a stand-in.
 *
 * Boots the actual release app against the REAL `llama-server` (started
 * separately with the production launch args from
 * `llama_server_manager::build_server_command`) on 127.0.0.1:8080, through the
 * SAME production prompt assembly / tool catalogue / routing / executor the app
 * uses every day. Nothing here is mocked: the only difference from normal use
 * is the isolated temp database and the scripted set of requests.
 *
 * Three questions, one run:
 *   B1 tool selection - can qwen3.5:4b pick `run_skill` from ordinary phrasing?
 *   B2 bounded inference - can it complete `rfi_impact_review` under the strict
 *      coverage contract (exactly one finding per supplied RFI)?
 *   latency - how long does an interactive turn actually take on this CPU?
 *
 * The B1 coverage validator stays ENABLED. If the model omits a finding, that
 * run FAILED - it is never read as `impact: none`. Bad output is evidence.
 *
 * Requirements: llama-server already listening on :8080 (the caller starts it).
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
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_gate_b_${process.pid}.db`);

const TD_PORT = 4446;
const NATIVE_PORT = 4447;
const LLAMA = process.env.GATE_B_LLAMA_URL || 'http://127.0.0.1:8080';
const TURN_TIMEOUT_MS = Number(process.env.GATE_B_TURN_TIMEOUT_MS || 600000);
const MAX_TURNS = Number(process.env.GATE_B_MAX_TURNS || 999);
// Sustained CPU inference throttles this machine (prefill drops ~27 -> ~17 tok/s),
// and the app's own TTF watchdog assumes 30 tok/s, so back-to-back turns get
// aborted before the first token. Two mitigations, both honest: a fresh
// conversation per probe (small prefill, so the turn can finish) and a cooldown
// so the CPU is not measured while heat-soaked.
const COOLDOWN_MS = Number(process.env.GATE_B_COOLDOWN_MS || 25000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 86_400_000;

// ── results ────────────────────────────────────────────────────────────────
const results = [];
function record(entry) {
  results.push(entry);
  const mark = entry.ok ? '\u2713' : '\u2717';
  console.log(`[gate-b]   ${mark} ${entry.label}  (${entry.seconds}s)  -> ${entry.classification}`);
}

function classify(reply) {
  const t = reply || '';
  if (/did not respond in time|model produced an empty response/i.test(t)) return 'ttf_timeout';
  if (/Overdue \(|Due soon \(|No overdue or near-term obligations/i.test(t)) return 'deadline_review';
  if (/unresolved RFI\(s\)|may materially affect|Reviewed \d+ unresolved RFI/i.test(t)) return 'rfi_impact_review';
  if (/Could not run|could not be resolved|could not find a project/i.test(t)) return 'skill_failed';
  if (/Nothing was changed/i.test(t)) return 'refused';
  return 'prose';
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat textarea not visible');
}

async function navigateToProject(driver, id, name) {
  await driver.executeScript(`window.location.hash = '#/projects/${id}';`);
  await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(name)})]`)), 15000,
    `ProjectDetail did not render for "${name}"`);
}

// Fresh conversation per probe: the same reset the panel's own "Clear" button
// performs (`agentController.clearContext`), driven through IPC + localStorage
// + a reload so the in-memory store rehydrates empty. Keeps prefill small
// enough that a throttled CPU still produces a first token inside the app's own
// TTF budget.
async function resetConversation(driver) {
  try { await invoke(driver, 'conversation_delete', { id: 'default-main-chat' }); } catch { /* may not exist */ }
  await driver.executeScript("try { localStorage.removeItem('conversation_default-main-chat'); } catch (e) {}");
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'app UI did not remount after conversation reset');
}

async function sendChatMessage(driver, text) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat textarea not visible before send');
  await ta.click();
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 10000, 'chat turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, TURN_TIMEOUT_MS, 'chat turn did not finish');
  return (Date.now() - t0) / 1000;
}

async function lastAssistantMessageText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  if (nodes.length === 0) return '';
  return await nodes[nodes.length - 1].getText();
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push('msedgedriver');
  if (!existsSync(APP_EXE)) missing.push('app exe');
  if (!existsSync(TAURI_DRIVER)) missing.push('tauri-driver');
  if (missing.length) { console.error('[gate-b] missing: ' + missing.join(', ')); process.exit(2); }
}

async function seedProject(driver, name) {
  return await invoke(driver, 'project_create', { data: { name, status: 'active' } });
}
async function seedTask(driver, projectId, title, offsetDays, status = 'todo') {
  return await invoke(driver, 'task_create', { data: { title, projectId, status, dueDate: Date.now() + offsetDays * DAY } });
}
async function seedRfi(driver, projectId, rfiNo, subject, offsetDays = 20, status = 'under_review') {
  return await invoke(driver, 'rfi_create', { data: { projectId, rfiNo, subject, status, responseDue: Date.now() + offsetDays * DAY } });
}
async function link(driver, projectId, fromId, toId, relation = 'affects') {
  return await invoke(driver, 'entity_link_create', { data: { projectId, fromType: 'rfi', fromId, toType: 'task', toId, relation, note: '' } });
}

// ── B1 probes: ordinary phrasing, both skills, IS + EN ─────────────────────
const DEADLINE_PROMPTS = [
  'Review the deadlines on this project.',
  'What needs my attention over the next two weeks?',
  'Check overdue and upcoming obligations.',
  'Fara yfir fresti á þessu verkefni.',
  'Hvað þarf að athuga næstu tvær vikur?',
  'Athugaðu áfallna og væntanlega fresti.',
  'Which deadlines are slipping?',
  'Er eitthvað á tímaáætluninni sem er í vandræðum?',
];
const RFI_PROMPTS = [
  'Review unresolved RFIs and tell me which could affect work in the next 14 days.',
  'Are any open RFIs a risk to upcoming work?',
  'Check the RFIs on this project for schedule impact.',
  'Fara yfir ósvaraðar upplýsingabeiðnir og segja mér hvaða gætu haft áhrif næstu 14 daga.',
  'Eru einhverjar opnar upplýsingabeiðnir áhætta fyrir komandi verk?',
  'Skoðaðu upplýsingabeiðnir á þessu verkefni m.t.t. áhrifa á tímaáætlun.',
  'Do any unanswered RFIs threaten the near-term programme?',
  'Greindu áhrif ósvaraðra upplýsingabeiðna á næstu verk.',
];

async function probe(driver, project, prompt, phase, expect) {
  await resetConversation(driver);
  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);
  const seconds = await sendChatMessage(driver, prompt);
  const reply = await lastAssistantMessageText(driver);
  const classification = classify(reply);
  record({ phase, label: prompt.slice(0, 48), seconds: Math.round(seconds), classification, ok: classification === expect, reply: reply.slice(0, 200) });
  await sleep(COOLDOWN_MS);
  return classification;
}

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  try {
    const h = await fetch(`${LLAMA}/health`);
    const hj = await h.json();
    if (hj.status === 'ok') {
      console.warn('[gate-b] NOTE: a llama-server is ALREADY running. Production behaviour is for the APP to start and own it (main.rs ensure_llama_server_started), and it kills stale llama-server.exe first — a pre-started one will be replaced.');
    }
  } catch {
    // Expected: the app will start it. Confirmed below.
  }

  console.log('[gate-b] starting tauri-driver ...');
  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    // NO GNN_LLAMA_BASE_URL override: the app talks to the real local server on
    // 8080 exactly as it does in production. Isolated DB only.
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB },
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
    console.log('[gate-b] UI mounted \u2713');

    // The app owns the server now. Wait for it (it loads the GGUF then health-checks).
    let healthy = false;
    for (let i = 0; i < 60; i++) {
      try {
        const h = await fetch(`${LLAMA}/health`);
        if ((await h.json()).status === 'ok') { healthy = true; break; }
      } catch { /* not up yet */ }
      await sleep(2000);
    }
    if (!healthy) throw new Error('the app never brought llama-server up on :8080 — cannot run Gate B');
    let modelPath = '(unknown)';
    try {
      const p = await (await fetch(`${LLAMA}/props`)).json();
      modelPath = p.model_path || p.default_generation_settings?.model || '(not reported)';
    } catch { /* /props unavailable */ }
    console.log(`[gate-b] app-managed llama-server healthy on :8080 \u2713`);
    console.log(`[gate-b] model_path=${modelPath}`);
    if (!/Qwen3\.5-4B/i.test(String(modelPath))) {
      console.warn('[gate-b] WARNING: model_path does not look like Qwen3.5-4B — results may not be the production model.');
    }
    console.log('');

    // ---- seed representative datasets ------------------------------------
    const P = {};
    // P.main - near-term work + an RFI that credibly blocks it + a DONE task linked to it
    P.main = await seedProject(driver, 'Gate B — Framkvæmd');
    const tPour = await seedTask(driver, P.main.id, 'Steypuvinna í kjallara', 4);
    await seedTask(driver, P.main.id, 'Málun innandyra', 10);
    const tDone = await seedTask(driver, P.main.id, 'Gamalt verk (lokið)', -20, 'done');
    const rMat = await seedRfi(driver, P.main.id, 'RFI-B01', 'Steypa í varðveisluhúsi — steypukrafa ósvarað', 2);
    await seedRfi(driver, P.main.id, 'RFI-B02', 'Lýsing á gluggum í anddyri', 25);
    await link(driver, P.main.id, rMat.id, tPour.id);
    await link(driver, P.main.id, rMat.id, tDone.id);

    // P.none - unresolved RFIs, NO near-term work at all
    P.none = await seedProject(driver, 'Gate B — Engin nálæg vinna');
    await seedRfi(driver, P.none.id, 'RFI-N01', 'Almennt fyrirspurn um efnisval', 20);
    await seedRfi(driver, P.none.id, 'RFI-N02', 'Fyrirspurn um lit á málningu', 30);

    // P.simple - one RFI, one unrelated near-term task
    P.simple = await seedProject(driver, 'Gate B — Einfalt');
    await seedTask(driver, P.simple.id, 'Frágangur lóðar', 6);
    await seedRfi(driver, P.simple.id, 'RFI-S01', 'Fyrirspurn um girðingu', 15);

    // P.bound - 16 unresolved RFIs: exceeds the deterministic MAX_RFIS cap (15)
    P.bound = await seedProject(driver, 'Gate B — Mörk');
    await seedTask(driver, P.bound.id, 'Uppsteypa grunns', 5);
    for (let i = 1; i <= 16; i++) {
      await seedRfi(driver, P.bound.id, `RFI-C${String(i).padStart(2, '0')}`, `Fyrirspurn nr ${i} um framkvæmd`, 10 + i);
    }
    console.log(`[gate-b] seeded 4 projects (main/none/simple/bound) with real IPC writes \u2713\n`);

    await navigateToProject(driver, P.main.id, P.main.name);
    await openAtlasPanel(driver);

    // ---- B1 tool selection ------------------------------------------------
    console.log('[gate-b] === B1: tool selection (deadline_review prompts) ===');
    let turns = 0;
    for (const prompt of DEADLINE_PROMPTS) {
      if (turns >= MAX_TURNS) break;
      await probe(driver, P.main, prompt, 'B1-deadline', 'deadline_review');
      turns++;
    }

    console.log('\n[gate-b] === B1: tool selection (rfi_impact_review prompts) ===');
    for (const prompt of RFI_PROMPTS) {
      if (turns >= MAX_TURNS) break;
      await probe(driver, P.main, prompt, 'B1-rfi', 'rfi_impact_review');
      turns++;
    }

    // ---- B2 bounded inference across the datasets -------------------------
    console.log('\n[gate-b] === B2: rfi_impact_review across controlled datasets ===');
    const B2 = [
      { label: 'simple', project: P.simple, prompt: 'Review unresolved RFIs and tell me which could affect work in the next 14 days.' },
      { label: 'mixed/material (done task linked)', project: P.main, prompt: 'Are any open RFIs a risk to upcoming work?' },
      { label: 'no-material', project: P.none, prompt: 'Check the RFIs on this project for schedule impact.' },
      { label: 'upper-bound (16 RFIs > MAX_RFIS 15)', project: P.bound, prompt: 'Fara yfir ósvaraðar upplýsingabeiðnir og segja mér hvaða gætu haft áhrif næstu 14 daga.' },
    ];
    for (const c of B2) {
      if (turns >= MAX_TURNS) break;
      await probe(driver, c.project, c.prompt, `B2-${c.label}`, 'rfi_impact_review');
      turns++;
    }
  } catch (err) {
    console.error('\n[gate-b] run error:', err?.message || err);
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

    console.log('\n[gate-b] ================= RESULTS =================');
    for (const r of results) {
      console.log(`[gate-b] ${r.ok ? 'PASS' : 'FAIL'}  ${r.phase.padEnd(42)} ${String(r.seconds).padStart(4)}s  ${r.classification}`);
      if (!r.ok && r.reply) console.log(`[gate-b]        reply: ${JSON.stringify(r.reply)}`);
    }
    const byPhase = (p) => results.filter((r) => r.phase.startsWith(p));
    for (const p of ['B1-deadline', 'B1-rfi']) {
      const rows = byPhase(p);
      const good = rows.filter((r) => r.ok).length;
      const timedOut = rows.filter((r) => r.classification === 'ttf_timeout').length;
      const tally = rows.reduce((acc, r) => { acc[r.classification] = (acc[r.classification] || 0) + 1; return acc; }, {});
      console.log(`[gate-b] ${p}: ${good}/${rows.length} correct tool selection  (${timedOut} aborted by TTF)  ${JSON.stringify(tally)}`);
    }
    const b2 = byPhase('B2');
    const b2tally = b2.reduce((acc, r) => { acc[r.classification] = (acc[r.classification] || 0) + 1; return acc; }, {});
    console.log(`[gate-b] B2: ${b2.filter((r) => r.ok).length}/${b2.length} schema-valid+covered  ${JSON.stringify(b2tally)}`);
    const secs = results.map((r) => r.seconds).sort((a, b) => a - b);
    if (secs.length) {
      console.log(`[gate-b] latency: min ${secs[0]}s  median ${secs[Math.floor(secs.length / 2)]}s  max ${secs[secs.length - 1]}s`);
    }
  }
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
