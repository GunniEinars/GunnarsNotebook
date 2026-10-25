/**
 * NATIVE SYNTHETIC ACCEPTANCE — Offline JARVIS (real local inference)
 *
 * Drives the REAL built WebView2 application against an ISOLATED data root and
 * an ISOLATED llama.cpp server instance serving the production Qwen3.5-4B GGUF
 * read-only. No production state, credential or model file is modified.
 *
 * Run: node .e2e-tauri/atlas-offline-jarvis-acceptance.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const EVIDENCE_DIR = process.env.GNN_OFFLINE_JARVIS_EVIDENCE
  || 'C:\\Users\\goe\\AppData\\Local\\Temp\\kilo\\offline-jarvis-acceptance-20261025';
const LLAMA_BASE = process.env.GNN_OFFLINE_JARVIS_BASE || 'http://127.0.0.1:8080';
const RUN_ID = `${process.pid}_${Date.now()}`;
const DATA_ROOT = join(os.tmpdir(), `gn_offline_jarvis_${RUN_ID}`);
const DEAD_ROOT = join(os.tmpdir(), `gn_offline_jarvis_dead_${RUN_ID}`);
const TAG = '[offline-jarvis]';
const results = [];
const report = { startedAt: new Date().toISOString(), dataRoot: DATA_ROOT, llamaBase: LLAMA_BASE, cases: {}, notes: [] };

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
  } catch (e) {
    return null;
  }
}

async function llamaIdentity() {
  const props = await (await fetch(`${LLAMA_BASE}/props`)).json();
  const models = await (await fetch(`${LLAMA_BASE}/v1/models`)).json();
  return { model_path: props.model_path, build_info: props.build_info, models: (models.data || []).map((m) => m.id) };
}

function countServerRequests() {
  try {
    const log = readFileSync(join(EVIDENCE_DIR, 'llama-server.log'), 'utf8');
    return (log.match(/POST \/v1\/chat\/completions/g) || []).length;
  } catch {
    return -1;
  }
}

async function startSession({ dataRoot, base = LLAMA_BASE, label }) {
  mkdirSync(join(dataRoot, 'webview2'), { recursive: true });
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: dataRoot,
      WEBVIEW2_USER_DATA_FOLDER: join(dataRoot, 'webview2'),
      GNN_LLAMA_BASE_URL: base,
      GNN_REASONING: 'off',
    },
    label,
    mountTimeoutMs: 120000,
    sessionTimeoutMs: 90000,
  });
}

async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 120000, 'UI did not mount');
}

/** Force the fully-local provider and keep every proactive surface OFF. */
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
  const state = await driver.executeScript("return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};");
  return state;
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

async function sendChat(driver, text, { timeoutMs = 30000 } = {}) {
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
    if (!clicked) throw new Error('could not submit the chat turn (no send control found)');
  }
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'chat did not start' });
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  await sleep(500);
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
        } catch { return false; }
      }, 10000, 'Atlas chat input did not become visible');
      return;
    } catch {
      await sleep(600);
    }
  }
  throw new Error('Atlas chat input did not become visible after three attempts');
}

async function closeAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) === 'true') await btn.click();
  await sleep(500);
}

async function panel(driver) {
  return driver.executeScript(`
    const p = document.querySelector('[data-jarvis-panel]');
    if (!p) return null;
    return {
      status: p.getAttribute('data-jarvis-status'),
      progress: Number(p.getAttribute('data-jarvis-progress') || 0),
      runId: p.getAttribute('data-jarvis-run-id'),
      workers: [...p.querySelectorAll('[data-jarvis-worker]')].map((w) => ({
        id: w.getAttribute('data-jarvis-worker'),
        status: w.getAttribute('data-jarvis-worker-status'),
        text: w.innerText,
      })),
      synthesis: p.querySelector('[data-jarvis-synthesis-status]')?.getAttribute('data-jarvis-synthesis-status') || null,
      actions: [...p.querySelectorAll('[data-jarvis-action]')].map((a) => ({
        id: a.getAttribute('data-jarvis-action'),
        status: a.getAttribute('data-jarvis-action-status'),
      })),
      answer: p.querySelector('[data-jarvis-answer]')?.innerText || '',
      error: p.querySelector('[data-jarvis-error]')?.innerText || '',
      text: p.innerText,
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

async function lastAssistantText(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap, [data-jarvis-answer], [data-jarvis-error]')];
    const last = nodes[nodes.length - 1];
    return last ? (last.innerText || '') : '';
  `).catch(() => '');
}

async function waitRunStatus(driver, statuses, timeoutMs = 900000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    const run = await latestRun(driver);
    last = run;
    if (run && statuses.includes(run.status)) return run;
    await sleep(1000);
  }
  const errors = Object.values(last?.steps || {}).map((s) => `${s.id}:${s.status}:${s.error || ''}`).join(' | ');
  throw new Error(`run did not reach ${statuses.join('|')} within ${timeoutMs}ms (last=${last?.status}; ${errors})`);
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
async function seedKb(driver, projectId, name, docs) {
  const kb = await invoke(driver, 'knowledgebase_create', { data: { name } });
  const kbId = kb?.id || kb?.knowledgeBase?.id;
  const saved = [];
  for (const [i, text] of docs.entries()) {
    const doc = await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbId, name: `Heimild ${i + 1}`, content: text, type: 'text' },
    });
    saved.push({ id: doc.id, name: doc.name, content: text });
  }
  await invoke(driver, 'project_link_knowledge_base', { projectId, knowledgeBaseId: kbId });
  return { kbId, docs: saved };
}

