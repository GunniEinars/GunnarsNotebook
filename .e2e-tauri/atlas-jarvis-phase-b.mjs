/**
 * Native (WebView2) acceptance — Atlas JARVIS Phase B (v3.79.34).
 *
 * Drives the REAL release binary through the REAL chat control and the REAL
 * executor, with the model replaced by the deterministic fake server. Every
 * write is a real SQLite write in an isolated database; every run is the
 * production engine.
 *
 *   A  a simple chat turn is direct and creates no workflow
 *   B  a complex request produces a valid dependency plan (3 workers + synthesis)
 *   C  the three workers really run concurrently
 *   D  dependent work runs after its dependencies
 *   E  workers cannot write and cannot see another project's records
 *   F  three workers analyse separate documents; the parent combines verified findings
 *   G  a Work Product is created and then revised
 *   H  pause survives a restart and reuses completed worker work
 *   I  cancel prevents the write
 *   J  publication waits for the existing ApprovalCard, then the approved
 *      action is verified and the run advances (rejection, cancel, restart and
 *      duplicate callbacks included)
 *   K  a frozen project is protected
 *   L  proactive monitoring OFF does not disable JARVIS
 *   M  automatic proactive pause does not interrupt a JARVIS run
 *   N  a worker failure is reported and writes nothing
 *
 * Run: node .e2e-tauri/atlas-jarvis-phase-b.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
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
const TEMP_DB = join(os.tmpdir(), `gn_e2e_jarvis_${process.pid}.db`);
const FAKE_PORT = Number(process.env.GNN_JARVIS_FAKE_PORT || 18093);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const TAG = '[jarvis]';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
function check(step, condition, message) {
  if (condition) console.log(`${TAG}   PASS ${step} — ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   FAIL ${step} — ${message}`);
  }
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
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

async function fakeControl(path, body) {
  const r = await fetch(`${FAKE_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!r.ok) throw new Error(`fake control ${path} failed: ${r.status}`);
  return r.json();
}
async function fakeConfig(config) {
  return fakeControl('/__test__/jarvis-config', config);
}
async function fakeStats() {
  return (await fetch(`${FAKE_BASE}/__test__/jarvis-stats`)).json();
}
async function fakeRequests() {
  return (await (await fetch(`${FAKE_BASE}/__test__/requests`)).json()).requests || [];
}
async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
  await fakeConfig({ resetStats: true });
}
async function fakeQueue(...responses) {
  const r = await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
  if (!r.ok) throw new Error(`fake queue failed: ${r.status}`);
}
async function fakeClearQueue() {
  await fetch(`${FAKE_BASE}/__test__/queue/clear`, { method: 'POST' });
}
async function waitForFakeServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`${FAKE_BASE}/__test__/requests`);
      if (r.ok) return;
    } catch { /* not up */ }
    await sleep(200);
  }
  throw new Error('fake model server did not start');
}

const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

async function startSession(label, proactive = false) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: FAKE_BASE },
    label,
    mountTimeoutMs: 60000,
    proactive,
  });
}

async function useCloudFake(driver, { proactive }) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 34 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.autonomousAgentEnabled = ${proactive ? 'true' : 'false'};
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'app did not remount after cloud switch');
  const state = await driver.executeScript("return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};");
  if (state.aiProvider !== 'openrouter' || !state.customEndpointUrl) {
    throw new Error(`cloud switch did not take: ${JSON.stringify(state)}`);
  }
}

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000);
  await driver.wait(until.elementIsVisible(ta), 15000);
  return ta;
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    if (!(await a.isDisplayed())) continue;
    const inEditor = await driver.executeScript("return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');", a);
    if (!inEditor) return a;
  }
  throw new Error('no visible chat textarea');
}

async function sendChat(driver, text, timeoutMs = 45000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'chat did not start' });
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
}

