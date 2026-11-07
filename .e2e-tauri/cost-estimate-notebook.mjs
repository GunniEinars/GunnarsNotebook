/**
 * Cost-estimate → Notebook persistence acceptance (2026-11-07).
 *
 * The confirmed defect: `cost_estimate_save_to_notebook` INSERT/UPDATEed
 * `knowledge_bases.document_count`, a column that has never existed in the
 * schema. A new cost notebook could not be created at all, and an existing one
 * would deadlock because the shared database guard was held across
 * `knowledgebase_add_document`.
 *
 * This harness drives the REAL built binary on a disposable data root, uses the
 * REAL native command and reads actual SQLite state back through the app's own
 * commands. It proves:
 *
 *   1. the shipped `{ data: id }` argument shape is rejected by the command;
 *   2. the declared `costEstimateId` saves one versioned document into a
 *      project-scoped notebook linked to that project;
 *   3. Project Knowledge and the Notebook UI show the derived count/document;
 *   4. the saved content and estimate provenance are readable;
 *   5. a second project gets its own notebook and never writes into a
 *      same-named notebook owned by another project;
 *   6. an unknown estimate is refused and writes nothing;
 *   7. state survives a process restart;
 *   8. deleting the document drops the canonical count;
 *   9. one save creates exactly one document (no hidden duplicate).
 *
 * The fixture is synthetic. No production database, profile or provider is
 * touched. No model is called.
 *
 * Run: node .e2e-tauri/cost-estimate-notebook.mjs
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, installSessionAbortGuard, sleep } from './lib/tauri-session.mjs';

const { By, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[cost-estimate-notebook]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const RUN_DIR = join(os.tmpdir(), `gn_cost_estimate_notebook_${process.pid}_${Date.now()}`);
const DB_PATH = join(RUN_DIR, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(RUN_DIR, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-06-post-upgrade-stabilization');

const PROJECT_A = 'Cost Estimate Project Alpha';
const PROJECT_B = 'Cost Estimate Project Beta';
const TITLE_A = 'Útboðsáætlun M-Hús';
const TITLE_B = 'Beta áætlun';
const NOTEBOOK_A = `${PROJECT_A} - Cost Estimates`;
const NOTEBOOK_B = `${PROJECT_B} - Cost Estimates`;
const GRAND_TOTAL = 486_500_000;

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedDataRoot: RUN_DIR,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fixture: { PROJECT_A, PROJECT_B, TITLE_A, TITLE_B, NOTEBOOK_A, NOTEBOOK_B, GRAND_TOTAL },
  checks: results,
  ids: {},
  counts: {},
};

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

const bridge = `const cb = arguments[arguments.length - 1];
  const t = window.__TAURI__;
  const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
              (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
  if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
  Promise.resolve(inv(arguments[0], arguments[1]))
    .then((r) => cb({ ok: r }))
    .catch((e) => cb({ __e2e_error: String(e) }));`;

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(bridge, cmd, args);
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function invokeExpectError(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(bridge, cmd, args);
  if (res && res.__e2e_error) return res.__e2e_error;
  throw new Error(`expected ${cmd} to fail, but it returned ${JSON.stringify(res?.ok)}`);
}

async function waitFor(predicate, timeoutMs, label, pollMs = 250) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (await predicate()) return true;
    } catch {
      /* retry */
    }
    await sleep(pollMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms: ${label}`);
}

async function waitForMount(driver) {
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app UI did not mount'
  );
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(400);
}

async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText;');
}

function estimatePayload(projectId, title, version) {
  return {
    projectId,
    title,
    version,
    status: 'imported',
    currency: 'ISK',
    grandTotal: GRAND_TOTAL,
    sheetCount: 2,
    rowCount: 5,
    itemCount: 7,
    dataJson: JSON.stringify({
      sheets: [
        {
          name: 'Safnblað',
          role: 'summary',
          rows: [
            {
              code: '01.001',
              description: 'Steypa í botnplötu',
              quantity: 1,
              unit: 'heild',
              unitPrice: GRAND_TOTAL,
              lineTotal: GRAND_TOTAL,
            },
          ],
        },
      ],
      source: 'synthetic acceptance fixture — not production data',
    }),
    notes: 'Synthetic acceptance estimate. Not a production number.',
  };
}

async function clickKnowledgeTab(driver) {
  const tab = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[@role='tab' and (contains(normalize-space(.), 'Þekking') or contains(normalize-space(.), 'Knowledge'))]"
      )
    ),
    20000,
    'Knowledge tab not found'
  );
  await waitFor(
    async () => /\b[1-9]\d*\b/.test(await tab.getText()),
    20000,
    'Knowledge tab never showed a loaded linked-notebook count'
  );
  try {
    await tab.click();
  } catch {
    await driver.executeScript('arguments[0].click();', tab);
  }
  await waitFor(
    async () => {
      const text = await bodyText(driver);
      return text.includes('Tengd söfn') || text.includes('Linked Libraries');
    },
    25000,
    'Knowledge panel did not render'
  );
}

async function countTextFor(driver, kbName) {
  const el = await driver.wait(
    until.elementLocated(
      By.xpath(`//h4[normalize-space(.)=${JSON.stringify(kbName)}]/following-sibling::p[1]`)
    ),
    15000,
    `document count for "${kbName}" not rendered`
  );
  return (await el.getText()).trim();
}

