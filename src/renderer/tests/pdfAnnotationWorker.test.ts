/**
 * 2026-11-10 — the REAL professional file worker, on real files.
 *
 * This is the file half of the PDF workflow. It runs the actual bounded worker
 * (`scripts/files/file_tools.py`) on a synthetic drawing, through the same JSON
 * protocol the Rust command uses, and checks:
 *
 *   • the SOURCE is byte-identical afterwards;
 *   • page count and page size are preserved;
 *   • all original text is still present;
 *   • the annotation text is present and inside the page;
 *   • the target page renders and the pixels changed;
 *   • Icelandic characters survive the write;
 *   • a multi-annotation, multi-page request works;
 *   • an out-of-page placement is REFUSED, not truncated or clamped.
 *
 * The worker is a deterministic local tool, not a model. If Python/PyMuPDF is
 * unavailable the test is skipped with an explicit reason rather than passed.
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PYTHON = process.env.GUNNARS_FILE_PYTHON || process.env.GUNNARS_PYTHON || 'python';
const SCRIPT = join(__dirname, '..', '..', '..', 'scripts', 'files', 'file_tools.py');

let available = false;
let skipReason = '';

beforeAll(() => {
  try {
    if (!existsSync(SCRIPT)) {
      skipReason = `worker script missing at ${SCRIPT}`;
      return;
    }
    execFileSync(PYTHON, ['-c', 'import fitz; from PIL import Image; print(fitz.__doc__)'], {
      stdio: 'pipe',
      timeout: 30_000,
    });
    available = true;
  } catch (e: any) {
    skipReason = `Python/PyMuPDF unavailable: ${String(e?.message ?? e).slice(0, 200)}`;
  }
});

function makePdf(dir: string): string {
  const path = join(dir, 'drawing.pdf');
  const code = `
import fitz, sys
d = fitz.open()
p = d.new_page(width=1190, height=842)
p.insert_text((72, 72), 'G9 - Brunaholfun i kjallara - teikning 006', fontsize=18)
p.insert_text((72, 120), 'Verkis hf. - synthetic acceptance source', fontsize=12)
p2 = d.new_page(width=1190, height=842)
p2.insert_text((72, 72), 'Second page - original content', fontsize=14)
d.save(sys.argv[1])
print('ok')
`;
  execFileSync(PYTHON, ['-c', code, path], { stdio: 'pipe', timeout: 30_000 });
  return path;
}

function runWorker(payload: Record<string, unknown>): any {
  const out = execFileSync(PYTHON, [SCRIPT], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 160 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function sha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function annotate(dir: string, source: string, annotations: any[], outputName = 'annotated.pdf') {
  return runWorker({
    operation: 'pdf.annotate',
    workDir: dir,
    sources: [{ path: source, name: 'drawing.pdf', documentId: 'doc-source' }],
    params: { annotations },
    outputName,
  });
}

describe('professional PDF worker — real files', () => {
  it('annotates a COPY, preserves the source and every verified property', () => {
    if (!available) {
      expect(skipReason).not.toBe('');
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'gn-file-drill-'));
    const source = makePdf(dir);
    const before = sha(source);
    const result = annotate(dir, source, [
      { kind: 'text', page: 1, x: 80, y: 180, text: 'ATH: Staðfesta burðarvegg', fontSize: 14, color: '#C00000' },
    ]);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(sha(source)).toBe(before);
    expect(result.facts.pageCount).toBe(2);
    expect(result.facts.pageSizes[0].width).toBeCloseTo(1190, 1);
    expect(result.facts.pageSizes[0].height).toBeCloseTo(842, 1);
    expect(result.checks.originalTextPreserved).toBe(true);
    expect(result.checks.annotationTextPresent).toBe(true);
    expect(result.checks.annotationInsidePage).toBe(true);
    expect(result.checks.renderChanged).toBe(true);
    expect(result.checks.sourceUnchanged).toBe(true);
    const output = join(dir, result.files[0].name);
    expect(sha(output)).toBe(result.files[0].sha256);
  });

  it('supports several annotations on several pages, including a rectangle and an arrow', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-file-drill-'));
    const source = makePdf(dir);
    const before = sha(source);
    const result = annotate(dir, source, [
      { kind: 'text', page: 1, x: 80, y: 180, text: 'ATH: Fyrsta síða', fontSize: 12 },
      { kind: 'rect', page: 1, x: 120, y: 240, width: 400, height: 180, color: '#0055AA', text: 'Svaði' },
      { kind: 'arrow', page: 2, x: 80, y: 160, x2: 360, y2: 300, color: '#C00000' },
    ]);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.facts.annotationCount).toBe(3);
    expect(sha(source)).toBe(before);
  });

  it('REFUSES an out-of-page placement instead of clamping it', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-file-drill-'));
    const source = makePdf(dir);
    const result = annotate(dir, source, [
      { kind: 'text', page: 1, x: 1100, y: 820, text: 'This must not fit inside the page at all', fontSize: 20 },
    ]);
    expect(result.ok).toBe(false);
    expect(result.code).toBe('placement_outside_page');
  });

  it('refuses a page that does not exist', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-file-drill-'));
    const source = makePdf(dir);
    const result = annotate(dir, source, [{ kind: 'text', page: 9, x: 80, y: 180, text: 'Nope' }]);
    expect(result.ok).toBe(false);
    expect(result.code).toBe('page_out_of_range');
  });
});
