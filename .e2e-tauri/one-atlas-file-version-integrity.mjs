/**
 * 2026-11-11 — native artifact-version integrity (Test B, deterministic).
 *
 * The installed failure: two image revisions requested the same display filename
 * and the second overwrote the bytes the first document row and Work Product
 * revision still referenced. This harness drives the REAL application against an
 * isolated synthetic root:
 *   - `knowledgebase_write_library_file` twice with the same filename,
 *   - two document rows with the same DISPLAY name and distinct stored paths,
 *   - one Work Product with two revisions citing the two documents,
 *   - a process restart,
 *   - the schema-table count on the isolated database.
 *
 * It is not a model-quality test and makes no provider request.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openTauriSession, sleep, stopAllOpenSessions } from './lib/tauri-session.mjs';

const APP_EXE = process.env.GNN_APP_EXE;
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(process.cwd(), '.e2e-tauri', 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_file_versions_${process.pid}_${Date.now()}`);
const PROFILE = join(ROOT, 'webview2');
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROD_DB = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const checks = [];
const report = { kind: 'one-atlas-file-version-integrity', appExe: APP_EXE, root: ROOT, checks };

function check(name, pass, detail = '') {
  checks.push({ name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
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

async function open(env) {
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env,
    label: 'file-version-integrity',
    mountTimeoutMs: 180000,
  });
  await waitForMount(session.driver);
  await sleep(800);
  return session;
}

async function main() {
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(PROFILE, { recursive: true });
  const prodBefore = existsSync(PROD_DB) ? sha256(PROD_DB) : null;
  const env = {
    GUNNARS_DATA_DIR: ROOT,
    GUNNARS_DB_PATH: DB_PATH,
    WEBVIEW2_USER_DATA_FOLDER: PROFILE,
  };
  let session = null;
  try {
    session = await open(env);
    const driver = session.driver;
    const project = await invoke(driver, 'project_create', {
      data: { name: 'Version Integrity (synthetic)', status: 'active' },
    });
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'Version Files (synthetic)' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });

    const firstBytes = Buffer.from('first image revision bytes');
    const secondBytes = Buffer.from('second image revision bytes');
    const firstWrite = await invoke(driver, 'knowledgebase_write_library_file', {
      knowledgeBaseId: kb.id,
      fileName: 'Merkt.png',
      base64Content: firstBytes.toString('base64'),
    });
    const secondWrite = await invoke(driver, 'knowledgebase_write_library_file', {
      knowledgeBaseId: kb.id,
      fileName: 'Merkt.png',
      base64Content: secondBytes.toString('base64'),
    });
    check('first and second writes have distinct paths', firstWrite.path !== secondWrite.path, `${firstWrite.path} | ${secondWrite.path}`);
    check(
      'the stored names are unique while the display name is constant',
      firstWrite.fileName === 'Merkt.png' && secondWrite.fileName === 'Merkt (2).png',
      `${firstWrite.fileName} | ${secondWrite.fileName}`
    );
    check('first bytes are intact', readFileSync(firstWrite.path).equals(firstBytes));
    check('second bytes are intact', readFileSync(secondWrite.path).equals(secondBytes));

    const add = async (write, key, content) =>
      invoke(driver, 'knowledgebase_add_document', {
        data: {
          knowledgeBaseId: kb.id,
          name: 'Merkt.png',
          content,
          type: 'text/plain',
          metadata: {
            generated: true,
            format: 'png',
            displayName: 'Merkt.png',
            storedFileName: write.fileName,
            libraryPath: write.path,
            bytes: write.bytes,
            operation: 'image.edit',
            projectId: project.id,
            fileOperationKey: key,
          },
        },
      });
    const doc1 = await add(firstWrite, 'file-op-v1:first', 'first revision');
    const doc2 = await add(secondWrite, 'file-op-v1:second', 'second revision');
    check('two document rows exist with the same display name', doc1.id !== doc2.id && doc1.name === doc2.name, `${doc1.id} | ${doc2.id}`);

    const rows = await invoke(driver, 'knowledgebase_list_documents', { id: kb.id });
    const d1 = rows.find((r) => r.id === doc1.id);
    const d2 = rows.find((r) => r.id === doc2.id);
    check(
      'each document row points at its own physical file',
      d1?.metadata?.libraryPath !== d2?.metadata?.libraryPath &&
        d1?.metadata?.libraryPath === firstWrite.path &&
        d2?.metadata?.libraryPath === secondWrite.path,
      `${d1?.metadata?.libraryPath} | ${d2?.metadata?.libraryPath}`
    );
    check('neither referenced file is missing', existsSync(d1.metadata.libraryPath) && existsSync(d2.metadata.libraryPath));

    const artifact = await invoke(driver, 'artifact_create', {
      data: {
        projectId: project.id,
        title: 'Skrá — Merkt.png',
        artifactType: 'freeform_professional',
        templateKey: 'file_version_integrity',
        blocks: [{ id: 'p1', type: 'paragraph', text: 'Revision one' }],
        sourceManifest: [{ sourceType: 'source', sourceId: doc1.id, label: 'Merkt.png (rev 1)' }],
        createdBy: 'user',
      },
    });
    const revised = await invoke(driver, 'artifact_update', {
      data: {
        id: artifact.summary.id,
        baseRevisionId: artifact.revision.id,
        blocks: [{ id: 'p1', type: 'paragraph', text: 'Revision two' }],
        changeSummary: 'Re-marked image',
        sourceManifest: [{ sourceType: 'source', sourceId: doc2.id, label: 'Merkt.png (rev 2)' }],
        createdBy: 'user',
      },
    });
    const revisions = await invoke(driver, 'artifact_revision_list', { artifactId: artifact.summary.id });
    revisions.sort((a, b) => (a.revisionNumber ?? a.revision_number ?? 0) - (b.revisionNumber ?? b.revision_number ?? 0));
    check('the Work Product has two revisions', revisions.length === 2, `${revisions.length}`);
    check('revision 1 still cites document 1', JSON.stringify(revisions[0].sourceManifest ?? revisions[0].source_manifest ?? []).includes(doc1.id));
    check('revision 2 cites document 2', JSON.stringify(revisions[1].sourceManifest ?? revisions[1].source_manifest ?? []).includes(doc2.id));
    report.artifact = { id: artifact.summary.id, revisions: revisions.map((r) => r.id) };

    await session.stop?.();
    session = null;
    await sleep(1200);

    session = await open(env);
    const driver2 = session.driver;
    const rowsAfter = await invoke(driver2, 'knowledgebase_list_documents', { id: kb.id });
    const a1 = rowsAfter.find((r) => r.id === doc1.id);
    const a2 = rowsAfter.find((r) => r.id === doc2.id);
    check('both document rows survive the restart', !!a1 && !!a2);
    check(
      'both stored files survive the restart with their original bytes',
      existsSync(firstWrite.path) &&
        existsSync(secondWrite.path) &&
        readFileSync(firstWrite.path).equals(firstBytes) &&
        readFileSync(secondWrite.path).equals(secondBytes)
    );
    const detailAfter = await invoke(driver2, 'artifact_get', { id: artifact.summary.id });
    const revisionsAfter = await invoke(driver2, 'artifact_revision_list', { artifactId: artifact.summary.id });
    revisionsAfter.sort((a, b) => (a.revisionNumber ?? a.revision_number ?? 0) - (b.revisionNumber ?? b.revision_number ?? 0));
    check('the Work Product and both revisions survive the restart', revisionsAfter.length === 2 && detailAfter?.summary?.id === artifact.summary.id);
    check(
      'the first revision still cites the first document after restart',
      JSON.stringify(revisionsAfter[0].sourceManifest ?? revisionsAfter[0].source_manifest ?? []).includes(doc1.id)
    );

    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    const userTables = tables.filter((n) => !n.startsWith('sqlite_'));
    const schema = db.prepare('PRAGMA user_version').get();
    const integrity = db.prepare('PRAGMA integrity_check').get();
    db.close();
    report.schema = { totalTables: tables.length, userTables: userTables.length, internal: tables.filter((n) => n.startsWith('sqlite_')), userVersion: schema?.user_version, integrity: Object.values(integrity ?? {})[0] };
    check('schema table inventory is 82 total / 81 user + sqlite_sequence', tables.length === 82 && userTables.length === 81 && tables.includes('sqlite_sequence'), JSON.stringify(report.schema));
    check('isolated database integrity is ok', String(Object.values(integrity ?? {})[0] ?? '') === 'ok');

    const prodAfter = existsSync(PROD_DB) ? sha256(PROD_DB) : null;
    check('production database untouched', prodBefore === prodAfter, `${prodBefore} -> ${prodAfter}`);
    report.production = { path: PROD_DB, before: prodBefore, after: prodAfter };
  } finally {
    await stopAllOpenSessions({ cleanupTimeoutMs: 20000 }).catch(() => {});
    await session?.stop?.().catch(() => {});
    report.finishedAt = new Date().toISOString();
    report.assertions = { total: checks.length, failed: checks.filter((c) => !c.pass).length };
    writeFileSync(
      join(process.cwd(), 'docs', 'acceptance-evidence', '2026-11-11-file-workflow-corrections', 'native-version-integrity.json'),
      JSON.stringify(report, null, 2)
    );
    console.log(`[file-version-integrity] ${checks.filter((c) => c.pass).length}/${checks.length}`);
  }
  if (checks.some((c) => !c.pass)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
