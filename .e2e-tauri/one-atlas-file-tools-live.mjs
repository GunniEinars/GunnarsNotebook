/**
 * ONE ATLAS — professional file tools, native + LIVE DeepSeek (2026-11-10).
 *
 * Drives the BUILT application against a disposable data root/profile with the
 * configured DeepSeek Direct route and natural-language requests. Each request
 * must produce a REAL file through the ONE file worker, filed in the project
 * Notebook and linked to a Work Product.
 *
 * Run:
 *   $env:GNN_USE_CONFIGURED_CLOUD='1'; node .e2e-tauri/one-atlas-file-tools-live.mjs
 *
 * Builder acceptance, not an independent review.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const TAG = '[file-tools-live]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_file_live_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-11-file-workflow-reliability');
const PYTHON = process.env.GUNNARS_FILE_PYTHON || process.env.GUNNARS_PYTHON || 'python';
const MODEL = 'deepseek-flash';
const PROVIDER = 'deepseek';
const PROJECT = 'E2E G10 - Professional files (synthetic)';

const checks = [];
const turns = [];
const report = {
  kind: 'one-atlas-file-tools-live',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  provider: { provider: PROVIDER, model: MODEL, configured: USE_CONFIGURED_CLOUD },
  dataRoot: ROOT,
  turns,
  checks,
  outputs: {},
  verdict: null,
};

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  return !!ok;
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function writeReport() {
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(join(EVIDENCE_DIR, 'live-deepseek-file-tools-37946.json'), JSON.stringify(report, null, 2));
    console.log(`${TAG} report: ${join(EVIDENCE_DIR, 'live-deepseek-file-tools-37946.json')}`);
  } catch (e) {
    console.error(`${TAG} report write failed: ${String(e)}`);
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
  if (!USE_CONFIGURED_CLOUD) {
    console.error(`${TAG} refused — set GNN_USE_CONFIGURED_CLOUD=1 to use the configured DeepSeek route.`);
    process.exit(2);
  }
}

function makeFixtures() {
  mkdirSync(DOCS, { recursive: true });
  const code = `
import fitz, sys, os
from PIL import Image, ImageDraw
from docx import Document
from openpyxl import Workbook
from pptx import Presentation
out = sys.argv[1]
pdf = os.path.join(out, 'Teikning 001.pdf')
d = fitz.open(); p = d.new_page(width=1190, height=842)
p.insert_text((72,72), 'G9 - Burðarveggur - teikning 001', fontsize=20)
p.insert_text((72,110), 'Verkís hf. - gerviteikning', fontsize=12)
p2 = d.new_page(width=1190, height=842)
p2.insert_text((72,72), 'Blaðsíða 2 - upprunalegt efni', fontsize=14)
d.save(pdf)
pdf2 = os.path.join(out, 'Teikning 001 - rev B.pdf')
d2 = fitz.open(pdf); d2[0].insert_text((300,300), 'REV B - breyting', fontsize=14); d2.save(pdf2)
docx = os.path.join(out, 'Upprunaleg skýrsla.docx')
doc = Document(); doc.add_heading('Upprunaleg skýrsla', 1); doc.add_paragraph('Upprunalegt efni sem á að varðveitast.'); doc.add_heading('Kafli 2', 2); doc.add_paragraph('Efni í kafla 2.'); doc.save(docx)
xlsx = os.path.join(out, 'Upprunaleg kostnaðaráætlun.xlsx')
wb = Workbook(); ws = wb.active; ws.title = 'Kostnaður'
ws.append(['Verkþáttur','Magn','Einingaverð','Samtals']); ws.append(['Steypa',12,25000,'=B2*C2']); ws.append(['Járn',40,3500,'=B3*C3']); ws.append(['Samtals',None,None,'=SUM(D2:D3)']); wb.save(xlsx)
img = os.path.join(out, 'Ljósmynd.png')
im = Image.new('RGB',(800,600),(245,245,245)); dr = ImageDraw.Draw(im); dr.rectangle((80,80,400,300), outline=(0,0,0), width=4); dr.text((100,100),'Synthetic site photo', fill=(0,0,0)); im.save(img)
`;
  execFileSync(PYTHON, ['-c', code, DOCS], { stdio: 'pipe', timeout: 120_000 });
  return {
    pdf: join(DOCS, 'Teikning 001.pdf'),
    pdf2: join(DOCS, 'Teikning 001 - rev B.pdf'),
    docx: join(DOCS, 'Upprunaleg skýrsla.docx'),
    xlsx: join(DOCS, 'Upprunaleg kostnaðaráætlun.xlsx'),
    image: join(DOCS, 'Ljósmynd.png'),
  };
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

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await visibleChatInput(driver);
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}

async function sendTurn(driver, text, { timeoutMs = 600000 } = {}) {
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
    ta = null;
    for (const node of await driver.findElements(By.css('textarea'))) {
      try {
        if (await node.isDisplayed()) { ta = node; break; }
      } catch { /* stale */ }
    }
    if (await findConsentBar(driver)) {
      const answered = await resolveConsentThroughUi(driver, {
        expected: { provider: PROVIDER, model: MODEL },
        decision: 'conversation',
      });
      consents.push(answered);
      continue;
    }
    if (ta && (await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error(`the turn did not finish within ${timeoutMs}ms`);
    await sleep(350);
  }
  await sleep(1800);
  const answer = String(readLatestAssistant(DB_PATH)?.content ?? '');
  const turn = { text, consents: consents.length, answer };
  turns.push(turn);
  console.log(`${TAG} turn: ${answer.slice(0, 260)}`);
  return turn;
}

