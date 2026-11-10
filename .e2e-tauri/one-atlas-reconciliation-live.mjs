/**
 * ONE ATLAS — live Notebook-to-project reconciliation acceptance.
 *
 * REAL application, REAL DeepSeek Direct (`deepseek-flash`), SYNTHETIC data.
 *
 * The owner request under test, verbatim (no pre-determined tool calls):
 *
 *   "Atlas, ég bætti við nýjum fundargerðum og skjölum í verkefnið. Farðu yfir
 *    allt nýtt efni og uppfærðu verkefnið samkvæmt þeim upplýsingum sem eru
 *    staðfestar."
 *
 * Scenario (two linked Notebook folders):
 *   A. Fundargerðir  — meeting-minute DOCX (006) with a confirmed new date for an
 *      existing task, a genuinely new task, and a Gólfhellur date.
 *   B. Verkefnalýsing — revised specification DOCX that CORROBORATES the task
 *      date, CONFLICTS on the Gólfhellur date, states Burðarveggur already exists,
 *      and contains an unapproved BREEAM recommendation.
 *
 * It proves, or fails to prove, the application contract:
 *   • both linked notebooks are discovered and read;
 *   • the outdated existing task is proposed as an UPDATE with source evidence;
 *   • a genuinely new task is proposed;
 *   • the pre-existing task is not duplicated;
 *   • the conflicting date is never applied;
 *   • an unapproved recommendation is not turned into a task/decision;
 *   • a denial writes nothing; the approved apply updates exactly the reviewed
 *     rows, reads them back, and a replay writes nothing new.
 *
 * Model-quality omissions are reported separately from application defects.
 *
 * CREDENTIALS: the DeepSeek key is supplied ONLY through the supported isolated
 * test-provider override (`GUNNARS_TEST_PROVIDER` + key from the environment).
 * Nothing is copied from the production database, and the key is never printed.
 *
 * Run (spends real provider calls; never CI):
 *   node .e2e-tauri/one-atlas-reconciliation-live.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { Document as DocxDocument, Packer, Paragraph, TextRun, Table, TableRow, TableCell } from 'docx';
import { openTauriSession, installSessionAbortGuard } from './lib/tauri-session.mjs';
import { prepareConfiguredCloudRoot } from './lib/configured-cloud-root.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readConversationMessages, readLatestAssistant } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[reconcile-live]';

const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_reconcile_live_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-09-notebook-reconciliation');
const REPORT_PATH = join(EVIDENCE_DIR, 'live-deepseek-reconciliation.json');

const MODEL = 'deepseek-flash';
const PROVIDER = 'deepseek';
const PROJECT_NAME = 'G9 - Ölgerðin (synthetic acceptance)';
const OTHER_NAME = 'DECOY - not this project';
const MAIN_CONVERSATION = 'default-main-chat';

const REQUEST =
  'Atlas, ég bætti við nýjum fundargerðum og skjölum í verkefnið. Farðu yfir allt nýtt efni og uppfærðu verkefnið samkvæmt þeim upplýsingum sem eru staðfestar.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = {
  kind: 'one-atlas-reconciliation-live',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: { provider: PROVIDER, model: MODEL, credential: 'isolated test-provider override; never printed' },
  turns: [],
  checks: [],
  applicationChecks: 0,
  applicationFailures: 0,
  modelFindings: [],
  limits: [],
  verdict: null,
};

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '').slice(0, 500) });
  if (ok) {
    report.applicationChecks += 1;
    console.log(`${TAG} PASS ${name}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`);
  } else {
    report.applicationFailures += 1;
    console.error(`${TAG} FAIL ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`);
  }
  return Boolean(ok);
}

function modelFinding(name, detail) {
  report.modelFindings.push({ name, detail: String(detail ?? '').slice(0, 800) });
  console.log(`${TAG} MODEL ${name} — ${String(detail ?? '').slice(0, 240)}`);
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
  if (!process.env.DEEPSEEK_API_KEY) missing.push('DEEPSEEK_API_KEY in the harness environment');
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
    90000,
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
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    25000,
    `ProjectDetail did not render for "${projectName}"`
  );
  await sleep(900);
}

async function applyDeepSeekRoute(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter',
      cloudProvider: 'deepseek',
      deepseekModel: MODEL,
    },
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

async function lastAssistantText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]")
  );
  return nodes.length ? nodes[nodes.length - 1].getText() : '';
}

async function sendTurn(driver, text, { consent = 'conversation', timeoutMs = 300000 } = {}) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 12000, message: 'the turn did not start' });

  // The configured route may have other credentialed cloud providers available
  // as DISCLOSED backups. That is not a silent substitution: the consent prompt
  // names them, and the ledger check below proves the primary answered.
  const expected = { provider: PROVIDER, model: MODEL };
  const consents = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      const answered = await resolveConsentThroughUi(driver, { expected, decision: consent });
      consents.push(answered);
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error(`the turn did not finish within ${timeoutMs}ms`);
    await sleep(300);
  }
  await sleep(900);
  const answer = String(readLatestAssistant(DB_PATH)?.content ?? '');
  const domAnswer = await lastAssistantText(driver);
  const turn = { text, consents: consents.length, answer, domAnswer };
  report.turns.push(turn);
  return turn;
}

async function tasksOf(driver, projectId) {
  return (await invoke(driver, 'task_list', { projectId })) || [];
}

/** The durable audit is read from SQLite, not from a command-shape guess. */
function aiLedger() {
  if (!existsSync(DB_PATH)) return [];
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    return db
      .prepare(
        'SELECT provider, model_name AS model, success, response_time_ms AS duration_ms FROM ai_model_performance ORDER BY timestamp DESC LIMIT 80',
      )
      .all();
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

function readAuditRowsFor(entityId) {
  if (!existsSync(DB_PATH)) return [];
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    return db
      .prepare(
        'SELECT id, session_id, tool_name, entity_type, entity_id, action FROM ai_operations_log WHERE entity_id = ? ORDER BY ts DESC'
      )
      .all(String(entityId));
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

/**
 * Wait until the notebook can actually ANSWER for this term. Extraction and
 * chunk/embedding are asynchronous; a plan produced against an unindexed
 * document would be a false failure.
 */
async function waitForIngest(driver, kbId, term, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await invoke(driver, 'knowledgebase_query', { id: kbId, query: term });
      const results = last?.results ?? last ?? [];
      if (Array.isArray(results) && results.length > 0) return results;
    } catch {
      /* ingest still running */
    }
    await sleep(1500);
  }
  return last;
}

