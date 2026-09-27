/**
 * Phase 3.77 — application-owned rasterization.
 *
 * PDF pages are rendered with pdfjs-dist (already a dependency, already the
 * app's PDF engine) inside the WebView: no shelling out to an external tool, no
 * default-app opening, no new binary dependency (§238/§239/§325). Images are
 * normalised through a canvas: EXIF orientation is honoured by the decode
 * (`imageOrientation: 'from-image'`), the derivative is re-encoded as JPEG —
 * which also strips EXIF GPS/device metadata before any model sees it (§26) —
 * and the ORIGINAL bytes are never modified (§25/§144).
 *
 * Everything is bounded (§23/§27): target DPI, longest side, decoded pixels per
 * page, pages per operation. The pure maths lives in `computeRenderScale` so it
 * is unit-testable without a canvas.
 */

import { VISUAL_LIMITS } from './types';
import { ensurePdfjsWorker } from '../pdfExtractor';

export interface RenderedPage {
  pageNumber: number;
  imageBase64: string;
  width: number;
  height: number;
}

export interface RenderedPageFailure {
  pageNumber: number;
  error: string;
}

export interface RenderPdfResult {
  pages: RenderedPage[];
  failures: RenderedPageFailure[];
}

/** Decode base64 without spreading huge arrays into call arguments. */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = String(base64 ?? '').replace(/^data:[^;]+;base64,/, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface RenderScaleInput {
  targetDpi?: number;
  maxSide?: number;
  maxPixels?: number;
}

/**
 * The scale a PDF page is rendered at: the 150-DPI equivalent, reduced so the
 * longest side and the total pixel count stay inside their bounds. A page that
 * is ALREADY huge at scale 1 (a poster-size plan) is scaled down, never up.
 */
export function computeRenderScale(width: number, height: number, input: RenderScaleInput = {}): number {
  const targetDpi = input.targetDpi ?? VISUAL_LIMITS.renderTargetDpi;
  const maxSide = input.maxSide ?? VISUAL_LIMITS.maxRenderedSide;
  const maxPixels = input.maxPixels ?? VISUAL_LIMITS.maxRenderPixels;
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const dpiScale = targetDpi / 72;
  const sideScale = maxSide / Math.max(w, h);
  const pixelScale = Math.sqrt(maxPixels / (w * h));
  const scale = Math.min(dpiScale, sideScale, pixelScale);
  return Math.max(0.05, Number.isFinite(scale) ? scale : 0.05);
}

export interface NormalizedImage {
  imageBase64: string;
  width: number;
  height: number;
}

/**
 * Normalise a standalone image for the reader: orientation applied, bounded
 * side, JPEG. The output never carries metadata; the input is untouched.
 */
export async function normalizeImageForVision(imageBase64: string, maxSide = VISUAL_LIMITS.maxImageSide): Promise<NormalizedImage> {
  const bytes = base64ToBytes(imageBase64);
  const blob = new Blob([bytes as unknown as BlobPart]);
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > maxSide ? maxSide / longest : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2D context unavailable');
    ctx.drawImage(bitmap, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return { imageBase64: String(dataUrl).split(',')[1] ?? '', width, height };
  } finally {
    // Bitmap close is best-effort; older engines lack it.
    try {
      (bitmap as ImageBitmap & { close?: () => void }).close?.();
    } catch {
      /* noop */
    }
  }
}

/**
 * Render the requested PDF pages to bounded JPEG derivatives. One page's
 * failure never fails the others (§343): it is reported per page and the
 * pipeline marks that page unreadable.
 */
export async function renderPdfPages(
  pdfBase64: string,
  pageNumbers: number[],
  onProgress?: (done: number, total: number) => void
): Promise<RenderPdfResult> {
  const wanted = [...new Set(pageNumbers)].filter((n) => Number.isFinite(n) && n > 0);
  const bounded = wanted.slice(0, VISUAL_LIMITS.maxPagesPerOperation);
  if (bounded.length === 0) return { pages: [], failures: [] };
  if (bounded.length !== wanted.length) {
    return { pages: [], failures: bounded.map((pageNumber) => ({ pageNumber, error: 'page_limit' })) };
  }

  ensurePdfjsWorker();
  const pdfjsLib = await import('pdfjs-dist');
  const bytes = base64ToBytes(pdfBase64);
  const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
  const pages: RenderedPage[] = [];
  const failures: RenderedPageFailure[] = [];
  try {
    for (const pageNumber of bounded) {
      try {
        if (pageNumber > doc.numPages) {
          failures.push({ pageNumber, error: 'page_missing' });
          continue;
        }
        const page = await doc.getPage(pageNumber);
        // `page.rotate` is what carries the PDF's own rotation metadata into
        // the viewport, so a rotated page renders upright (§24).
        const base = page.getViewport({ scale: 1 });
        const scale = computeRenderScale(base.width, base.height);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas 2D context unavailable');
        await page.render({ canvasContext: ctx, viewport }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        pages.push({
          pageNumber,
          imageBase64: String(dataUrl).split(',')[1] ?? '',
          width: canvas.width,
          height: canvas.height,
        });
        canvas.width = 0;
        canvas.height = 0;
      } catch (error) {
        failures.push({ pageNumber, error: error instanceof Error ? error.message : String(error) });
      }
      onProgress?.(pages.length + failures.length, bounded.length);
    }
  } finally {
    try {
      await doc.destroy();
    } catch {
      /* noop */
    }
  }
  return { pages, failures };
}
