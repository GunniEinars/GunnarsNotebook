/**
 * ONE ATLAS - focused LIVE acceptance of grounded task-owner provenance
 * (2026-11-07).
 *
 * Four bounded cases on the configured real route (DeepSeek Direct /
 * deepseek-flash), in an isolated synthetic data root, against the existing
 * unbundled build:
 *
 *   1. explicit task-specific owners (two tasks, two owners) -> review -> one
 *      approval -> the reviewed assignees persist verbatim;
 *   2. ownership pasted inside a forwarded email -> NOT explicit;
 *   3. no owner supplied -> unassigned, never invented;
 *   4. ambiguous synthetic contacts -> the EXISTING ambiguity rule blocks the
 *      item, while duplicate identical contact records do not.
 *
 * It reuses the isolated fixture produced by the native batch harness (project
 * + notebook + requirements document) and copies it to a disposable root. The
 * production settings row is read from a COPY, read-only, only to copy the
 * already-encrypted DeepSeek credential as CIPHERTEXT. The credential and the
 * encryption salt are never printed, logged or hashed.
 *
 * Run (spends real provider calls; never CI):
 *   node .e2e-tauri/one-atlas-owner-provenance-live.mjs
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar } from './lib/cloud-consent.mjs';
import { readConversationMessages } from './lib/atlas-db.mjs';
import {
  collectProductionSnapshot,
  compareProductionSnapshot,
} from './lib/prod-protection.mjs';

const { By, Key, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[owner-live]';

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
  '2026-11-07-grounded-owner-live'
);
const RUN_STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const REPORT_PATH = join(EVIDENCE_DIR, `owner-live-${RUN_STAMP}.json`);

const ROUTE = Object.freeze({
  aiProvider: 'openrouter',
  cloudProvider: 'deepseek',
  model: 'deepseek-flash',
  endpoint: 'https://api.deepseek.com',
});

const ROOT = join(os.tmpdir(), `gn_owner_live_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const FOCUS_KEY = 'assistant_focus_v1:default-main-chat';
const MAIN = 'default-main-chat';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = {
  kind: 'one-atlas-owner-provenance-live',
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
  cases: {},
  turns: [],
  checks: [],
  ledger: null,
  verdict: 'NOT RUN',
};

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '').slice(0, 900) });
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 240)}` : ''}`);
  return Boolean(ok);
}

function preflight() {
  const fixture = JSON.parse(readFileSync(FIXTURE_REPORT, 'utf8'));
  const fixtureDb = join(fixture.dataRoot, 'database', 'gunnars.db');
  const missing = [APP_EXE, TAURI_DRIVER, MSEDGEDRIVER, PROD_DB, PROD_SALT, FIXTURE_REPORT, fixtureDb].filter(
    (p) => !existsSync(p)
  );
  if (missing.length) {
    console.error(`${TAG} refused - missing:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  return fixture;
}

async function invoke(driver, cmd, args) {
  return driver
    .executeAsyncScript(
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
    )
    .then((r) => {
      if (r && r.__e2e_error) throw new Error(r.__e2e_error);
      if (r && r.error) throw new Error(r.error);
      return r ? r.ok : undefined;
    });
}

function prepareFixture(fixture) {
  report.fixtureRoot = fixture.dataRoot;
  const srcDb = join(fixture.dataRoot, 'database', 'gunnars.db');
  if (!existsSync(srcDb)) throw new Error(`the fixture database is missing: ${srcDb}`);
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(PROFILE, { recursive: true });
  copyFileSync(srcDb, DB_PATH);
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(`${srcDb}${suffix}`)) copyFileSync(`${srcDb}${suffix}`, `${DB_PATH}${suffix}`);
  }

  copyFileSync(PROD_SALT, join(ROOT, '.encryption_salt'));

  const prodReadDir = join(ROOT, 'prod-read');
  mkdirSync(prodReadDir, { recursive: true });
  copyFileSync(PROD_DB, join(prodReadDir, 'gunnars.db'));
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(`${PROD_DB}${suffix}`)) {
      copyFileSync(`${PROD_DB}${suffix}`, join(prodReadDir, `gunnars.db${suffix}`));
    }
  }
  const prod = new DatabaseSync(join(prodReadDir, 'gunnars.db'), { readOnly: true });
  let row;
  try {
    row = prod
      .prepare('SELECT deepseek_api_key FROM settings WHERE id=1')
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
    const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id=?').get(project.id);
    report.seeded = { taskCountBefore: tasks?.n ?? 0 };
  } finally {
    db.close();
  }
  console.log(`${TAG} fixture copied to ${ROOT} (project "${report.project.name}")`);
}

/** Add synthetic ambiguity + duplicate contact rows while the app is stopped. */
function seedContactCases() {
  const db = new DatabaseSync(DB_PATH);
  try {
    try { db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); } catch { /* best effort */ }
    const now = Date.now();
    const insert = db.prepare(
      `INSERT INTO project_contacts
         (id, name, company, email, phone, role, notes, projects, source, created_at, updated_at, is_internal)
       VALUES (?, ?, ?, ?, '', '', '', ?, 'manual', ?, ?, 0)`
    );
    const projects = JSON.stringify([report.project.id]);
    // Two DISTINCT names that both match "Jón Jónsson" -> ambiguous.
    insert.run(randomUUID(), 'Jón Jónsson eldri', 'Harbour Gate', 'jon.eldri@example.test', projects, now, now);
    // Two IDENTICAL records for one identity -> must NOT be treated as two people.
    insert.run(randomUUID(), 'Anna Jónsdóttir', 'Harbour Gate', 'anna.duplicate@example.test', projects, now, now);
    const count = db.prepare('SELECT COUNT(*) AS n FROM project_contacts').get();
    report.seeded.contactCountAfterSeed = count?.n ?? 0;
  } finally {
    db.close();
  }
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

