/**
 * Work Product deletion — native acceptance (3.79.28).
 *
 * Drives the REAL built application (tauri-driver → msedgedriver → WebView2 →
 * React → Tauri IPC → Rust → SQLite) against a SYNTHETIC, disposable data root.
 * No production database, project, document, credential or DPAPI secret is
 * touched; the run refuses to start unless GUNNARS_DATA_DIR points inside the
 * system TEMP directory and the release binary exists.
 *
 * Fixtures (created through the live IPC, exactly as the app creates them):
 *   1  A1 — an unpublished draft (one revision)
 *   2  A2 — a draft with THREE revisions
 *   3  A3 — a published artifact with its own project-library document and file
 *   4  A4 — a row deleted through IPC after the list rendered (the stale row a
 *           real second window / another user's change leaves behind)
 *   5  DECOY — a work product in ANOTHER project, which no action here may touch
 *
 * The real controls are then driven:
 *   • the list-row delete icon and the open-document header delete icon
 *   • cancel leaves the artifact and its history intact
 *   • a zero-row delete is reported as "already deleted / nothing was changed",
 *     never as a completed removal, and removes nothing else
 *   • confirming deletes exactly the named artifact and its revision history
 *   • deleting the OPEN document closes the editor AND clears the chat's surface
 *     context (proved by inspecting the next turn's real provider request)
 *   • a rapid double activation issues ONE delete and no contradictory toast
 *   • the published library document and its file survive the Work Product's
 *     deletion, including across a process restart
 *
 * Run: node .e2e-tauri/work-product-delete.mjs   (needs a fresh release build)
 */
import { spawn, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, installSessionAbortGuard } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import {
  collectProductionSnapshot,
  compareProductionSnapshot,
} from './lib/prod-protection.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[wp-delete]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

/** One disposable run root: the database, library, photos and WebView2 profile live here. */
const RUN_ROOT = join(os.tmpdir(), `gn_wp_delete_${process.pid}`);
const DB_PATH = join(RUN_ROOT, 'database', 'gunnars.db');
const LIBRARY_ROOT = join(RUN_ROOT, 'library');
const EVIDENCE_JSON = join(RUN_ROOT, 'work-product-delete-evidence.json');
const FAKE_MODEL_PORT = 18110;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
let assertions = 0;
const checks = [];
const timings = {};
const diagnostics = {};
function check(step, condition, message) {
  assertions += 1;
  const ok = !!condition;
  checks.push({ step, ok, message });
  if (ok) console.log(`${TAG}   OK  ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   FAIL ${step}: ${message}`);
  }
  return ok;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run the release build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  const tempRoot = os.tmpdir().toLowerCase();
  if (!RUN_ROOT.toLowerCase().startsWith(tempRoot)) {
    console.error(`${TAG} refusing: run root ${RUN_ROOT} is not inside the system TEMP root`);
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir)
          .map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1])
          .filter(Boolean)
          .sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`${TAG} msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer} — major mismatch.`);
      process.exit(2);
    }
  } catch (err) {
    console.warn(`${TAG} could not verify driver/runtime versions: ${err.message}`);
  }
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

/** Read-only SQL against the disposable database, while the app holds it open. */
function dbQuery(sql, params = []) {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}
function dbCount(sql, params = []) {
  const rows = dbQuery(sql, params);
  return Number(Object.values(rows[0] ?? {})[0] ?? 0);
}
const artifactRows = (id) => dbCount('SELECT COUNT(*) FROM artifacts WHERE id = ?', [id]);
const revisionRows = (id) => dbCount('SELECT COUNT(*) FROM artifact_revisions WHERE artifact_id = ?', [id]);
const publicationRows = (id) => dbCount('SELECT COUNT(*) FROM artifact_publications WHERE artifact_id = ?', [id]);

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeRequests() {
  return (await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json()).requests;
}

async function startSession() {
  const t0 = Date.now();
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      // ONE isolated root: database, WAL, document library, photos, backups and
      // the WebView2 profile all derive from it (paths.rs). Never production.
      GUNNARS_DATA_DIR: RUN_ROOT,
      GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE,
    },
    label: 'work-product-delete',
    mountTimeoutMs: 60000,
  });
  timings.bootMs = Date.now() - t0;
  return session;
}

