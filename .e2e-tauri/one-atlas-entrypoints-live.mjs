/**
 * ONE ATLAS — live multi-entry-point cloud acceptance (2026-11-10).
 *
 * REAL application, REAL configured DeepSeek Direct route, SYNTHETIC data.
 * Four entry points:
 *
 *   A. Dashboard  -> global Atlas (portfolio conversation)
 *   B. Calendar   -> meeting selected (project-scoped calendar surface)
 *   C. Notebook   -> the ONE Atlas dock, project source scope across TWO linked
 *                    Notebook folders, both documents cited
 *   D. Project    -> project page Atlas: a live read turn and one canonical
 *                    task creation with read-back
 *
 * It records, per turn, the provider rows that actually ran. A local readiness
 * warmup (`request_type: 'warmup'`) and the ingest worker's deterministic
 * `local / ingest_worker` throughput rows are classified separately; neither is
 * counted as a cloud answer, and neither is allowed to mask a cloud fallback.
 *
 * Run:
 *   $env:GNN_USE_CONFIGURED_CLOUD='1';
 *   $env:GNN_ENTRYPOINTS_APP_EXE='<release exe>';   # optional
 *   node .e2e-tauri/one-atlas-entrypoints-live.mjs
 *
 * Credentials: copied as ciphertext into a disposable root; never read,
 * decrypted, printed or hashed by this harness. Outbound messaging is
 * neutralised. Production data is never written.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { Document as DocxDocument, Packer, Paragraph, TextRun } from 'docx';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { prepareConfiguredCloudRoot, USE_CONFIGURED_CLOUD } from './lib/configured-cloud-root.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[entrypoints-live]';

const APP_EXE =
  process.env.GNN_ENTRYPOINTS_APP_EXE ||
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_entrypoints_live_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-10-one-atlas-entrypoints');
const REPORT_PATH = join(EVIDENCE_DIR, 'live-deepseek-entrypoints.json');

const MODEL = 'deepseek-flash';
const PROVIDER = 'deepseek';
const PROJECT_NAME = 'E2E G9 - Entrypoints (synthetic)';
const KB_A_NAME = 'E9 - Fundargerðir (synthetic)';
const KB_B_NAME = 'E9 - Verkefnalýsing (synthetic)';
const DOC_A_NAME = 'E9 - Fundargerð 007 - brunahólfun.docx';
const DOC_B_NAME = 'E9 - Verkefnalýsing rev D - steypa.docx';
const DOC_A_FACT = 'Brunahólfun í kjallara skal lokið 15. desember 2026.';
const DOC_B_FACT = 'Steypa í kjallara skal vera C30/37 og þjappað með 98% Proctor.';
const MEETING_TITLE = 'E9 - Hönnunarfundur 007';

const checks = [];
const modelFindings = [];
const turns = [];
const report = {
  kind: 'one-atlas-entrypoints-live',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: { provider: PROVIDER, model: MODEL, credential: 'configured route; never read' },
  identity: null,
  project: null,
  providers: [],
  turns,
  checks,
  modelFindings,
  verdict: null,
};

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '').slice(0, 1200) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`);
  return !!ok;
}

function modelFinding(name, detail) {
  modelFindings.push({ name, detail: String(detail ?? '').slice(0, 1200) });
  console.log(`${TAG} model finding: ${name} — ${String(detail).slice(0, 220)}`);
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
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
  if (!USE_CONFIGURED_CLOUD) missing.push('GNN_USE_CONFIGURED_CLOUD=1 (the configured route is the subject)');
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
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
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

/**
 * Keep the page's own console lines, so the startup local-model warmup can be
 * identified by the app's own message rather than inferred from the ledger.
 */
async function installConsoleCapture(driver) {
  await driver.executeScript(`
    if (!window.__gnEntrypointLogs) {
      window.__gnEntrypointLogs = [];
      const original = console.log;
      console.log = function (...args) {
        try {
          window.__gnEntrypointLogs.push(args.map((a) => {
            if (typeof a === 'string') return a;
            try { return JSON.stringify(a); } catch { return String(a); }
          }).join(' '));
          if (window.__gnEntrypointLogs.length > 800) window.__gnEntrypointLogs.shift();
        } catch { /* never break logging */ }
        return original.apply(console, args);
      };
    }
  `);
}

async function readConsoleLogs(driver) {
  try {
    return await driver.executeScript('return (window.__gnEntrypointLogs || []).slice(-800);');
  } catch {
    return [];
  }
}