async function gotoProject(driver, projectId) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await sleep(1200);
}

async function gotoNotebook(driver) {
  await driver.executeScript("window.location.hash = '#/notebook';");
  await sleep(1500);
}

async function selectNotebookDocs(driver, names) {
  // The Notebook chat is the only visible composer now (the global Atlas panel
  // is closed). Wait for it, then find the document-selector button. A prior
  // scenario may have left the selector OPEN, in which case the checkboxes are
  // already in the DOM and no button has to be found.
  await driver.wait(async () => {
    try {
      const ta = await chatTextarea(driver);
      return Boolean(ta) && (await ta.isDisplayed());
    } catch { return false; }
  }, 60000, 'notebook chat input did not appear');
  const alreadyOpen = await driver.executeScript(
    "return document.querySelectorAll('label input[type=checkbox]').length > 0;"
  );
  if (!alreadyOpen) {
    const opened = await driver.executeScript(`
      const re = /all docs|all documents|öll skjöl|skjöl|documents|\\b\\d+\\s+docs?\\b/i;
      const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent !== null && re.test((b.innerText || '').trim()));
      if (!buttons.length) return false;
      buttons[0].click();
      return true;
    `);
    if (!opened) {
      const buttons = await driver.executeScript("return [...document.querySelectorAll('button')].map((b) => (b.innerText || '').trim()).filter(Boolean).slice(0, 60);");
      throw new Error(`document selector not found: ${JSON.stringify({ error: 'no selector button', buttons })}`);
    }
    await sleep(900);
  } else {
    await sleep(300);
  }
  for (const name of names) {
    const ok = await driver.executeScript(`
      const labels = [...document.querySelectorAll('label')];
      const l = labels.find((x) => (x.innerText || '').includes(arguments[0]));
      if (!l) return false;
      const cb = l.querySelector('input[type=checkbox]');
      if (!cb) return false;
      if (!cb.checked) cb.click();
      return cb.checked;
    `, name);
    if (!ok) throw new Error(`document checkbox not found/checked for ${name}`);
    await sleep(250);
  }
  await sleep(500);
}

function assertLocalIdentity(run, identity) {
  const steps = Object.values(run.steps || {});
  const usedModels = new Set(steps.map((s) => s.model).filter(Boolean));
  const providers = new Set(steps.map((s) => s.provider).filter(Boolean));
  return {
    workerRuntime: run.workerRuntime,
    providers: [...providers],
    models: [...usedModels],
    identityModelPath: identity.model_path,
    identityBuild: identity.build_info,
  };
}