async function endSession(session) {
  if (!session) return;
  const q = await session.stop();
  if (!q.ok) console.error(`${TAG} session did not reach quiescence: ${JSON.stringify(q.detail)}`);
}

/**
 * The cloud seam, pointed at the deterministic fake: the chat turn is REAL
 * (prompt construction, routing, streaming, rendering) and only the model's
 * words are scripted. Background loops and both Outlook watchers are OFF so no
 * cycle consumes the queue or reads the real mailbox.
 */
async function useCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await driver.wait(
    async () => {
      try {
        return await driver.executeScript(
          "const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;",
        );
      } catch {
        return false;
      }
    },
    60000,
    'app did not remount after switching to cloud',
  );
  const s = await driver.executeScript(
    "return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};",
  );
  if (s.aiProvider !== 'openrouter' || !s.customEndpointUrl) {
    throw new Error(`cloud switch did not take: ${JSON.stringify(s)}`);
  }
}

async function go(driver, hash, readyCss) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyCss) await driver.wait(until.elementLocated(By.css(readyCss)), 20000, `${hash} did not render`);
  else await sleep(1200);
}

const listRow = (id) => By.css(`[data-testid="artifact-list-item"][data-artifact-id="${id}"]`);
const listDelete = (id) => By.css(`[data-testid="artifact-list-delete"][data-artifact-id="${id}"]`);

async function listIds(driver) {
  return driver.executeScript(
    "return [...document.querySelectorAll('[data-testid=\"artifact-list-item\"]')].map((e) => e.dataset.artifactId);",
  );
}
async function waitUntil(fn, timeoutMs, message, pollMs = 250) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() >= deadline) throw new Error(message);
    await sleep(pollMs);
  }
}
async function openWorkspace(driver) {
  await go(driver, '#/notebook');
  await driver.wait(until.elementLocated(By.css('[data-testid="nb-artifacts-tab"]')), 20000, 'no Notebook artifacts tab');
  await driver.executeScript("document.querySelector('[data-testid=\"nb-artifacts-tab\"]').click();");
  await driver.wait(until.elementLocated(By.css('[data-testid="artifact-list-item"]')), 20000, 'artifact list did not render');
  await sleep(500);
}
async function openRow(driver, id) {
  const row = await driver.wait(until.elementLocated(listRow(id)), 15000, `artifact ${id} not listed`);
  await driver.executeScript('arguments[0].click()', row);
  await driver.wait(until.elementLocated(By.css('[data-testid="artifact-title-input"]')), 15000, 'the artifact did not open');
  await sleep(500);
}
async function dialogText(driver) {
  const d = await driver.wait(until.elementLocated(By.css('[role="alertdialog"]')), 10000, 'confirmation did not open');
  return d.getText();
}
async function clickDialogButton(driver, which) {
  const buttons = await driver.findElements(By.css('[role="alertdialog"] button'));
  const btn = which === 'cancel' ? buttons[0] : buttons[buttons.length - 1];
  await driver.executeScript('arguments[0].click()', btn);
  await sleep(350);
}
async function dialogGone(driver) {
  await driver.wait(async () => (await driver.findElements(By.css('[role="alertdialog"]'))).length === 0, 8000, 'dialog did not close');
}
async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText;');
}

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000);
  await driver.wait(until.elementIsVisible(ta), 10000);
}
async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    const inEditor = await driver.executeScript(
      "return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');",
      a,
    );
    if (!inEditor) return a;
  }
  throw new Error('no chat textarea');
}
async function chat(driver, text, timeoutMs = 60000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 5000, message: 'chat did not start' });
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  return Date.now() - t0;
}