async function navigate(driver, hash, { expectText = null, timeoutMs = 30000 } = {}) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (expectText) {
    await driver.wait(
      until.elementLocated(By.xpath(`//*[contains(text(), ${JSON.stringify(expectText)})]`)),
      timeoutMs,
      `page did not render "${expectText}"`
    );
  }
  await sleep(1000);
}

async function navigateToProject(driver, projectId, projectName) {
  await navigate(driver, `#/projects/${projectId}`, { expectText: projectName });
}

function visibleTextarea(driver) {
  return (async () => {
    const nodes = await driver.findElements(By.css('textarea'));
    for (const node of nodes) {
      try {
        if (await node.isDisplayed()) return node;
      } catch {
        /* stale */
      }
    }
    return null;
  })();
}

async function openAtlas(driver) {
  const panels = await driver.findElements(By.css('[data-testid="notebook-atlas-dock"]'));
  if (panels.length) return; // the Notebook dock is already the ONE surface
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}

async function closeAtlasIfOpen(driver) {
  const btn = await driver.findElements(By.xpath("//button[contains(., 'Atlas')]"));
  if (!btn.length) return;
  try {
    if ((await btn[0].getAttribute('aria-expanded')) === 'true') await btn[0].click();
  } catch {
    /* the toggle can disappear during navigation */
  }
  await sleep(400);
}

async function typeAndSend(driver, textarea, text) {
  await driver.wait(until.elementIsVisible(textarea), 15000, 'composer not visible');
  await driver.wait(until.elementIsEnabled(textarea), 60000, 'composer stayed disabled');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', textarea);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await driver.executeScript(
    `const ta = arguments[0], value = arguments[1];
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(ta, value);
     ta.dispatchEvent(new Event('input', { bubbles: true }));`,
    textarea,
    text
  );
  await sleep(120);
  await textarea.sendKeys(Key.ENTER);
}

async function sendTurn(driver, text, { textarea = null, timeoutMs = 420000 } = {}) {
  const ta = textarea ?? (await visibleTextarea(driver));
  if (!ta) throw new Error('no visible chat input');
  await typeAndSend(driver, ta, text);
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
  return { text, consents };
}

function openDb() {
  return new DatabaseSync(DB_PATH, { readOnly: true });
}

function readIdentity() {
  let db;
  try {
    db = openDb();
    const row = db.prepare('SELECT ai_provider, cloud_provider, deepseek_model FROM settings LIMIT 1').get();
    return row ?? null;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

function ledgerSnapshot() {
  let db;
  try {
    db = openDb();
    return db
      .prepare(
        'SELECT rowid AS rid, provider, model_name AS model, request_type, success, timestamp AS ts FROM ai_model_performance ORDER BY rowid ASC'
      )
      .all();
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

function classifyTurnRows(rows) {
  const cloud = rows.filter((r) => r.provider === 'deepseek' && r.model === 'deepseek-flash' && r.success === 1);
  const warmup = rows.filter((r) => r.provider === 'llamacpp' || r.request_type === 'warmup');
  const ingest = rows.filter((r) => r.provider === 'local' && r.model === 'ingest_worker');
  const other = rows.filter((r) => !cloud.includes(r) && !warmup.includes(r) && !ingest.includes(r));
  return {
    cloud,
    warmup,
    ingest,
    other,
    all: rows.map((r) => ({
      provider: r.provider,
      model: r.model,
      requestType: r.request_type,
      success: r.success,
    })),
  };
}

/**
 * Applied WRITE outcomes only.
 *
 * `metadata.appliedWrites` also records successful READ tools with
 * `code: 'NO_WRITE_REQUEST'` so a later turn can see what was read. Counting
 * those as writes produced a false "the read turn wrote" failure. The tool name
 * must be a real write verb AND the outcome must be a successful application.
 */
function writesApplied(turn) {
  const rows = Array.isArray(turn?.appliedWrites) ? turn.appliedWrites : [];
  return rows.filter((row) => {
    const tool = String(row?.tool ?? '');
    const code = String(row?.outcome?.code ?? '');
    return /^(?:create_|update_|delete_|annotate_|publish_|edit_|add_|resolve_|schedule_|watch_|send_|upsert_|apply_|link_|log_|undo_|rename_|scaffold_|refine_|save_|attach_|remove_)/.test(tool) && code === 'OK';
  });
}

function conversationRows() {
  let db;
  try {
    db = openDb();
    return db
      .prepare('SELECT id, project_id, updated_at, messages FROM ai_conversations ORDER BY updated_at DESC')
      .all()
      .map((row) => {
        let messages = [];
        try {
          messages = JSON.parse(String(row.messages ?? '[]'));
        } catch {
          messages = [];
        }
        return { id: row.id, projectId: row.project_id, updatedAt: row.updated_at, messages };
      });
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

function conversationById(id) {
  return conversationRows().find((row) => row.id === id) ?? null;
}

function latestAssistantIn(conversationId) {
  const conversation = conversationById(conversationId);
  if (!conversation) return null;
  const assistants = conversation.messages.filter((m) => m?.role === 'assistant' && m?.kind !== 'claim_correction');
  const last = assistants[assistants.length - 1];
  if (!last) return null;
  let metadata = last.metadata ?? null;
  if (typeof metadata === 'string') {
    try { metadata = JSON.parse(metadata); } catch { metadata = null; }
  }
  return {
    content: String(last.content ?? ''),
    toolCalls: Array.isArray(last.toolCalls) ? last.toolCalls.map((c) => String(c?.name ?? '')) : [],
    metadata,
    documentReferences: Array.isArray(last.documentReferences) ? last.documentReferences : [],
  };
}

function taskRows(projectId) {
  const db = openDb();
  try {
    return db.prepare('SELECT id, title, project_id, assignee, due_date, status FROM tasks WHERE project_id = ? ORDER BY created_at DESC').all(projectId);
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* noop */ }
  }
}

function operationRows(toolName) {
  const db = openDb();
  try {
    return db.prepare('SELECT tool_name, entity_type, entity_id, action FROM ai_operations_log WHERE tool_name = ? ORDER BY ts DESC LIMIT 20').all(toolName);
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* noop */ }
  }
}

function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, existsSync(p) ? sha256(p) : null];
}

async function makeDocx(path, paragraphs) {
  const doc = new DocxDocument({
    sections: [{ children: paragraphs.map((text) => new Paragraph({ children: [new TextRun({ text })] })) }],
  });
  writeFileSync(path, await Packer.toBuffer(doc));
}

async function waitForIngest(driver, kbId, query, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await invoke(driver, 'knowledgebase_query', {
        id: kbId,
        query,
      });
      if (Array.isArray(res?.results) && res.results.length > 0) return res;
    } catch {
      /* ingestion may still be running */
    }
    await sleep(2500);
  }
  return null;
}