async function resetConversation(driver) {
  await invoke(driver, 'app_state_set', { key: FOCUS_KEY, value: '{}' }).catch(() => undefined);
  await invoke(driver, 'conversation_delete', { id: MAIN }).catch(() => undefined);
  await invoke(driver, 'conversation_delete', { id: `${MAIN}::${report.project.id}` }).catch(() => undefined);
  await driver.navigate().refresh();
  await waitForMount(driver);
  await applyUiRoute(driver);
  await openAtlas(driver);
  await navigateToProject(driver, report.project);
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
  check('consent-bound-to-the-configured-route', expected, `${found.meta.provider}/${found.meta.model}`);
  return { ...found.meta, decision: effective };
}

async function setChatText(driver, ta, text) {
  if (!text.includes('\n')) {
    await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
    await ta.sendKeys(Key.DELETE);
    await ta.sendKeys(text);
    return;
  }
  // A textarea treats a raw newline in sendKeys as a submission. Set the value
  // through React's own native setter and dispatch the input event instead, so
  // a multi-line instruction reaches the app whole.
  await driver.executeScript(
    `const el = arguments[0];
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(el, arguments[1]);
     el.dispatchEvent(new Event('input', { bubbles: true }));`,
    ta,
    text
  );
  await sleep(250);
  const current = String((await ta.getAttribute('value')) ?? '');
  if (current !== text) {
    await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
    await ta.sendKeys(Key.DELETE);
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (i > 0) await ta.sendKeys(Key.chord(Key.SHIFT, Key.ENTER));
      if (lines[i]) await ta.sendKeys(lines[i]);
    }
  }
}

async function submitChat(driver, ta, multiLine) {
  if (!multiLine) {
    try {
      await ta.sendKeys(Key.ENTER);
      return;
    } catch { /* fall back to the send control */ }
  }
  const send = await driver.wait(
    until.elementLocated(By.css('[data-testid="atlas-send-stop"]')),
    10000,
    'send control missing'
  );
  await driver.executeScript('arguments[0].click()', send);
}

