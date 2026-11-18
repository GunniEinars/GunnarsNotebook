/**
 * Installed-binary restored-data smoke (isolated).
 *
 * The main recovery acceptance runs on the changed-source unbundled build (the
 * candidate for the next release). This smoke proves the INSTALLED approved
 * 3.79.39-rc.1 executable can also boot a restored database on a disposable
 * root - startup, schema, projects, documents, retrieval - without touching the
 * production data root. It does not claim the uncommitted corrections are in
 * the installed binary.
 *
 * Requires GNN_RECOVERY_ROOT (a disposable root prepared by the Rust drill) and
 * GNN_INSTALLED_EXE (the installed executable).
 *
 * Run:
 *   node .e2e-tauri/installed-restore-smoke.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[installed-smoke]';

const ROOT = process.env.GNN_RECOVERY_ROOT;
const APP_EXE = process.env.GNN_INSTALLED_EXE;
if (!ROOT || !APP_EXE) {
  console.error(`${TAG} GNN_RECOVERY_ROOT and GNN_INSTALLED_EXE are required`);
  process.exit(2);
}
const DATA_ROOT = resolve(ROOT);
const DB_PATH = join(DATA_ROOT, 'database', 'gunnars.db');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APPDATA = process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming');
const PROD_ROOT = join(APPDATA, 'com.gunnar.notebook');
const PROD_DB = join(PROD_ROOT, 'database', 'gunnars.db');
const FAKE_PORT = 18143;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-05-backup-restore-recovery');
const REPORT_PATH = join(EVIDENCE_DIR, 'installed-binary-restore-smoke.json');

const checkpoints = [];
const failures = [];
let count = 0;
function check(name, ok, detail = '') {
  count += 1;
  checkpoints.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (!ok) failures.push(`${name}${detail ? ` (${detail})` : ''}`);
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}
function sha256(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();
}
function openDb() {
  return new DatabaseSync(DB_PATH, { readOnly: false });
}
function scalar(db, sql) {
  const row = db.prepare(sql).get();
  return row ? Object.values(row)[0] : null;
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

async function main() {
  for (const p of [APP_EXE, DB_PATH, TAURI_DRIVER, MSEDGEDRIVER, PROD_DB]) {
    if (!existsSync(p)) {
      console.error(`${TAG} missing prerequisite: ${p}`);
      process.exit(2);
    }
  }
  if (DATA_ROOT.toLowerCase().includes('appdata\\roaming\\com.gunnar.notebook')) {
    console.error(`${TAG} REFUSED: the root is the production data root`);
    process.exit(2);
  }
  const running = spawnSync('tasklist', ['/FI', 'IMAGENAME eq gunnars-notebook.exe', '/NH'], {
    encoding: 'utf8',
  });
  if (String(running.stdout || '').toLowerCase().includes('gunnars-notebook.exe')) {
    console.error(`${TAG} REFUSED: a gunnars-notebook process is already running`);
    process.exit(2);
  }

  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const prodHashBefore = sha256(PROD_DB);
  const prodSnapshotBefore = collectProductionSnapshot();

  neutraliseOutbound(DB_PATH, (m) => console.log(`${TAG}   ${m}`));
  {
    const db = openDb();
    db.prepare(
      `UPDATE settings SET backup_enabled = 0, ai_provider = 'ollama',
         gemini_api_key = '', open_router_api_key = '', anthropic_api_key = '',
         openai_api_key = '', deepseek_api_key = '' WHERE id = 1`,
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

  const before = (() => {
    const db = openDb();
    const out = {
      projects: Number(scalar(db, 'SELECT COUNT(*) AS n FROM projects')),
      docs: Number(scalar(db, 'SELECT COUNT(*) AS n FROM knowledge_base_documents')),
      tasks: Number(scalar(db, 'SELECT COUNT(*) AS n FROM tasks')),
      schema: Number(scalar(db, 'PRAGMA user_version')),
      integrity: scalar(db, 'PRAGMA integrity_check'),
      fk: db.prepare('PRAGMA foreign_key_check').all().length,
    };
    db.close();
    return out;
  })();
  check('restored-schema-44', before.schema === 44, `user_version=${before.schema}`);
  check('restored-integrity', before.integrity === 'ok', String(before.integrity));
  check('restored-fk-clean', before.fk === 0, `${before.fk} violation(s)`);
  check('restored-counts', before.projects === 2 && before.docs === 124 && before.tasks === 100, JSON.stringify(before));

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await new Promise((r) => setTimeout(r, 600));

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: DATA_ROOT,
        WEBVIEW2_USER_DATA_FOLDER: join(DATA_ROOT, 'webview2-installed'),
        GNN_LLAMA_BASE_URL: FAKE_BASE,
        GUNNARS_TEST_PROVIDER: 'openai-compatible',
        GUNNARS_TEST_PROVIDER_KEY: 'fixture-no-real-key',
        GUNNARS_TEST_PROVIDER_MODEL: 'fixture-cloud-model',
      },
      label: 'installed-restore-smoke',
      mountTimeoutMs: 120000,
    });
    const driver = session.driver;
    await waitForMount(driver);

    const status = await invoke(driver, 'data_root_status');
    check(
      'installed-root-is-disposable',
      resolve(String(status?.root ?? '')).toLowerCase() === DATA_ROOT.toLowerCase() &&
        status?.isolated === true,
      JSON.stringify(status),
    );
    const projects = await invoke(driver, 'project_list');
    check('installed-projects', Array.isArray(projects) && projects.length === 2, String(projects?.length));
    const project = projects[0];
    const got = await invoke(driver, 'project_get', { id: project.id });
    check('installed-project-record', got?.name === project.name, got?.name);

    const kbs = await invoke(driver, 'knowledgebase_list');
    const kb = kbs.find((k) => k.id);
    const docs = await invoke(driver, 'knowledgebase_list_documents', { id: kb.id });
    const doc = docs.find((d) => String(d.content || '').length > 200);
    check(
      'installed-document-readable',
      Boolean(doc),
      doc ? `${doc.name}: ${String(doc.content).length} char(s)` : 'no readable document',
    );

    const lower = String(doc?.content || '').toLowerCase();
    const token = (lower.match(/[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00fd\u00fe\u00e6\u00f6\u00f0]{6,}/g) || [])
      .sort((a, b) => lower.split(a).length - lower.split(b).length)[0];
    const query = await invoke(driver, 'knowledgebase_query', { id: kb.id, query: token });
    check(
      'installed-retrieval-returns-restored-document',
      Array.isArray(query?.results) && query.results.length > 0,
      `${query?.results?.length ?? 0} result(s) for "${token}"`,
    );

    const png = await driver.takeScreenshot();
    writeFileSync(join(EVIDENCE_DIR, 'installed-binary-restored-notebook.png'), png, 'base64');
  } finally {
    if (session) {
      try {
        await session.stop();
      } catch {
        /* recorded below */
      }
    }
    try {
      fake.kill();
    } catch {
      /* already gone */
    }
  }

  await new Promise((r) => setTimeout(r, 1200));
  const prodHashAfter = sha256(PROD_DB);
  const prodSnapshotAfter = collectProductionSnapshot();
  const diff = compareProductionSnapshot(prodSnapshotBefore, prodSnapshotAfter);
  check('installed-smoke-production-db-untouched', prodHashAfter === prodHashBefore, `${prodHashBefore} -> ${prodHashAfter}`);
  check(
    'installed-smoke-production-roots-untouched',
    !diff.dataChanged && !diff.localChanged,
    `data ${prodSnapshotBefore.data.digest} local ${prodSnapshotBefore.local.digest}`,
  );

  const report = {
    kind: 'installed-binary-restore-smoke',
    appExe: APP_EXE,
    appExeSha256: sha256(APP_EXE),
    dataRoot: DATA_ROOT,
    checks: checkpoints,
    assertionCount: count,
    failures,
    verdict:
      failures.length === 0
        ? 'INSTALLED BINARY BOOTS RESTORED DATA'
        : 'INSTALLED BINARY RESTORED-DATA SMOKE FAILED',
    note: 'Supplementary to the changed-source 48/48 acceptance. The installed binary predates the uncommitted corrections and is only proved to boot/read a restored database.',
  };
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\n${TAG} ${count} assertion(s), ${failures.length} failure(s)`);
  if (failures.length) process.exit(1);
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack || error}`);
  process.exit(1);
});
