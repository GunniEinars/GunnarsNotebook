/**
 * ONE ATLAS 3.79.50 — real email → project workflow acceptance.
 *
 * Boots a DISPOSABLE VACUUM copy of the real database (business rows, the real
 * communications ledger and the G9 project intact; conversations/telemetry
 * cleared; outbound messaging neutralised), the real configured DeepSeek Direct
 * route, and the REAL Outlook mailbox (read-only).
 *
 * It replays the owner's exact 2026-11-12 conversation:
 *   08:57  the read-only G9 analysis that was the context
 *   09:03  "Ok nú vil ég að þú skoðir emailin mín 3 vikur aftur í tímann …"
 *   09:07  the same request, sent again
 *
 * Run:
 *   $env:GNN_USE_CONFIGURED_CLOUD='1';
 *   $env:GNN_APP_EXE='C:\...\gunnars-notebook.exe';
 *   node .e2e-tauri/one-atlas-email-project-workflow.mjs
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
const TAG = '[email-project]';
const APP_EXE = process.env.GNN_APP_EXE;
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_email_project_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const OUT_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-12-email-project-workflow');
const OUT_PATH =
  process.env.GNN_EMAIL_PROJECT_OUT || join(OUT_DIR, 'real-email-project-workflow-3.79.52.json');
const PROJECT_ID = '64517cf7-c161-4300-b131-af1733ba92c4';
const PROJECT_NAME = 'G9 - Ölgerðin';
const PROVIDER = 'deepseek';
const MODEL = 'deepseek-flash';

const ANALYSIS_0857 = `Atlas, farðu ítarlega yfir verkefnið G9 - Ölgerðin.

Skoðaðu núverandi verkefnaskráningu, opin verkefni, áhættur, nýjustu fundargerðir og skjöl í öllum Notebook-möppum sem tengjast verkefninu.

Ég vil fá faglegt og hnitmiðað stöðumat:

1. Hver er raunveruleg staða verkefnisins?
2. Hvaða atriði eru mikilvægust að leysa næst?
3. Eru upplýsingar í skjölunum sem vantar í núverandi verkefnaskráningu?
4. Eru mótsagnir eða óvissa sem ég þarf að skoða?
5. Hverju myndir þú mæla með að ég geri næst sem verkefnastjóri?

Vísaðu í tiltekin skjöl og fundargerðir fyrir mikilvægar niðurstöður. Greindu skýrt á milli staðfestra upplýsinga, ályktana og þess sem þú getur ekki staðfest.

Ekki breyta neinum verkefnagögnum, stofna verkefni eða búa til skrár ennþá. Þetta er eingöngu yfirferð.`;

const EMAIL_0903 = `Ok nú vil ég að þú skoðir emailin mín 3 vikur aftur í tímann og takir saman allar upplýsingar um G9 - Ölgerðina og sameinir því sem þú varst að rifja upp um verkenið. Uppfærir svo verkefnið eftir bestu getu með öllum nýjum upplýsingum
 takir allt sem þú varst að rifja upp og sameinir`;

const EMAIL_0907 = `Ok nú vil ég að þú skoðir emailin mín 3 vikur aftur í tímann og takir saman allar upplýsingar um G9 - Ölgerðina og sameinir því sem þú varst að rifja upp um verkefnið. Uppfærir svo verkefnið eftir bestu getu með öllum nýjum upplýsingum.`;

const checks = [];
const turns = [];
const report = {
  kind: 'one-atlas-email-project-workflow',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  project: PROJECT_ID,
  provider: PROVIDER,
  model: MODEL,
  turns,
  checks,
};

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, createHash('sha256').update(readFileSync(p)).digest('hex')];
}
function openDb() {
  return new DatabaseSync(DB_PATH, { readOnly: true });
}
function tableCounts(db) {
  const out = {};
  for (const t of [
    'tasks',
    'notes',
    'rfis',
    'change_orders',
    'project_risks',
    'meeting_minutes',
    'knowledge_base_documents',
    'artifacts',
    'artifact_revisions',
    'communications',
    'atlas_action_proposals',
    'ai_operations_log',
  ]) {
    try {
      out[t] = db.prepare(`SELECT count(*) AS c FROM "${t}"`).get().c;
    } catch {
      out[t] = null;
    }
  }
  return out;
}
function ledgerLast() {
  const db = openDb();
  try {
    return db.prepare('SELECT COALESCE(MAX(rowid),0) AS rid FROM ai_model_performance').get().rid;
  } finally {
    db.close();
  }
}
function ledgerRowsAfter(rid) {
  const db = openDb();
  try {
    return db
      .prepare(
        'SELECT provider, model_name AS model, request_type, success, token_count, cost_usd FROM ai_model_performance WHERE rowid > ? ORDER BY rowid',
      )
      .all(rid);
  } finally {
    db.close();
  }
}
function conversationMessages(conversationId) {
  const db = openDb();
  try {
    const row = db.prepare('SELECT messages FROM ai_conversations WHERE id = ?').get(conversationId);
    if (!row) return [];
    try {
      return JSON.parse(String(row.messages ?? '[]'));
    } catch {
      return [];
    }
  } finally {
    db.close();
  }
}
function normaliseMetadata(m) {
  let metadata = m?.metadata ?? null;
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      metadata = null;
    }
  }
  return metadata;
}
function summariesAfter(conversationId, fromIndex) {
  return conversationMessages(conversationId)
    .slice(fromIndex)
    .filter((m) => m?.role === 'assistant')
    .map((m) => ({
      kind: m?.kind ?? null,
      content: String(m?.content ?? ''),
      metadata: normaliseMetadata(m),
      documentReferences: Array.isArray(m?.documentReferences) ? m.documentReferences : [],
      toolCalls: Array.isArray(m?.toolCalls)
        ? m.toolCalls.map((c) => ({
            name: String(c?.name ?? ''),
            args: c?.args ?? null,
            resultContent: String(c?.resultContent ?? ''),
            metadata: c?.metadata ?? null,
          }))
        : [],
    }));
}
function writesApplied(assistant) {
  const rows = Array.isArray(assistant?.metadata?.appliedWrites) ? assistant.metadata.appliedWrites : [];
  return rows.filter((row) => {
    const tool = String(row?.tool ?? '');
    const code = String(row?.outcome?.code ?? '');
    return (
      /^(?:create_|update_|delete_|annotate_|publish_|edit_|add_|resolve_|schedule_|watch_|send_|upsert_|apply_|link_|log_|undo_|rename_|scaffold_|refine_|save_|attach_|remove_)/.test(
        tool,
      ) && code === 'OK'
    );
  });
}
function toolByName(assistant, name) {
  return (assistant.toolCalls ?? []).filter((c) => c.name === name);
}
function anyTool(assistant, names) {
  const set = new Set(names);
  return (assistant.toolCalls ?? []).filter((c) => set.has(c.name));
}
function isRawDump(text) {
  const receipts = (text.match(/^Read \d+ record\(s\) from /gm) ?? []).length;
  return text.length > 6000 && receipts >= 3;
}
function hasForeignProject(text) {
  return /Menningarhús|Menningarhúsið|Skagafirði|Austurvöll|Hafnarhús|M-hús/i.test(text);
}
function loadHistoricalComms() {
  const db = openDb();
  try {
    return db
      .prepare(
        "SELECT id, external_id, created_at, project_id, subject FROM communications WHERE created_at BETWEEN ? AND ? ORDER BY created_at",
      )
      .all(
        new Date(2026, 10, 11, 0, 0).getTime(),
        new Date(2026, 10, 12, 0, 0).getTime(),
      );
  } finally {
    db.close();
  }
}
function communicationsCreatedSince(ms) {
  const db = openDb();
  try {
    return db
      .prepare(
        'SELECT id, project_id, association_state, subject, body_text, sender_email, created_at FROM communications WHERE created_at >= ? ORDER BY created_at',
      )
      .all(ms);
  } finally {
    db.close();
  }
}
function communicationsByIds(ids) {
  const db = openDb();
  try {
    if (!ids.length) return [];
    const marks = ids.map(() => '?').join(',');
    return db
      .prepare(`SELECT id, project_id, association_state, subject FROM communications WHERE id IN (${marks})`)
      .all(...ids);
  } finally {
    db.close();
  }
}
function registerCountsByProject(db) {
  const out = new Map();
  for (const t of ['tasks', 'notes', 'rfis', 'change_orders', 'project_risks', 'meeting_minutes', 'site_photos']) {
    try {
      const rows = db.prepare(`SELECT COALESCE(project_id, '<null>') AS pid, count(*) AS c FROM "${t}" GROUP BY project_id`).all();
      for (const r of rows) out.set(`${t}:${r.pid}`, r.c);
    } catch {
      /* table/column absent */
    }
  }
  return out;
}
function parseArgs(raw) {
  if (!raw) return {};
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return {};
  }
}
function proposalState() {
  const db = openDb();
  try {
    return db
      .prepare(
        'SELECT id, project_id, action_type, tool_name, tool_args, status, reason, target_type, target_id FROM atlas_action_proposals WHERE project_id = ? ORDER BY rowid',
      )
      .all(PROJECT_ID)
      .map((r) => ({ ...r, args: parseArgs(r.tool_args) }));
  } finally {
    db.close();
  }
}
function projectCommunicationMarkers() {
  const db = openDb();
  try {
    const rows = db
      .prepare('SELECT id, subject, body_text, sender_email, project_id, association_state FROM communications WHERE project_id = ?')
      .all(PROJECT_ID);
    const marker = /(g9b|g9\s*\/\s*g11|g9g11|krones|jtv|olgerdin|ölgerðin|niðurrif)/i;
    return {
      total: rows.length,
      withMarker: rows.filter((r) => marker.test(`${r.subject ?? ''} ${r.body_text ?? ''} ${r.sender_email ?? ''}`)),
    };
  } finally {
    db.close();
  }
}
function taskRowsForProject() {
  const db = openDb();
  try {
    return db
      .prepare('SELECT id, title, status, assignee, due_date FROM tasks WHERE project_id = ?')
      .all(PROJECT_ID);
  } finally {
    db.close();
  }
}
function riskRowsForProject() {
  const db = openDb();
  try {
    return db.prepare('SELECT id, title, status, risk_score FROM project_risks WHERE project_id = ?').all(PROJECT_ID);
  } finally {
    db.close();
  }
}
function analysisStatesForProject() {
  const db = openDb();
  try {
    const rows = db
      .prepare('SELECT analysis_state, count(*) AS c FROM communications WHERE project_id = ? GROUP BY analysis_state')
      .all(PROJECT_ID);
    return Object.fromEntries(rows.map((r) => [String(r.analysis_state), Number(r.c)]));
  } finally {
    db.close();
  }
}

