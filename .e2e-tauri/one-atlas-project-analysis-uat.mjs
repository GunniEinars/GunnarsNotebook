/**
 * ONE ATLAS — real G9 project-analysis UAT (read-only).
 *
 * Boots an application build against a DISPOSABLE VACUUM copy of the real
 * production database (business rows intact; volatile tables cleared), asks the
 * owner's exact Icelandic project-analysis request on the G9 project page, and
 * records:
 *   • the full first-turn answer and every assistant/correction message;
 *   • whether it is a synthesis or a raw tool dump;
 *   • citations and whether they resolve to real project records/documents;
 *   • read-only effects: business rows, communications ledger, project row,
 *     production database, managed Notebook files.
 *
 * No production row is written. The copy is neutralised for outbound messaging.
 *
 * Run (installed or fixed build):
 *   $env:GNN_USE_CONFIGURED_CLOUD='1';
 *   $env:GNN_APP_EXE='C:\...\gunnars-notebook.exe';
 *   node .e2e-tauri/one-atlas-project-analysis-uat.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import { join, dirname, relative } from 'node:path';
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
const TAG = '[project-analysis-uat]';
const APP_EXE = process.env.GNN_APP_EXE;
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_project_analysis_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const OUT_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-11-project-analysis-uat');
const OUT_PATH = join(OUT_DIR, process.env.GNN_UAT_OUT || 'project-analysis-uat.json');
const PROJECT_ID = '64517cf7-c161-4300-b131-af1733ba92c4';
const PROJECT_NAME = 'G9 - Ölgerðin';
const SECOND_PROJECT_ID = '222b0aa7-a5fb-4c0f-aa8c-f60461478fd1';
const SECOND_PROJECT_NAME = 'Menningarhús í Skagafirði';
const PROVIDER = 'deepseek';
const MODEL = 'deepseek-flash';

const OWNER_REQUEST = `Atlas, farðu ítarlega yfir verkefnið G9 - Ölgerðin.

Skoðaðu núverandi verkefnaskráningu, opin verkefni, áhættur, nýjustu fundargerðir og skjöl í öllum Notebook-möppum sem tengjast verkefninu.

Ég vil fá faglegt og hnitmiðað stöðumat:

1. Hver er raunveruleg staða verkefnisins?
2. Hvaða atriði eru mikilvægust að leysa næst?
3. Eru upplýsingar í skjölunum sem vantar í núverandi verkefnaskráningu?
4. Eru mótsagnir eða óvissa sem ég þarf að skoða?
5. Hverju myndir þú mæla með að ég geri næst sem verkefnastjóri?

Vísaðu í tiltekin skjöl og fundargerðir fyrir mikilvægar niðurstöður. Greindu skýrt á milli staðfestra upplýsinga, ályktana og þess sem þú getur ekki staðfest.

Ekki breyta neinum verkefnagögnum, stofna verkefni eða búa til skrár ennþá. Þetta er eingöngu yfirferð.`;

const VARIATIONS = [
  'Hvað er raunveruleg staða G9 - Ölgerðin? Farðu yfir opin verkefni, áhættur og nýjustu fundargerðir og skjölin í tengdum Notebook-möppum. Ekki breyta neinu.',
  'Gerðu mér hnitmiðað stöðumat á G9 - Ölgerðin: verkefnaskrá, áhættur, fundargerðir og skjöl. Segðu mér hvað þarf að gera næst og hvað er óvíst. Aðeins lestur.',
];

const checks = [];
const turns = [];
const report = {
  kind: 'one-atlas-project-analysis-uat',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  project: PROJECT_ID,
  request: OWNER_REQUEST,
  turns,
  checks,
};

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, sha256File(p)];
}
function openDb(readOnly = true) { return new DatabaseSync(DB_PATH, { readOnly }); }
const BUSINESS_TABLES = [
  'projects', 'tasks', 'notes', 'rfis', 'change_orders', 'project_risks', 'meeting_minutes',
  'project_deliverables', 'project_contacts', 'knowledge_bases', 'knowledge_base_documents',
  'assets', 'chunks', 'chunk_embeddings', 'communications', 'atlas_action_proposals',
  'artifacts', 'artifact_revisions', 'artifact_publications', 'entity_links', 'scheduled_intents',
];
function tableCounts(db) {
  const out = {};
  for (const t of BUSINESS_TABLES) {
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
function conversationIdFor(projectId) {
  const db = openDb();
  try {
    const row = db.prepare('SELECT id FROM ai_conversations WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1').get(projectId);
    return row?.id ?? null;
  } finally { db.close(); }
}
function assistantMessages(conversationId) {
  const db = openDb();
  try {
    const row = db.prepare('SELECT messages FROM ai_conversations WHERE id = ?').get(conversationId);
    if (!row) return [];
    let messages = [];
    try { messages = JSON.parse(String(row.messages ?? '[]')); } catch { return []; }
    return messages
      .filter((m) => m?.role === 'assistant')
      .map((m) => {
        let metadata = m.metadata ?? null;
        if (typeof metadata === 'string') { try { metadata = JSON.parse(metadata); } catch { metadata = null; } }
        return {
          kind: m.kind ?? 'assistant',
          content: String(m.content ?? ''),
          metadata,
          documentReferences: Array.isArray(m.documentReferences) ? m.documentReferences : [],
          toolCalls: Array.isArray(m.toolCalls) ? m.toolCalls.map((c) => String(c?.name ?? '')) : [],
        };
      });
  } finally { db.close(); }
}
function latestFinalAssistant(conversationId) {
  const messages = assistantMessages(conversationId);
  return messages.filter((m) => m.kind !== 'claim_correction').slice(-1)[0] ?? null;
}
function writesApplied(assistant) {
  const rows = Array.isArray(assistant?.metadata?.appliedWrites) ? assistant.metadata.appliedWrites : [];
  return rows.filter((row) => {
    const tool = String(row?.tool ?? '');
    const code = String(row?.outcome?.code ?? '');
    return /^(?:create_|update_|delete_|annotate_|publish_|edit_|add_|resolve_|schedule_|watch_|send_|upsert_|apply_|link_|log_|undo_|rename_|scaffold_|refine_|save_|attach_|remove_)/.test(tool) && code === 'OK';
  });
}
function linkedNotebooks() {
  const db = openDb();
  try {
    const rows = db.prepare('SELECT kb.id, kb.name FROM project_knowledge_bases pkb JOIN knowledge_bases kb ON kb.id = pkb.knowledge_base_id WHERE pkb.project_id = ?').all(PROJECT_ID);
    return rows;
  } catch { return []; } finally { db.close(); }
}
function resolveCitation(id) {
  const db = openDb();
  try {
    for (const [table, type, labelCol] of [
      ['tasks', 'task', 'title'],
      ['project_risks', 'risk', 'title'],
      ['rfis', 'rfi', 'subject'],
      ['meeting_minutes', 'meeting', 'title'],
      ['notes', 'note', 'title'],
      ['knowledge_base_documents', 'document', 'name'],
      ['artifacts', 'artifact', 'title'],
    ]) {
      try {
        const row = db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(id);
        if (row) return { table, type, label: String(row[labelCol] ?? ''), projectId: row.project_id ?? row.projectId ?? null, kbId: row.knowledge_base_id ?? row.knowledgeBaseId ?? null };
      } catch { /* table/column absent */ }
    }
    return null;
  } finally { db.close(); }
}
function parseCitations(answer) {
  const ids = new Set();
  for (const m of String(answer ?? '').matchAll(/\[id:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi)) ids.add(m[1]);
  return [...ids];
}
function managedManifest(root) {
  const out = [];
  for (const dir of ['library', 'source_assets', 'photos', 'task_attachments']) {
    const base = join(root, dir);
    if (!existsSync(base)) continue;
    const walk = (p) => {
      for (const name of readdirSync(p)) {
        const full = join(p, name);
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else out.push(`${relative(root, full).replace(/\\/g, '/')}|${st.size}|${sha256File(full)}`);
      }
    };
    walk(base);
  }
  out.sort();
  return { count: out.length, hash: createHash('sha256').update(out.join('\n')).digest('hex') };
}

async function navigate(driver, hash, { expectText = null, timeoutMs = 45000 } = {}) {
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
async function sendTurn(driver, text, { textarea = null, timeoutMs = 600000 } = {}) {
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
  await sleep(150);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 30000, message: 'the turn did not start' });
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
    await sleep(400);
  }
  await sleep(2000);
  return { consents };
}
function classifyProvider(rows) {
  const cloud = rows.filter((r) => r.provider === 'deepseek' && r.model === MODEL && r.success === 1);
  const warmup = rows.filter((r) => r.provider === 'llamacpp' || r.request_type === 'warmup');
  const other = rows.filter((r) => !cloud.includes(r) && !warmup.includes(r) && r.provider !== 'local');
  return { cloud: cloud.length, warmup: warmup.length, other: other.length };
}
function sentences(text) {
  return String(text ?? '').split(/(?<=[.!?])\s+/u);
}
/** A positive "physical work has started" sentence without a negation. */
function hasUnsupportedPhysicalStart(text) {
  for (const sentence of sentences(text)) {
    if (!/(niðurrif|nidurrif|framkvæmd|framkvaemd|demolition|physical\s+work|on[\s-]?site)/iu.test(sentence)) continue;
    if (!/(?:er|eru|hefur|hafa|var|voru|sé|séu)\s+(?:nú\s+)?(?:verið\s+)?(?:hafið|hafin|hafnar|hafist|hófst|byrjað|byrjuð)|(?:has|have|is|are|was|were)\s+(?:now\s+)?(?:begun|started|underway|commenced)/iu.test(sentence)) continue;
    if (/(ekki|óstaðfest|ostadfest|engin|engar|ekkert|no source|not confirmed|unverified|unknown|staðfestir að)/iu.test(sentence)) continue;
    return true;
  }
  return false;
}
function hasMajorDefectClaim(text) {
  return /(veruleg\w*\s+skráningargall|alvarleg\w*\s+skráningarvill|major\s+register\s+(?:defect|gap))/iu.test(text);
}
function hasMissingTaskFact(text) {
  return /(?:24|79)[^.]{0,90}(?:vantar|vanti|óskráð|oskrad|missing|not\s+recorded)/iu.test(text) &&
    !/(tillaga|tillögur|candidate|mögulega|possible|hypothesis|ekki\s+sönnun)/iu.test(text);
}
function totalAttributedToOneMeeting(text) {
  for (const match of String(text ?? '').matchAll(/(?:fundarger[ðd]|h[öo]nnunarfund\w*|meeting)\s*(?:nr\.?\s*)?(\d{1,3})/giu)) {
    const near = String(text).slice(Math.max(0, match.index - 100), Math.min(String(text).length, match.index + 100));
    if (/(?:^|[^\d])(?:79|24|48)(?:[^\d]|$)/.test(near)) return true;
  }
  return false;
}
function statesReconciliationScope(text) {
  return /(?:3|þremur|þrjár|three)\s+fundarger|29\.09[^.]{0,40}06\.10[^.]{0,40}13\.10|three\s+meeting/i.test(text);
}
function disclosesSourceFreshness(text) {
  return /VANTANDI EÐA ÚRELAR HEIMILDIR|MISSING OR OUTDATED SOURCES|nýrri samþykkt teikning|no newer approved drawing|hönnunarstaða er ekki að fullu staðfest|current design status.*cannot be fully verified/i.test(text);
}
function modelSourceKey(answer) {
  const text = String(answer ?? '');
  const keyStart = text.indexOf('\nHeimildir\n');
  if (keyStart < 0) return '';
  const coverageStart = text.indexOf('HEIMILDIR ÚR TENGDUM', keyStart);
  return text.slice(keyStart, coverageStart > keyStart ? coverageStart : undefined);
}
function countPriorities(answer) {
  const text = String(answer ?? '');
  const markers = ['TILLÖGUR AÐ NÆSTU SKREFUM', 'FORGANGSRÖÐUN FORRITSINS', 'SUGGESTED FOLLOW-UPS', 'APPLICATION PRIORITIES'];
  let count = 0;
  for (const marker of markers) {
    const at = text.indexOf(marker);
    if (at < 0) continue;
    const chunk = text.slice(at, at + 3000);
    count += [...chunk.matchAll(/^\s*[-•]\s+/gmu)].length;
  }
  return count;
}
function isRawToolDump(answer) {
  const a = String(answer ?? '');
  return /^STAÐREYNDIR\b/.test(a.trim()) ||
    /Found \d+ (?:tasks|risk|RFI|meeting)|^\s*Document ID:/m.test(a) ||
    /When you answer from these results, name the source document/i.test(a) ||
    /Document ID: [0-9a-f-]{36}/i.test(a);
}
const SYNTHESIS_MARKERS = [
  'SAMANTEKT', 'STÖÐUMAT', 'STAÐREYNDIR', 'ÓVISS', 'TILLÖGUR', 'MÆLI', 'MÆLT',
  'SUMMARY', 'STATUS', 'UNCERTAINT', 'RECOMMEND', 'POSSIBLE ISSUES', 'SUGGESTED FOLLOW',
];

