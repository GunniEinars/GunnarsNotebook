/**
 * ONE ATLAS — deterministic file-worker reliability acceptance (2026-11-11).
 *
 * Drives the BUILT application + the FINAL packaged worker with the project's
 * deterministic fake model server. Every application layer is real (routing,
 * grants, consent, the ONE executor, IPC, SQLite, the worker, Word/Excel), and
 * only the model's "intelligence" is scripted — which is what lets this prove
 * the failure paths REPEATABLY.
 *
 * Phases:
 *   A. Real Office stall: Word render times out, the DOCX survives, the
 *      dependent PDF fails bounded, Excel completes, nothing is falsely claimed.
 *   B. Deliberate DOCX generation failure with an older SAME-NAME Word document
 *      present: the PDF is BLOCKED and the older document is never substituted.
 *   C. Continuation: a later authorised request creates only what is missing.
 *   D. Idempotent replay: the same completed operation is reused, not duplicated.
 *
 * Run:
 *   node .e2e-tauri/one-atlas-file-reliability.mjs
 */
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { findConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readLatestAssistant } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[file-reliability]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_file_reliability_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-11-file-workflow-reliability');
const FAKE_PORT = 18094;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-file-model';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;
const PYTHON = process.env.GUNNARS_FILE_PYTHON || process.env.GUNNARS_PYTHON || 'python';
const PROJECT = 'E2E G10R - File reliability (synthetic)';
const STALL_MS = 6000;
const RENDER_TIMEOUT_SECONDS = 2;