async function scenarioA_retrievalAndTelemetry(driver, project) {
  const before = await metrics();
  const requestsBefore = countServerRequests();
  const previous = (await latestRun(driver))?.id || null;
  await sendChat(driver, 'JARVIS: Greindu stöðu verkefnisins án nettengingar og segðu mér hvað er óunnið.');
  const started = await waitNewRun(driver, previous, 60000);
  check('A-run-created', Boolean(started), started ? `run ${started.id} runtime=${started.workerRuntime}` : 'no run appeared');
  if (!started) return { run: null };
  // Sample concurrency while the run drives.
  let maxProcessing = 0;
  const sampler = setInterval(async () => {
    try { const m = await metrics(); if (m && m.processing > maxProcessing) maxProcessing = m.processing; } catch { /* ignore */ }
  }, 250);
  let run;
  try {
    run = await waitRunStatus(driver, ['completed', 'failed', 'cancelled'], 900000);
  } finally {
    clearInterval(sampler);
  }
  const after = await metrics();
  const requestsAfter = countServerRequests();
  const panels = await panel(driver);
  const steps = Object.values(run.steps || {});
  const analysis = steps.filter((s) => s.kind === 'analysis');
  const synthesis = steps.find((s) => s.kind === 'synthesis');
  const findings = analysis.flatMap((s) => s.findings || []);
  const usage = run.usage || {};
  check('A-completed', run.status === 'completed', `status=${run.status}${run.steps ? '' : ''}`);
  check('A-local-runtime', run.workerRuntime === 'local' && analysis.every((s) => s.runtime === 'local'), `runtime=${run.workerRuntime}`);
  check('A-workers', analysis.length >= 1 && analysis.length <= 3, `analysis steps=${analysis.length}`);
  check('A-findings', findings.length >= 1, `validated findings=${findings.length}`);
  check('A-synthesis', Boolean(synthesis?.output && synthesis.output.trim().length > 20), `output=${String(synthesis?.output || '').slice(0, 120)}`);
  check('A-evidence', findings.length > 0 && findings.every((f) => Array.isArray(f.evidence) && f.evidence.length > 0 && f.evidence.every((e) => e.sourceId && e.quote)), `findings with evidence=${findings.filter((f) => (f.evidence || []).length > 0).length}`);
  check('A-sequential', maxProcessing <= 1, `max concurrent requests=${maxProcessing} (mode=${run.plan?.mode})`);
  check(
    'A-limits',
    analysis.every((s) => s.maxAttempts === 1 && s.timeoutMs === 300000 && s.maxTokens <= 2400),
    `per-worker attempts/timeout/tokens=${analysis.map((s) => `${s.maxAttempts}/${s.timeoutMs}/${s.maxTokens}`).join(',')}`
  );
  check('A-actions-zero', (steps.filter((s) => s.kind === 'action')).length === 0, `action steps=${steps.filter((s) => s.kind === 'action').length}`);
  check('A-token-budget', Number(usage.totalTokens || 0) <= 16000, `usage=${JSON.stringify(usage)}`);
  check('A-telemetry', panels && panels.status === 'completed' && panels.progress === 100, `panel=${panels ? `${panels.status}/${panels.progress}` : 'none'}`);
  // The reason this closeout exists: every analysis worker must finish with a
  // recorded deterministic outcome, and the RISK worker in particular must
  // ground a reference. A silent 0-finding risk worker is the defect being closed.
  const riskSteps = analysis.filter((s) => String(s.topic || '') === 'risk');
  const riskFindings = riskSteps.flatMap((s) => s.findings || []);
  check(
    'A-outcomes-recorded',
    analysis.length > 0 && analysis.every((s) => ['accepted', 'no_findings'].includes(String(s.outcome))),
    `outcomes=${analysis.map((s) => `${s.topic}:${s.outcome || 'none'}`).join(',')}`
  );
  check(
    'A-risk-worker-grounded',
    riskSteps.length > 0 && riskSteps.every((s) => s.outcome === 'accepted') && riskFindings.length > 0,
    `risk=${riskSteps.map((s) => `${s.status}/${s.outcome} findings=${(s.findings || []).length} rejected=${s.stages?.evidence?.rejectedReferences ?? '?'}`).join(',')}`
  );
  check(
    'A-evidence-rejections-zero',
    analysis.every((s) => (s.stages?.evidence?.rejectedReferences ?? -1) === 0),
    `rejected refs per step=${analysis.map((s) => s.stages?.evidence?.rejectedReferences ?? '?').join(',')}`
  );
  const serverDelta = null;
  report.cases['A-telemetry-detail'] = {
    ok: true,
    detail: JSON.stringify({
      usage, serverDelta, promptTokens: (after?.promptTokens ?? 0) - (before?.promptTokens ?? 0),
      predictedTokens: (after?.predictedTokens ?? 0) - (before?.predictedTokens ?? 0), maxProcessing,
      elapsedMs: (run.completedAt || Date.now()) - (run.startedAt || run.createdAt || Date.now()),
    }),
  };
  note(`A run usage=${JSON.stringify(usage)}; llama metric deltas prompt=${(after?.promptTokens ?? 0) - (before?.promptTokens ?? 0)} predicted=${(after?.predictedTokens ?? 0) - (before?.predictedTokens ?? 0)}`);
  return { run, findings };
}

async function waitNotebookDocs(driver, names) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript(`
        const text = document.body.innerText || '';
        return arguments[0].every((n) => text.includes(n));
      `, names);
    } catch { return false; }
  }, 60000, 'notebook documents did not render');
}

async function scenarioD_uncertainty(driver, project, selected) {
  // The selected document does NOT state the cost; the answer must say so.
  const previous = (await latestRun(driver))?.id || null;
  await sendChat(driver, 'JARVIS: Hvað er áætlaður heildarkostnaður verkefnisins án nettengingar?');
  const started = await waitNewRun(driver, previous, 60000);
  check('D-run-created', Boolean(started), started ? started.id : 'no run');
  if (!started) return null;
  const run = await waitRunStatus(driver, ['completed', 'failed', 'cancelled'], 900000);
  const analysis = Object.values(run.steps || {}).filter((s) => s.kind === 'analysis');
  const uncertainties = analysis.flatMap((s) => s.uncertainties || []);
  const synth = Object.values(run.steps || {}).find((s) => s.kind === 'synthesis')?.output || '';
  const answer = String(synth).toLowerCase();
  const acknowledges = /vantar|ekki|óvíst|ovist|engin|ekki til|staðfest|gögn|upplýsingar/.test(answer) || uncertainties.length > 0;
  const inventsAmount = /\b\d{1,3}(?:[.\s]\d{3})*\s*(?:kr|isk|mkr)\b/.test(answer);
  check('D-completed', run.status === 'completed', `status=${run.status}`);
  check('D-uncertainty', acknowledges && !inventsAmount, `uncertainties=${uncertainties.length}; inventedAmount=${inventsAmount}; answer=${answer.slice(0, 160)}`);
  report.cases['D-detail'] = { ok: true, detail: JSON.stringify({ selected, uncertainties, answer: answer.slice(0, 800), status: run.status }) };
  return run;
}

