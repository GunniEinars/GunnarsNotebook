/**
 * Phase 4 -- attachment ingestion: the shared types.
 *
 * An attachment is a SOURCE, never project truth. The serialised locator below
 * is the ONE structured representation of "this evidence came from a file
 * attached to a project email" -- it is written into artifact revision
 * manifests, and it is deliberately a nested locator on an existing
 * `communication` source rather than a new source type (Phase 4 contract §10).
 */

/** Structured attachment provenance. All fields are app-authored. */
export interface AttachmentSourceLocator {
  /** Provider ordinal inside the parent message's own attachment collection. */
  attachmentIndex: number;
  /** External filename -- display/audit data, never identity, never a path. */
  fileName: string;
  /** Verified actual format: 'pdf' | 'docx' | 'text' | 'csv' | 'markdown'
   *  | 'png' | 'jpeg' | 'webp'. */
  format: string;
  sizeBytes?: number;
  /** SHA-256 of the exact bytes -- content VERSION identity. */
  contentSha256?: string;
  /** Page count when the format has reliable pages (PDF only). */
  pages?: number;
  /**
   * Phase 3.77: the distinct page numbers whose evidence contributed to the
   * work product, sorted (1-based, human numbering). App-derived from the
   * selected chunks; the model never writes this.
   */
  pageNumbers?: number[];
  /**
   * Phase 3.77: how the contributing evidence was read —
   * `native_text` | `vision_transcription` | `visual_observation` | `mixed`.
   * A manifest entry can therefore answer "which source/page/image supported
   * this revision, and how was it read?" without a second vocabulary.
   */
  modality?: string;
}

/** One chunk of extracted text, as the Rust extractor produced it. */
export interface AttachmentChunkWire {
  index: number;
  text: string;
  pageNumber?: number;
  sectionTitle?: string;
  /**
   * Phase 3.77: `native_text` for parser chunks; visual chunks carry
   * `vision_transcription` or `visual_observation`. Absent means native.
   */
  modality?: string;
}

/** The structured result of `outlook_read_attachment` (Rust contract). */
export interface AttachmentReadWire {
  status:
    | 'complete'
    | 'partial'
    | 'unsupported'
    | 'protected'
    | 'text_unavailable'
    | 'failed'
    | 'refused';
  reasonCode: string;
  reason: string;
  format: string;
  communicationId: string;
  attachmentIndex: number;
  fileName: string;
  declaredExtension: string;
  sizeBytes: number;
  contentSha256: string;
  pageCount?: number | null;
  textChars: number;
  chunks: AttachmentChunkWire[];
  warnings: string[];
  truncated: boolean;
  imagesNotRead: number;
  acquireMs: number;
  extractMs: number;
}

/**
 * A successfully read attachment, held for the CONVERSATION that read it.
 * In-memory only (mirrors `workingSet.ts`): cleared when the conversation or
 * project changes, never persisted, never canonical truth. Its only durable
 * effect is the provenance locator an artifact revision may record.
 */
export interface AttachmentMaterial {
  /** `att:<communicationId>:<index>:<sha8>` -- a recall handle, not authority. */
  id: string;
  projectId: string;
  communicationId: string;
  attachmentIndex: number;
  fileName: string;
  format: string;
  sizeBytes: number;
  contentSha256: string;
  pageCount?: number;
  parentSubject: string;
  parentSender: string;
  parentTimestamp: number;
  status: 'complete' | 'partial';
  chunks: AttachmentChunkWire[];
  warnings: string[];
  registeredAt: number;
  /**
   * Phase 3.77: what the visual pass did for this source, when one ran. App
   * metrics only — counts, statuses, codes; no model prose.
   */
  visual?: {
    attempted: boolean;
    status: string;
    pagesRead: number;
    pagesFailed: number;
    pagesSkipped: number;
    reasonCode?: string;
  };
}

/**
 * Declared extensions eligible for reading. The extension is an ELIGIBILITY
 * FILTER; the bytes decide the real format (Rust verifies). Mirrors
 * `SUPPORTED_EXTENSIONS` in `src-tauri/src/commands/attachment.rs`.
 */
export const READABLE_ATTACHMENT_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'markdown', 'csv'] as const;

export function attachmentExtensionOf(fileName: string): string {
  const name = String(fileName ?? '');
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export function isReadableAttachmentName(fileName: string): boolean {
  return (READABLE_ATTACHMENT_EXTENSIONS as readonly string[]).includes(attachmentExtensionOf(fileName));
}