function dbRows(sql, ...params) {
  let db;
  try {
    db = new DatabaseSync(DB_PATH, { readOnly: true });
    return db.prepare(sql).all(...params);
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch { /* noop */ }
  }
}

function parseMetadata(row) {
  try { return JSON.parse(String(row?.metadata ?? '{}')); } catch { return {}; }
}

function generatedDocs(kbId) {
  return dbRows(
    'SELECT id, name, metadata, created_at FROM knowledge_base_documents WHERE knowledge_base_id = ? ORDER BY created_at ASC',
    kbId,
  ).map((row) => ({ ...row, meta: parseMetadata(row) })).filter((row) => row.meta?.generated === true || row.meta?.fileFacts);
}

function artifactRows(projectId) {
  return dbRows('SELECT id, title, template_key, status FROM artifacts WHERE project_id = ? ORDER BY created_at ASC', projectId);
}

function revisionRows(artifactId) {
  return dbRows('SELECT id, revision_number, blocks, source_manifest FROM artifact_revisions WHERE artifact_id = ? ORDER BY revision_number ASC', artifactId);
}

function verifyFile(path) {
  const code = `
import fitz, json, os, sys
from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from PIL import Image
path = sys.argv[1]
ext = os.path.splitext(path)[1].lower()
out = {}
try:
    if ext == '.pdf':
        d = fitz.open(path); out = {'pages': d.page_count, 'text': len(''.join(p.get_text('text') for p in d))}
    elif ext == '.docx':
        d = Document(path); out = {'paragraphs': len(d.paragraphs), 'tables': len(d.tables), 'images': len(d.inline_shapes)}
    elif ext == '.xlsx':
        w = load_workbook(path, data_only=True); ws = w['Kostnaður'] if 'Kostnaður' in w.sheetnames else w.active
        values = []
        for sheet in w.worksheets:
            for row in sheet.iter_rows():
                for cell in row:
                    if isinstance(cell.value, (int, float)):
                        values.append(cell.value)
        out = {'sheets': w.sheetnames, 'values': values[:200], 'D4': ws['D4'].value if 'Kostnaður' in w.sheetnames else None}
    elif ext == '.pptx':
        p = Presentation(path); out = {'slides': len(p.slides)}
    elif ext in ('.png','.jpg','.jpeg'):
        im = Image.open(path); out = {'width': im.size[0], 'height': im.size[1]}
except Exception as exc:
    out = {'error': type(exc).__name__ + ': ' + str(exc)}
print(json.dumps(out))
`;
  return JSON.parse(execFileSync(PYTHON, ['-c', code, path], { encoding: 'utf8', timeout: 120_000 }));
}