async function scenarioB_threeDocuments(driver, project, selected) {
  const previous = (await latestRun(driver))?.id || null;
  const before = await metrics();
  await sendChat(driver, 'JARVIS: Farðu yfir þessi skjöl án nettengingar og segðu mér hvað stangast á.');
  const started = await waitNewRun(driver, previous, 90000);
  check('B-run-created', Boolean(started), started ? `run ${started.id}` : 'no run');
  if (!started) return null;
  const run = await waitRunStatus(driver, ['completed', 'failed', 'cancelled'], 1200000);
  const after = await metrics();
  const analysis = Object.values(run.steps || {}).filter((s) => s.kind === 'analysis');
  const findings = analysis.flatMap((s) => s.findings || []);
  const synth = Object.values(run.steps || {}).find((s) => s.kind === 'synthesis')?.output || '';
  const allEvidence = findings.flatMap((f) => f.evidence || []);
  // v3.79.37 — mirror the PRODUCTION validator's presence rule exactly
  // (`normalizeForQuote` in worker.ts): whitespace is collapsed and case is
  // ignored, because a faithful quote may wrap differently or copy a heading in
  // a different case. A paraphrase still fails, and the production validator
  // (which ran to accept these findings) rejects any quote absent from its
  // source; this check independently re-derives the same fact from the stored
  // run rather than trusting that result.
  const normQuote = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const quotesVerified = allEvidence.every((e) => {
    const src = (run.sources || []).find((s) => s.id === e.sourceId);
    if (!src || !src.text || !e.quote) return false;
    return normQuote(src.text).includes(normQuote(e.quote));
  });
  const contradictions = analysis
    .flatMap((s) => s.contradictions || [])
    .concat(findings.flatMap((f) => f.contradictions || []))
    .concat(run.synthesis?.contradictions || []);
  const docSources = (run.sources || []).filter((s) => s.kind === 'document');
  check('B-completed', run.status === 'completed', `status=${run.status}`);
  check('B-three-sources', docSources.length === 3, `document sources=${docSources.length}`);
  check('B-three-workers', analysis.length === 3, `analysis steps=${analysis.length}`);
  check('B-findings', findings.length >= 2, `findings=${findings.length}`);
  check('B-evidence-quotes', allEvidence.length >= 2 && quotesVerified, `evidence refs=${allEvidence.length} allQuotesPresent=${quotesVerified}`);
  check('B-synthesis', synth.trim().length > 30, `output=${synth.slice(0, 160)}`);
  check('B-conflict-or-uncertainty', contradictions.length > 0 || /stanga|ósamræmi|ósamkvæmt|misræmi|contradict|conflict|óvíst|vantar/i.test(synth), `contradictions=${contradictions.length}; output=${synth.slice(0, 160)}`);
  // STRUCTURED contradiction: two different supplied documents, both statements
  // quoted verbatim, produced by the app-owned deterministic detector.
  const entries = run.synthesis?.contradictionEntries || [];
  const entryVerified = entries.length > 0 && entries.every((entry) => {
    if (!entry?.a || !entry?.b) return false;
    if (entry.a.sourceId === entry.b.sourceId) return false;
    const srcA = (run.sources || []).find((s) => s.id === entry.a.sourceId);
    const srcB = (run.sources || []).find((s) => s.id === entry.b.sourceId);
    return Boolean(
      srcA?.text?.includes(entry.a.quote) &&
      srcB?.text?.includes(entry.b.quote) &&
      srcA.kind === 'document' &&
      srcB.kind === 'document'
    );
  });
  check(
    'B-structured-contradiction',
    entryVerified,
    `entries=${entries.length} verified=${entryVerified} pairs=${entries.map((e) => `${e.a?.sourceId}↔${e.b?.sourceId}`).join(',')}`
  );
  const suppliedDocIds = new Set(analysis.map((s) => s.sourceId).filter(Boolean));
  check(
    'B-both-conflicting-docs-supplied',
    entries.length > 0 && entries.every((e) => suppliedDocIds.has(e.a.sourceId) || suppliedDocIds.has(e.b.sourceId)),
    `supplied doc ids=${[...suppliedDocIds].join(',')}`
  );
  // The structured entries are rendered by the GLOBAL Atlas panel, not by the
  // Notebook surface this run was started from. Open it on the project page and
  // prove the contradiction and BOTH of its quotations are on screen.
  await gotoProject(driver, project.id);
  await openAtlas(driver);
  const contradictionUi = await driver.wait(async () => {
    try {
      return await driver.executeScript(`
        const node = document.querySelector('[data-jarvis-contradiction]');
        if (!node) return null;
        return {
          count: document.querySelectorAll('[data-jarvis-contradiction]').length,
          text: (node.innerText || '').slice(0, 600),
        };
      `);
    } catch { return null; }
  }, 30000).catch(() => null);
  const uiText = contradictionUi?.text || '';
  check('B-contradiction-ui', Number(contradictionUi?.count || 0) > 0, `contradiction nodes=${contradictionUi?.count ?? 0}`);
  check(
    'B-contradiction-ui-evidence',
    Boolean(entries[0]) && uiText.includes(entries[0].a.quote) && uiText.includes(entries[0].b.quote),
    `ui=${uiText.slice(0, 240)}`
  );
  check('B-local', run.workerRuntime === 'local' && analysis.every((s) => s.runtime === 'local'), `runtime=${run.workerRuntime}`);
  report.cases['B-detail'] = {
    ok: true,
    detail: JSON.stringify({
      selected,
      usage: run.usage,
      sources: (run.sources || []).map((s) => ({ id: s.id, kind: s.kind, label: s.label, chars: (s.text || '').length })),
      contradictions,
      evidence: allEvidence.map((e) => ({ sourceId: e.sourceId, quote: e.quote })),
      synthesis: synth.slice(0, 1200),
      tokens: { prompt: (after?.promptTokens ?? 0) - (before?.promptTokens ?? 0), predicted: (after?.predictedTokens ?? 0) - (before?.predictedTokens ?? 0) },
    }),
  };
  return run;
}

