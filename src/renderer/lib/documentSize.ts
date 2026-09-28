/**
 * THE one place a Notebook document's size is turned into a label.
 *
 * The word "size" in the Sources panel and the chat document selector means the
 * FILE. All three call sites used to compute
 * `Math.round(doc.content.length / 1024) + 'KB'` — the length of whatever TEXT
 * was extracted — so a 4.2 MB photograph whose vision caption is 144 characters
 * displayed as "0 KB": a healthy image that reads as an empty or missing file.
 *
 * The real bytes are already in the list payload (`metadata.size`, written by
 * `knowledgebase_upload_file`); this module reads them, and when they are absent
 * (app-authored rows with no file at all) it says what the number it shows
 * actually measures instead of inventing a file size.
 */

/**
 * 1024-based, matching `photoDocumentationService.formatFileSize` so one file
 * shown in two places cannot read as two different sizes.
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'size unknown';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A label for one library document.
 *
 *   known file bytes        → the real size ("4.1 MB"; "0 B" when the stored
 *                             file genuinely is empty)
 *   no file bytes, text     → the extracted text's own size, labelled as text
 *   neither                 → "size unknown"
 */
export function documentSizeLabel(doc: {
  content?: string | null;
  metadata?: unknown;
}): string {
  const meta = doc && typeof doc.metadata === 'object' && doc.metadata !== null
    ? (doc.metadata as Record<string, unknown>)
    : undefined;
  const bytes = meta && typeof meta.size === 'number' ? meta.size : undefined;
  if (bytes !== undefined) return formatByteSize(bytes);
  const chars = typeof doc?.content === 'string' ? doc.content.length : 0;
  if (chars > 0) return `${formatByteSize(chars)} text`;
  return 'size unknown';
}
