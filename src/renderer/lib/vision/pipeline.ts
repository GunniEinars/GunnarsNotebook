/**
 * Phase 3.77 — the ONE visual source pipeline.
 *
 *   page stats (Rust) → quality policy → required pages → bounded rendering
 *   → the structured reader (sequential; CPU machine) → derived evidence
 *   chunks with modality + page identity + coverage.
 *
 * Every dependency is injectable so the orchestration is unit-testable without
 * a canvas, a pdfjs worker or a model. Production uses the real ones.
 *
 * Determinism: which pages are read and in what order is a function of the
 * parser's stats and the request — never of model output. The CONTENT of a
 * recovered page is model-generated; its page number, source identity and
 * modality are always the application's (§124/§125/§226).
 */

import { VISUAL_LIMITS } from './types';
import type { PageAssessment, PageStatWire, VisualChunk, VisualReadMetrics, VisualReadResult } from './types';
import { assessPages, pagesToRead, requiredPages } from './pageQuality';
import { probeVisionBackend } from './backend';
import { normalizeImageForVision, renderPdfPages } from './render';
import type { RenderPdfResult } from './render';
import { readVisualSource, VisionOutputError } from './reader';
import type { ReaderInput, ReaderOutcome } from './reader';

export interface VisualReadRequest {
  kind: 'pdf' | 'image';
  /** Exact verified bytes, base64 (never a path). */
  contentBase64: string;
  fileName: string;
  pageCount?: number;
  pageStats?: PageStatWire[];
  /** Bounded task hint derived from the user's request. Context, not authority. */
  focus?: string;
  /** Explicit "look at it" intent (the `visual` tool argument). */
  visualIntent: boolean;
}

export interface VisualPipelineDeps {
  probe?: () => Promise<{ available: boolean; reasonCode?: string; reason?: string }>;
  renderPages?: (base64: string, pages: number[]) => Promise<RenderPdfResult>;
  normalizeImage?: (base64: string) => Promise<{ imageBase64: string; width: number; height: number }>;
  read?: (input: ReaderInput) => Promise<ReaderOutcome>;
  /** Clock for the operation time budget (injectable for tests). */
  now?: () => number;
}

function emptyMetrics(): VisualReadMetrics {
  return {
    pagesRendered: 0,
    pagesRead: 0,
    pagesFailed: 0,
    pagesSkipped: 0,
    calls: 0,
    renderMs: 0,
    visionMs: 0,
    chars: 0,
    observations: 0,
  };
}

/**
 * Run the visual pass for one authorized source. Never throws: every failure is
 * a status plus an app-owned reason (§130).
 */
