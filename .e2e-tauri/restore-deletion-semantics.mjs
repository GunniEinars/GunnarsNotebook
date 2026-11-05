/**
 * ONE ATLAS - deletion vs RESTORE semantics on RESTORED data (native, isolated).
 *
 * The recovery acceptance proves a backup restores. This proves the other half
 * of the contract on data that CAME FROM a backup:
 *
 *   1. a document deleted through the real Sources panel is gone: the row, its
 *      derived records and any app-owned managed copy, and it stays gone after
 *      a process restart;
 *   2. a sibling source in the same Notebook, and a source in the other
 *      project's Notebook, remain retrievable;
 *   3. the restored database still has no derived embedding rows, so retrieval
 *      reports KEYWORD mode rather than inventing semantic capability;
 *   4. the production data root is untouched.
 *
 * The companion step (run separately) restores the same backup into a fresh
 * root and shows the deleted document is intentionally available again. That is
 * backup retention, NOT an undo guarantee and NOT permanent erasure.
 *
 * Requires GNN_DELETION_ROOT: a COPY of a restored root (the main recovery
 * harness's root is not modified by this run).
 *
 * Run:
 *   node .e2e-tauri/restore-deletion-semantics.mjs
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
const TAG = '[restore-deletion]';

const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = process.env.GNN_DELETION_ROOT;
if (!ROOT) {
  console.error(`${TAG} GNN_DELETION_ROOT is required (a COPY of a restored root)`);
  process.exit(2);
}
const DATA_ROOT = resolve(ROOT);
const DB_PATH = join(DATA_ROOT, 'database', 'gunnars.db');

const APPDATA = process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming');
const PROD_ROOT = join(APPDATA, 'com.gunnar.notebook');
const PROD_DB = join(PROD_ROOT, 'database', 'gunnars.db');

const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-05-backup-restore-recovery');
const REPORT_PATH = join(EVIDENCE_DIR, 'native-restore-deletion-semantics.json');

const FAKE_PORT = 18142;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = { kind: 'one-atlas-restore-deletion-semantics', dataRoot: DATA_ROOT, checks: [] };

function check(name, ok, detail = '') {
  assertionCount += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` - ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

function sha256File(p) {
  const h = createHash('sha256');
  h.update(readFileSync(p));
  return h.digest('hex').toUpperCase();
}

function openDb() {
  return new DatabaseSync(DB_PATH, { readOnly: false });
}
function scalar(db, sql, ...params) {
  const row = db.prepare(sql).get(...params);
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
  const toggle = await driver.wait(
    until.elementLocated(By.css('[data-testid="nb-my-library"]')),
    20000,
    'notebook library toggle did not render',
  );
  await driver.executeScript('arguments[0].click()', toggle);
  await sleep(600);
  // The project scope opens on its FIRST linked notebook; force the target.
  const triggers = await driver.findElements(By.css('button[role="combobox"]'));
  for (const trigger of triggers) {
    let text = '';
    try {
      text = (await trigger.getText()).trim();
    } catch {
      continue;
    }
    if (text.includes(kbName)) break;
    let picked = false;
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
      /* next trigger */
    }
  }
  await sleep(700);
  if ((await driver.findElements(By.css('[data-testid="notebook-delete-document"]'))).length === 0) {
    throw new Error(`the Notebook "${kbName}" has no rendered document rows`);
  }
}

async function deleteDocumentThroughUi(driver, docId) {
  const btn = await driver.wait(
    until.elementLocated(By.css(`[data-testid="notebook-delete-document"][data-document-id="${docId}"]`)),
    20000,
    `delete control for ${docId} not found`,
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  const confirm = await driver.wait(
    until.elementLocated(By.xpath("//*[@role='alertdialog']//button[last()]")),
    15000,
    'delete confirmation not found',
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await driver.wait(async () => {
    const els = await driver.findElements(
      By.css(`[data-testid="notebook-delete-document"][data-document-id="${docId}"]`),
    );
    return els.length === 0;
  }, 20000, `document ${docId} still rendered after delete`);
}

function pickToken(text) {
  const lower = String(text || '').toLowerCase();
  const tokens = lower.match(/[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00fd\u00fe\u00e6\u00f6\u00f0]{7,}/g) || [];
  return tokens.sort((a, b) => lower.split(a).length - lower.split(b).length)[0] || '';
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
      // In-memory provider override: suppresses Telegram auto-start and the
      // scheduled backup, and keeps any accidental cloud call on loopback.
      GUNNARS_TEST_PROVIDER: 'openai-compatible',
      GUNNARS_TEST_PROVIDER_KEY: 'fixture-no-real-key',
      GUNNARS_TEST_PROVIDER_MODEL: 'fixture-cloud-model',
    },
    label,
    mountTimeoutMs: 120000,
  });
}