async function startWorkflowThroughTool(driver, args) {
  const before = await panel(driver);
  const previousId = before?.runId ?? null;
  // Never include "JARVIS" here: an explicit-marker chat turn would start a
  // generic run before the model could call the tool, which is a different path.
  const marker = `[[WF_START_${Date.now()}_${Math.random().toString(36).slice(2, 7)}]]`;
  // The marker routes the ACTION to exactly this main-chat request, so auxiliary
  // model calls (title, memory summary, proactive loop) cannot consume it.
  await fakeConfig({
    chatAction: { marker, text: action('start_jarvis_workflow', args) },
  });
  await fakeQueue(action('start_jarvis_workflow', args), 'Byrjað.', 'Byrjað.');
  await sendChat(driver, `${args.goal} ${marker}`);
  await fakeClearQueue();
  await fakeConfig({ chatAction: null });
  await driver.wait(async () => {
    try {
      const p = await panel(driver);
      return !!p && p.runId !== previousId;
    } catch { return false; }
  }, 60000, 'a NEW JARVIS run did not appear');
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

async function waitStatus(driver, statuses, timeoutMs = 90000) {
  try {
    await driver.wait(async () => {
      try {
        const p = await panel(driver);
        return !!p && statuses.includes(p.status);
      } catch { return false; }
    }, timeoutMs, `JARVIS panel did not reach ${statuses.join('|')}`);
  } catch (e) {
    const current = await panel(driver).catch(() => null);
    throw new Error(`${e.message} — current panel: ${JSON.stringify(current)}`);
  }
  return panel(driver);
}

async function clickPanelAction(driver, name) {
  const el = await driver.wait(
    until.elementLocated(By.css(`[data-jarvis-panel] [data-jarvis-action="${name}"]`)),
    15000,
    `JARVIS ${name} button not found`
  );
  await driver.executeScript('arguments[0].click();', el);
}

async function artifactList(driver, projectId) {
  return (await invoke(driver, 'artifact_list', { projectId })) || [];
}

/** A fresh, unpublished document for one approval-lifecycle scenario. */
async function createApprovalArtifact(driver, projectId, title) {
  const detail = await invoke(driver, 'artifact_create', {
    data: {
      projectId,
      title,
      artifactType: 'freeform_professional',
      blocks: [
        { id: 'h1', type: 'heading', level: 1, text: title },
        { id: 'p1', type: 'paragraph', text: 'Approval lifecycle fixture.' },
      ],
    },
  });
  const id = detail?.summary?.id ?? detail?.id;
  if (!id) throw new Error(`artifact_create returned no id: ${JSON.stringify(detail)}`);
  return { id, title };
}

async function publicationList(driver, artifactId) {
  return (await invoke(driver, 'artifact_publication_list', { artifactId })) || [];
}

async function taskList(driver, projectId) {
  // Direct Tauri commands use underscores; the renderer adapter maps `task:list`.
  return (await invoke(driver, 'task_list', { projectId })) || [];
}

async function seedProject(driver, name) {
  return invoke(driver, 'project_create', { data: { name, status: 'active' } });
}

async function seedTask(driver, projectId, title) {
  return invoke(driver, 'task_create', { data: { projectId, title, status: 'todo' } });
}

async function seedDocuments(driver, project, texts) {
  const kb = await invoke(driver, 'knowledgebase_create', { data: { name: `${project.name} docs` } });
  const kbId = kb?.id || kb?.knowledgeBase?.id;
  const docs = [];
  for (const [index, text] of texts.entries()) {
    const doc = await invoke(driver, 'knowledgebase_add_document', {
      data: {
        knowledgeBaseId: kbId,
        name: `Source ${index + 1}`,
        content: text,
        type: 'text',
      },
    });
    docs.push({ id: doc.id, name: doc.name });
  }
  return docs;
}

function workerRequests(requests) {
  return requests.filter((r) => {
    const system = (r.body?.messages || []).find((m) => m?.role === 'system');
    return typeof system?.content === 'string' && system.content.startsWith('You are a JARVIS read-only analysis worker');
  });
}
function synthesisRequests(requests) {
  return requests.filter((r) => {
    const system = (r.body?.messages || []).find((m) => m?.role === 'system');
    return typeof system?.content === 'string' && system.content.startsWith('You are the JARVIS parent synthesis');
  });
}

async function main() {
  preflight();
  for (const suffix of ['', '-wal', '-shm']) {
    try { rmSync(`${TEMP_DB}${suffix}`, { force: true }); } catch { /* fresh */ }
  }
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  let session = null;
  try {
    await waitForFakeServer();
    session = await startSession('jarvis-phase-b');
    let driver = session.driver;
    await driver.wait(async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'UI did not mount');
    await useCloudFake(driver, { proactive: false });
    await openAtlas(driver);

    // ── Seed two projects and three documents ───────────────────────────────
    const project = await seedProject(driver, 'JARVIS Phase B');
    const other = await seedProject(driver, 'JARVIS Other Project');
    await seedTask(driver, project.id, 'Project A — foundation review');
    await seedTask(driver, other.id, 'PROJECT-B-SECRET — unrelated work');
    const docs = await seedDocuments(driver, project, [
      'Document one says the lift pit wall requires additional reinforcement.',
      'Document two says the groundwater level is above the design assumption.',
      'Document three says the concrete delivery is delayed by two weeks.',
    ]);
    check('setup', docs.length === 3 && Boolean(project.id), `project + 3 documents seeded (${project.id})`);

    // ── A. Simple chat is direct ────────────────────────────────────────────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 0, synthesisDelayMs: 0 });
    await fakeQueue('Klukkan er tólf.');
    await sendChat(driver, 'Hvað er klukkan?');
    const afterDirect = await driver.executeScript(`return !!document.querySelector('[data-jarvis-panel]');`);
    check('A-direct', afterDirect === false, 'a simple chat turn created no workflow');

    // ── B/C/D/E/F. Parallel multi-worker analysis + create Work Product ─────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 500, synthesisDelayMs: 0 });
    const startedAt = Date.now();
    await startWorkflowThroughTool(driver, {
      goal: 'Analyze these three documents in parallel and create a plan document.',
      projectId: project.id,
      sources: docs.map((d) => ({ id: d.id, label: d.name })),
    });
    const running = await panel(driver);
    const workersRunning = running?.workers.length || 0;
    const completedPanel = await waitStatus(driver, ['completed'], 120000);
    const elapsed = Date.now() - startedAt;
    const stats = await fakeStats();
    const requests = await fakeRequests();
    const workers = workerRequests(requests);
    const synths = synthesisRequests(requests);
    const workerTimings = stats.requests.filter((r) => r.kind === 'worker');
    const workerBusyMs = workerTimings.reduce((sum, r) => sum + (r.end - r.start), 0);
    const workerSpanMs =
      workerTimings.length > 0
        ? Math.max(...workerTimings.map((r) => r.end)) - Math.min(...workerTimings.map((r) => r.start))
        : 0;

    check('B-plan', completedPanel.status === 'completed' && completedPanel.progress === 100,
      `plan completed every step (${completedPanel.progress}%)`);
    check('B-workers', workersRunning >= 3 && workers.length >= 3,
      `three analysis workers ran (${workers.length})`);
    check('C-concurrent', stats.maxConcurrent >= 3,
      `measured ${stats.maxConcurrent} concurrent JARVIS model calls`);
    check('C-latency', workerTimings.length === 3 && workerSpanMs < workerBusyMs * 0.75,
      `the three 500 ms workers overlapped: ${workerSpanMs} ms wall span over ${workerBusyMs} ms of worker work` +
        ` (sequential worker time alone would be ≥ ${workerBusyMs} ms; end-to-end ${elapsed} ms)`);
    check('B-workers-ui', completedPanel.workers.length === 3 && completedPanel.workers.every((w) => w.status === 'completed'),
      'the UI lists exactly three completed workers');

    const workerEnds = stats.requests.filter((r) => r.kind === 'worker').map((r) => r.end);
    const synthesisStarts = stats.requests.filter((r) => r.kind === 'synthesis').map((r) => r.start);
    check('D-order', workerEnds.length >= 3 && synthesisStarts.length >= 1 && Math.max(...workerEnds) <= Math.min(...synthesisStarts),
      'synthesis started only after every worker finished');

    check('F-separate', workers.every((r) => {
      const user = (r.body.messages || []).filter((m) => m?.role === 'user').map((m) => String(m.content)).join('\n');
      return ['Document one', 'Document two', 'Document three'].some((marker) => user.includes(marker)) &&
        !(user.includes('Document one') && user.includes('Document two')) &&
        !(user.includes('Document one') && user.includes('Document three')) &&
        !(user.includes('Document two') && user.includes('Document three'));
    }), 'each worker saw one independent document, not the others');
    const promptText = workers.map((r) => JSON.stringify(r.body)).join('\n');
    check('E-scope', !promptText.includes('PROJECT-B-SECRET'),
      'no worker prompt contained the other project’s task');
    check('F-answer', completedPanel.answer.length > 20 && /\[id:/.test(completedPanel.answer),
      'the parent published a verified synthesis with a source citation');

    const artifacts = await artifactList(driver, project.id);
    check('G-created', artifacts.length === 1, `one Work Product exists (${artifacts.length})`);
    const createdArtifact = artifacts[0];
    check('G-title', Boolean(createdArtifact) && createdArtifact.title.includes('JARVIS'),
      `the Work Product is the one the synthesis wrote ("${createdArtifact?.title}")`);
    check('E-no-worker-write', completedPanel.actions.length === 1 && completedPanel.actions[0].status === 'completed',
      'only the parent action ran, after synthesis');

    // ── G. Revise the Work Product ──────────────────────────────────────────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 50, synthesisDelayMs: 0 });
    await startWorkflowThroughTool(driver, {
      goal: 'Revise the plan document using the verified findings.',
      projectId: project.id,
      artifactId: createdArtifact.id,
      sources: [{ id: docs[0].id, label: docs[0].name }],
    });
    const revisedPanel = await waitStatus(driver, ['completed'], 120000);
    const revisedDocs = await artifactList(driver, project.id);
    const revised = revisedDocs.find((a) => a.id === createdArtifact.id);
    check('G-revised', revisedPanel.status === 'completed' && revised?.currentRevisionNumber >= 2,
      `the same Work Product was revised to revision ${revised?.currentRevisionNumber}`);
    check('G-title-change', revised?.title !== createdArtifact.title,
      `the revision changed the document title ("${revised?.title}")`);

    // ── H. Pause during synthesis, restart, resume, reuse workers ──────────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 50, synthesisDelayMs: 3000 });
    await startWorkflowThroughTool(driver, {
      goal: 'Analyze these three documents in parallel.',
      projectId: project.id,
      sources: docs.map((d) => ({ id: d.id, label: d.name })),
    });
    await driver.wait(async () => {
      try {
        const p = await panel(driver);
        return !!p && p.synthesis === 'running';
      } catch { return false; }
    }, 60000, 'synthesis did not start');
    const beforePauseStats = await fakeStats();
    await clickPanelAction(driver, 'pause');
    const paused = await waitStatus(driver, ['paused'], 30000);
    check('H-pause', paused.status === 'paused' && paused.workers.every((w) => w.status === 'completed'),
      'paused during synthesis with all worker results preserved');

    const runId = paused.runId;
    await session.stop();
    await sleep(1200);
    session = await startSession('jarvis-phase-b-restart');
    driver = session.driver;
    await driver.wait(async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'UI did not remount on restart');
    await useCloudFake(driver, { proactive: false });
    await openAtlas(driver);
    await driver.wait(async () => {
      try {
        const p = await panel(driver);
        return !!p && p.runId === runId;
      } catch { return false; }
    }, 60000, 'the paused run was not restored after restart');
    const restored = await panel(driver);
    check('H-restart', restored.status === 'paused' && restored.workers.length === 3,
      'the interrupted run is paused after restart, with its completed workers intact');
    await clickPanelAction(driver, 'resume');
    const resumed = await waitStatus(driver, ['completed'], 120000);
    const afterResumeStats = await fakeStats();
    check('H-reuse', resumed.status === 'completed' &&
      afterResumeStats.workers === beforePauseStats.workers,
      `resume did not repeat any completed worker (${afterResumeStats.workers} worker calls total)`);
    check('H-resynthesis', afterResumeStats.synthesis > beforePauseStats.synthesis,
      'the interrupted synthesis was retried once on resume');

    // ── I. Cancel prevents the write ────────────────────────────────────────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 2500, synthesisDelayMs: 0 });
    const artifactsBeforeCancel = (await artifactList(driver, project.id)).length;
    await startWorkflowThroughTool(driver, {
      goal: 'Analyze these three documents in parallel and create a plan document.',
      projectId: project.id,
      sources: docs.map((d) => ({ id: d.id, label: d.name })),
    });
    await sleep(500);
    await clickPanelAction(driver, 'cancel');
    const cancelled = await waitStatus(driver, ['cancelled'], 30000);
    await sleep(1200);
    const artifactsAfterCancel = (await artifactList(driver, project.id)).length;
    check('I-cancel', cancelled.status === 'cancelled' && artifactsAfterCancel === artifactsBeforeCancel,
      `cancel wrote nothing (artifacts ${artifactsBeforeCancel} → ${artifactsAfterCancel})`);

    // ── J. Publication waits for the existing approval card, then reconciles ─
    await fakeReset();
    await fakeConfig({ workerDelayMs: 20, synthesisDelayMs: 0 });
    const publicationsBefore = await publicationList(driver, createdArtifact.id);
    await startWorkflowThroughTool(driver, {
      goal: 'Publish the plan document.',
      projectId: project.id,
      artifactId: createdArtifact.id,
      sources: [{ id: docs[0].id, label: docs[0].name }],
    });
    const awaiting = await waitStatus(driver, ['awaiting_approval'], 90000);
    const approvalsBefore = await driver.executeScript(`return document.querySelectorAll('[data-testid="approval-approve"]').length;`);
    const publicationsWaiting = await publicationList(driver, createdArtifact.id);
    check('J-waiting', awaiting.status === 'awaiting_approval' && approvalsBefore >= 1,
      'publication is waiting on the existing ApprovalCard');
    check('J-nothing-published', publicationsWaiting.length === publicationsBefore.length,
      'nothing was published before the human click');
    const approve = await driver.wait(until.elementLocated(By.css('[data-testid="approval-approve"]')), 10000);
    await driver.executeScript('arguments[0].click();', approve);
    await driver.wait(async () => {
      try { return (await publicationList(driver, createdArtifact.id)).length > publicationsBefore.length; }
      catch { return false; }
    }, 60000, 'approval did not publish the document');
    check('J-approved', true, 'the approved publication was filed');
    // The run must learn the outcome and verify the persisted publication. It
    // must NEVER stay `awaiting_approval` once its approved action is verified.
    const reconciledPanel = await waitStatus(driver, ['completed'], 60000);
    const approvedAction = reconciledPanel.actions.find((a) => a.id === awaiting.actions[0]?.id);
    check('J-reconciled', reconciledPanel.status === 'completed' && approvedAction?.status === 'completed',
      'the workflow verified the publication and completed the action step');
    const approvalsAfter = await driver.executeScript(`return document.querySelectorAll('[data-testid="approval-approve"]').length;`);
    check('J-card-cleared', approvalsAfter === 0, 'the resolved ApprovalCard was removed');
    await sleep(1500);
    const publicationsAfterDelay = await publicationList(driver, createdArtifact.id);
    check('J-no-duplicate', publicationsAfterDelay.length === publicationsBefore.length + 1,
      `duplicate callbacks/heartbeat did not publish again (${publicationsBefore.length} → ${publicationsAfterDelay.length})`);

    // ── J2. Rejection is truthful and writes nothing ────────────────────────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 20, synthesisDelayMs: 0 });
    const rejectArtifact = await createApprovalArtifact(driver, project.id, 'Approval rejection fixture');
    const beforeReject = await publicationList(driver, rejectArtifact.id);
    await startWorkflowThroughTool(driver, {
      goal: 'Publish the plan document.',
      projectId: project.id,
      artifactId: rejectArtifact.id,
      sources: [{ id: docs[0].id, label: docs[0].name }],
    });
    await waitStatus(driver, ['awaiting_approval'], 90000);
    const reject = await driver.wait(until.elementLocated(By.css('[data-testid="approval-reject"]')), 10000);
    await driver.executeScript('arguments[0].click();', reject);
    const rejected = await waitStatus(driver, ['cancelled'], 60000);
    const afterReject = await publicationList(driver, rejectArtifact.id);
    check('J2-rejected', rejected.status === 'cancelled' && afterReject.length === beforeReject.length,
      'a rejected approval stops the run truthfully and publishes nothing');
    const rejectCard = await driver.executeScript(`return document.querySelectorAll('[data-testid="approval-approve"]').length;`);
    check('J2-card-cleared', rejectCard === 0, 'the rejected ApprovalCard was removed');

    // ── J3. Cancelling while waiting removes the card and writes nothing ────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 20, synthesisDelayMs: 0 });
    const cancelArtifact = await createApprovalArtifact(driver, project.id, 'Approval cancel fixture');
    const beforeCancelApproval = await publicationList(driver, cancelArtifact.id);
    await startWorkflowThroughTool(driver, {
      goal: 'Publish the plan document.',
      projectId: project.id,
      artifactId: cancelArtifact.id,
      sources: [{ id: docs[0].id, label: docs[0].name }],
    });
    await waitStatus(driver, ['awaiting_approval'], 90000);
    await clickPanelAction(driver, 'cancel');
    const cancelledWaiting = await waitStatus(driver, ['cancelled'], 60000);
    const afterCancelApproval = await publicationList(driver, cancelArtifact.id);
    check('J3-cancel', cancelledWaiting.status === 'cancelled' && afterCancelApproval.length === beforeCancelApproval.length,
      'cancelling a waiting approval wrote nothing');
    const cancelCard = await driver.executeScript(`return document.querySelectorAll('[data-testid="approval-approve"]').length;`);
    check('J3-card-cleared', cancelCard === 0, 'cancel removed the pending ApprovalCard');

    // ── J4. Restart while awaiting; approve after restart; verify once ──────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 20, synthesisDelayMs: 0 });
    const restartArtifact = await createApprovalArtifact(driver, project.id, 'Approval restart fixture');
    const beforeRestartApproval = await publicationList(driver, restartArtifact.id);
    await startWorkflowThroughTool(driver, {
      goal: 'Publish the plan document.',
      projectId: project.id,
      artifactId: restartArtifact.id,
      sources: [{ id: docs[0].id, label: docs[0].name }],
    });
    const waitingRun = await waitStatus(driver, ['awaiting_approval'], 90000);
    await session.stop();
    await sleep(1200);
    session = await startSession('jarvis-phase-b-approval-restart');
    driver = session.driver;
    await driver.wait(async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'UI did not remount on restart');
    await useCloudFake(driver, { proactive: false });
    await openAtlas(driver);
    await driver.wait(async () => {
      try {
        const p = await panel(driver);
        return !!p && p.runId === waitingRun.runId && p.status === 'awaiting_approval';
      } catch { return false; }
    }, 60000, 'the awaiting run was not restored after restart');
    const restartApprove = await driver.wait(until.elementLocated(By.css('[data-testid="approval-approve"]')), 20000);
    await driver.executeScript('arguments[0].click();', restartApprove);
    const restartedRun = await waitStatus(driver, ['completed'], 60000);
    const afterRestartApproval = await publicationList(driver, restartArtifact.id);
    check('J4-restart', restartedRun.status === 'completed' && afterRestartApproval.length === beforeRestartApproval.length + 1,
      'restart preserved the pending approval; approving it published exactly once and completed the run');

    // ── K. Frozen project protection ───────────────────────────────────────
    await invoke(driver, 'project_lifecycle_set', {
      id: project.id, lifecycle: 'frozen', changedBy: 'acceptance', note: 'Phase B acceptance',
    });
    await fakeReset();
    await fakeConfig({ workerDelayMs: 20, synthesisDelayMs: 0 });
    const frozenArtifactsBefore = (await artifactList(driver, project.id)).length;
    await startWorkflowThroughTool(driver, {
      goal: 'Analyze these documents and create a plan document.',
      projectId: project.id,
      sources: [{ id: docs[0].id, label: docs[0].name }],
    });
    const frozen = await waitStatus(driver, ['failed'], 90000);
    const frozenArtifactsAfter = (await artifactList(driver, project.id)).length;
    check('K-frozen', frozen.status === 'failed' && frozenArtifactsAfter === frozenArtifactsBefore,
      'a frozen project refused the write and created nothing');
    await invoke(driver, 'project_lifecycle_set', {
      id: project.id, lifecycle: 'active', changedBy: 'acceptance', note: 'restore for remaining checks',
    });

    // ── L. Proactive OFF does not disable JARVIS ───────────────────────────
    const proactiveSetting = await driver.executeScript(
      "return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state||{}).autonomousAgentEnabled;"
    );
    await fakeReset();
    await fakeConfig({ workerDelayMs: 20, synthesisDelayMs: 0 });
    await startWorkflowThroughTool(driver, {
      goal: 'Analyze these three documents in parallel.',
      projectId: project.id,
      sources: docs.map((d) => ({ id: d.id, label: d.name })),
    });
    const offRun = await waitStatus(driver, ['completed'], 90000);
    check('L-off', proactiveSetting === false && offRun.status === 'completed',
      'JARVIS completed with proactive monitoring explicitly OFF');

    // ── M. Automatic proactive pause does not interrupt JARVIS ─────────────
    await invoke(driver, 'settings_update', { data: { autonomousAgentEnabled: true } });
    await useCloudFake(driver, { proactive: true });
    await openAtlas(driver);
    await fakeReset();
    await fakeConfig({ workerDelayMs: 1500, synthesisDelayMs: 0 });
    await startWorkflowThroughTool(driver, {
      goal: 'Analyze these three documents in parallel.',
      projectId: project.id,
      sources: docs.map((d) => ({ id: d.id, label: d.name })),
    });
    await fakeQueue('Klukkan er eitt.');
    await sendChat(driver, 'Hvað er klukkan?');
    const during = await panel(driver);
    check('M-not-interrupted', during && ['running', 'completed'].includes(during.status),
      `an operator chat turn did not pause or cancel the JARVIS run (${during?.status})`);
    const afterM = await waitStatus(driver, ['completed'], 90000);
    check('M-completed', afterM.status === 'completed', 'the JARVIS run still completed');
    await invoke(driver, 'settings_update', { data: { autonomousAgentEnabled: false } });
    await useCloudFake(driver, { proactive: false });
    await openAtlas(driver);

    // ── N. Worker failure is reported and writes nothing ───────────────────
    await fakeReset();
    await fakeConfig({ workerDelayMs: 20, synthesisDelayMs: 0, failSourceIds: [docs[1].id] });
    const failArtifactsBefore = (await artifactList(driver, project.id)).length;
    await startWorkflowThroughTool(driver, {
      goal: 'Analyze these three documents in parallel and create a plan document.',
      projectId: project.id,
      sources: docs.map((d) => ({ id: d.id, label: d.name })),
    });
    const failed = await waitStatus(driver, ['failed'], 120000);
    const failArtifactsAfter = (await artifactList(driver, project.id)).length;
    check('N-worker-failure', failed.status === 'failed' && failArtifactsAfter === failArtifactsBefore,
      'a failing worker produced no action and no document');
    check('N-truthful', failed.error.length > 0 || /failed/i.test(failed.text),
      'the failure is reported on the surface');

    // ── Counts / no accidental writes ──────────────────────────────────────
    const finalTasks = await taskList(driver, project.id);
    check('E-task-unchanged', finalTasks.length === 1 && finalTasks[0].title.includes('foundation'),
      `no workflow created an unrelated task (${finalTasks.length} task(s))`);
  } catch (e) {
    console.error(TAG, 'ERROR:', e?.stack || e);
    check('harness', false, String(e?.message || e));
  } finally {
    if (session) {
      try { await session.stop(); } catch { /* best effort */ }
    }
    try { fake.kill('SIGTERM'); } catch { /* gone */ }
    try { rmSync(TEMP_DB, { force: true }); } catch { /* ignore */ }
  }

  console.log(`\n${TAG} ${failures.length === 0 ? 'ALL CHECKS PASSED' : `${failures.length} CHECK(S) FAILED`}`);
  if (failures.length) for (const f of failures) console.error(`${TAG}  - ${f}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