function saysCount(text, n) {
  return new RegExp(`(^|\\s)${n}\\s+(skjöl|skjal|documents?|document)(\\s|$)`, 'i').test(text);
}

async function selectNotebookInUi(driver, kbId) {
  await driver.executeScript(`
    localStorage.setItem('kb-selection', JSON.stringify({
      state: { selectedKbId: ${JSON.stringify(kbId)}, activeAnalysisRequestId: null },
      version: 1,
    }));
  `);
  await driver.executeScript("window.location.hash = '#/notebook';");
  await driver.navigate().refresh();
  await waitForMount(driver);

  // A notebook linked to a project opens on the PROJECT scope. The Sources panel
  // (documents, view and delete controls) lives in "My library".
  const libraryToggle = await driver.wait(
    until.elementLocated(By.css('[data-testid="nb-my-library"]')),
    25000,
    'notebook library toggle did not render'
  );
  await driver.executeScript('arguments[0].click()', libraryToggle);
  await sleep(800);
  await waitFor(
    async () => (await bodyText(driver)).includes(TITLE_A),
    25000,
    'the saved cost document is not listed in the Notebook'
  );
}

async function openSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: RUN_DIR,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
      GNN_LLAMA_BASE_URL: 'http://127.0.0.1:9',
      GNN_VISION_BASE_URL: 'http://127.0.0.1:9',
    },
    label,
    mountTimeoutMs: 90000,
  });
}

async function notebookDocuments(driver, kbId) {
  return invoke(driver, 'knowledgebase_list_documents', { id: kbId });
}

async function linked(driver, projectId) {
  return invoke(driver, 'project_get_linked_knowledge_bases', { id: projectId });
}

async function allNotebooks(driver) {
  return invoke(driver, 'knowledgebase_list');
}

async function saveToNotebook(driver, estimateId) {
  return invoke(driver, 'cost_estimate_save_to_notebook', { costEstimateId: estimateId });
}

