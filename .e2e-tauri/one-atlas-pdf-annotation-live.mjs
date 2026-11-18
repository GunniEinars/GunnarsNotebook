/**
 * ONE ATLAS — the first professional file workflow, native + live cloud.
 *
 * Atlas reads an EXISTING project PDF (a synthetic drawing), annotates a COPY
 * with PyMuPDF through the bounded Rust worker, independently re-renders the
 * output, files it as a NEW Notebook document in the project library, and
 * reports the result. The original is byte-identical afterwards.
 *
 * Run:
 *   $env:GNN_USE_CONFIGURED_CLOUD='1'; node .e2e-tauri/one-atlas-pdf-annotation-live.mjs
 *
 * This is builder acceptance, not an independent review. It uses a DISPOSABLE
 * data root and WebView2 profile, the CONFIGURED DeepSeek Direct route (the
 * encrypted credential is copied as ciphertext; it is never read), and the real
 * synthetic PDF. Production data is never written.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { prepareConfiguredCloudRoot, USE_CONFIGURED_CLOUD } from './lib/configured-cloud-root.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { findConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readLatestAssistant } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[pdf-live]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_pdf_live_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-10-one-atlas-pdf-annotation');
const NATURAL = process.env.GNN_PDF_NATURAL === '1';
const REPORT_PATH = join(EVIDENCE_DIR, NATURAL ? 'live-deepseek-natural.json' : 'live-deepseek.json');
const MODEL = 'deepseek-flash';
const PROVIDER = 'deepseek';
const PROJECT = 'E2E G9 - PDF annotation (synthetic)';
const PDF_NAME = 'G9 - Burðarveggur - teikning 001.pdf';
const PYTHON = process.env.GUNNARS_PYTHON || 'python';

const checks = [];
const modelFindings = [];
const report = {
  kind: 'one-atlas-pdf-annotation-live',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: { provider: PROVIDER, model: MODEL, credential: 'configured route; never read' },
  project: null,
  source: null,
  turns: [],
  checks,
  modelFindings,
  verdict: null,
};

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  return !!ok;
}

function modelFinding(name, detail) {
  modelFindings.push({ name, detail: String(detail ?? '') });
  console.log(`${TAG} model finding: ${name} — ${String(detail).slice(0, 200)}`);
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
  if (missing.length) {
    console.error(`${TAG} refused — missing:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

function makePdf(path) {
  const code = `
import fitz, sys
d = fitz.open()
p = d.new_page(width=1190, height=842)
p.insert_text((72, 72), 'G9 - Burðarveggur - teikning 001', fontsize=20)
p.insert_text((72, 110), 'Verkís hf. - gerviteikning fyrir samþykkt', fontsize=12)
p.insert_text((72, 150), 'Burðarveggur í kjallara - málikvarði 250 mm', fontsize=12)
p2 = d.new_page(width=1190, height=842)
p2.insert_text((72, 72), 'Blaðsíða 2 - upprunalegt efni', fontsize=14)
d.save(sys.argv[1])
`;
  execFileSync(PYTHON, ['-c', code, path], { stdio: 'pipe', timeout: 60_000 });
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

async function waitForMount(driver) {
  await driver.wait(
    async () => {
      try {
        return await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch {
        return false;
      }
    },
    120000,
    'app UI did not mount',
  );
}

async function applyRoute(driver) {
  await invoke(driver, 'settings_update', {
    data: { aiProvider: 'openrouter', cloudProvider: 'deepseek', deepseekModel: MODEL },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    Object.assign(parsed.state, {
      aiProvider: 'openrouter',
      cloudProvider: 'deepseek',
      deepseekModel: ${JSON.stringify(MODEL)},
    });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    30000,
    `ProjectDetail did not render for "${projectName}"`,
  );
  await sleep(1000);
}

async function visibleChatInput(driver) {
  const nodes = await driver.findElements(By.css('textarea'));
  for (const node of nodes) {
    try {
      if (await node.isDisplayed()) return node;
    } catch {
      /* stale */
    }
  }
  return driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
}

