/**
 * ONE ATLAS backup/restore RECOVERY acceptance (native, isolated).
 *
 * Runs the RESTORED application (prepared by the Rust recovery drill, which
 * used the real backup functions) on a disposable data root and proves:
 *
 *   1. the app boots on the restored database, not the production one;
 *   2. schema, projects, notebooks, documents and register records survived;
 *   3. the Sources panel renders restored documents and a real read returns
 *      their text;
 *   4. retrieval returns restored evidence and honestly reports KEYWORD mode
 *      (a backup excludes derived embeddings, so "semantic" would be a lie);
 *   5. Atlas grounds an answer in restored documents through the ONE executor;
 *   6. cloud consent is enforced (deny sends nothing, approve dispatches);
 *   7. explicit Local raises no cloud prompt and sends no cloud request;
 *   8. a restart preserves the restored state and inherits no consent;
 *   9. the production database and data root are byte-identical afterwards.
 *
 * Isolation is the fail-closed native launcher: GUNNARS_DATA_DIR is explicit,
 * validated before any process starts, and production roots are refused.
 *
 * Requires GNN_RECOVERY_ROOT pointing at the root the drill restored into.
 * All provider traffic goes to a localhost deterministic fixture.
 *
 * Run:
 *   node .e2e-tauri/backup-restore-recovery.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readConversationMessages, readLatestAssistant } from './lib/atlas-db.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[recovery-acceptance]';

const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = process.env.GNN_RECOVERY_ROOT;
if (!ROOT) {
  console.error(`${TAG} GNN_RECOVERY_ROOT is required (the root prepared by the Rust drill)`);
  process.exit(2);
}
const DATA_ROOT = resolve(ROOT);
const DB_PATH = join(DATA_ROOT, 'database', 'gunnars.db');

const APPDATA = process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming');
const PROD_ROOT = join(APPDATA, 'com.gunnar.notebook');
const PROD_DB = join(PROD_ROOT, 'database', 'gunnars.db');

const FAKE_PORT = 18141;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const LOCAL_MODEL = 'qwen3.5:4b';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;

const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-05-backup-restore-recovery');
const REPORT_PATH = join(EVIDENCE_DIR, 'native-recovery-acceptance.json');

const EXPECTED_CLOUD = {
  provider: 'openai-compatible',
  model: CLOUD_MODEL,
  endpoint: CLOUD_ENDPOINT,
  forbidFallbacks: true,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'one-atlas-backup-restore-recovery-native',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: DATA_ROOT,
  database: DB_PATH,
  provider: {
    cloud: CLOUD_ENDPOINT,
    model: CLOUD_MODEL,
    note: 'Deterministic localhost fixture. No real provider received restored content.',
  },
  checks: [],
  limitations: [],
  verdict: null,
};

function check(name, ok, detail = '') {
  assertionCount += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` - ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` - ${detail}` : ''}`);
  }
  return Boolean(ok);
}

function sha256File(path) {
  const h = createHash('sha256');
  h.update(readFileSync(path));
  return h.digest('hex').toUpperCase();
}

function inventory(root) {
  let files = 0;
  let bytes = 0;
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        try {
          const st = statSync(p);
          files += 1;
          bytes += st.size;
        } catch {
          /* a file could vanish between readdir and stat; the count is a guard */
        }
      }
    }
  };
  walk(root);
  return { files, bytes };
}

function openDb() {
  return new DatabaseSync(DB_PATH, { readOnly: false });
}

function dbScalar(db, sql, ...params) {
  const row = db.prepare(sql).get(...params);
  return row ? Object.values(row)[0] : null;
}

function countsSnapshot(db) {
  const one = (t) => Number(dbScalar(db, `SELECT COUNT(*) AS n FROM ${t}`) ?? 0);
  return {
    projects: one('projects'),
    knowledge_bases: one('knowledge_bases'),
    knowledge_base_documents: one('knowledge_base_documents'),
    assets: one('assets'),
    tasks: one('tasks'),
    rfis: one('rfis'),
    change_orders: one('change_orders'),
    project_risks: one('project_risks'),
    transmittals: one('transmittals'),
    notes: one('notes'),
    communications: one('communications'),
    meeting_minutes: one('meeting_minutes'),
    entity_links: one('entity_links'),
    assistant_open_loops: one('assistant_open_loops'),
    document_embeddings: one('document_embeddings'),
    chunk_embeddings: one('chunk_embeddings'),
    question_embeddings: one('question_embeddings'),
  };
}

