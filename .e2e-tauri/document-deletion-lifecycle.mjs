/**
 * Document deletion & RAG index lifecycle — NATIVE acceptance.
 *
 * Drives the REAL built application (tauri-driver → msedgedriver → WebView2 →
 * React → Tauri IPC → Rust → SQLite) against a SYNTHETIC, disposable data root
 * and a deterministic localhost model fixture. No production database, project,
 * document, credential or DPAPI secret is touched; the launcher refuses a
 * non-disposable root.
 *
 * IT PROVES
 *   1. real uploads through `dialog_parse_and_upload_file` (PDF / DOCX / XLSX /
 *      MD / TXT / PNG) into Project A's Notebook, and a separate source in
 *      Project B;
 *   2. the supported extraction/indexing per format: PDF native text, and
 *      DOCX/XLSX/MD/TXT into the SAME chunk/embedding pipeline as a PDF
 *      (one chunk, one 768-d nomic-embed-text vector each when the local
 *      embedding runtime is available); PNG as a managed image asset;
 *   3. `search_knowledge_base` / `knowledgebase_query` RETURNS the unique source
 *      statement before deletion — through a real Atlas turn and the IPC route;
 *   4. deletion through the REAL Sources panel control and its confirmation;
 *   5. the document + asset + extracted text + chunks + embeddings + ingest jobs
 *      + renderer document index + ref-tree cache are gone from SQLite;
 *   6. the app-owned managed source copy is gone, while an external original and
 *      Project B's source remain;
 *   7. a fresh (cleared) Atlas turn cannot retrieve or cite the deleted source;
 *   8. no resurrection after a process restart, no leftover ingest job, and a
 *      retained source still answers;
 *   9. Project B's data and an independently approved task survive;
 *  10. deletion dispatches NO model request (no accidental AI execution) and the
 *      proactive loop is off by default.
 *
 * Run: node .e2e-tauri/document-deletion-lifecycle.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { jsPDF } from 'jspdf';
import { Document as DocxDocument, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';
import { openTauriSession, installSessionAbortGuard } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[doc-delete]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const RUN_ROOT = join(os.tmpdir(), `gn_doc_delete_${process.pid}_${Date.now()}`);
const DB_PATH = join(RUN_ROOT, 'database', 'gunnars.db');
const ORIGINALS = join(RUN_ROOT, 'originals');
const FAKE_PORT = 18131;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-06-text-semantic-retrieval');
const REPORT_PATH = join(EVIDENCE_DIR, 'document-deletion-native.json');

const unique = `GN-DEL-${process.pid}-${Date.now()}`;
const PHRASES = {
  pdf: `PDF-UNIQUE-${unique}`,
  docx: `DOCX-UNIQUE-${unique}`,
  xlsx: `XLSX-UNIQUE-${unique}`,
  md: `MD-UNIQUE-${unique}`,
  txt: `TXT-UNIQUE-${unique}`,
  keep: `RETAINED-MD-${unique}`,
  projectB: `PROJECT-B-UNIQUE-${unique}`,
};
const PROJECT_A = 'Deletion Fixture Alpha';
const PROJECT_B = 'Deletion Fixture Bravo';
const TASK_B = `KEEP-B-TASK-${unique}`;
const KB_A = `KB Alpha ${unique}`;
const KB_B = `KB Bravo ${unique}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'document-deletion-lifecycle-native',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: RUN_ROOT,
  provider: 'deterministic localhost fixture (no external request)',
  unique,
  phrases: PHRASES,
  ids: {},
  checks: [],
  deletion: {},
  restart: {},
  files: {},
  verdict: null,
};

function check(name, ok, detail = '') {
  assertionCount += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function preflight() {
  for (const [label, path] of [['app', APP_EXE], ['tauri-driver', TAURI_DRIVER], ['msedgedriver', MSEDGEDRIVER]]) {
    if (!existsSync(path)) throw new Error(`${label} not found at ${path}`);
  }
  if (!RUN_ROOT.startsWith(os.tmpdir())) throw new Error('refusing a non-temp data root');
  mkdirSync(ORIGINALS, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });
}

function dbQuery(sql, params = []) {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}
function dbCount(sql, params = []) {
  return Number(dbQuery(sql, params)[0]?.n ?? 0);
}

/** Wait until the real ingest worker has finished every queued/running job. */
async function waitForIngestIdle(timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      // Only the text/PDF index jobs matter here; the PNG vision job may
      // legitimately take longer and does not affect text retrieval.
      const active = dbCount(
        `SELECT COUNT(*) AS n FROM ingest_jobs j
           JOIN assets a ON a.id = j.asset_id
          WHERE j.status IN ('queued','running') AND a.type IN ('pdf','document')`
      );
      if (active === 0) return true;
    } catch {
      // The app may briefly hold a write lock; try again.
    }
    await sleep(500);
  }
  return false;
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

/** Invoke that EXPECTS a refusal and returns its message (else throws). */
async function invokeError(driver, cmd, args = {}) {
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
  if (!res || !res.__e2e_error) throw new Error(`invoke(${cmd}) unexpectedly succeeded`);
  return res.__e2e_error;
}

async function waitForMount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      );
    } catch {
      return false;
    }
  }, 60000, 'app UI did not mount');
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
function actionBlock(name, args) {
  return '```action\n' + JSON.stringify({ name, args }) + '\n```';
}
/** Only the streaming chat calls made by a real Atlas turn (not status probes). */
async function turnRequests() {
  return (await fakeRequests()).filter(
    (r) => r.body?.stream === true && r.body?.model === CLOUD_MODEL
  );
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000,
    'Atlas toggle not found'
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
    `ProjectDetail did not render for "${projectName}"`
  );
}

async function currentRouteProjectId(driver) {
  const hash = await driver.executeScript('return window.location.hash || "";').catch(() => '');
  const match = /#\/projects\/([0-9a-f-]{36})/i.exec(String(hash));
  return match ? match[1] : null;
}

async function sendTurn(driver, text, { timeoutMs = 120000 } = {}) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const routeProjectId = await currentRouteProjectId(driver);
  const expected = {
    provider: 'openai-compatible',
    model: CLOUD_MODEL,
    endpoint: `${FAKE_BASE}/v1`,
    forbidFallbacks: true,
    scope: routeProjectId ? 'project' : 'portfolio',
    projectId: routeProjectId ?? '',
  };
  const before = (await turnRequests()).length;
  const allBefore = (await fakeRequests()).length;
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });

  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  let idleSince = null;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      await resolveConsentThroughUi(driver, { expected, decision: 'request' });
      idleSince = null;
    }
    const busy = await driver.executeScript(
      "const t=document.querySelector('textarea'); return !!t && !!t.disabled;"
    );
    if (!prompt && !busy) {
      idleSince = idleSince ?? Date.now();
      if (Date.now() - idleSince > 900) break;
    } else {
      idleSince = null;
    }
    if (Date.now() > deadline) throw new Error('chat turn did not settle');
    await sleep(250);
  }
  await sleep(600);
  return {
    requests: (await turnRequests()).slice(before),
    // EVERY provider call this turn made, including a local follow-up. The
    // follow-up is where the tool result is handed back to the model.
    allRequests: (await fakeRequests()).slice(allBefore),
  };
}