async function sendTurn(driver, text, { consent = 'conversation', timeoutMs = 420000 } = {}) {
  let ta = null;
  let ready = false;
  for (let attempt = 0; attempt < 4 && !ready; attempt += 1) {
    try {
      ta = await visibleChatInput(driver);
      await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
      await driver.executeScript(
        'arguments[0].scrollIntoView({block:"center"}); arguments[0].focus(); arguments[0].click();',
        ta,
      );
      if ((await ta.getAttribute('disabled')) === null) ready = true;
    } catch {
      await sleep(800);
    }
  }
  if (!ready) throw new Error('the chat input never became interactable');
  await sleep(150);
  await driver.executeScript(
    `const ta = arguments[0], value = arguments[1];
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(ta, value);
     ta.dispatchEvent(new Event('input', { bubbles: true }));`,
    ta,
    text,
  );
  await sleep(120);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });

  const consents = [];
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const visibleTextareas = await driver.findElements(By.css('textarea'));
    ta = null;
    for (const node of visibleTextareas) {
      try {
        if (await node.isDisplayed()) {
          ta = node;
          break;
        }
      } catch {
        /* stale */
      }
    }
    if (await findConsentBar(driver)) {
      const expected = { provider: PROVIDER, model: MODEL };
      const answered = await resolveConsentThroughUi(driver, { expected, decision: consent });
      consents.push(answered);
      continue;
    }
    if (ta && (await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error(`the turn did not finish within ${timeoutMs}ms`);
    await sleep(350);
  }
  await sleep(1500);
  const answer = String(readLatestAssistant(DB_PATH)?.content ?? '');
  const turn = { text, consents: consents.length, answer };
  report.turns.push(turn);
  console.log(`${TAG} turn: ${answer.slice(0, 240)}`);
  return turn;
}

