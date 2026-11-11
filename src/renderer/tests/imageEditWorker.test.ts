/**
 * 2026-11-11 — the REAL image worker, on real pixels.
 *
 * The reported failure was not model quality alone: the worker read one spelling
 * of a shape, silently skipped anything it did not understand, reused `width` as
 * both the box size and the stroke thickness, and returned `ok: true` for an
 * image with zero changed pixels. These cases drive the actual
 * `scripts/files/file_tools.py` through the same JSON protocol the Rust command
 * uses and assert the pixels, the source hash and the refusal codes.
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
    execFileSync(PYTHON, ['-c', 'from PIL import Image, ImageDraw; print("ok")'], {
      stdio: 'pipe',
      timeout: 30_000,
    });
    available = true;
  } catch (e: any) {
    skipReason = `Python/Pillow unavailable: ${String(e?.message ?? e).slice(0, 200)}`;
  }
});

function makeImage(dir: string): string {
  const path = join(dir, 'source.png');
  const code = `
import sys
from PIL import Image, ImageDraw
img = Image.new("RGB", (800, 600), (245, 245, 245))
d = ImageDraw.Draw(img)
d.rectangle((80, 80, 400, 300), outline=(0, 0, 0), width=4)
img.save(sys.argv[1])
print("ok")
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

function edit(dir: string, source: string, operations: any[], extra: Record<string, unknown> = {}) {
  return runWorker({
    operation: 'image.edit',
    workDir: dir,
    sources: [{ path: source, name: 'source.png', documentId: 'doc-source' }],
    params: { operations, ...extra },
    outputName: 'edited.png',
  });
}

describe('professional image worker — real pixels', () => {
  it('draws a verified red frame at the requested inset and preserves the source', () => {
    if (!available) {
      expect(skipReason).not.toBe('');
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const before = sha(source);
    const result = edit(
      dir,
      source,
      [{ kind: 'frame', inset: 40, color: 'red', lineWidth: 4 }],
      { requestedVisual: { shapes: ['rect'], colors: ['#C00000'], frameInset: 40 } }
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(sha(source)).toBe(before);
    expect(result.checks.sourceUnchanged).toBe(true);
    expect(result.checks.contentChanged).toBe(true);
    expect(result.checks.annotationApplied).toBe(true);
    expect(result.checks.colorVerified).toBe(true);
    expect(result.checks.frameVerified).toBe(true);
    expect(result.facts.changedPixels).toBeGreaterThan(1000);
    expect(result.facts.changedRatio).toBeLessThan(0.1);
    const output = join(dir, result.files[0].name);
    expect(sha(output)).toBe(result.files[0].sha256);
    // The requested colour really is in the output.
    const code = `
import sys
from PIL import Image
img = Image.open(sys.argv[1]).convert("RGB")
red = sum(1 for p in img.getdata() if abs(p[0]-192) <= 8 and p[1] <= 8 and p[2] <= 8)
print(red)
`;
    const red = Number(execFileSync(PYTHON, ['-c', code, output], { encoding: 'utf8', timeout: 30_000 }).trim());
    expect(red).toBeGreaterThan(1000);
  });

  it('reads a shape nested with kind/shape/type and op-level geometry', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const first = edit(dir, source, [
      { kind: 'annotate', annotations: [{ type: 'rectangle', x: 40, y: 40, width: 720, height: 520, color: 'red' }] },
    ]);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    const second = edit(dir, source, [
      { kind: 'annotate', x: 40, y: 40, width: 720, height: 520, color: '#0055AA' },
    ]);
    expect(second.ok, JSON.stringify(second)).toBe(true);
    expect(second.facts.annotations[0].kind).toBe('rect');
  });

  it('accepts a RED model colour in the red family, but not a different colour', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const red = edit(
      dir,
      source,
      [{ kind: 'frame', inset: 40, color: '#FF0000', lineWidth: 4 }],
      {
        requestedVisual: {
          shapes: ['rect'],
          colors: ['#C00000'],
          colorFamilies: ['red'],
          frameInset: 40,
        },
      }
    );
    expect(red.ok, JSON.stringify(red)).toBe(true);
    expect(red.checks.colorVerified).toBe(true);
    const blue = edit(
      dir,
      source,
      [{ kind: 'frame', inset: 40, color: '#0055AA', lineWidth: 4 }],
      {
        requestedVisual: {
          shapes: ['rect'],
          colors: ['#C00000'],
          colorFamilies: ['red'],
          frameInset: 40,
        },
      }
    );
    expect(blue.ok).toBe(false);
    expect(blue.code).toBe('requested_color_missing');
  });

  it('treats width/height as the box size, not as a giant stroke', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const result = edit(dir, source, [
      { kind: 'rect', x: 40, y: 40, width: 700, height: 500, color: 'red', lineWidth: 4 },
    ]);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    // An outline of a 700x500 box is a few percent of the image; the old
    // `width`-as-stroke behaviour filled a huge block.
    expect(result.facts.changedRatio).toBeLessThan(0.1);
    expect(result.facts.annotations[0].lineWidth).toBe(4);
  });

  it('refuses an unknown shape, missing geometry and an invisible (no-op) annotation', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const unknown = edit(dir, source, [{ kind: 'weird', x: 10, y: 10, width: 100, height: 100 }]);
    expect(unknown.ok).toBe(false);
    expect(['operation_unsupported', 'annotation_invalid']).toContain(unknown.code);
    const missing = edit(dir, source, [{ kind: 'annotate', annotations: [{ type: 'rectangle', color: 'red' }] }]);
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe('annotation_invalid');
    const noOp = edit(dir, source, [{ kind: 'annotate', annotations: [] }]);
    expect(noOp.ok).toBe(false);
    expect(noOp.code).toBe('annotation_invalid');
  });

  it('REFUSES a text label as a substitute for an explicitly requested frame', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const result = edit(
      dir,
      source,
      [{ kind: 'text', x: 10, y: 10, text: 'ATH', color: 'red', fontSize: 24 }],
      { requestedVisual: { shapes: ['rect'], colors: ['#C00000'], frameInset: 40 } }
    );
    expect(result.ok).toBe(false);
    expect(result.code).toBe('requested_shape_missing');
  });

  it('REFUSES a frame that is not near all four edges', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const result = edit(
      dir,
      source,
      [{ kind: 'rect', x: 200, y: 150, width: 400, height: 300, color: 'red', lineWidth: 4 }],
      { requestedVisual: { shapes: ['rect'], colors: ['#C00000'], frameInset: 40 } }
    );
    expect(result.ok).toBe(false);
    expect(result.code).toBe('requested_frame_missing');
  });

  it('honours an explicit NO-text request', () => {
    if (!available) return;
    const dir = mkdtempSync(join(tmpdir(), 'gn-image-drill-'));
    const source = makeImage(dir);
    const result = edit(
      dir,
      source,
      [
        { kind: 'frame', inset: 40, color: 'red', lineWidth: 4 },
        { kind: 'text', x: 10, y: 10, text: 'ATH', color: 'red', fontSize: 24 },
      ],
      { requestedVisual: { shapes: ['rect'], colors: ['#C00000'], frameInset: 40, noText: true } }
    );
    expect(result.ok).toBe(false);
    expect(result.code).toBe('unrequested_text');
  });
});
