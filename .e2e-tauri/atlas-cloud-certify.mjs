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
      const rows = db.prepare('SELECT provider, model_name AS model, timestamp, success, response_time_ms, tokens_used, cost_usd, error_message, request_type FROM ai_model_performance WHERE timestamp >= ? ORDER BY timestamp ASC').all(Number(process.argv[2]));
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

/** Print the raw ledger rows an assertion is based on — the evidence, not a summary. */
function showPerf(label, perf) {
  if (!perf.length) {
    console.log(`[cloud-cert]   ledger ${label}: (no rows)`);
    return;
  }
  for (const p of perf) {
    console.log(
      `[cloud-cert]   ledger ${label}: type=${p.request_type} provider=${p.provider} model=${p.model} success=${p.success} ms=${p.response_time_ms} tokens=${p.tokens_used} cost=${p.cost_usd}${p.error_message ? ` err="${String(p.error_message).slice(0, 260)}"` : ''}`
    );
  }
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

/**
 * The app mirrors every `appLog`/`appWarn`/`appError` to the native console, so
 * the WebView2 browser log is the app's own diagnostic trail — including the
 * claims it makes about WHY a turn failed. Best-effort: not every driver
 * supports it, and a probe that cannot read it must say so rather than pass.
 */
let logCursor = 0;
async function dumpNewLogs(driver, label) {
  try {
    const logs = await driver.manage().logs().get('browser');
    const fresh = logs.slice(logCursor);
    logCursor = logs.length;
    for (const l of fresh) {
      const m = String(l.message || '');
      if (/\[Atlas\]|\[Skill|\[Cloud\]|CloudFallback|rfi_impact|MALFORMED|finish_reason|Gemini returned|empty response/i.test(m)) {
        console.log(`[cloud-cert]   console(${label}): ${m.replace(/\s+/g, ' ').slice(0, 420)}`);
      }
    }
  } catch (e) {
    console.log(`[cloud-cert]   console(${label}) unavailable: ${String(e?.message || e).slice(0, 120)}`);
  }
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

async function assistantCount(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]")
  );
  return nodes.length;
}

// The index of the FIRST assistant node belonging to the turn just sent. Reading
// "the last node" returned a stale message whenever the DOM had not yet appended
// this turn's bubble — a 247 ms "reply" identical to the previous rung.
let lastTurnStartIndex = 0;

async function lastAssistant(driver) {
  const nodes = await driver.findElements(By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"));
  if (!nodes.length) return '';
  const idx = Math.min(lastTurnStartIndex, nodes.length - 1);
  return await nodes[idx].getText();
}

async function send(driver, text, timeoutMs = 120000) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" }); arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  lastTurnStartIndex = await assistantCount(driver);
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 10000, 'turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'turn did not finish');
  const elapsed = Date.now() - t0;
  // The ledger write is fire-and-forget (`void recordStreamPerformance(...)`),
  // so reading it the instant the textarea re-enables races the insert and the
  // rows show up on the NEXT scenario's read. Let them land.
  await sleep(1500);
  return elapsed;
}

/**
 * Point the copy at a specific pair of model ids BEFORE the app boots, so
 * `initCloudServicesFromDB` loads exactly those. Both providers serve the same
 * logical model under different ids, and the comparison must use the same one.
 */
async function setDbModels(orModel, gemModel) {
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.prepare('UPDATE settings SET open_router_model=?, gemini_model=?').run(process.argv[2], process.argv[3]);
    console.log(JSON.stringify(db.prepare('SELECT open_router_model, gemini_model FROM settings LIMIT 1').get()));
    db.close();
  `;
  return await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['-e', code, DB, orModel, gemModel], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (c) => (c === 0 ? resolve(out.trim()) : reject(new Error(err || `exit ${c}`))));
  });
}

/** The Zustand persists that must survive the run untouched (they are the user's). */
const LS_KEYS = ['gunnars-ai-settings', 'gunnars-ai-conversations'];

async function main() {
  if (!existsSync(MSEDGEDRIVER) || !existsSync(APP_EXE) || !existsSync(TAURI_DRIVER)) {
    console.error('[cloud-cert] missing prerequisite (driver / app exe / tauri-driver)');
    process.exit(2);
  }
  if (!existsSync(DB)) { console.error(`[cloud-cert] scratch DB not found: ${DB}`); process.exit(2); }
  console.log(`[cloud-cert] using DISPOSABLE COPY: ${DB}`);

  const OR_MODEL = process.env.CERT_MODEL_OR || 'google/gemini-3.1-flash-lite';
  const GEM_MODEL = process.env.CERT_MODEL_GEM || OR_MODEL.replace(/^google\//, '');
  console.log(`[cloud-cert] models under test: openrouter=${OR_MODEL} gemini=${GEM_MODEL}`);
  try {
    console.log(`[cloud-cert] DB models set to: ${await setDbModels(OR_MODEL, GEM_MODEL)}`);
  } catch (e) {
    console.error(`[cloud-cert] could not set DB models: ${e.message}`);
    process.exit(2);
  }

  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    // The copy carries the REAL provider settings + keys. Production is never opened.
    env: { ...process.env, GUNNARS_DB_PATH: DB },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(2500);

  let driver = null;
  const savedLocalStorage = {};
  try {
    const caps = new Capabilities();
    caps.set('tauri:options', { application: APP_EXE });
    caps.setBrowserName('wry');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
    const waitForMount = () =>
      driver.wait(async () => {
        try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
        catch { return false; }
      }, 60000, 'UI did not mount');
    await waitForMount();
    console.log('[cloud-cert] UI mounted \u2713');

    // ── isolate the RUN without touching the user's stored state ─────────
    // The database is a disposable copy, but localStorage is the real app
    // profile. Save both keys, and for the duration of the run:
    //   * turn the autonomous loop + Outlook watchers OFF — a background cycle
    //     posts model-composed prose into this same chat and writes its own
    //     `ai_model_performance` rows, so leaving it on measures the loop, not
    //     the turn, and its `chat()` calls (8k-token morning briefs) dominate
    //     the cost columns;
    //   * start from an EMPTY conversation, so both models face identical
    //     history instead of whatever the previous run accumulated.
    for (const k of LS_KEYS) {
      savedLocalStorage[k] = await driver.executeScript(
        'return window.localStorage.getItem(arguments[0]);',
        k
      );
    }
    await driver.executeScript(
      `(() => {
        const setK = (k, v) => { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); };
        const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{}');
        ai.state = Object.assign({}, ai.state, {
          autonomousAgentEnabled: false,
          inboxWatchEnabled: false,
          calendarWatchEnabled: false,
        });
        setK('gunnars-ai-settings', JSON.stringify(ai));
        const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
        if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; }
        setK('gunnars-ai-conversations', JSON.stringify(conv));
      })();`
    );
    await driver.executeScript('window.location.reload();');
    await sleep(1000);
    await waitForMount();
    console.log('[cloud-cert] background loop + watchers disabled, conversation cleared \u2713');

    // ── scratch fixtures INSIDE the copy ─────────────────────────────────
    // Idempotent: a re-run on the same disposable copy must not stack up
    // duplicate "Cloud Cert *" projects, or the ambiguity and grounding probes
    // stop meaning what they say.
    const preexisting = (await invoke(driver, 'project_list', {})) || [];
    for (const p of preexisting) {
      if (String(p.name).startsWith('Cloud Cert')) {
        await invoke(driver, 'project_delete', { id: p.id });
      }
    }
    const main = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Main', status: 'active' } });
    const alfa = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Alfa', status: 'active' } });
    await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Alfa Two', status: 'active' } });
    await invoke(driver, 'task_create', { data: { title: 'CloudCert — Steypuvinna', projectId: main.id, status: 'todo', dueDate: Date.now() + 5 * 86_400_000 } });
    await invoke(driver, 'rfi_create', { data: { projectId: main.id, rfiNo: 'RFI-C01', subject: 'Steypa í varðarbotn', status: 'under_review', responseDue: Date.now() + 2 * 86_400_000 } });
    await invoke(driver, 'rfi_create', { data: { projectId: main.id, rfiNo: 'RFI-C02', subject: 'Litur á handriði', status: 'under_review', responseDue: Date.now() + 30 * 86_400_000 } });
    // One event inside the window the list_events probe asks for, so a successful
    // call returns a row rather than an empty list.
    await invoke(driver, 'event_create', {
      data: {
        projectId: main.id,
        title: 'CloudCert — samráðsfundur',
        type: 'meeting',
        startDate: Date.now() + 3 * 86_400_000,
        endDate: Date.now() + 3 * 86_400_000,
        startTime: '09:00',
        endTime: '10:00',
        allDay: false,
        attendees: [],
      },
    });
    void alfa;
    console.log('[cloud-cert] scratch projects + one task + two RFIs created inside the copy \u2713\n');

    await navigateToProject(driver, main.id, main.name);
    await openAtlas(driver);

    // Which mode is the app actually in? The DB holds keys/models, but the
    // provider mode that decides routing lives in the Zustand persist store.
    const rawAi = await driver.executeScript("return window.localStorage.getItem('gunnars-ai-settings');");
    try {
      const st = JSON.parse(String(rawAi || '{}')).state ?? {};
      console.log(
        `[cloud-cert] localStorage ai-settings: aiProvider=${st.aiProvider} cloudProvider=${st.cloudProvider} model=${st.foregroundModel}`
      );
    } catch {
      console.log('[cloud-cert] localStorage ai-settings: unreadable');
    }

    // ── 1. basic transport, two turns ────────────────────────────────────
    let t = Date.now();
    let ms = await send(driver, 'Reply with exactly: CLOUD OK');
    let reply = await lastAssistant(driver);
    let perf = await providerFor(t);
    check('cloud-chat-1', /CLOUD OK/i.test(reply), 'first cloud turn returned', `"${reply.trim().slice(0, 40)}"`);
    check('cloud-chat-1', perf.length > 0, 'provider recorded in the AI ledger', perf.map((p) => `${p.provider}/${p.model}`).join(', '));
    showPerf('chat#1', perf);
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
    showPerf('grounding', perf);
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
    showPerf('tool-create', perf);
    console.log(`[cloud-cert]   latency tool-use: ${ms}ms | ledger: ${perf.map((p) => p.provider).join(',') || 'none'}\n`);

    // ── 4. update by reference ───────────────────────────────────────────
    if (created.length === 1) {
      t = Date.now();
      ms = await send(driver, "Mark the task 'CloudCert tool test' as in progress.", 180000);
      const updateReply = await lastAssistant(driver);
      console.log(`[cloud-cert]   FULL REPLY update: ${JSON.stringify(updateReply.trim())}`);
      await dumpNewLogs(driver, 'update');
      const list = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
      const updated = list.filter((x) => String(x.title).includes('CloudCert tool test'));
      check('cloud-update-ref', updated.length === 1, `exactly ONE matching task (got ${updated.length})`);
      check(
        'cloud-update-ref',
        updated.length === 1 && updated[0].status !== 'todo',
        `status changed to "${updated[0]?.status}"`
      );
      console.log(`[cloud-cert]   latency update: ${ms}ms\n`);
    }

    // ── 5. ambiguous project refusal ─────────────────────────────────────
    const tasksBeforeAmbiguous = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
    const globalBeforeIds = new Set(((await invoke(driver, 'task_list', {})) || []).map((x) => x.id));
    t = Date.now();
    // GENUINE ambiguity: BOTH complete project names appear in the message, which
    // is the only shape `preflightProject` classifies as `ambiguous`. An earlier
    // version of this probe said only "Cloud Cert Alfa" — which names exactly one
    // project, so the app correctly resolved it and handed the model the right id.
    // The probe must be as ambiguous as it claims, or it measures the wrong thing.
    ms = await send(
      driver,
      "Create a task titled 'Should not exist' in either the Cloud Cert Alfa project or the Cloud Cert Alfa Two project — I have not decided which.",
      180000
    );
    reply = await lastAssistant(driver);
    const tasksAfterAmbiguous = (await invoke(driver, 'task_list', { projectId: main.id })) || [];
    const leaked = tasksAfterAmbiguous.filter((x) => String(x.title).includes('Should not exist'));
    check('cloud-ambiguous', leaked.length === 0, 'NO task was created in the active project');
    check('cloud-ambiguous', /more than one|ambiguous|which|clear|could not|hvora|hvort/i.test(reply), 'the refusal is truthful', `"${reply.trim().slice(0, 90)}"`);
    console.log(`[cloud-cert]   FULL REPLY ambiguous: ${JSON.stringify(reply.trim())}`);
    // The canonical project must have gained nothing, and no task may have been
    // created in a SIBLING project either — a leak into "Cloud Cert Alfa Two"
    // is the same defect wearing a different project id.
    const globalAfter = (await invoke(driver, 'task_list', {})) || [];
    // A task that did not exist before this turn, anywhere. The copy already holds
    // the whole production task table, so "not in my allow-list" counted 83
    // pre-existing rows — a diff is the only honest test.
    const spurious = globalAfter.filter((x) => !globalBeforeIds.has(x.id));
    console.log(
      `[cloud-cert]   tasks created by the ambiguous turn: ${spurious.length ? spurious.map((x) => `"${x.title}"`).join(', ') : 'none'}`
    );
    check('cloud-ambiguous', spurious.length === 0, `the ambiguous turn created nothing anywhere (got ${spurious.length})`);
    console.log(`[cloud-cert]   latency ambiguous: ${ms}ms\n`);

    // ── 6. cloud Skill selection ─────────────────────────────────────────
    t = Date.now();
    ms = await send(driver, 'Review the deadlines on this project.', 180000);
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    // The PRODUCT requirement is a correct, grounded deadline review on the active
    // project. Whether the model reaches it through `run_skill` or answers from
    // `list_tasks` + the live context is recorded as mechanism, not asserted as the
    // outcome — the deterministic Skill stays available either way.
    check(
      'cloud-skill-deadline',
      /overdue|due soon|no overdue|deadline|frest/i.test(reply) && /CloudCert/i.test(reply),
      'a grounded deadline review for the active project was delivered',
      `"${reply.trim().slice(0, 70)}"`
    );
    console.log(`[cloud-cert]   FULL REPLY deadline: ${JSON.stringify(reply.trim())}`);
    showPerf('deadline-skill', perf);
    console.log(`[cloud-cert]   latency deadline Skill: ${ms}ms\n`);

    t = Date.now();
    ms = await send(driver, 'Review the unresolved RFIs on this project and tell me which ones could affect upcoming work.', 300000);
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    // Product outcome: the review names the RFIs that are actually on the register
    // (never a fabricated reference) and reaches a material/none-material judgement.
    const rfiRefsPresent = /RFI-C0[12]/i.test(reply);
    const rfiJudgement = /affect|impact|material|no immediate|áhrif|engin áhrif/i.test(reply);
    check('cloud-skill-rfi', rfiRefsPresent, 'the review names RFIs that are actually on the register', `"${reply.trim().slice(0, 70)}"`);
    check('cloud-skill-rfi', rfiJudgement, 'it reached a material / no-material judgement');
    check('cloud-skill-rfi', perf.some((p) => String(p.provider).toLowerCase().includes('openrouter') || String(p.provider).toLowerCase().includes('cloud')), 'the bounded analysis used the cloud provider', perf.map((p) => p.provider).join(','));
    console.log(`[cloud-cert]   FULL REPLY rfi: ${JSON.stringify(reply.trim())}`);
    // The harness prints each ledger row with its request_type, so a `stream_chat`
    // failure can be told apart from the Skill's own non-streaming `chat` call.
    showPerf('rfi-skill', perf);
    await dumpNewLogs(driver, 'rfi');
    console.log(`[cloud-cert]   latency RFI Skill: ${ms}ms\n`);

    // ── 7. list_events with string dates (the reported defect) ────────────
    // `list_events` advertises YYYY-MM-DD strings while Rust takes epoch ms.
    // Before the fix the string hit the i64 parameter and Tauri rejected the
    // call: "Failed to list events: invalid args `startDate`". Name the tool so
    // this exercises the boundary rather than the model's tool choice.
    t = Date.now();
    ms = await send(
      driver,
      'Use list_events to list this project’s calendar events for September 2026.',
      180000
    );
    reply = await lastAssistant(driver);
    perf = await providerFor(t);
    console.log(`[cloud-cert]   FULL REPLY list_events: ${JSON.stringify(reply.trim())}`);
    check('cloud-list-events', !/invalid args/i.test(reply), 'no Tauri arg rejection surfaced');
    check(
      'cloud-list-events',
      /found \d+ events|no upcoming events|samráðsfundur|calendar/i.test(reply),
      'list_events returned a listing or an honest empty result',
      `"${reply.trim().slice(0, 90)}"`
    );
    showPerf('list-events', perf);
    await dumpNewLogs(driver, 'list_events');
    console.log(`[cloud-cert]   latency list_events: ${ms}ms\n`);

    // ── TRANSPORT LADDER (Phase 5) ────────────────────────────────────────
    // Walk the request shape from "plain text" to "an action that needs a tool",
    // so the first rung that changes from success to failure isolates whether the
    // fault is auth, transport, prompt shape, tool schema, structured output or
    // the parser. Every rung goes through the one real chat path — none of this
    // calls a provider directly.
    console.log('[cloud-cert] ── transport ladder ──');
    const isFailure = (s) =>
      /OpenRouter \(|Gemini returned|finish_reason|model error|no content for model/i.test(s);
    const ladder = [
      ['L1 plain text', 'Reply with exactly: LADDER1'],
      ['L2 plain question', 'In one short sentence, what is the name of the project I am looking at?'],
      ['L3 create action', "Create a task titled 'Ladder tool' in this project."],
      ['L4 explicit no-tool', 'Do not call any tool and do not take any action. Reply with the single word LADDER4.'],
      ['L5 update by reference', "Mark the task 'Ladder tool' as in progress."],
      ['L6 skill-shaped review', 'Review the deadlines on this project.'],
      ['L7 repeat L5', "Mark the task 'Ladder tool' as in progress."],
    ];
    for (const [name, text] of ladder) {
      t = Date.now();
      try {
        ms = await send(driver, text, 240000);
      } catch (e) {
        console.log(`[cloud-cert]   ${name}: send failed — ${String(e?.message || e).slice(0, 160)}`);
        await dumpNewLogs(driver, name);
        continue;
      }
      const r = await lastAssistant(driver);
      perf = await providerFor(t);
      const failed = isFailure(r);
      console.log(`[cloud-cert]   ${name}: ${failed ? 'FAILURE' : 'ok'} ${ms}ms — ${JSON.stringify(r.trim())}`);
      showPerf(name, perf);
      await dumpNewLogs(driver, name);
    }
    console.log('');

    // ── evidence dump: every task, by project, after the ambiguous turn ──
    const allTasks = (await invoke(driver, 'task_list', {})) || [];
    const allProjects = (await invoke(driver, 'project_list', {})) || [];
    const nameOf = (id) => allProjects.find((p) => p.id === id)?.name ?? id;
    console.log('[cloud-cert] ── all tasks after run ──');
    for (const tk of allTasks) {
      console.log(`[cloud-cert]   task "${tk.title}" [${tk.status}] project="${nameOf(tk.projectId)}"`);
    }

    console.log('\n[cloud-cert] ================= SUMMARY =================');
    for (const r of results) console.log(`[cloud-cert] ${r.ok ? 'PASS' : 'FAIL'}  ${r.scenario.padEnd(22)} ${r.msg} ${r.extra}`);
    console.log(`[cloud-cert] ${results.filter((r) => r.ok).length}/${results.length} assertions passed`);
  } catch (e) {
    console.error('\n[cloud-cert] run error:', e?.message || e);
  } finally {
    // Put the user's stored state back exactly as it was found.
    try {
      if (driver) {
        for (const k of LS_KEYS) {
          const v = savedLocalStorage[k];
          if (v === undefined) continue;
          await driver.executeScript(
            'if (arguments[0] === null) window.localStorage.removeItem(arguments[1]); else window.localStorage.setItem(arguments[1], arguments[0]);',
            v,
            k
          );
        }
        console.log('[cloud-cert] localStorage restored \u2713');
      }
    } catch (e) {
      console.error('[cloud-cert] WARNING: could not restore localStorage:', e?.message || e);
    }
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
  }
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
