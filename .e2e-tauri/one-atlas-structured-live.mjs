/**
 * ONE ATLAS — focused LIVE acceptance of provider-independent structured planning
 * and fresh-conversation source grounding (2026-11-07).
 *
 * Scope, deliberately small:
 *   1. the configured real route (DeepSeek Direct / deepseek-flash) receives ONE
 *      task-plan request grounded in a synthetic project document;
 *   2. ZERO canonical rows exist before approval;
 *   3. ONE approval applies only the reviewed tasks;
 *   4. a source-backed dependency is persisted;
 *   5. a replay creates nothing;
 *   6. after a process restart and a fresh conversation, a provenance question
 *      names the actual retrieved document;
 *   7. consent denial sends nothing.
 *
 * It reuses the isolated synthetic fixture produced by the native batch harness
 * (project + notebook + requirements document) and copies it to a disposable
 * root. The production settings row is read from a COPY, read-only, only to copy
 * the already-encrypted DeepSeek credential as CIPHERTEXT. The credential and
 * the encryption salt are never printed, logged or hashed.
 *
 * Run (spends real provider calls; never CI):
 *   node .e2e-tauri/one-atlas-structured-live.mjs
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar } from './lib/cloud-consent.mjs';
import { readConversationMessages, readLatestAssistant } from './lib/atlas-db.mjs';
import {
  collectProductionSnapshot,
  compareProductionSnapshot,
} from './lib/prod-protection.mjs';

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[structured-live]';

const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const PROD_DB = join(process.env.APPDATA, 'com.gunnar.notebook', 'database', 'gunnars.db');
const PROD_SALT = join(process.env.APPDATA, 'gunnars-notebook', '.encryption_salt');
const FIXTURE_REPORT = join(
  REPO,
  'docs',
  'acceptance-evidence',
  '2026-11-06-one-atlas-batch-task-planning',
  'native-batch-task-planning.json'
);
const EVIDENCE_DIR = join(
  REPO,
  'docs',
  'acceptance-evidence',
  '2026-11-07-structured-planning-live'
);
// Every run is preserved. A model-quality miss on one run must never be
// overwritten by a later success (or the reverse).
const RUN_STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const REPORT_PATH = join(EVIDENCE_DIR, `structured-live-${RUN_STAMP}.json`);

const ROUTE = Object.freeze({
  aiProvider: 'openrouter',
  cloudProvider: 'deepseek',
  model: 'deepseek-flash',
  endpoint: 'https://api.deepseek.com',
});

const ROOT = join(os.tmpdir(), `gn_structured_live_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const MAIN = 'default-main-chat';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = {
  kind: 'one-atlas-structured-live',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  route: ROUTE,
  dataRoot: ROOT,
  dbPath: DB_PATH,
  productionBefore: null,
  productionAfter: null,
  fixtureRoot: null,
  project: null,
  seeded: null,
  checks: [],
  turns: [],
  ledger: null,
  verdict: 'NOT RUN',
};

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '').slice(0, 700) });
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 240)}` : ''}`);
  return Boolean(ok);
}

function preflight() {
  const missing = [APP_EXE, TAURI_DRIVER, MSEDGEDRIVER, PROD_DB, PROD_SALT, FIXTURE_REPORT].filter(
    (p) => !existsSync(p)
  );
  if (missing.length) {
    console.error(`${TAG} refused - missing:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

async function invoke(driver, cmd, args) {
  return driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const a = arguments[0];
     const inv = window.__TAURI__?.core?.invoke ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(a.cmd, a.args)).then(
       (r) => cb({ ok: r }),
       (e) => cb({ error: String(e) }),
     );`,
    { cmd, args }
  ).then((r) => {
    if (r && r.__e2e_error) throw new Error(r.__e2e_error);
    if (r && r.error) throw new Error(r.error);
    return r ? r.ok : undefined;
  });
}

function prepareFixture() {
  const fixture = JSON.parse(readFileSync(FIXTURE_REPORT, 'utf8'));
  report.fixtureRoot = fixture.dataRoot;
  const srcDb = join(fixture.dataRoot, 'database', 'gunnars.db');
  if (!existsSync(srcDb)) throw new Error(`the fixture database is missing: ${srcDb}`);
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(PROFILE, { recursive: true });
  copyFileSync(srcDb, DB_PATH);
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(`${srcDb}${suffix}`)) copyFileSync(`${srcDb}${suffix}`, `${DB_PATH}${suffix}`);
  }
  // The production salt must decrypt the production ciphertext. The fixture's
  // own salt is discarded; every encrypted value in the copy is cleared below.
  copyFileSync(PROD_SALT, join(ROOT, '.encryption_salt'));

  const prodReadDir = join(ROOT, 'prod-read');
  mkdirSync(prodReadDir, { recursive: true });
  copyFileSync(PROD_DB, join(prodReadDir, 'gunnars.db'));
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(`${PROD_DB}${suffix}`)) copyFileSync(`${PROD_DB}${suffix}`, join(prodReadDir, `gunnars.db${suffix}`));
  }
  const prod = new DatabaseSync(join(prodReadDir, 'gunnars.db'), { readOnly: true });
  let row;
  try {
    row = prod
      .prepare('SELECT ai_provider, cloud_provider, deepseek_model, deepseek_api_key FROM settings WHERE id=1')
      .get();
  } finally {
    prod.close();
  }
  if (!row || typeof row.deepseek_api_key !== 'string' || row.deepseek_api_key.length === 0) {
    throw new Error('the production settings row has no stored DeepSeek credential');
  }

  const db = new DatabaseSync(DB_PATH);
  try {
    const cols = db.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
    for (const col of ['gemini_api_key', 'open_router_api_key', 'openai_api_key', 'custom_endpoint_api_key']) {
      if (cols.includes(col)) db.prepare(`UPDATE settings SET ${col}='' WHERE id=1`).run();
    }
    db.prepare(
      `UPDATE settings
          SET ai_provider=?, cloud_provider=?, deepseek_api_key=?, deepseek_model=?,
              language='en', backup_enabled=0
        WHERE id=1`
    ).run(ROUTE.aiProvider, ROUTE.cloudProvider, row.deepseek_api_key, ROUTE.model);
    // A fresh conversation: no prior model prose, no prior proposal/workflow.
    db.prepare('DELETE FROM ai_conversations').run();
    db.prepare("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'").run();
    db.prepare('DELETE FROM ai_model_performance').run();
    const project = db
      .prepare(
        `SELECT p.id, p.name
           FROM projects p
           JOIN project_knowledge_bases pk ON pk.project_id = p.id
          WHERE p.lifecycle = 'active' AND p.status = 'active'
          ORDER BY p.updated_at DESC
          LIMIT 1`
      )
      .get();
    if (!project) throw new Error('the fixture has no active project with a linked notebook');
    report.project = { id: project.id, name: project.name };
    const doc = db
      .prepare("SELECT name FROM knowledge_base_documents WHERE name LIKE ? LIMIT 1")
      .get('%requirements%');
    report.seeded = { documentName: doc?.name ?? 'requirements.md' };
    const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id=?').get(project.id);
    report.seeded.taskCountBefore = tasks?.n ?? 0;
  } finally {
    db.close();
  }
  console.log(`${TAG} fixture copied to ${ROOT} (project "${report.project.name}")`);
}

async function waitForMount(driver) {
  await driver.wait(
    async () =>
      driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ).catch(() => false),
    90000,
    'app UI did not mount'
  );
}

async function openAtlas(driver) {
  const surface = await driver.findElements(By.css('[data-testid="atlas-chat-surface"]'));
  if (surface.length && (await surface[0].isDisplayed().catch(() => false))) return;
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await driver.wait(
    until.elementLocated(By.css('[data-testid="atlas-chat-surface"] textarea')),
    15000,
    'chat input missing'
  );
}

async function navigateToProject(driver, project) {
  await driver.executeScript(`window.location.hash = '#/projects/${project.id}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(project.name)})]`)),
    25000,
    `ProjectDetail did not render for "${project.name}"`
  );
  await sleep(800);
}

async function applyUiRoute(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      language: 'en',
      aiProvider: ROUTE.aiProvider,
      cloudProvider: ROUTE.cloudProvider,
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
    },
  }).catch(() => undefined);
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    parsed.state = parsed.state || {};
    parsed.state.aiProvider = ${JSON.stringify(ROUTE.aiProvider)};
    parsed.state.cloudProvider = ${JSON.stringify(ROUTE.cloudProvider)};
    parsed.state.aiTrustLevel = 'supervised';
    parsed.state.userPresence = 'atDesk';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));`);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

function readAssistantCount() {
  return readConversationMessages(DB_PATH).filter((m) => m?.role === 'assistant').length;
}

async function answerConsent(driver, seenIds, decision) {
  const found = await readConsentBar(driver);
  if (!found) return null;
  const id = found.meta.id;
  if (!id || seenIds.has(id)) return null;
  seenIds.add(id);
  const expected =
    String(found.meta.provider) === ROUTE.cloudProvider && String(found.meta.model) === ROUTE.model;
  const effective = expected ? decision : 'deny';
  const testid =
    effective === 'deny'
      ? 'cloud-consent-keep-local'
      : effective === 'conversation'
        ? 'cloud-consent-allow-conversation'
        : 'cloud-consent-allow-request';
  const button = await found.bar.findElement(By.css(`[data-testid="${testid}"]`));
  await driver.executeScript('arguments[0].click()', button);
  await sleep(350);
  check(
    'consent-bound-to-the-configured-route',
    expected,
    `${found.meta.provider}/${found.meta.model} project=${found.meta.project}`
  );
  return { ...found.meta, decision: effective, expectedDestination: expected };
}

async function sendTurn(driver, text, { timeoutMs = 480000, decision = 'request' } = {}) {
  const started = Date.now();
  const before = readAssistantCount();
  const ta = await driver.wait(
    until.elementLocated(By.css('[data-testid="atlas-chat-surface"] textarea')),
    25000,
    'chat input missing'
  );
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
  await driver.executeScript(
    'arguments[0].scrollIntoView({ block: "center" }); arguments[0].focus(); arguments[0].click();',
    ta
  );
  await sleep(150);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 20000, message: 'chat did not start' });
  await sleep(700);

  const seen = new Set();
  const consents = [];
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const pending = await answerConsent(driver, seen, decision);
    if (pending) {
      consents.push(pending);
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) {
      const late = await answerConsent(driver, seen, decision);
      if (late) {
        consents.push(late);
        continue;
      }
      break;
    }
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(400);
  }
  await sleep(900);

  const domAnswer = await driver.executeScript(`
    const surface = document.querySelector('[data-testid="atlas-chat-surface"]');
    if (!surface) return '';
    const nodes = [...surface.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
  const assistants = readConversationMessages(DB_PATH).filter((m) => m?.role === 'assistant');
  const newAssistants = assistants.slice(before);
  const lastNew = newAssistants[newAssistants.length - 1] ?? null;
  const answer = String(lastNew?.content ?? domAnswer ?? '');
  const meta = (() => {
    let value = lastNew?.metadata ?? null;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch { value = null; }
    }
    return value ?? {};
  })();
  const record = {
    text,
    consents,
    elapsedMs: Date.now() - started,
    answer,
    domAnswer,
    provider: meta.provider ?? null,
    model: meta.model ?? null,
    reportedModel: meta.reportedModel ?? null,
    route: meta.route ?? null,
    appliedWrites: Array.isArray(meta.appliedWrites) ? meta.appliedWrites : [],
  };
  report.turns.push(record);
  console.log(
    `${TAG} turn ${report.turns.length}: ${record.elapsedMs} ms - ${consents.length} consent - ${record.provider ?? '?'}/${record.model ?? '?'}`
  );
  return record;
}

function tasksOf(driver, projectId) {
  return invoke(driver, 'task_list', { projectId }).then((r) => r || []);
}

function workflowState(driver) {
  return invoke(driver, 'app_state_get', { key: `assistant_focus_v1:${MAIN}` }).then((raw) => {
    if (!raw) return null;
    try { return JSON.parse(raw)?.workflow ?? null; } catch { return null; }
  });
}

function newestSet(workflow) {
  const sets = Array.isArray(workflow?.proposalSets) ? workflow.proposalSets : [];
  return sets.length ? sets[0] : null;
}

async function performanceRows(driver) {
  return (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) || [];
}

async function startSession(label) {
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: ROOT, WEBVIEW2_USER_DATA_FOLDER: PROFILE },
    label,
    mountTimeoutMs: 120000,
    sessionTimeoutMs: 180000,
  });
  await session.driver.manage().setTimeouts({ script: 600000, pageLoad: 120000, implicit: 0 });
  return session;
}

async function main() {
  preflight();
  report.productionBefore = collectProductionSnapshot();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  prepareFixture();

  let session = null;
  try {
    session = await startSession('structured-live-1');
    let driver = session.driver;
    await waitForMount(driver);
    await applyUiRoute(driver);
    await openAtlas(driver);
    await navigateToProject(driver, report.project);

    const settings = await invoke(driver, 'settings_get').catch(() => null);
    check(
      'route-is-the-configured-deepseek-direct',
      settings?.aiProvider === ROUTE.aiProvider &&
        settings?.cloudProvider === ROUTE.cloudProvider &&
        settings?.deepseekModel === ROUTE.model,
      `${settings?.aiProvider}/${settings?.cloudProvider}/${settings?.deepseekModel}`
    );
    check(
      'configured-credential-decrypted-in-place',
      typeof settings?.deepseekApiKey === 'string' &&
        settings.deepseekApiKey.length > 0 &&
        !settings.deepseekApiKey.startsWith('__DECRYPTION_FAILED__:') &&
        !settings.deepseekApiKey.startsWith('__ENCRYPTION_FAILED__:'),
      'value never read'
    );

    // ── A. ONE real plan request ────────────────────────────────────────────
    const beforeTasks = await tasksOf(driver, report.project.id);
    const planTurn = await sendTurn(
      driver,
      'Review the requirements in this project\'s documents and prepare a project task plan with a small number of tasks (about 3). Show me the plan first and do not create anything.',
      { timeoutMs: 600000, decision: 'request' }
    );
    const afterPlan = await tasksOf(driver, report.project.id);
    check(
      'plan-created-zero-canonical-tasks',
      afterPlan.length === beforeTasks.length,
      `${beforeTasks.length} -> ${afterPlan.length}`
    );
    check(
      'plan-first-turn-was-not-silent',
      planTurn.answer.trim().length > 0,
      planTurn.answer.slice(0, 200)
    );
    const planSet = newestSet(await workflowState(driver));
    const firstTurnProposed = planSet?.kind === 'task' && (planSet?.items || []).length > 0;
    check(
      'first-turn-produced-a-reviewable-plan',
      firstTurnProposed,
      firstTurnProposed ? `${planSet.items.length} item(s)` : 'NO PROPOSAL SET ON THE FIRST TURN'
    );
    const ownerProvenances = (planSet?.items || []).map((i) =>
      String(i.payload?.ownerProvenance ?? '')
    );
    check(
      'plan-owner-provenance-is-app-authored',
      ownerProvenances.every((p) => ['explicit', 'suggested', 'unassigned'].includes(p)),
      JSON.stringify(ownerProvenances)
    );
    const namedOwners = (planSet?.items || []).filter((i) =>
      String(i.payload?.assignee ?? '').trim()
    );
    check(
      'plan-owner-labels-are-truthful',
      namedOwners.length === 0 || /\((?:suggested|from your request)/.test(planTurn.answer),
      planTurn.answer.slice(0, 400)
    );
    report.firstTurn = {
      proposed: firstTurnProposed,
      items: (planSet?.items || []).map((i) => ({
        title: i.title,
        assignee: i.payload?.assignee ?? null,
        ownerProvenance: i.payload?.ownerProvenance ?? null,
        dueDate: i.payload?.dueDate ?? null,
        dependsOnItemIds: i.payload?.dependsOnItemIds ?? null,
      })),
      answer: planTurn.answer.slice(0, 1200),
      domAnswer: planTurn.domAnswer.slice(0, 1600),
      provider: planTurn.provider,
      model: planTurn.model,
      reportedModel: planTurn.reportedModel,
    };

    if (firstTurnProposed) {
      // ── B. ONE approval ───────────────────────────────────────────────────
      const approve = await sendTurn(driver, 'Create them.', { timeoutMs: 180000, decision: 'request' });
      const afterApprove = await tasksOf(driver, report.project.id);
      check(
        'approval-created-the-reviewed-tasks',
        afterApprove.length === beforeTasks.length + planSet.items.length,
        `${beforeTasks.length} -> ${afterApprove.length}`
      );
      check(
        'approval-confirmation-is-explicit',
        /Created \d+ task/i.test(approve.domAnswer),
        approve.domAnswer.slice(0, 200)
      );
      const createdTitles = new Set(afterApprove.map((t) => t.title));
      const allReviewedPresent = planSet.items.every((i) => createdTitles.has(i.title));
      check('all-reviewed-titles-exist-in-the-register', allReviewedPresent, `${createdTitles.size} title(s)`);
      // The app never invents or promotes an owner: whatever was reviewed is
      // what the register carries, verbatim. A model-suggested name that the
      // user approved is stored; an unassigned review stays unassigned.
      const ownerChecks = planSet.items
        .filter((i) => String(i.payload?.assignee ?? '').trim())
        .map((i) => {
          const row = afterApprove.find((t) => t.title === i.title);
          return { expected: String(i.payload.assignee), actual: String(row?.assignee ?? '') };
        });
      check(
        'approval-persisted-the-reviewed-owners-verbatim',
        ownerChecks.every((c) => c.expected === c.actual),
        JSON.stringify(ownerChecks)
      );
      const depsRequested = planSet.items.filter(
        (i) => Array.isArray(i.payload?.dependsOnItemIds) && i.payload.dependsOnItemIds.length > 0
      );
      if (depsRequested.length > 0) {
        const idByTitle = new Map(afterApprove.map((t) => [t.title, t.id]));
        const dependencyOk = depsRequested.every((item) => {
          const row = afterApprove.find((t) => t.title === item.title);
          const expected = (item.payload.dependsOnItemIds || [])
            .map((id) => planSet.items.find((x) => x.itemId === id)?.title)
            .map((title) => idByTitle.get(title))
            .filter(Boolean);
          return !!row && expected.every((dep) => Array.isArray(row.dependencies) && row.dependencies.includes(dep));
        });
        check('source-backed-dependency-persisted', dependencyOk, JSON.stringify(depsRequested.map((i) => i.title)));
      } else {
        // CORRECT behaviour for THIS source: requirements.md states no
        // dependency. Inventing one from numbering or engineering practice is
        // exactly what the mission forbids. The explicit-dependency turn below
        // proves the proposal -> approval -> persisted edge instead.
        check(
          'first-plan-invented-no-dependency',
          true,
          'the requirements state no dependency; the plan proposed none (not fabricated)'
        );
      }
      const replay = await sendTurn(driver, 'Create them.', { timeoutMs: 180000 });
      check(
        'replay-created-nothing',
        (await tasksOf(driver, report.project.id)).length === afterApprove.length,
        replay.domAnswer.slice(0, 180)
      );
      report.approval = { answer: approve.answer.slice(0, 1000), taskCount: afterApprove.length };

      // If the first plan carried no dependency, ask for ONE explicit
      // dependency so the live run actually exercises proposal -> apply ->
      // persisted `dependencies`. The native fixture already proves the app
      // capability; this records whether the provider emits it.
      const firstHadDependency = depsRequested.length > 0;
      if (!firstHadDependency) {
        const dependencyTurn = await sendTurn(
          driver,
          'Prepare a two-task plan from the programme in the requirements. Item 1: obtain planning approval. ' +
            'Item 2: issue the tender documents. Item 2 MUST set dependsOn to [1], because the tender cannot be ' +
            'issued before approval. Show me the plan first; do not create anything.',
          { timeoutMs: 600000, decision: 'request' }
        );
        const dependencySet = newestSet(await workflowState(driver));
        const dependencyItems = dependencySet?.items || [];
        const dependencyBound = dependencyItems.some(
          (i) => Array.isArray(i.payload?.dependsOnItemIds) && i.payload.dependsOnItemIds.length > 0
        );
        check(
          'second-plan-proposed-an-explicit-dependency',
          dependencySet?.kind === 'task' && dependencyItems.length >= 2 && dependencyBound,
          dependencyBound
            ? JSON.stringify(dependencyItems.map((i) => i.payload?.dependsOnItemIds ?? null))
            : dependencyTurn.answer.slice(0, 260)
        );
        report.dependencyTurn = {
          proposed: dependencyBound,
          items: dependencyItems.map((i) => ({
            title: i.title,
            dependsOnItemIds: i.payload?.dependsOnItemIds ?? null,
          })),
          answer: dependencyTurn.answer.slice(0, 1200),
        };
        if (dependencyBound) {
          const beforeDependencyApply = (await tasksOf(driver, report.project.id)).length;
          await sendTurn(driver, 'Create them.', { timeoutMs: 180000, decision: 'request' });
          const afterDependencyApply = await tasksOf(driver, report.project.id);
          const dependentExpectations = dependencyItems
            .filter((i) => Array.isArray(i.payload?.dependsOnItemIds) && i.payload.dependsOnItemIds.length > 0)
            .map((i) => {
              const target = dependencyItems.find((x) => x.itemId === i.payload.dependsOnItemIds[0]);
              const row = afterDependencyApply.find((t) => t.title === i.title);
              const dep = afterDependencyApply.find((t) => t.title === target?.title);
              return { row, dep };
            });
          check(
            'live-dependency-persisted',
            afterDependencyApply.length === beforeDependencyApply + dependencyItems.length &&
              dependentExpectations.every(
                ({ row, dep }) =>
                  row && dep && Array.isArray(row.dependencies) && row.dependencies.includes(dep.id)
              ),
            JSON.stringify(
              dependentExpectations.map(({ row, dep }) => ({ row: row?.title, deps: row?.dependencies, expected: dep?.id }))
            )
          );
        }
      }
    }

    // ── C. Restart + fresh-conversation source grounding ──────────────────
    await session.stop();
    session = null;
    await sleep(1200);
    session = await startSession('structured-live-2');
    driver = session.driver;
    await waitForMount(driver);
    await applyUiRoute(driver);
    await openAtlas(driver);
    await invoke(driver, 'conversation_delete', { id: `${MAIN}::${report.project.id}` }).catch(() => undefined);
    await driver.navigate().refresh();
    await waitForMount(driver);
    await applyUiRoute(driver);
    await openAtlas(driver);
    await navigateToProject(driver, report.project);

    const tasksBeforeGrounding = (await tasksOf(driver, report.project.id)).length;
    const grounding = await sendTurn(
      driver,
      "Which source documents support the tender issue date and the quay edge wave-load requirement? Cite the document name.",
      { timeoutMs: 600000, decision: 'request' }
    );
    const docName = report.seeded.documentName;
    check(
      'fresh-conversation-names-the-retrieved-document',
      grounding.answer.includes(docName) || grounding.domAnswer.includes(docName),
      `${docName} :: ${grounding.answer.slice(0, 260)}`
    );
    check(
      'fresh-conversation-created-nothing',
      (await tasksOf(driver, report.project.id)).length === tasksBeforeGrounding,
      `${tasksBeforeGrounding} -> ${(await tasksOf(driver, report.project.id)).length}`
    );
    report.grounding = {
      answer: grounding.answer.slice(0, 1600),
      consents: grounding.consents.length,
      elapsedMs: grounding.elapsedMs,
      provider: grounding.provider,
      model: grounding.model,
      reportedModel: grounding.reportedModel,
    };

    // ── D. Consent denial sends nothing ────────────────────────────────────
    const beforeDenial = (await tasksOf(driver, report.project.id)).length;
    const denial = await sendTurn(
      driver,
      'Create a task called "Denied consent probe" in this project.',
      { timeoutMs: 120000, decision: 'deny' }
    );
    check(
      'denied-consent-created-nothing',
      (await tasksOf(driver, report.project.id)).length === beforeDenial,
      denial.domAnswer.slice(0, 180)
    );

    const rows = await performanceRows(driver);
    const cloudRows = rows.filter((r) => String(r.provider ?? '').includes('deepseek'));
    // The ledger stores TOTAL tokens + INPUT tokens; output is their difference.
    // (There is no completion-token column; assuming one silently reported 0.)
    const inputTokens = cloudRows.reduce((n, r) => n + Number(r.prompt_tokens ?? 0), 0);
    const totalTokens = cloudRows.reduce((n, r) => n + Number(r.tokens_used ?? 0), 0);
    report.ledger = {
      rows: cloudRows.length,
      inputTokens,
      outputTokens: Math.max(0, totalTokens - inputTokens),
      totalTokens,
      costUsd: cloudRows.reduce((n, r) => n + Number(r.cost_usd ?? 0), 0),
      models: Array.from(new Set(cloudRows.map((r) => r.model_name))),
    };
    console.log(`${TAG} ledger: ${JSON.stringify(report.ledger)}`);
  } catch (error) {
    report.error = String(error?.stack || error);
    console.error(`${TAG} harness error: ${report.error}`);
    check('harness-completed', false, String(error?.message || error).split('\n')[0]);
  } finally {
    try { if (session) await session.stop(); } catch { /* noop */ }
    report.productionAfter = collectProductionSnapshot();
    const cmp = compareProductionSnapshot(report.productionBefore, report.productionAfter);
    report.production = { dataChanged: cmp.dataChanged, localChanged: cmp.localChanged };
    check(
      'production-data-untouched',
      !cmp.dataChanged,
      JSON.stringify({ before: cmp.before?.data, after: cmp.after?.data })
    );
    check('production-profile-untouched', !cmp.localChanged, 'WebView2 profile digest');
    report.finishedAt = new Date().toISOString();
    report.checksTotal = report.checks.length;
    report.checksFailed = report.checks.filter((c) => !c.ok).length;
    report.verdict =
      report.checksFailed === 0 ? 'STRUCTURED LIVE ACCEPTED' : 'STRUCTURED LIVE PARTIAL / NEEDS CORRECTION';
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    console.log(`${TAG} ${report.checksTotal} check(s), ${report.checksFailed} failure(s)`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    if (process.env.GNN_KEEP_LIVE_ROOT !== '1' && !report.error) {
      try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
    } else {
      console.log(`${TAG} kept isolated root: ${ROOT}`);
    }
    process.exitCode = report.checksFailed === 0 ? 0 : 1;
  }
}

main();