async function sendTurn(driver, text, { timeoutMs = 600000, decision = 'request' } = {}) {
  const started = Date.now();
  // Re-open the Atlas surface before every turn: a page refresh or navigation
  // can leave the panel collapsed, which makes the textarea present but not
  // interactable.
  await openAtlas(driver);
  const before = readAssistantCount();
  const ta = await driver.wait(
    until.elementLocated(By.css('[data-testid="atlas-chat-surface"] textarea')),
    25000,
    'chat input missing'
  );
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, 20000, 'chat input disabled');
  await driver.executeScript(
    'arguments[0].scrollIntoView({ block: "center" }); arguments[0].focus(); arguments[0].click();',
    ta
  );
  await sleep(150);
  const multiLine = text.includes('\n');
  await setChatText(driver, ta, text);
  await submitChat(driver, ta, multiLine);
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
    assistantMessages: newAssistants.map((m) => String(m?.content ?? '')),
    provider: meta.provider ?? null,
    model: meta.model ?? null,
    reportedModel: meta.reportedModel ?? null,
    route: meta.route ?? null,
    appliedWrites: Array.isArray(meta.appliedWrites) ? meta.appliedWrites : [],
  };
  report.turns.push(record);
  console.log(
    `${TAG} turn: ${record.elapsedMs} ms - ${consents.length} consent - ${record.provider ?? '?'}/${record.model ?? '?'}`
  );
  return record;
}

function tasksOf(driver, projectId) {
  return invoke(driver, 'task_list', { projectId }).then((r) => r || []);
}

function workflowState(driver) {
  return invoke(driver, 'app_state_get', { key: FOCUS_KEY }).then((raw) => {
    if (!raw) return null;
    try { return JSON.parse(raw)?.workflow ?? null; } catch { return null; }
  });
}

function newestSet(workflow) {
  const sets = Array.isArray(workflow?.proposalSets) ? workflow.proposalSets : [];
  return sets.length ? sets[0] : null;
}

function planView(set) {
  return (set?.items || []).map((i) => ({
    itemId: i.itemId,
    title: i.title,
    assignee: i.payload?.assignee ?? null,
    ownerProvenance: i.payload?.ownerProvenance ?? null,
    ownerNote: i.payload?.ownerNote ?? null,
    ownerRequired: i.payload?.ownerRequired ?? null,
    state: i.state ?? null,
  }));
}

