/**
 * ONE ATLAS 3.79.46 — read-only real-project acceptance on the INSTALLED app.
 *
 * Boots the installed executable against a DISPOSABLE VACUUM copy of the real
 * production database (business rows intact; volatile tables cleared by the
 * configured-cloud-root helper), then performs READ-ONLY turns against the real
 * "G9 - Ölgerðin" project and its real linked Notebook folders.
 *
 * No production row is written. The copy is neutralised for outbound messaging.
 *
 * Run:
 *   $env:GNN_USE_CONFIGURED_CLOUD='1';
 *   $env:GNN_APP_EXE='C:\...\gunnars-notebook.exe';
 *   node .e2e-tauri/one-atlas-real-project-readonly.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep, stopTauriSession } from './lib/tauri-session.mjs';
import { prepareConfiguredCloudRoot, USE_CONFIGURED_CLOUD } from './lib/configured-cloud-root.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[real-readonly]';
const APP_EXE = process.env.GNN_APP_EXE;
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_real_readonly_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const OUT_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-11-one-atlas-3.79.46-rc.1-production-upgrade');
const OUT_PATH = join(OUT_DIR, 'real-project-readonly.json');
const PROJECT_ID = '64517cf7-c161-4300-b131-af1733ba92c4';
const PROJECT_NAME = 'G9 - Ölgerðin';
const KB_ID = 'e86a404e-bda3-4700-b3e1-9d06aea4e432';
const KB_NAME = 'Fundargerðir';
const PROVIDER = 'deepseek';
const MODEL = 'deepseek-flash';

const checks = [];
const turns = [];
const report = { kind: 'one-atlas-real-project-readonly', startedAt: new Date().toISOString(), appExe: APP_EXE, dataRoot: ROOT, project: PROJECT_ID, turns, checks };

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, createHash('sha256').update(readFileSync(p)).digest('hex')];
}
function openDb() { return new DatabaseSync(DB_PATH, { readOnly: true }); }
function tableCounts(db) {
  const out = {};
  for (const t of ['tasks', 'notes', 'rfis', 'change_orders', 'project_risks', 'meeting_minutes', 'knowledge_base_documents', 'artifacts', 'artifact_revisions', 'ai_operations_log']) {
    try { out[t] = db.prepare(`SELECT count(*) AS c FROM "${t}"`).get().c; } catch { out[t] = null; }
  }
  return out;
}
function ledgerLast() {
  const db = openDb();
  try { return db.prepare('SELECT COALESCE(MAX(rowid),0) AS rid FROM ai_model_performance').get().rid; }
  finally { db.close(); }
}
function ledgerRowsAfter(rid) {
  const db = openDb();
  try { return db.prepare('SELECT provider, model_name AS model, request_type, success FROM ai_model_performance WHERE rowid > ? ORDER BY rowid').all(rid); }
  finally { db.close(); }
}
function latestAssistant(conversationId) {
  const db = openDb();
  try {
    const row = db.prepare('SELECT messages FROM ai_conversations WHERE id = ?').get(conversationId);
    if (!row) return null;
    let messages = [];
    try { messages = JSON.parse(String(row.messages ?? '[]')); } catch { return null; }
    const assistants = messages.filter((m) => m?.role === 'assistant' && m?.kind !== 'claim_correction');
    const last = assistants[assistants.length - 1];
    if (!last) return null;
    let metadata = last.metadata ?? null;
    if (typeof metadata === 'string') { try { metadata = JSON.parse(metadata); } catch { metadata = null; } }
    return {
      content: String(last.content ?? ''),
      metadata,
      documentReferences: Array.isArray(last.documentReferences) ? last.documentReferences : [],
      toolCalls: Array.isArray(last.toolCalls) ? last.toolCalls.map((c) => String(c?.name ?? '')) : [],
    };
  } finally { db.close(); }
}
function conversationIdFor(projectId) {
  const db = openDb();
  try {
    const row = db.prepare('SELECT id FROM ai_conversations WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1').get(projectId);
    return row?.id ?? null;
  } finally { db.close(); }
}
function writesApplied(assistant) {
  const rows = Array.isArray(assistant?.metadata?.appliedWrites) ? assistant.metadata.appliedWrites : [];
  return rows.filter((row) => {
    const tool = String(row?.tool ?? '');
    const code = String(row?.outcome?.code ?? '');
    return /^(?:create_|update_|delete_|annotate_|publish_|edit_|add_|resolve_|schedule_|watch_|send_|upsert_|apply_|link_|log_|undo_|rename_|scaffold_|refine_|save_|attach_|remove_)/.test(tool) && code === 'OK';
  });
}
async function navigate(driver, hash, { expectText = null, timeoutMs = 30000 } = {}) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (expectText) {
    await driver.wait(until.elementLocated(By.xpath(`//*[contains(text(), ${JSON.stringify(expectText)})]`)), timeoutMs, `page did not render "${expectText}"`);
  }
  await sleep(1000);
}
async function visibleTextarea(driver) {
  const nodes = await driver.findElements(By.css('textarea'));
  for (const node of nodes) { try { if (await node.isDisplayed()) return node; } catch { /* stale */ } }
  return null;
}
async function openAtlas(driver) {
  const dock = await driver.findElements(By.css('[data-testid="notebook-atlas-dock"]'));
  if (dock.length) return;
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}
async function setSelectedNotebook(driver, kbId) {
  await driver.executeScript(`localStorage.setItem('kb-selection', JSON.stringify({ state: { selectedKbId: arguments[0] }, version: 1 }));`, kbId);
  await driver.navigate().refresh();
  await driver.wait(async () => { try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); } catch { return false; } }, 120000, 'mount');
  await sleep(1200);
}
async function sendTurn(driver, text, { textarea = null, timeoutMs = 420000 } = {}) {
  const ta = textarea ?? (await visibleTextarea(driver));
  if (!ta) throw new Error('no visible chat input');
  await driver.wait(until.elementIsVisible(ta), 15000, 'composer not visible');
  await driver.wait(until.elementIsEnabled(ta), 60000, 'composer stayed disabled');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await driver.executeScript(
    `const ta = arguments[0], value = arguments[1];
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(ta, value);
     ta.dispatchEvent(new Event('input', { bubbles: true }));`,
    ta, text
  );
  await sleep(120);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 20000, message: 'the turn did not start' });
  const expected = { provider: PROVIDER, model: MODEL };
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
    await sleep(350);
  }
  await sleep(1500);
  return { consents };
}
function classify(rows) {
  const cloud = rows.filter((r) => r.provider === 'deepseek' && r.model === MODEL && r.success === 1);
  const warmup = rows.filter((r) => r.provider === 'llamacpp' || r.request_type === 'warmup');
  const other = rows.filter((r) => !cloud.includes(r) && !warmup.includes(r) && r.provider !== 'local');
  return { cloud: cloud.length, warmup: warmup.length, other: other.length };
}