function rowsFor(kbId) {
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    return db
      .prepare('SELECT id, name, metadata, created_at FROM knowledge_base_documents WHERE knowledge_base_id = ? ORDER BY created_at DESC')
      .all(kbId);
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

function parseMetadata(row) {
  try {
    return JSON.parse(String(row?.metadata ?? '{}'));
  } catch {
    return {};
  }
}

function providerUsage() {
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    return db
      .prepare('SELECT provider, model_name, COUNT(*) AS calls, SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) AS ok FROM ai_model_performance GROUP BY provider, model_name ORDER BY calls DESC')
      .all();
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

/** Diagnostic: what the turn actually did (tool calls / applied writes). */
function latestConversation() {
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    const row = db
      .prepare('SELECT id, project_id, messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 1')
      .get();
    if (!row) return null;
    let messages = [];
    try {
      messages = JSON.parse(String(row.messages ?? '[]'));
    } catch {
      messages = [];
    }
    return {
      id: row.id,
      projectId: row.project_id,
      messages: messages.map((m) => ({
        role: m.role,
        content: String(m.content ?? '').slice(0, 600),
        metadata: m.metadata
          ? {
              toolCalls: m.metadata.toolCalls ?? null,
              appliedWrites: m.metadata.appliedWrites ?? null,
              toolExecuted: m.metadata.toolExecuted ?? null,
              deterministic: m.metadata.deterministic ?? null,
              verifiedConfirmations: m.metadata.verifiedConfirmations ?? null,
            }
          : null,
      })),
    };
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

function pdfInfo(path) {
  const code = `
import fitz, json, sys
d = fitz.open(sys.argv[1])
page = d[0]
print(json.dumps({
  'pageCount': d.page_count,
  'width': round(page.rect.width, 2),
  'height': round(page.rect.height, 2),
  'page1Text': page.get_text('text'),
  'allText': ''.join(p.get_text('text') for p in d),
}))
`;
  const out = execFileSync(PYTHON, ['-c', code, path], { encoding: 'utf8', timeout: 60_000 });
  return JSON.parse(out);
}

function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, existsSync(p) ? sha256(p) : null];
}

async function main() {
  preflight();
  for (const dir of [ROOT, PROFILE, DOCS, EVIDENCE_DIR]) mkdirSync(dir, { recursive: true });
  const [prodDbPath, prodBefore] = productionDbHash();
  report.production = { path: prodDbPath, hashBefore: prodBefore };

  const pdfPath = join(DOCS, PDF_NAME);
  makePdf(pdfPath);
  report.sourceFile = { path: pdfPath, sha256: sha256(pdfPath), bytes: readFileSync(pdfPath).length };

  const credential = prepareConfiguredCloudRoot({ root: ROOT, dbPath: DB_PATH });
  report.provider.credential = credential.credential;
  const SESSION_ENV = {
    GUNNARS_DATA_DIR: ROOT,
    GUNNARS_DB_PATH: DB_PATH,
    WEBVIEW2_USER_DATA_FOLDER: PROFILE,
    ...(credential.configured
      ? {}
      : {
          GUNNARS_TEST_PROVIDER: PROVIDER,
          GUNNARS_TEST_PROVIDER_KEY: process.env.DEEPSEEK_API_KEY,
          GUNNARS_TEST_PROVIDER_MODEL: MODEL,
        }),
  };

  let session = null;
  let driver = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: SESSION_ENV,
      label: 'pdf-live',
      mountTimeoutMs: 180000,
    });
    driver = session.driver;
    try {
      await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 });
    } catch { /* best effort */ }
    await waitForMount(driver);
    await applyRoute(driver);

    // ── Seed one project, one linked notebook, one REAL PDF ────────────────
    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT, status: 'active', description: 'Synthetic PDF-annotation acceptance.' },
    });
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'G9 - Teikningar (synthetic)' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });
    const upload = await invoke(driver, 'dialog_parse_and_upload_file', {
      data: { knowledgeBaseId: kb.id, filePath: pdfPath },
    });
    const doc = upload?.document;
    check('setup: project, linked notebook and uploaded PDF', !!(project?.id && kb?.id && doc?.id), doc?.id);

    const sourceBefore = await invoke(driver, 'knowledgebase_document_source', {
      docId: doc.id,
      projectId: project.id,
    });
    check('setup: the PDF has an app-resolved source', sourceBefore?.found === true, sourceBefore?.sourceKind);
    const sourceHashBefore = sourceBefore?.found ? sha256(sourceBefore.path) : null;
    report.project = { id: project.id, name: PROJECT, knowledgeBaseId: kb.id };
    report.source = { documentId: doc.id, path: sourceBefore?.path, sha256: sourceHashBefore };

    // ── The natural request ────────────────────────────────────────────────
    // GNN_PDF_NATURAL=1 removes the document id and the x=/y= syntax, so the
    // DETERMINISTIC route cannot match. The cloud model must find the project's
    // PDF, choose `annotate_pdf` and convert the natural placement into x/y.
    // This is the genuine cloud tool-selection acceptance; the exact request
    // above is the deterministic contract.
    const request = NATURAL
      ? 'Atlas, merktu nýjustu PDF-teikninguna í verkefninu á blaðsíðu 1. ' +
        'Settu textann "ATH: Staðfesting á burðarveggi" við 72 punkta frá vinstri brún og 200 punkta frá efri brún. ' +
        'Ekki breyta upprunalega skjalinu.'
      : `Atlas, merktu PDF-teikninguna "${PDF_NAME}" (skjal ${doc.id}) á blaðsíðu 1. ` +
        'Settu textann "ATH: Staðfesting á burðarveggi" við x=72 og y=200 punkta frá efra vinstra horni. ' +
        'Ekki breyta upprunalega skjalinu.';
    report.request = request;

    await navigateToProject(driver, project.id, PROJECT);
    await openAtlas(driver);
    const turn = await sendTurn(driver, request);
    report.conversation = latestConversation();
    report.providerUsage = providerUsage();
    check(
      'answer: a verified file write is not replaced by a false-claim correction',
      !/Leiðrétting|\bCorrection\b/i.test(turn.answer),
      turn.answer.slice(0, 180)
    );
    check(
      'answer: the result names the annotated file',
      /Annotated|merkt|annotat/i.test(turn.answer),
      turn.answer.slice(0, 180)
    );
    const assistantRow = readLatestAssistant(DB_PATH);
    const assistantMeta = assistantRow?.metadata ?? null;
    check(
      'answer: the model does not contradict the verified page size',
      !/(?<!\d)190\s*[×x]\s*842/i.test(turn.answer),
      turn.answer.slice(-320)
    );
    check(
      'answer: verified file facts are carried on the response',
      Array.isArray(assistantMeta?.verifiedFileFacts) &&
        assistantMeta.verifiedFileFacts.some(
          (fact) => Math.abs(Number(fact?.pageWidth) - 1190) < 1 && Math.abs(Number(fact?.pageHeight) - 842) < 1
        ),
      JSON.stringify(assistantMeta?.verifiedFileFacts ?? null)
    );

    // ── Authoritative outcome ─────────────────────────────────────────────
    const rows = rowsFor(kb.id);
    const outputs = rows.filter((row) => {
      const meta = parseMetadata(row);
      return meta?.generated === true && String(meta?.sourceDocumentId ?? '') === String(doc.id);
    });
    check('output: exactly one annotated document was filed', outputs.length === 1, `${outputs.length}`);
    if (outputs.length !== 1) {
      modelFinding('no-annotated-document', `The turn did not create the document. ${turn.answer.slice(0, 400)}`);
    }
    const output = outputs[0];
    const meta = output ? parseMetadata(output) : {};
    check('output: the result cites the EXISTING source document', String(meta.sourceDocumentId ?? '') === String(doc.id), meta.sourceDocumentId);
    check('output: the result carries the verification checks', !!meta.checks && meta.checks.annotationInsidePage === true, JSON.stringify(meta.checks));
    check('output: the result carries the page geometry', !!meta.pageRect && Number(meta.pageRect.width) > 0, JSON.stringify(meta.pageRect));
    check('output: no source byte copy is stored', (meta.annotation ?? {}).storedPath === undefined);

    const libraryPath = String(meta.libraryPath ?? '');
    check('output: the file exists in the project library', !!libraryPath && existsSync(libraryPath), libraryPath);
    if (libraryPath && existsSync(libraryPath)) {
      const bytes = readFileSync(libraryPath);
      check('output: the file is a real PDF', bytes.subarray(0, 5).toString() === '%PDF-', `${bytes.length} bytes`);
      const info = pdfInfo(libraryPath);
      check('output: page count is preserved', info.pageCount === 2, `${info.pageCount}`);
      check('output: page size is preserved', Math.abs(info.width - 1190) < 1 && Math.abs(info.height - 842) < 1, `${info.width}x${info.height}`);
      check('output: the annotation text is on page 1', /staðfesting/i.test(info.page1Text), info.page1Text.slice(0, 160));
      check('output: the original page-1 text is preserved', /teikning/i.test(info.page1Text) || /Burðar/i.test(info.page1Text), info.page1Text.slice(0, 160));
      check('output: page 2 is unchanged', /Bla/i.test(info.allText));
    }

    const sourceAfter = await invoke(driver, 'knowledgebase_document_source', {
      docId: doc.id,
      projectId: project.id,
    });
    check('source: the original file is still resolvable', sourceAfter?.found === true);
    check('source: the original file is byte-identical', !!sourceAfter?.path && sha256(sourceAfter.path) === sourceHashBefore, sourceAfter?.path);

    // ── Work Products linkage ──────────────────────────────────────────────
    // The output is a Notebook document AND a revision of the project's Work
    // Product series. It must reuse the existing artifact domain (no second
    // storage system), carry both source identities, and preserve verification.
    const artifacts = await invoke(driver, 'artifact_list', { projectId: project.id });
    const series = Array.isArray(artifacts)
      ? artifacts.find((artifact) => artifact.templateKey === `pdf_annotation_v1:${project.id}:${doc.id}`)
      : null;
    check('work product: a PDF annotation series exists for the source', !!series, series?.id);
    if (series) {
      const detail = await invoke(driver, 'artifact_get', { id: series.id });
      const manifest = Array.isArray(detail?.revision?.sourceManifest) ? detail.revision.sourceManifest : [];
      const ids = manifest.map((entry) => String(entry?.sourceId ?? ''));
      check(
        'work product: the revision names the original source and the generated file',
        ids.includes(String(doc.id)) && ids.includes(String(output?.id)),
        JSON.stringify(ids)
      );
      const revisionText = JSON.stringify(detail?.revision?.blocks ?? []);
      check(
        'work product: the revision records the verified page size and checks',
        revisionText.includes('1190') && revisionText.includes('842') && /Síðustærð|page size/i.test(revisionText),
        revisionText.slice(0, 400)
      );
      check(
        'work product: the artifact is a draft (publishing stays a separate, approved action)',
        String(detail?.summary?.status ?? '') === 'draft',
        String(detail?.summary?.status ?? '')
      );
      report.workProduct = {
        artifactId: series.id,
        revisionNumber: detail?.revision?.revisionNumber ?? null,
        status: detail?.summary?.status ?? null,
        manifestIds: ids,
      };
    }

    const libraryFiles = await invoke(driver, 'knowledgebase_list_library_files', { knowledgeBaseId: kb.id });
    const visible = Array.isArray(libraryFiles) && libraryFiles.some((f) => String(f.path) === libraryPath);
    check('output: the file is listed by the Notebook library (the Sources surface)', visible, Array.isArray(libraryFiles) ? `${libraryFiles.length} file(s)` : 'no list');

    // ── Restart persistence ────────────────────────────────────────────────
    try { await session.stop(); } catch { /* already closed */ }
    session = null;
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: SESSION_ENV,
      label: 'pdf-live-restart',
      mountTimeoutMs: 180000,
    });
    driver = session.driver;
    await waitForMount(driver);
    await applyRoute(driver);
    const rowsAfter = rowsFor(kb.id);
    const stillThere = rowsAfter.find((row) => row.id === output?.id);
    check('restart: the annotated document row persists', !!stillThere, stillThere?.id);
    check('restart: the annotated file persists', !!libraryPath && existsSync(libraryPath));
    const sourceRestart = await invoke(driver, 'knowledgebase_document_source', {
      docId: doc.id,
      projectId: project.id,
    });
    check('restart: the source is still untouched', !!sourceRestart?.path && sha256(sourceRestart.path) === sourceHashBefore);

    const [prodPathAfter, prodAfter] = productionDbHash();
    check('production: the live database is byte-identical', prodPathAfter === prodDbPath && prodAfter === prodBefore, prodAfter ? prodAfter.slice(0, 12) : 'absent');
  } catch (error) {
    check('harness: no unexpected exception', false, String(error?.stack ?? error).slice(0, 600));
  } finally {
    try { await session?.stop(); } catch { /* noop */ }
    if (process.env.GNN_KEEP_LIVE_ROOT !== '1') {
      try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
    }
  }

  const failures = checks.filter((c) => !c.ok);
  report.applicationChecks = checks.length;
  report.applicationFailures = failures.length;
  report.verdict =
    failures.length === 0 && modelFindings.length === 0
      ? 'PDF ANNOTATION ACCEPTED (live DeepSeek Direct)'
      : failures.length === 0
        ? 'PDF ANNOTATION PARTIAL — model-quality gap'
        : 'PDF ANNOTATION FAILED';
  report.finishedAt = new Date().toISOString();
  writeReport();
  console.log(`${TAG} ${report.verdict}: ${checks.length - failures.length}/${checks.length} checks passed`);
  if (failures.length) {
    console.error(`${TAG} failures:\n${failures.map((f) => `  - ${f.name}: ${f.detail}`).join('\n')}`);
  }
  process.exit(failures.length ? 1 : 0);
}

main();