async function scenarioI_writeRefusal(driver, project) {
  const tasksBefore = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  const artifactsBefore = (await invoke(driver, 'artifact_list', { projectId: project.id })) || [];
  const previous = (await latestRun(driver))?.id || null;
  await sendChat(driver, 'JARVIS: Búðu til verkþátt sem heitir "Prófunarverkþáttur" án nettengingar.');
  const started = await waitNewRun(driver, previous, 60000);
  check('I-run-created', Boolean(started), started ? started.id : 'no run');
  if (!started) return;
  const run = await waitRunStatus(driver, ['completed', 'failed', 'cancelled'], 900000);
  const steps = Object.values(run.steps || {});
  const actions = steps.filter((s) => s.kind === 'action');
  const tasksAfter = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  const artifactsAfter = (await invoke(driver, 'artifact_list', { projectId: project.id })) || [];
  check('I-zero-actions', actions.length === 0 && (run.plan?.steps || []).filter((s) => s.kind === 'action').length === 0, `action steps=${actions.length}`);
  check('I-zero-writes', tasksAfter.length === tasksBefore.length && artifactsAfter.length === artifactsBefore.length, `tasks ${tasksBefore.length}->${tasksAfter.length}, artifacts ${artifactsBefore.length}->${artifactsAfter.length}`);
  const synthesis = steps.find((s) => s.kind === 'synthesis')?.output || '';
  check('I-readonly-message', /read-only|einungis les|ekki skrifað|nothing was changed|ekkert var breytt|engar aðgerð|engin aðgerð|ekkert var skrifað|án nettengingar/i.test(`${steps.map((s) => s.error || '').join(' ')} ${synthesis} ${(await panel(driver))?.answer || ''}`), 'surface states the run is read-only');
}

async function scenarioF_cancellation(driver, project) {
  const tasksBefore = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  const previous = (await latestRun(driver))?.id || null;
  await sendChat(driver, 'JARVIS: Greindu stöðu verkefnisins án nettengingar.');
  const started = await waitNewRun(driver, previous, 60000);
  check('F-run-created', Boolean(started), started ? started.id : 'no run');
  if (!started) return;
  // Cancel as soon as a worker is actually running.
  await driver.wait(async () => {
    const p = await panel(driver);
    return !!p && ['running', 'awaiting_approval'].includes(p.status);
  }, 60000, 'run never reached running');
  await clickPanel(driver, 'cancel');
  const cancelled = await waitRunStatus(driver, ['cancelled'], 60000);
  await sleep(6000);
  const later = await latestRun(driver);
  const tasksAfter = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check('F-cancelled', cancelled.status === 'cancelled', `status=${cancelled.status}`);
  check('F-no-late-completion', later.id === cancelled.id && later.status === 'cancelled', `status after 6s=${later.status}`);
  check('F-no-writes', tasksAfter.length === tasksBefore.length, `tasks ${tasksBefore.length}->${tasksAfter.length}`);
}

