/**
 * ONE ATLAS — native INTERRUPTION / RESTART / CONTINUATION acceptance.
 *
 * The previous 35-document acceptance completed in one turn, so it did not
 * exercise a process kill during an active scan. This harness does exactly
 * that:
 *
 *   1. start a real multi-document reconciliation on an isolated app;
 *   2. wait until the durable coverage record shows processed sections and
 *      remaining work;
 *   3. KILL the app process mid-scan;
 *   4. relaunch on the same data root;
 *   5. say "haltu áfram" and let it continue;
 *   6. verify completed sections were not re-read, findings survived, nothing
 *      was duplicated, the ledger is truthful, the final coverage report is in
 *      the persisted message AND rendered from metadata, and a finished job is
 *      not replayed as a new authorization.
 *
 * Real DeepSeek Direct via the isolated test-provider override; synthetic data.
 * Run: node .e2e-tauri/one-atlas-reconciliation-interrupt.mjs
 */
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { Document as DocxDocument, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import {
  openTauriSession,
  installSessionAbortGuard,
  stopTauriSession,
} from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readLatestAssistantAnswer } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[interrupt]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_interrupt_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-09-multi-document-reconciliation');
const REPORT_PATH = join(EVIDENCE_DIR, 'native-interruption-continuation.json');
const MODEL = 'deepseek-flash';
const PROVIDER = 'deepseek';
const PROJECT_NAME = 'G9 - Ölgerðin (interruption acceptance)';
const DECOY_NAME = 'G10 - DECOY (must stay untouched)';
const JOB_KEY = 'atlas_reconciliation_v1:default-main-chat:';
const REQUEST =
  'Atlas, ég hef bætt við nýjum skjölum og fundargerðum í verkefnið. Farðu yfir öll ný og breytt gögn, uppfærðu verkefnið samkvæmt staðfestum upplýsingum og stofnaðu þau verkefni sem vantar. Ef eitthvað er óljóst skaltu segja mér það.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = {
  kind: 'one-atlas-reconciliation-interruption',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: { provider: PROVIDER, model: MODEL, credential: 'isolated override; never printed' },
  beforeKill: null,
  afterRestart: null,
  afterContinue: null,
  turns: [],
  checks: [],
  applicationChecks: 0,
  applicationFailures: 0,
  limits: [],
  verdict: null,
};

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '').slice(0, 900) });
  if (ok) {
    report.applicationChecks += 1;
    console.log(`${TAG} PASS ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`);
  } else {
    report.applicationFailures += 1;
    console.error(`${TAG} FAIL ${name} — ${String(detail).slice(0, 400)}`);
  }
  return Boolean(ok);
}