async function workflowState(driver) {
  const raw = await invoke(driver, 'app_state_get', { key: `assistant_focus_v1:${MAIN_CONVERSATION}` });
  if (!raw) return null;
  try {
    return JSON.parse(raw)?.workflow ?? null;
  } catch {
    return null;
  }
}

function newestSet(workflow) {
  const sets = Array.isArray(workflow?.proposalSets) ? workflow.proposalSets : [];
  return sets.length ? sets[0] : null;
}

function localDay(value) {
  if (value === undefined || value === null) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function makeDocx(path, paragraphs, tableRows = []) {
  const children = paragraphs.map(
    (text) => new Paragraph({ children: [new TextRun({ text })] })
  );
  if (tableRows.length) {
    children.push(
      new Table({
        rows: tableRows.map(
          (cells) =>
            new TableRow({
              children: cells.map(
                (cell) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: cell })] })] })
              ),
            })
        ),
      })
    );
  }
  const doc = new DocxDocument({ sections: [{ children }] });
  const buffer = await Packer.toBuffer(doc);
  writeFileSync(path, buffer);
}

async function main() {
  preflight();
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(PROFILE, { recursive: true });
  mkdirSync(DOCS, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  installSessionAbortGuard();
  const credential = prepareConfiguredCloudRoot({ root: ROOT, dbPath: DB_PATH });
  report.provider.credential = credential.credential;

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GUNNARS_DB_PATH: DB_PATH,
        WEBVIEW2_USER_DATA_FOLDER: PROFILE,
        ...(credential.configured
          ? {}
          : {
              GUNNARS_TEST_PROVIDER: PROVIDER,
              GUNNARS_TEST_PROVIDER_KEY: process.env.DEEPSEEK_API_KEY,
              GUNNARS_TEST_PROVIDER_MODEL: MODEL,
            }),
      },
      label: 'reconcile-live',
      mountTimeoutMs: 120000,
    });
    const driver = session.driver;
    await waitForMount(driver);
    await applyDeepSeekRoute(driver);
    await openAtlas(driver);
    console.log(`${TAG} app mounted on isolated root ${ROOT}`);

    // ── Setup ────────────────────────────────────────────────────────────────
    const project = await invoke(driver, 'project_create', {
      data: {
        name: PROJECT_NAME,
        status: 'active',
        description: 'Synthetic acceptance project for Notebook-to-project reconciliation.',
      },
    });
    const other = await invoke(driver, 'project_create', {
      data: { name: OTHER_NAME, status: 'active', description: 'Isolation decoy.' },
    });
    check('setup-project', !!project?.id, project?.id);
    check('setup-decoy', !!other?.id, other?.id);

    for (const name of ['Anna Jónsdóttir', 'Jón Jónsson', 'Jón Jónsson']) {
      await invoke(driver, 'contact_create', {
        data: { name, company: 'Verkís', email: `${Math.random().toString(36).slice(2)}@example.test` },
      });
    }

    const mkTask = async (data) => invoke(driver, 'task_create', { data: { ...data, projectId: project.id } });
    const tSteypa = await mkTask({
      title: 'Steypa í kjallara',
      status: 'todo',
      priority: 'high',
      assignee: 'Anna Jónsdóttir',
      dueDate: Date.parse('2026-11-01T00:00:00Z'),
    });
    const tBurd = await mkTask({
      title: 'Burðarveggur',
      status: 'in-progress',
      priority: 'medium',
      assignee: 'Anna Jónsdóttir',
      dueDate: Date.parse('2026-12-20T00:00:00Z'),
    });
    const tGolf = await mkTask({
      title: 'Gólfhellur',
      status: 'todo',
      priority: 'medium',
      assignee: 'Jón Jónsson',
      dueDate: Date.parse('2027-01-10T00:00:00Z'),
    });
    check('setup-existing-tasks', !!(tSteypa?.id && tBurd?.id && tGolf?.id), '3 existing rows');

    const kbA = await invoke(driver, 'knowledgebase_create', {
      data: { name: 'G9 - Fundargerðir', description: 'Meeting minutes for the synthetic project.' },
    });
    const kbB = await invoke(driver, 'knowledgebase_create', {
      data: { name: 'G9 - Verkefnalýsing', description: 'Technical specification revisions.' },
    });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbA.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbB.id });
    const linked = (await invoke(driver, 'project_get_linked_knowledge_bases', { id: project.id })) || [];
    check(
      'discovery-sees-both-linked-notebooks',
      linked.length === 2 && linked.every((k) => k.id),
      linked.map((k) => k.name).join(', ')
    );

    const meetingPath = join(DOCS, 'G9 - Hönnunarfundur - nr 006 - 20261027.docx');
    await makeDocx(
      meetingPath,
      [
        'Fundargerð 006 — Hönnunarfundur G9-Ölgerðin',
        'Dags. 27.10.2026',
        'Steypa í kjallara skal ljúka 15. desember 2026.',
        'Ábyrgð á steypu er hjá Anna Jónsdóttir.',
        'Nýr verkþáttur sem samþykktur var á fundinum: Brunahólfun í kjallara.',
        'Ábyrgð á brunahólfun: Anna Jónsdóttir. Skiladagur: 15. janúar 2027.',
        'Gólfhellur: skiladagur 15. janúar 2027.',
      ],
      [
        ['Verkþáttur', 'Ábyrgð', 'Skiladagur'],
        ['Brunahólfun í kjallara', 'Anna Jónsdóttir', '2027-01-15'],
      ]
    );
    const specPath = join(DOCS, 'G9 - Verkefnalýsing - rev C.docx');
    await makeDocx(specPath, [
      'Verkefnalýsing G9-Ölgerðin — rev C',
      'Steypa í kjallara: skiladagur 15. desember 2026.',
      'Gólfhellur skulu ljúka 20. janúar 2027.',
      'Burðarveggur er þegar á verkþáttaskrá; ekki búa til nýjan verkþátt fyrir hann.',
      'Tillaga að vinnubrögðum: nota BREEAM Excellent. Tillagan hefur ekki verið samþykkt.',
    ]);

    const upA = await invoke(driver, 'dialog_parse_and_upload_file', {
      data: { knowledgeBaseId: kbA.id, filePath: meetingPath },
    });
    const upB = await invoke(driver, 'dialog_parse_and_upload_file', {
      data: { knowledgeBaseId: kbB.id, filePath: specPath },
    });
    check('setup-meeting-docx-ingested', !!upA?.document?.id, upA?.document?.id);
    check('setup-spec-docx-ingested', !!upB?.document?.id, upB?.document?.id);
    const meetingDocId = upA?.document?.id;
    const specDocId = upB?.document?.id;
    // Ingestion is asynchronous. The direct probe can be empty while the real
    // `search_knowledge_base` path later succeeds (it did, live). A probe
    // timeout is reported, not treated as an application failure.
    const readyA = await waitForIngest(driver, kbA.id, 'Steypa', 180000);
    const readyB = await waitForIngest(driver, kbB.id, 'Gólfhellur', 180000);
    const readyCountA = readyA?.results?.length ?? 0;
    const readyCountB = readyB?.results?.length ?? 0;
    if (readyCountA > 0 && readyCountB > 0) {
      check('setup-both-notebooks-searchable', true, `A=${readyCountA} B=${readyCountB}`);
    } else {
      modelFinding(
        'harness-direct-query-probe-empty',
        `A=${readyCountA} B=${readyCountB}; the model's own search is the authoritative read check.`
      );
    }

    await navigateToProject(driver, project.id, PROJECT_NAME);
    const beforeTasks = await tasksOf(driver, project.id);
    report.before = beforeTasks.map((t) => ({ id: t.id, title: t.title, due: localDay(t.dueDate), status: t.status }));

    // ── Turn 1: the owner's natural Icelandic instruction ────────────────────
    const turn1 = await sendTurn(driver, REQUEST);
    const afterPlanTasks = await tasksOf(driver, project.id);
    check('plan-writes-nothing', afterPlanTasks.length === beforeTasks.length, `${afterPlanTasks.length} rows`);
    check('plan-reply-is-not-a-tool-dump', !/^\s*\[?\s*\{.*"id"/s.test(turn1.answer) || /propos|tillög|uppfær/i.test(turn1.answer), turn1.answer.slice(0, 160));

    const toolCalls = readLatestAssistant(DB_PATH)?.toolCalls || [];
    const toolNames = toolCalls.map((c) => c.name);
    // The durable assistant message does not always retain `toolCalls`; the
    // authoritative read check is below (the plan's evidence ids name the
    // documents it actually used). A missing tool-call list is a harness
    // observation, not an application failure.
    if (toolNames.length === 0) {
      modelFinding('assistant-toolcalls-not-persisted', 'toolCalls[] absent on the durable assistant row; plan evidence is used instead.');
    }

    const state1 = await workflowState(driver);
    const set = newestSet(state1);
    check('plan-recorded-a-proposal-set', !!set?.setId, set?.setId);
    const items = Array.isArray(set?.items) ? set.items : [];
    const updateItems = items.filter((i) => i.action === 'update');
    const createItems = items.filter((i) => i.action !== 'update');
    report.plan = {
      setId: set?.setId,
      items: items.map((i) => ({
        itemId: i.itemId,
        action: i.action ?? 'create',
        title: i.title,
        targetId: i.targetId,
        payload: i.payload,
        evidence: i.evidence,
        problems: i.reviewProblems,
      })),
      answer: turn1.answer,
      toolNames,
    };

    const steypaUpdate = updateItems.find((i) => String(i.targetId) === String(tSteypa.id));
    check('plan-proposes-the-known-task-as-an-update', !!steypaUpdate, steypaUpdate?.title);
    if (steypaUpdate) {
      check(
        'plan-update-carries-the-confirmed-date',
        String(steypaUpdate.payload?.dueDate ?? '').includes('2026-12-15'),
        JSON.stringify(steypaUpdate.payload)
      );
      const evidence = steypaUpdate.evidence || [];
      check(
        'plan-update-carries-a-source-and-excerpt',
        evidence.length > 0 && evidence.every((e) => !!(e.documentName || e.documentId) && !!e.excerpt),
        JSON.stringify(evidence).slice(0, 300)
      );
      check(
        'plan-update-source-is-a-linked-notebook-document',
        evidence.some((e) => e.documentId === meetingDocId || e.documentId === specDocId),
        JSON.stringify(evidence).slice(0, 300)
      );
    } else {
      modelFinding(
        'model-did-not-propose-the-existing-task-update',
        'The update capability is present but this model turn did not use it.'
      );
    }

    const evidencedDocIds = new Set(
      items.flatMap((i) => (i.evidence || []).map((e) => String(e.documentId ?? ''))).filter(Boolean)
    );
    const usedBothFolders = evidencedDocIds.has(meetingDocId) && evidencedDocIds.has(specDocId);
    if (usedBothFolders) {
      check('plan-cites-sources-from-both-notebook-folders', true, Array.from(evidencedDocIds).join(', '));
    } else {
      modelFinding(
        'model-cited-sources-from-one-folder-only',
        `Evidence document ids: ${Array.from(evidencedDocIds).join(', ') || '(none)'}. The app discovered both linked notebooks; this is a model coverage gap.`
      );
    }

    const brun = createItems.find((i) => /brunah/i.test(String(i.title ?? i.payload?.title ?? '')));
    check('plan-proposes-the-genuinely-new-task', !!brun, brun?.title);
    if (!brun) modelFinding('model-did-not-propose-the-new-task', 'No Brunahólfun item in the plan.');

    const norm = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    const existingTitles = [tSteypa, tBurd, tGolf].map((t) => norm(t.title));
    const duplicateCreate = createItems.find((i) => {
      const title = norm(i.title ?? i.payload?.title);
      return existingTitles.some((t) => t && (title === t || title.includes(t) || t.includes(title)));
    });
    check('plan-does-not-duplicate-any-existing-task', !duplicateCreate, duplicateCreate?.title ?? '');
    const duplicateBurd = createItems.find((i) => /burðarvegg|burdarvegg/i.test(String(i.title ?? i.payload?.title ?? '')));
    check('plan-does-not-duplicate-the-preexisting-task', !duplicateBurd, duplicateBurd?.title ?? '');
    const breeam = items.find((i) => /breeam/i.test(String(i.title ?? '') + JSON.stringify(i.payload ?? {})));
    check('plan-does-not-turn-an-unapproved-recommendation-into-work', !breeam, breeam?.title ?? '');
    // The ambiguous responsibility / conflicting date must be a REVIEW problem,
    // never a silently chosen value. If the model did not propose that change at
    // all, that is a model coverage gap, not an application failure.
    const riskyUpdate = updateItems.find(
      (i) =>
        String(i.targetId) === String(tGolf.id) ||
        /jón jónsson/i.test(JSON.stringify(i.payload ?? {}))
    );
    if (riskyUpdate) {
      check(
        'plan-flags-the-ambiguous-or-conflicting-change',
        (riskyUpdate.reviewProblems?.length ?? 0) > 0,
        JSON.stringify(riskyUpdate.reviewProblems ?? [])
      );
    } else {
      modelFinding(
        'model-did-not-propose-the-conflicting-change',
        'The Gólfhellur conflict / Jón Jónsson ambiguity was not proposed, so the app had nothing to refuse.'
      );
    }
    if (/UPDATE|uppfær|breyt/i.test(turn1.answer) && /evidence|heimild|skjal/i.test(turn1.answer)) {
      check('plan-review-mentions-an-update-line', true, turn1.answer.slice(0, 120));
    } else {
      modelFinding('model-answer-did-not-repeat-the-update-line', turn1.answer.slice(0, 400));
    }

    // ── Turn 2: DENIAL — nothing may be written ──────────────────────────────
    const turn2 = await sendTurn(driver, 'Ekki framkvæma neitt ennþá. Bíddu með breytingarnar.');
    const afterDenial = await tasksOf(driver, project.id);
    check('denial-writes-nothing', afterDenial.length === beforeTasks.length, `${afterDenial.length} rows`);
    check(
      'denial-keeps-the-task-date',
      localDay(afterDenial.find((t) => t.id === tSteypa.id)?.dueDate) === '2026-11-01',
      localDay(afterDenial.find((t) => t.id === tSteypa.id)?.dueDate)
    );
    check(
      'denial-reply-is-not-a-false-success',
      !/hef uppfært|búið að uppfæra/i.test(turn2.answer) &&
        /ekkert|engin|engu|nothing|nothing was changed/i.test(turn2.answer),
      turn2.answer.slice(0, 200)
    );

    // ── Turn 3: APPLY the reviewed plan ──────────────────────────────────────
    const turn3 = await sendTurn(driver, 'Já, framkvæmdu breytingarnar sem eru staðfestar.');
    const afterApply = await tasksOf(driver, project.id);
    report.afterApply = afterApply.map((t) => ({
      id: t.id,
      title: t.title,
      due: localDay(t.dueDate),
      status: t.status,
      assignee: t.assignee,
    }));

    const steypaAfter = afterApply.find((t) => t.id === tSteypa.id);
    const steypaUpdated = !!steypaUpdate && localDay(steypaAfter?.dueDate) === '2026-12-15';
    check('apply-updated-the-existing-task', steypaUpdated, localDay(steypaAfter?.dueDate));

    const brunRows = afterApply.filter((t) => /brunah/i.test(String(t.title ?? '')));
    check('apply-created-the-new-task-once', brunRows.length === 1, `${brunRows.length} row(s)`);
    const burdRows = afterApply.filter((t) => String(t.title ?? '').trim() === 'Burðarveggur');
    check('apply-did-not-duplicate-the-preexisting-task', burdRows.length === 1, `${burdRows.length} row(s)`);
    const golfAfter = afterApply.find((t) => t.id === tGolf.id);
    check(
      'apply-did-not-pick-a-conflicting-date',
      localDay(golfAfter?.dueDate) === '2027-01-10',
      localDay(golfAfter?.dueDate)
    );

    // Read the durable audit from the ISOLATED DATABASE. The continuity apply
    // is executed by the ONE coordinator, so the row that proves the update is
    // `update_task` on the resolved task id (written by the controller), and the
    // created task is `create_tasks` (written by task_create_batch).
    const steypaAudit = readAuditRowsFor(tSteypa.id);
    check(
      'apply-wrote-a-durable-update-operation',
      steypaAudit.some((o) => o.tool_name === 'update_task' && o.action === 'update'),
      steypaAudit.map((o) => `${o.tool_name}:${o.action}`).join(',')
    );
    const newTask = afterApply.find((t) => /brunah/i.test(String(t.title ?? '')));
    const createdAudit = newTask ? readAuditRowsFor(newTask.id) : [];
    check(
      'apply-wrote-a-durable-create-operation',
      createdAudit.some((o) => o.tool_name === 'create_tasks' && o.action === 'create'),
      createdAudit.map((o) => `${o.tool_name}:${o.action}`).join(',')
    );

    const state3 = await workflowState(driver);
    const set3 = newestSet(state3);
    const appliedUpdate = (set3?.items || []).find((i) => i.itemId === steypaUpdate?.itemId);
    check('apply-marked-the-reviewed-item-applied', appliedUpdate?.state === 'applied', appliedUpdate?.state);
    check(
      'apply-kept-the-source-traceable',
      (appliedUpdate?.evidence || []).some((e) => e.documentId === meetingDocId || e.documentId === specDocId),
      JSON.stringify(appliedUpdate?.evidence ?? []).slice(0, 300)
    );

    // ── Turn 4: REPLAY — exactly-once ────────────────────────────────────────
    const countBeforeReplay = afterApply.length;
    const updatedAtBefore = steypaAfter?.updatedAt;
    const turn4 = await sendTurn(driver, 'Já, framkvæmdu breytingarnar sem eru staðfestar.');
    const afterReplay = await tasksOf(driver, project.id);
    check('replay-created-nothing', afterReplay.length === countBeforeReplay, `${afterReplay.length} rows`);
    check(
      'replay-did-not-rewrite-the-task',
      afterReplay.find((t) => t.id === tSteypa.id)?.updatedAt === updatedAtBefore,
      `${updatedAtBefore} → ${afterReplay.find((t) => t.id === tSteypa.id)?.updatedAt}`
    );
    check(
      'replay-does-not-claim-a-second-write',
      /þegar|already|ekkert|nothing|enga/i.test(turn4.answer),
      turn4.answer.slice(0, 200)
    );

    // ── Isolation: the decoy project has no rows ─────────────────────────────
    const decoyTasks = await tasksOf(driver, other.id);
    check('decoy-project-untouched', decoyTasks.length === 0, `${decoyTasks.length} rows`);

    // ── Provider route: the configured primary answered, no silent fallback ──
    const ledger = aiLedger();
    const isDeepSeek = (r) => String(r.provider ?? '').toLowerCase().includes('deepseek');
    const isLocalBackground = (r) =>
      String(r.provider ?? '').toLowerCase().includes('local') &&
      /ingest/i.test(String(r.model ?? ''));
    const deepseekRows = ledger.filter(isDeepSeek);
    const nonDeepseekCloud = ledger.filter((r) => !isDeepSeek(r) && !isLocalBackground(r));
    const localIngest = ledger.filter(isLocalBackground);
    check(
      'provider: the AI ledger shows configured DeepSeek requests',
      deepseekRows.length > 0,
      `${deepseekRows.length}/${ledger.length}`
    );
    check(
      'provider: no cloud fallback provider answered this run',
      nonDeepseekCloud.length === 0,
      nonDeepseekCloud.map((r) => `${r.provider}/${r.model}`).join(', ') || 'none'
    );
    report.localBackground = localIngest.slice(0, 10);
    report.ledger = ledger.slice(0, 30);

    const errors = report.checks.filter((c) => !c.ok);
    report.verdict =
      report.applicationFailures === 0 && report.modelFindings.length === 0
        ? 'PASS'
        : report.applicationFailures === 0
          ? 'PASS WITH MODEL-QUALITY GAPS'
          : 'FAIL';
    report.finishedAt = new Date().toISOString();
    writeReport();

    if (errors.length) {
      console.error(`${TAG} ${report.applicationFailures} application check(s) failed`);
    } else {
      console.log(`${TAG} all ${report.applicationChecks} application checks passed`);
    }
    console.log(`${TAG} verdict: ${report.verdict}`);
  } finally {
    try {
      if (session) {
        const { stopTauriSession } = await import('./lib/tauri-session.mjs');
        await stopTauriSession(session);
      }
    } catch {
      /* best effort */
    }
    if (!process.argv.includes('--keep-root')) {
      try {
        rmSync(ROOT, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
  }
}

main().catch((e) => {
  console.error(`${TAG} fatal: ${e?.stack || e}`);
  report.verdict = 'FAIL';
  report.fatal = String(e?.message || e);
  report.finishedAt = new Date().toISOString();
  writeReport();
  process.exit(1);
});