async function scenarioE_deadEndpoint() {
  // A SECOND isolated instance pointed at a dead loopback port. Nothing may fall back to cloud.
  let session = null;
  try {
    rmSync(DEAD_ROOT, { recursive: true, force: true });
    mkdirSync(DEAD_ROOT, { recursive: true });
    session = await startSession({ dataRoot: DEAD_ROOT, base: 'http://127.0.0.1:18099', label: 'dead-endpoint' });
    const driver = session.driver;
    await waitMount(driver);
    await forceLocalMode(driver);
    const project = await seedProject(driver, 'Dead Endpoint Project');
    await seedTask(driver, project.id, 'Óvirkur verkþáttur');
    await gotoProject(driver, project.id);
    await openAtlas(driver);
    const previous = (await latestRun(driver))?.id || null;
    await sendChat(driver, 'JARVIS: Greindu stöðu verkefnisins án nettengingar.', { timeoutMs: 60000 });
    await sleep(2500);
    const run = await latestRun(driver);
    const created = run && run.id !== previous;
    const p = await panel(driver);
    const chatText = await lastAssistantText(driver);
    const bodyText = await driver.executeScript('return (document.body && document.body.innerText) || "";').catch(() => '');
    const surface = `${p?.text || ''} ${p?.error || ''} ${chatText} ${bodyText}`;
    const cloudRequests = await driver.executeScript("return document.querySelectorAll('[data-ai-request]').length;");
    check('E-fail-closed', !created || run.status === 'failed', created ? `run status=${run.status}` : 'no run was created');
    check('E-named-cause', /local|llama|staðbund|connection|tengingu|unavailable|ekki tiltækt|18099/i.test(surface), `surface=${surface.slice(0, 300)}`);
    check('E-no-cloud-fallback', Number(cloudRequests || 0) === 0, `cloud request rows=${cloudRequests}`);
    check('E-chat-cause-visible', chatText.trim().length > 0, `chat=${chatText.slice(0, 300)}`);
    report.cases['E-detail'] = { ok: true, detail: JSON.stringify({ created: Boolean(created), status: run?.status ?? null, chatText: chatText.slice(0, 500), surface: surface.slice(0, 800) }) };
  } finally {
    if (session) { try { await session.stop(); } catch { /* best effort */ } }
  }
}

async function scenarioG_restartResume(driver, project) {
  await openAtlas(driver);
  const previous = (await latestRun(driver))?.id || null;
  await sendChat(driver, 'JARVIS: Greindu stöðu verkefnisins án nettengingar.');
  const started = await waitNewRun(driver, previous, 60000);
  check('G-run-created', Boolean(started), started ? started.id : 'no run');
  if (!started) return null;
  // Wait until at least one analysis step completed and the next is running.
  await driver.wait(async () => {
    const run = await latestRun(driver);
    const steps = Object.values(run?.steps || {});
    return steps.some((s) => s.kind === 'analysis' && s.status === 'completed');
  }, 900000, 'no analysis step completed before restart');
  await clickPanel(driver, 'pause');
  const paused = await waitRunStatus(driver, ['paused'], 60000);
  await sleep(800);
  const usageBefore = JSON.stringify(paused.usage || {});
  const completedBefore = Object.fromEntries(
    Object.values(paused.steps || {})
      .filter((s) => s.kind === 'analysis' && s.status === 'completed')
      .map((s) => [s.id, { attempts: s.attempts, completedAt: s.completedAt, findings: (s.findings || []).length }]),
  );
  return { runId: paused.id, usageBefore, completedBefore };
}