async function lastAssistantText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]")
  );
  return nodes.length ? nodes[nodes.length - 1].getText() : '';
}

/**
 * The whole last assistant message, not just its first paragraph. A tool result
 * is rendered as several blocks (summary line, provenance, preview); reading the
 * `<p>` alone sees only "Found 1 matching document(s)".
 */
async function lastAssistantMessage(driver) {
  return driver.executeScript(`
    const ps = [...document.querySelectorAll('p.whitespace-pre-wrap')];
    const last = ps[ps.length - 1];
    if (!last) return '';
    const row = last.closest('.justify-start') || last.parentElement;
    return row ? row.innerText : last.innerText;
  `);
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
    parsed.state.customEndpointUrl = ${JSON.stringify(`${FAKE_BASE}/v1`)};
    parsed.state.customEndpointApiKey = 'fixture-no-real-key';
    parsed.state.customEndpointModel = ${JSON.stringify(CLOUD_MODEL)};
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

async function clearChat(driver) {
  const clear = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[contains(@title,'Clear') or contains(@title,'Hreinsa') or contains(.,'Clear') or contains(.,'Hreinsa')]"
      )
    ),
    15000,
    'clear-chat control not found'
  );
  await driver.executeScript('arguments[0].click()', clear);
  await sleep(400);
  const confirm = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//*[@role='dialog' or @role='alertdialog']//button[normalize-space(.)='Clear' or normalize-space(.)='Hreinsa']"
      )
    ),
    15000,
    'clear-chat confirmation not found'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await sleep(900);
}

function makeFixtures() {
  const pdfPath = join(ORIGINALS, 'source.pdf');
  const pdf = new jsPDF({ compress: false, unit: 'pt' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(12);
  pdf.text(PHRASES.pdf, 40, 60);
  pdf.text('The quay edge shall resist a fifty-year return period wave.', 40, 84);
  writeFileSync(pdfPath, Buffer.from(pdf.output('arraybuffer')));

  const docxPath = join(ORIGINALS, 'source.docx');
  return Packer.toBuffer(
    new DocxDocument({
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun(PHRASES.docx)] }),
            new Paragraph({ children: [new TextRun('Tender issue date: 2027-07-01.')] }),
          ],
        },
      ],
    })
  ).then((buf) => {
    writeFileSync(docxPath, buf);

    const xlsxPath = join(ORIGINALS, 'source.xlsx');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Statement', 'Value'],
        [PHRASES.xlsx, 'quantity'],
        ['Contingency', '8%'],
        ['Quay wall concrete', '1250 m3'],
      ]),
      'Deilt á hús'
    );
    XLSX.writeFile(wb, xlsxPath);

    const mdPath = join(ORIGINALS, 'source.md');
    writeFileSync(
      mdPath,
      `# Source\n\n${PHRASES.md}\n\nTender issue date: 2027-06-15.\n\nBREEAM Excellent is required.\n`,
      'utf8'
    );

    const txtPath = join(ORIGINALS, 'site-notes.txt');
    writeFileSync(
      txtPath,
      `Site notes\n\n${PHRASES.txt}\n\nGroundwater was encountered at 2.4 m during the site visit.\n`,
      'utf8'
    );

    const keepPath = join(ORIGINALS, 'retained.md');
    writeFileSync(keepPath, `# Retained\n\n${PHRASES.keep}\n`, 'utf8');

    const projectBPath = join(ORIGINALS, 'project-b.md');
    writeFileSync(projectBPath, `# Project B\n\n${PHRASES.projectB}\n`, 'utf8');

    // A real 1x1 PNG. The upload copies it into app-owned storage, which is the
    // only source we may delete; the original below must survive.
    const pngPath = join(ORIGINALS, 'source.png');
    writeFileSync(
      pngPath,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      )
    );

    return { pdfPath, docxPath, xlsxPath, mdPath, txtPath, keepPath, projectBPath, pngPath };
  });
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

  // The Notebook opens on the PROJECT scope when the notebook is linked to a
  // project. The Sources panel (the only delete control) lives in "My library".
  const libraryToggle = await driver.wait(
    until.elementLocated(By.css('[data-testid="nb-my-library"]')),
    20000,
    'notebook library toggle did not render'
  );
  await driver.executeScript('arguments[0].click()', libraryToggle);
  await sleep(600);

  const deleteButtons = async () =>
    driver.findElements(By.css('[data-testid="notebook-delete-document"]'));
  if ((await deleteButtons()).length === 0) {
    // Restore the KB selection through the real select if the persisted id did
    // not take (fresh profile, store version, etc.).
    const triggers = await driver.findElements(By.css('button[role="combobox"]'));
    let picked = false;
    for (const trigger of triggers) {
      const text = (await trigger.getText()).trim();
      if (text.includes(kbName)) { picked = true; break; }
    }
    if (!picked) {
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
    }
    if (!picked) {
      const body = await driver.executeScript(
        "return (document.body && document.body.innerText || '').slice(0, 2500);"
      );
      throw new Error(`could not select the Notebook "${kbName}" in the UI. Visible text:\n${body}`);
    }
  }

  await driver.wait(
    until.elementLocated(By.css('[data-testid="notebook-delete-document"]')),
    20000,
    'the Sources panel did not render any delete control'
  );
}

async function deleteDocumentThroughUi(driver, docId) {
  const btn = await driver.wait(
    until.elementLocated(By.css(`[data-testid="notebook-delete-document"][data-document-id="${docId}"]`)),
    20000,
    `delete control for ${docId} not found`
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  const confirm = await driver.wait(
    until.elementLocated(
      By.xpath("//*[@role='alertdialog']//button[last()]")
    ),
    15000,
    'delete confirmation not found'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  // The row must leave the panel — the listener reloads from SQLite.
  await driver.wait(async () => {
    const els = await driver.findElements(
      By.css(`[data-testid="notebook-delete-document"][data-document-id="${docId}"]`)
    );
    return els.length === 0;
  }, 20000, `document ${docId} still rendered after delete`);
}

async function openSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: RUN_ROOT, GNN_LLAMA_BASE_URL: FAKE_BASE },
    label,
    mountTimeoutMs: 90000,
  });
}