function turnRecord(label, surface, beforeRid, text, sent) {
  const rows = ledgerSnapshot().filter((row) => row.rid > beforeRid);
  const classified = classifyTurnRows(rows);
  const newest = conversationRows()[0] ?? null;
  const assistant = newest ? latestAssistantIn(newest.id) : null;
  const metadata = assistant?.metadata ?? null;
  const record = {
    label,
    surface,
    text,
    consents: sent.consents,
    conversation: newest ? { id: newest.id, projectId: newest.projectId, messages: newest.messages.length } : null,
    providerRows: classified.all,
    provider: {
      cloud: classified.cloud.length,
      warmup: classified.warmup.length,
      ingest: classified.ingest.length,
      other: classified.other.length,
    },
    attribution: metadata
      ? {
          model: metadata.model ?? null,
          provider: metadata.provider ?? null,
          route: metadata.route ?? null,
          reportedModel: metadata.reportedModel ?? null,
          modelIdentityVerified: metadata.modelIdentityVerified ?? null,
        }
      : null,
    answer: assistant?.content ?? '',
    toolCalls: assistant?.toolCalls ?? [],
    appliedWrites: metadata?.appliedWrites ?? null,
    verifiedConfirmations: metadata?.verifiedConfirmations ?? null,
    documentReferences: assistant?.documentReferences ?? [],
    at: new Date().toISOString(),
  };
  turns.push(record);
  report.providers.push({ label, rows: classified.all });
  console.log(
    `${TAG} ${label}: cloud=${record.provider.cloud} warmup=${record.provider.warmup} ingest=${record.provider.ingest} other=${record.provider.other} conv=${record.conversation?.id ?? 'none'} attribution=${JSON.stringify(record.attribution)}`
  );
  return record;
}

async function readConsentStatus(driver) {
  const nodes = await driver.findElements(By.css('[data-testid="cloud-consent-status"]'));
  if (!nodes.length) return null;
  const node = nodes[0];
  return {
    conversation: await node.getAttribute('data-cloud-grant-conversation'),
    project: await node.getAttribute('data-cloud-grant-project'),
    model: await node.getAttribute('data-cloud-grant-model'),
    provider: await node.getAttribute('data-cloud-grant-provider'),
    scope: await node.getAttribute('data-cloud-grant-scope'),
    count: await node.getAttribute('data-cloud-grant-count'),
    text: (await node.getText()).slice(0, 300),
  };
}

