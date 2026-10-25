/**
 * NATIVE PAUSE/RESUME DELTA — Offline JARVIS attempt accounting
 *
 * A focused acceptance delta over the already-passing native synthetic
 * acceptance. It runs the REAL built WebView2 app against an ISOLATED data root
 * and the PINNED production Qwen3.5-4B GGUF (llama.cpp build 10453) on an
 * isolated loopback server.
 *
 * It does not repeat the full acceptance suite and does not replace its report.
 * Evidence is written to a separate directory.
 *
 * Run:
 *   node .e2e-tauri/atlas-offline-jarvis-pause-delta.mjs
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const EVIDENCE_DIR = process.env.GNN_PAUSE_DELTA_EVIDENCE
  || join(REPO, 'docs', 'acceptance-evidence', '2026-10-25-offline-jarvis-pause-delta');
const LLAMA_BASE = process.env.GNN_OFFLINE_JARVIS_BASE || 'http://127.0.0.1:8080';
const DATA_ROOT = join(os.tmpdir(), `gn_offline_jarvis_pause_${process.pid}_${Date.now()}`);
const PROD_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const PROD_PROFILE = join(process.env.LOCALAPPDATA || '', 'com.gunnar.notebook');
const INSTALLED_EXE = join(process.env.LOCALAPPDATA || '', 'Gunnars Notebook', 'gunnars-notebook.exe');
const TAG = '[pause-delta]';
const results = [];
const report = {
  startedAt: new Date().toISOString(),
  dataRoot: DATA_ROOT,
  llamaBase: LLAMA_BASE,
  cases: {},
  notes: [],
  evidence: {},
};

function check(id, ok, detail = '') {
  results.push({ id, ok: Boolean(ok), detail });
  report.cases[id] = { ok: Boolean(ok), detail };
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}
function note(text) {
  report.notes.push({ at: new Date().toISOString(), text });
  console.log(`${TAG} NOTE ${text}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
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

async function metrics() {
  try {
    const r = await fetch(`${LLAMA_BASE}/metrics`);
    const text = await r.text();
    const get = (name) => Number((text.match(new RegExp(`^${name} ([0-9.]+)$`, 'm')) || [])[1] || 0);
    return {
      promptTokens: get('llamacpp:prompt_tokens_total'),
      predictedTokens: get('llamacpp:tokens_predicted_total'),
      processing: get('llamacpp:requests_processing'),
      deferred: get('llamacpp:requests_deferred'),
    };
  } catch {
    return null;
  }
}

async function llamaIdentity() {
  const props = await (await fetch(`${LLAMA_BASE}/props`)).json();
  const models = await (await fetch(`${LLAMA_BASE}/v1/models`)).json();
  return { model_path: props.model_path, build_info: props.build_info, models: (models.data || []).map((m) => m.id) };
}

function sha256File(path) {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
}

function directoryDigest(root) {
  if (!existsSync(root)) return null;
  const rows = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      let stat;
      try { stat = statSync(full); } catch { continue; }
      if (stat.isDirectory()) walk(full);
      else rows.push(`${relative(root, full)}|${stat.size}|${stat.mtimeMs}`);
    }
  };
  walk(root);
  rows.sort();
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}

function productionSnapshot() {
  const dbStat = existsSync(PROD_DB) ? statSync(PROD_DB) : null;
  const exeStat = existsSync(INSTALLED_EXE) ? statSync(INSTALLED_EXE) : null;
  return {
    db: {
      path: PROD_DB,
      sha256: sha256File(PROD_DB),
      size: dbStat?.size ?? null,
      mtimeMs: dbStat?.mtimeMs ?? null,
    },
    profileDigest: directoryDigest(PROD_PROFILE),
    installedExe: {
      path: INSTALLED_EXE,
      sha256: sha256File(INSTALLED_EXE),
      size: exeStat?.size ?? null,
      mtimeMs: exeStat?.mtimeMs ?? null,
    },
  };
}

function psJson(script) {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    }).trim();
    return JSON.parse(out || 'null');
  } catch {
    return null;
  }
}

function sampleResources() {
  return psJson(
    `$names=@('gunnars-notebook','llama-server');
     $rows=@();
     foreach($n in $names){
       Get-Process -Name $n -ErrorAction SilentlyContinue | ForEach-Object {
         $rows += [pscustomobject]@{ name=$_.ProcessName; pid=$_.Id; ws=[int64]$_.WorkingSet64 }
       }
     }
     $rows | ConvertTo-Json -Compress`
  );
}

async function startSession({ dataRoot, label }) {
  mkdirSync(join(dataRoot, 'webview2'), { recursive: true });
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: dataRoot,
      WEBVIEW2_USER_DATA_FOLDER: join(dataRoot, 'webview2'),
      GNN_LLAMA_BASE_URL: LLAMA_BASE,
      GNN_REASONING: 'off',
    },
    label,
    mountTimeoutMs: 120000,
    sessionTimeoutMs: 90000,
  });
}

async function waitMount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 120000, 'UI did not mount');
}

async function forceLocalMode(driver) {
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 36 };
    Object.assign(parsed.state, {
      aiProvider: 'ollama',
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
      userPresence: 'atDesk',
    });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitMount(driver);
  return driver.executeScript("return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};");
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    if (!(await a.isDisplayed())) continue;
    const inEditor = await driver.executeScript('return !!arguments[0].closest(\'[data-testid="artifact-workspace"]\');', a);
    if (!inEditor) return a;
  }
  throw new Error('no visible chat textarea');
}

async function sendChat(driver, text, { timeoutMs = 60000 } = {}) {
  const ta = await chatTextarea(driver);
  await driver.executeScript(`
    const ta = arguments[0];
    ta.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, arguments[1]);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  `, ta, text);
  await sleep(250);
  await driver.executeScript(`
    const ta = arguments[0];
    ta.focus();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  `, ta);
  await sleep(400);
  const stillThere = await driver.executeScript('return arguments[0].value;', ta);
  if (stillThere) {
    const clicked = await driver.executeScript(`
      const ta = arguments[0];
      let root = ta.parentElement;
      for (let i = 0; i < 4 && root; i += 1) {
        const b = [...root.querySelectorAll('button')].find((x) => /send|senda/i.test(x.getAttribute('title') || '') || /send|senda/i.test(x.getAttribute('aria-label') || ''));
        if (b) { b.click(); return true; }
        root = root.parentElement;
      }
      return false;
    `, ta);
    if (!clicked) throw new Error('could not submit the chat turn');
  }
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'chat did not start' });
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  await sleep(400);
}

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
    try {
      await driver.wait(async () => {
        try {
          const ta = await chatTextarea(driver);
          return Boolean(ta) && (await ta.isDisplayed());
        } catch {
          return false;
        }
      }, 10000, 'Atlas chat input did not become visible');
      return;
    } catch {
      await sleep(600);
    }
  }
  throw new Error('Atlas chat input did not become visible');
}

async function panel(driver) {
  return driver.executeScript(`
    const p = document.querySelector('[data-jarvis-panel]');
    if (!p) return null;
    return {
      status: p.getAttribute('data-jarvis-status'),
      progress: Number(p.getAttribute('data-jarvis-progress') || 0),
      runId: p.getAttribute('data-jarvis-run-id'),
      providerAttempts: p.querySelector('[data-jarvis-provider-attempts]')?.getAttribute('data-jarvis-provider-attempts') ?? null,
      recoveryAttempts: p.querySelector('[data-jarvis-recovery-attempts]')?.getAttribute('data-jarvis-recovery-attempts') ?? null,
      recoveryExhausted: Boolean(p.querySelector('[data-jarvis-recovery-exhausted]')),
      workers: [...p.querySelectorAll('[data-jarvis-worker]')].map((w) => ({
        id: w.getAttribute('data-jarvis-worker'),
        status: w.getAttribute('data-jarvis-worker-status'),
        outcome: w.getAttribute('data-jarvis-worker-outcome'),
      })),
      synthesis: p.querySelector('[data-jarvis-synthesis-status]')?.getAttribute('data-jarvis-synthesis-status') || null,
      answer: p.querySelector('[data-jarvis-answer]')?.innerText || '',
      error: p.querySelector('[data-jarvis-error]')?.innerText || '',
    };`);
}

async function runs(driver) {
  const raw = await driver.executeScript("return localStorage.getItem('gunnars_notebook_jarvis_runs');");
  if (!raw) return [];
  try { return JSON.parse(raw).runs || []; } catch { return []; }
}

async function latestRun(driver) {
  const list = await runs(driver);
  return list.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] || null;
}

async function waitRunStatus(driver, statuses, timeoutMs = 1200000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    const run = await latestRun(driver);
    last = run;
    if (run && statuses.includes(run.status)) return run;
    await sleep(1000);
  }
  const steps = Object.values(last?.steps || {}).map((s) => `${s.id}:${s.status}:${s.error || ''}`).join(' | ');
  throw new Error(`run did not reach ${statuses.join('|')} within ${timeoutMs}ms (last=${last?.status}; ${steps})`);
}

async function waitNewRun(driver, previousId, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const run = await latestRun(driver);
    if (run && run.id !== previousId) return run;
    await sleep(500);
  }
  return null;
}

async function clickPanel(driver, name) {
  const el = await driver.wait(
    until.elementLocated(By.css(`[data-jarvis-panel] [data-jarvis-action="${name}"]`)),
    20000,
    `JARVIS ${name} control not found`,
  );
  await driver.executeScript('arguments[0].click();', el);
}

async function seedProject(driver, name) {
  return invoke(driver, 'project_create', { data: { name, status: 'active' } });
}
async function seedTask(driver, projectId, title, extra = {}) {
  return invoke(driver, 'task_create', {
    data: {
      projectId,
      title,
      status: 'todo',
      priority: 'high',
      dueDate: Date.now() + 21 * 24 * 3600 * 1000,
      assignee: 'Jón Jónsson',
      ...extra,
    },
  });
}
async function seedRfi(driver, projectId, rfiNo, subject, question) {
  return invoke(driver, 'rfi_create', {
    data: {
      projectId,
      rfiNo,
      subject,
      question,
      status: 'submitted',
      sentTo: 'Verkkaupi',
      responseDue: Date.now() + 7 * 24 * 3600 * 1000,
      raisedBy: 'Verkís',
    },
  });
}
async function seedRisk(driver, projectId, title, description, mitigation) {
  return invoke(driver, 'risk_create', {
    data: {
      projectId,
      title,
      description,
      mitigation,
      owner: 'Verkís',
      likelihood: 3,
      impact: 4,
      status: 'open',
    },
  });
}

async function gotoProject(driver, projectId) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await sleep(1200);
}

function analysisSteps(run) {
  return Object.values(run?.steps || {}).filter((s) => s.kind === 'analysis');
}

function ledger(run) {
  return Array.isArray(run?.usage?.attemptLedger) ? run.usage.attemptLedger : [];
}

async function startRun(driver) {
  const previous = (await latestRun(driver))?.id || null;
  await sendChat(driver, 'JARVIS: Greindu stöðu verkefnisins án nettengingar. Ekki breyta neinu.');
  const started = await waitNewRun(driver, previous, 90000);
  if (!started) throw new Error('JARVIS run was not created');
  return started;
}

async function pauseRunDuringInference(driver, expectedInvocation) {
  await driver.wait(async () => {
    const run = await latestRun(driver);
    const usage = run?.usage || {};
    const running = analysisSteps(run).some((s) => s.status === 'running');
    return running && Number(usage.attempts || 0) >= expectedInvocation;
  }, 600000, `no analysis worker reached in-flight inference (invocation ${expectedInvocation})`);
  const beforePause = await latestRun(driver);
  const createdAt = Date.now();
  await clickPanel(driver, 'pause');
  const paused = await waitRunStatus(driver, ['paused'], 60000);
  return { runId: paused.id, beforePause, paused, createdAt, elapsedToPauseMs: Date.now() - createdAt };
}

async function startAndPause(driver) {
  const started = await startRun(driver);
  const paused = await pauseRunDuringInference(driver, 1);
  return { ...paused, startedCreatedAt: started.createdAt };
}

async function resumeAndWait(driver, runId, timeoutMs = 1200000) {
  await clickPanel(driver, 'resume');
  const started = Date.now();
  const run = await waitRunStatus(driver, ['completed', 'failed', 'cancelled'], timeoutMs);
  return { run, elapsedMs: Date.now() - started };
}

function usageEvidence(run) {
  const usage = run?.usage || {};
  return {
    invocations: usage.attempts ?? null,
    providerAttempts: usage.providerAttempts ?? null,
    workerBudgetAttempts: usage.workerBudgetAttempts ?? null,
    recoveryAttempts: usage.recoveryAttempts ?? null,
    recoveryOverflowAttempts: usage.recoveryOverflowAttempts ?? null,
    preDispatchCancellations: usage.preDispatchCancellations ?? null,
    requests: usage.requests ?? null,
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    estimatedPromptTokens: usage.estimatedPromptTokens ?? null,
    estimatedCompletionTokens: usage.estimatedCompletionTokens ?? null,
    ledger: ledger(run).map((r) => ({
      id: r.id,
      stepId: r.stepId,
      stepAttempt: r.stepAttempt,
      dispatched: r.dispatched,
      disposition: r.disposition,
      charge: r.charge,
      committed: r.committed,
      usageMeasured: r.usageMeasured,
      inputTokens: r.inputTokens ?? null,
      outputTokens: r.outputTokens ?? null,
      estimatedPromptTokens: r.estimatedPromptTokens ?? null,
      estimatedCompletionTokens: r.estimatedCompletionTokens ?? null,
    })),
  };
}

function checkpointEvidence(run) {
  return {
    runId: run.id,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    completedAt: run.completedAt ?? null,
    steps: Object.fromEntries(
      analysisSteps(run).map((s) => [
        s.id,
        {
          status: s.status,
          attempts: s.attempts,
          completedAt: s.completedAt ?? null,
          findings: (s.findings || []).length,
          outcome: s.outcome ?? null,
        },
      ])
    ),
  };
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(DATA_ROOT, { recursive: true });
  const identity = await llamaIdentity();
  report.llamaIdentity = identity;
  report.binary = {
    path: APP_EXE,
    sha256: sha256File(APP_EXE),
    size: statSync(APP_EXE).size,
    mtimeMs: statSync(APP_EXE).mtimeMs,
  };
  report.productionBefore = productionSnapshot();
  console.log(`${TAG} llama identity: ${JSON.stringify(identity)}`);
  check('binary-exists', existsSync(APP_EXE), APP_EXE);
  check('runtime-model-path', identity.model_path === 'C:\\Users\\goe\\Llama.cpp\\models\\Qwen3.5-4B-Q4_K_M.gguf', identity.model_path);
  check('runtime-build', /b?10453/.test(identity.build_info || ''), identity.build_info);

  const resourcePeak = { gunnarsNotebook: 0, llamaServer: 0 };
  let resourceTimer = null;
  const sample = () => {
    const rows = sampleResources();
    if (!rows) return;
    for (const row of Array.isArray(rows) ? rows : [rows]) {
      if (row.name === 'gunnars-notebook') resourcePeak.gunnarsNotebook = Math.max(resourcePeak.gunnarsNotebook, row.ws || 0);
      if (row.name === 'llama-server') resourcePeak.llamaServer = Math.max(resourcePeak.llamaServer, row.ws || 0);
    }
  };

  let session = null;
  try {
    session = await startSession({ dataRoot: DATA_ROOT, label: 'pause-delta' });
    let driver = session.driver;
    await waitMount(driver);
    const settings = await forceLocalMode(driver);
    const rootStatus = await invoke(driver, 'data_root_status');
    report.isolation = {
      dataRoot: DATA_ROOT,
      rootStatus,
      settings: {
        aiProvider: settings.aiProvider,
        autonomousAgentEnabled: settings.autonomousAgentEnabled,
        inboxWatchEnabled: settings.inboxWatchEnabled,
        calendarWatchEnabled: settings.calendarWatchEnabled,
      },
    };
    check('isolation-root', rootStatus?.isolated === true, JSON.stringify(rootStatus));
    check('proactive-off', settings.autonomousAgentEnabled === false && settings.inboxWatchEnabled === false && settings.calendarWatchEnabled === false, JSON.stringify(settings));

    const project = await seedProject(driver, 'Menningarhús — Pause Delta');
    await seedTask(driver, project.id, 'Steypa í grunn', {
      description: 'Steypa skal C30/37 í grunninn. Vinnuáætlun er 40 dagar og verktaki hefur ekki skilað öryggisáætlun.',
    });
    await seedTask(driver, project.id, 'Burðarveggur', { description: 'Burðarveggur við lyftugryfju þarf styrkingu.' });
    await seedTask(driver, project.id, 'Frágangur', { description: 'Frágangur og yfirferð.' });
    await seedRfi(driver, project.id, 'RFI-001', 'Stálbindingu í grunn', 'Hvaða stálbinding er nauðsynleg?');
    await seedRfi(driver, project.id, 'RFI-002', 'Steypuflæði', 'Hvert er leyfilegt steypuflæði?');
    await seedRfi(driver, project.id, 'RFI-003', 'Þurrkun', 'Hvenær má hefja þurrkun?');
    await seedRisk(driver, project.id, 'Veðurtöf', 'Veður getur tafið jarðvinnu.', 'Fylgjast með spá.');
    await seedRisk(driver, project.id, 'Birgðatöf', 'Stál getur seinkaað.', 'Panta tímanlega.');
    await seedRisk(driver, project.id, 'Hönnunartöf', 'Hönnun getur tafið framkvæmd.', 'Festa hönnun.');
    await gotoProject(driver, project.id);
    await openAtlas(driver);
    await sleep(1000);

    resourceTimer = setInterval(sample, 5000);
    sample();

    // ── A. Pause mid-inference, resume to completion ───────────────────────
    const beforeA = await metrics();
    const pausedA = await startAndPause(driver);
    const pauseUsage = pausedA.paused.usage || {};
    const pauseLedger = ledger(pausedA.paused);
    report.evidence.pauseA = {
      ...checkpointEvidence(pausedA.paused),
      usage: usageEvidence(pausedA.paused),
      elapsedToPauseMs: pausedA.elapsedToPauseMs,
      panel: await panel(driver),
    };
    check('A-run-created', Boolean(pausedA.runId), pausedA.runId);
    check(
      'A-pause-recorded-provider-attempt',
      Number(pauseUsage.providerAttempts || 0) >= 1,
      `providerAttempts=${pauseUsage.providerAttempts} recovery=${pauseUsage.recoveryAttempts} worker=${pauseUsage.workerBudgetAttempts}`
    );
    check(
      'A-pause-did-not-consume-worker-budget',
      Number(pauseUsage.workerBudgetAttempts || 0) === 0,
      `workerBudgetAttempts=${pauseUsage.workerBudgetAttempts}`
    );
    check(
      'A-pause-consumed-recovery',
      Number(pauseUsage.recoveryAttempts || 0) === 1,
      `recoveryAttempts=${pauseUsage.recoveryAttempts}`
    );
    const pausedRecord = pauseLedger.find((r) => r.disposition === 'paused-after-dispatch');
    check(
      'A-ledger-records-paused-after-dispatch',
      Boolean(pausedRecord) && pausedRecord.dispatched === true && pausedRecord.charge === 'recovery-allowance',
      pausedRecord ? JSON.stringify(pausedRecord) : 'no paused-after-dispatch record'
    );
    check(
      'A-ui-truthful',
      (await panel(driver))?.providerAttempts === '1' && (await panel(driver))?.recoveryAttempts === '1',
      JSON.stringify(await panel(driver))
    );

    const resumedA = await resumeAndWait(driver, pausedA.runId);
    const afterA = await metrics();
    const panelA = await panel(driver);
    const runA = resumedA.run;
    const aSteps = analysisSteps(runA);
    const aUsage = runA.usage || {};
    report.evidence.completedA = {
      ...checkpointEvidence(runA),
      usage: usageEvidence(runA),
      panel: panelA,
      elapsedMs: resumedA.elapsedMs,
      llamaMetricsDelta: {
        promptTokens: (afterA?.promptTokens ?? 0) - (beforeA?.promptTokens ?? 0),
        predictedTokens: (afterA?.predictedTokens ?? 0) - (beforeA?.predictedTokens ?? 0),
      },
    };
    check('A-completed', runA.status === 'completed', `status=${runA.status} error=${runA.error || ''}`);
    check('A-all-workers-completed', aSteps.length === 3 && aSteps.every((s) => s.status === 'completed'), aSteps.map((s) => `${s.id}:${s.status}`).join(','));
    check('A-provider-attempts', Number(aUsage.providerAttempts || 0) === 4, `providerAttempts=${aUsage.providerAttempts}`);
    check('A-worker-budget', Number(aUsage.workerBudgetAttempts || 0) === 3, `workerBudgetAttempts=${aUsage.workerBudgetAttempts}`);
    check('A-recovery-budget', Number(aUsage.recoveryAttempts || 0) === 1, `recoveryAttempts=${aUsage.recoveryAttempts}`);
    check('A-requests', Number(aUsage.requests || 0) === 3, `requests=${aUsage.requests}`);
    check('A-retried-worker-only', aSteps.find((s) => s.id === 'a1')?.attempts === 2 && aSteps.filter((s) => s.id !== 'a1').every((s) => s.attempts === 1), aSteps.map((s) => `${s.id}:${s.attempts}`).join(','));
    check('A-actions-zero', Object.values(runA.steps || {}).filter((s) => s.kind === 'action').length === 0, 'no action steps');
    check('A-panel-completed', panelA?.status === 'completed' && panelA?.progress === 100, JSON.stringify(panelA));
    check('A-no-duplicate-findings', aSteps.reduce((n, s) => n + (s.findings || []).length, 0) === (runA.findings || []).length, `sum steps=${aSteps.reduce((n, s) => n + (s.findings || []).length, 0)} run=${(runA.findings || []).length}`);

    // ── B. Pause mid-inference, restart the process, resume ───────────────
    const pausedB = await startAndPause(driver);
    const pausedBUsage = pausedB.paused.usage || {};
    const pausedBId = pausedB.paused.id;
    const beforeRestart = {
      ...checkpointEvidence(pausedB.paused),
      usage: usageEvidence(pausedB.paused),
    };
    report.evidence.restartBefore = beforeRestart;
    check('B-paused-before-restart', pausedB.paused.status === 'paused' && Number(pausedBUsage.providerAttempts || 0) >= 1, `status=${pausedB.paused.status} provider=${pausedBUsage.providerAttempts}`);

    await session.stop();
    session = null;
    await sleep(2000);
    session = await startSession({ dataRoot: DATA_ROOT, label: 'pause-delta-restart' });
    driver = session.driver;
    await waitMount(driver);
    await forceLocalMode(driver);
    await openAtlas(driver);
    const restoredB = await waitRunStatus(driver, ['paused'], 120000);
    const restoredUsage = restoredB.usage || {};
    report.evidence.restoredB = {
      ...checkpointEvidence(restoredB),
      usage: usageEvidence(restoredB),
    };
    check('B-restored-same-run', restoredB.id === pausedBId, `run=${restoredB.id}`);
    check('B-restored-paused', restoredB.status === 'paused', `status=${restoredB.status}`);
    check('B-provider-attempts-preserved', Number(restoredUsage.providerAttempts || 0) === Number(pausedBUsage.providerAttempts || 0), `before=${pausedBUsage.providerAttempts} after=${restoredUsage.providerAttempts}`);
    check('B-recovery-preserved', Number(restoredUsage.recoveryAttempts || 0) === Number(pausedBUsage.recoveryAttempts || 0), `before=${pausedBUsage.recoveryAttempts} after=${restoredUsage.recoveryAttempts}`);
    check(
      'B-checkpoint-identical',
      JSON.stringify(checkpointEvidence(restoredB).steps) === JSON.stringify(beforeRestart.steps),
      JSON.stringify(checkpointEvidence(restoredB).steps)
    );

    const resumedB = await resumeAndWait(driver, restoredB.id);
    const runB = resumedB.run;
    const bSteps = analysisSteps(runB);
    report.evidence.completedB = {
      ...checkpointEvidence(runB),
      usage: usageEvidence(runB),
      elapsedMs: resumedB.elapsedMs,
    };
    check('B-completed-after-restart', runB.status === 'completed', `status=${runB.status} error=${runB.error || ''}`);
    check('B-all-workers-completed', bSteps.length === 3 && bSteps.every((s) => s.status === 'completed'), bSteps.map((s) => `${s.id}:${s.status}`).join(','));
    check('B-provider-attempts', Number(runB.usage?.providerAttempts || 0) === 4, `providerAttempts=${runB.usage?.providerAttempts}`);
    check('B-worker-budget', Number(runB.usage?.workerBudgetAttempts || 0) === 3, `workerBudgetAttempts=${runB.usage?.workerBudgetAttempts}`);
    check('B-recovery-budget', Number(runB.usage?.recoveryAttempts || 0) === 1, `recoveryAttempts=${runB.usage?.recoveryAttempts}`);

    // ── C. Repeated pauses exhaust the bounded recovery allowance ─────────
    // The restarted session lands on the default route; restore the project
    // context explicitly, otherwise the new plan has no register sources and
    // every step is a legitimate no-findings result with zero provider calls.
    await gotoProject(driver, project.id);
    await openAtlas(driver);
    await sleep(1200);
    const attempts = [];
    await startRun(driver);
    await driver.wait(async () => {
      const run = await latestRun(driver);
      return Boolean(run?.projectId) && analysisSteps(run).length === 3;
    }, 60000, 'C run did not carry the project and three analysis workers');
    const cRun = await latestRun(driver);
    check('C-run-context', Boolean(cRun?.projectId) && analysisSteps(cRun).length === 3, `project=${cRun?.projectId} workers=${analysisSteps(cRun).length}`);
    for (let i = 0; i < 3; i += 1) {
      const paused = await pauseRunDuringInference(driver, i + 1);
      const usage = paused.paused.usage || {};
      attempts.push({ index: i + 1, providerAttempts: usage.providerAttempts, recoveryAttempts: usage.recoveryAttempts, workerBudgetAttempts: usage.workerBudgetAttempts });
      check(
        `C-pause-${i + 1}-recorded`,
        Number(usage.providerAttempts || 0) === i + 1 && Number(usage.recoveryAttempts || 0) === i + 1 && Number(usage.workerBudgetAttempts || 0) === 0,
        JSON.stringify(usage)
      );
      if (i < 2) {
        await clickPanel(driver, 'resume');
        await waitRunStatus(driver, ['running'], 60000);
      }
    }
    report.evidence.repeatedPauses = attempts;
    await clickPanel(driver, 'resume');
    const exhausted = await waitRunStatus(driver, ['failed', 'paused'], 120000);
    const exhaustedUsage = exhausted.usage || {};
    report.evidence.recoveryExhausted = {
      ...checkpointEvidence(exhausted),
      usage: usageEvidence(exhausted),
      error: exhausted.error || '',
      panel: await panel(driver),
    };
    check('C-run-failed', exhausted.status === 'failed', `status=${exhausted.status}`);
    check('C-recovery-exhausted-message', /recovery allowance/i.test(exhausted.error || ''), exhausted.error || '');
    check('C-provider-attempts-unchanged', Number(exhaustedUsage.providerAttempts || 0) === 3, `providerAttempts=${exhaustedUsage.providerAttempts}`);
    check('C-no-fourth-request', Number(exhaustedUsage.attempts || 0) === 3, `attempts=${exhaustedUsage.attempts}`);
    check('C-worker-budget-untouched', Number(exhaustedUsage.workerBudgetAttempts || 0) === 0, `workerBudgetAttempts=${exhaustedUsage.workerBudgetAttempts}`);
    const exhaustedPanel = await panel(driver);
    check('C-ui-exhausted', Boolean(exhaustedPanel?.recoveryExhausted) || /recovery allowance/i.test(exhaustedPanel?.error || ''), JSON.stringify(exhaustedPanel));

    // ── Production isolation after the run ────────────────────────────────
    await session.stop();
    session = null;
    report.productionAfter = productionSnapshot();
    report.productionUnchanged =
      JSON.stringify(report.productionBefore.db) === JSON.stringify(report.productionAfter.db) &&
      report.productionBefore.profileDigest === report.productionAfter.profileDigest &&
      JSON.stringify(report.productionBefore.installedExe) === JSON.stringify(report.productionAfter.installedExe);
    check('production-db-unchanged', JSON.stringify(report.productionBefore.db) === JSON.stringify(report.productionAfter.db), JSON.stringify(report.productionAfter.db));
    check('production-profile-unchanged', report.productionBefore.profileDigest === report.productionAfter.profileDigest, `${report.productionBefore.profileDigest} -> ${report.productionAfter.profileDigest}`);
    check('installed-app-unchanged', JSON.stringify(report.productionBefore.installedExe) === JSON.stringify(report.productionAfter.installedExe), JSON.stringify(report.productionAfter.installedExe));
    report.resourcePeak = resourcePeak;

    // The isolated binary is the only app process this harness started; the
    // production install hash above is unchanged and was never launched.
  } catch (e) {
    report.error = String(e && e.stack || e);
    check('harness-completed', false, String(e && e.message || e));
  } finally {
    if (resourceTimer) clearInterval(resourceTimer);
    if (session) {
      try { await session.stop(); } catch { /* best effort */ }
    }
    report.productionAfter = report.productionAfter || productionSnapshot();
    if (report.productionBefore && report.productionAfter) {
      report.productionUnchanged =
        JSON.stringify(report.productionBefore.db) === JSON.stringify(report.productionAfter.db) &&
        report.productionBefore.profileDigest === report.productionAfter.profileDigest &&
        JSON.stringify(report.productionBefore.installedExe) === JSON.stringify(report.productionAfter.installedExe);
    }
    report.resourcePeak = resourcePeak;
    const failed = results.filter((r) => !r.ok);
    report.finishedAt = new Date().toISOString();
    report.passed = results.length - failed.length;
    report.total = results.length;
    writeFileSync(join(EVIDENCE_DIR, `pause-delta-report-${STAMP}.json`), JSON.stringify(report, null, 2), 'utf8');
    writeFileSync(join(EVIDENCE_DIR, 'pause-delta-report-latest.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(`\n${TAG} ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) console.log(`${TAG} failures: ${failed.map((f) => f.id).join(', ')}`);
    process.exit(failed.length ? 1 : 0);
  }
}

main();