export async function runVisualRead(
  request: VisualReadRequest,
  deps: VisualPipelineDeps = {}
): Promise<VisualReadResult> {
  const probe = deps.probe ?? probeVisionBackend;
  const renderPages = deps.renderPages ?? renderPdfPages;
  const normalizeImage = deps.normalizeImage ?? normalizeImageForVision;
  const read = deps.read ?? readVisualSource;
  const now = deps.now ?? (() => Date.now());

  const metrics = emptyMetrics();
  const warnings: string[] = [];
  const chunks: VisualChunk[] = [];
  const backend = 'local' as const;

  const isImage = request.kind === 'image';
  const assessments: PageAssessment[] = isImage
    ? [{ pageNumber: 1, quality: 'visual_required' }]
    : assessPages(request.pageStats, Number(request.pageCount) || 0);

  const required = isImage ? [1] : requiredPages(assessments);
  const toRead = isImage
    ? [1]
    : pagesToRead(assessments, request.visualIntent, VISUAL_LIMITS.maxPagesPerOperation);

  const assessmentOf = (pageNumber: number): PageAssessment | undefined =>
    assessments.find((p) => p.pageNumber === pageNumber);

  if (toRead.length === 0) {
    return {
      attempted: false,
      status: 'not_required',
      pages: assessments.map((p) => ({ ...p })),
      chunks,
      warnings,
      metrics,
      backend,
    };
  }

  const availability = await probe();
  if (!availability.available) {
    for (const pageNumber of required) {
      const page = assessmentOf(pageNumber);
      if (page) {
        page.quality = 'unreadable';
        page.reason = availability.reasonCode ?? 'vision_unavailable';
      }
    }
    const skipped = toRead.length - required.length;
    return {
      attempted: true,
      status: required.length > 0 ? 'text_unavailable' : 'not_required',
      reasonCode: availability.reasonCode ?? 'vision_unavailable',
      reason: availability.reason ?? 'the configured vision reader is unavailable',
      pages: assessments.map((p) => ({ ...p })),
      chunks,
      warnings: skipped > 0 ? [...warnings, 'the visual backend was unavailable, so no page could be read visually'] : warnings,
      metrics,
      backend,
    };
  }

  // ── Render or normalise exactly the pages that will be read ──────────────
  const renderStarted = now();
  const rendered = new Map<number, string>();
  if (isImage) {
    try {
      const normalized = await normalizeImage(request.contentBase64);
      rendered.set(1, normalized.imageBase64);
      metrics.pagesRendered = 1;
    } catch (error) {
      metrics.renderMs = now() - renderStarted;
      return {
        attempted: true,
        status: 'text_unavailable',
        reasonCode: 'render_failed',
        reason: `the image could not be decoded for visual reading (${error instanceof Error ? error.message : String(error)})`,
        pages: assessments.map((p) => ({ ...p, quality: 'unreadable', reason: 'render_failed' })),
        chunks,
        warnings,
        metrics,
        backend,
      };
    }
  } else {
    const result = await renderPages(request.contentBase64, toRead);
    for (const page of result.pages) rendered.set(page.pageNumber, page.imageBase64);
    for (const failure of result.failures) {
      const page = assessmentOf(failure.pageNumber);
      if (page) {
        page.quality = 'unreadable';
        page.reason = failure.error === 'page_limit' ? 'page_limit' : 'render_failed';
      }
      metrics.pagesFailed += 1;
    }
    metrics.pagesRendered = result.pages.length;
  }
  metrics.renderMs = now() - renderStarted;

  // ── Read the rendered pages, in document order, one at a time ────────────
  const requiredSet = new Set(required);
  const visionStarted = now();
  const operationStarted = visionStarted;
  let budgetStopped = false;
  let fatalBackendCode: string | undefined;
  for (const pageNumber of toRead) {
    const image = rendered.get(pageNumber);
    if (!image) continue; // render failed; already marked
    const page = assessmentOf(pageNumber);
    const supplementary = !requiredSet.has(pageNumber);
    const mode = request.kind === 'image' || supplementary ? 'observe' : 'transcribe';
    if (!budgetStopped && now() - operationStarted > VISUAL_LIMITS.maxOperationMs) {
      // The whole-operation budget (§184): a slow CPU vision model must not be
      // allowed to run for an hour. Everything not read yet is deferred by
      // name, the document is partial, and the warning says what to do next.
      budgetStopped = true;
      warnings.push(
        `the visual reading time budget was reached; page(s) ${[
          toRead.filter((p) => {
            const a = assessmentOf(p);
            return a && (a.quality === 'visual_required' || a.quality === 'native_suspicious');
          }).join(', '),
        ].join('')} were not read - ask for a specific page range to continue`
      );
    }
    if (budgetStopped) {
      if (page && (page.quality === 'visual_required' || page.quality === 'native_suspicious')) {
        page.quality = 'unreadable';
        page.reason = 'time_budget';
        metrics.pagesSkipped += 1;
      }
      continue;
    }
    if (metrics.calls >= VISUAL_LIMITS.maxCallsPerOperation) {
      if (page && page.quality !== 'unreadable') {
        page.quality = 'unreadable';
        page.reason = 'page_limit';
      }
      metrics.pagesSkipped += 1;
      continue;
    }
    metrics.calls += 1;
    try {
      const outcome = await read({
        imageBase64: image,
        mode,
        taskHint: request.focus,
      });
      metrics.pagesRead += 1;
      metrics.chars += outcome.text.length + outcome.observations.join(' ').length;
      metrics.observations += outcome.observations.length;
      if (page) {
        if (supplementary) {
          // The page's OWN text is already native evidence; keep the visual
          // result as observation only — no duplicated paragraphs (§73/§74).
          page.modality = 'visual_observation';
        } else {
          // 3.77.1: remember what the page was BEFORE the visual read. A page
          // that had no text at all may hand its content over to the visual
          // transcription; a page whose text merely failed a quality signal
          // keeps its own exact characters as well (see `nativeQuality`).
          page.nativeQuality = page.quality;
          page.quality = 'visual_recovered';
          page.modality = outcome.hasVisibleText ? 'vision_transcription' : 'visual_observation';
        }
      }
      pushChunks(chunks, pageNumber, outcome, supplementary, isImage);
    } catch (error) {
      metrics.pagesFailed += 1;
      const code = error instanceof VisionOutputError ? error.code : 'visual_unreadable';
      if (page) {
        page.quality = 'unreadable';
        page.reason = code;
      }
      if (code === 'vision_unavailable' || code === 'vision_timeout') {
        // Remember WHY the backend stopped: the status below must name the
        // outage, not report a document as merely unreadable.
        fatalBackendCode = code;
        warnings.push('the vision reader stopped answering during this operation');
      } else if (!warnings.some((w) => w.includes('could not be read visually'))) {
        warnings.push(
          request.kind === 'image'
            ? 'the image could not be read visually'
            : `page(s) could not be read visually (${code})`
        );
      }
      if (code === 'vision_unavailable' || code === 'vision_timeout') {
        // The backend itself is failing: stop, do not spend the rest of the budget.
        for (const remaining of toRead) {
          const other = assessmentOf(remaining);
          if (other && other.quality === 'visual_required') {
            other.quality = 'unreadable';
            other.reason = code;
          }
        }
        break;
      }
    }
  }
  metrics.visionMs = now() - visionStarted;

  for (const page of assessments) {
    if (page.quality === 'visual_required' || page.quality === 'native_suspicious') {
      page.quality = 'unreadable';
      page.reason = page.reason ?? 'page_limit';
      metrics.pagesSkipped += 1;
    }
  }

  // ── Status from REQUIRED coverage (supplementary failures do not degrade a
  //    document whose native text already covers it) ────────────────────────
  const requiredAssessments = assessments.filter((p) => requiredSet.has(p.pageNumber));
  const recovered = requiredAssessments.filter((p) => p.quality === 'visual_recovered').length;
  const unreadable = requiredAssessments.filter((p) => p.quality === 'unreadable').length;
  let status: VisualReadResult['status'];
  let reasonCode: string | undefined;
  let reason: string | undefined;
  if (unreadable === 0 && recovered > 0) {
    status = 'complete';
  } else if (recovered > 0 && unreadable > 0) {
    status = 'partial';
    reasonCode = 'pages_unreadable';
    reason = `${unreadable} page(s) that needed visual reading could not be read`;
  } else if (recovered === 0 && unreadable > 0) {
    status = 'text_unavailable';
    reasonCode = fatalBackendCode ?? 'visual_unreadable';
    reason = fatalBackendCode
      ? 'the vision reader stopped answering mid-operation'
      : 'no page that needed visual reading could be read';
  } else {
    // Only supplementary pages were inspected and all succeeded.
    status = 'not_required';
  }

  if (required.length > VISUAL_LIMITS.maxPagesPerOperation) {
    // §110/§32: the limit is stated, the coverage is preserved, and the user is
    // told what to ask for next — never a silent truncation.
    warnings.push(
      `only the first ${VISUAL_LIMITS.maxPagesPerOperation} of ${required.length} page(s) that need visual reading were processed; ` +
        `ask for a specific section or page range to inspect the rest`
    );
  }

  return {
    attempted: true,
    status,
    reasonCode,
    reason,
    pages: assessments.map((p) => ({ ...p })),
    chunks,
    warnings,
    metrics,
    backend,
  };
}

function pushChunks(
  chunks: VisualChunk[],
  pageNumber: number,
  outcome: ReaderOutcome,
  supplementary: boolean,
  isImage: boolean
): void {
  const locator = isImage ? undefined : pageNumber;
  const uncertain = outcome.uncertain.length ? `\n[uncertain: ${outcome.uncertain.join('; ')}]` : '';
  if (!supplementary && (outcome.text.trim() || outcome.uncertain.length)) {
    chunks.push({
      index: chunks.length,
      text: `${outcome.text.trim()}${uncertain}`.trim(),
      pageNumber: locator,
      modality: 'vision_transcription',
    });
  }
  if (outcome.observations.length) {
    chunks.push({
      index: chunks.length,
      text: outcome.observations.join('\n'),
      pageNumber: locator,
      modality: 'visual_observation',
    });
  }
}