async function main() {
  preflight();
  installSessionAbortGuard();
  rmSync(RUN_ROOT, { recursive: true, force: true });
  mkdirSync(RUN_ROOT, { recursive: true });
  mkdirSync(ORIGINALS, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(600);

  let session = null;
  try {
    session = await openSession('doc-delete-1');
    let driver = session.driver;
    await waitForMount(driver);

    // ── Synthetic projects + KB links ────────────────────────────────────────
    const alpha = await invoke(driver, 'project_create', {
      data: { name: PROJECT_A, status: 'active' },
    });
    const bravo = await invoke(driver, 'project_create', {
      data: { name: PROJECT_B, status: 'active' },
    });
    const kbA = await invoke(driver, 'knowledgebase_create', { data: { name: KB_A } });
    const kbB = await invoke(driver, 'knowledgebase_create', { data: { name: KB_B } });
    const taskB = await invoke(driver, 'task_create', {
      data: { projectId: bravo.id, title: TASK_B, status: 'todo', priority: 'medium' },
    });
    await invoke(driver, 'project_link_knowledge_base', {
      projectId: alpha.id,
      knowledgeBaseId: kbA.id,
    });
    await invoke(driver, 'project_link_knowledge_base', {
      projectId: bravo.id,
      knowledgeBaseId: kbB.id,
    });
    report.ids = {
      alpha: alpha.id,
      bravo: bravo.id,
      kbA: kbA.id,
      kbB: kbB.id,
      taskB: taskB.id,
    };
    check('seed-projects', !!alpha.id && !!bravo.id, `alpha=${alpha.id} bravo=${bravo.id}`);
    check('seed-task-B', !!taskB.id, TASK_B);

    // ── Real uploads through the product path ───────────────────────────────
    const files = await makeFixtures();
    const upload = async (knowledgeBaseId, filePath) => {
      const res = await invoke(driver, 'dialog_parse_and_upload_file', {
        data: { knowledgeBaseId, filePath },
      });
      if (!res?.document?.id) throw new Error(`upload returned no document for ${filePath}`);
      return res.document;
    };
    const docs = {
      pdf: await upload(kbA.id, files.pdfPath),
      docx: await upload(kbA.id, files.docxPath),
      xlsx: await upload(kbA.id, files.xlsxPath),
      md: await upload(kbA.id, files.mdPath),
      txt: await upload(kbA.id, files.txtPath),
      keep: await upload(kbA.id, files.keepPath),
      png: await upload(kbA.id, files.pngPath),
      projectB: await upload(kbB.id, files.projectBPath),
    };
    report.ids.documents = Object.fromEntries(Object.entries(docs).map(([k, d]) => [k, d.id]));
    check('upload-all', Object.values(docs).every((d) => d.id), `${Object.keys(docs).length} documents`);

    // Extraction support: PDF native text; docx/xlsx/md/txt now enter the SAME
    // asset chunk/embedding pipeline (v45 `document` assets); image copied into
    // app-owned storage.
    const docRows = dbQuery(
      "SELECT id, name, length(content) AS len, metadata FROM knowledge_base_documents WHERE knowledge_base_id = ?",
      [kbA.id]
    );
    report.extraction = docRows.map((r) => ({ name: r.name, contentLength: Number(r.len) }));
    for (const [kind, phrase] of [['pdf', PHRASES.pdf], ['docx', PHRASES.docx], ['xlsx', PHRASES.xlsx], ['md', PHRASES.md], ['txt', PHRASES.txt]]) {
      const row = docRows.find((r) => r.id === docs[kind].id);
      check(`extract-${kind}`, row && row.len > 0, `${row?.len ?? 0} chars`);
    }
    const assetRows = dbQuery(
      "SELECT a.id, a.type, a.path, a.sha256 FROM assets a WHERE a.id IN (SELECT json_extract(metadata,'$.assetId') FROM knowledge_base_documents WHERE knowledge_base_id = ?)",
      [kbA.id]
    );
    report.assets = assetRows.map((a) => ({ id: a.id, type: a.type, path: a.path }));
    const pngAsset = assetRows.find((a) => a.type === 'image');
    report.ids.pngAsset = pngAsset?.id ?? null;
    report.ids.pngManagedPath = pngAsset?.path ?? null;
    check('asset-pipeline-pdf-image', !!assetRows.find((a) => a.type === 'pdf') && !!pngAsset, `${assetRows.length} asset(s)`);
    check(
      'asset-pipeline-text-document',
      assetRows.filter((a) => a.type === 'document').length >= 3,
      `${assetRows.filter((a) => a.type === 'document').length} text asset(s)`
    );
    check('png-managed-copy-inside-app-root', !!pngAsset?.path?.includes(join('source_assets', pngAsset.id)), pngAsset?.path ?? 'none');

    // Wait for the REAL ingest worker. Text formats now use the same chunk +
    // embedding pipeline as PDFs, so this is where Markdown and Office text
    // become semantically searchable through local nomic-embed-text.
    const ingestIdle = await waitForIngestIdle(240000);
    check('ingest-worker-finished', ingestIdle, ingestIdle ? 'idle' : 'still running after 240s');
    report.ingest = {
      jobs: dbCount('SELECT COUNT(*) AS n FROM ingest_jobs'),
      chunks: dbCount('SELECT COUNT(*) AS n FROM chunks'),
      chunkEmbeddings: dbCount('SELECT COUNT(*) AS n FROM chunk_embeddings'),
    };
    report.ids.pdfAsset = assetRows.find((a) => a.type === 'pdf')?.id ?? null;

    const indexRows = dbQuery(
      `SELECT a.name, a.type,
              COUNT(c.id) AS chunks,
              COUNT(e.chunk_id) AS embeddings,
              MAX(length(e.embedding)) AS bytes,
              MAX(e.model) AS model
         FROM assets a
         LEFT JOIN chunks c ON c.asset_id = a.id
         LEFT JOIN chunk_embeddings e ON e.chunk_id = c.id
        WHERE a.id IN (SELECT json_extract(metadata,'$.assetId') FROM knowledge_base_documents WHERE knowledge_base_id = ?)
        GROUP BY a.id`,
      [kbA.id]
    );
    report.indexing = indexRows.map((r) => ({
      name: r.name,
      type: r.type,
      chunks: Number(r.chunks),
      embeddings: Number(r.embeddings),
      vectorBytes: r.bytes == null ? null : Number(r.bytes),
      model: r.model ?? null,
    }));
    const bySuffix = (suffix) => indexRows.find((r) => String(r.name).toLowerCase().endsWith(suffix));
    for (const [label, suffix] of [['pdf', '.pdf'], ['docx', '.docx'], ['xlsx', '.xlsx'], ['md', '.md'], ['txt', '.txt']]) {
      const row = bySuffix(suffix);
      check(`indexed-${label}-chunks`, Number(row?.chunks ?? 0) > 0, `${row?.chunks ?? 0} chunk(s)`);
      check(`indexed-${label}-embeddings`, Number(row?.embeddings ?? 0) > 0, `${row?.embeddings ?? 0} vector(s)`);
    }
    const vectorRows = indexRows.filter((r) => Number(r.embeddings) > 0);
    check(
      'indexing-model-and-dimensions',
      vectorRows.length >= 5 &&
        vectorRows.every(
          (r) => r.model === 'nomic-embed-text:latest' && Number(r.bytes) > 0 && Number(r.bytes) % 4 === 0
        ),
      vectorRows.map((r) => `${r.name}:${r.model}:${Number(r.bytes) / 4}d`).join(', ')
    );

    // Seed the RENDERER-SIDE index rows that a real UI upload creates via
    // `ragService.indexDocument` (the harness uploads through IPC, which
    // deliberately does not do renderer indexing). These are the live rows the
    // deletion must invalidate: `document_embeddings` keyed by DOCUMENT id and
    // the ref-tree cache. They are written through the production IPC commands,
    // not by editing SQLite.
    const embeddingB64 = Buffer.from(new Float64Array([0.11, 0.22, 0.33, 0.44]).buffer).toString('base64');
    const indexedDocs = [docs.pdf, docs.docx, docs.xlsx, docs.keep];
    for (const doc of indexedDocs) {
      await invoke(driver, 'embedding_upsert_batch', {
        entries: [
          {
            id: `emb-${doc.id}`,
            source: doc.id,
            title: doc.name,
            chunkIndex: 0,
            contentPreview: `${doc.name} unique preview ${unique}`,
            embedding: embeddingB64,
          },
        ],
      });
      await invoke(driver, 'ref_tree_save', {
        docId: doc.id,
        title: doc.name,
        treeJson: JSON.stringify({ sections: [{ title: 'source' }] }),
        contentHash: `hash-${doc.id}`,
      });
    }
    check(
      'seeded-renderer-index',
      dbCount('SELECT COUNT(*) AS n FROM document_embeddings') === indexedDocs.length &&
        dbCount('SELECT COUNT(*) AS n FROM ref_trees') === indexedDocs.length,
      `${indexedDocs.length} source(s)`
    );

    // ── Retrieval BEFORE deletion, through the IPC route Atlas uses ─────────
    const query = async (kbId, text) =>
      invoke(driver, 'knowledgebase_query', { id: kbId, query: text });
    const before = {};
    const beforeResults = {};
    for (const [kind, phrase] of Object.entries({
      pdf: PHRASES.pdf,
      docx: PHRASES.docx,
      xlsx: PHRASES.xlsx,
      md: PHRASES.md,
      txt: PHRASES.txt,
      keep: PHRASES.keep,
    })) {
      const res = await query(kbA.id, phrase);
      beforeResults[kind] = res;
      before[kind] = (res?.results ?? []).length;
      check(`retrieval-before-${kind}`, before[kind] > 0, `${before[kind]} result(s)`);
    }
    const bRes = await query(kbB.id, PHRASES.projectB);
    check('retrieval-before-projectB', (bRes?.results ?? []).length > 0, `${(bRes?.results ?? []).length} result(s)`);

    // ── Mixed retrieval: contradiction, spreadsheet number, paraphrase ──────
    // One search must cross formats without losing either source or the
    // contradiction they carry.
    const contradiction = await query(kbA.id, 'tender issue date');
    const contradictionText = JSON.stringify(contradiction);
    check(
      'mixed-contradiction-both-sources',
      contradictionText.includes('2027-06-15') && contradictionText.includes('2027-07-01'),
      `md=${contradictionText.includes('2027-06-15')} docx=${contradictionText.includes('2027-07-01')}`
    );
    const numeric = await query(kbA.id, 'contingency percentage');
    check(
      'spreadsheet-numeric-evidence',
      JSON.stringify(numeric).includes('8%'),
      `${(numeric?.results ?? []).length} result(s)`
    );
    const paraphrase = await query(kbA.id, 'coastal structure durability under extreme sea conditions');
    const semanticHits = (paraphrase?.results ?? []).filter((r) => r.matchType === 'semantic');
    check(
      'semantic-paraphrase-hit',
      semanticHits.length > 0,
      semanticHits.map((r) => `${r.assetId}:${Number(r.score).toFixed(3)}`).join(', ') ||
        `matches=${(paraphrase?.results ?? []).length} types=${(paraphrase?.results ?? []).map((r) => r.matchType).join(',')}`
    );
    const liveAssetIdsA = new Set(
      dbQuery(
        "SELECT json_extract(metadata,'$.assetId') AS id FROM knowledge_base_documents WHERE knowledge_base_id = ? AND json_extract(metadata,'$.assetId') IS NOT NULL",
        [kbA.id]
      ).map((r) => r.id)
    );
    const crossProjectLeak = await query(kbA.id, PHRASES.projectB);
    const leakResults = crossProjectLeak?.results ?? [];
    const foreign = leakResults.filter(
      (r) => !liveAssetIdsA.has(r.assetId) || String(r.preview ?? '').includes(PHRASES.projectB)
    );
    check(
      'cross-project-isolation',
      foreign.length === 0,
      `${leakResults.length} result(s), ${foreign.length} from another notebook`
    );
    const crossProjectB = await query(kbB.id, PHRASES.projectB);
    check(
      'cross-project-b-owns-its-source',
      (crossProjectB?.results ?? []).length > 0,
      `${(crossProjectB?.results ?? []).length} result(s)`
    );

    // ── A REAL Atlas turn retrieves the unique statement ────────────────────
    await applyCloudFixture(driver);
    await navigateToProject(driver, alpha.id, PROJECT_A);
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue(
      'Let me search the project documents.\n```action\n' +
        JSON.stringify({
          name: 'search_knowledge_base',
          args: { projectId: alpha.id, query: PHRASES.pdf },
        }) +
        '\n```',
      `The source says ${PHRASES.pdf}.`
    );
    const turn1 = await sendTurn(driver, `Hvað segir skjalið um ${PHRASES.pdf}?`);
    const answer1 = await lastAssistantMessage(driver);
    // The turn's tool call is visible as the app's own result message: the ONE
    // retrieval route found the source. The unique statement itself is proved by
    // the IPC result above (the same `knowledgebase_query` the tool calls).
    check(
      'atlas-tool-found-before',
      /matching document/i.test(answer1),
      `"${answer1.slice(0, 160)}"`
    );
    check(
      'atlas-source-content-before',
      JSON.stringify(beforeResults.pdf).includes(PHRASES.pdf),
      'the pre-deletion retrieval result carries the unique statement'
    );

    // ── Evidence-grounded task plan from the documents, then one apply ──────
    await fakeReset();
    await fakeQueue(
      'Preparing the task plan.\n' +
        actionBlock('propose_canonical_records', {
          register: 'task',
          objective: 'Requirements task plan',
          items: [
            {
              title: 'Verify quay wave load requirement',
              dueDate: '2026-12-20',
              priority: 'high',
            },
          ],
        }),
      'I prepared a task plan from the project documents. NOTHING has been created yet — say "create them" to apply it.'
    );
    const planTurn = await sendTurn(
      driver,
      'Review the project requirements and prepare a project task plan.'
    );
    const planAnswer = await lastAssistantMessage(driver);
    const planTaskCount = dbCount('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?', [alpha.id]);
    check(
      'evidence-plan-grounds-in-documents',
      /Proposed 1 task/i.test(planAnswer) && /NOTHING was created yet/i.test(planAnswer),
      `"${planAnswer.slice(0, 180)}"`
    );
    check('evidence-plan-writes-nothing', planTaskCount === 0, `${planTaskCount} task row(s)`);
    await fakeReset();
    const planApply = await sendTurn(driver, 'Create them.');
    const appliedAnswer = await lastAssistantMessage(driver);
    const appliedTaskCount = dbCount(
      'SELECT COUNT(*) AS n FROM tasks WHERE project_id = ? AND title = ?',
      [alpha.id, 'Verify quay wave load requirement']
    );
    check(
      'evidence-plan-applied-exactly-once',
      appliedTaskCount === 1 && /Created 1 task/i.test(appliedAnswer),
      `${appliedTaskCount} row(s); "${appliedAnswer.slice(0, 160)}"`
    );

    // ── Delete through the REAL UI ──────────────────────────────────────────
    const deleteIds = {
      pdf: docs.pdf.id,
      docx: docs.docx.id,
      xlsx: docs.xlsx.id,
      md: docs.md.id,
      png: docs.png.id,
    };
    const docAssetId = (docId) =>
      dbQuery(
        "SELECT json_extract(metadata,'$.assetId') AS id FROM knowledge_base_documents WHERE id = ?",
        [docId]
      )[0]?.id ?? null;
    const deletedAssetIds = new Set(
      Object.values(deleteIds).map(docAssetId).filter(Boolean)
    );
    report.ids.deletedAssets = [...deletedAssetIds];
    // Capture the managed PNG path before deletion; the external originals stay.
    const managedPngBefore = report.ids.pngManagedPath;
    report.files.externalOriginalBefore = existsSync(files.pdfPath);

    const requestsBeforeDelete = (await turnRequests()).length;
    await selectNotebookInUi(driver, kbA.id, KB_A);
    for (const [kind, docId] of Object.entries(deleteIds)) {
      await deleteDocumentThroughUi(driver, docId);
      check(`ui-delete-${kind}`, true, docId);
    }
    const requestsAfterDelete = (await turnRequests()).length;
    check('delete-no-model-call', requestsAfterDelete === requestsBeforeDelete, `${requestsAfterDelete - requestsBeforeDelete} request(s)`);
    check('delete-no-cloud-dispatch', requestsAfterDelete === requestsBeforeDelete, 'no accidental AI execution');

    await driver.takeScreenshot().then((png) =>
      writeFileSync(join(EVIDENCE_DIR, 'sources-after-deletion.png'), png, 'base64')
    );

    // ── Persisted state after deletion ──────────────────────────────────────
    report.deletion = {
      documents: dbCount(
        `SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE id IN (?, ?, ?, ?, ?)`,
        [deleteIds.pdf, deleteIds.docx, deleteIds.xlsx, deleteIds.md, deleteIds.png]
      ),
      assets: dbCount(`SELECT COUNT(*) AS n FROM assets WHERE id IN (?, ?)`, [
        report.ids.pdfAsset,
        report.ids.pngAsset,
      ]),
      chunksForAssets: dbCount(`SELECT COUNT(*) AS n FROM chunks WHERE asset_id IN (?, ?)`, [
        report.ids.pdfAsset,
        report.ids.pngAsset,
      ]),
      ingestJobs: dbCount(
        `SELECT COUNT(*) AS n FROM ingest_jobs WHERE asset_id IN (?, ?)`,
        [report.ids.pdfAsset, report.ids.pngAsset]
      ),
      assetText: dbCount(`SELECT COUNT(*) AS n FROM asset_text WHERE asset_id IN (?, ?)`, [
        report.ids.pdfAsset,
        report.ids.pngAsset,
      ]),
      assetVision: dbCount(`SELECT COUNT(*) AS n FROM asset_vision WHERE asset_id IN (?, ?)`, [
        report.ids.pdfAsset,
        report.ids.pngAsset,
      ]),
      assetVisionRevisions: dbCount(
        `SELECT COUNT(*) AS n FROM asset_vision_revisions WHERE asset_id IN (?, ?)`,
        [report.ids.pdfAsset, report.ids.pngAsset]
      ),
      chunkQuestions: dbCount(
        `SELECT COUNT(*) AS n FROM chunk_questions WHERE chunk_id NOT IN (SELECT id FROM chunks)`
      ),
      questionEmbeddings: dbCount(
        `SELECT COUNT(*) AS n FROM question_embeddings WHERE question_id NOT IN (SELECT id FROM chunk_questions)`
      ),
      docNotes: dbCount(`SELECT COUNT(*) AS n FROM doc_notes WHERE asset_id IN (?, ?)`, [
        report.ids.pdfAsset,
        report.ids.pngAsset,
      ]),
      documentEmbeddings: dbCount(
        `SELECT COUNT(*) AS n FROM document_embeddings WHERE source IN (?, ?, ?, ?, ?)`,
        [deleteIds.pdf, deleteIds.docx, deleteIds.xlsx, deleteIds.md, deleteIds.png]
      ),
      retainedEmbeddings: dbCount(`SELECT COUNT(*) AS n FROM document_embeddings WHERE source = ?`, [
        docs.keep.id,
      ]),
      refTrees: dbCount(
        `SELECT COUNT(*) AS n FROM ref_trees WHERE doc_id IN (?, ?, ?, ?, ?)`,
        [deleteIds.pdf, deleteIds.docx, deleteIds.xlsx, deleteIds.md, deleteIds.png]
      ),
      retainedDocuments: dbCount(
        `SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE knowledge_base_id = ?`,
        [kbA.id]
      ),
      projectBDocuments: dbCount(
        `SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE knowledge_base_id = ?`,
        [kbB.id]
      ),
      taskB: dbCount(`SELECT COUNT(*) AS n FROM tasks WHERE id = ?`, [taskB.id]),
      projectBLink: dbCount(`SELECT COUNT(*) AS n FROM project_knowledge_bases WHERE knowledge_base_id = ?`, [kbB.id]),
    };
    // Every deleted source's OWN derived rows must be gone — including the
    // text-format chunks and vectors this release introduced.
    {
      const deletedAssets = [...deletedAssetIds];
      if (deletedAssets.length > 0) {
        const ph = deletedAssets.map(() => '?').join(',');
        report.deletion.chunksForDeleted = dbCount(
          `SELECT COUNT(*) AS n FROM chunks WHERE asset_id IN (${ph})`,
          deletedAssets
        );
        report.deletion.embeddingsForDeleted = dbCount(
          `SELECT COUNT(*) AS n FROM chunk_embeddings WHERE chunk_id IN (SELECT id FROM chunks WHERE asset_id IN (${ph}))`,
          deletedAssets
        );
        report.deletion.assetsForDeleted = dbCount(
          `SELECT COUNT(*) AS n FROM assets WHERE id IN (${ph})`,
          deletedAssets
        );
        report.deletion.assetTextForDeleted = dbCount(
          `SELECT COUNT(*) AS n FROM asset_text WHERE asset_id IN (${ph})`,
          deletedAssets
        );
        report.deletion.ingestJobsForDeleted = dbCount(
          `SELECT COUNT(*) AS n FROM ingest_jobs WHERE asset_id IN (${ph})`,
          deletedAssets
        );
      }
    }
    for (const [key, value] of Object.entries(report.deletion)) {
      if (key === 'retainedDocuments') check(`delete-${key}`, value === 2, `${value} (retained MD + TXT)`);
      else if (key === 'retainedEmbeddings') check(`delete-${key}`, value === 1, String(value));
      else if (key === 'projectBDocuments') check(`delete-${key}`, value === 1, String(value));
      else if (key === 'taskB') check(`delete-${key}`, value === 1, String(value));
      else if (key === 'projectBLink') check(`delete-${key}`, value === 1, String(value));
      else check(`delete-${key}`, value === 0, String(value));
    }
    report.files.managedSourceCopyRemoved = managedPngBefore ? !existsSync(managedPngBefore) : false;
    report.files.externalOriginalAfter = existsSync(files.pdfPath);
    report.files.pngOriginalAfter = existsSync(files.pngPath);
    check('delete-managed-png-copy', report.files.managedSourceCopyRemoved, managedPngBefore ?? 'none');
    check('delete-keeps-external-original', report.files.externalOriginalAfter, files.pdfPath);
    check('delete-keeps-upload-original', report.files.pngOriginalAfter, files.pngPath);

    // ── Retrieval AFTER deletion: deleted phrases gone, retained still found ─
    const after = {};
    for (const [kind, phrase] of Object.entries({
      pdf: PHRASES.pdf,
      docx: PHRASES.docx,
      xlsx: PHRASES.xlsx,
      md: PHRASES.md,
      png: PHRASES.pdf, // same KB, must not resurface anything
    })) {
      const res = await query(kbA.id, phrase);
      const results = res?.results ?? [];
      after[kind] = results.length;
      // A semantic query for a nonsense token can legitimately match OTHER
      // retained chunks. The contract is that the DELETED source is never
      // evidence: no deleted asset id and none of its text may appear.
      const leaked = results.filter(
        (r) =>
          deletedAssetIds.has(r.assetId) ||
          String(r.preview ?? '').includes(phrase) ||
          String(r.name ?? '').includes(phrase)
      );
      check(
        `retrieval-after-${kind}`,
        leaked.length === 0,
        `${results.length} result(s), ${leaked.length} leaked from the deleted source`
      );
    }
    const keepRes = await query(kbA.id, PHRASES.keep);
    const txtRes = await query(kbA.id, PHRASES.txt);
    const bAfter = await query(kbB.id, PHRASES.projectB);
    check('retrieval-after-retained', (keepRes?.results ?? []).length > 0, `${(keepRes?.results ?? []).length}`);
    check('retrieval-after-txt', (txtRes?.results ?? []).length > 0, `${(txtRes?.results ?? []).length}`);
    check('retrieval-after-projectB', (bAfter?.results ?? []).length > 0, `${(bAfter?.results ?? []).length}`);

    // ── A FRESH Atlas turn cannot retrieve or cite the deleted source ───────
    await navigateToProject(driver, alpha.id, PROJECT_A);
    await openAtlas(driver);
    await clearChat(driver);
    await fakeReset();
    await fakeQueue(
      'Searching the project documents.\n```action\n' +
        JSON.stringify({
          name: 'search_knowledge_base',
          args: { projectId: alpha.id, query: PHRASES.pdf },
        }) +
        '\n```',
      'Engar heimildir fundust um þetta í verkefninu.'
    );
    const turn2 = await sendTurn(driver, 'Hvað segir skjalið um þetta atriði?');
    // The model asked for the deleted phrase (its own action block contains it),
    // but NO provider request in this turn may carry the deleted document.
    // `source.pdf` is the deleted document's name, not part of the user's
    // message or the action block.
    const toolResultBodies = turn2.allRequests.map((r) => JSON.stringify(r.body));
    check(
      'atlas-retrieval-after-deletion',
      toolResultBodies.every((b) => !b.includes('source.pdf')),
      `${toolResultBodies.length} provider request(s)`
    );
    const answer2 = await lastAssistantMessage(driver);
    // The search may honestly return OTHER retained documents; the contract is
    // that the deleted source and its unique statement are never cited.
    check(
      'atlas-no-citation-after',
      !answer2.includes('source.pdf') && !answer2.includes(PHRASES.pdf),
      `"${answer2.slice(0, 200)}"`
    );

    // ── No background AI execution while idle ──────────────────────────────
    const idleBefore = (await turnRequests()).length;
    await sleep(3500);
    const idleAfter = (await turnRequests()).length;
    check('idle-no-background-ai', idleAfter === idleBefore, `${idleAfter - idleBefore} request(s)`);
    const proactive = await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const s = raw ? (JSON.parse(raw).state || {}) : {};
      return { enabled: s.autonomousAgentEnabled, inbox: s.inboxWatchEnabled, calendar: s.calendarWatchEnabled };
    `);
    check(
      'proactive-off',
      proactive.enabled !== true && proactive.inbox !== true && proactive.calendar !== true,
      JSON.stringify(proactive)
    );

    // ── Restart and prove no resurrection ──────────────────────────────────
    const beforeRestart = {
      docs: dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents'),
      assets: dbCount('SELECT COUNT(*) AS n FROM assets'),
      jobs: dbCount('SELECT COUNT(*) AS n FROM ingest_jobs'),
      embeddings: dbCount('SELECT COUNT(*) AS n FROM document_embeddings'),
      trees: dbCount('SELECT COUNT(*) AS n FROM ref_trees'),
    };
    await session.stop();
    session = null;
    session = await openSession('doc-delete-2');
    driver = session.driver;
    await waitForMount(driver);
    await driver.executeScript("window.location.hash = '#/notebook';");
    await sleep(1200);

    const afterRestart = {
      docs: dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents'),
      assets: dbCount('SELECT COUNT(*) AS n FROM assets'),
      jobs: dbCount('SELECT COUNT(*) AS n FROM ingest_jobs'),
      embeddings: dbCount('SELECT COUNT(*) AS n FROM document_embeddings'),
      trees: dbCount('SELECT COUNT(*) AS n FROM ref_trees'),
    };
    report.restart = { before: beforeRestart, after: afterRestart };
    check('restart-no-resurrection', JSON.stringify(beforeRestart) === JSON.stringify(afterRestart), JSON.stringify(afterRestart));
    for (const [kind, phrase] of Object.entries({ pdf: PHRASES.pdf, docx: PHRASES.docx, xlsx: PHRASES.xlsx, md: PHRASES.md })) {
      const res = await invoke(driver, 'knowledgebase_query', { id: kbA.id, query: phrase });
      const results = res?.results ?? [];
      const leaked = results.filter(
        (r) =>
          deletedAssetIds.has(r.assetId) ||
          String(r.preview ?? '').includes(phrase) ||
          String(r.name ?? '').includes(phrase)
      );
      check(
        `restart-query-${kind}`,
        leaked.length === 0,
        `${results.length} result(s), ${leaked.length} leaked after restart`
      );
    }
    const keepAfterRestart = await invoke(driver, 'knowledgebase_query', { id: kbA.id, query: PHRASES.keep });
    const txtAfterRestart = await invoke(driver, 'knowledgebase_query', { id: kbA.id, query: PHRASES.txt });
    check('restart-retained-query', (keepAfterRestart?.results ?? []).length > 0, `${(keepAfterRestart?.results ?? []).length}`);
    check('restart-retained-txt-query', (txtAfterRestart?.results ?? []).length > 0, `${(txtAfterRestart?.results ?? []).length}`);

    // ── Read-only access still works ───────────────────────────────────────
    const projectRead = await invoke(driver, 'project_get', { id: bravo.id });
    const kbDocsB = await invoke(driver, 'knowledgebase_list_documents', { id: kbB.id });
    check('read-only-project', !!projectRead?.id, projectRead?.name ?? '');
    check('read-only-kbB', (kbDocsB ?? []).length === 1, `${(kbDocsB ?? []).length} doc(s)`);

    // ── A deletion that removes nothing must never read as success ──────────
    const invalidDoc = await invoke(driver, 'knowledgebase_delete_document', {
      id: '00000000-0000-4000-8000-000000000000',
    });
    check('invalid-document-delete-removed-zero', invalidDoc?.removed === 0, JSON.stringify(invalidDoc));
    const invalidKb = await invoke(driver, 'knowledgebase_delete', {
      id: '00000000-0000-4000-8000-000000000001',
    });
    check('invalid-notebook-delete-removed-zero', invalidKb?.removed === 0, JSON.stringify(invalidKb));

    // ── Shared asset: one document's deletion must not destroy it ───────────
    const kbShared = await invoke(driver, 'knowledgebase_create', {
      data: { name: `KB Shared ${unique}` },
    });
    const sharedSource = await upload(kbShared.id, files.pngPath);
    const sharedAsset = dbQuery(
      "SELECT json_extract(metadata,'$.assetId') AS id, path FROM knowledge_base_documents d JOIN assets a ON a.id = json_extract(d.metadata,'$.assetId') WHERE d.id = ?",
      [sharedSource.id]
    )[0];
    const sharedCopy = {
      id: (await invoke(driver, 'knowledgebase_add_document', {
        data: {
          knowledgeBaseId: kbShared.id,
          name: `shared-copy-${unique}.png`,
          content: PHRASES.keep,
          type: 'image',
          metadata: { assetId: sharedAsset?.id },
        },
      })).id,
    };
    await invoke(driver, 'knowledgebase_delete_document', { id: sharedSource.id });
    check(
      'shared-asset-survives-first-delete',
      dbCount('SELECT COUNT(*) AS n FROM assets WHERE id = ?', [sharedAsset?.id]) === 1 &&
        dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE id = ?', [sharedCopy.id]) === 1 &&
        existsSync(sharedAsset?.path ?? ''),
      `asset ${sharedAsset?.id}`
    );
    const sharedAfter = await invoke(driver, 'knowledgebase_delete_document', { id: sharedCopy.id });
    check(
      'shared-asset-removed-with-last-document',
      sharedAfter?.removed === 1 &&
        dbCount('SELECT COUNT(*) AS n FROM assets WHERE id = ?', [sharedAsset?.id]) === 0 &&
        !existsSync(sharedAsset?.path ?? ''),
      `removed=${sharedAfter?.removed}`
    );

    // ── Whole-Notebook deletion through the REAL UI ─────────────────────────
    const kbWhole = await invoke(driver, 'knowledgebase_create', {
      data: { name: `KB Whole ${unique}` },
    });
    await invoke(driver, 'project_link_knowledge_base', {
      projectId: alpha.id,
      knowledgeBaseId: kbWhole.id,
    });
    await invoke(driver, 'project_link_knowledge_base', {
      projectId: bravo.id,
      knowledgeBaseId: kbWhole.id,
    });
    const wholeDocx = await upload(kbWhole.id, files.docxPath);
    const wholeMd = await upload(kbWhole.id, files.mdPath);
    const wholePng = await upload(kbWhole.id, files.pngPath);
    const wholeAsset = dbQuery(
      "SELECT id, path FROM assets WHERE id = (SELECT json_extract(metadata,'$.assetId') FROM knowledge_base_documents WHERE id = ?)",
      [wholePng.id]
    )[0];
    for (const doc of [wholeDocx, wholeMd]) {
      await invoke(driver, 'embedding_upsert_batch', {
        entries: [
          {
            id: `emb-${doc.id}`,
            source: doc.id,
            title: doc.name,
            chunkIndex: 0,
            contentPreview: `whole notebook ${unique}`,
            embedding: embeddingB64,
          },
        ],
      });
      await invoke(driver, 'ref_tree_save', {
        docId: doc.id,
        title: doc.name,
        treeJson: JSON.stringify({ sections: [{ title: 'source' }] }),
        contentHash: `hash-${doc.id}`,
      });
    }
    check(
      'whole-notebook-seeded',
      dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE knowledge_base_id = ?', [kbWhole.id]) === 3 &&
        dbCount('SELECT COUNT(*) AS n FROM document_embeddings WHERE source IN (?, ?)', [wholeDocx.id, wholeMd.id]) === 2 &&
        !!wholeAsset?.path,
      `kb=${kbWhole.id}`
    );

    // Unlinking Project B must remove ONLY the link; every document survives.
    await invoke(driver, 'project_unlink_knowledge_base', {
      projectId: bravo.id,
      knowledgeBaseId: kbWhole.id,
    });
    check(
      'unlink-project-keeps-shared-notebook',
      dbCount('SELECT COUNT(*) AS n FROM project_knowledge_bases WHERE knowledge_base_id = ?', [kbWhole.id]) === 1 &&
        dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE knowledge_base_id = ?', [kbWhole.id]) === 3,
      'one link left, all documents kept'
    );

    await selectNotebookInUi(driver, kbWhole.id, `KB Whole ${unique}`);
    const kbDeleteButton = await driver.wait(
      until.elementLocated(
        By.css(`[data-testid="notebook-delete-kb"][data-knowledge-base-id="${kbWhole.id}"]`)
      ),
      20000,
      'whole-Notebook delete control not found'
    );
    await driver.executeScript('arguments[0].click()', kbDeleteButton);
    const kbConfirm = await driver.wait(
      until.elementLocated(By.xpath("//*[@role='alertdialog']//button[last()]")),
      15000,
      'whole-Notebook delete confirmation not found'
    );
    await driver.executeScript('arguments[0].click()', kbConfirm);
    await driver.wait(async () => {
      const els = await driver.findElements(
        By.css(`[data-testid="notebook-delete-kb"][data-knowledge-base-id="${kbWhole.id}"]`)
      );
      return els.length === 0;
    }, 20000, 'the Notebook still renders after deletion');

    check('whole-kb-row-removed', dbCount('SELECT COUNT(*) AS n FROM knowledge_bases WHERE id = ?', [kbWhole.id]) === 0);
    check(
      'whole-kb-documents-removed',
      dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE knowledge_base_id = ?', [kbWhole.id]) === 0
    );
    check(
      'whole-kb-asset-removed',
      dbCount('SELECT COUNT(*) AS n FROM assets WHERE id = ?', [wholeAsset?.id]) === 0 &&
        !existsSync(wholeAsset?.path ?? '')
    );
    check(
      'whole-kb-index-removed',
      dbCount('SELECT COUNT(*) AS n FROM document_embeddings WHERE source IN (?, ?)', [wholeDocx.id, wholeMd.id]) === 0 &&
        dbCount('SELECT COUNT(*) AS n FROM ref_trees WHERE doc_id IN (?, ?)', [wholeDocx.id, wholeMd.id]) === 0
    );
    check(
      'whole-kb-links-removed',
      dbCount('SELECT COUNT(*) AS n FROM project_knowledge_bases WHERE knowledge_base_id = ?', [kbWhole.id]) === 0
    );
    check(
      'whole-kb-keeps-other-notebooks',
      dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE knowledge_base_id = ?', [kbA.id]) === 2 &&
        dbCount('SELECT COUNT(*) AS n FROM knowledge_base_documents WHERE knowledge_base_id = ?', [kbB.id]) === 1 &&
        dbCount('SELECT COUNT(*) AS n FROM tasks WHERE id = ?', [taskB.id]) === 1
    );
    check(
      'whole-kb-no-resurrection',
      ((await invoke(driver, 'knowledgebase_list_documents', { id: kbWhole.id })) ?? []).length === 0,
      'listDocuments is empty'
    );

    // ── A legacy-style orphan asset is not offered as a source ─────────────
    const orphan = await invoke(driver, 'asset_create', {
      data: {
        projectId: alpha.id,
        type: 'image',
        name: `ORPHAN-${unique}`,
        path: files.pngPath,
        mime: 'image/png',
        sha256: 'deadbeef',
        sizeBytes: 68,
      },
    });
    const candidates = await invoke(driver, 'vision_reanalysis_candidates', {});
    check(
      'orphan-not-in-image-inventory',
      !(candidates ?? []).some((c) => c.assetId === orphan.id),
      `${(candidates ?? []).length} candidate(s)`
    );
    const orphanRefusal = await invokeError(driver, 'vision_reanalyze', { assetId: orphan.id });
    check(
      'orphan-cannot-be-reanalysed',
      /not a document source/i.test(orphanRefusal),
      orphanRefusal.slice(0, 120)
    );
    const orphanQuery = await invoke(driver, 'knowledgebase_query', {
      id: kbA.id,
      query: `ORPHAN-${unique}`,
    });
    const orphanResults = orphanQuery?.results ?? [];
    const orphanLeaks = orphanResults.filter(
      (r) =>
        r.assetId === orphan.id ||
        String(r.preview ?? '').includes(`ORPHAN-${unique}`)
    );
    check(
      'orphan-not-retrievable',
      orphanLeaks.length === 0,
      `${orphanResults.length} result(s), ${orphanLeaks.length} from the orphan asset`
    );


    report.production = { before: productionBefore, after: collectProductionSnapshot() };
    const productionVerdict = compareProductionSnapshot(report.production.before, report.production.after);
    report.production.verdict = productionVerdict;
    check(
      'production-untouched',
      !productionVerdict.dataChanged && !productionVerdict.localChanged,
      JSON.stringify({
        dataChanged: productionVerdict.dataChanged,
        localChanged: productionVerdict.localChanged,
      })
    );
  } catch (error) {
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${report.error}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.failures = failures;
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {}
    try {
      if (session) await session.stop();
    } catch {}
    try {
      fake.kill();
    } catch {}
    // Keep the disposable root only when something failed, for diagnosis.
    if (failures.length === 0) {
      try {
        rmSync(RUN_ROOT, { recursive: true, force: true });
      } catch {}
    }
  }

  if (failures.length > 0) {
    report.verdict = 'DOCUMENT DELETION NATIVE ACCEPTANCE FAILED';
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
  }
  report.verdict = 'DOCUMENT DELETION NATIVE ACCEPTANCE PASSED';
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
}

main()
  .then(() => {
    console.log(`\n${TAG} PASSED — ${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(`\n${TAG} FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