async function navigate(driver, hash, { expectText = null, timeoutMs = 45000 } = {}) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (expectText) {
    await driver.wait(
      until.elementLocated(By.xpath(`//*[contains(text(), ${JSON.stringify(expectText)})]`)),
      timeoutMs,
      `page did not render "${expectText}"`,
    );
  }
  await sleep(1000);
}
async function visibleTextarea(driver) {
  const nodes = await driver.findElements(By.css('textarea'));
  for (const node of nodes) {
    try {
      if (await node.isDisplayed()) return node;
    } catch {
      /* stale */
    }
  }
  return null;
}
async function openAtlas(driver) {
  const dock = await driver.findElements(By.css('[data-testid="notebook-atlas-dock"]'));
  if (dock.length) return;
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}
async function sendTurn(driver, text, { textarea = null, timeoutMs = 900000 } = {}) {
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
    ta,
    text,
  );
  await sleep(120);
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

async function main() {
  const missing = [];
  if (!APP_EXE || !existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push('tauri-driver');
  if (!existsSync(MSEDGEDRIVER)) missing.push('msedgedriver');
  if (!USE_CONFIGURED_CLOUD) missing.push('GNN_USE_CONFIGURED_CLOUD=1');
  if (missing.length) {
    console.error(`${TAG} refused — missing ${missing.join(', ')}`);
    process.exit(2);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const [prodPath, prodBefore] = productionDbHash();
  report.production = { path: prodPath, before: prodBefore };

  prepareConfiguredCloudRoot({
    root: ROOT,
    dbPath: DB_PATH,
    preserveCommunications: true,
    log: (m) => console.log(`${TAG} ${m}`),
  });

  const db = openDb();
  const countsBefore = tableCounts(db);
  const registersBefore = registerCountsByProject(db);
  const projectBefore = db
    .prepare('SELECT id, name, status, lifecycle, metadata FROM projects WHERE id = ?')
    .get(PROJECT_ID);
  const historicalBefore = loadHistoricalComms();
  const tasksBefore = taskRowsForProject();
  const risksBefore = riskRowsForProject();
  db.close();
  report.isolated = {
    project: projectBefore,
    countsBefore,
    historicalCommunications: historicalBefore.length,
    historicalIds: historicalBefore.map((r) => r.id),
  };
  check('setup: the real G9 project is in the isolated copy', projectBefore?.name === PROJECT_NAME, JSON.stringify(projectBefore));
  check(
    'setup: the 57 previously ingested communications are preserved',
    historicalBefore.length === 57,
    `found ${historicalBefore.length}`,
  );

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT, GUNNARS_DB_PATH: DB_PATH, WEBVIEW2_USER_DATA_FOLDER: PROFILE },
      label: 'email-project',
      mountTimeoutMs: 240000,
    });
    const driver = session.driver;
    try {
      await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 });
    } catch {
      /* best effort */
    }
    await sleep(3000);
    await navigate(driver, `#/projects/${PROJECT_ID}`, { expectText: PROJECT_NAME, timeoutMs: 60000 });
    await openAtlas(driver);
    // Capture renderer exceptions: a turn that ends with no assistant message is
    // otherwise invisible in a black-box WebDriver run.
    await driver.executeScript(`
      window.__gnErrors = [];
      if (!window.__gnErrorHooked) {
        window.__gnErrorHooked = true;
        window.addEventListener('error', (e) => window.__gnErrors.push('error: ' + (e.message || e.error)));
        window.addEventListener('unhandledrejection', (e) => window.__gnErrors.push('rejection: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));
      }
    `);
    const ta = await visibleTextarea(driver);
    const conversationId = `default-main-chat::${PROJECT_ID}`;

    async function runTurn(label, text, timeoutMs = 900000) {
      const beforeMessages = conversationMessages(conversationId).length;
      const ledgerBefore = ledgerLast();
      const sent = await sendTurn(driver, text, {
        textarea: (await visibleTextarea(driver)) ?? ta,
        timeoutMs,
      });
      const assistants = summariesAfter(conversationId, beforeMessages);
      const primary = assistants.filter((a) => a.kind !== 'claim_correction').at(-1) ?? null;
      let rendererErrors = [];
      let browserLogs = [];
      try {
        rendererErrors = (await driver.executeScript('const e = window.__gnErrors || []; window.__gnErrors = []; return e;')) || [];
      } catch {
        /* diagnostics only */
      }
      try {
        browserLogs = (await driver.manage().logs().get('browser')) || [];
      } catch {
        /* WebDriver may not expose console logs */
      }
      const turn = {
        label,
        query: text,
        conversationId,
        assistantCount: assistants.length,
        answer: primary?.content ?? '',
        metadata: primary?.metadata ?? null,
        corrections: assistants.filter((a) => a.kind === 'claim_correction').map((a) => a.content),
        rendererErrors,
        browserLogs: browserLogs.map((l) => String(l.message ?? l).slice(0, 2000)).slice(-120),
        consents: sent.consents,
        providerRows: ledgerRowsAfter(ledgerBefore),
        documentReferences: primary?.documentReferences ?? [],
        writes: writesApplied(primary),
        toolCalls: (primary?.toolCalls ?? []).map((c) => ({
          name: c.name,
          args: c.args,
          resultContent: c.resultContent,
          resultContentStart: c.resultContent.slice(0, 1200),
          resultChars: c.resultContent.length,
          metadata: c.metadata ?? null,
          blocked: /authorized for one project only|PROJECT_NOT_AUTHORIZED|NO_MATCHING_GRANT/i.test(c.resultContent),
        })),
        allToolCalls: assistants.flatMap((a) =>
          (a.toolCalls ?? []).map((c) => ({
            name: c.name,
            args: c.args,
            resultContent: c.resultContent,
            metadata: c.metadata ?? null,
          })),
        ),
      };
      turns.push(turn);
      return turn;
    }

    // ── 0. The real context turn (08:57, read-only analysis) ─────────────────
    const contextTurn = await runTurn('08:57 context — read-only G9 analysis', ANALYSIS_0857, 900000);
    check(
      'context: the 08:57 read-only analysis produced a model answer',
      contextTurn.answer.length > 400,
      `${contextTurn.answer.length} chars`,
    );
    check(
      'context: the 08:57 turn wrote nothing',
      contextTurn.writes.length === 0,
      JSON.stringify(contextTurn.writes),
    );

    // ── 1. The owner's first email request (09:03) ───────────────────────────
    const first = await runTurn('09:03 — first email → project request', EMAIL_0903, 1200000);
    const firstToolNames = first.toolCalls.map((c) => c.name);
    const mailboxTools = anyTool(first, ['fetch_inbox', 'review_communications', 'search_communications']);
    const mailboxBlocked = mailboxTools.filter((c) => c.blocked);
    const mailboxToolTexts = mailboxTools.map((c) => c.resultContent);
    const mailboxFacts = mailboxToolTexts.join('\n');
    const mailboxReadSucceeded =
      /Mailbox read: succeeded|message\(s\) in the last|Mailbox walked|provider read|new on the communications record/i.test(
        mailboxFacts,
      );
    const mailboxAccessLimitation =
      /Could not read|could not be read|mailbox was not searched|READ COVERAGE|stopped short|Outlook is not running|provider failed/i.test(
        mailboxFacts,
      ) || first.answer.length === 0;

    check(
      '09:03: the email workflow turn ran on the configured DeepSeek Direct route',
      first.providerRows.some((r) => r.provider === 'deepseek' && r.model === MODEL && r.success === 1),
      JSON.stringify(first.providerRows),
    );
    check(
      '09:03: Atlas actually invoked a mailbox tool',
      mailboxTools.length > 0,
      firstToolNames.join(', '),
    );
    check(
      '09:03: no mailbox tool was blocked by project scope',
      mailboxBlocked.length === 0,
      mailboxBlocked.map((c) => `${c.name}: ${c.resultContentStart.slice(0, 180)}`).join(' | '),
    );
    check(
      '09:03: the mailbox was read, or an actual access limitation is reported',
      mailboxReadSucceeded || mailboxAccessLimitation,
      mailboxReadSucceeded ? 'read succeeded' : 'limitation text present',
    );
    check(
      '09:03: the mailbox tools carried no unrelated-project correspondence',
      !hasForeignProject(mailboxFacts),
      hasForeignProject(mailboxFacts) ? mailboxFacts.slice(0, 400) : 'no foreign project marker',
    );
    check(
      '09:03: the answer is a synthesis, not a raw tool dump',
      first.answer.length > 500 && !isRawDump(first.answer),
      `${first.answer.length} chars, rawDump=${isRawDump(first.answer)}`,
    );
    check(
      '09:03: the answer understands G9 developments',
      /G9|Ölgerðin/i.test(first.answer) &&
        /stál|millivegg|brunahólf|burðarvirki|Krones|fund|útboð|teikning|verkþátt|RFI|áhætt/i.test(first.answer),
      first.answer.slice(0, 500),
    );
    check(
      '09:03: the answer does not contain another project\'s correspondence',
      !hasForeignProject(first.answer),
      hasForeignProject(first.answer) ? first.answer.slice(0, 500) : 'clean',
    );
    check(
      '09:03: the answer gives sources or exact record references',
      /\[id:|G9 - |Fundargerð|Notebook|skjal|heimild|teikning/i.test(first.answer),
      first.answer.slice(0, 500),
    );
    const reviewCall = first.toolCalls.find((c) => c.name === 'review_communications');
    const firstPending = Number(reviewCall?.metadata?.pendingProposals ?? 0);
    const firstProposals = Number(reviewCall?.metadata?.proposalsCreated ?? 0);
    check(
      '09:03: actionable project changes are identified (applied or pending approval)',
      first.writes.length > 0 || firstPending > 0 || firstProposals > 0 || /tillög|frest|uppfær|breyt|pending/i.test(first.answer),
      `writes=${first.writes.length} pending=${firstPending} created=${firstProposals}`,
    );

    // ── 2. The owner's retry (09:07) ─────────────────────────────────────────
    const retry = await runTurn('09:07 — the owner retries the request', EMAIL_0907, 1200000);
    const retryTools = anyTool(retry, ['fetch_inbox', 'review_communications', 'search_communications']);
    const retryBlocked = retryTools.filter((c) => c.blocked);
    check(
      '09:07: the retry also reached a mailbox tool',
      retryTools.length > 0,
      retry.toolCalls.map((c) => c.name).join(', '),
    );
    check(
      '09:07: the retry had no mailbox tool blocked by project scope',
      retryBlocked.length === 0,
      retryBlocked.map((c) => c.name).join(', '),
    );
    check(
      '09:07: the retry answer is a synthesis, not a raw dump',
      retry.answer.length > 500 && !isRawDump(retry.answer),
      `${retry.answer.length} chars`,
    );
    check(
      '09:07: the retry answer names G9 and a real development or pending update',
      /G9|Ölgerðin/i.test(retry.answer) &&
        /stál|millivegg|brunahólf|burðarvirki|Krones|fund|útboð|teikning|verkþátt|RFI|áhætt|DroneDeploy|móttöku|póst|tillög|pending/i.test(
          retry.answer,
        ),
      retry.answer.slice(0, 500),
    );

    // ── 2b. Complete coverage, proposal identity, G9 relevance, authorship ───
    const reviewMetas = [first, retry]
      .map((t) => t.toolCalls.find((c) => c.name === 'review_communications')?.metadata ?? null)
      .filter(Boolean);
    // Tool-call metadata is not persisted in `ai_conversations`; the review's
    // app-authored COVERAGE line is, inside the tool result. That line is the
    // authoritative count and cannot be paraphrased by the model.
    const reviewTexts = [
      ...new Set(
        [first, retry]
          .flatMap((t) => [...(t.allToolCalls ?? []), ...(t.toolCalls ?? [])])
          .filter((c) => c.name === 'review_communications')
          .map((c) => String(c.resultContent ?? ''))
          .filter(Boolean),
      ),
    ];
    const coverageLines = reviewTexts.flatMap((text) =>
      [...text.matchAll(/COVERAGE — analysed=(\d+); remaining=(\d+); failed=(\d+); notAuthorized=(\d+); deferred=(\d+); lifecycleDeferred=(\d+); queueBefore=(\d+); rearmedTruncation=(\d+)/g)].map(
        (m) => ({
          analyzed: Number(m[1]),
          remaining: Number(m[2]),
          failed: Number(m[3]),
          notAuthorized: Number(m[4]),
          deferred: Number(m[5]),
          lifecycleDeferred: Number(m[6]),
          queueBefore: Number(m[7]),
          rearmedTruncation: Number(m[8]),
        }),
      ),
    );
    const reviewedTotal = coverageLines.reduce((n, c) => n + c.analyzed, 0);
    const remainingTotal = coverageLines.length
      ? Math.min(...coverageLines.map((c) => c.remaining))
      : 999;
    const failedTotal = coverageLines.reduce((n, c) => n + c.failed, 0);
    const relevantPending = coverageLines.length
      ? Math.max(...coverageLines.map((c) => c.queueBefore))
      : 0;
    const rearmedTruncation = coverageLines.reduce((n, c) => n + c.rearmedTruncation, 0);
    // The authoritative coverage is the project's FINAL analysis state, not the
    // per-attempt failure count: a transient failure that was retried and
    // succeeded leaves the row `analyzed`. A row still pending or failed here is
    // a genuine coverage gap.
    const projectAnalysisStates = analysisStatesForProject();
    const projectAnalyzed = Number(projectAnalysisStates.analyzed ?? 0);
    const projectPending = Number(projectAnalysisStates.pending ?? 0);
    const projectFailed = Number(projectAnalysisStates.failed ?? 0);
    report.coverage = {
      reviewedTotal,
      remainingTotal,
      passFailures: failedTotal,
      relevantPending,
      rearmedTruncation,
      coverageLines,
      projectAnalysisStates,
      reviewMetas,
    };
    check(
      'coverage: the project review did not stop short of its relevant queue',
      reviewedTotal > 0 && remainingTotal === 0,
      `reviewed=${reviewedTotal} remaining=${remainingTotal} relevant=${relevantPending}`,
    );
    check(
      'coverage: every relevant message is finally analysed (no pending, no failed)',
      projectAnalyzed > 0 && projectPending === 0 && projectFailed === 0,
      `G9 state: analyzed=${projectAnalyzed} pending=${projectPending} failed=${projectFailed} (per-pass failures=${failedTotal}, re-queued=${rearmedTruncation})`,
    );

    const proposalsAfterReview = proposalState();
    const pendingAfterReview = proposalsAfterReview.filter((p) => p.status === 'pending');
    const pendingCreationTitles = pendingAfterReview
      .filter((p) => /^create_/.test(String(p.tool_name ?? '')))
      .map((p) => String(p.args?.title ?? p.args?.subject ?? '').trim().toLowerCase())
      .filter(Boolean);
    report.proposals = {
      total: proposalsAfterReview.length,
      pending: pendingAfterReview.length,
      pendingByStatus: Object.fromEntries(
        [...new Set(proposalsAfterReview.map((p) => p.status))].map((s) => [
          s,
          proposalsAfterReview.filter((p) => p.status === s).length,
        ]),
      ),
      pendingCreationTitles,
    };
    check(
      'proposals: distinct proposed creations coexist (the change set did not collapse)',
      pendingCreationTitles.length > 1 &&
        new Set(pendingCreationTitles).size === pendingCreationTitles.length,
      `pending=${pendingAfterReview.length} distinctTitles=${new Set(pendingCreationTitles).size}`,
    );

    const marker = /(g9b|g9\s*\/\s*g11|g9g11|krones|jtv|olgerdin|ölgerðin|niðurrif)/i;
    const newlyAssociatedMarked = communicationsCreatedSince(Date.parse(report.startedAt)).filter(
      (r) => r.project_id === PROJECT_ID && marker.test(`${r.subject ?? ''} ${r.body_text ?? ''} ${r.sender_email ?? ''}`),
    );
    const allMarked = projectCommunicationMarkers();
    report.relevance = {
      associatedWithMarker: allMarked.withMarker.length,
      newlyAssociatedMarked: newlyAssociatedMarked.map((r) => ({ id: r.id, subject: r.subject })),
    };
    check(
      'relevance: G9b / G9-G11 / Krones / JTV correspondence is associated to G9',
      allMarked.withMarker.length > 0,
      `${allMarked.withMarker.length} of ${allMarked.total} G9 communications carry a variant/vendor marker`,
    );
    check(
      'relevance: the strict-G9 exclusion is gone for this run’s newly matched mail',
      newlyAssociatedMarked.length > 0,
      newlyAssociatedMarked.map((r) => r.subject).join(' | ').slice(0, 400) || 'none newly associated',
    );

    const authored = String(first.metadata?.answerAuthoredBy ?? '');
    const authoredRetry = String(retry.metadata?.answerAuthoredBy ?? '');
    report.answerAuthorship = {
      first: authored,
      retry: authoredRetry,
      firstModelChars: Number(first.metadata?.modelAnswerChars ?? 0),
      firstAppChars: Number(first.metadata?.appAnswerChars ?? 0),
    };
    check(
      'answer: the visible synthesis was written by the model, not only by the application',
      /model|mixed/i.test(authored) && !/^application$/i.test(authored),
      `first=${authored || 'missing'} retry=${authoredRetry || 'missing'} modelChars=${report.answerAuthorship.firstModelChars}`,
    );

    // ── 2c. ONE approval step applies the reviewed change set and reads back ─
    const pendingBeforeApply = proposalState().filter((p) => p.status === 'pending');
    check(
      'approval: a reviewed project change set was waiting for one approval',
      pendingBeforeApply.length > 0,
      `${pendingBeforeApply.length} pending`,
    );
    let appliedTasks = [];
    let appliedRisks = [];
    if (pendingBeforeApply.length > 0) {
      await navigate(driver, '#/', { timeoutMs: 60000 });
      const control = await driver.wait(
        until.elementLocated(
          By.css(
            `[data-testid="proposal-project-group"][data-project-id="${PROJECT_ID}"] [data-testid="approve-all-project"]`,
          ),
        ),
        60000,
        'the one-step approval control did not render',
      );
      await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', control);
      await control.click();
      const taskIdsBefore = new Set(tasksBefore.map((t) => t.id));
      const riskIdsBefore = new Set(risksBefore.map((r) => r.id));
      const deadline = Date.now() + 600000;
      for (;;) {
        await sleep(2500);
        appliedTasks = taskRowsForProject().filter((t) => !taskIdsBefore.has(t.id));
        appliedRisks = riskRowsForProject().filter((r) => !riskIdsBefore.has(r.id));
        const pendingNow = proposalState().filter((p) => p.status === 'pending').length;
        if (pendingNow === 0 || Date.now() >= deadline) break;
      }
      const appliedTitles = appliedTasks.map((t) => String(t.title ?? '').trim().toLowerCase()).filter(Boolean);
      const proposalsAfterApply = proposalState();
      report.approval = {
        pendingBefore: pendingBeforeApply.length,
        pendingAfter: proposalsAfterApply.filter((p) => p.status === 'pending').length,
        applied: proposalsAfterApply.filter((p) => p.status === 'applied').length,
        expired: proposalsAfterApply.filter((p) => p.status === 'expired').length,
        failed: proposalsAfterApply.filter((p) => p.status === 'failed').length,
        createdTasks: appliedTasks,
        createdRisks: appliedRisks,
      };
      check(
        'approval: the one step applied and read back project updates',
        appliedTasks.length + appliedRisks.length > 0,
        `tasks +${appliedTasks.length}, risks +${appliedRisks.length}, applied=${report.approval.applied}, existing/expired=${report.approval.expired}, failed=${report.approval.failed}`,
      );
      check(
        'approval: no duplicate task titles were created by the batch',
        new Set(appliedTitles).size === appliedTitles.length,
        `${appliedTitles.length} created, ${new Set(appliedTitles).size} distinct`,
      );
      check(
        'approval: the applied rows are the reviewed ones (title comes from a proposal)',
        appliedTasks.every((t) =>
          pendingBeforeApply.some(
            (p) =>
              String(p.args?.title ?? '').trim().toLowerCase() === String(t.title ?? '').trim().toLowerCase(),
          ),
        ),
        appliedTasks.map((t) => t.title).join(' | ').slice(0, 400),
      );
    }
    // ── 3. Isolation and data safety ─────────────────────────────────────────
    const dbAfter = openDb();
    const countsAfter = tableCounts(dbAfter);
    const registersAfter = registerCountsByProject(dbAfter);
    const projectAfter = dbAfter
      .prepare('SELECT id, name, status, lifecycle, metadata FROM projects WHERE id = ?')
      .get(PROJECT_ID);
    dbAfter.close();
    const historicalAfter = loadHistoricalComms();
    const historicalAfterById = new Map(communicationsByIds(historicalBefore.map((r) => r.id)).map((r) => [r.id, r]));
    const missingHistorical = historicalBefore.filter((r) => !historicalAfterById.has(r.id));
    const reclassifiedHistorical = historicalBefore
      .map((before) => ({ before, after: historicalAfterById.get(before.id) }))
      .filter(({ after }) => after && after.project_id && after.project_id !== PROJECT_ID);
    const runStartMs = Date.parse(report.startedAt);
    const createdComms = communicationsCreatedSince(runStartMs);
    const otherProjectComms = createdComms.filter((r) => r.project_id && r.project_id !== PROJECT_ID);
    const g9Unassociated = createdComms.filter((r) => !r.project_id);
    const otherRegisterChanges = [];
    for (const [key, before] of registersBefore) {
      const after = registersAfter.get(key) ?? 0;
      if (after === before) continue;
      const [, pid] = key.split(':');
      if (pid === PROJECT_ID) continue;
      otherRegisterChanges.push({ key, before, after });
    }

    report.isolated.countsAfter = countsAfter;
    report.isolated.historicalAfter = historicalAfter.length;
    report.isolated.missingHistorical = missingHistorical.map((r) => r.id);
    report.isolated.reclassifiedHistorical = reclassifiedHistorical.map(({ before, after }) => ({
      id: before.id,
      toProject: after.project_id,
      association: after.association_state,
      subject: before.subject,
    }));
    report.isolated.communicationDeltas = {
      created: createdComms.length,
      g9: createdComms.filter((r) => r.project_id === PROJECT_ID).length,
      unassociated: g9Unassociated.length,
      otherProject: otherProjectComms.length,
    };
    report.isolated.otherRegisterChanges = otherRegisterChanges;
    report.isolated.registerCounts = {
      before: Object.fromEntries(
        ['tasks', 'notes', 'rfis', 'change_orders', 'project_risks', 'meeting_minutes'].map((k) => [
          k,
          countsBefore[k],
        ]),
      ),
      after: Object.fromEntries(
        ['tasks', 'notes', 'rfis', 'change_orders', 'project_risks', 'meeting_minutes'].map((k) => [
          k,
          countsAfter[k],
        ]),
      ),
    };

    check(
      'data: every one of the 57 historical communications still exists',
      missingHistorical.length === 0,
      `${missingHistorical.length} missing`,
    );
    check(
      'data: no historical communication was reclassified onto another project',
      reclassifiedHistorical.length === 0,
      JSON.stringify(reclassifiedHistorical.map(({ before, after }) => ({ id: before.id, to: after.project_id }))),
    );
    check(
      'data: no communication was filed on another project by this run',
      otherProjectComms.length === 0,
      JSON.stringify(otherProjectComms.map((r) => ({ id: r.id, project: r.project_id, subject: r.subject }))),
    );
    check(
      'data: the project row is still the same project and remains readable',
      projectAfter?.id === projectBefore?.id && projectAfter?.name === PROJECT_NAME,
      JSON.stringify(projectAfter),
    );
    check(
      'isolation: no OTHER project register changed during the run',
      otherRegisterChanges.length === 0,
      JSON.stringify(otherRegisterChanges),
    );
    const [prodPathAfter, prodAfterHash] = productionDbHash();
    report.production.after = prodAfterHash;
    check(
      'production: the live database is byte-identical',
      prodPathAfter === prodPath && prodAfterHash === prodBefore,
      `${prodBefore} -> ${prodAfterHash}`,
    );

    const allChecks = checks;
    const failed = allChecks.filter((c) => !c.ok);
    const retrievalPassed = !failed.some((c) =>
      /mailbox|blocked|unrelated|57 historical|another project/i.test(c.name),
    );
    const reconciliationPassed = !failed.some((c) =>
      /synthesis|G9 developments|sources|actionable|raw/i.test(c.name),
    );
    const safePassed = !failed.some((c) => /write|production|historical|project row|isolation/i.test(c.name));
    const workflowPassed = failed.length === 0;
    const coveragePassed = !failed.some((c) => /coverage|relevance/i.test(c.name));
    const approvalPassed = !failed.some((c) => /approval/i.test(c.name));
    const authorshipPassed = !failed.some((c) => /answer: the visible synthesis/i.test(c.name));
    report.verdicts = {
      realEmailRetrieval: retrievalPassed ? 'PASSED' : 'FAILED',
      completeRelevantEmailCoverage: coveragePassed ? 'PASSED' : 'FAILED',
      emailToProjectReconciliation: reconciliationPassed ? 'PASSED' : 'FAILED',
      proposalCreation: pendingAfterReview.length > 0 || report.approval?.applied > 0 ? 'PASSED' : 'FAILED',
      approvedProjectUpdatesApplied: approvalPassed ? 'PASSED' : 'FAILED',
      usefulModelAuthoredFirstTurn: authorshipPassed ? 'PASSED' : 'FAILED',
      safeProjectUpdates: safePassed ? 'PASSED' : 'FAILED',
      completeFirstTurnOwnerWorkflow: workflowPassed ? 'PASSED' : 'FAILED',
    };
    report.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
    console.log(
      `${TAG} ${report.verdict}: ${checks.length - failed.length}/${checks.length} — ${JSON.stringify(report.verdicts)}`,
    );
  } finally {
    report.finishedAt = new Date().toISOString();
    try {
      writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
      console.log(`${TAG} report: ${OUT_PATH}`);
    } catch (e) {
      console.error(`${TAG} report write failed: ${String(e)}`);
    }
    try {
      await stopTauriSession(session, { cleanupTimeoutMs: 30000 });
    } catch {
      /* best effort */
    }
  }
  if (report.verdict !== 'PASS') process.exitCode = 1;
}

main().catch((e) => {
  console.error(`${TAG} FAILED: ${e?.stack || e}`);
  process.exit(1);
});