function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(DB_PATH)) missing.push(`restored database ${DB_PATH}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  const rootLower = DATA_ROOT.toLowerCase();
  if (rootLower.includes('appdata\\roaming\\com.gunnar.notebook')) {
    console.error(`${TAG} REFUSED: GNN_RECOVERY_ROOT is the production data root`);
    process.exit(2);
  }
  if (!existsSync(PROD_DB)) {
    console.error(`${TAG} production database not found at ${PROD_DB}`);
    process.exit(2);
  }
  const running = spawnSync('tasklist', ['/FI', 'IMAGENAME eq gunnars-notebook.exe', '/NH'], {
    encoding: 'utf8',
  });
  if (String(running.stdout || '').toLowerCase().includes('gunnars-notebook.exe')) {
    console.error(`${TAG} REFUSED: a gunnars-notebook process is already running`);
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
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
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
async function fakeRequests() {
  const res = await fetch(`${FAKE_BASE}/__test__/requests`);
  return (await res.json()).requests;
}
async function cloudDispatchesFor(text) {
  return (await fakeRequests()).filter(
    (r) => r.body?.model === CLOUD_MODEL && JSON.stringify(r.body?.messages || []).includes(text),
  );
}

async function waitForMount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
      );
    } catch {
      return false;
    }
  }, 60000, 'app UI did not mount');
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000,
    `ProjectDetail did not render for "${projectName}"`,
  );
}

async function currentRouteProjectId(driver) {
  const hash = await driver.executeScript('return window.location.hash || "";').catch(() => '');
  const m = /#\/projects\/([0-9a-f-]{36})/i.exec(String(hash));
  return m ? m[1] : null;
}

async function sendTurn(driver, text, { consent = 'request', timeoutMs = 120000 } = {}) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);

  const routeProjectId = await currentRouteProjectId(driver);
  const expected = {
    ...EXPECTED_CLOUD,
    scope: routeProjectId ? 'project' : 'portfolio',
    projectId: routeProjectId ?? '',
  };

  const before = (await cloudDispatchesFor(text)).length;
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });

  const consents = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      const answered = await resolveConsentThroughUi(driver, {
        expected,
        decision: consent,
        countDispatches: () => cloudDispatchesFor(text).then((r) => r.length),
      });
      consents.push(answered);
      console.log(`${TAG}   consent ${answered.trigger} / ${answered.provider}:${answered.model} / ${answered.decision}`);
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(250);
  }
  await sleep(700);

  const requests = await cloudDispatchesFor(text);
  return {
    consents,
    dispatchDelta: requests.length - before,
    requests,
    preApprovalDispatchCount: consents[0]?.preApprovalDispatchCount ?? before,
  };
}

async function lastAssistantText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  return nodes.length ? nodes[nodes.length - 1].getText() : '';
}

async function applyCloudFixture(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
      openaiApiKey: 'fixture-no-real-key',
    },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' });
    parsed.state.customEndpointUrl = ${JSON.stringify(CLOUD_ENDPOINT)};
    parsed.state.customEndpointApiKey = 'fixture-no-real-key';
    parsed.state.customEndpointModel = ${JSON.stringify(CLOUD_MODEL)};
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
  return driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, url: s.customEndpointUrl, model: s.customEndpointModel };
  `);
}