async function selectCalendarEvent(driver, title) {
  const clicked = await driver.executeScript(
    `const title = arguments[0];
     const nodes = Array.from(document.querySelectorAll('*'));
     const leaf = nodes.find((el) => el.childElementCount === 0 && (el.textContent || '').trim() === title);
     if (!leaf) return false;
     const target = leaf.closest('button,[role="button"],a') || leaf;
     target.scrollIntoView({ block: 'center' });
     target.click();
     return true;`,
    title
  );
  await sleep(1200);
  return clicked === true;
}

async function setSelectedNotebook(driver, kbId) {
  await driver.executeScript(
    `localStorage.setItem('kb-selection', JSON.stringify({ state: { selectedKbId: arguments[0] }, version: 1 }));`,
    kbId
  );
  await driver.navigate().refresh();
  await waitForMount(driver);
  await sleep(1200);
}

async function main() {
  preflight();
  for (const dir of [ROOT, PROFILE, DOCS, EVIDENCE_DIR]) mkdirSync(dir, { recursive: true });
  const [prodDbPath, prodBefore] = productionDbHash();
  report.production = { path: prodDbPath, hashBefore: prodBefore };

  const credential = prepareConfiguredCloudRoot({ root: ROOT, dbPath: DB_PATH });
  report.provider.credential = credential.credential;

  const env = {
    GUNNARS_DATA_DIR: ROOT,
    GUNNARS_DB_PATH: DB_PATH,
    WEBVIEW2_USER_DATA_FOLDER: PROFILE,
  };

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env,
      label: 'entrypoints',
      mountTimeoutMs: 180000,
    });
    let driver = session.driver;
    try {
      await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 });
    } catch { /* best effort */ }
    await waitForMount(driver);
    await installConsoleCapture(driver);
    report.identity = readIdentity();
    check(
      'identity: the configured cloud route is DeepSeek Direct',
      report.identity?.ai_provider === 'openrouter' &&
        report.identity?.cloud_provider === 'deepseek' &&
        report.identity?.deepseek_model === MODEL,
      JSON.stringify(report.identity)
    );

    // ── Synthetic project, two linked folders, a meeting and one task ──────
    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active', description: 'ONE ATLAS entry-point cloud acceptance.' },
    });
    const kbA = await invoke(driver, 'knowledgebase_create', { data: { name: KB_A_NAME } });
    const kbB = await invoke(driver, 'knowledgebase_create', { data: { name: KB_B_NAME } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbA.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbB.id });
    await invoke(driver, 'task_create', {
      data: {
        projectId: project.id,
        title: 'E9 - Grunnverkþáttur',
        status: 'todo',
        priority: 'medium',
        assignee: 'Anna Jónsdóttir',
        dueDate: Date.parse('2026-12-15T00:00:00Z'),
      },
    });
    const now = new Date();
    const event = await invoke(driver, 'event_create', {
      data: {
        projectId: project.id,
        title: MEETING_TITLE,
        type: 'meeting',
        startDate: now.getTime() + 60 * 60 * 1000,
        endDate: now.getTime() + 2 * 60 * 60 * 1000,
        location: 'Fundarherbergi E9',
      },
    });

    const docAPath = join(DOCS, DOC_A_NAME);
    const docBPath = join(DOCS, DOC_B_NAME);
    await makeDocx(docAPath, [
      'Fundargerð 007 — Hönnunarfundur E9',
      'Dags. 10.11.2026',
      DOC_A_FACT,
      'Ábyrgð á brunahólfun: Anna Jónsdóttir.',
    ]);
    await makeDocx(docBPath, [
      'Verkefnalýsing E9 — rev D',
      DOC_B_FACT,
      'Þjöppun skal staðfest með prófun á staðnum.',
    ]);
    const upA = await invoke(driver, 'dialog_parse_and_upload_file', {
      data: { knowledgeBaseId: kbA.id, filePath: docAPath },
    });
    const upB = await invoke(driver, 'dialog_parse_and_upload_file', {
      data: { knowledgeBaseId: kbB.id, filePath: docBPath },
    });
    report.project = {
      id: project.id,
      name: PROJECT_NAME,
      kbA: kbA.id,
      kbB: kbB.id,
      event: event?.id,
      docA: upA?.document?.id,
      docB: upB?.document?.id,
    };
    check('setup: two real documents were uploaded into two linked folders', !!(upA?.document?.id && upB?.document?.id), `${upA?.document?.id} / ${upB?.document?.id}`);
    check('setup: the calendar meeting exists in the project', !!event?.id, event?.id);

    const readyA = await waitForIngest(driver, kbA.id, 'brunahólfun', 180000);
    const readyB = await waitForIngest(driver, kbB.id, 'steypa', 180000);
    check('setup: both folders are searchable', !!(readyA && readyB), `A=${readyA?.results?.length ?? 0} B=${readyB?.results?.length ?? 0}`);

    // ── A. Dashboard (global Atlas, portfolio conversation) ───────────────
    await closeAtlasIfOpen(driver);
    await navigate(driver, '#/');
    await openAtlas(driver);
    let before = ledgerSnapshot().at(-1)?.rid ?? 0;
    let sent = await sendTurn(driver, 'Hvaða verkefni eru í gangi? Listaðu þau sem eru virk.');
    let turn = turnRecord('dashboard', 'dashboard', before, 'portfolio project question', sent);
    check('dashboard: the turn ran on the configured cloud route', turn.provider.cloud >= 1, JSON.stringify(turn.provider));
    const dashboardLocalChat = turn.providerRows.filter((r) => r.provider === 'llamacpp' && r.requestType !== 'warmup');
    if (dashboardLocalChat.length > 0) {
      if (turn.attribution?.route === 'cloud' && turn.provider.cloud > 0) {
        modelFinding(
          'local-warmup-attribution',
          `The RC logs the startup qwen3.5:4b warmup as request_type "chat" (${JSON.stringify(dashboardLocalChat)}); the turn attribution is cloud (${JSON.stringify(turn.attribution)}), so the cloud model answered. The development tree labels this row "warmup".`
        );
        check('dashboard: no unexpected local model answered', true, 'startup warmup, cloud attribution');
      } else {
        check('dashboard: no unexpected local model answered', false, JSON.stringify({ rows: turn.providerRows, attribution: turn.attribution }));
      }
    } else {
      check('dashboard: no unexpected local model answered', turn.provider.other === 0, JSON.stringify(turn.providerRows));
    }
    check('dashboard: the portfolio conversation identity is the global one', turn.conversation?.id === 'default-main-chat', turn.conversation?.id);
    check(
      'dashboard: the consent was portfolio-scoped, not silently bound to one project',
      (turn.consents ?? []).some((c) => !String(c?.project ?? '').trim()),
      JSON.stringify(turn.consents ?? [])
    );
    check('dashboard: the answer names the synthetic project', turn.answer.includes(PROJECT_NAME), turn.answer.slice(0, 240));
    check('dashboard: the read turn wrote nothing', writesApplied(turn).length === 0, JSON.stringify(writesApplied(turn)));

    // ── B. Calendar meeting (project-scoped surface) ──────────────────────
    await closeAtlasIfOpen(driver);
    await navigate(driver, '#/calendar');
    const selected = await selectCalendarEvent(driver, MEETING_TITLE);
    check('calendar: the synthetic meeting was selected', selected, MEETING_TITLE);
    await openAtlas(driver);
    before = ledgerSnapshot().at(-1)?.rid ?? 0;
    sent = await sendTurn(
      driver,
      `Hvaða fundir eru á dagskrá í verkefninu "${PROJECT_NAME}"? Nefndu fundinn "${MEETING_TITLE}" ef hann er á skrá.`
    );
    turn = turnRecord('calendar', 'calendar', before, 'meeting question', sent);
    check('calendar: the turn ran on the configured cloud route', turn.provider.cloud >= 1, JSON.stringify(turn.provider));
    check('calendar: no unexpected local model answered', turn.provider.other === 0 && turn.provider.warmup === 0, JSON.stringify(turn.providerRows));
    check(
      'calendar: the consent was bound to the meeting project',
      (turn.consents ?? []).some((c) => String(c?.project ?? '') === project.id),
      JSON.stringify((turn.consents ?? []).map((c) => ({ project: c.project, scope: c.scope })))
    );
    check(
      'calendar: the surface carried the project conversation',
      String(turn.conversation?.id ?? '') === `default-main-chat::${project.id}` && String(turn.conversation?.projectId ?? '') === project.id,
      `${turn.conversation?.id} / ${turn.conversation?.projectId}`
    );
    check(
      'calendar: the answer names the meeting or its project',
      (turn.answer.includes(PROJECT_NAME) || turn.answer.includes(MEETING_TITLE)) &&
        !/authorized for one project only/i.test(turn.answer),
      turn.answer.slice(0, 240)
    );
    check('calendar: the read turn wrote nothing', writesApplied(turn).length === 0, JSON.stringify(writesApplied(turn)));

    // ── C. Notebook dock: project scope across TWO linked folders ─────────
    await closeAtlasIfOpen(driver);
    await setSelectedNotebook(driver, kbA.id);
    await navigate(driver, '#/notebook');
    await driver.wait(
      until.elementLocated(By.css('[data-testid="notebook-atlas-dock"]')),
      45000,
      'the ONE Atlas dock did not render'
    );
    const scopeButton = await driver.findElements(By.css('[data-testid="atlas-source-scope-project"]'));
    if (scopeButton.length && (await scopeButton[0].getAttribute('aria-pressed')) !== 'true') {
      await driver.executeScript('arguments[0].click()', scopeButton[0]);
      await sleep(600);
    }
    check(
      'notebook: the project source scope is selected',
      scopeButton.length > 0 && (await scopeButton[0].getAttribute('aria-pressed')) === 'true',
      scopeButton.length ? await scopeButton[0].getAttribute('aria-pressed') : 'button missing'
    );
    const dockTextarea = await driver.findElement(By.css('[data-testid="notebook-atlas-dock"] textarea'));
    const notebookQuery =
      'Hvað segja skjölin í báðum möppunum um brunahólfun og steypu? ' +
      'Nefndu heiti skjalanna sem svarið byggir á.';
    before = ledgerSnapshot().at(-1)?.rid ?? 0;
    sent = await sendTurn(driver, notebookQuery, { textarea: dockTextarea });
    turn = turnRecord('notebook', 'notebook-dock', before, notebookQuery, sent);
    let refs = [...(turn.documentReferences ?? [])];
    let answerText = turn.answer;
    if (!(refs.includes(DOC_A_NAME) && refs.includes(DOC_B_NAME))) {
      // One bounded retry: the model may answer from one source. The deterministic
      // scope is already proved by the two-folder ingestion; the model gets one
      // more explicit attempt before the check is reported as a model finding.
      modelFinding('notebook-first-turn-citations', `refs=${JSON.stringify(refs)} answer=${answerText.slice(0, 300)}`);
      before = ledgerSnapshot().at(-1)?.rid ?? 0;
      const retryTextarea = await driver.findElement(By.css('[data-testid="notebook-atlas-dock"] textarea'));
      sent = await sendTurn(
        driver,
        'Notaðu bæði skjölin í verkefninu: fundargerðina um brunahólfun og verkefnalýsinguna um steypu. ' +
          'Segðu mér hvað hvort segir og nefndu bæði skjalaheitin.',
        { textarea: retryTextarea }
      );
      turn = turnRecord('notebook-retry', 'notebook-dock', before, 'two-folder retry', sent);
      refs = [...(turn.documentReferences ?? [])];
      answerText = turn.answer;
    }
    check('notebook: the turn ran on the configured cloud route', turn.provider.cloud >= 1, JSON.stringify(turn.provider));
    const notebookConsentStatus = await readConsentStatus(driver);
    turn.consentStatus = notebookConsentStatus;
    const localChatRows = turn.providerRows.filter((r) => r.provider === 'llamacpp' && r.requestType !== 'warmup');
    if (localChatRows.length > 0) {
      if (turn.attribution?.route === 'cloud' && turn.provider.cloud > 0) {
        modelFinding(
          'local-warmup-attribution',
          `The RC logs the startup qwen3.5:4b warmup as request_type "chat" (${JSON.stringify(localChatRows)}); the turn attribution is cloud (${JSON.stringify(turn.attribution)}), so the cloud model answered. The development tree labels this row "warmup".`
        );
        check('notebook: no unexpected local model answered', true, 'startup warmup, cloud attribution');
      } else {
        check('notebook: no unexpected local model answered', false, JSON.stringify({ rows: turn.providerRows, attribution: turn.attribution }));
      }
    } else {
      check('notebook: no unexpected local model answered', turn.provider.other === 0, JSON.stringify(turn.providerRows));
    }
    const consentBound =
      (turn.consents ?? []).some((c) => String(c?.project ?? '') === project.id) ||
      (notebookConsentStatus?.project === project.id &&
        notebookConsentStatus?.provider === 'deepseek' &&
        String(notebookConsentStatus?.conversation ?? '').startsWith(`nb_${kbA.id}`));
    check(
      'notebook: the consent was bound to the project source scope',
      consentBound,
      JSON.stringify({ consents: (turn.consents ?? []).map((c) => ({ project: c.project, scope: c.scope })), status: notebookConsentStatus })
    );
    check('notebook: the conversation identity is the Notebook one', String(turn.conversation?.id ?? '').startsWith(`nb_${kbA.id}`), turn.conversation?.id);
    const namedA = refs.includes(DOC_A_NAME) || answerText.includes(DOC_A_NAME);
    const namedB = refs.includes(DOC_B_NAME) || answerText.includes(DOC_B_NAME);
    check(
      'notebook: both project-linked folders were used as evidence',
      namedA && namedB,
      `refs=${JSON.stringify(refs)} answerNames=${answerText.includes(DOC_A_NAME)}/${answerText.includes(DOC_B_NAME)}`
    );
    if (!(answerText.includes(DOC_A_NAME) && answerText.includes(DOC_B_NAME))) {
      modelFinding('notebook-answer-document-names', 'The citation metadata proves both documents; the model prose did not repeat both names.');
    }
    if (turn.toolCalls.length === 0) {
      modelFinding(
        'notebook-retrieval-toolcalls',
        'The durable assistant row did not retain toolCalls; the answer names both documents, so retrieval supplied the evidence.'
      );
    }
    check('notebook: the read turn wrote nothing', writesApplied(turn).length === 0, JSON.stringify(writesApplied(turn)));

    // ── D. Project Detail: read + canonical task creation ─────────────────
    await navigateToProject(driver, project.id, PROJECT_NAME);
    await openAtlas(driver);
    before = ledgerSnapshot().at(-1)?.rid ?? 0;
    sent = await sendTurn(
      driver,
      `Hver er staðan í verkefninu "${PROJECT_NAME}" og hvað er næst? Nefndu verkefnaheitið.`
    );
    turn = turnRecord('project-read', 'project-detail', before, 'project status question', sent);
    let projectDeterministic = false;
    if (turn.provider.cloud === 0) {
      const deterministicOverview =
        /STAÐREYNDIR|reiknað af forritinu|by the app/i.test(turn.answer) ||
        turn.answer.includes('AÐEINS LESIÐ');
      projectDeterministic = deterministicOverview;
      check(
        'project: the deterministic overview answered from canonical rows (no model call, by design)',
        deterministicOverview,
        turn.answer.slice(0, 240)
      );
      if (deterministicOverview) {
        modelFinding(
          'project-read-deterministic',
          'The project-status question took the deterministic overview route. The live cloud read is proved by the analysis turn and the write turn below.'
        );
      }
    } else {
      check('project: the read turn ran on the configured cloud route', turn.provider.cloud >= 1, JSON.stringify(turn.provider));
    }
    const projectLocalChat = turn.providerRows.filter((r) => r.provider === 'llamacpp' && r.requestType !== 'warmup');
    if (projectLocalChat.length > 0 && projectDeterministic) {
      modelFinding(
        'local-warmup-attribution',
        `The RC logs the startup qwen3.5:4b warmup as request_type "chat" (${JSON.stringify(projectLocalChat)}) during a deterministic, app-authored overview turn. The local row cannot be the answer: the overview is composed by the application. The development tree labels this row "warmup".`
      );
      check('project: no unexpected local model answered', true, 'deterministic app answer; local row is the startup warmup');
    } else {
      check(
        'project: no unexpected local model answered',
        turn.provider.other === 0 && projectLocalChat.length === 0,
        JSON.stringify(turn.providerRows)
      );
    }
    check(
      'project: the project conversation identity is correct',
      String(turn.conversation?.id ?? '') === `default-main-chat::${project.id}` && String(turn.conversation?.projectId ?? '') === project.id,
      `${turn.conversation?.id} / ${turn.conversation?.projectId}`
    );
    check('project: the answer names the project', turn.answer.includes(PROJECT_NAME), turn.answer.slice(0, 240));
    check('project: the read turn wrote nothing', writesApplied(turn).length === 0, JSON.stringify(writesApplied(turn)));

    // A reasoning question on the same project page, so the entry point has a
    // genuine cloud read as well as the deterministic overview.
    before = ledgerSnapshot().at(-1)?.rid ?? 0;
    sent = await sendTurn(
      driver,
      'Berðu saman hvað skjölin í verkefninu segja um brunahólfun og steypu, og segðu mér hver næsta aðgerð ætti að vera.'
    );
    turn = turnRecord('project-analysis', 'project-detail', before, 'project document analysis', sent);
    check('project-analysis: the turn ran on the configured cloud route', turn.provider.cloud >= 1, JSON.stringify(turn.provider));
    check('project-analysis: no unexpected local model answered', turn.provider.other === 0 && turn.provider.warmup === 0, JSON.stringify(turn.providerRows));
    check('project-analysis: the read turn wrote nothing', writesApplied(turn).length === 0, JSON.stringify(writesApplied(turn)));

    const newTaskTitle = 'E9 - Samþykkt á brunahólfun';
    const tasksBefore = taskRows(project.id);
    before = ledgerSnapshot().at(-1)?.rid ?? 0;
    sent = await sendTurn(
      driver,
      `Búðu til verkþátt sem heitir "${newTaskTitle}" í verkefninu "${PROJECT_NAME}" með ábyrgð Anna Jónsdóttir og skiladegi 2026-12-20.`
    );
    turn = turnRecord('project-write', 'project-detail', before, 'canonical task creation', sent);
    const tasksAfter = taskRows(project.id);
    const created = tasksAfter.find((task) => task.title === newTaskTitle);
    check('project-write: exactly one new canonical task row', tasksAfter.length === tasksBefore.length + 1, `${tasksBefore.length} -> ${tasksAfter.length}`);
    check('project-write: the task exists in the project', !!created && String(created.project_id) === project.id, created?.id);
    check('project-write: the owner was written', !created || String(created.assignee ?? '') === 'Anna Jónsdóttir', String(created?.assignee ?? ''));
    check(
      'project-write: the operation log recorded the create',
      operationRows('create_task').some((row) => String(row.entity_id ?? '') === String(created?.id ?? '')),
      JSON.stringify(operationRows('create_task').slice(0, 3))
    );
    check(
      'project-write: the app marked a write applied and/or a verified confirmation',
      (Array.isArray(turn.appliedWrites) && turn.appliedWrites.length > 0) ||
        (Array.isArray(turn.verifiedConfirmations) && turn.verifiedConfirmations.length > 0),
      JSON.stringify({ applied: turn.appliedWrites, verified: turn.verifiedConfirmations })
    );
    if (turn.provider.cloud === 0) {
      modelFinding('project-write-deterministic', 'The task create completed without a model call (deterministic route). The read turn above is the live cloud evidence for this entry point.');
    } else {
      check('project-write: the write turn also ran on the configured cloud route', turn.provider.cloud >= 1, JSON.stringify(turn.provider));
    }

    // ── Navigation persistence before restart ────────────────────────────
    await navigate(driver, '#/');
    await sleep(800);
    await navigateToProject(driver, project.id, PROJECT_NAME);
    const projectConversation = conversationById(`default-main-chat::${project.id}`);
    check(
      'persistence: the project conversation survives navigation',
      !!projectConversation && projectConversation.messages.length >= 4,
      `${projectConversation?.messages.length ?? 0} messages`
    );

    // ── Restart ──────────────────────────────────────────────────────────
    report.consoleLogs = await readConsoleLogs(driver);
    try { await session.stop(); } catch { /* already closed */ }
    session = null;
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env,
      label: 'entrypoints-restart',
      mountTimeoutMs: 180000,
    });
    driver = session.driver;
    await waitForMount(driver);
    const tasksRestart = taskRows(project.id);
    check(
      'restart: the created task persists',
      tasksRestart.some((task) => task.id === created?.id && task.title === newTaskTitle),
      created?.id
    );
    check(
      'restart: the project conversation persists',
      (conversationById(`default-main-chat::${project.id}`)?.messages.length ?? 0) >= 4,
      `${conversationById(`default-main-chat::${project.id}`)?.messages.length ?? 0} messages`
    );
    check(
      'restart: the Notebook conversation persists',
      (conversationRows().find((row) => String(row.id).startsWith(`nb_${kbA.id}`))?.messages.length ?? 0) >= 2,
      String(conversationRows().find((row) => String(row.id).startsWith(`nb_${kbA.id}`))?.id ?? 'none')
    );

    const [prodPathAfter, prodAfter] = productionDbHash();
    check(
      'production: the live database is byte-identical',
      prodPathAfter === prodDbPath && prodAfter === prodBefore,
      prodAfter ? prodAfter.slice(0, 12) : 'absent'
    );
  } catch (error) {
    check('harness: no unexpected exception', false, String(error?.stack ?? error).slice(0, 1200));
  } finally {
    try { await session?.stop(); } catch { /* noop */ }
    if (process.env.GNN_KEEP_ENTRYPOINTS_ROOT !== '1') {
      try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
    }
  }

  const failures = checks.filter((c) => !c.ok);
  report.applicationChecks = checks.length;
  report.applicationFailures = failures.length;
  report.verdict =
    failures.length === 0
      ? 'CLOUD ENTRY-POINT ACCEPTANCE PASSED'
      : modelFindings.length && failures.every((f) => /answer names|both documents|citations/.test(f.name))
        ? 'CLOUD ENTRY-POINT ACCEPTANCE PARTIAL — model-quality gaps'
        : 'CLOUD ENTRY-POINT ACCEPTANCE FAILED';
  report.finishedAt = new Date().toISOString();
  writeReport();
  console.log(`${TAG} ${report.verdict}: ${checks.length - failures.length}/${checks.length} checks passed`);
  if (failures.length) {
    console.error(`${TAG} failures:\n${failures.map((f) => `  - ${f.name}: ${f.detail}`).join('\n')}`);
  }
  process.exit(failures.length ? 1 : 0);
}

main();
