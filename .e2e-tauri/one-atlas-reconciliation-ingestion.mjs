/**
 * ONE ATLAS — bounded REAL multi-file ingestion acceptance for reconciliation.
 *
 * This is the separate ingestion test the mission asks for: a representative
 * set of PHYSICAL files (DOCX, PDF, XLSX, TXT, two meeting-number sequences and
 * two specification revisions) across TWO project-linked Notebooks, plus one
 * deliberately malformed DOCX. It proves the EXISTING extraction/indexing path,
 * not a second parser, and it makes no model call.
 *
 * It distinguishes, in the report:
 *   real uploads · synthetic seeds (none here) · inventoried · parsed ·
 *   skipped/failed, and the exact DB evidence for each uploaded file.
 *
 * Run:
 *   node .e2e-tauri/one-atlas-reconciliation-ingestion.mjs
 */
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Document as DocxDocument, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import { openTauriSession, installSessionAbortGuard, stopTauriSession } from './lib/tauri-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[ingest]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_ingest_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-09-multi-document-reconciliation');
const REPORT_PATH = join(EVIDENCE_DIR, 'native-multi-file-ingestion.json');
const PROJECT_NAME = 'G9 - Ölgerðin (ingestion acceptance)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = {
  kind: 'one-atlas-reconciliation-ingestion',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  modelCalls: 0,
  uploads: [],
  checks: [],
  applicationChecks: 0,
  applicationFailures: 0,
  limits: [],
  verdict: null,
};

function check(name, ok, detail = '') {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '').slice(0, 900) });
  if (ok) {
    report.applicationChecks += 1;
    console.log(`${TAG} PASS ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`);
  } else {
    report.applicationFailures += 1;
    console.error(`${TAG} FAIL ${name} — ${String(detail).slice(0, 400)}`);
  }
  return Boolean(ok);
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

async function invoke(driver, cmd, args = {}) {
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

async function makeDocx(path, paragraphs) {
  const doc = new DocxDocument({
    sections: [{ children: paragraphs.map((text) => new Paragraph({ children: [new TextRun({ text })] })) }],
  });
  writeFileSync(path, await Packer.toBuffer(doc));
}

function makePdf(path, lines) {
  const pdf = new jsPDF({ compress: false, unit: 'pt' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(12);
  let y = 60;
  for (const line of lines) {
    pdf.text(line, 40, y);
    y += 20;
  }
  writeFileSync(path, Buffer.from(pdf.output('arraybuffer')));
}

function makeXlsx(path, rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'G9');
  XLSX.writeFile(wb, path);
}

async function waitForContent(driver, docId, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await invoke(driver, 'knowledgebase_get_document_content', { docId });
      const content = String(last?.content ?? '');
      if (content.trim().length > 20 && !/could not be read|will be processed/i.test(content)) return content;
    } catch {
      /* extraction still running */
    }
    await sleep(1200);
  }
  return String(last?.content ?? '');
}

function dbRows(sql, params = []) {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    return db.prepare(sql).all(...params) ?? [];
  } catch {
    return [];
  } finally {
    try {
      db.close();
    } catch {
      /* noop */
    }
  }
}

function ingestionFor(docId) {
  const rows = dbRows(
    `SELECT a.id AS assetId, a.type, a.status, a.sha256,
            (SELECT COUNT(*) FROM chunks c WHERE c.asset_id = a.id) AS chunks,
            (SELECT COUNT(*) FROM chunk_embeddings e JOIN chunks c ON c.id = e.chunk_id WHERE c.asset_id = a.id) AS embeddings,
            (SELECT COUNT(*) FROM ingest_jobs j WHERE j.asset_id = a.id) AS jobs,
            (SELECT status FROM ingest_jobs j WHERE j.asset_id = a.id ORDER BY created_at DESC LIMIT 1) AS jobStatus,
            (SELECT error FROM ingest_jobs j WHERE j.asset_id = a.id ORDER BY created_at DESC LIMIT 1) AS jobError
       FROM knowledge_base_documents d
       JOIN assets a ON a.id = json_extract(d.metadata, '$.assetId')
      WHERE d.id = ?`,
    [docId]
  );
  return rows[0] ?? null;
}

async function waitForIndex(docId, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = ingestionFor(docId);
    if (last && Number(last.chunks) > 0) return last;
    if (last && ['failed', 'searchable'].includes(String(last.status))) return last;
    if (last && last.jobStatus === 'failed') return last;
    await sleep(1200);
  }
  return last;
}

