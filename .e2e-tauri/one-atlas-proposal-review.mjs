/**
 * ONE ATLAS — selective review of the audited 55 project-update proposals.
 *
 * This harness proves the OWNER REVIEW contract on the exact 3.79.51 proposal
 * set, not a new model run:
 *
 *   • a reviewed set is inspectable row by row (evidence, source, proposed value,
 *     possible existing record, similar pending proposal, later thread reply);
 *   • "Approve all" is never the only practical action: per-row Defer / Reject,
 *     group Defer-all and group Reject-all (confirmed) exist;
 *   • deferral is reversible and applies nothing; rejection applies nothing;
 *   • approving the remaining audited-justified set applies exactly those rows,
 *     through the ONE executor, and reads them back;
 *   • production is byte-identical and no other project changes.
 *
 * The source is a DISPOSABLE copy of the 3.79.51 acceptance database. It is
 * reset (created rows deleted, the 55 proposals returned to pending) so the
 * audited set is reviewed again — no model, mailbox or provider is contacted.
 * The decision for every proposal comes from `proposal-audit-55.json`.
 *
 * Run:
 *   $env:GNN_APP_EXE='C:\...\gunnars-notebook.exe';
 *   $env:GNN_REVIEW_SOURCE_DB='C:\...\gn_email_project_...\database\gunnars.db';
 *   node .e2e-tauri/one-atlas-proposal-review.mjs
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep, stopTauriSession } from './lib/tauri-session.mjs';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[proposal-review]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const SOURCE_DB = process.env.GNN_REVIEW_SOURCE_DB;
const SOURCE_SALT = process.env.GNN_REVIEW_SOURCE_SALT || '';
const ROOT = join(os.tmpdir(), `gn_proposal_review_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const OUT_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-12-email-project-workflow');
const AUDIT_PATH = join(OUT_DIR, 'proposal-audit-55.json');
const OUT_PATH = join(OUT_DIR, 'proposal-review-3.79.52.json');
const PROJECT_ID = '64517cf7-c161-4300-b131-af1733ba92c4';
const PROJECT_NAME = 'G9 - Ölgerðin';

const checks = [];
const failures = [];
const report = {
  kind: 'one-atlas-proposal-review',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  sourceDb: SOURCE_DB,
  projectId: PROJECT_ID,
  projectName: PROJECT_NAME,
  provider: 'none — the panel makes no model or mailbox call',
  audit: AUDIT_PATH,
  checks,
  removed: [],
  kept: [],
  applied: null,
};

function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${name}${detail ? ` (${detail})` : ''}`);
}
function openDb() {
  return new DatabaseSync(DB_PATH, { readOnly: true });
}
function writeDb() {
  return new DatabaseSync(DB_PATH);
}
function productionHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, createHash('sha256').update(readFileSync(p)).digest('hex')];
}
function parseArgs(raw) {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}
function proposalTitle(row) {
  const args = parseArgs(row.tool_args);
  return String(args.title || args.subject || args.name || '').trim();
}
function proposalState() {
  const db = openDb();
  try {
    return db
      .prepare(
        'SELECT id, project_id, tool_name, tool_args, status FROM atlas_action_proposals WHERE project_id = ? AND source_kind = \'communication\' ORDER BY rowid',
      )
      .all(PROJECT_ID)
      .map((r) => ({ ...r, title: proposalTitle(r) }));
  } finally {
    db.close();
  }
}
function taskRows(projectId = PROJECT_ID) {
  const db = openDb();
  try {
    return db.prepare('SELECT id, title, status, assignee, due_date FROM tasks WHERE project_id = ?').all(projectId);
  } finally {
    db.close();
  }
}
function riskRows(projectId = PROJECT_ID) {
  const db = openDb();
  try {
    return db.prepare('SELECT id, title, status, risk_score FROM project_risks WHERE project_id = ?').all(projectId);
  } finally {
    db.close();
  }
}
function allProjectCounts() {
  const db = openDb();
  try {
    const projects = db.prepare('SELECT id, name FROM projects ORDER BY id').all();
    return Object.fromEntries(
      projects.map((p) => [
        p.id,
        {
          name: p.name,
          tasks: db.prepare('SELECT count(*) AS c FROM tasks WHERE project_id = ?').get(p.id).c,
          risks: db.prepare('SELECT count(*) AS c FROM project_risks WHERE project_id = ?').get(p.id).c,
        },
      ]),
    );
  } finally {
    db.close();
  }
}
function normalise(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, '');
}

async function clickCardButton(driver, proposalId, testId) {
  const selector = `[data-testid="communication-proposal"][data-proposal-id="${proposalId}"] [data-testid="${testId}"]`;
  const el = await driver.wait(until.elementLocated(By.css(selector)), 30000, `${testId} missing for ${proposalId}`);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', el);
  await el.click();
}
async function clickDeferredButton(driver, proposalId, testId) {
  const selector = `[data-testid="deferred-proposal"][data-proposal-id="${proposalId}"] [data-testid="${testId}"]`;
  const el = await driver.wait(until.elementLocated(By.css(selector)), 30000, `${testId} missing for deferred ${proposalId}`);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', el);
  await el.click();
}
async function waitFor(status, id, expected, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = proposalState().find((p) => p.id === id);
    if (row?.status === expected) return true;
    await sleep(250);
  }
  return false;
}
async function waitForPendingCount(expected, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pending = proposalState().filter((p) => p.status === 'pending').length;
    if (pending === expected) return pending;
    await sleep(500);
  }
  return proposalState().filter((p) => p.status === 'pending').length;
}

async function main() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push('tauri-driver');
  if (!existsSync(MSEDGEDRIVER)) missing.push('msedgedriver');
  if (!SOURCE_DB || !existsSync(SOURCE_DB)) missing.push('GNN_REVIEW_SOURCE_DB (the 3.79.51 acceptance copy)');
  if (!existsSync(AUDIT_PATH)) missing.push(`audit ${AUDIT_PATH}`);
  if (missing.length) {
    console.error(`${TAG} refused — missing ${missing.join('; ')}`);
    process.exit(2);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(PROFILE, { recursive: true });

  const [prodPath, prodBefore] = productionHash();
  report.production = { path: prodPath, before: prodBefore };

  // Consistent copy of the isolated acceptance database, never the live path.
  if (/[\\/]com\.gunnar\.notebook[\\/]database[\\/]gunnars\.db$/i.test(SOURCE_DB)) {
    throw new Error('refusing the live database as the review source');
  }
  const src = new DatabaseSync(SOURCE_DB, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${DB_PATH.replace(/'/g, "''")}'`);
  } finally {
    src.close();
  }
  if (SOURCE_SALT && existsSync(SOURCE_SALT)) copyFileSync(SOURCE_SALT, join(ROOT, '.encryption_salt'));
  neutraliseOutbound(DB_PATH, (m) => console.log(`${TAG} ${m}`));

  const evidence = JSON.parse(readFileSync(join(OUT_DIR, 'real-email-project-workflow-3.79.51.json'), 'utf8'));
  const createdTaskIds = (evidence.approval?.createdTasks ?? []).map((t) => t.id);
  const createdRiskIds = (evidence.approval?.createdRisks ?? []).map((r) => r.id);
  const audit = JSON.parse(readFileSync(AUDIT_PATH, 'utf8'));

  // Restore the audited state: the 44 tasks and 11 risks did not exist before
  // approval, and the 55 proposals were all pending.
  const db = writeDb();
  try {
    db.exec('PRAGMA foreign_keys = ON');
    for (const id of createdTaskIds) db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    for (const id of createdRiskIds) db.prepare('DELETE FROM project_risks WHERE id = ?').run(id);
    db.prepare(
      `UPDATE atlas_action_proposals
          SET status = 'pending', approved_at = NULL, applied_at = NULL, failed_at = NULL,
              failure_reason = '', result_type = '', result_id = '', result_summary = '',
              dispatch_started_at = NULL, claim_owner = '', claim_token = '', claim_lease_until = NULL
        WHERE project_id = ? AND source_kind = 'communication'`,
    ).run(PROJECT_ID);
    db.prepare("UPDATE settings SET ai_provider = 'ollama', backup_enabled = 0").run();
  } finally {
    db.close();
  }

  const tasksBefore = taskRows();
  const risksBefore = riskRows();
  const countsBefore = allProjectCounts();
  const proposals = proposalState();
  report.reset = {
    proposals: proposals.length,
    tasks: tasksBefore.length,
    risks: risksBefore.length,
    tasksRemoved: createdTaskIds.length,
    risksRemoved: createdRiskIds.length,
  };
  check('reset: the audited 55 proposals are pending', proposals.length === 55 && proposals.every((p) => p.status === 'pending'), `${proposals.length} proposals`);
  check('reset: the 44 created tasks and 11 created risks were removed', tasksBefore.length === 34 && risksBefore.length === 1, `tasks=${tasksBefore.length} risks=${risksBefore.length}`);

  const auditByTitle = new Map(audit.proposals.map((p) => [normalise(p.proposalTitle), p]));
  const rejected = [];
  const kept = [];
  for (const p of proposals) {
    const a = auditByTitle.get(normalise(p.title));
    if (!a) {
      check(`audit matches proposal "${p.title}"`, false, 'not found in proposal-audit-55.json');
      continue;
    }
    if (a.decision === 'reject') rejected.push({ proposal: p, audit: a });
    else kept.push({ proposal: p, audit: a });
  }
  report.removed = rejected.map((r) => ({ title: r.proposal.title, reasonCode: r.audit.reasonCode, reason: r.audit.reason }));
  report.kept = kept.map((r) => ({ title: r.proposal.title, flags: r.audit.flags }));
  check('audit: all 55 proposals map to a decision', rejected.length + kept.length === 55, `reject=${rejected.length} keep=${kept.length}`);
  check('audit: the final justified set is 34', kept.length === 34, `${kept.length}`);
  check('audit: the removed set is 21', rejected.length === 21, `${rejected.length}`);

  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: ROOT, GUNNARS_DB_PATH: DB_PATH, WEBVIEW2_USER_DATA_FOLDER: PROFILE },
    label: 'proposal-review',
    mountTimeoutMs: 240000,
  });
  const driver = session.driver;
  try {
    await driver.manage().window().setRect({ width: 2000, height: 1400, x: 0, y: 0 });
    await driver.executeScript("window.location.hash = '#/';");
    await driver.wait(until.elementLocated(By.css('[data-testid="project-intelligence"]')), 120000, 'Project Intelligence did not render');
    await driver.wait(until.elementLocated(By.css('[data-testid="communication-proposal"]')), 120000, 'no proposal cards rendered');
    await sleep(1500);

    const cards = await driver.findElements(By.css('[data-testid="communication-proposal"]'));
    check('review: every pending proposal is a visible card', cards.length === 55, `${cards.length} cards`);
    const groupActions = await driver.findElements(By.css('[data-testid="proposal-group-actions"]'));
    const approveAll = await driver.findElements(By.css('[data-testid="approve-all-project"]'));
    const deferAll = await driver.findElements(By.css('[data-testid="defer-all-project"]'));
    const rejectAll = await driver.findElements(By.css('[data-testid="reject-all-project"]'));
    check('review: approve-all, defer-all and reject-all are present together', groupActions.length > 0 && approveAll.length > 0 && deferAll.length > 0 && rejectAll.length > 0, `groups=${groupActions.length}`);
    const similarHints = await driver.findElements(By.css('[data-testid="similar-pending-proposal"]'));
    const laterHints = await driver.findElements(By.css('[data-testid="later-thread-reply"]'));
    const existingHints = await driver.findElements(By.css('[data-testid="possible-existing-record"]'));
    check('review: duplicate/stale signals are visible', similarHints.length >= 5 && laterHints.length >= 5, `similar=${similarHints.length} later=${laterHints.length} existing=${existingHints.length}`);
    report.hints = { similar: similarHints.length, later: laterHints.length, existing: existingHints.length };

    // The group Reject-all control is confirmed, not a bare click.
    const rejectAllControl = await driver.findElement(
      By.css(`[data-testid="proposal-project-group"][data-project-id="${PROJECT_ID}"] [data-testid="reject-all-project"]`),
    );
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', rejectAllControl);
    await rejectAllControl.click();
    const dialog = await driver.wait(until.elementLocated(By.css('[role="alertdialog"]')), 10000, 'reject-all did not ask for confirmation');
    check('review: group reject asks for confirmation', Boolean(dialog));
    await driver.actions().sendKeys(Key.ESCAPE).perform();
    await sleep(500);

    // ── Defer two rejected proposals, then restore both ──────────────────────
    const deferTargets = rejected.slice(0, 2);
    for (const { proposal } of deferTargets) {
      await clickCardButton(driver, proposal.id, 'communication-defer');
      check(`defer: ${proposal.title.slice(0, 60)} is deferred`, await waitFor('defer', proposal.id, 'deferred'), proposal.id);
    }
    const toggle = await driver.wait(until.elementLocated(By.css('[data-testid="toggle-deferred"]')), 15000, 'deferred section did not render');
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', toggle);
    await toggle.click();
    await sleep(700);
    for (const { proposal } of deferTargets) {
      await clickDeferredButton(driver, proposal.id, 'communication-restore');
      check(`restore: ${proposal.title.slice(0, 60)} is pending again`, await waitFor('restore', proposal.id, 'pending'), proposal.id);
    }

    // ── Reject all 21 removed proposals, one at a time ───────────────────────
    for (const { proposal } of rejected) {
      await clickCardButton(driver, proposal.id, 'communication-decline');
      const ok = await waitFor('decline', proposal.id, 'denied');
      check(`reject: ${proposal.title.slice(0, 60)} was rejected without a write`, ok, proposal.id);
    }
    const denied = proposalState().filter((p) => p.status === 'denied');
    check('reject: exactly the 21 removed proposals are denied', denied.length === 21, `${denied.length} denied`);

    // ── Approve the remaining 34 in one reviewed step ───────────────────────
    const pendingBefore = proposalState().filter((p) => p.status === 'pending');
    check('approve: exactly the 34 justified proposals remain pending', pendingBefore.length === 34, `${pendingBefore.length} pending`);
    const approveControl = await driver.wait(
      until.elementLocated(
        By.css(`[data-testid="proposal-project-group"][data-project-id="${PROJECT_ID}"] [data-testid="approve-all-project"]`),
      ),
      30000,
      'approve-all control missing',
    );
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', approveControl);
    await approveControl.click();
    const after = await waitForPendingCount(0, 180000);
    check('approve: the reviewed set was applied and the queue is empty', after === 0, `${after} pending`);

    const finalProposals = proposalState();
    const applied = finalProposals.filter((p) => p.status === 'applied');
    const failed = finalProposals.filter((p) => p.status === 'failed');
    const expired = finalProposals.filter((p) => p.status === 'expired');
    report.applied = {
      pending: finalProposals.filter((p) => p.status === 'pending').length,
      denied: finalProposals.filter((p) => p.status === 'denied').length,
      deferred: finalProposals.filter((p) => p.status === 'deferred').length,
      applied: applied.length,
      failed: failed.length,
      expired: expired.length,
    };
    check('approve: 34 applied, 21 denied, none deferred or failed', applied.length === 34 && report.applied.denied === 21 && report.applied.deferred === 0 && report.applied.failed === 0 && report.applied.expired === 0, JSON.stringify(report.applied));

    const tasksAfter = taskRows();
    const risksAfter = riskRows();
    const createdTasks = tasksAfter.filter((t) => !tasksBefore.some((b) => b.id === t.id));
    const createdRisks = risksAfter.filter((r) => !risksBefore.some((b) => b.id === r.id));
    const createdTitles = new Set([...createdTasks, ...createdRisks].map((r) => normalise(r.title)));
    const missingRows = kept.filter(({ proposal }) => !createdTitles.has(normalise(proposal.title)));
    report.created = { tasks: createdTasks.length, risks: createdRisks.length, missingRows: missingRows.map((r) => r.proposal.title) };
    check('read-back: every approved proposal has its stored row', missingRows.length === 0, `tasks=${createdTasks.length} risks=${createdRisks.length} missing=${missingRows.length}`);
    check('read-back: exactly 34 new rows were created', createdTasks.length + createdRisks.length === 34, `${createdTasks.length + createdRisks.length}`);

    const countsAfter = allProjectCounts();
    const otherProjectsChanged = Object.entries(countsBefore)
      .filter(([id]) => id !== PROJECT_ID)
      .filter(([id, before]) => {
        const afterCounts = countsAfter[id];
        return !afterCounts || afterCounts.tasks !== before.tasks || afterCounts.risks !== before.risks;
      });
    check('isolation: no other project changed', otherProjectsChanged.length === 0, otherProjectsChanged.map(([id]) => id).join(', '));

    const [prodPathAfter, prodAfter] = productionHash();
    report.production.after = prodAfter;
    check('production: the live database is byte-identical', prodPathAfter === prodPath && prodAfter === prodBefore, `${prodBefore} -> ${prodAfter}`);
  } finally {
    await stopTauriSession(session);
  }

  report.finishedAt = new Date().toISOString();
  report.verdict = failures.length === 0 ? 'PASS' : 'FAIL';
  report.checkSummary = { total: checks.length, passed: checks.length - failures.length, failed: failures.length };
  writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n');
  console.log(`${TAG} ${report.verdict}: ${report.checkSummary.passed}/${report.checkSummary.total}`);
  console.log(`${TAG} evidence: ${OUT_PATH}`);
  if (failures.length) {
    console.error(`${TAG} failures:\n - ${failures.join('\n - ')}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(`${TAG} crashed:`, error);
  process.exit(1);
});