function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, existsSync(p) ? sha256(p) : null];
}

async function main() {
  preflight();
  for (const dir of [ROOT, PROFILE, DOCS, EVIDENCE_DIR]) mkdirSync(dir, { recursive: true });
  const fixtures = makeFixtures();
  const beforeHashes = Object.fromEntries(Object.entries(fixtures).map(([k, v]) => [k, sha256(v)]));
  const [prodPath, prodBefore] = productionDbHash();
  report.production = { path: prodPath, before: prodBefore };

  const credential = prepareConfiguredCloudRoot({ root: ROOT, dbPath: DB_PATH });
  report.provider.credential = credential.credential;
  const SESSION_ENV = {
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
      env: SESSION_ENV,
      label: 'file-tools-live',
      mountTimeoutMs: 180000,
    });
    const driver = session.driver;
    try { await driver.manage().setTimeouts({ script: 180000, pageLoad: 180000 }); } catch { /* best */ }
    try { await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 }); } catch { /* best */ }
    await waitForMount(driver);
    await applyRoute(driver);

    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT, status: 'active', description: 'Synthetic professional-file acceptance.' },
    });
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'G10 - Skjöl (synthetic)' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });
    const ids = {};
    for (const [key, path] of Object.entries(fixtures)) {
      const up = await invoke(driver, 'dialog_parse_and_upload_file', {
        data: { knowledgeBaseId: kb.id, filePath: path },
      });
      ids[key] = up?.document?.id;
    }
    check('setup: project, notebook and five sources', !!(project?.id && kb?.id && ids.pdf && ids.docx && ids.xlsx && ids.image), JSON.stringify(ids));

    const env = await invoke(driver, 'file_tools_environment');
    check('packaged worker present', env?.packaged === true, JSON.stringify(env));

    await navigateToProject(driver, project.id, PROJECT);
    await openAtlas(driver);

    async function expectNewFile(label, beforeCount, format) {
      const docs = generatedDocs(kb.id);
      const fresh = docs.slice(beforeCount);
      const match = fresh.filter((doc) => String(doc.name ?? '').toLowerCase().endsWith(`.${format}`));
      check(`${label}: a new ${format} document was filed`, match.length > 0, fresh.map((d) => d.name).join(', '));
      if (!match.length) return null;
      const doc = match[match.length - 1];
      const path = String(doc.meta?.libraryPath ?? '');
      const okay = !!path && existsSync(path);
      check(`${label}: the filed ${format} exists on disk`, okay, path);
      if (!okay) return null;
      const facts = verifyFile(path);
      check(`${label}: the filed ${format} opens and is valid`, !facts.error, JSON.stringify(facts));
      report.outputs[label] = { name: doc.name, documentId: doc.id, path, facts, metadata: doc.meta };
      return { doc, path, facts };
    }

    // ── 1. PDF annotation ───────────────────────────────────────────────────
    let before = generatedDocs(kb.id).length;
    await sendTurn(
      driver,
      'Atlas, merktu PDF-teikninguna „Teikning 001.pdf“ á blaðsíðu 1. Settu textann „ATH: Staðfesta burðarvegg“ við x=80 og y=200 punkta frá efra vinstra horni. Ekki breyta upprunalega skjalinu.',
    );
    await expectNewFile('pdf annotation', before, 'pdf');

    // ── 2. Word creation ────────────────────────────────────────────────────
    before = generatedDocs(kb.id).length;
    await sendTurn(
      driver,
      'Búðu til editbert Word-skjal sem heitir „Stöðuskýrsla nóvember“. Notaðu þetta efni: Inngangur — verkefnið er á framkvæmdastigi. Tafla um stöðu: verkþáttur Steypa, staða Í vinnslu, ábyrgð Anna Jónsdóttir. Setja á inn myndina „Ljósmynd.png“ úr verkefninu. Vistaðu skjalið í verkefninu.',
    );
    const word = await expectNewFile('word creation', before, 'docx');
    check('word creation: table and image present', !!word && (word.facts.tables ?? 0) >= 1 && (word.facts.images ?? 0) >= 1, JSON.stringify(word?.facts));

    // ── 3. Word edit ────────────────────────────────────────────────────────
    const wordDocName = word?.doc?.name;
    before = generatedDocs(kb.id).length;
    await sendTurn(
      driver,
      wordDocName
        ? `Breyttu Word-skalinu „${wordDocName}“: bættu við kaflanum „Næstu skref“ með tveimur punktum og vistaðu sem nýja skrá í verkefninu.`
        : 'Breyttu nýja Word-skalinu: bættu við kaflanum „Næstu skref“ með tveimur punktum og vistaðu sem nýja skrá í verkefninu.',
    );
    await expectNewFile('word edit', before, 'docx');

    // ── 4. Excel creation ───────────────────────────────────────────────────
    before = generatedDocs(kb.id).length;
    await sendTurn(
      driver,
      'Búðu til Excel-vinnubók með kostnaðaráætlun: steypa 12 einingar á 25.000 kr. og járn 40 einingar á 3.500 kr. Notaðu formúlur fyrir línusamtölur og samtals, og vistaðu í verkefninu.',
    );
    await sleep(800);
    let excel = await expectNewFile('excel creation', before, 'xlsx');
    if (!excel) {
      // A live model may answer a file request in prose once; the app refuses
      // to fabricate and says so. A second, explicit user request is a genuine
      // retry, not a mocked success.
      await sendTurn(
        driver,
        'Vinsamlegast búðu núna til Excel-vinnubókina með þessum tölum og formúlum og vistaðu hana í verkefninu. Ekki svara með texta.'
      );
      excel = await expectNewFile('excel creation retry', before, 'xlsx');
    }
    check(
      'excel creation: total is calculated',
      Array.isArray(excel?.facts?.values) && excel.facts.values.some((v) => Math.abs(Number(v) - 440000) < 0.5),
      JSON.stringify({ D4: excel?.facts?.D4, values: excel?.facts?.values })
    );

    // ── 5. PowerPoint creation ──────────────────────────────────────────────
    before = generatedDocs(kb.id).length;
    await sendTurn(
      driver,
      'Búðu til PowerPoint-kynningu með þremur skyggnum: forsíðu „Stöðufundur“, stöðu með punktunum „Steypa í vinnslu“ og „Járn eftir“, og næstu skref með punktinum „Klára járn fyrir 20. nóvember“. Vistaðu í verkefninu.',
    );
    const deck = await expectNewFile('powerpoint creation', before, 'pptx');
    check('powerpoint creation: three slides', (deck?.facts?.slides ?? 0) >= 3, JSON.stringify(deck?.facts));

    // ── 6. Image annotation ─────────────────────────────────────────────────
    before = generatedDocs(kb.id).length;
    await sendTurn(
      driver,
      'Merktu myndina „Ljósmynd.png“ með rauðum ramma 40 pixlum innan við jaðar hennar og textanum „ATH“ efst í vinstra horni. Vistaðu merktu myndina í verkefninu.',
    );
    const image = await expectNewFile('image annotation', before, 'png');
    check('image annotation: dimensions preserved or resized', !!image && (image.facts.width ?? 0) > 0, JSON.stringify(image?.facts));

    // ── 7. PDF revision comparison (read-only, no file) ─────────────────────
    before = generatedDocs(kb.id).length;
    const compareTurn = await sendTurn(
      driver,
      'Berðu saman „Teikning 001.pdf“ og „Teikning 001 - rev B.pdf“ og segðu mér hvað breyttist. Ekki breyta neinu.',
    );
    check(
      'pdf compare: answer names the change',
      /breyt|change|viðbót|added|rev b/i.test(compareTurn.answer),
      compareTurn.answer.slice(0, 240),
    );
    check('pdf compare: no file was created', generatedDocs(kb.id).length === before);

    // ── 8. Cross-format deliverables ────────────────────────────────────────
    before = generatedDocs(kb.id).length;
    await sendTurn(
      driver,
      'Gerðu Word-samantekt um stöðuna byggða á „Upprunaleg skýrsla.docx“ og „Upprunaleg kostnaðaráætlun.xlsx“, PDF-afrit af henni og Excel-töflu með kostnaðarliðunum úr „Upprunaleg kostnaðaráætlun.xlsx“. Vistaðu öll skjölin í verkefninu.',
    );
    // FIRST-TURN evidence, kept separate from any later retry (the task requires
    // first-turn results not to be concealed behind a successful retry).
    const firstCross = generatedDocs(kb.id).slice(before);
    const firstFormats = new Set(firstCross.map((doc) => String(doc.name ?? '').toLowerCase().split('.').pop()));
    report.outputs['cross-format first turn'] = firstCross.map((doc) => ({
      name: doc.name,
      documentId: doc.id,
      operation: doc.meta?.operation,
      sourceDocumentIds: doc.meta?.sourceDocumentIds,
      sourceSha256: doc.meta?.sourceSha256,
      sourceProvenance: doc.meta?.sourceProvenance,
      sha256: doc.meta?.sha256,
      verificationLevel: doc.meta?.fileFacts?.verificationLevel,
      rendering: doc.meta?.fileFacts?.rendering,
    }));
    check(
      'cross-format FIRST TURN: Word produced',
      firstFormats.has('docx'),
      firstCross.map((d) => d.name).join(', ')
    );
    check(
      'cross-format FIRST TURN: PDF produced',
      firstFormats.has('pdf'),
      firstCross.map((d) => d.name).join(', ')
    );
    check(
      'cross-format FIRST TURN: Excel produced',
      firstFormats.has('xlsx'),
      firstCross.map((d) => d.name).join(', ')
    );

    // The requested dependency: the PDF must be the copy of the Word document
    // created THIS turn — proved by document identity AND a content hash.
    const firstDocx = firstCross.find((doc) => String(doc.name ?? '').toLowerCase().endsWith('.docx'));
    const firstPdf = firstCross.find((doc) => String(doc.name ?? '').toLowerCase().endsWith('.pdf'));
    check(
      'cross-format FIRST TURN: PDF is sourced from the Word document created this turn',
      !!firstDocx &&
        !!firstPdf &&
        Array.isArray(firstPdf.meta?.sourceDocumentIds) &&
        firstPdf.meta.sourceDocumentIds.includes(firstDocx.id),
      JSON.stringify({
        pdfSources: firstPdf?.meta?.sourceDocumentIds,
        createdDocx: firstDocx?.id,
      })
    );
    check(
      'cross-format FIRST TURN: PDF export was app-bound to the created Word document',
      firstPdf?.meta?.sourceProvenance?.boundByApp === true &&
        firstPdf?.meta?.sourceProvenance?.sourceDocumentId === firstDocx?.id,
      JSON.stringify(firstPdf?.meta?.sourceProvenance)
    );
    check(
      'cross-format FIRST TURN: PDF source hash equals the created Word bytes',
      !!firstDocx?.meta?.sha256 &&
        String(firstPdf?.meta?.sourceSha256?.[firstDocx.id] ?? '') === String(firstDocx.meta.sha256),
      JSON.stringify({
        pdfSourceHash: firstPdf?.meta?.sourceSha256,
        docxHash: firstDocx?.meta?.sha256,
      })
    );
    check(
      'cross-format FIRST TURN: Word was visually verified (Word rendering completed)',
      firstDocx?.meta?.fileFacts?.verificationLevel === 'visually_verified',
      JSON.stringify({
        verificationLevel: firstDocx?.meta?.fileFacts?.verificationLevel,
        rendering: firstDocx?.meta?.fileFacts?.rendering,
      })
    );

    let cross = generatedDocs(kb.id).slice(before);
    let formats = new Set(cross.map((doc) => String(doc.name ?? '').toLowerCase().split('.').pop()));
    if (!formats.has('pdf')) {
      // A subsequent explicit operator request is a genuine continuation, not a
      // concealed retry; the first-turn result above remains recorded as FAILED.
      const wordName = cross.find((doc) => String(doc.name ?? '').toLowerCase().endsWith('.docx'))?.name;
      await sendTurn(
        driver,
        wordName
          ? `Búðu núna til PDF-afrit af „${wordName}“ og vistaðu það í verkefninu.`
          : 'Búðu núna til PDF-afrit af Word-samantektinni og vistaðu það í verkefninu.'
      );
      cross = generatedDocs(kb.id).slice(before);
      formats = new Set(cross.map((doc) => String(doc.name ?? '').toLowerCase().split('.').pop()));
    }
    check('cross-format: Word produced', formats.has('docx'), cross.map((d) => d.name).join(', '));
    check('cross-format: PDF produced', formats.has('pdf'), cross.map((d) => d.name).join(', '));
    check('cross-format: Excel produced', formats.has('xlsx'), cross.map((d) => d.name).join(', '));

    // ── 9. Sources unchanged, artifacts linked ──────────────────────────────
    for (const [key, path] of Object.entries(fixtures)) {
      check(`source ${key} unchanged`, sha256(path) === beforeHashes[key]);
    }
    const artifacts = artifactRows(project.id);
    check('Work Products were created', artifacts.length >= 3, artifacts.map((a) => a.title).join(', '));
    const revisionCounts = dbRows(
      'SELECT a.id, COUNT(r.id) AS n FROM artifacts a LEFT JOIN artifact_revisions r ON r.artifact_id = a.id WHERE a.project_id = ? GROUP BY a.id',
      project.id
    );
    check(
      'Work Products carry revisions',
      revisionCounts.length >= 3 && revisionCounts.every((row) => Number(row.n) > 0),
      JSON.stringify(revisionCounts)
    );

    // ── 10. Restart persistence ─────────────────────────────────────────────
    const beforeRestart = generatedDocs(kb.id);
    const beforeRestartNames = beforeRestart.map((doc) => doc.name);
    await session.stop();
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: SESSION_ENV,
      label: 'file-tools-live-restart',
      mountTimeoutMs: 180000,
    });
    await waitForMount(session.driver);
    await sleep(1500);
    const afterRestart = generatedDocs(kb.id);
    const afterRestartNames = afterRestart.map((doc) => doc.name);
    const missingAfterRestart = beforeRestartNames.filter((name) => !afterRestartNames.includes(name));
    check(
      'generated files persist after restart',
      afterRestart.length >= beforeRestart.length && missingAfterRestart.length === 0,
      `before=${beforeRestart.length} after=${afterRestart.length} missing=${missingAfterRestart.join(', ')}`
    );
    const artifactsAfter = artifactRows(project.id);
    check('Work Products persist after restart', artifactsAfter.length === artifacts.length, `${artifactsAfter.length}`);

    const [prodAfterPath, prodAfter] = productionDbHash();
    report.production.after = prodAfter;
    check('production database untouched', prodAfterPath === prodPath && prodAfter === prodBefore, `${prodBefore} -> ${prodAfter}`);

    const failed = checks.filter((c) => !c.ok);
    report.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
    console.log(`${TAG} ${report.verdict}: ${checks.length - failed.length}/${checks.length}`);
    if (failed.length) process.exitCode = 1;
  } finally {
    try { await session?.stop(); } catch { /* noop */ }
    writeReport();
  }
}

main().catch((e) => {
  console.error(`${TAG} FAILED: ${e?.stack || e}`);
  writeReport();
  process.exit(1);
});
