/**
 * Phase 3.77 — the visual source pipeline's shared types and bounds.
 *
 * ONE pipeline, application-owned: native text first, a deterministic page
 * quality policy, bounded page rendering, the ONE structured visual reader, and
 * derived evidence that keeps its MODALITY all the way to the manifest.
 *
 * Nothing here is canonical truth. Every output is derived, untrusted source
 * material that goes through the Phase 3C serializer like any other source text.
 */

/** Where a piece of derived text came from. Preserved end to end (§45). */
export type VisualModality = 'native_text' | 'vision_transcription' | 'visual_observation';

/**
 * The frozen quality vocabulary (§17). Six states, no scores.
 *
 *   native_good         the parser's own text is complete and plausible
 *   native_suspicious   text exists but fails a quality signal (the
 *                       /Encoding-loss, corrupt-text-layer class)
 *   visual_required     no usable native text (image-only / failed page)
 *   visual_recovered    a required page successfully read visually
 *   unreadable          needed visual reading and did not get it
 *                       (backend unavailable/failed, or the page budget ran out)
 */
export type PageQualityState =
  | 'native_good'
  | 'native_suspicious'
  | 'visual_required'
  | 'visual_recovered'
  | 'unreadable';

/** Per-page extraction stats as Rust reports them. */
export interface PageStatWire {
  pageNumber: number;
  status: 'text' | 'empty' | 'failed';
  textChars: number;
  alphaChars: number;
  replacementChars: number;
  controlChars: number;
}

/** One page's final assessment for this operation. */
export interface PageAssessment {
  pageNumber: number;
  quality: PageQualityState;
  /** App-owned reason code when the page was not recovered. */
  reason?: string;
  modality?: VisualModality;
}

/** One derived chunk produced by visual reading. */
export interface VisualChunk {
  index: number;
  text: string;
  pageNumber?: number;
  modality: VisualModality;
}

export type VisualReadStatus =
  | 'not_required'
  | 'complete'
  | 'partial'
  | 'text_unavailable'
  | 'failed'
  | 'unsupported';

export interface VisualReadMetrics {
  pagesRendered: number;
  pagesRead: number;
  pagesFailed: number;
  pagesSkipped: number;
  calls: number;
  renderMs: number;
  visionMs: number;
  chars: number;
  observations: number;
}

export interface VisualReadResult {
  /** Was any visual work attempted at all? */
  attempted: boolean;
  status: VisualReadStatus;
  reasonCode?: string;
  reason?: string;
  /** Every page of the source, 1-based, in document order (§274). */
  pages: PageAssessment[];
  chunks: VisualChunk[];
  warnings: string[];
  metrics: VisualReadMetrics;
  /** Which backend answered. Source ingestion is local-only in 3.77 (§8). */
  backend: 'local';
}

/**
 * EVERY resource bound the pipeline enforces. Values are frozen here so tests
 * can assert just-below / at / just-above against the same constants the code
 * uses (§27, §143, §178-184).
 */
export const VISUAL_LIMITS = {
  /** Pages rendered/read per operation (CPU machine: tiny concurrency). */
  maxPagesPerOperation: 12,
  /** The hard ceiling on visual reader calls in one operation. */
  maxCallsPerOperation: 12,
  /** Rendered pixels for one PDF page. */
  maxRenderPixels: 4_000_000,
  /** Longest side of a rendered page, in pixels. */
  maxRenderedSide: 1600,
  /** Longest side of an image derivative handed to the reader. */
  maxImageSide: 1600,
  /** PDF render target, DPI (72 pt/inch → scale = dpi / 72). */
  renderTargetDpi: 150,
  /** Explicit visual intent on a large document inspects at most this many
   *  otherwise-good pages (the named section is not known to the app). */
  intentPageLimit: 4,
  /** Transcript per page, characters (clamped at line boundaries). */
  maxTranscriptionChars: 12_000,
  /** Observations per page/image. */
  maxObservations: 20,
  /** Characters per observation. */
  maxObservationChars: 240,
  /** Characters per uncertain item. */
  maxUncertainItems: 10,
  /** Bytes of raw model output accepted before parsing. */
  maxRawOutputChars: 60_000,
  /**
   * Reader call timeout. MEASURED on the target machine (CPU, no GPU):
   * qwen3-vl:4b-instruct transcribes a full A4 fixture page in ~178 s with
   * `think: false`; a 180 s cap cut the same page off mid-transcription. The
   * bound is per CALL and still finite — a dense page cannot run forever, and
   * `maxOperationMs` bounds the whole operation.
   */
  visionTimeoutMs: 300_000,
  /**
   * Whole-operation budget. Twelve dense pages at ~3 min each would be an
   * hour; after this the remaining pages are marked unreadable (`time_budget`)
   * and the document is partial — deferred honestly, never silently.
   */
  maxOperationMs: 600_000,
  /** Health-probe timeout. */
  probeTimeoutMs: 4_000,
} as const;

export const VISUAL_MODALITY_LABEL: Record<VisualModality, string> = {
  native_text: 'native text',
  vision_transcription: 'visual transcription',
  visual_observation: 'visual observation',
};