async function deleteDocumentThroughUi(driver, docId) {
  const btn = await driver.wait(
    until.elementLocated(
      By.css(`[data-testid="notebook-delete-document"][data-document-id="${docId}"]`)
    ),
    20000,
    `delete control for ${docId} not found`
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  const confirm = await driver.wait(
    until.elementLocated(By.xpath("//*[@role='alertdialog']//button[last()]")),
    15000,
    'delete confirmation not found'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await driver.wait(async () => {
    const els = await driver.findElements(
      By.css(`[data-testid="notebook-delete-document"][data-document-id="${docId}"]`)
    );
    return els.length === 0;
  }, 20000, `document ${docId} still rendered after delete`);
}

async function main() {
  preflight();
  installSessionAbortGuard();
  mkdirSync(join(RUN_DIR, 'database'), { recursive: true });
  mkdirSync(WEBVIEW_PROFILE, { recursive: true });

  let session = null;
  try {
    session = await openSession('cost-estimate-notebook-1');
    let driver = session.driver;
    await waitForMount(driver);

    // ── fixture: two projects, a foreign same-named notebook, two estimates ──
    const alpha = await invoke(driver, 'project_create', {
      data: { name: PROJECT_A, status: 'active' },
    });
    const beta = await invoke(driver, 'project_create', {
      data: { name: PROJECT_B, status: 'active' },
    });
    check('seed-projects', !!alpha.id && !!beta.id && alpha.id !== beta.id, 'two canonical projects');

    // A notebook carrying Beta's derived name but linked to Alpha. Beta's save
    // must never reuse it — that would be a cross-project write.
    const foreign = await invoke(driver, 'knowledgebase_create', {
      data: { name: NOTEBOOK_B },
    });
    await invoke(driver, 'project_link_knowledge_base', {
      projectId: alpha.id,
      knowledgeBaseId: foreign.id,
    });

    const estimateA = await invoke(driver, 'cost_estimate_create', {
      data: estimatePayload(alpha.id, TITLE_A, 3),
    });
    const estimateB = await invoke(driver, 'cost_estimate_create', {
      data: estimatePayload(beta.id, TITLE_B, 1),
    });
    report.ids = { alpha: alpha.id, beta: beta.id, foreignNotebook: foreign.id, estimateA: estimateA.id, estimateB: estimateB.id };
    check('seed-estimates', !!estimateA.id && !!estimateB.id, 'two valid synthetic cost estimates');

    // ── the shipped argument shape cannot run the command ────────────────────
    const legacyArgError = await invokeExpectError(driver, 'cost_estimate_save_to_notebook', {
      data: estimateA.id,
    });
    check(
      'legacy-data-arg-rejected',
      /costEstimateId/i.test(legacyArgError),
      legacyArgError.slice(0, 220)
    );

    // ── save A through the real native command ───────────────────────────────
    const messageA = await saveToNotebook(driver, estimateA.id);
    check('save-a-message', /saved to knowledge base/i.test(messageA) && messageA.includes(NOTEBOOK_A), messageA);

    let notebooks = await allNotebooks(driver);
    let notebooksA = notebooks.filter((kb) => kb.name === NOTEBOOK_A);
    check('a-exactly-one-notebook', notebooksA.length === 1, `${notebooksA.length} notebook(s) named "${NOTEBOOK_A}"`);
    const kbA = notebooksA[0];
    report.ids.notebookA = kbA?.id;
    check('a-derived-count-1', kbA?.documentCount === 1, `documentCount=${kbA?.documentCount}`);

    let linkedA = await linked(driver, alpha.id);
    check(
      'a-linked-to-project',
      linkedA.some((kb) => kb.id === kbA.id && kb.documentCount === 1),
      JSON.stringify(linkedA.map((kb) => [kb.id, kb.documentCount]))
    );

    let docsA = await notebookDocuments(driver, kbA.id);
    check('a-exactly-one-document', docsA.length === 1, `${docsA.length} document(s)`);
    const doc = docsA[0];
    report.ids.documentA = doc?.id;
    check('a-document-type', doc?.type === 'cost_estimate', doc?.type);
    check('a-document-name-version', doc?.name === `${TITLE_A} (v3)`, doc?.name);
    check(
      'a-content-preserved',
      String(doc?.content || '').includes('486500000.00') && String(doc?.content || '').includes('Safnblað'),
      'grand total and estimate data present in the stored content'
    );
    const md = doc?.metadata || {};
    check(
      'a-metadata-provenance',
      md.cost_estimate_id === estimateA.id &&
        md.project_id === alpha.id &&
        Number(md.version) === 3 &&
        Number(md.grand_total) === GRAND_TOTAL,
      JSON.stringify(md)
    );

    // ── one save = one document; a repeat reuses the notebook ───────────────
    await saveToNotebook(driver, estimateA.id);
    notebooks = await allNotebooks(driver);
    notebooksA = notebooks.filter((kb) => kb.name === NOTEBOOK_A);
    check('a-repeat-still-one-notebook', notebooksA.length === 1, `${notebooksA.length} notebook(s)`);
    check('a-repeat-count-2', notebooksA[0].documentCount === 2, `documentCount=${notebooksA[0].documentCount}`);
    docsA = await notebookDocuments(driver, kbA.id);
    check('a-repeat-exactly-one-new-document', docsA.length === 2, `${docsA.length} document(s) after two saves`);

    // ── B gets its own notebook; the foreign Alpha-linked one is untouched ──
    const messageB = await saveToNotebook(driver, estimateB.id);
    check('save-b-message', /saved to knowledge base/i.test(messageB), messageB);
    const linkedB = await linked(driver, beta.id);
    const kbB = linkedB.find((kb) => kb.name === NOTEBOOK_B);
    check('b-own-notebook-linked', !!kbB && kbB.id !== foreign.id, kbB ? `${kbB.id} (foreign ${foreign.id})` : 'missing');
    check('b-count-1', kbB?.documentCount === 1, `documentCount=${kbB?.documentCount}`);
    const foreignDocs = await notebookDocuments(driver, foreign.id);
    check('b-no-cross-project-write', foreignDocs.length === 0, `${foreignDocs.length} document(s) in Alpha's notebook`);
    linkedA = await linked(driver, alpha.id);
    check(
      'a-foreign-notebook-still-empty',
      linkedA.some((kb) => kb.id === foreign.id && kb.documentCount === 0),
      JSON.stringify(linkedA.map((kb) => [kb.id, kb.documentCount]))
    );

    // ── failure handling: unknown target is refused and writes nothing ──────
    const notebookCountBefore = (await allNotebooks(driver)).length;
    const unknownError = await invokeExpectError(driver, 'cost_estimate_save_to_notebook', {
      costEstimateId: '00000000-0000-4000-8000-000000000000',
    });
    check('invalid-target-refused', /Failed to find cost estimate/i.test(unknownError), unknownError.slice(0, 220));
    const notebookCountAfter = (await allNotebooks(driver)).length;
    check(
      'invalid-target-writes-nothing',
      notebookCountAfter === notebookCountBefore && (await notebookDocuments(driver, kbA.id)).length === 2,
      `${notebookCountBefore} -> ${notebookCountAfter} notebook(s), A documents unchanged`
    );

    // ── Project Knowledge UI ────────────────────────────────────────────────
    await go(driver, `#/projects/${alpha.id}`);
    await waitFor(async () => (await bodyText(driver)).includes(PROJECT_A), 20000, 'project A page did not render');
    await clickKnowledgeTab(driver);
    const alphaCountText = await countTextFor(driver, NOTEBOOK_A);
    const foreignCountText = await countTextFor(driver, NOTEBOOK_B);
    report.counts.alphaKnowledge = alphaCountText;
    report.counts.alphaForeignNotebook = foreignCountText;
    check('ui-alpha-count-2', saysCount(alphaCountText, 2), `Project Knowledge shows "${alphaCountText}"`);
    check(
      'ui-alpha-foreign-notebook-empty',
      saysCount(foreignCountText, 0),
      `Alpha's same-named notebook shows "${foreignCountText}"`
    );

    await go(driver, `#/projects/${beta.id}`);
    await waitFor(async () => (await bodyText(driver)).includes(PROJECT_B), 20000, 'project B page did not render');
    await clickKnowledgeTab(driver);
    const betaCountText = await countTextFor(driver, NOTEBOOK_B);
    report.counts.betaKnowledge = betaCountText;
    check('ui-beta-count-1', saysCount(betaCountText, 1), `Beta's Knowledge shows "${betaCountText}"`);

    // ── Notebook UI: document listed and content readable ───────────────────
    await selectNotebookInUi(driver, kbA.id);
    const notebookBody = await bodyText(driver);
    check('ui-notebook-lists-document', notebookBody.includes(TITLE_A), `Notebook lists "${TITLE_A}"`);
    const viewButtons = await driver.findElements(By.css('[data-testid="notebook-view-document"]'));
    check('ui-notebook-two-sources', viewButtons.length === 2, `${viewButtons.length} source(s)`);
    await driver.executeScript('arguments[0].click()', viewButtons[0]);
    await waitFor(
      async () => {
        const text = await bodyText(driver);
        return text.includes('Cost Estimate:') && text.includes('486500000.00') && text.includes('Safnblað');
      },
      20000,
      'the saved estimate content is not readable in the Notebook result panel'
    );
    check('ui-notebook-content-readable', true, 'Cost Estimate header, grand total and sheet name rendered');

    // ── restart persistence ─────────────────────────────────────────────────
    await session.stop({ cleanupTimeoutMs: 20000 });
    session = null;
    session = await openSession('cost-estimate-notebook-2');
    driver = session.driver;
    await waitForMount(driver);

    const persisted = await allNotebooks(driver);
    const persistedA = persisted.find((kb) => kb.id === kbA.id);
    const persistedDocs = await notebookDocuments(driver, kbA.id);
    check(
      'restart-a-notebook-and-documents',
      persistedA?.documentCount === 2 && persistedDocs.length === 2,
      `documentCount=${persistedA?.documentCount}, rows=${persistedDocs.length}`
    );
    const persistedB = await linked(driver, beta.id);
    check(
      'restart-b-own-notebook',
      persistedB.some((kb) => kb.name === NOTEBOOK_B && kb.documentCount === 1 && kb.id !== foreign.id),
      JSON.stringify(persistedB.map((kb) => [kb.id, kb.documentCount]))
    );

    // ── deletion through the REAL Sources control drops the count ───────────
    await selectNotebookInUi(driver, kbA.id);
    const deleteId = persistedDocs[0].id;
    await deleteDocumentThroughUi(driver, deleteId);
    await waitFor(
      async () => (await notebookDocuments(driver, kbA.id)).length === 1,
      15000,
      'the deleted document is still on the record'
    );
    const afterDeleteLinked = await linked(driver, alpha.id);
    const afterDeleteKb = afterDeleteLinked.find((kb) => kb.id === kbA.id);
    check(
      'delete-drops-canonical-count',
      afterDeleteKb?.documentCount === 1 && (await notebookDocuments(driver, kbA.id)).length === 1,
      `documentCount=${afterDeleteKb?.documentCount}`
    );

    await go(driver, `#/projects/${alpha.id}`);
    await waitFor(async () => (await bodyText(driver)).includes(PROJECT_A), 20000, 'project A page did not re-render');
    await clickKnowledgeTab(driver);
    const afterDeleteCountText = await countTextFor(driver, NOTEBOOK_A);
    report.counts.alphaAfterDelete = afterDeleteCountText;
    check('ui-alpha-count-1-after-delete', saysCount(afterDeleteCountText, 1), `Project Knowledge shows "${afterDeleteCountText}"`);

    // ── deletion persists across a restart ──────────────────────────────────
    await session.stop({ cleanupTimeoutMs: 20000 });
    session = null;
    session = await openSession('cost-estimate-notebook-3');
    driver = session.driver;
    await waitForMount(driver);
    const finalLinked = await linked(driver, alpha.id);
    const finalKb = finalLinked.find((kb) => kb.id === kbA.id);
    check(
      'restart-deletion-persisted',
      finalKb?.documentCount === 1 && (await notebookDocuments(driver, kbA.id)).length === 1,
      `documentCount=${finalKb?.documentCount}`
    );

    const failed = results.filter((r) => !r.ok);
    report.finishedAt = new Date().toISOString();
    report.assertions = results.length;
    report.failures = failed.length;
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      join(EVIDENCE_DIR, 'cost-estimate-notebook-native.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      'utf8'
    );
    console.log(`${TAG} ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  } finally {
    try {
      if (session) await session.stop({ cleanupTimeoutMs: 20000 });
    } catch {
      /* teardown is best-effort */
    }
    try {
      rmSync(RUN_DIR, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* disposable root */
    }
  }
}

main().catch((err) => {
  console.error(`${TAG} FATAL`, err);
  process.exitCode = 1;
});