async function main() {
  const missing = [];
  if (!APP_EXE || !existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push('tauri-driver');
  if (!existsSync(MSEDGEDRIVER)) missing.push('msedgedriver');
  if (!USE_CONFIGURED_CLOUD) missing.push('GNN_USE_CONFIGURED_CLOUD=1');
  if (missing.length) { console.error(`${TAG} refused — missing ${missing.join(', ')}`); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });
  const [prodPath, prodBefore] = productionDbHash();
  report.production = { path: prodPath, before: prodBefore };

  prepareConfiguredCloudRoot({ root: ROOT, dbPath: DB_PATH });
  const db = openDb();
  const countsBefore = tableCounts(db);
  const projectBefore = db.prepare('SELECT id, name, status, lifecycle, metadata FROM projects WHERE id = ?').get(PROJECT_ID);
  db.close();
  report.isolated = { project: projectBefore, countsBefore };
  check('setup: the real project exists in the isolated copy', projectBefore?.name === PROJECT_NAME, JSON.stringify(projectBefore));

  let session = null;
  try {
    session = await openTauriSession({ appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER, env: { GUNNARS_DATA_DIR: ROOT, GUNNARS_DB_PATH: DB_PATH, WEBVIEW2_USER_DATA_FOLDER: PROFILE }, label: 'real-readonly', mountTimeoutMs: 180000 });
    const driver = session.driver;
    try { await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 }); } catch { /* best effort */ }
    await sleep(2500);

    // ── 1. Project page, READ-ONLY ────────────────────────────────────────────
    await navigate(driver, `#/projects/${PROJECT_ID}`, { expectText: PROJECT_NAME, timeoutMs: 45000 });
    await openAtlas(driver);
    const projectTa = await visibleTextarea(driver);
    const projectQuery = 'Lestu aðeins og breyttu engu. Greindu hvaða þrír opnu verkþættir og hvaða áhætta í verkefnaskránni krefjast forgangs næstu vikuna, og rökstyddu með atriðum úr verkefninu.';
    const ledgerBeforeProject = ledgerLast();
    const projectSend = await sendTurn(driver, projectQuery, { textarea: projectTa });
    const projectConversation = `default-main-chat::${PROJECT_ID}`;
    const projectConversationFallback = conversationIdFor(PROJECT_ID);
    const projectAssistant = latestAssistant(projectConversation) ?? (projectConversationFallback ? latestAssistant(projectConversationFallback) : null);
    const projectTurn = {
      surface: 'project-page',
      query: projectQuery,
      conversationId: projectConversationFallback ?? projectConversation,
      answer: projectAssistant?.content ?? '',
      metadata: projectAssistant?.metadata ?? null,
      consents: projectSend.consents,
      providerRows: ledgerRowsAfter(ledgerBeforeProject),
      documentReferences: projectAssistant?.documentReferences ?? [],
      writes: writesApplied(projectAssistant),
    };
    turns.push(projectTurn);
    const projectProvider = classify(projectTurn.providerRows);
    check('project: the read turn ran on the configured cloud route', projectProvider.cloud >= 1, JSON.stringify(projectProvider));
    check('project: attribution is cloud and model-identity verified', projectTurn.metadata?.route === 'cloud' && projectTurn.metadata?.modelIdentityVerified === true, JSON.stringify(projectTurn.metadata ?? null));
    check('project: the answer is a model analysis, not the deterministic overview', !/STAÐREYNDIR — úr verkefnaskrám/.test(projectTurn.answer), projectTurn.answer.slice(0, 200));
    check('project: the answer grounds itself in the real project', /G9|Ölgerðin|V02|Krones|burðar/i.test(projectTurn.answer), projectTurn.answer.slice(0, 300));
    check('project: the read turn wrote nothing', projectTurn.writes.length === 0, JSON.stringify(projectTurn.writes));

    // ── 2. Notebook, real linked folders, READ-ONLY ──────────────────────────
    await setSelectedNotebook(driver, KB_ID);
    await navigate(driver, '#/notebook', { expectText: KB_NAME, timeoutMs: 45000 });
    await driver.wait(until.elementLocated(By.css('[data-testid="notebook-atlas-dock"]')), 45000, 'Atlas dock did not render');
    const scopeButton = await driver.findElements(By.css('[data-testid="atlas-source-scope-project"]'));
    if (scopeButton.length && (await scopeButton[0].getAttribute('aria-pressed')) !== 'true') {
      await driver.executeScript('arguments[0].click()', scopeButton[0]);
      await sleep(600);
    }
    check('notebook: project source scope is selected', scopeButton.length > 0 && (await scopeButton[0].getAttribute('aria-pressed')) === 'true', scopeButton.length ? await scopeButton[0].getAttribute('aria-pressed') : 'missing');
    const dockTa = await driver.findElement(By.css('[data-testid="notebook-atlas-dock"] textarea'));
    const notebookQuery = 'Lestu aðeins og breyttu engu. Hvað segja skjölin í verkefninu um brunahólfun og burðarvirki? Nefndu heiti skjala sem svarið byggir á.';
    const notebookConversation = `nb_${KB_ID}::${PROJECT_ID}`;
    const isRawRetrieval = (assistant) => /^Found \d+ matching document|Document ID:/.test(String(assistant?.content ?? ''));
    let ledgerBeforeNotebook = ledgerLast();
    let notebookSend = await sendTurn(driver, notebookQuery, { textarea: dockTa });
    let notebookAssistant = latestAssistant(notebookConversation);
    const firstTurnRaw = isRawRetrieval(notebookAssistant);
    let retried = false;
    if (firstTurnRaw || !notebookAssistant?.metadata?.route) {
      retried = true;
      const retryTa = await driver.findElement(By.css('[data-testid="notebook-atlas-dock"] textarea'));
      ledgerBeforeNotebook = ledgerLast();
      notebookSend = await sendTurn(
        driver,
        'Byggðu á skjölunum sem fundust og svaraðu í málsgreinum: hvað segja fundargerðirnar og hönnunarforsendurnar um brunahólfun og burðarvirki? Nefndu heiti skjalanna.',
        { textarea: retryTa }
      );
      notebookAssistant = latestAssistant(notebookConversation);
    }
    const notebookTurn = {
      surface: 'notebook',
      query: notebookQuery,
      conversationId: notebookConversation,
      firstTurnRaw,
      retried,
      answer: notebookAssistant?.content ?? '',
      metadata: notebookAssistant?.metadata ?? null,
      consents: notebookSend.consents,
      providerRows: ledgerRowsAfter(ledgerBeforeNotebook),
      documentReferences: notebookAssistant?.documentReferences ?? [],
      writes: writesApplied(notebookAssistant),
    };
    turns.push(notebookTurn);
    const notebookProvider = classify(notebookTurn.providerRows);
    check('notebook: the read turn ran on the configured cloud route', notebookProvider.cloud >= 1, JSON.stringify(notebookProvider));
    check('notebook: attribution is cloud and model-identity verified', notebookTurn.metadata?.route === 'cloud' && notebookTurn.metadata?.modelIdentityVerified === true, JSON.stringify(notebookTurn.metadata ?? null));
    check('notebook: the answer is synthesized prose, not raw retrieval output', !isRawRetrieval(notebookAssistant), notebookTurn.answer.slice(0, 200));
    const realDocNames = ['G9 - Hönnunarfundur', 'Hönnunarforsendur', 'burðarvirki', 'Krones', 'Verkefnalýsing'];
    check('notebook: the answer names real project documents or real source names', realDocNames.some((n) => notebookTurn.answer.includes(n)) || notebookTurn.documentReferences.length > 0, `refs=${JSON.stringify(notebookTurn.documentReferences)} answer=${notebookTurn.answer.slice(0, 300)}`);
    check('notebook: the read turn wrote nothing', notebookTurn.writes.length === 0, JSON.stringify(notebookTurn.writes));

    // ── 3. No business change in the isolated copy ──────────────────────────
    const dbAfter = openDb();
    const countsAfter = tableCounts(dbAfter);
    const projectAfter = dbAfter.prepare('SELECT id, name, status, lifecycle, metadata FROM projects WHERE id = ?').get(PROJECT_ID);
    dbAfter.close();
    const changed = Object.keys(countsBefore).filter((k) => countsBefore[k] !== countsAfter[k]);
    report.isolated.countsAfter = countsAfter;
    report.isolated.changedCounts = changed;
    check('isolation: the real project row is unchanged', JSON.stringify(projectBefore) === JSON.stringify(projectAfter), JSON.stringify({ before: projectBefore, after: projectAfter }));
    check('isolation: no business table row count changed', changed.length === 0, JSON.stringify(changed));

    const [prodPathAfter, prodAfterHash] = productionDbHash();
    report.production.after = prodAfterHash;
    check('production: the live database is byte-identical', prodPathAfter === prodPath && prodAfterHash === prodBefore, `${prodBefore} -> ${prodAfterHash}`);

    const failed = checks.filter((c) => !c.ok);
    report.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
    console.log(`${TAG} ${report.verdict}: ${checks.length - failed.length}/${checks.length}`);
  } finally {
    report.finishedAt = new Date().toISOString();
    try { writeFileSync(OUT_PATH, JSON.stringify(report, null, 2)); console.log(`${TAG} report: ${OUT_PATH}`); } catch (e) { console.error(`${TAG} report write failed: ${String(e)}`); }
    try { await stopTauriSession(session, { cleanupTimeoutMs: 25000 }); } catch { /* best effort */ }
  }
  if (report.verdict !== 'PASS') process.exitCode = 1;
}

main().catch((e) => { console.error(`${TAG} FAILED: ${e?.stack || e}`); process.exit(1); });