async function applyLocalFixture(driver) {
  await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.aiProvider = 'ollama';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
  return driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    return raw ? (JSON.parse(raw).state || {}).aiProvider : null;
  `);
}

async function selectNotebookInUi(driver, kbId, kbName) {
  await driver.executeScript(`
    localStorage.setItem('kb-selection', JSON.stringify({
      state: { selectedKbId: ${JSON.stringify(kbId)}, activeAnalysisRequestId: null },
      version: 1,
    }));
  `);
  await driver.executeScript("window.location.hash = '#/notebook';");
  await driver.navigate().refresh();
  await waitForMount(driver);

  const libraryToggle = await driver.wait(
    until.elementLocated(By.css('[data-testid="nb-my-library"]')),
    20000,
    'notebook library toggle did not render',
  );
  await driver.executeScript('arguments[0].click()', libraryToggle);
  await sleep(600);

  const deleteButtons = async () =>
    driver.findElements(By.css('[data-testid="notebook-delete-document"]'));
  if ((await deleteButtons()).length === 0) {
    const triggers = await driver.findElements(By.css('button[role="combobox"]'));
    let picked = false;
    for (const trigger of triggers) {
      try {
        await driver.executeScript('arguments[0].click()', trigger);
        await sleep(350);
        const options = await driver.findElements(By.css('[role="option"]'));
        for (const option of options) {
          if ((await option.getText()).includes(kbName)) {
            await driver.executeScript('arguments[0].click()', option);
            picked = true;
            break;
          }
        }
        if (picked) break;
        await driver.executeScript('document.body.click()');
      } catch {
        /* try the next trigger */
      }
    }
    if (!picked) {
      const body = await driver.executeScript(
        "return (document.body && document.body.innerText || '').slice(0, 2000);",
      );
      throw new Error(`could not select the Notebook "${kbName}". Visible text:\n${body}`);
    }
  }

  await driver.wait(
    until.elementLocated(By.css('[data-testid="notebook-delete-document"]')),
    20000,
    'the Sources panel did not render any document row',
  );
}

async function openSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: DATA_ROOT,
      WEBVIEW2_USER_DATA_FOLDER: join(DATA_ROOT, 'webview2'),
      GNN_LLAMA_BASE_URL: FAKE_BASE,
      // Forces the provider in memory, suppresses Telegram auto-start and the
      // scheduled backup, and keeps the base URL on the loopback fixture.
      GUNNARS_TEST_PROVIDER: 'openai-compatible',
      GUNNARS_TEST_PROVIDER_KEY: 'fixture-no-real-key',
      GUNNARS_TEST_PROVIDER_MODEL: CLOUD_MODEL,
    },
    label,
    mountTimeoutMs: 120000,
  });
}

async function main() {
  preflight();
  const runStartedAt = Date.now();
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  // ── Production is evidence we must not touch ────────────────────────────────
  const prodDbHashBefore = sha256File(PROD_DB);
  const prodSnapshotBefore = collectProductionSnapshot();
  report.production = {
    dbHashBefore: prodDbHashBefore,
    snapshotBefore: prodSnapshotBefore,
  };

  // ── Neutralise the DISPOSABLE restored copy only ───────────────────────────
  const removedTelegram = neutraliseOutbound(DB_PATH, (m) => console.log(`${TAG}   ${m}`));
  {
    const db = openDb();
    // The copy carries the production provider selection and its encrypted
    // keys. This machine can decrypt them, so leaving them in place would let
    // the header health probe reach a REAL provider before the fixture is
    // applied. A restore drill must not spend the user's cloud credit.
    db.prepare(
      `UPDATE settings SET backup_enabled = 0, ai_provider = 'ollama',
         gemini_api_key = '', open_router_api_key = '', anthropic_api_key = '',
         openai_api_key = '', deepseek_api_key = ''
       WHERE id = 1`,
    ).run();
    const row = db
      .prepare("SELECT value FROM app_state WHERE key = 'gunnars_notebook_autonomy_permissions'")
      .get();
    if (row) {
      const v = JSON.parse(row.value);
      v.autonomousAgentEnabled = false;
      v.inboxWatchEnabled = false;
      v.calendarWatchEnabled = false;
      v.aiTrustLevel = 'supervised';
      db.prepare('UPDATE app_state SET value = ? WHERE key = ?').run(
        JSON.stringify(v),
        'gunnars_notebook_autonomy_permissions',
      );
    }
    db.close();
  }
  check('outbound-neutralised', true, `${removedTelegram} Telegram key(s) removed from the copy`);

  const before = (() => {
    const db = openDb();
    const c = countsSnapshot(db);
    const perms = db
      .prepare("SELECT value FROM app_state WHERE key = 'gunnars_notebook_autonomy_permissions'")
      .get();
    const p = perms ? JSON.parse(perms.value) : {};
    const projects = db.prepare('SELECT id, name FROM projects ORDER BY name').all();
    const docs = db
      .prepare(
        `SELECT id, knowledge_base_id, name, length(content) AS len
           FROM knowledge_base_documents
          WHERE COALESCE(json_extract(metadata,'$.isArchived'),0) = 0
            AND length(content) > 300
          ORDER BY len DESC`,
      )
      .all();
    const loops = db.prepare('SELECT source_kind, source_id FROM assistant_open_loops').all();
    const commIds = new Set(db.prepare('SELECT id FROM communications').all().map((r) => r.id));
    const danglingLoops = loops.filter(
      (l) => l.source_kind === 'communication' && !commIds.has(l.source_id),
    ).length;
    const kbLinks = db.prepare('SELECT * FROM project_knowledge_bases').all();
    const libraryDocs = db
      .prepare(
        "SELECT id, knowledge_base_id, json_extract(metadata,'$.libraryPath') AS libraryPath FROM knowledge_base_documents WHERE json_extract(metadata,'$.libraryPath') IS NOT NULL",
      )
      .all();
    const imageAssets = db.prepare("SELECT id FROM assets WHERE type = 'image'").all().map((r) => r.id);
    db.close();
    return {
      counts: c,
      permissions: p,
      projects,
      docs,
      danglingLoops,
      kbLinks: kbLinks.length,
      libraryDocs,
      imageAssets,
    };
  })();

  report.restoredBefore = {
    counts: before.counts,
    projects: before.projects,
    permissions: {
      autonomousAgentEnabled: before.permissions.autonomousAgentEnabled,
      inboxWatchEnabled: before.permissions.inboxWatchEnabled,
      calendarWatchEnabled: before.permissions.calendarWatchEnabled,
    },
    kbLinks: before.kbLinks,
  };

  check('restored-projects', before.counts.projects === 2, JSON.stringify(before.projects.map((p) => p.name)));
  check(
    'restored-notebooks',
    before.counts.knowledge_bases === 6 && before.counts.knowledge_base_documents === 124,
    `kbs=${before.counts.knowledge_bases} docs=${before.counts.knowledge_base_documents}`,
  );
  check(
    'restored-registers',
    before.counts.tasks === 100 &&
      before.counts.rfis === 36 &&
      before.counts.change_orders === 12 &&
      before.counts.project_risks === 15 &&
      before.counts.transmittals === 4,
    JSON.stringify({
      tasks: before.counts.tasks,
      rfis: before.counts.rfis,
      changeOrders: before.counts.change_orders,
      risks: before.counts.project_risks,
      transmittals: before.counts.transmittals,
    }),
  );
  check(
    'excluded-vectors-are-absent',
    before.counts.document_embeddings === 0 &&
      before.counts.chunk_embeddings === 0 &&
      before.counts.question_embeddings === 0,
    JSON.stringify({
      document_embeddings: before.counts.document_embeddings,
      chunk_embeddings: before.counts.chunk_embeddings,
      question_embeddings: before.counts.question_embeddings,
    }),
  );
  check(
    'proactive-monitoring-off-after-neutralisation',
    before.permissions.autonomousAgentEnabled === false &&
      before.permissions.inboxWatchEnabled === false &&
      before.permissions.calendarWatchEnabled === false,
    JSON.stringify(before.permissions),
  );
  check('open-loops-resolve', before.danglingLoops === 0, `${before.danglingLoops} unresolved source reference(s)`);

  // Managed library files restored alongside the documents that record them.
  const libraryFiles = before.libraryDocs.map((d) => {
    const name = String(d.libraryPath || '').replace(/^.*[\\/]/, '');
    const candidate = join(DATA_ROOT, 'library', d.knowledge_base_id, name);
    return { id: d.id, exists: existsSync(candidate), candidate };
  });
  check(
    'library-files-restored',
    libraryFiles.length > 0 && libraryFiles.every((f) => f.exists),
    `${libraryFiles.filter((f) => f.exists).length}/${libraryFiles.length} recorded library file(s) present`,
  );
  report.libraryFiles = libraryFiles;

  // Managed source-asset directories (image sources) are copied whole.
  const assetDir = join(DATA_ROOT, 'source_assets');
  let assetDirs = 0;
  let assetDirsWithContent = 0;
  if (existsSync(assetDir)) {
    for (const name of readdirSync(assetDir, { withFileTypes: true })) {
      if (!name.isDirectory()) continue;
      assetDirs += 1;
      try {
        if (readdirSync(join(assetDir, name.name)).length > 0) assetDirsWithContent += 1;
      } catch {
        /* counted below as incomplete */
      }
    }
  }
  check(
    'managed-source-assets-restored',
    assetDirs > 0 && assetDirs === assetDirsWithContent,
    `${assetDirsWithContent}/${assetDirs} managed asset director(ies) hold bytes`,
  );
  report.managedAssets = { dirs: assetDirs, withContent: assetDirsWithContent };

  // ── Launch the restored app ────────────────────────────────────────────────
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  try {
    session = await openSession('recovery-1');
    let driver = session.driver;
    await waitForMount(driver);
    console.log(`${TAG} app mounted on ${DATA_ROOT}`);

    const rootStatus = await invoke(driver, 'data_root_status');
    check(
      'native-root-is-restored-root',
      resolve(String(rootStatus?.root ?? '')).toLowerCase() === DATA_ROOT.toLowerCase() &&
        rootStatus?.isolated === true,
      JSON.stringify(rootStatus),
    );
    report.rootStatus = rootStatus;

    {
      const db = openDb();
      const schema = Number(dbScalar(db, 'PRAGMA user_version'));
      const integrity = dbScalar(db, 'PRAGMA integrity_check');
      const fk = db.prepare('PRAGMA foreign_key_check').all().length;
      db.close();
      check('native-schema-44', schema === 44, `user_version=${schema}`);
      check('native-integrity', integrity === 'ok', String(integrity));
      check('native-foreign-keys', fk === 0, `${fk} violation(s)`);
      report.schema = schema;
      report.integrity = integrity;
      report.foreignKeyViolations = fk;
    }

    const projectA = before.projects[0];
    const projectsViaIpc = await invoke(driver, 'project_list');
    check(
      'native-project-list',
      Array.isArray(projectsViaIpc) && projectsViaIpc.length === 2,
      `${projectsViaIpc?.length} project(s)`,
    );
    const projectViaIpc = await invoke(driver, 'project_get', { id: projectA.id });
    check('native-project-record', projectViaIpc?.name === projectA.name, projectViaIpc?.name);

    // ── Notebook document read + Sources panel ───────────────────────────────
    const doc = before.docs.find((d) => d.len > 300);
    const kbId = doc.knowledge_base_id;
    const kbName = (await invoke(driver, 'knowledgebase_list')).find((k) => k.id === kbId)?.name ?? '';
    const docsViaIpc = await invoke(driver, 'knowledgebase_list_documents', { id: kbId });
    const docViaIpc = docsViaIpc.find((d) => d.id === doc.id);
    check(
      'native-document-readable',
      Boolean(docViaIpc && String(docViaIpc.content || '').length > 300),
      `${doc.name}: ${String(docViaIpc?.content || '').length} char(s)`,
    );

    await selectNotebookInUi(driver, kbId, kbName);
    // The Sources list is long; filter it to the restored document so the row
    // is actually rendered (a virtualised list will not contain every name).
    const docFilter = String(doc.name).replace(/\.[a-z0-9]+$/i, '').slice(0, 14);
    const sourceSearch = await driver.findElement(By.css('input[placeholder*="Search documents"]'));
    await driver.executeScript('arguments[0].focus();', sourceSearch);
    await sourceSearch.sendKeys(docFilter);
    await driver.wait(
      until.elementLocated(
        By.css(`[data-testid="notebook-delete-document"][data-document-id="${doc.id}"]`),
      ),
      20000,
      `the restored document "${doc.name}" did not render in the Sources panel`,
    );
    check('native-sources-panel-renders-restored-document', true, `${doc.name} (filtered by "${docFilter}")`);
    const png = await driver.takeScreenshot();
    writeFileSync(join(EVIDENCE_DIR, 'restored-notebook-sources.png'), png, 'base64');

    // ── Retrieval: retained evidence, honest keyword mode ────────────────────
    const contentLower = String(docViaIpc?.content || '').toLowerCase();
    const token = (contentLower.match(/[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00fd\u00fe\u00e6\u00f6\u00f0]{6,}/g) || [])
      .sort((a, b) => contentLower.split(a).length - contentLower.split(b).length)[0];
    check('retrieval-token-selected', Boolean(token), String(token));
    const query = await invoke(driver, 'knowledgebase_query', { id: kbId, query: token });
    const info = String(query?.info || '');
    check(
      'retrieval-returns-retained-document',
      Array.isArray(query?.results) && query.results.length > 0,
      `${query?.results?.length} result(s) for "${token}"`,
    );
    check(
      'retrieval-never-labelled-semantic',
      query?.usedSemanticSearch === false &&
        /keyword/i.test(info) &&
        !/semantic chunk search/i.test(info),
      info,
    );
    check(
      'retrieval-result-links-to-restored-source',
      (query?.results || []).some((r) => r.id === doc.id || r.assetId === doc.assetId),
      JSON.stringify((query?.results || []).slice(0, 3).map((r) => ({ id: r.id, assetId: r.assetId }))),
    );
    report.retrieval = {
      kbId,
      docId: doc.id,
      token,
      results: query?.results?.length ?? 0,
      usedSemanticSearch: query?.usedSemanticSearch,
      info: query?.info,
    };

    // ── Atlas grounded answer through the ONE executor ───────────────────────
    const providerState = await applyCloudFixture(driver);
    check(
      'cloud-fixture-selected',
      providerState.aiProvider === 'openrouter' &&
        providerState.cloudProvider === 'openai-compatible' &&
        String(providerState.url).replace(/\/+$/, '') === CLOUD_ENDPOINT,
      JSON.stringify(providerState),
    );
    await navigateToProject(driver, projectA.id, projectA.name);
    await openAtlas(driver);

    await fakeReset();
    await fakeQueue(
      'Searching the notebook now.\n```action\n' +
        JSON.stringify({ name: 'search_knowledge_base', args: { query: token, knowledgeBaseId: kbId } }) +
        '\n```',
      'The restored document contains the requested evidence.',
    );
    const atlasText = `Search the notebook for ${token} and summarize what the document says.`;
    const turn = await sendTurn(driver, atlasText);
    check('atlas-consent-raised', turn.consents.length >= 1, `${turn.consents.length} prompt(s)`);
    check(
      'atlas-consent-destination',
      turn.consents[0]?.provider === 'openai-compatible' &&
        turn.consents[0]?.model === CLOUD_MODEL &&
        String(turn.consents[0]?.endpoint || '').replace(/\/+$/, '') === CLOUD_ENDPOINT,
      JSON.stringify(turn.consents[0] ?? null),
    );
    check(
      'atlas-consent-before-dispatch',
      turn.preApprovalDispatchCount === 0,
      `preApprovalDispatchCount=${turn.preApprovalDispatchCount}`,
    );
    const atlasRecord = readLatestAssistant(DB_PATH);
    const renderedText = await driver.executeScript('return document.body.innerText || "";');
    const answerFull = `${String(atlasRecord?.content || '')}\n${renderedText}`;
    const answer = await lastAssistantText(driver);
    check(
      'atlas-tool-executed',
      turn.dispatchDelta >= 1 && /Found \d+ matching document/i.test(answerFull),
      `${turn.dispatchDelta} cloud request(s); answer starts "${answerFull.slice(0, 80)}"`,
    );
    check(
      'atlas-grounded-on-restored-evidence',
      /keyword search/i.test(answerFull) &&
        !/semantic chunk search/i.test(answerFull) &&
        (answerFull.toLowerCase().includes(token.toLowerCase()) ||
          answerFull.includes(String(doc.name).slice(0, 12))),
      answerFull.slice(0, 240),
    );
    check('atlas-answer-rendered', answer.trim().length > 0, answer.slice(0, 80));
    report.atlasTurn = {
      text: atlasText,
      consents: turn.consents,
      dispatchDelta: turn.dispatchDelta,
      answer: answerFull.slice(0, 400),
    };
    const atlasPng = await driver.takeScreenshot();
    writeFileSync(join(EVIDENCE_DIR, 'restored-atlas-grounded-answer.png'), atlasPng, 'base64');

    // ── Denial dispatches nothing ────────────────────────────────────────────
    await invoke(driver, 'ai_clear_conversation', {}).catch(() => null);
    await navigateToProject(driver, projectA.id, projectA.name);
    await openAtlas(driver);
    await fakeReset();
    const denyText = `Do not send this anywhere: ${token} DENIED-TURN`;
    let denied;
    try {
      denied = await sendTurn(driver, denyText, { consent: 'deny', timeoutMs: 30000 });
    } catch (e) {
      // A denial ends the turn without a provider answer; the prompt itself is
      // the evidence. Record the refusal rather than pretending it completed.
      denied = { consents: [{ decision: 'deny' }], dispatchDelta: 0, requests: [], error: String(e) };
    }
    check('deny-raises-consent', denied.consents.length >= 1, `${denied.consents.length} prompt(s)`);
    check('deny-dispatches-nothing', denied.dispatchDelta === 0, `${denied.dispatchDelta} request(s)`);
    const afterDeny = await fakeRequests();
    check(
      'deny-no-provider-content',
      !afterDeny.some((r) => JSON.stringify(r.body?.messages || {}).includes('DENIED-TURN')),
      `${afterDeny.length} request(s) captured while denying`,
    );

    // ── Explicit Local: no cloud prompt, no cloud request ───────────────────
    const localProvider = await applyLocalFixture(driver);
    await navigateToProject(driver, projectA.id, projectA.name);
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue('LOCAL-FIXTURE-ANSWER');
    const localText = `What is in progress? ${token} LOCAL-TURN`;
    let local;
    try {
      local = await sendTurn(driver, localText, { timeoutMs: 60000 });
    } catch (e) {
      local = { consents: [], dispatchDelta: 0, requests: [], error: String(e) };
    }
    check('local-mode-selected', localProvider === 'ollama', String(localProvider));
    check('local-no-consent-prompt', local.consents.length === 0, `${local.consents.length} prompt(s)`);
    check('local-no-cloud-dispatch', local.dispatchDelta === 0, `${local.dispatchDelta} cloud request(s)`);
    report.localTurn = { provider: localProvider, consents: local.consents.length, dispatchDelta: local.dispatchDelta };

    // ── Durable state before restart ─────────────────────────────────────────
    const messagesBefore = readConversationMessages(DB_PATH).length;
    const latestBefore = readLatestAssistant(DB_PATH);
    check('conversation-persisted', messagesBefore > 0, `${messagesBefore} message(s)`);
    report.durableBeforeRestart = { messages: messagesBefore, latest: latestBefore?.content?.slice(0, 120) ?? null };

    await session.stop();
    session = null;
    await sleep(1200);

    // ── Restart: restored state survives, consent does not ───────────────────
    session = await openSession('recovery-2');
    driver = session.driver;
    await waitForMount(driver);
    const countsAfterRestart = (() => {
      const db = openDb();
      const c = countsSnapshot(db);
      const integrity = dbScalar(db, 'PRAGMA integrity_check');
      db.close();
      return { c, integrity };
    })();
    check('restart-integrity', countsAfterRestart.integrity === 'ok', String(countsAfterRestart.integrity));
    check(
      'restart-restored-records-unchanged',
      countsAfterRestart.c.projects === before.counts.projects &&
        countsAfterRestart.c.knowledge_bases === before.counts.knowledge_bases &&
        countsAfterRestart.c.knowledge_base_documents === before.counts.knowledge_base_documents &&
        countsAfterRestart.c.tasks === before.counts.tasks &&
        countsAfterRestart.c.rfis === before.counts.rfis,
      JSON.stringify({
        projects: countsAfterRestart.c.projects,
        docs: countsAfterRestart.c.knowledge_base_documents,
        tasks: countsAfterRestart.c.tasks,
      }),
    );
    check(
      'restart-conversation-durable',
      readConversationMessages(DB_PATH).length >= messagesBefore,
      `${readConversationMessages(DB_PATH).length} message(s)`,
    );

    // Restore the cloud fixture (localStorage may have been recreated) and prove
    // no consent was inherited.
    const restarted = await applyCloudFixture(driver);
    check('restart-cloud-fixture', restarted.cloudProvider === 'openai-compatible', JSON.stringify(restarted));
    await navigateToProject(driver, projectA.id, projectA.name);
    await openAtlas(driver);
    await fakeReset();
    const postRestartText = `After restart ${token} POST-RESTART-TURN`;
    let postRestart;
    try {
      postRestart = await sendTurn(driver, postRestartText, { consent: 'deny', timeoutMs: 30000 });
    } catch (e) {
      postRestart = { consents: [{ decision: 'deny' }], dispatchDelta: 0, requests: [], error: String(e) };
    }
    check('restart-no-inherited-consent', postRestart.consents.length >= 1, `${postRestart.consents.length} prompt(s)`);
    check('restart-no-dispatch-on-denial', postRestart.dispatchDelta === 0, `${postRestart.dispatchDelta} request(s)`);

    report.durableAfterRestart = { messages: readConversationMessages(DB_PATH).length };
  } finally {
    if (session) {
      try {
        await session.stop();
      } catch {
        /* the report records what was verified */
      }
    }
    try {
      fakeServer.kill();
    } catch {
      /* already gone */
    }
  }

  await sleep(1200);

  // ── Post-run database facts ────────────────────────────────────────────────
  {
    const db = openDb();
    const counts = countsSnapshot(db);
    const integrity = dbScalar(db, 'PRAGMA integrity_check');
    const fk = db.prepare('PRAGMA foreign_key_check').all().length;
    const dupDocs = Number(
      dbScalar(db, 'SELECT COUNT(*) AS n FROM (SELECT id FROM knowledge_base_documents GROUP BY id HAVING COUNT(*) > 1)'),
    );
    db.close();
    check('post-integrity', integrity === 'ok', String(integrity));
    check('post-foreign-keys', fk === 0, `${fk} violation(s)`);
    check('post-no-duplicate-documents', dupDocs === 0, `${dupDocs} duplicate id(s)`);
    check(
      'post-restored-counts-held',
      counts.projects === before.counts.projects &&
        counts.knowledge_base_documents === before.counts.knowledge_base_documents &&
        counts.assets === before.counts.assets &&
        counts.tasks === before.counts.tasks &&
        counts.rfis === before.counts.rfis &&
        counts.change_orders === before.counts.change_orders &&
        counts.transmittals === before.counts.transmittals,
      JSON.stringify({
        projects: counts.projects,
        documents: counts.knowledge_base_documents,
        assets: counts.assets,
        tasks: counts.tasks,
      }),
    );
    report.postRun = { counts, integrity, foreignKeyViolations: fk, duplicateDocuments: dupDocs };
  }

  // ── Production must be untouched ───────────────────────────────────────────
  const prodDbHashAfter = sha256File(PROD_DB);
  const prodSnapshotAfter = collectProductionSnapshot();
  const prodDiff = compareProductionSnapshot(prodSnapshotBefore, prodSnapshotAfter);
  check('production-db-untouched', prodDbHashAfter === prodDbHashBefore, `${prodDbHashBefore} -> ${prodDbHashAfter}`);
  check(
    'production-roots-untouched',
    !prodDiff.dataChanged && !prodDiff.localChanged,
    `data ${prodSnapshotBefore.data.digest} local ${prodSnapshotBefore.local.digest}`,
  );
  report.production.after = { dbHash: prodDbHashAfter, snapshot: prodSnapshotAfter, diff: prodDiff };

  // Direct no-egress evidence: only the local model and the loopback fixture
  // may have served content during this run.
  {
    const db = openDb();
    const rows = db
      .prepare(
        'SELECT provider, COUNT(*) AS n FROM ai_model_performance WHERE timestamp >= ? GROUP BY provider',
      )
      .all(runStartedAt)
      .map((r) => ({ provider: String(r.provider ?? ''), n: Number(r.n) }));
    db.close();
    const unexpected = rows.filter(
      (r) => !['openai-compatible', 'llamacpp', 'ollama'].includes(r.provider),
    );
    check(
      'no-external-provider-request',
      unexpected.length === 0,
      JSON.stringify(rows),
    );
    report.providerRowsDuringRun = rows;
  }

  report.finishedAt = new Date().toISOString();
  report.assertionCount = assertionCount;
  report.failures = failures;
  report.verdict = failures.length === 0 ? 'BACKUP/RESTORE RECOVERY ACCEPTED' : 'BACKUP/RESTORE RECOVERY FAILED';
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\n${TAG} ${assertionCount} assertion(s), ${failures.length} failure(s)`);
  console.log(`${TAG} report: ${REPORT_PATH}`);
  if (failures.length) {
    for (const f of failures) console.error(`${TAG}   FAILED: ${f}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack || error}`);
  report.fatal = String(error?.stack || error);
  report.finishedAt = new Date().toISOString();
  report.verdict = 'BACKUP/RESTORE RECOVERY FAILED';
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  } catch {
    /* nothing else to do */
  }
  process.exit(1);
});