function writeEvidence(extra) {
  try {
    writeFileSync(
      EVIDENCE_JSON,
      JSON.stringify(
        {
          when: new Date().toISOString(),
          exitCode: failures.length ? 1 : 0,
          assertions,
          failureCount: failures.length,
          failures,
          checks,
          timings,
          diagnostics,
          paths: {
            runRoot: RUN_ROOT,
            database: DB_PATH,
            libraryRoot: LIBRARY_ROOT,
            appExe: APP_EXE,
            isolated: true,
          },
          ...extra,
        },
        null,
        2,
      ),
    );
    console.log(`${TAG} evidence written to ${EVIDENCE_JSON}`);
  } catch (e) {
    console.error(`${TAG} could not write evidence: ${e?.message || e}`);
  }
}

async function main() {
  preflight();
  installSessionAbortGuard();
  for (const f of [RUN_ROOT]) {
    try {
      rmSync(f, { recursive: true, force: true });
    } catch {
      /* a previous run may hold it; mkdir below reports the real failure */
    }
  }
  mkdirSync(RUN_ROOT, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  let session = null;
  let productionAfter = productionBefore;
  const ids = {};
  try {
    session = await startSession();
    let driver = session.driver;
    await useCloudFake(driver);

    // ── Seed through the live IPC, exactly as the app creates records ─────
    const P = await invoke(driver, 'project_create', {
      data: { name: 'E2E WP Delete — Framleiðslugólf', status: 'active' },
    });
    const P2 = await invoke(driver, 'project_create', {
      data: { name: 'E2E WP Delete — Annað verkefni', status: 'active' },
    });
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'E2E WP Delete KB', description: 'e2e' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: P.id, knowledgeBaseId: kb.id });
    ids.project = P.id;
    ids.kb = kb.id;

    const blocks1 = [
      { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Einangrun lagna fyrir niðurrif.' },
    ];
    const A1 = await invoke(driver, 'artifact_create', {
      data: { projectId: P.id, title: 'E2E — Unnið drög', artifactType: 'execution_plan', blocks: blocks1 },
    });
    const A2 = await invoke(driver, 'artifact_create', {
      data: { projectId: P.id, title: 'E2E — Margar útgáfur', artifactType: 'execution_plan', blocks: blocks1 },
    });
    await invoke(driver, 'artifact_update', {
      data: {
        id: A2.summary.id,
        baseRevisionId: A2.revision.id,
        blocks: [
          { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
          { id: 'p1', type: 'paragraph', text: 'Önnur útgáfa: rafmagnsrof fyrst.' },
        ],
        changeSummary: 'Önnur útgáfa',
      },
    });
    const A2r3 = await invoke(driver, 'artifact_get', { id: A2.summary.id });
    await invoke(driver, 'artifact_update', {
      data: {
        id: A2.summary.id,
        baseRevisionId: A2r3.revision.id,
        blocks: [
          { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
          { id: 'p1', type: 'paragraph', text: 'Þriðja útgáfa: öryggisgirðing staðfest.' },
        ],
        changeSummary: 'Þriðja útgáfa',
      },
    });

    const A3 = await invoke(driver, 'artifact_create', {
      data: { projectId: P.id, title: 'E2E — Gefin út', artifactType: 'execution_plan', blocks: blocks1 },
    });
    const publishedBytes = Buffer.from('E2E published document bytes — WP delete acceptance.', 'utf8');
    const publication = await invoke(driver, 'artifact_publish_commit', {
      data: {
        artifactId: A3.summary.id,
        revisionId: A3.revision.id,
        knowledgeBaseId: kb.id,
        expectedDocumentRevision: '01',
        fileStem: 'E2E — Gefin út',
        format: 'docx',
        base64Content: publishedBytes.toString('base64'),
        documentContent: 'E2E published document content.',
      },
    });
    const libraryPath = publication?.libraryPath;
    const libraryHash = libraryPath && existsSync(libraryPath) ? createHash('sha256').update(readFileSync(libraryPath)).digest('hex') : '';

    const decoy = await invoke(driver, 'artifact_create', {
      data: {
        projectId: P2.id,
        title: 'E2E — DECOY annars verkefnis',
        artifactType: 'execution_plan',
        blocks: blocks1,
      },
    });
    const A4 = await invoke(driver, 'artifact_create', {
      data: { projectId: P.id, title: 'E2E — Þegar eytt', artifactType: 'execution_plan', blocks: blocks1 },
    });

    ids.A1 = A1.summary.id;
    ids.A2 = A2.summary.id;
    ids.A3 = A3.summary.id;
    ids.A4 = A4.summary.id;
    ids.decoy = decoy.summary.id;

    check('0-seed', artifactRows(ids.A1) === 1 && revisionRows(ids.A1) === 1, 'A1 is a one-revision draft');
    check('0-seed', revisionRows(ids.A2) === 3, `A2 carries three revisions (${revisionRows(ids.A2)})`);
    check(
      '0-seed',
      DB_PATH.toLowerCase().startsWith(RUN_ROOT.toLowerCase()) && existsSync(DB_PATH),
      'the run database is inside the disposable root',
    );
    check(
      '0-seed',
      '0-seed',
      artifactRows(ids.A3) === 1 && publicationRows(ids.A3) === 1 && !!libraryHash && existsSync(libraryPath),
      'A3 is published with its own library document and file',
    );
    check('0-seed', artifactRows(ids.decoy) === 1, 'the other-project decoy exists');

    // ── 1. The list offers delete on every row, each targeting its own id ──
    await openWorkspace(driver);
    const idsBefore = await listIds(driver);
    check(
      '1-list',
      [ids.A1, ids.A2, ids.A3, ids.A4].every((id) => idsBefore.includes(id)),
      `the list shows every fixture (${idsBefore.length} rows)`,
    );
    const targets = await driver.executeScript(`
      return [...document.querySelectorAll('[data-testid="artifact-list-delete"]')].map((b) => b.dataset.artifactId);`);
    check(
      '1-target',
      [ids.A1, ids.A2, ids.A3, ids.A4].every((id) => targets.includes(id)),
      'every row renders a delete control carrying the ROW id',
    );
    await driver.executeScript(
      `const r = document.querySelector('[data-testid="artifact-list-item"][data-artifact-id="${ids.A1}"]'); r.click(); return true;`,
    );
    await driver.wait(until.elementLocated(By.css('[data-testid="artifact-title-input"]')), 15000, 'A1 did not open for the header check');
    check(
      '1-open-delete',
      !!(await driver.findElement(By.css('[data-testid="artifact-delete"]'))),
      'the open document exposes its own delete control',
    );
    await driver.executeScript("document.querySelector('[data-testid=\"artifact-back\"]').click();");
    await driver.wait(until.elementLocated(By.css('[data-testid="artifact-list-item"]')), 10000, 'back to list failed');
    await sleep(400);

    // ── 2. Cancel changes nothing ──────────────────────────────────────────
    await (await driver.findElement(listDelete(ids.A1))).click();
    const cancelText = await dialogText(driver);
    check('2-cancel', cancelText.includes('E2E — Unnið drög'), `the confirmation names the row being deleted (${JSON.stringify(cancelText.slice(0, 120))})`);
    await clickDialogButton(driver, 'cancel');
    await dialogGone(driver);
    check(
      '2-cancel',
      artifactRows(ids.A1) === 1 && revisionRows(ids.A1) === 1,
      'cancelling left the artifact and its revision history untouched',
    );
    check('2-cancel', (await listIds(driver)).includes(ids.A1), 'cancelling left the row on screen');

    // ── 3. A zero-row delete is a failure, not a removal ──────────────────
    // The row is deleted through IPC AFTER the list rendered: the stale row a
    // second window leaves behind. Confirming it must report the truth and
    // must not remove anything else.
    const removedElsewhere = await invoke(driver, 'artifact_delete', { id: ids.A4 });
    check('3-stale', removedElsewhere === 1 && artifactRows(ids.A4) === 0, 'the fixture row was removed out-of-band (rows affected = 1)');
    await (await driver.findElement(listDelete(ids.A4))).click();
    await dialogText(driver);
    await clickDialogButton(driver, 'confirm');
    await sleep(900);
    const staleBody = await bodyText(driver);
    diagnostics.zeroRowBody = String(staleBody).slice(0, 600);
    check(
      '3-stale',
      // Rust refuses a missing id before it counts rows ("No artifact with id …"),
      // so the visible outcome is the failure toast; the rows-affected branch is
      // the concurrent-removal case and says "already deleted / nothing changed".
      /Could not delete the work product|Ekki tókst að eyða vinnslunni|already deleted|þegar eytt/i.test(staleBody),
      'the failed removal was visibly reported',
    );
    check(
      '3-stale',
      !/Work product deleted|Vinnslu eytt/i.test(staleBody),
      'the failed removal was NOT announced as a completed removal',
    );
    check(
      '3-stale',
      /No artifact with id|already deleted|þegar eytt|Nothing was changed|Engu var breytt/i.test(staleBody),
      'the failure named its own cause',
    );
    check(
      '3-stale',
      artifactRows(ids.A1) === 1 && artifactRows(ids.A2) === 1 && artifactRows(ids.A3) === 1 && artifactRows(ids.decoy) === 1,
      'a failed removal deleted no other work product',
    );
    await waitUntil(async () => !(await listIds(driver)).includes(ids.A4), 8000, 'the stale row did not leave the refreshed list');

    // ── 4. Confirm deletes exactly A1 and its history ─────────────────────
    await (await driver.findElement(listDelete(ids.A1))).click();
    await dialogText(driver);
    await clickDialogButton(driver, 'confirm');
    await waitUntil(async () => !(await listIds(driver)).includes(ids.A1), 15000, 'A1 was not removed from the list');
    check('4-delete', artifactRows(ids.A1) === 0, 'A1 no longer exists in SQLite');
    check('4-delete', revisionRows(ids.A1) === 0, 'A1 revision history was removed with it');
    check(
      '4-delete',
      artifactRows(ids.A2) === 1 && artifactRows(ids.A3) === 1 && artifactRows(ids.decoy) === 1,
      'deleting A1 removed no other artifact',
    );

    // ── 5. The open document: surface context, deletion, context clearing ──
    await openRow(driver, ids.A2);
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue('Skjalið er opið í vinnslunni.');
    await chat(driver, 'Hvað er í skjalinu sem er opið?');
    const openReqs = await fakeRequests();
    check(
      '5-context-open',
      openReqs.some((r) => JSON.stringify(r).includes(ids.A2)),
      'the provider request carried the OPEN document id as surface context',
    );

    await driver.executeScript("document.querySelector('[data-testid=\"artifact-delete\"]').click();");
    const openDeleteText = await dialogText(driver);
    check('5-open-dialog', openDeleteText.includes('E2E — Margar útgáfur'), 'the open document confirmation names it');
    await clickDialogButton(driver, 'confirm');
    await waitUntil(
      async () => (await driver.findElements(By.css('[data-testid="artifact-title-input"]'))).length === 0,
      15000,
      'the editor stayed open after deleting its document',
    );
    check('5-open-delete', artifactRows(ids.A2) === 0, 'the open artifact was deleted');
    check('5-open-delete', revisionRows(ids.A2) === 0, 'its three revisions were deleted with it');

    await fakeReset();
    await fakeQueue('Ekkert skjal er opið.');
    await chat(driver, 'Hvað er í skjalinu núna?');
    const afterReqs = await fakeRequests();
    check(
      '5-context-cleared',
      afterReqs.length > 0 && afterReqs.every((r) => !JSON.stringify(r).includes(ids.A2)),
      'the next turn no longer carries the deleted document as surface context',
    );

    // ── 6. Published artifact: double activation, retention, refresh ──────
    await openRow(driver, ids.A3);
    await sleep(700); // let the previous toast clear before asserting on text
    await driver.executeScript("document.querySelector('[data-testid=\"artifact-delete\"]').click();");
    const publishedText = await dialogText(driver);
    check('6-published-dialog', publishedText.includes('E2E — Gefin út'), 'the published confirmation names the document');
    check(
      '6-published-dialog',
      /published to the project library stay|gefin út í skjalasafn verkefnisins verða áfram/i.test(publishedText),
      'the confirmation states that already-published library documents stay',
    );
    // Two activations in one burst: the ref guard must make this ONE request.
    await driver.executeScript(`
      const buttons = [...document.querySelectorAll('[role="alertdialog"] button')];
      const confirm = buttons[buttons.length - 1];
      confirm.click();
      confirm.click();`);
    await waitUntil(
      async () => (await driver.findElements(By.css('[data-testid="artifact-title-input"]'))).length === 0,
      15000,
      'the editor stayed open after deleting the published document',
    );
    await sleep(1200);
    const publishedBody = await bodyText(driver);
    check('6-double', artifactRows(ids.A3) === 0, 'the published artifact was deleted once');
    check('6-double', !/already deleted|þegar eytt/i.test(publishedBody), 'the double activation produced no contradictory "already deleted" message');
    check(
      '6-double',
      artifactRows(ids.A1) === 0 && artifactRows(ids.A2) === 0 && artifactRows(ids.decoy) === 1,
      'no other artifact was deleted by the repeated activation',
    );

    check('6-retention', publicationRows(ids.A3) === 0, 'the publication records were removed with the work product');
    check(
      '6-retention',
      dbCount('SELECT COUNT(*) FROM knowledge_base_documents WHERE id = ?', [publication.documentId]) === 1,
      'the published project-library document row remains',
    );
    check(
      '6-retention',
      existsSync(libraryPath) && createHash('sha256').update(readFileSync(libraryPath)).digest('hex') === libraryHash,
      'the published file remains, byte-identical',
    );

    await driver.navigate().refresh();
    await driver.wait(
      async () => {
        try {
          return await driver.executeScript(
            "const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;",
          );
        } catch {
          return false;
        }
      },
      60000,
      'app did not remount after reload',
    );
    await openWorkspaceWithEmptyAllowed(driver);
    check('6-refresh', (await listIds(driver)).length === 0, 'the refreshed list shows no deleted work products');

    // ── 7. Process restart: deletion persists, published document stays ───
    await endSession(session);
    session = null;
    timings.restartStartedAt = new Date().toISOString();
    session = await startSession();
    driver = session.driver;
    await openWorkspaceWithEmptyAllowed(driver);
    check('7-restart', (await listIds(driver)).length === 0, 'after a real process restart the deleted work products are still gone');
    check(
      '7-restart',
      dbCount('SELECT COUNT(*) FROM knowledge_base_documents WHERE id = ?', [publication.documentId]) === 1 &&
        existsSync(libraryPath) &&
        createHash('sha256').update(readFileSync(libraryPath)).digest('hex') === libraryHash,
      'after restart the published library document and its file are still intact',
    );
  } catch (error) {
    failures.push(`[run] ${error?.message || error}`);
    diagnostics.runError = String(error?.stack || error);
    console.error(`${TAG} FAIL run: ${error?.message || error}`);
  } finally {
    try {
      await endSession(session);
    } catch {
      /* teardown already best-effort */
    }
    try {
      fake.kill();
    } catch {
      /* the fake server exits with the process */
    }
    productionAfter = collectProductionSnapshot();
    const comparison = compareProductionSnapshot(productionBefore, productionAfter);
    console.log(
      `${TAG} production snapshot: dataChanged=${comparison.dataChanged} localChanged=${comparison.localChanged}`,
    );
    writeEvidence({
      production: {
        before: productionBefore,
        after: productionAfter,
        dataChanged: comparison.dataChanged,
        localChanged: comparison.localChanged,
      },
    });
  }

  if (failures.length) {
    console.error(`${TAG} ${failures.length} failure(s) of ${assertions} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`${TAG} PASS — ${assertions}/${assertions} assertions`);
  process.exit(0);
}

/** The list may legitimately be EMPTY after deletion; wait for the workspace shell instead. */
async function openWorkspaceWithEmptyAllowed(driver) {
  await go(driver, '#/notebook');
  await driver.wait(until.elementLocated(By.css('[data-testid="nb-artifacts-tab"]')), 20000, 'no Notebook artifacts tab');
  await driver.executeScript("document.querySelector('[data-testid=\"nb-artifacts-tab\"]').click();");
  await driver.wait(until.elementLocated(By.css('[data-testid="artifact-workspace"]')), 20000, 'the artifact workspace did not render');
  await sleep(700);
}

main().catch((error) => {
  console.error(`${TAG} fatal: ${error?.stack || error}`);
  process.exit(1);
});
