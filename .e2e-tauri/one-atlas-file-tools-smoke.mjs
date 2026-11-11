/**
 * ONE ATLAS professional file tools — native smoke (2026-11-10).
 *
 * Drives the BUILT application against a disposable data root and profile and
 * calls the real Rust boundary. Proves:
 *   • the packaged `resources/file-tools/file-tools.exe` is found and used;
 *   • every operation produces a real file from authorized project sources;
 *   • the source documents are byte-identical afterwards;
 *   • the production database is untouched.
 *
 * The renderer filing path is proven by the unit suite; the live DeepSeek chat
 * path is proven by the accompanying live harness.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[file-tools-smoke]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const ROOT = join(os.tmpdir(), `gn_file_smoke_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const PYTHON = process.env.GUNNARS_FILE_PYTHON || process.env.GUNNARS_PYTHON || 'python';
const checks = [];

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  return !!ok;
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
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
d = fitz.open()
p = d.new_page(width=1190, height=842)
p.insert_text((72,72), 'G9 - Burðarveggur - teikning 001', fontsize=20)
p.insert_text((72,110), 'Verkís hf. - gerviteikning', fontsize=12)
p2 = d.new_page(width=1190, height=842)
p2.insert_text((72,72), 'Blaðsíða 2 - upprunalegt efni', fontsize=14)
d.save(pdf)

pdf2 = os.path.join(out, 'Teikning 001 - rev B.pdf')
d2 = fitz.open(pdf)
d2[0].insert_text((300,300), 'REV B - breyting', fontsize=14)
d2.save(pdf2)

docx = os.path.join(out, 'Stöðuskýrsla.docx')
doc = Document()
doc.add_heading('Upprunaleg stöðuskýrsla', 1)
doc.add_paragraph('Þetta er upprunalegt efni sem á að varðveitast.')
doc.add_heading('Kafli 2', 2)
doc.add_paragraph('Efni í kafla 2.')
doc.save(docx)

xlsx = os.path.join(out, 'Kostnaðaráætlun.xlsx')
wb = Workbook()
ws = wb.active
ws.title = 'Kostnaður'
ws.append(['Verkþáttur', 'Magn', 'Einingaverð', 'Samtals'])
ws.append(['Steypa', 12, 25000, '=B2*C2'])
ws.append(['Járn', 40, 3500, '=B3*C3'])
ws.append(['Samtals', None, None, '=SUM(D2:D3)'])
wb.save(xlsx)

pptx = os.path.join(out, 'Kynning.pptx')
prs = Presentation()
slide = prs.slides.add_slide(prs.slide_layouts[1])
slide.shapes.title.text = 'Upprunaleg kynning'
slide.placeholders[1].text = 'Efni'
prs.save(pptx)

img = os.path.join(out, 'Ljósmynd.png')
im = Image.new('RGB', (800, 600), (245,245,245))
dr = ImageDraw.Draw(im)
dr.rectangle((80,80,400,300), outline=(0,0,0), width=4)
dr.text((100,100), 'Synthetic site photo', fill=(0,0,0))
im.save(img)
`;
  execFileSync(PYTHON, ['-c', code, DOCS], { stdio: 'pipe', timeout: 120_000 });
  return {
    pdf: join(DOCS, 'Teikning 001.pdf'),
    pdf2: join(DOCS, 'Teikning 001 - rev B.pdf'),
    docx: join(DOCS, 'Stöðuskýrsla.docx'),
    xlsx: join(DOCS, 'Kostnaðaráætlun.xlsx'),
    pptx: join(DOCS, 'Kynning.pptx'),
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

function writeBase64(path, base64) {
  writeFileSync(path, Buffer.from(base64, 'base64'));
}

function productionDbHash() {
  const p = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
  return [p, existsSync(p) ? sha256(p) : null];
}

async function main() {
  for (const dir of [ROOT, PROFILE, DOCS]) mkdirSync(dir, { recursive: true });
  const fixtures = makeFixtures();
  const beforeHashes = Object.fromEntries(Object.entries(fixtures).map(([k, v]) => [k, sha256(v)]));
  const [prodPath, prodBefore] = productionDbHash();
  let session = null;
  const report = { kind: 'one-atlas-file-tools-smoke', appExe: APP_EXE, root: ROOT, checks, outputs: {}, production: { path: prodPath, before: prodBefore } };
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
      label: 'file-tools-smoke',
      mountTimeoutMs: 180000,
    });
    const driver = session.driver;
    // Excel/PowerPoint COM recalculation can exceed WebDriver's 30 s default
    // script timeout on a busy machine. The app itself has no such timeout;
    // this only stops the harness from reporting a false product failure.
    await driver.manage().setTimeouts({ script: 300000 });
    await waitForMount(driver);
    await sleep(1000);

    const env = await invoke(driver, 'file_tools_environment');
    check('packaged worker detected', env?.ok === true && env?.packaged === true, JSON.stringify(env?.worker ?? env));

    const project = await invoke(driver, 'project_create', {
      data: { name: 'E2E File Tools (synthetic)', status: 'active', description: 'Synthetic file-tool smoke.' },
    });
    const kb = await invoke(driver, 'knowledgebase_create', { data: { name: 'Files (synthetic)' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });

    const ids = {};
    for (const [key, path] of Object.entries(fixtures)) {
      const up = await invoke(driver, 'dialog_parse_and_upload_file', {
        data: { knowledgeBaseId: kb.id, filePath: path },
      });
      ids[key] = up?.document?.id;
      check(`upload ${key}`, !!ids[key], ids[key]);
    }

    const outDir = join(ROOT, 'outputs');
    mkdirSync(outDir, { recursive: true });

    async function run(operation, sourceKeys, params, outputName) {
      const res = await invoke(driver, 'file_tools_execute', {
        data: {
          operation,
          projectId: project.id,
          sourceDocumentIds: sourceKeys.map((k) => ids[k]),
          params,
          outputName,
        },
      });
      if (!res?.ok) {
        check(`${operation} executed`, false, res?.reason ?? JSON.stringify(res));
        return null;
      }
      const file = res.files?.[0];
      if (!file?.base64) {
        check(`${operation} returned a file`, false, JSON.stringify(res));
        return null;
      }
      const path = join(outDir, file.name);
      writeBase64(path, file.base64);
      report.outputs[operation] = { name: file.name, bytes: file.bytes, sha256: file.sha256, facts: res.facts, checks: res.checks, worker: res.worker };
      check(`${operation} produced a file`, existsSync(path) && readFileSync(path).length > 0, `${file.name} ${file.bytes}b`);
      return { path, res };
    }

    await run('pdf.annotate', ['pdf'], {
      annotations: [
        { kind: 'text', page: 1, x: 80, y: 200, text: 'ATH: Staðfesta burðarvegg', fontSize: 14 },
        { kind: 'rect', page: 1, x: 200, y: 300, width: 300, height: 140, color: '#0055AA', text: 'Svaði' },
      ],
    }, 'Merkt teikning.pdf');

    await run('pdf.create', [], {
      title: 'Skýrsla',
      pageSize: 'A3', orientation: 'landscape',
      blocks: [
        { type: 'heading', level: 1, text: 'Verkefnaskýrsla' },
        { type: 'paragraph', text: 'Þetta er íslensk skýrsla með áðíóúýþæö.' },
        { type: 'table', headers: ['Verkþáttur', 'Staða'], rows: [['Steypa', 'Lokið']] },
      ],
    }, 'Skýrsla.pdf');

    const compare = await invoke(driver, 'file_tools_execute', {
      data: {
        operation: 'pdf.compare',
        projectId: project.id,
        sourceDocumentIds: [ids.pdf, ids.pdf2],
        params: {},
      },
    });
    report.outputs['pdf.compare'] = compare;
    check(
      'pdf.compare reports a change',
      compare?.ok === true &&
        ((compare.facts?.changedTextPages?.length ?? 0) + (compare.facts?.changedVisualPages?.length ?? 0) > 0),
      JSON.stringify(compare?.facts?.changedTextPages),
    );

    await run('docx.create', ['image'], {
      title: 'Stöðuskýrsla', subtitle: 'Verkís hf.', header: 'ONE ATLAS', footer: 'Stöðuskýrsla', pageNumbers: true,
      blocks: [
        { type: 'heading', level: 1, text: 'Inngangur' },
        { type: 'paragraph', text: 'Þetta er íslensk skýrsla með áðíóúýþæö.' },
        { type: 'table', headers: ['Verkþáttur', 'Staða'], rows: [['Steypa', 'Í vinnslu']] },
        { type: 'image', documentId: ids.image, widthMm: 120, caption: 'Mynd 1' },
      ],
    }, 'Ný stöðuskýrsla.docx');

    await run('docx.edit', ['docx'], {
      ops: [
        { kind: 'append_heading', level: 2, text: 'Nýr kafli' },
        { kind: 'append_paragraph', text: 'Nýtt efni bætt við.' },
        { kind: 'replace_section', heading: 'Kafli 2', blocks: [{ type: 'paragraph', text: 'Nýtt efni í stað kafla 2.' }] },
      ],
    }, 'Breytt stöðuskýrsla.docx');

    await run('docx.to_pdf', ['docx'], {}, 'Stöðuskýrsla PDF.pdf');

    await run('xlsx.create', [], {
      sheets: [{
        name: 'Kostnaður',
        rows: [
          ['Verkþáttur', 'Magn', 'Einingaverð', 'Samtals'],
          ['Steypa', 12, 25000, '=B2*C2'],
          ['Járn', 40, 3500, '=B3*C3'],
          ['Samtals', null, null, '=SUM(D2:D3)'],
        ],
        columns: [{ width: 28 }, { width: 10 }, { width: 14, numberFormat: '#,##0 "kr."' }, { width: 16, numberFormat: '#,##0 "kr."' }],
      }],
    }, 'Ný kostnaðaráætlun.xlsx');

    await run('xlsx.edit', ['xlsx'], {
      ops: [
        { kind: 'set_cells', sheet: 'Kostnaður', cells: [{ ref: 'B2', value: 15 }] },
        { kind: 'append_rows', sheet: 'Kostnaður', rows: [['Vinna', 10, 12000, '=B5*C5']] },
      ],
    }, 'Breytt kostnaðaráætlun.xlsx');

    await run('pptx.create', ['image'], {
      title: 'Stöðufundur',
      slides: [
        { title: 'Staða verkefnis', subtitle: 'Nóvember 2026', bullets: ['Steypu lokið', 'Járn í vinnslu'] },
        { title: 'Mynd', image: { documentId: ids.image } },
      ],
    }, 'Ný kynning.pptx');

    const imageEdit = await run('image.edit', ['image'], {
      requestedVisual: { shapes: ['rect'], colors: ['#C00000'], frameInset: 24 },
      operations: [
        { kind: 'resize', width: 640, height: 480 },
        { kind: 'frame', inset: 24, color: '#C00000', lineWidth: 6 },
        { kind: 'annotate', annotations: [{ kind: 'rect', x: 40, y: 40, width: 200, height: 120, color: '#0055AA', lineWidth: 4, text: 'ATH' }] },
        { kind: 'text', x: 30, y: 430, text: 'Merkt af ONE ATLAS', fontSize: 24 },
      ],
    }, 'Merkt mynd.png');
    check(
      'image.edit changed real pixels and verified the frame',
      imageEdit?.res?.checks?.contentChanged === true &&
        imageEdit?.res?.checks?.frameVerified === true &&
        Number(imageEdit?.res?.facts?.changedPixels ?? 0) > 0,
      JSON.stringify(imageEdit?.res?.checks),
    );

    // Source preservation.
    for (const [key, path] of Object.entries(fixtures)) {
      check(`source ${key} unchanged`, sha256(path) === beforeHashes[key]);
    }

    // Verify every produced file with independent readers.
    const verifyCode = `
import fitz, json, os, sys
from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from PIL import Image
root = sys.argv[1]
out = {}
for name in os.listdir(root):
    path = os.path.join(root, name)
    ext = os.path.splitext(name)[1].lower()
    try:
        if ext == '.pdf':
            d = fitz.open(path); out[name] = {'pages': d.page_count, 'text': len(''.join(p.get_text('text') for p in d))}
        elif ext == '.docx':
            d = Document(path); out[name] = {'paragraphs': len(d.paragraphs), 'tables': len(d.tables), 'images': len(d.inline_shapes)}
        elif ext == '.xlsx':
            w = load_workbook(path, data_only=True); ws = w['Kostnaður'] if 'Kostnaður' in w.sheetnames else w.active
            out[name] = {'sheets': w.sheetnames, 'D4': ws['D4'].value if 'Kostnaður' in w.sheetnames else None}
        elif ext == '.pptx':
            p = Presentation(path); out[name] = {'slides': len(p.slides)}
        elif ext in ('.png','.jpg','.jpeg'):
            im = Image.open(path); out[name] = {'width': im.size[0], 'height': im.size[1]}
    except Exception as exc:
        out[name] = {'error': type(exc).__name__ + ': ' + str(exc)}
print(json.dumps(out))
`;
    const verified = JSON.parse(execFileSync(PYTHON, ['-c', verifyCode, outDir], { encoding: 'utf8', timeout: 120_000 }));
    report.verified = verified;
    for (const [name, facts] of Object.entries(verified)) {
      check(`output ${name} opens`, !facts.error, JSON.stringify(facts));
    }
    check('Excel total recalculated to 440000', String(verified['Ný kostnaðaráætlun.xlsx']?.D4 ?? '').startsWith('440000'), String(verified['Ný kostnaðaráætlun.xlsx']?.D4));
    check('PowerPoint has two slides', verified['Ný kynning.pptx']?.slides === 2, JSON.stringify(verified['Ný kynning.pptx']));

    const [prodAfterPath, prodAfter] = productionDbHash();
    report.production.after = prodAfter;
    check('production database untouched', prodAfterPath === prodPath && prodAfter === prodBefore, `${prodBefore} -> ${prodAfter}`);

    const failed = checks.filter((c) => !c.ok);
    report.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
    console.log(`${TAG} ${report.verdict}: ${checks.length - failed.length}/${checks.length}`);
    mkdirSync(join(REPO, 'docs', 'acceptance-evidence', '2026-11-10-one-atlas-file-tools'), { recursive: true });
    writeFileSync(join(REPO, 'docs', 'acceptance-evidence', '2026-11-10-one-atlas-file-tools', 'native-smoke.json'), JSON.stringify(report, null, 2));
    if (failed.length) process.exitCode = 1;
  } finally {
    try { await session?.stop(); } catch { /* noop */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
  }
}

main().catch((e) => {
  console.error(`${TAG} FAILED: ${e?.stack || e}`);
  process.exit(1);
});