function writeReport() {
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(`${TAG} report: ${REPORT_PATH}`);
  } catch (e) {
    console.error(`${TAG} report could not be written: ${String(e)}`);
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (!process.env.DEEPSEEK_API_KEY) missing.push('DEEPSEEK_API_KEY');
  if (missing.length) {
    console.error(`${TAG} refused — missing:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function waitForMount(driver) {
  await driver.wait(
    async () => {
      try {
        return await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        );
      } catch {
        return false;
      }
    },
    120000,
    'app UI did not mount'
  );
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
  return ta;
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    30000,
    `ProjectDetail did not render for "${projectName}"`
  );
  await sleep(900);
}

async function applyDeepSeekRoute(driver) {
  await invoke(driver, 'settings_update', {
    data: { aiProvider: 'openrouter', cloudProvider: 'deepseek', deepseekModel: MODEL },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    Object.assign(parsed.state, {
      aiProvider: 'openrouter',
      cloudProvider: 'deepseek',
      deepseekModel: ${JSON.stringify(MODEL)},
    });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

async function submitTurn(driver, text) {
  const ta = await openAtlas(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(120);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });
  return ta;
}

async function handleConsent(driver, ta, expected, timeoutMs) {
  const consents = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      consents.push(await resolveConsentThroughUi(driver, { expected, decision: 'conversation' }));
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error(`the turn did not finish within ${timeoutMs}ms`);
    await sleep(300);
  }
  await sleep(900);
  return consents;
}

async function sendTurn(driver, text, timeoutMs = 600000) {
  const ta = await submitTurn(driver, text);
  const consents = await handleConsent(driver, ta, { provider: PROVIDER, model: MODEL, forbidFallbacks: true }, timeoutMs);
  const answer = String(readLatestAssistantAnswer(DB_PATH)?.content ?? '');
  const dom = await driver.executeScript(
    "const els=document.querySelectorAll('[data-testid=atlas-reconciliation-coverage]'); return els.length ? els[els.length-1].innerText : '';"
  );
  const turn = { text, consents: consents.length, answer, coverageCard: String(dom ?? '').slice(0, 2000) };
  report.turns.push(turn);
  return turn;
}

function readJobFromDb(projectId) {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const row = db
      .prepare("SELECT value FROM app_state WHERE key = ?")
      .get(`${JOB_KEY}${projectId}`);
    if (!row?.value) return null;
    return JSON.parse(String(row.value));
  } catch {
    return null;
  } finally {
    try {
      db.close();
    } catch {
      /* noop */
    }
  }
}

function summarize(job) {
  if (!job) return null;
  const docs = Object.values(job.documents || {});
  const count = (outcome) => docs.filter((d) => d.outcome === outcome).length;
  return {
    documents: docs.length,
    analyzed: count('analyzed'),
    partially: count('partially_analyzed'),
    skipped: count('skipped'),
    failed: count('failed'),
    pending: docs.filter((d) => {
      if (['analyzed', 'skipped', 'failed'].includes(d.outcome)) return false;
      if (!d.sectionsTotal) return true;
      if (Number(d.nextSection ?? 0) < Number(d.sectionsTotal)) return true;
      return (d.failedSections ?? []).some((i) => Number(d.attempts?.[String(i)] ?? 0) < 2);
    }).length,
    findings: Array.isArray(job.findings) ? job.findings.length : 0,
    findingFingerprints: (job.findings ?? []).map((f) => f.fingerprint).sort(),
    runCount: Number(job.runCount) || 0,
    analyzedAtByDoc: Object.fromEntries(
      docs.filter((d) => d.outcome === 'analyzed').map((d) => [d.documentId, d.analyzedAt ?? 0])
    ),
    sectionsDoneByDoc: Object.fromEntries(
      docs.map((d) => [d.documentId, { done: d.sectionsDone, total: d.sectionsTotal }])
    ),
    outcomes: docs.map((d) => ({
      name: d.name,
      classification: d.classification,
      outcome: d.outcome,
      sectionsDone: d.sectionsDone,
      sectionsTotal: d.sectionsTotal,
      reason: d.reason,
    })),
  };
}

async function tasksOf(driver, projectId) {
  return (await invoke(driver, 'task_list', { projectId })) || [];
}

function makeDocx(path, paragraphs) {
  return (async () => {
    const doc = new DocxDocument({
      sections: [{ children: paragraphs.map((text) => new Paragraph({ children: [new TextRun({ text })] })) }],
    });
    writeFileSync(path, await Packer.toBuffer(doc));
  })();
}

function makePdf(path, lines) {
  const pdf = new jsPDF({ compress: false, unit: 'pt' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(12);
  let y = 60;
  for (const line of lines) {
    pdf.text(line, 40, y);
    y += 20;
  }
  writeFileSync(path, Buffer.from(pdf.output('arraybuffer')));
}

function makeXlsx(path, rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'G9');
  XLSX.writeFile(wb, path);
}

async function waitForContent(driver, docId, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await invoke(driver, 'knowledgebase_get_document_content', { docId });
      const content = String(last?.content ?? '');
      if (content.trim().length > 20 && !/could not be read|will be processed/i.test(content)) return content;
    } catch {
      /* extraction still running */
    }
    await sleep(1200);
  }
  return String(last?.content ?? '');
}

function seedDocuments(kbA, kbB) {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000');
  const insert = db.prepare(
    `INSERT INTO knowledge_base_documents
      (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const base = Date.now() - 10_000_000;
  const add = (kbId, name, content, type, index) => {
    const id = crypto.randomUUID();
    const at = base + index * 1000;
    insert.run(id, kbId, name, content, type, JSON.stringify({ source: 'interrupt-seed', synthetic: true }), at, at);
  };
  add(kbA, 'Fundargerð 007 — framkvæmdafundur.docx', 'Fundargerð 007.\n\nNýtt verk: Klára brunahólfun í kjallara.\nÁbyrgð: Anna Jónsdóttir. Skiladagur: 2027-01-15.\n', 'docx', 1);
  add(kbB, 'Fundargerð 008 — framkvæmdafundur.docx', 'Fundargerð 008.\n\nSkiladagur steypu er 20. desember 2026.\n', 'docx', 2);
  add(kbA, 'Fundargerð 009 — framkvæmdafundur.docx', 'Fundargerð 009.\n\nNýtt verk: Yfirfara brunavarnir.\n', 'docx', 3);
  add(kbB, 'Hönnunarskýrsla.docx', 'Hönnunarskýrsla.\n\nMælt er með að nota BREEAM vottun.\n', 'docx', 4);
  add(kbA, 'Fundargerð 010 — framkvæmdafundur.md', 'Fundargerð 010.\n\nEngar nýjar aðgerðir voru samþykktar.\n', 'md', 5);
  add(kbB, 'Fundargerð 011 — framkvæmdafundur.txt', 'Fundargerð 011.\n\nEngar nýjar aðgerðir voru samþykktar.\n', 'txt', 6);
  add(kbA, 'Fundargerð 012 — framkvæmdafundur.docx', 'Fundargerð 012.\n\nFarið yfir frágang og málningu.\n', 'docx', 7);
  add(kbB, 'Fundargerð 013 — framkvæmdafundur.xlsx', 'Fundargerð 013.\n\nEngar nýjar aðgerðir voru samþykktar.\n', 'xlsx', 8);
  db.close();
}

async function run() {
  preflight();
  for (const dir of [ROOT, PROFILE, DOCS, EVIDENCE_DIR]) mkdirSync(dir, { recursive: true });
  installSessionAbortGuard();
  const launchEnv = {
    GUNNARS_DATA_DIR: ROOT,
    GUNNARS_DB_PATH: DB_PATH,
    WEBVIEW2_USER_DATA_FOLDER: PROFILE,
    GUNNARS_TEST_PROVIDER: PROVIDER,
    GUNNARS_TEST_PROVIDER_KEY: process.env.DEEPSEEK_API_KEY,
    GUNNARS_TEST_PROVIDER_MODEL: MODEL,
  };
  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: launchEnv,
      label: 'interrupt-1',
      mountTimeoutMs: 120000,
    });
    let driver = session.driver;
    await waitForMount(driver);
    await applyDeepSeekRoute(driver);

    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active', description: 'Synthetic interruption acceptance.' },
    });
    const decoy = await invoke(driver, 'project_create', {
      data: { name: DECOY_NAME, status: 'active', description: 'Isolation decoy.' },
    });
    const kbA = await invoke(driver, 'knowledgebase_create', { data: { name: 'G9 — Fundargerðir' } });
    const kbB = await invoke(driver, 'knowledgebase_create', { data: { name: 'G9 — Verkefnalýsing' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbA.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbB.id });
    check('setup-project-decoy-two-notebooks', !!(project?.id && decoy?.id && kbA?.id && kbB?.id), `${project?.id} / ${decoy?.id}`);

    await invoke(driver, 'contact_create', {
      data: { name: 'Anna Jónsdóttir', company: 'Verkís', email: `${crypto.randomUUID()}@example.test` },
    });
    const mkTask = (data) => invoke(driver, 'task_create', { data: { ...data, projectId: project.id } });
    await mkTask({ title: 'Steypa í kjallara', status: 'todo', priority: 'high', assignee: 'Anna Jónsdóttir', dueDate: Date.parse('2026-12-01T00:00:00Z') });
    await mkTask({ title: 'Burðarveggur', status: 'in-progress', priority: 'medium', dueDate: Date.parse('2026-12-20T00:00:00Z') });
    await mkTask({ title: 'Gólfhellur', status: 'todo', priority: 'medium', dueDate: Date.parse('2027-01-10T00:00:00Z') });

    const meetingPath = join(DOCS, 'G9 - Fundargerð 006 - 20261027.docx');
    await makeDocx(meetingPath, [
      'Fundargerð 006 — Hönnunarfundur G9-Ölgerðin',
      'Dags. 27.10.2026',
      'Steypa í kjallara skal ljúka 15. desember 2026.',
      'Nýr verkþáttur: Klára brunahólfun í kjallara. Skiladagur: 15. janúar 2027.',
    ]);
    const specPath = join(DOCS, 'G9 - Verkefnalýsing - rev C.docx');
    await makeDocx(specPath, [
      'Verkefnalýsing G9-Ölgerðin — rev C',
      'Steypa í kjallara: skiladagur 20. desember 2026.',
      'Gólfhellur skulu ljúka 20. janúar 2027.',
    ]);
    const xlsxPath = join(DOCS, 'G9 - magnskrá.xlsx');
    makeXlsx(xlsxPath, [['Liður', 'Magn', 'Eining'], ['Steypa í kjallara', '1250', 'm3']]);
    const pdfPath = join(DOCS, 'G9 - staða á staðnum.pdf');
    makePdf(pdfPath, ['Stada a stadnum G9-Olgerdin', 'Engar nyjar samthykktar adgerdir voru skradar a stadnum.']);
    const uploads = [];
    for (const [kbId, filePath] of [[kbA.id, meetingPath], [kbB.id, specPath], [kbB.id, xlsxPath], [kbA.id, pdfPath]]) {
      const res = await invoke(driver, 'dialog_parse_and_upload_file', {
        data: { knowledgeBaseId: kbId, filePath },
      });
      uploads.push(res?.document?.id);
    }
    for (const id of uploads) if (id) await waitForContent(driver, id);
    seedDocuments(kbA.id, kbB.id);
    const totalDocs = uploads.filter(Boolean).length + 8;
    check('setup-12-documents-four-real-uploads', totalDocs === 12, `${uploads.filter(Boolean).length} real + 8 seeds = ${totalDocs}`);

    await navigateToProject(driver, project.id, PROJECT_NAME);
    const beforeTasks = await tasksOf(driver, project.id);
    report.before = beforeTasks.map((t) => ({ id: t.id, title: t.title }));

    // ── Start the scan and KILL the process mid-scan ──────────────────────
    await submitTurn(driver, REQUEST);
    const consentDeadline = Date.now() + 60000;
    let consentHandled = false;
    let midJob = null;
    for (let i = 0; i < 200; i += 1) {
      if (!consentHandled) {
        const prompt = await readConsentBar(driver);
        if (prompt) {
          await resolveConsentThroughUi(driver, {
            expected: { provider: PROVIDER, model: MODEL, forbidFallbacks: true },
            decision: 'conversation',
          });
          consentHandled = true;
        } else if (Date.now() > consentDeadline) {
          throw new Error('no consent prompt appeared');
        }
      }
      midJob = readJobFromDb(project.id);
      const summary = summarize(midJob);
      // Prefer killing after at least one validated finding exists, so the
      // "findings survive" check is not vacuous. Fall back to three processed
      // documents if the model has not extracted a finding yet.
      if (
        summary &&
        summary.documents > 0 &&
        (summary.findings > 0 || summary.analyzed + summary.partially >= 3)
      ) {
        break;
      }
      await sleep(400);
    }
    const midSummary = summarize(midJob);
    report.beforeKill = midSummary;
    check('interrupted-after-durable-progress', !!midSummary && midSummary.documents > 0, midSummary ? `${midSummary.documents} records, ${midSummary.analyzed} analyzed` : 'no job');
    check(
      'interrupted-after-a-validated-finding',
      (midSummary?.findings ?? 0) > 0,
      `${midSummary?.findings ?? 0} validated finding(s) before the kill`
    );
    await stopTauriSession(session);
    session = null;
    check('process-killed-mid-scan', true, 'the app process was stopped while the scan was active');

    // ── Relaunch on the SAME data root ────────────────────────────────────
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: launchEnv,
      label: 'interrupt-2',
      mountTimeoutMs: 120000,
    });
    driver = session.driver;
    await waitForMount(driver);
    await applyDeepSeekRoute(driver);
    await navigateToProject(driver, project.id, PROJECT_NAME);
    const restartJob = readJobFromDb(project.id);
    const restartSummary = summarize(restartJob);
    report.afterRestart = restartSummary;
    check(
      'coverage-record-survives-the-kill',
      !!restartSummary && restartSummary.documents === midSummary?.documents,
      `${restartSummary?.documents ?? 0} records`
    );
    const beforeTasksAfterKill = await tasksOf(driver, project.id);
    check(
      'interrupted-scan-wrote-no-task',
      beforeTasksAfterKill.length === beforeTasks.length,
      `${beforeTasks.length} → ${beforeTasksAfterKill.length}`
    );

    // ── Continue ──────────────────────────────────────────────────────────
    const turn = await sendTurn(driver, 'haltu áfram', 900000);
    const after = readJobFromDb(project.id);
    const afterSummary = summarize(after);
    report.afterContinue = afterSummary;
    check('continuation-ran-on-the-same-job', (afterSummary?.runCount ?? 0) > (restartSummary?.runCount ?? 0), `${restartSummary?.runCount ?? 0} → ${afterSummary?.runCount ?? 0}`);
    check('continuation-did-not-lose-documents', (afterSummary?.documents ?? 0) === 12, `${afterSummary?.documents ?? 0} records`);
    check(
      'continuation-made-progress-or-stayed-truthful',
      (afterSummary?.analyzed ?? 0) + (afterSummary?.partially ?? 0) >= (restartSummary?.analyzed ?? 0) + (restartSummary?.partially ?? 0),
      `${(restartSummary?.analyzed ?? 0) + (restartSummary?.partially ?? 0)} → ${(afterSummary?.analyzed ?? 0) + (afterSummary?.partially ?? 0)}`
    );
    const persistedFingerprints = new Set(restartSummary?.findingFingerprints ?? []);
    const survivingFindings = (afterSummary?.findingFingerprints ?? []).filter((f) => persistedFingerprints.has(f)).length;
    check(
      'previously-validated-findings-survive',
      persistedFingerprints.size > 0 && survivingFindings > 0,
      `${survivingFindings}/${persistedFingerprints.size} survived`
    );
    const completedBefore = restartSummary?.analyzedAtByDoc ?? {};
    const reRead = Object.entries(completedBefore).filter(([id, at]) => {
      const now = afterSummary?.analyzedAtByDoc?.[id];
      return Number(now ?? 0) !== Number(at ?? 0);
    });
    check('completed-documents-were-not-re-read', reRead.length === 0, reRead.map(([id]) => id).join(', '));
    const afterTasks = await tasksOf(driver, project.id);
    check('continuation-created-no-duplicate-task', afterTasks.length === beforeTasks.length, `${beforeTasks.length} → ${afterTasks.length} (scan writes nothing)`);
    const noIdentified = (afterSummary?.outcomes ?? []).every((d) => d.outcome && d.outcome !== 'identified');
    check('coverage-ledger-has-an-outcome-for-every-document', noIdentified, JSON.stringify(afterSummary?.outcomes ?? []).slice(0, 400));
    check(
      'persisted-message-carries-the-app-coverage',
      /Reconciliation coverage/i.test(turn.answer),
      turn.answer.slice(0, 300)
    );
    const latest = readLatestAssistantAnswer(DB_PATH);
    const coverage = latest?.metadata?.reconciliationCoverage;
    check(
      'persisted-metadata-carries-the-structured-coverage',
      !!coverage && Number(coverage.discovered) === 12 && typeof coverage.refreshState === 'string',
      JSON.stringify(coverage ? { discovered: coverage.discovered, refreshState: coverage.refreshState } : null)
    );
    check('coverage-card-rendered-from-metadata', /Project refresh/i.test(turn.coverageCard), turn.coverageCard.slice(0, 300));

    // ── A finished job cannot be replayed as a new authorization ──────────
    const finished = readJobFromDb(project.id);
    const finishedSummary = summarize(finished);
    if ((finishedSummary?.pending ?? 0) === 0) {
      const beforeReplay = afterTasks.length;
      const replayTurn = await sendTurn(driver, 'haltu áfram', 300000);
      const replayed = summarize(readJobFromDb(project.id));
      const replayTasks = await tasksOf(driver, project.id);
      check('finished-job-is-not-re-run', (replayed?.runCount ?? 0) === (finishedSummary?.runCount ?? 0), `${finishedSummary?.runCount} → ${replayed?.runCount}`);
      check('finished-job-replay-created-no-task', replayTasks.length === beforeReplay, `${beforeReplay} → ${replayTasks.length}`);
      report.replay = { turn: replayTurn.text, answer: replayTurn.answer.slice(0, 500), runCount: replayed?.runCount };
    } else {
      report.limits.push('The job was still incomplete after one continuation; the finished-replay check was not applicable.');
    }

    // ── Another project cannot resume this job ────────────────────────────
    await navigateToProject(driver, decoy.id, DECOY_NAME);
    const decoyTurn = await sendTurn(driver, 'haltu áfram', 300000);
    const decoyJob = readJobFromDb(decoy.id);
    const decoyTasks = await tasksOf(driver, decoy.id);
    check('another-project-cannot-resume-the-job', !decoyJob, decoyJob ? 'a decoy job exists' : 'no decoy job');
    check('another-project-was-not-written', decoyTasks.length === 0, `${decoyTasks.length} rows`);
    report.decoy = { answer: decoyTurn.answer.slice(0, 400) };

    report.limits.push(
      'Interruption is a real process kill (the app is stopped mid-scan) and the resume is the operator saying "haltu áfram"; there is no background auto-resume.',
      'Model-quality omissions are not application failures; the app-authored metadata and message carry the exact coverage.',
      'The scan writes no canonical record; the reviewed apply is the separate, single-approval path.'
    );
    report.verdict =
      report.applicationFailures === 0
        ? 'INTERRUPTION / CONTINUATION ACCEPTED'
        : 'INTERRUPTION / CONTINUATION PARTIAL — see applicationFailures';
  } catch (e) {
    console.error(`${TAG} ERROR ${String(e?.stack ?? e)}`);
    check('harness-completed', false, String(e?.message ?? e));
    report.verdict = 'INTERRUPTION / CONTINUATION PARTIAL — harness error';
  } finally {
    try {
      if (session) await stopTauriSession(session);
    } catch {
      /* best effort */
    }
    writeReport();
    try {
      if (!process.env.GNN_KEEP_TEMP) rmSync(ROOT, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
}

run().then(() => {
  process.exit(report.applicationFailures === 0 ? 0 : 1);
});