async function performanceRows(driver) {
  return (await invoke(driver, 'ai_performance_list', { hoursBack: 2 }).catch(() => [])) || [];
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

async function case1ExplicitOwners(driver) {
  const c = { name: 'case1-explicit-task-specific-owners' };
  const before = await tasksOf(driver, report.project.id);
  const turn = await sendTurn(
    driver,
    'Prepare a project task plan with EXACTLY these two tasks. Do not rename them and do not ' +
      'create anything until I approve the plan.\n\n' +
      '- Steypa — assignee Anna Jónsdóttir\n' +
      '- Málun — assignee Jón Jónsson',
    { timeoutMs: 600000 }
  );
  const allText = (turn.assistantMessages || [turn.answer]).join('\n');
  const after = await tasksOf(driver, report.project.id);
  c.plan = { proposed: [], answer: turn.answer.slice(0, 2000), allText: allText.slice(0, 2400) };
  const set = newestSet(await workflowState(driver));
  const items = planView(set);
  c.plan.proposed = items;
  c.plan.itemCount = items.length;
  check('case1-plan-proposed-two-items', set?.kind === 'task' && items.length === 2, `${items.length} item(s)`);
  check(
    'case1-zero-writes-before-approval',
    after.length === before.length,
    `${before.length} -> ${after.length}`
  );

  const anna = items.find((i) => String(i.assignee ?? '') === 'Anna Jónsdóttir');
  const jon = items.find((i) => String(i.assignee ?? '') === 'Jón Jónsson');
  c.plan.mapped = {
    anna: anna ? { title: anna.title, provenance: anna.ownerProvenance } : null,
    jon: jon ? { title: jon.title, provenance: jon.ownerProvenance } : null,
  };
  check(
    'case1-owners-on-the-correct-tasks',
    Boolean(anna && jon && anna.itemId !== jon.itemId && /steyp/i.test(anna.title) && /m[áa]l/i.test(jon.title)),
    `Anna on "${anna?.title ?? '—'}" / Jón on "${jon?.title ?? '—'}"`
  );
  check(
    'case1-both-owners-are-explicit',
    anna?.ownerProvenance === 'explicit' && jon?.ownerProvenance === 'explicit',
    `${anna?.ownerProvenance ?? '—'} / ${jon?.ownerProvenance ?? '—'}`
  );
  check(
    'case1-plan-text-says-from-your-request',
    /owner Anna Jónsdóttir \(from your request\)/.test(allText) &&
      /owner Jón Jónsson \(from your request\)/.test(allText),
    allText.slice(0, 500)
  );

  if (items.length === 2) {
    const approve = await sendTurn(driver, 'Create them.', { timeoutMs: 240000 });
    const afterApprove = await tasksOf(driver, report.project.id);
    c.approval = {
      answer: approve.answer.slice(0, 1200),
      created: afterApprove.length - before.length,
    };
    check(
      'case1-one-approval-created-the-reviewed-tasks',
      afterApprove.length === before.length + 2,
      `${before.length} -> ${afterApprove.length}`
    );
    const persisted = items.map((i) => {
      const row = afterApprove.find((t) => t.title === i.title);
      return { title: i.title, reviewed: i.assignee, persisted: row?.assignee ?? null };
    });
    c.approval.persisted = persisted;
    check(
      'case1-reviewed-and-persisted-assignees-are-identical',
      persisted.every((p) => String(p.reviewed ?? '') === String(p.persisted ?? '')),
      JSON.stringify(persisted)
    );
    const replay = await sendTurn(driver, 'Create them.', { timeoutMs: 240000 });
    c.approval.replayAnswer = replay.answer.slice(0, 600);
    check(
      'case1-repeated-approval-is-idempotent',
      (await tasksOf(driver, report.project.id)).length === afterApprove.length,
      replay.domAnswer.slice(0, 200)
    );
  }
  report.cases.case1 = c;
}

async function case2PastedOwnership(driver) {
  const c = { name: 'case2-pasted-document-ownership' };
  const before = await tasksOf(driver, report.project.id);
  const turn = await sendTurn(
    driver,
    'Prepare a project task plan from the forwarded email below. Do not create anything until I approve.\n\n' +
      'Frá: Byggingarstjóri\n' +
      'Efni: Vinnuskrá fyrir steypu\n\n' +
      'Ábyrgð: Anna Jónsdóttir\n' +
      'Verk: Steyptu burðarvegg eftir mótum.',
    { timeoutMs: 600000 }
  );
  const allText = (turn.assistantMessages || [turn.answer]).join('\n');
  const after = await tasksOf(driver, report.project.id);
  const set = newestSet(await workflowState(driver));
  const items = planView(set);
  c.plan = { proposed: items, answer: turn.answer.slice(0, 2000), allText: allText.slice(0, 2400), itemCount: items.length };
  c.claimCorrection = /No change was applied|⚠️ \*\*Correction:\*\*/u.test(allText);
  check('case2-plan-produced', set?.kind === 'task' && items.length > 0, `${items.length} item(s)`);
  check('case2-zero-writes', after.length === before.length, `${before.length} -> ${after.length}`);
  check(
    'case2-a-false-model-completion-claim-was-corrected',
    !c.claimCorrection || /register is untouched|Nothing was changed/i.test(allText),
    c.claimCorrection ? 'the model made a completion claim and the app corrected it' : 'no completion claim'
  );
  const explicit = items.filter((i) => i.ownerProvenance === 'explicit');
  c.plan.explicitCount = explicit.length;
  check(
    'case2-pasted-owner-is-never-explicit',
    explicit.length === 0,
    JSON.stringify(items.map((i) => ({ a: i.assignee, p: i.ownerProvenance })))
  );
  check(
    'case2-no-false-user-request-claim',
    !/from your request/i.test(allText),
    allText.slice(0, 500)
  );
  const named = items.filter((i) => String(i.assignee ?? '').trim());
  if (named.length > 0) {
    check(
      'case2-model-suggested-owner-is-labelled-suggested',
      named.every((i) => i.ownerProvenance === 'suggested') &&
        named.every((i) => /\(suggested/i.test(allText)),
      JSON.stringify(named.map((i) => ({ a: i.assignee, p: i.ownerProvenance })))
    );
  } else {
    check(
      'case2-model-proposed-no-owner-and-app-invented-none',
      items.every((i) => i.ownerProvenance === 'unassigned'),
      JSON.stringify(items.map((i) => i.ownerProvenance))
    );
  }
  report.cases.case2 = c;
}

async function case3NoOwner(driver) {
  const c = { name: 'case3-no-owner-supplied' };
  const before = await tasksOf(driver, report.project.id);
  const turn = await sendTurn(
    driver,
    'Prepare a project task plan with two tasks: Girðing and Ljós. Use only the information I have ' +
      'given here and do not assign owners. Do not create anything until I approve.',
    { timeoutMs: 600000 }
  );
  const after = await tasksOf(driver, report.project.id);
  const set = newestSet(await workflowState(driver));
  const items = planView(set);
  c.plan = { proposed: items, answer: turn.answer.slice(0, 2000), itemCount: items.length };
  check('case3-plan-produced', set?.kind === 'task' && items.length === 2, `${items.length} item(s)`);
  check('case3-zero-writes', after.length === before.length, `${before.length} -> ${after.length}`);

  const named = items.filter((i) => String(i.assignee ?? '').trim());
  c.plan.namedCount = named.length;
  if (named.length === 0) {
    check(
      'case3-missing-owners-are-unassigned',
      items.length > 0 && items.every((i) => i.ownerProvenance === 'unassigned'),
      JSON.stringify(items.map((i) => i.ownerProvenance))
    );
    check(
      'case3-plan-says-owner-not-specified',
      /owner not specified/i.test(turn.answer),
      turn.answer.slice(0, 400)
    );
  } else {
    // The model added an owner nobody asked for. That is a MODEL deviation, and
    // the app must still label it truthfully (suggested), never as the user's.
    check(
      'case3-model-left-owners-unset',
      false,
      JSON.stringify(named.map((i) => ({ title: i.title, assignee: i.assignee, provenance: i.ownerProvenance })))
    );
    check(
      'case3-unrequested-owner-is-never-explicit',
      named.every((i) => i.ownerProvenance === 'suggested'),
      JSON.stringify(named.map((i) => i.ownerProvenance))
    );
    check(
      'case3-no-false-user-request-claim',
      !/from your request/i.test(turn.answer),
      turn.answer.slice(0, 400)
    );
  }
  report.cases.case3 = c;
}

async function case4AmbiguousContacts(driver) {
  const c = { name: 'case4-ambiguous-contacts' };

  // 4a - two DISTINCT names both match "Jón Jónsson".
  {
    const before = await tasksOf(driver, report.project.id);
    const turn = await sendTurn(
      driver,
      "Prepare a project task plan with one task: 'Burðarveggur' — assignee Jón Jónsson. " +
        'Do not create anything until I approve the plan.',
      { timeoutMs: 600000 }
    );
    const set = newestSet(await workflowState(driver));
    const items = planView(set);
    const item = items[0];
    const allText = (turn.assistantMessages || [turn.answer]).join('\n');
    c.ambiguous = {
      plan: items,
      answer: turn.answer.slice(0, 2000),
      allText: allText.slice(0, 2400),
      before: before.length,
    };
    check(
      'case4-ambiguous-owner-is-exposed-in-the-review',
      item?.ownerProvenance === 'suggested' &&
        /more than one contact/i.test(String(item?.ownerNote ?? '')) &&
        /more than one contact/i.test(allText),
      `${item?.assignee ?? '—'} / ${item?.ownerProvenance ?? '—'} / ${item?.ownerNote ?? '—'}`
    );
    const approve = await sendTurn(driver, 'Create them.', { timeoutMs: 240000 });
    const after = await tasksOf(driver, report.project.id);
    c.ambiguous.approveAnswer = approve.answer.slice(0, 1200);
    c.ambiguous.after = after.length;
    check(
      'case4-ambiguous-owner-is-not-silently-accepted',
      after.length === before.length,
      `${before.length} -> ${after.length} :: ${approve.answer.slice(0, 200)}`
    );
  }

  // 4b - two IDENTICAL records for one identity must not read as two people.
  {
    await resetConversation(driver);
    const before = await tasksOf(driver, report.project.id);
    const turn = await sendTurn(
      driver,
      "Prepare a project task plan with one task: 'Steypt veggur' — assignee Anna Jónsdóttir. " +
        'Do not create anything until I approve the plan.',
      { timeoutMs: 600000 }
    );
    const set = newestSet(await workflowState(driver));
    const items = planView(set);
    const item = items[0];
    c.duplicate = { plan: items, answer: turn.answer.slice(0, 2000), before: before.length };
    check(
      'case4-duplicate-records-are-not-a-false-ambiguity',
      item?.ownerProvenance !== 'unassigned' &&
        !/more than one contact/i.test(turn.answer) &&
        !/OWNER_AMBIGUOUS|matches more than one contact/i.test(turn.answer),
      `${item?.assignee ?? '—'} / ${item?.ownerProvenance ?? '—'}`
    );
    if (items.length > 0) {
      const approve = await sendTurn(driver, 'Create them.', { timeoutMs: 240000 });
      const after = await tasksOf(driver, report.project.id);
      c.duplicate.approveAnswer = approve.answer.slice(0, 1200);
      check(
        'case4-duplicate-named-owner-applies-once',
        after.length === before.length + 1,
        `${before.length} -> ${after.length} :: ${approve.answer.slice(0, 200)}`
      );
      const row = after.find((t) => t.title === item?.title);
      check(
        'case4-duplicate-named-owner-persists-reviewed-value',
        String(row?.assignee ?? '') === String(item?.assignee ?? ''),
        `${row?.assignee ?? '—'}`
      );
    }
  }
  report.cases.case4 = c;
}

async function main() {
  const fixture = preflight();
  const wanted = new Set(
    String(process.env.GNN_OWNER_CASES || 'case1,case2,case3,case4')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
  );
  report.casesRun = [...wanted];
  report.productionBefore = collectProductionSnapshot();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  prepareFixture(fixture);

  let session = null;
  try {
    session = await startSession('owner-live-1');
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

    if (wanted.has('case1')) await case1ExplicitOwners(driver);
    if (wanted.has('case2')) {
      await resetConversation(driver);
      await case2PastedOwnership(driver);
    }
    if (wanted.has('case3')) {
      await resetConversation(driver);
      await case3NoOwner(driver);
    }

    if (wanted.has('case4')) {
      // Restart with the ambiguity / duplicate contact rows in place.
      await session.stop();
      session = null;
      await sleep(1200);
      seedContactCases();
      session = await startSession('owner-live-2');
      driver = session.driver;
      await waitForMount(driver);
      await applyUiRoute(driver);
      await openAtlas(driver);
      await navigateToProject(driver, report.project);
      await case4AmbiguousContacts(driver);
    }

    const rows = await performanceRows(driver);
    const cloudRows = rows.filter((r) => String(r.provider ?? '').includes('deepseek'));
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
    check('production-data-untouched', !cmp.dataChanged, '');
    check('production-profile-untouched', !cmp.localChanged, '');
    report.finishedAt = new Date().toISOString();
    report.checksTotal = report.checks.length;
    report.checksFailed = report.checks.filter((c) => !c.ok).length;
    report.verdict =
      report.checksFailed === 0 ? 'GROUNDED OWNER LIVE ACCEPTED' : 'GROUNDED OWNER LIVE PARTIAL / NEEDS CORRECTION';
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    console.log(`${TAG} ${report.checksTotal} check(s), ${report.checksFailed} failure(s)`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    if (process.env.GNN_KEEP_LIVE_ROOT !== '1') {
      try {
        if (existsSync(ROOT) && ROOT.startsWith(os.tmpdir())) {
          rmSync(ROOT, { recursive: true, force: true });
        }
      } catch { /* noop */ }
    } else {
      console.log(`${TAG} kept isolated root: ${ROOT}`);
    }
    process.exitCode = report.checksFailed === 0 ? 0 : 1;
  }
}

main();