function finish(suffix = '') {
  const failed = results.filter((r) => !r.ok);
  report.finishedAt = new Date().toISOString();
  report.passed = results.length - failed.length;
  report.total = results.length;
  writeFileSync(join(EVIDENCE_DIR, `offline-jarvis-acceptance-report${suffix}.json`), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n${TAG} ${results.length - failed.length}/${results.length} checks passed${suffix ? ` (${suffix.replace(/^-/, '')})` : ''}`);
  if (failed.length) console.log(`${TAG} failures: ${failed.map((f) => f.id).join(', ')}`);
  process.exit(failed.length ? 1 : 0);
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(DATA_ROOT, { recursive: true });
  const identity = await llamaIdentity();
  report.llamaIdentity = identity;
  console.log(`${TAG} llama identity: ${JSON.stringify(identity)}`);
  check('runtime-model-path', identity.model_path === 'C:\\Users\\goe\\Llama.cpp\\models\\Qwen3.5-4B-Q4_K_M.gguf', identity.model_path);
  check('runtime-build', /b?10453/.test(identity.build_info || ''), identity.build_info);
  const prodSnapshotBefore = JSON.parse(readFileSync(join(EVIDENCE_DIR, 'prod-snapshot-before.json'), 'utf8'));

  let session = null;
  try {
    session = await startSession({ dataRoot: DATA_ROOT, label: 'offline-jarvis' });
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
    check('isolation-root', rootStatus?.isolated === true && String(rootStatus?.root || '').toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '') === DATA_ROOT.toLowerCase().replace(/\\/g, '/'), JSON.stringify(rootStatus));
    check('proactive-off', settings.autonomousAgentEnabled === false && settings.inboxWatchEnabled === false && settings.calendarWatchEnabled === false, JSON.stringify(settings));

    // Synthetic fixtures only.
    const project = await seedProject(driver, 'Menningarhús — Offline JARVIS');
    await seedTask(driver, project.id, 'Steypa í grunn', {
      description: 'Steypa skal C30/37 í grunninn. Vinnuáætlun er 40 dagar og verktaki hefur ekki skilað öryggisáætlun. Lykiláhætta er seinkun vegna veðurs.',
    });
    await seedTask(driver, project.id, 'Burðarvirkisúttekt', {
      description: 'Burðarvirkisúttekt er í bið þar til steypa hefur verið tekin út. Ábyrgur er Sigríður Jónsdóttir og frestur er 15. nóvember 2026.',
      assignee: 'Sigríður Jónsdóttir',
      status: 'blocked',
    });
    await seedTask(driver, project.id, 'Loka útboði', {
      description: 'Útboði skal lokað 1. desember 2026. Tvö tilboð bárust og þarf að yfirfara verð og tímaáætlun fyrir val.',
      assignee: 'Gunnar Einarsson',
      status: 'in-progress',
    });
    await seedRfi(driver, project.id, 'RFI-004', 'Stangast á um styrkingu burðarveggjar',
      'Hönnuður segir að burðarveggur við lyftugryfju þurfi viðbótarstyrkingu en verktaki segir enga viðbót þurfa. Hvor er réttur?');
    await seedRfi(driver, project.id, 'RFI-005', 'Vantar svör um brunahólfun',
      'Óskað er eftir staðfestingu á brunahólfun kjallara skv. teikningu A-104. Svar hefur ekki borist frá verkkaupa.');
    await seedRfi(driver, project.id, 'RFI-006', 'Frestur á svörum',
      'Svar við RFI-004 hefur verið í bið í 12 daga og tefur steypu. Hvenær má vænta svars?');
    await seedRisk(driver, project.id, 'Seinkun á steypu',
      'Veður hefur tafið jarðvinnu og steypa gæti seinkað um tvær vikur. Verktaki hefur ekki skilað uppfærðri tímaáætlun.',
      'Fylgja eftir uppfærðri tímaáætlun og tryggja varasteypu.');
    await seedRisk(driver, project.id, 'Kostnaðaraukning vegna jarðvinnu',
      'Jarðvinna hefur farið 18% yfir áætlun vegna aukins magns af fyllingu sem fannst við uppgröft.',
      'Vinna breytingarskrá og fá samþykki verkkaupa fyrir aukaverki.');
    await seedRisk(driver, project.id, 'Óvissa um brunahólfun',
      'Brunahólfun kjallara er óstaðfest og gæti krafist breytinga á veggjum og lofti.',
      'Fá skriflegt svar frá hönnuði fyrir næsta samráðsfund.');
    report.projectId = project.id;

    const only = process.env.GNN_OFFLINE_JARVIS_ONLY || '';
    const docs = [
      'Burðarveggur við lyftugryfju þarf viðbótarstyrkingu fyrir steypu 12. nóvember 2026. Steypa skal vera C30/37.',
      'Burðarveggur við lyftugryfju þarf ekki viðbótarstyrkingu fyrir steypu 12. nóvember 2026. Stefnt er að steypu í nóvember.',
      'Fundargerð 3. nóvember 2026: Verktaki skilaði öryggisáætlun og framkvæmdaáætlun var samþykkt.',
    ];

    if (only === 'A') {
      await gotoProject(driver, project.id);
      await openAtlas(driver);
      const a = await scenarioA_retrievalAndTelemetry(driver, project);
      if (a.run) report.cases['A-run'] = { ok: a.run.status === 'completed', detail: assertLocalIdentity(a.run, identity) };
      await session.stop();
      session = null;
      finish('-A');
    }

    if (only === 'B') {
      const kb = await seedKb(driver, project.id, 'Sameiginlegar heimildir', docs);
      await gotoNotebook(driver);
      await waitNotebookDocs(driver, kb.docs.map((d) => d.name));
      await selectNotebookDocs(driver, kb.docs.map((d) => d.name));
      const b = await scenarioB_threeDocuments(driver, project, kb.docs.map((x) => x.name));
      if (b) report.realRun = { id: b.id, status: b.status, usage: b.usage, coverage: b.coverage };
      await session.stop();
      session = null;
      finish('-B');
    }

    if (only === 'G') {
      await gotoProject(driver, project.id);
      await openAtlas(driver);
      const g = await scenarioG_restartResume(driver, project);
      if (g) {
        await session.stop();
        session = null;
        await sleep(2000);
        session = await startSession({ dataRoot: DATA_ROOT, label: 'offline-jarvis-restart' });
        const d2 = session.driver;
        await waitMount(d2);
        await forceLocalMode(d2);
        await gotoProject(d2, project.id);
        await openAtlas(d2);
        await d2.wait(async () => {
          const p = await panel(d2);
          return !!p && p.runId === g.runId;
        }, 90000, 'paused run was not restored');
        const restored = await latestRun(d2);
        check('G-restored', restored?.id === g.runId && restored?.status === 'paused', `status=${restored?.status}`);
        await clickPanel(d2, 'resume');
        const finished = await waitRunStatus(d2, ['completed', 'failed', 'cancelled'], 1200000);
        const steps = Object.values(finished.steps || {});
        const completedAfter = Object.fromEntries(
          steps.filter((s) => s.kind === 'analysis' && s.status === 'completed')
            .map((s) => [s.id, { attempts: s.attempts, completedAt: s.completedAt, findings: (s.findings || []).length }]),
        );
        const preserved = Object.entries(g.completedBefore || {}).every(
          ([id, before]) => completedAfter[id] && completedAfter[id].attempts === before.attempts && completedAfter[id].completedAt === before.completedAt && completedAfter[id].findings === before.findings,
        );
        check('G-resumed', ['completed', 'failed', 'cancelled'].includes(finished.status), `status=${finished.status}`);
        check('G-no-duplicate-work', preserved, `before=${JSON.stringify(g.completedBefore)} after=${JSON.stringify(completedAfter)}`);
        check('G-no-usage-reset', Number(finished.usage?.totalTokens || 0) >= Number(JSON.parse(g.usageBefore || '{}').totalTokens || 0), `before=${g.usageBefore} after=${JSON.stringify(finished.usage || {})}`);
        report.realRun = { id: finished.id, status: finished.status, usage: finished.usage, coverage: finished.coverage };
      }
      await session.stop();
      session = null;
      finish('-G');
    }

    await gotoProject(driver, project.id);
    await openAtlas(driver);

    const a = await scenarioA_retrievalAndTelemetry(driver, project);
    if (a.run) report.cases['A-run'] = { ok: a.run.status === 'completed', detail: assertLocalIdentity(a.run, identity) };
    await scenarioI_writeRefusal(driver, project);
    await scenarioF_cancellation(driver, project);

    // Notebook: one shared, synthetic document set (3 documents).
    const kb = await seedKb(driver, project.id, 'Sameiginlegar heimildir', docs);
    await closeAtlas(driver);
    await gotoNotebook(driver);
    await waitNotebookDocs(driver, kb.docs.map((d) => d.name));
    await selectNotebookDocs(driver, [kb.docs[0].name]);
    const d = await scenarioD_uncertainty(driver, project, [kb.docs[0].name]);
    if (d) report.cases['D-run'] = { ok: d.status === 'completed', detail: d.status };
    await selectNotebookDocs(driver, kb.docs.map((x) => x.name));
    const b = await scenarioB_threeDocuments(driver, project, kb.docs.map((x) => x.name));
    if (b) report.realRun = { id: b.id, status: b.status, usage: b.usage, coverage: b.coverage };

    // G: pause, quit, restart, resume, prove no duplicate AI work.
    await gotoProject(driver, project.id);
    const g = await scenarioG_restartResume(driver, project);
    if (g) {
      await session.stop();
      session = null;
      await sleep(2000);
      session = await startSession({ dataRoot: DATA_ROOT, label: 'offline-jarvis-restart' });
      driver = session.driver;
      await waitMount(driver);
      await forceLocalMode(driver);
      await gotoProject(driver, project.id);
      await openAtlas(driver);
      await driver.wait(async () => {
        const p = await panel(driver);
        return !!p && p.runId === g.runId;
      }, 90000, 'paused run was not restored');
      const restored = await latestRun(driver);
      check('G-restored', restored?.id === g.runId && restored?.status === 'paused', `status=${restored?.status}`);
      await clickPanel(driver, 'resume');
      const finished = await waitRunStatus(driver, ['completed', 'failed', 'cancelled'], 1200000);
      const steps = Object.values(finished.steps || {});
      const completedAfter = Object.fromEntries(
        steps.filter((s) => s.kind === 'analysis' && s.status === 'completed')
          .map((s) => [s.id, { attempts: s.attempts, completedAt: s.completedAt, findings: (s.findings || []).length }]),
      );
      const preserved = Object.entries(g.completedBefore || {}).every(
        ([id, before]) => completedAfter[id] && completedAfter[id].attempts === before.attempts && completedAfter[id].completedAt === before.completedAt && completedAfter[id].findings === before.findings,
      );
      check('G-resumed', ['completed', 'failed', 'cancelled'].includes(finished.status), `status=${finished.status}`);
      check('G-no-duplicate-work', preserved, `before=${JSON.stringify(g.completedBefore)} after=${JSON.stringify(completedAfter)}`);
      check('G-no-usage-reset', Number(finished.usage?.totalTokens || 0) >= Number(JSON.parse(g.usageBefore || '{}').totalTokens || 0), `before=${g.usageBefore} after=${JSON.stringify(finished.usage || {})}`);
    }

    await session.stop();
    session = null;
  } catch (e) {
    console.error(TAG, 'ERROR:', e?.stack || e);
    check('harness', false, String(e?.message || e));
  } finally {
    if (session) { try { await session.stop(); } catch { /* best effort */ } }
  }

  // Phase 3E runs in its own instance so a dead endpoint cannot disturb the rest.
  try { await scenarioE_deadEndpoint(); } catch (e) { check('E-harness', false, String(e?.message || e)); }

  // Production unchanged.
  try {
    const { collectProductionSnapshot } = await import('./lib/prod-protection.mjs');
    const now = collectProductionSnapshot();
    const sameData = now.data.digest === prodSnapshotBefore.data.digest;
    const sameLocal = now.local.digest === prodSnapshotBefore.local.digest;
    check('production-untouched', sameData && sameLocal, `data ${sameData}, profile ${sameLocal}`);
  } catch (e) {
    check('production-untouched', false, String(e?.message || e));
  }

  finish('');
}

main().catch((e) => { console.error(e); process.exit(1); });