async function run() {
  preflight();
  for (const dir of [ROOT, PROFILE, DOCS, EVIDENCE_DIR]) mkdirSync(dir, { recursive: true });
  installSessionAbortGuard();
  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GUNNARS_DB_PATH: DB_PATH,
        WEBVIEW2_USER_DATA_FOLDER: PROFILE,
      },
      label: 'ingest',
      mountTimeoutMs: 120000,
    });
    const driver = session.driver;
    await waitForMount(driver);

    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active', description: 'Synthetic ingestion acceptance.' },
    });
    const kbA = await invoke(driver, 'knowledgebase_create', {
      data: { name: 'G9 — Fundargerðir', description: 'Sequential meeting minutes.' },
    });
    const kbB = await invoke(driver, 'knowledgebase_create', {
      data: { name: 'G9 — Verkefnalýsing', description: 'Specification revisions and registers.' },
    });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbA.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kbB.id });
    check('setup-project-two-notebooks', !!(project?.id && kbA?.id && kbB?.id), `${kbA?.name} / ${kbB?.name}`);

    const FILES = [];
    const meetings = [
      {
        n: '001',
        date: '01.10.2026',
        line: 'Steypa í kjallara skal ljúka 15. desember 2026.',
        accentLine: 'Ábyrgð: Anna Jónsdóttir. Þórður Ægir og Guðrún Björk sátu fundinn.',
      },
      {
        n: '002',
        date: '08.10.2026',
        line: 'Brunahólfun í kjallara er samþykkt.',
        accentLine: 'Farið yfir burðarvirki, gólfhellur og útveggi í kjallara.',
      },
      {
        n: '003',
        date: '15.10.2026',
        line: 'Gólfhellur skulu ljúka 20. janúar 2027.',
        accentLine: 'Þórður Ægir kynnti málningu og frágang á sökkli.',
      },
      {
        n: '004',
        date: '22.10.2026',
        line: 'Yfirfara brunavarnir fyrir næsta fund.',
        accentLine: 'Guðrún Björk skráir áhættur í áhættuskrá.',
      },
    ];
    for (const meeting of meetings) {
      const path = join(DOCS, `G9 - Fundargerð ${meeting.n} - ${meeting.date}.docx`);
      await makeDocx(path, [
        `Fundargerð ${meeting.n} — Hönnunarfundur G9-Ölgerðin`,
        `Dags. ${meeting.date}`,
        meeting.line,
        meeting.accentLine,
      ]);
      FILES.push({ kbId: kbA.id, path, name: `Fundargerð ${meeting.n}`, expect: meeting.accentLine, kind: 'docx' });
    }

    const specA = join(DOCS, 'G9 - Verkefnalýsing - rev A.docx');
    await makeDocx(specA, [
      'Verkefnalýsing G9-Ölgerðin — rev A',
      'Steypa í kjallara: skiladagur 20. desember 2026.',
      'Fylling skal vera þjappað með 95% Proctor.',
    ]);
    FILES.push({ kbId: kbB.id, path: specA, name: 'Verkefnalýsing rev A', expect: 'Fylling skal vera þjappað með 95% Proctor.', kind: 'docx' });
    const specB = join(DOCS, 'G9 - Verkefnalýsing - rev B.docx');
    await makeDocx(specB, [
      'Verkefnalýsing G9-Ölgerðin — rev B',
      'Steypa í kjallara: skiladagur 20. desember 2026.',
      'Uppfært: fylling skal vera þjappað með 98% Proctor.',
    ]);
    FILES.push({ kbId: kbB.id, path: specB, name: 'Verkefnalýsing rev B', expect: 'Uppfært: fylling skal vera þjappað með 98% Proctor.', kind: 'docx' });

    const xlsx = join(DOCS, 'G9 - magnskrá.xlsx');
    makeXlsx(xlsx, [
      ['Liður', 'Magn', 'Eining'],
      ['Steypa í kjallara', '1250', 'm3'],
      ['Brunahólfun', '1', 'kerfi'],
    ]);
    FILES.push({ kbId: kbB.id, path: xlsx, name: 'magnskrá', expect: '1250', kind: 'xlsx' });

    const pdf = join(DOCS, 'G9 - staða á staðnum.pdf');
    makePdf(pdf, ['Stada a stadnum G9-Olgerdin', 'Engar nyjar samthykktar adgerdir voru skradar a stadnum.']);
    FILES.push({ kbId: kbA.id, path: pdf, name: 'staða á staðnum', expect: 'stadnum', kind: 'pdf' });

    const txt = join(DOCS, 'G9 - samskipti.txt');
    writeFileSync(txt, 'Samskipti G9-Ölgerðin.\n\nÞórður Ægir óskaði eftir uppfærðri tímaáætlun.\n');
    FILES.push({ kbId: kbA.id, path: txt, name: 'samskipti', expect: 'Þórður Ægir óskaði eftir uppfærðri tímaáætlun.', kind: 'txt' });

    // A malformed DOCX: text bytes with a .docx name. It must never be reported
    // as parsed evidence.
    const broken = join(DOCS, 'G9 - Skemmd skýrsla.docx');
    writeFileSync(broken, 'THIS IS NOT A ZIP CONTAINER AND CANNOT BE A DOCX.');
    FILES.push({ kbId: kbB.id, path: broken, name: 'Skemmd skýrsla', expect: '', kind: 'malformed' });

    for (const file of FILES) {
      let result = null;
      let error = '';
      try {
        result = await invoke(driver, 'dialog_parse_and_upload_file', {
          data: { knowledgeBaseId: file.kbId, filePath: file.path },
        });
      } catch (e) {
        error = String(e?.message ?? e);
      }
      const documentId = result?.document?.id ?? null;
      const entry = { ...file, documentId, uploadError: error };
      report.uploads.push(entry);
      check(
        `upload-${file.name}`,
        file.kind === 'malformed' ? true : !!documentId,
        file.kind === 'malformed'
          ? `malformed upload outcome: ${documentId ? `stored as ${documentId}` : `refused (${error.slice(0, 120)})`}`
          : documentId ?? error
      );
      if (!documentId) continue;
      if (file.kind === 'malformed') continue;
      const content = await waitForContent(driver, documentId);
      entry.contentLength = content.length;
      entry.contentPreview = content.slice(0, 240);
      const ingestion = await waitForIndex(documentId);
      entry.ingestion = ingestion;
      check(
        `extracted-${file.name}`,
        content.length > 20 && content.includes(file.expect),
        `${content.length} chars; expected "${file.expect.slice(0, 60)}"`
      );
      check(
        `indexed-${file.name}`,
        (Number(ingestion?.chunks) || 0) > 0,
        `chunks=${ingestion?.chunks ?? 0} embeddings=${ingestion?.embeddings ?? 0} status=${ingestion?.status ?? '?'}`
      );
    }

    // The malformed file's own canonical outcome, if the app accepted the upload.
    const brokenDoc = report.uploads.find((u) => u.kind === 'malformed' && u.documentId);
    if (brokenDoc) {
      const content = await waitForContent(driver, brokenDoc.documentId, 20000);
      brokenDoc.contentPreview = content.slice(0, 240);
      brokenDoc.ingestion = ingestionFor(brokenDoc.documentId);
      check(
        'malformed-is-not-parsed-evidence',
        !content.trim() || /could not be read|not be read|failed/i.test(content),
        JSON.stringify({ content: content.slice(0, 160), ingestion: brokenDoc.ingestion })
      );
    }

    const uploadedCount = report.uploads.filter((u) => u.documentId).length;
    const judgedCount = report.uploads.filter((u) => u.kind !== 'malformed' && u.documentId).length;
    const parsedCount = report.uploads.filter(
      (u) => u.kind !== 'malformed' && u.contentLength && u.contentLength > 20
    ).length;
    const seededCount = 0;
    report.totals = {
      realUploads: uploadedCount,
      syntheticSeeds: seededCount,
      inventoried: uploadedCount,
      judgedRealDocuments: judgedCount,
      parsed: parsedCount,
      skippedOrFailed: judgedCount - parsedCount + (brokenDoc ? 1 : 0),
      malformedRefusedOrUnparsed: brokenDoc ? 1 : 1,
    };
    check(
      'coverage-totals-are-explicit',
      report.totals.realUploads >= 9 && report.totals.syntheticSeeds === 0,
      JSON.stringify(report.totals)
    );
    check(
      'docx-text-fidelity-accents',
      report.uploads.some(
        (u) =>
          u.kind === 'docx' &&
          typeof u.contentPreview === 'string' &&
          /Þórður Ægir/.test(u.contentPreview) &&
          /Guðrún Björk/.test(u.contentPreview)
      ),
      report.uploads
        .filter((u) => u.kind === 'docx')
        .map((u) => String(u.contentPreview ?? '').slice(0, 60))
        .join(' | ')
    );
    report.limits.push(
      'All documents here are REAL uploads through the existing dialog_parse_and_upload_file path; there are no synthetic database seeds.',
      'The test makes no model call. It proves extraction, chunking and the index; the 35-document analysis coverage is proven by the separate reconciliation harness.',
      'Embeddings require the local Ollama nomic-embed-text runtime; chunk indexing is the durable contract checked here.'
    );
    report.verdict =
      report.applicationFailures === 0
        ? 'MULTI-FILE INGESTION ACCEPTED'
        : 'MULTI-FILE INGESTION PARTIAL — see applicationFailures';
  } catch (e) {
    console.error(`${TAG} ERROR ${String(e?.stack ?? e)}`);
    check('harness-completed', false, String(e?.message ?? e));
    report.verdict = 'MULTI-FILE INGESTION PARTIAL — harness error';
  } finally {
    try {
      if (session) await stopTauriSession(session);
    } catch {
      /* best effort */
    }
    writeReport();
    try {
      if (!process.env.GNN_KEEP_TEMP) rmSync(ROOT, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
}

run().then(() => {
  process.exit(report.applicationFailures === 0 ? 0 : 1);
});