async function main() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(APP_EXE);
  if (!existsSync(DB_PATH)) missing.push(DB_PATH);
  if (!existsSync(TAURI_DRIVER)) missing.push(TAURI_DRIVER);
  if (!existsSync(MSEDGEDRIVER)) missing.push(MSEDGEDRIVER);
  if (!existsSync(PROD_DB)) missing.push(PROD_DB);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  if (DATA_ROOT.toLowerCase().includes('appdata\\roaming\\com.gunnar.notebook')) {
    console.error(`${TAG} REFUSED: deletion root is the production data root`);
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
  const runStartedAt = Date.now();
  const prodDbHashBefore = sha256File(PROD_DB);
  const prodSnapshotBefore = collectProductionSnapshot();

  // This harness needs no cloud at all. Neutralise the copy before boot: empty
  // provider keys, Local provider, autonomy off, scheduled backup off, and
  // Telegram credentials removed. Nothing here may reach a real service.
  neutraliseOutbound(DB_PATH, (m) => console.log(`${TAG}   ${m}`));
  {
    const db = openDb();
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

  const target = (() => {
    const db = openDb();
    const rows = db
      .prepare(
        `SELECT d.id, d.knowledge_base_id AS kb, d.name, d.content,
                json_extract(d.metadata,'$.assetId') AS assetId
           FROM knowledge_base_documents d
          WHERE json_extract(d.metadata,'$.assetId') IS NOT NULL
            AND COALESCE(json_extract(d.metadata,'$.isArchived'),0) = 0
            AND length(d.content) > 200
          ORDER BY d.name`,
      )
      .all();
    let fallback = null;
    for (const row of rows) {
      const shared = Number(
        scalar(
          db,
          "SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE json_extract(metadata,'$.assetId') = ?",
          row.assetId,
        ),
      );
      const asset = db.prepare('SELECT type FROM assets WHERE id = ?').get(row.assetId);
      if (shared !== 1 || !asset) continue;
      const sibling = db
        .prepare(
          `SELECT id, content FROM knowledge_base_documents
            WHERE knowledge_base_id = ? AND id <> ? AND length(content) > 120
              AND COALESCE(json_extract(metadata,'$.isArchived'),0) = 0
            ORDER BY name LIMIT 1`,
        )
        .get(row.kb, row.id);
      if (!sibling) continue;
      const otherKb = db
        .prepare(
          `SELECT d.id, d.content FROM knowledge_base_documents d
            JOIN project_knowledge_bases p ON p.knowledge_base_id = d.knowledge_base_id
           WHERE p.project_id <> (SELECT project_id FROM project_knowledge_bases WHERE knowledge_base_id = ? LIMIT 1)
             AND length(d.content) > 120
             AND COALESCE(json_extract(d.metadata,'$.isArchived'),0) = 0
           ORDER BY d.name LIMIT 1`,
        )
        .get(row.kb);
      if (!otherKb) continue;
      const info = db.prepare('SELECT name FROM knowledge_bases WHERE id = ?').get(row.kb);
      const candidate = {
        doc: {
          id: row.id,
          kb: row.kb,
          name: row.name,
          assetId: row.assetId,
          type: asset.type,
          token: pickToken(row.content),
        },
        kbName: info?.name ?? '',
        sibling: { id: sibling.id, token: pickToken(sibling.content) },
        other: { id: otherKb.id, token: pickToken(otherKb.content) },
      };
      // Prefer a source with an app-owned managed copy so the managed-byte
      // removal assertion is not vacuous.
      if (existsSync(join(DATA_ROOT, 'source_assets', row.assetId))) {
        db.close();
        return candidate;
      }
      if (!fallback) fallback = candidate;
    }
    db.close();
    return fallback;
  })();

  check('deletion-target-selected', Boolean(target), target ? `${target.doc.name} (${target.doc.type})` : 'none');
  if (!target) {
    writeFileSync(REPORT_PATH, JSON.stringify({ ...report, verdict: 'NO TARGET' }, null, 2));
    process.exit(1);
  }
  report.target = target;
  check('deletion-token', Boolean(target.doc.token), target.doc.token);
  check('sibling-token', Boolean(target.sibling.token), target.sibling.token);
  check('other-project-token', Boolean(target.other.token), target.other.token);

  const managedDir = join(DATA_ROOT, 'source_assets', target.doc.assetId);
  const managedExisted = existsSync(managedDir);
  const deletedChunkIds = (() => {
    const db = openDb();
    const ids = db
      .prepare('SELECT id FROM chunks WHERE asset_id = ?')
      .all(target.doc.assetId)
      .map((r) => r.id);
    db.close();
    return ids;
  })();
  report.deletedChunkCount = deletedChunkIds.length;
  report.managedCopyExisted = managedExisted;

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(600);

  let session = null;
  try {
    session = await openSession('restore-delete-1');
    let driver = session.driver;
    await waitForMount(driver);

    // Before: both sources are retrievable.
    const beforeQuery = await invoke(driver, 'knowledgebase_query', {
      id: target.doc.kb,
      query: target.doc.token,
    });
    check(
      'before-delete-deleted-token-retrievable',
      Array.isArray(beforeQuery?.results) && beforeQuery.results.length > 0,
      `${beforeQuery?.results?.length} result(s)`,
    );
    check(
      'before-delete-target-is-in-results',
      (beforeQuery?.results || []).some(
        (r) => r.id === target.doc.id || r.assetId === target.doc.assetId,
      ),
      'the retrieval must actually include the source this test deletes',
    );
    const siblingBefore = await invoke(driver, 'knowledgebase_query', {
      id: target.doc.kb,
      query: target.sibling.token,
    });
    check(
      'before-delete-sibling-retrievable',
      Array.isArray(siblingBefore?.results) && siblingBefore.results.length > 0,
      `${siblingBefore?.results?.length} result(s)`,
    );
    const otherBefore = await invoke(driver, 'knowledgebase_query', {
      id: (() => {
        const db = openDb();
        const r = db
          .prepare('SELECT knowledge_base_id AS kb FROM knowledge_base_documents WHERE id = ?')
          .get(target.other.id);
        db.close();
        return r?.kb;
      })(),
      query: target.other.token,
    });
    check(
      'before-delete-other-project-retrievable',
      Array.isArray(otherBefore?.results) && otherBefore.results.length > 0,
      `${otherBefore?.results?.length} result(s)`,
    );

    await selectNotebookInUi(driver, target.doc.kb, target.kbName);
    await driver.wait(
      until.elementLocated(
        By.css(`[data-testid="notebook-delete-document"][data-document-id="${target.doc.id}"]`),
      ),
      20000,
      `the restored document "${target.doc.name}" did not render in the Sources panel`,
    );
    await deleteDocumentThroughUi(driver, target.doc.id);
    await sleep(1000);

    const after = (() => {
      const db = openDb();
      const n = (sql, ...p) => Number(scalar(db, sql, ...p) ?? 0);
      const out = {
        document: n('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE id = ?', target.doc.id),
        asset: n('SELECT COUNT(*) AS n FROM assets WHERE id = ?', target.doc.assetId),
        chunks: n('SELECT COUNT(*) AS n FROM chunks WHERE asset_id = ?', target.doc.assetId),
        assetText: n('SELECT COUNT(*) AS n FROM asset_text WHERE asset_id = ?', target.doc.assetId),
        ingestJobs: n('SELECT COUNT(*) AS n FROM ingest_jobs WHERE asset_id = ?', target.doc.assetId),
        chunkEmbeddings: deletedChunkIds.length
          ? Number(
              db
                .prepare(
                  `SELECT COUNT(*) AS n FROM chunk_embeddings WHERE chunk_id IN (${deletedChunkIds
                    .map(() => '?')
                    .join(',')})`,
                )
                .get(...deletedChunkIds).n ?? 0,
            )
          : 0,
        documentEmbeddings: n('SELECT COUNT(*) AS n FROM document_embeddings WHERE source = ?', target.doc.id),
        refTrees: n('SELECT COUNT(*) AS n FROM ref_trees WHERE doc_id = ?', target.doc.id),
        sibling: n('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE id = ?', target.sibling.id),
        otherProject: n('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE id = ?', target.other.id),
      };
      db.close();
      return out;
    })();
    report.afterDelete = after;

    check('deleted-document-row-gone', after.document === 0, String(after.document));
    check('deleted-asset-gone', after.asset === 0, String(after.asset));
    check('deleted-chunks-gone', after.chunks === 0, String(after.chunks));
    check('deleted-asset-text-gone', after.assetText === 0, String(after.assetText));
    check('deleted-ingest-jobs-gone', after.ingestJobs === 0, String(after.ingestJobs));
    check(
      'deleted-chunk-embeddings-gone',
      after.chunkEmbeddings === 0,
      `${deletedChunkIds.length} chunk id(s) captured before the delete`,
    );
    check(
      'deleted-document-embedding-gone',
      after.documentEmbeddings === 0,
      'the derived table is empty after a restore by design; this proves no row was recreated for the source',
    );
    check('deleted-ref-tree-gone', after.refTrees === 0, String(after.refTrees));
    check('sibling-document-retained', after.sibling === 1, String(after.sibling));
    check('other-project-document-retained', after.otherProject === 1, String(after.otherProject));
    check(
      'managed-copy-removed',
      !managedExisted || !existsSync(managedDir),
      managedExisted ? 'managed copy was present before the delete' : 'no managed copy existed (external source)',
    );

    const deletedQuery = await invoke(driver, 'knowledgebase_query', {
      id: target.doc.kb,
      query: target.doc.token,
    });
    const deletedResults = deletedQuery?.results || [];
    check(
      'deleted-source-not-served-as-evidence',
      !deletedResults.some(
        (r) => r.id === target.doc.id || r.assetId === target.doc.assetId,
      ),
      `${deletedResults.length} result(s); none may be the deleted document or its asset`,
    );
    check(
      'retrieval-still-honest-keyword',
      deletedQuery?.usedSemanticSearch === false &&
        !/semantic chunk search/i.test(String(deletedQuery?.info || '')),
      String(deletedQuery?.info || ''),
    );
    const siblingAfter = await invoke(driver, 'knowledgebase_query', {
      id: target.doc.kb,
      query: target.sibling.token,
    });
    check(
      'sibling-still-retrievable',
      Array.isArray(siblingAfter?.results) && siblingAfter.results.length > 0,
      `${siblingAfter?.results?.length} result(s)`,
    );

    const png = await driver.takeScreenshot();
    writeFileSync(join(EVIDENCE_DIR, 'restored-after-deletion.png'), png, 'base64');

    // ── Restart: the deletion is durable ─────────────────────────────────────
    const messagesBefore = (() => {
      const db = openDb();
      const n = Number(scalar(db, 'SELECT COUNT(*) AS n FROM knowledge_base_documents') ?? 0);
      const integrity = scalar(db, 'PRAGMA integrity_check');
      db.close();
      return { documents: n, integrity };
    })();
    report.beforeRestart = messagesBefore;
    await session.stop();
    session = null;
    await sleep(1200);

    session = await openSession('restore-delete-2');
    driver = session.driver;
    await waitForMount(driver);
    const afterRestart = (() => {
      const db = openDb();
      const out = {
        documents: Number(scalar(db, 'SELECT COUNT(*) AS n FROM knowledge_base_documents') ?? 0),
        target: Number(
          scalar(db, 'SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE id = ?', target.doc.id) ?? 0,
        ),
        integrity: scalar(db, 'PRAGMA integrity_check'),
      };
      db.close();
      return out;
    })();
    report.afterRestart = afterRestart;
    check('restart-integrity', afterRestart.integrity === 'ok', String(afterRestart.integrity));
    check('deleted-document-stays-gone-after-restart', afterRestart.target === 0, String(afterRestart.target));
    check(
      'document-count-stable-across-restart',
      afterRestart.documents === messagesBefore.documents,
      `${messagesBefore.documents} -> ${afterRestart.documents}`,
    );
    const restartQuery = await invoke(driver, 'knowledgebase_query', {
      id: target.doc.kb,
      query: target.doc.token,
    });
    const restartResults = restartQuery?.results || [];
    check(
      'deleted-source-still-not-served-after-restart',
      !restartResults.some(
        (r) => r.id === target.doc.id || r.assetId === target.doc.assetId,
      ),
      `${restartResults.length} result(s); none may be the deleted document or its asset`,
    );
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

  await sleep(1000);
  const prodDbHashAfter = sha256File(PROD_DB);
  const prodSnapshotAfter = collectProductionSnapshot();
  const prodDiff = compareProductionSnapshot(prodSnapshotBefore, prodSnapshotAfter);
  check('production-db-untouched', prodDbHashAfter === prodDbHashBefore, `${prodDbHashBefore} -> ${prodDbHashAfter}`);
  check(
    'production-roots-untouched',
    !prodDiff.dataChanged && !prodDiff.localChanged,
    `data ${prodSnapshotBefore.data.digest} local ${prodSnapshotBefore.local.digest}`,
  );

  // Direct no-egress evidence for this run.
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
    check('no-external-provider-request', unexpected.length === 0, JSON.stringify(rows));
    report.providerRowsDuringRun = rows;
  }
  report.production = {
    dbHashBefore: prodDbHashBefore,
    dbHashAfter: prodDbHashAfter,
    snapshotBefore: prodSnapshotBefore,
    snapshotAfter: prodSnapshotAfter,
  };

  report.finishedAt = new Date().toISOString();
  report.assertionCount = assertionCount;
  report.failures = failures;
  report.verdict =
    failures.length === 0 ? 'RESTORE DELETION SEMANTICS PASSED' : 'RESTORE DELETION SEMANTICS FAILED';
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\n${TAG} ${assertionCount} assertion(s), ${failures.length} failure(s)`);
  if (failures.length) process.exit(1);
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack || error}`);
  report.fatal = String(error?.stack || error);
  report.verdict = 'RESTORE DELETION SEMANTICS FAILED';
  try {
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  } catch {
    /* nothing else to do */
  }
  process.exit(1);
});