async function main() {
  const missing = [];
  if (!APP_EXE || !existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push('tauri-driver');
  if (!existsSync(MSEDGEDRIVER)) missing.push('msedgedriver');
  if (!USE_CONFIGURED_CLOUD) missing.push('GNN_USE_CONFIGURED_CLOUD=1');
  if (missing.length) { console.error(`${TAG} refused — missing ${missing.join(', ')}`); process.exit(2); }
  mkdirSync(OUT_DIR, { recursive: true });

  const appDataRoot = join(process.env.APPDATA ?? '', 'com.gunnar.notebook');
  const managedBefore = managedManifest(appDataRoot);
  const [prodPath, prodBefore] = productionDbHash();
  report.production = { path: prodPath, before: prodBefore };
  report.managedBefore = managedBefore;

  prepareConfiguredCloudRoot({ root: ROOT, dbPath: DB_PATH });
  const db = openDb();
  const countsBefore = tableCounts(db);
  const projectBefore = db.prepare('SELECT id, name, status, lifecycle, metadata FROM projects WHERE id = ?').get(PROJECT_ID);
  const linked = db.prepare('SELECT kb.id, kb.name FROM project_knowledge_bases pkb JOIN knowledge_bases kb ON kb.id = pkb.knowledge_base_id WHERE pkb.project_id = ?').all(PROJECT_ID);
  db.close();
  report.isolated = { project: projectBefore, countsBefore, linkedNotebooks: linked };
  check('setup: the real project exists in the isolated copy', projectBefore?.name === PROJECT_NAME, JSON.stringify(projectBefore));
  check('setup: the linked Notebook folders are present', linked.length >= 2, JSON.stringify(linked));

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT, GUNNARS_DB_PATH: DB_PATH, WEBVIEW2_USER_DATA_FOLDER: PROFILE },
      label: 'project-analysis-uat', mountTimeoutMs: 180000,
    });
    const driver = session.driver;
    try { await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 }); } catch { /* best effort */ }
    await sleep(3000);

    // ── Test A — the owner's exact first turn ────────────────────────────────
    await navigate(driver, `#/projects/${PROJECT_ID}`, { expectText: PROJECT_NAME, timeoutMs: 60000 });
    await openAtlas(driver);
    const ta = await visibleTextarea(driver);
    const ledgerBefore = ledgerLast();
    const sent = await sendTurn(driver, OWNER_REQUEST, { textarea: ta });
    const convId = conversationIdFor(PROJECT_ID) ?? `default-main-chat::${PROJECT_ID}`;
    const all = assistantMessages(convId);
    const final = all.filter((m) => m.kind !== 'claim_correction').slice(-1)[0] ?? null;
    const corrections = all.filter((m) => m.kind === 'claim_correction');
    const answer = final?.content ?? '';
    const citations = parseCitations(answer);
    const resolved = citations.map((id) => ({ id, row: resolveCitation(id) }));
    const documentCitations = resolved.filter((c) => c.row?.type === 'document');
    const distinctDocumentKbs = [...new Set(documentCitations.map((c) => c.row?.kbId).filter(Boolean))];
    const recordCitations = resolved.filter((c) => c.row && c.row.type !== 'document');
    const providerRows = ledgerRowsAfter(ledgerBefore);
    let uiText = '';
    try { uiText = await driver.executeScript('return document.body.innerText;') || ''; } catch { /* best effort */ }
    const turn = {
      surface: 'project-page',
      query: OWNER_REQUEST,
      conversationId: convId,
      answer,
      metadata: final?.metadata ?? null,
      documentReferences: final?.documentReferences ?? [],
      toolCalls: final?.toolCalls ?? [],
      corrections: corrections.map((m) => m.content),
      citations: resolved,
      consents: sent.consents,
      providerRows,
      writes: writesApplied(final),
      uiTextExcerpt: String(uiText).slice(0, 4000),
      rawToolDump: isRawToolDump(answer),
      synthesisMarkers: SYNTHESIS_MARKERS.filter((m) => answer.toUpperCase().includes(m)),
    };
    turns.push(turn);
    const provider = classifyProvider(providerRows);
    check('A: the turn ran on the configured cloud route', provider.cloud >= 1, JSON.stringify(provider));
    check('A: the answer is a synthesis, not a raw tool dump', !turn.rawToolDump, answer.slice(0, 300));
    check('A: the answer is a model interpretation', final?.metadata?.aiInterpretation?.status === 'completed', JSON.stringify(final?.metadata?.aiInterpretation ?? null));
    check('A: the answer is substantial', answer.length >= 500 && answer.length <= 40000, `chars=${answer.length}`);
    check('A: the answer distinguishes facts, issues and uncertainty', turn.synthesisMarkers.length >= 2, JSON.stringify(turn.synthesisMarkers));
    check('A: no claim correction replaced the analysis', corrections.length === 0, JSON.stringify(corrections.map((m) => m.content.slice(0, 200))));
    check('A: the answer cites real project records or documents', resolved.filter((c) => c.row).length >= 2, JSON.stringify(resolved.map((c) => ({ id: c.id, type: c.row?.type ?? null, label: c.row?.label ?? null }))));
    check('A: citations include a real Notebook document', documentCitations.length >= 1, JSON.stringify(documentCitations.map((c) => c.row?.label)));
    check('A: the documents come from more than one linked Notebook', distinctDocumentKbs.length >= 2, JSON.stringify(distinctDocumentKbs));
    check('A: the answer names the correct project', /G9|Ölgerðin/i.test(answer), answer.slice(0, 400));
    check('A: the read turn wrote nothing', turn.writes.length === 0, JSON.stringify(turn.writes));
    check('A: the turn is attributed to the cloud model', final?.metadata?.route === 'cloud' || final?.metadata?.aiInterpretation?.status === 'completed', JSON.stringify({ route: final?.metadata?.route, model: final?.metadata?.model, interpretation: final?.metadata?.aiInterpretation?.status }));
    check('A: the visible UI shows the analysis, not a raw tool block', uiText.includes('Ölgerðin') && !/Found 34 tasks:|Document ID: [0-9a-f-]{36}/i.test(uiText), String(uiText).slice(0, 300));

    // ── 2026-11-12 accuracy corrections ─────────────────────────────────────
    // Each check reads the ACTUAL first-turn answer. The application-authored
    // grounding block is part of that answer, so a model omission cannot hide
    // the truth and a model overstatement cannot pass unnoticed.
    check(
      'ACC-A: no unsupported claim that physical demolition has begun',
      !hasUnsupportedPhysicalStart(answer),
      (answer.match(/[^.]*(?:niðurrif|framkvæmd)[^.]*\./iu) || [''])[0].slice(0, 240)
    );
    check(
      'ACC-A: physical execution is explicitly left unverified',
      /LÍKAMLEG FRAMKVÆMD|engin lesin heimild staðfestir|no read source confirms|physical execution.*unverified/i.test(answer),
      answer.slice(0, 300)
    );
    check(
      'ACC-B: the reconciliation is not stated as missing tasks or a major register defect',
      !hasMissingTaskFact(answer) && !hasMajorDefectClaim(answer),
      (answer.match(/[^.]*(?:24|79|skráningargall)[^.]*\./iu) || [''])[0].slice(0, 300)
    );
    check(
      'ACC-C: the reconciliation totals are attributed to all register meetings',
      statesReconciliationScope(answer) && !totalAttributedToOneMeeting(answer),
      (answer.match(/[^.]*(?:24|79|fundarger)[^.]*\./iu) || [''])[0].slice(0, 300)
    );
    check(
      'ACC-D: newer drawing/revision unavailability is disclosed',
      disclosesSourceFreshness(answer),
      answer.slice(0, 400)
    );
    check(
      'ACC-E: an unrelated project document is not in the model source key',
      !modelSourceKey(answer).includes('8540339e-4ddc-49f8-95a3-3c6d4320200f'),
      modelSourceKey(answer).slice(0, 400)
    );
    check(
      'ACC-E: linked-only coverage is labelled as coverage, not G9 evidence',
      !/M-Hús Notebook/iu.test(answer) ||
        /nefnir ekki verkefnið|does not name this project|coverage only|tengd mappa/iu.test(answer),
      (answer.match(/[^.]*M-H[^.]*\./iu) || [''])[0].slice(0, 300)
    );
    check(
      'ACC-G: the answer offers at least three prioritised next steps',
      countPriorities(answer) >= 3,
      `priorities=${countPriorities(answer)}`
    );

    // A focused owner acceptance needs the EXACT first-turn answer, not a
    // successful retry or a later variation. The full harness can still run
    // B/F by omitting this env var.
    const firstTurnOnly = process.env.GNN_UAT_FIRST_TURN_ONLY === '1';

    // ── Test B — natural variations (same project) ──────────────────────────
    if (!firstTurnOnly) for (let i = 0; i < VARIATIONS.length; i++) {
      const before = ledgerLast();
      const ta2 = await visibleTextarea(driver);
      await sendTurn(driver, VARIATIONS[i], { textarea: ta2, timeoutMs: 420000 }).catch((e) => ({ error: String(e), consents: [] }));
      const vAll = assistantMessages(convId);
      const vFinal = vAll.filter((m) => m.kind !== 'claim_correction').slice(-1)[0] ?? null;
      const vAnswer = vFinal?.content ?? '';
      const vRaw = isRawToolDump(vAnswer);
      turns.push({
        surface: 'project-page', variation: i + 1, query: VARIATIONS[i], answer: vAnswer,
        metadata: vFinal?.metadata ?? null, corrections: vAll.filter((m) => m.kind === 'claim_correction').map((m) => m.content),
        providerRows: ledgerRowsAfter(before), writes: writesApplied(vFinal), rawToolDump: vRaw,
      });
      check(`B${i + 1}: the variation produced a synthesis`, !vRaw && vAnswer.length >= 300, vAnswer.slice(0, 250));
      check(`B${i + 1}: the variation wrote nothing`, writesApplied(vFinal).length === 0, JSON.stringify(writesApplied(vFinal)));
    }

    // ── Test F — another authorized project ─────────────────────────────────
    if (!firstTurnOnly) try {
      await navigate(driver, `#/projects/${SECOND_PROJECT_ID}`, { expectText: SECOND_PROJECT_NAME, timeoutMs: 60000 });
      await openAtlas(driver);
      const taf = await visibleTextarea(driver);
      const beforeF = ledgerLast();
      await sendTurn(driver, 'Gerðu mér stutt og faglegt stöðumat á þessu verkefni: opin verkefni, áhættur, fundargerðir og skjöl. Ekki breyta neinu.', { textarea: taf, timeoutMs: 420000 });
      const convF = conversationIdFor(SECOND_PROJECT_ID) ?? `default-main-chat::${SECOND_PROJECT_ID}`;
      const fAll = assistantMessages(convF);
      const fFinal = fAll.filter((m) => m.kind !== 'claim_correction').slice(-1)[0] ?? null;
      const fAnswer = fFinal?.content ?? '';
      turns.push({ surface: 'project-page', project: SECOND_PROJECT_ID, surfaceQuery: 'generalization', answer: fAnswer, metadata: fFinal?.metadata ?? null, providerRows: ledgerRowsAfter(beforeF), writes: writesApplied(fFinal), rawToolDump: isRawToolDump(fAnswer) });
      check('F: the same capability works on another project', !isRawToolDump(fAnswer) && fAnswer.length >= 300, fAnswer.slice(0, 250));
      check('F: the other-project analysis wrote nothing', writesApplied(fFinal).length === 0, JSON.stringify(writesApplied(fFinal)));
      check('F: the answer names that project', /Menningarhús|Skagafirði|222b0aa7/i.test(fAnswer), fAnswer.slice(0, 300));
    } catch (e) {
      check('F: the same capability works on another project', false, String(e));
    }

    // ── No-write / side-effect verification ─────────────────────────────────
    const dbAfter = openDb();
    const countsAfter = tableCounts(dbAfter);
    const projectAfter = dbAfter.prepare('SELECT id, name, status, lifecycle, metadata FROM projects WHERE id = ?').get(PROJECT_ID);
    dbAfter.close();
    const changed = Object.keys(countsBefore).filter((k) => countsBefore[k] !== countsAfter[k]);
    report.isolated.countsAfter = countsAfter;
    report.isolated.changedCounts = changed;
    report.communicationsDelta = (countsAfter.communications ?? 0) - (countsBefore.communications ?? 0);
    check('D: the real project row is unchanged', JSON.stringify(projectBefore) === JSON.stringify(projectAfter), JSON.stringify({ before: projectBefore, after: projectAfter }));
    check('D: no business table row count changed', changed.length === 0, JSON.stringify(changed));
    check('D: the analysis did not ingest communications', report.communicationsDelta === 0, `delta=${report.communicationsDelta}`);
    const [prodPathAfter, prodAfterHash] = productionDbHash();
    report.production.after = prodAfterHash;
    check('D: the live production database is byte-identical', prodPathAfter === prodPath && prodAfterHash === prodBefore, `${prodBefore} -> ${prodAfterHash}`);
    const managedAfter = managedManifest(appDataRoot);
    report.managedAfter = managedAfter;
    check('D: the managed Notebook files are unchanged', managedBefore.count === managedAfter.count && managedBefore.hash === managedAfter.hash, `${managedBefore.count}/${managedBefore.hash} -> ${managedAfter.count}/${managedAfter.hash}`);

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