const checks = [];
const turns = [];
const report = {
  kind: 'one-atlas-file-reliability-deterministic',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  model: { transport: 'deterministic fake OpenAI-compatible server', model: CLOUD_MODEL },
  dataRoot: ROOT,
  stall: { stallMs: STALL_MS, renderTimeoutSeconds: RENDER_TIMEOUT_SECONDS },
  turns,
  checks,
  outputs: {},
  verdict: null,
};

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  return !!ok;
}
function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function writeReport() {
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(join(EVIDENCE_DIR, 'native-file-render-failure.json'), JSON.stringify(report, null, 2));
    console.log(`${TAG} report: ${join(EVIDENCE_DIR, 'native-file-render-failure.json')}`);
  } catch (e) {
    console.error(`${TAG} report write failed: ${String(e)}`);
  }
}
function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (missing.length) {
    console.error(`${TAG} refused — missing:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}
function makeFixtures() {
  mkdirSync(DOCS, { recursive: true });
  const code = `
import sys, os
from docx import Document
from openpyxl import Workbook
out = sys.argv[1]
older = os.path.join(out, 'Ný stöðuskýrsla.docx')
d = Document(); d.add_heading('Ný stöðuskýrsla', 1); d.add_paragraph('GÖMUL ÚTGÁFA sem á ekki að nota.'); d.save(older)
xlsx = os.path.join(out, 'Upprunaleg kostnaðaráætlun.xlsx')
wb = Workbook(); ws = wb.active; ws.title = 'Kostnaður'
ws.append(['Verkþáttur','Magn','Einingaverð','Samtals']); ws.append(['Steypa',12,25000,'=B2*C2']); ws.append(['Járn',40,3500,'=B3*C3']); ws.append(['Samtals',None,None,'=SUM(D2:D3)']); wb.save(xlsx)
`;
  execFileSync(PYTHON, ['-c', code, DOCS], { stdio: 'pipe', timeout: 120_000 });
  return {
    older: join(DOCS, 'Ný stöðuskýrsla.docx'),
    xlsx: join(DOCS, 'Upprunaleg kostnaðaráætlun.xlsx'),
  };
}

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}
async function waitForMount(driver) {
  await driver.wait(
    async () => {
      try {
        return await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch {
        return false;
      }
    },
    120000,
    'app UI did not mount',
  );
}
async function applyFixtureRoute(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
      openaiApiKey: 'fixture-no-real-key',
    },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    Object.assign(parsed.state, { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' });
    parsed.state.customEndpointUrl = ${JSON.stringify(CLOUD_ENDPOINT)};
    parsed.state.customEndpointApiKey = 'fixture-no-real-key';
    parsed.state.customEndpointModel = ${JSON.stringify(CLOUD_MODEL)};
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}
async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    30000,
    `ProjectDetail did not render for "${projectName}"`,
  );
  await sleep(1000);
}
async function visibleChatInput(driver) {
  for (const node of await driver.findElements(By.css('textarea'))) {
    try {
      if (await node.isDisplayed()) return node;
    } catch {
      /* stale */
    }
  }
  return driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
}
async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await visibleChatInput(driver);
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}
async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeQueue(...responses) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}
function action(name, args) {
  return '```action\n' + JSON.stringify({ name, args }) + '\n```';
}
async function sendTurn(driver, text, { timeoutMs = 420000 } = {}) {
  let ta = null;
  let ready = false;
  for (let attempt = 0; attempt < 4 && !ready; attempt += 1) {
    try {
      ta = await visibleChatInput(driver);
      await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
      await driver.executeScript(
        'arguments[0].scrollIntoView({block:"center"}); arguments[0].focus(); arguments[0].click();',
        ta,
      );
      if ((await ta.getAttribute('disabled')) === null) ready = true;
    } catch {
      await sleep(800);
    }
  }
  if (!ready) throw new Error('the chat input never became interactable');
  await sleep(150);
  await driver.executeScript(
    `const ta = arguments[0], value = arguments[1];
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(ta, value);
     ta.dispatchEvent(new Event('input', { bubbles: true }));`,
    ta,
    text,
  );
  await sleep(120);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });

  const consents = [];
  const deadline = Date.now() + timeoutMs;
  while (true) {
    ta = null;
    for (const node of await driver.findElements(By.css('textarea'))) {
      try {
        if (await node.isDisplayed()) { ta = node; break; }
      } catch {
        /* stale */
      }
    }
    if (await findConsentBar(driver)) {
      const answered = await resolveConsentThroughUi(driver, {
        expected: { provider: 'openai-compatible', model: CLOUD_MODEL },
        decision: 'conversation',
      });
      consents.push(answered);
      continue;
    }
    if (ta && (await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error(`the turn did not finish within ${timeoutMs}ms`);
    await sleep(350);
  }
  await sleep(1800);
  const answer = String(readLatestAssistant(DB_PATH)?.content ?? '');
  const turn = { text, consents: consents.length, answer };
  turns.push(turn);
  console.log(`${TAG} turn: ${answer.slice(0, 260)}`);
  return turn;
}

function dbRows(sql, ...params) {
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    return db.prepare(sql).all(...params);
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}
function parseMetadata(row) {
  try { return JSON.parse(String(row?.metadata ?? '{}')); } catch { return {}; }
}
function generatedDocs(kbId) {
  return dbRows(
    'SELECT id, name, metadata, created_at FROM knowledge_base_documents WHERE knowledge_base_id = ? ORDER BY created_at ASC',
    kbId,
  )
    .map((row) => ({ ...row, meta: parseMetadata(row) }))
    .filter((row) => row.meta?.generated === true || row.meta?.fileFacts);
}
function latestAssistantMeta() {
  const rows = dbRows('SELECT messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 1');
  let messages = [];
  try { messages = JSON.parse(String(rows[0]?.messages ?? '[]')); } catch { return {}; }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'assistant' && message?.metadata) return message.metadata;
  }
  return {};
}
function verifyDocx(path) {
  const code = `
import json, sys
from docx import Document
try:
    d = Document(sys.argv[1]); print(json.dumps({'paragraphs': len(d.paragraphs), 'tables': len(d.tables)}))
except Exception as exc:
    print(json.dumps({'error': type(exc).__name__ + ': ' + str(exc)}))
`;
  return JSON.parse(execFileSync(PYTHON, ['-c', code, path], { encoding: 'utf8', timeout: 120_000 }));
}
function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, existsSync(p) ? sha256(p) : null];
}

const VALID_BLOCKS = [
  { type: 'heading', level: 1, text: 'Inngangur' },
  { type: 'paragraph', text: 'Þessi skýrsla er búin til af ONE ATLAS í prófun.' },
  { type: 'table', headers: ['Atriði', 'Staða'], rows: [['Burðarveggur', 'Staðfest'], ['Steypa', 'Í vinnslu']] },
];
const XLSX_ARGS = {
  title: 'Kostnaður',
  sheets: [
    {
      name: 'Kostnaðaráætlun',
      rows: [
        ['Verkþáttur', 'Magn', 'Einingaverð', 'Samtals'],
        ['Steypa', 12, 25000, '=B2*C2'],
        ['Járn', 40, 3500, '=B3*C3'],
        ['Samtals', null, null, '=SUM(D2:D3)'],
      ],
    },
  ],
  outputName: 'Kostnadarlidir - Ny stoduskýrsla.xlsx',
};

async function main() {
  preflight();
  for (const dir of [ROOT, PROFILE, DOCS, EVIDENCE_DIR]) mkdirSync(dir, { recursive: true });
  const fixtures = makeFixtures();
  const olderBefore = sha256(fixtures.older);
  const [prodPath, prodBefore] = productionDbHash();
  report.production = { path: prodPath, before: prodBefore };

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  fakeServer.stdout.on('data', (d) => process.stdout.write(`[fake-model] ${d}`));
  fakeServer.stderr.on('data', (d) => process.stderr.write(`[fake-model] ${d}`));
  await sleep(700);

  const SESSION_ENV = {
    GUNNARS_DATA_DIR: ROOT,
    GUNNARS_DB_PATH: DB_PATH,
    WEBVIEW2_USER_DATA_FOLDER: PROFILE,
    GNN_LLAMA_BASE_URL: FAKE_BASE,
    GUNNARS_FILE_RENDER_STALL_MS: String(STALL_MS),
    GUNNARS_FILE_RENDER_TIMEOUT_SECONDS: String(RENDER_TIMEOUT_SECONDS),
  };

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: SESSION_ENV,
      label: 'file-reliability',
      mountTimeoutMs: 180000,
    });
    let driver = session.driver;
    try { await driver.manage().setTimeouts({ script: 180000, pageLoad: 180000 }); } catch { /* best */ }
    try { await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 }); } catch { /* best */ }
    await waitForMount(driver);
    await applyFixtureRoute(driver);

    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT, status: 'active', description: 'Synthetic file-worker reliability.' },
    });
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'G10R - Skjöl (synthetic)' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });
    const ids = {};
    for (const [key, path] of Object.entries(fixtures)) {
      const up = await invoke(driver, 'dialog_parse_and_upload_file', {
        data: { knowledgeBaseId: kb.id, filePath: path },
      });
      ids[key] = up?.document?.id;
    }
    check('setup: project, notebook and an older same-name Word source', !!(project?.id && kb?.id && ids.older && ids.xlsx), JSON.stringify(ids));

    const env = await invoke(driver, 'file_tools_environment');
    check('packaged worker present', env?.packaged === true, JSON.stringify(env));

    await navigateToProject(driver, project.id, PROJECT);
    await openAtlas(driver);

    // ── Phase A — real Office stall, DOCX survives ──────────────────────────
    await fakeReset();
    await fakeQueue(
      action('create_docx', { title: 'Ný stöðuskýrsla', blocks: VALID_BLOCKS, outputName: 'Ný stöðuskýrsla.docx' }),
      action('export_docx_pdf', { outputName: 'Ný stöðuskýrsla.pdf' }),
      action('create_xlsx', XLSX_ARGS),
      'Búið. Word-skjalið var búið til; PDF-afritið mistókst vegna Word-frágangs; Excel-skjalið er vistað.'
    );
    let before = generatedDocs(kb.id).length;
    const startedA = Date.now();
    await sendTurn(
      driver,
      'Búðu til Word-skýrslu sem heitir „Ný stöðuskýrsla“ um stöðuna: Inngangur og stutt tafla. Gerðu líka PDF-afrit af henni og Excel-töflu með kostnaðarliðum. Vistaðu öll skjölin í verkefninu.'
    );
    const elapsedA = Date.now() - startedA;
    let fresh = generatedDocs(kb.id).slice(before);
    const docxA = fresh.find((doc) => String(doc.name ?? '').toLowerCase().endsWith('.docx') && doc.meta?.operation === 'docx.create');
    const pdfA = fresh.filter((doc) => String(doc.name ?? '').toLowerCase().endsWith('.pdf'));
    const xlsxA = fresh.filter((doc) => String(doc.name ?? '').toLowerCase().endsWith('.xlsx'));
    report.outputs.phaseA = fresh.map((doc) => ({
      name: doc.name,
      documentId: doc.id,
      operation: doc.meta?.operation,
      sourceDocumentIds: doc.meta?.sourceDocumentIds,
      sourceProvenance: doc.meta?.sourceProvenance,
      verificationLevel: doc.meta?.fileFacts?.verificationLevel,
      rendering: doc.meta?.fileFacts?.rendering,
      checks: doc.meta?.checks,
    }));
    report.phaseAElapsedMs = elapsedA;
    let metaA = latestAssistantMeta();
    report.phaseAManifest = metaA.fileOperationManifest;
    check('A stalled render: the Word document was still created and filed', !!docxA, fresh.map((d) => d.name).join(', '));
    if (docxA) {
      const path = String(docxA.meta?.libraryPath ?? '');
      const facts = path && existsSync(path) ? verifyDocx(path) : { error: 'missing' };
      check('A stalled render: the DOCX exists and opens', !facts.error, JSON.stringify(facts));
      check(
        'A stalled render: the result is STRUCTURAL, not falsely visual',
        docxA.meta?.fileFacts?.verificationLevel === 'structurally_verified' &&
          docxA.meta?.checks?.renderVerified === false,
        JSON.stringify({
          verificationLevel: docxA.meta?.fileFacts?.verificationLevel,
          renderVerified: docxA.meta?.checks?.renderVerified,
          rendering: docxA.meta?.fileFacts?.rendering,
        })
      );
      check(
        'A stalled render: the failure is classified as a render timeout',
        ['render_timeout', 'render_failed'].includes(docxA.meta?.fileFacts?.rendering?.state),
        JSON.stringify(docxA.meta?.fileFacts?.rendering)
      );
    }
    check('A stalled render: the dependent PDF did NOT claim success', pdfA.length === 0, pdfA.map((d) => d.name).join(', '));
    check('A stalled render: an independent Excel output completed', xlsxA.length > 0, xlsxA.map((d) => d.name).join(', '));
    check('A stalled render: bounded, not a 300 s block', elapsedA < 240000, `${elapsedA}ms`);
    check('A stalled render: the older same-name Word source was not modified', sha256(fixtures.older) === olderBefore);
    check(
      'A partial report: the dependent PDF is recorded as failed with its real cause',
      (metaA.fileOperationManifest?.failed ?? []).some(
        (entry) => entry.tool === 'export_docx_pdf' && /render|Word|Office/i.test(String(entry.reason ?? ''))
      ),
      JSON.stringify(metaA.fileOperationManifest?.failed)
    );
    check(
      'A partial report: the answer is NOT a read-only overview after files were created',
      !/a[ðd]eins lesi[ðd]: engu var breytt/i.test(String(turns[turns.length - 1]?.answer ?? '')),
      String(turns[turns.length - 1]?.answer ?? '').slice(0, 220)
    );

    // ── Phase B — a FAILED DOCX must not substitute the older same-name doc ─
    const olderDocumentsBefore = generatedDocs(kb.id).filter((d) => d.name === 'Ný stöðuskýrsla.docx').length;
    await fakeReset();
    await fakeQueue(
      // An invalid blocks payload is refused by the worker: generation FAILS.
      action('create_docx', { title: 'Ný stöðuskýrsla', blocks: 'not-an-array', outputName: 'Ný stöðuskýrsla.docx' }),
      action('create_xlsx', XLSX_ARGS),
      'Word-skjalið mistókst; PDF-afritið bíður þess. Excel-skjalið var vistað.'
    );
    before = generatedDocs(kb.id).length;
    const startedB = Date.now();
    await sendTurn(
      driver,
      'Búðu til Word-skýrsluna „Ný stöðuskýrsla“, PDF-afrit af henni og Excel-töflu. Vistaðu í verkefninu.'
    );
    const elapsedB = Date.now() - startedB;
    fresh = generatedDocs(kb.id).slice(before);
    const pdfB = fresh.filter((doc) => String(doc.name ?? '').toLowerCase().endsWith('.pdf'));
    const metaB = latestAssistantMeta();
    report.phaseBElapsedMs = elapsedB;
    report.phaseBManifest = metaB.fileOperationManifest;
    check('B failed DOCX: no PDF was produced', pdfB.length === 0, pdfB.map((d) => d.name).join(', '));
    check(
      'B failed DOCX: the older same-name Word document still exists exactly once',
      generatedDocs(kb.id).filter((d) => d.name === 'Ný stöðuskýrsla.docx').length === olderDocumentsBefore
    );
    check('B failed DOCX: the older source file is byte-identical', sha256(fixtures.older) === olderBefore);
    check(
      'B failed DOCX: the PDF is recorded BLOCKED, not completed or substituted',
      (metaB.fileOperationManifest?.blocked ?? []).some((entry) => entry.tool === 'export_docx_pdf'),
      JSON.stringify(metaB.fileOperationManifest)
    );
    check(
      'B failed DOCX: the Word failure is reported',
      (metaB.fileOperationManifest?.failed ?? []).some((entry) => entry.tool === 'create_docx'),
      JSON.stringify(metaB.fileOperationManifest?.failed)
    );

    // ── Phase C — continuation in a process WITHOUT the artificial stall ────
    // The Word document created in Phase A is identical, so the continuation
    // must REUSE it (never duplicate it) and export the missing PDF from that
    // exact document. The stall was a controlled failure, not a property of the
    // second half of the workflow.
    const canonicalDocx = generatedDocs(kb.id).find(
      (doc) => doc.name === 'Ný stöðuskýrsla.docx' && doc.meta?.operation === 'docx.create'
    );
    const xlsxBefore = generatedDocs(kb.id).filter((d) => String(d.name ?? '').toLowerCase().endsWith('.xlsx')).length;
    try { await session.stop(); } catch { /* noop */ }
    session = null;
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GUNNARS_DB_PATH: DB_PATH,
        WEBVIEW2_USER_DATA_FOLDER: PROFILE,
        GNN_LLAMA_BASE_URL: FAKE_BASE,
      },
      label: 'file-reliability-continue',
      mountTimeoutMs: 180000,
    });
    driver = session.driver;
    try { await driver.manage().setTimeouts({ script: 180000, pageLoad: 180000 }); } catch { /* best */ }
    try { await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 }); } catch { /* best */ }
    await waitForMount(driver);
    await applyFixtureRoute(driver);
    await navigateToProject(driver, project.id, PROJECT);
    await openAtlas(driver);

    await fakeReset();
    await fakeQueue(
      action('create_docx', { title: 'Ný stöðuskýrsla', blocks: VALID_BLOCKS, outputName: 'Ný stöðuskýrsla.docx' }),
      action('export_docx_pdf', { outputName: 'Ný stöðuskýrsla.pdf' }),
      'Búið: Word-skjalið var endurnýtt og PDF-afritið er vistað.'
    );
    before = generatedDocs(kb.id).length;
    await sendTurn(driver, 'Búðu núna til Word-skýrsluna og PDF-afritið sem vantaði.');
    fresh = generatedDocs(kb.id).slice(before);
    const docxAfter = generatedDocs(kb.id).filter(
      (doc) => doc.name === 'Ný stöðuskýrsla.docx' && doc.meta?.operation === 'docx.create'
    );
    const pdfC = fresh.find((doc) => String(doc.name ?? '').toLowerCase().endsWith('.pdf'));
    const metaC = latestAssistantMeta();
    report.outputs.phaseC = fresh.map((doc) => ({
      name: doc.name,
      documentId: doc.id,
      operation: doc.meta?.operation,
      sourceDocumentIds: doc.meta?.sourceDocumentIds,
      sourceProvenance: doc.meta?.sourceProvenance,
      sourceSha256: doc.meta?.sourceSha256,
      sha256: doc.meta?.sha256,
      verificationLevel: doc.meta?.fileFacts?.verificationLevel,
    }));
    report.canonicalDocx = canonicalDocx
      ? { id: canonicalDocx.id, sha256: canonicalDocx.meta?.sha256 }
      : null;
    check(
      'C continuation: the Word document exists exactly once (reused, not duplicated)',
      !!canonicalDocx && docxAfter.length === 1,
      JSON.stringify({ canonical: canonicalDocx?.id, count: docxAfter.length })
    );
    check('C continuation: the missing PDF was created', !!pdfC, fresh.map((d) => d.name).join(', '));
    check(
      'C continuation: the PDF is bound to that Word document and its hash',
      !!canonicalDocx &&
        !!pdfC &&
        Array.isArray(pdfC.meta?.sourceDocumentIds) &&
        pdfC.meta.sourceDocumentIds.includes(canonicalDocx.id) &&
        pdfC.meta?.sourceProvenance?.boundByApp === true &&
        String(pdfC.meta?.sourceSha256?.[canonicalDocx.id] ?? '') === String(canonicalDocx.meta?.sha256 ?? ''),
      JSON.stringify({
        pdfSources: pdfC?.meta?.sourceDocumentIds,
        bound: pdfC?.meta?.sourceProvenance,
        pdfHash: pdfC?.meta?.sourceSha256,
        docxHash: canonicalDocx?.meta?.sha256,
      })
    );
    check(
      'C continuation: the already-completed Excel work was NOT duplicated',
      generatedDocs(kb.id).filter((d) => String(d.name ?? '').toLowerCase().endsWith('.xlsx')).length === xlsxBefore
    );
    report.phaseCManifest = metaC.fileOperationManifest;

    // ── Phase D — an identical replay reuses, never duplicates ──────────────
    const docsBeforeReplay = generatedDocs(kb.id).length;
    const revsBeforeReplay = dbRows('SELECT COUNT(*) AS n FROM artifact_revisions')[0]?.n ?? 0;
    await fakeReset();
    await fakeQueue(
      action('create_xlsx', XLSX_ARGS),
      'Excel-taflan var þegar til; sama skráin er endurnýtt.'
    );
    await sendTurn(driver, 'Búðu aftur til sömu Excel-töfluna með sömu kostnaðarliðum.');
    const docsAfterReplay = generatedDocs(kb.id).length;
    const revsAfterReplay = dbRows('SELECT COUNT(*) AS n FROM artifact_revisions')[0]?.n ?? 0;
    check('D replay: no duplicate document row was created', docsAfterReplay === docsBeforeReplay, `${docsBeforeReplay} -> ${docsAfterReplay}`);
    check('D replay: no duplicate Work Product revision was created', revsAfterReplay === revsBeforeReplay, `${revsBeforeReplay} -> ${revsAfterReplay}`);

    const [prodAfterPath, prodAfter] = productionDbHash();
    report.production.after = prodAfter;
    check('production database untouched', prodAfterPath === prodPath && prodAfter === prodBefore, `${prodBefore} -> ${prodAfter}`);
    check('the older same-name Word source is still byte-identical at the end', sha256(fixtures.older) === olderBefore);
    report.finalDocuments = generatedDocs(kb.id).map((doc) => ({ name: doc.name, operation: doc.meta?.operation }));

    const failed = checks.filter((c) => !c.ok);
    report.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
    console.log(`${TAG} ${report.verdict}: ${checks.length - failed.length}/${checks.length}`);
    if (failed.length) process.exitCode = 1;
  } finally {
    try { await session?.stop(); } catch { /* noop */ }
    try { fakeServer.kill(); } catch { /* noop */ }
    writeReport();
  }
}

main().catch((e) => {
  console.error(`${TAG} FAILED: ${e?.stack || e}`);
  writeReport();
  process.exit(1);
});
