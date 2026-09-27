/**
 * Phase 3.77 — attachment capability classes.
 *
 * The Phase 4 rule was "a readable attachment is one whose extension we read as
 * text". Images added a second KIND of readable source, and treating every
 * image as an ordinary document candidate is exactly the nine-signature-image
 * defect the real-mailbox review proved: a message with one structural PDF and
 * nine inline signature PNGs, all `Type = 1`, would have offered the user a
 * choice among logos.
 *
 * So eligibility becomes a CLASS, and the class decides which requests a file
 * can answer at all:
 *
 *   text_document        PDF/DOCX/TXT/MD/CSV — any read request.
 *   visual_image         PNG/JPG/JPEG/WebP with a name that looks like real
 *                        content — visual requests, and only visual requests.
 *   decorative_or_inline an image whose name matches the provider's own
 *                        inline-image generation pattern (Outlook names
 *                        embedded pictures `imageNNN.png`). It is a CANDIDATE OF
 *                        LAST RESORT: never chosen while a real image exists,
 *                        never chosen for a document request, and only ever
 *                        resolved when it is the sole image and the request
 *                        explicitly asked to look at one.
 *   unsupported          everything else; refused before any acquisition.
 *
 * The ledger stores attachment NAMES only (audited: no Content-ID, no inline
 * flag, no size is kept in `raw_metadata`), and `Attachment.Type` does not
 * distinguish signatures — so this module is the deterministic policy the
 * names can support, and it deliberately errs toward asking rather than
 * choosing. It is pure: no IPC, no store, no model.
 */

import { attachmentExtensionOf } from './types';

export type AttachmentCapability =
  | 'text_document'
  | 'visual_image'
  | 'decorative_or_inline'
  | 'unsupported';

/** Text-based document extensions (the Phase 4 policy, unchanged). */
export const TEXT_DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'markdown', 'csv'] as const;

/** Visual-capable image extensions. */
export const VISUAL_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'] as const;

/**
 * The provider's own inline-image naming: Outlook generates `image001.png`,
 * `image002.jpg`, … for pictures embedded in a message body. This is a
 * deterministic PROVIDER pattern (the name was not chosen by a human), which is
 * why it is the one filename signal allowed to classify.
 */
const INLINE_STYLE_IMAGE_NAME = /^image\d{3,4}\.(png|jpe?g|gif|bmp)$/i;

export function isInlineStyleImageName(fileName: string): boolean {
  return INLINE_STYLE_IMAGE_NAME.test(String(fileName ?? '').trim());
}

export function capabilityOf(fileName: string): AttachmentCapability {
  const ext = attachmentExtensionOf(fileName);
  if ((TEXT_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) return 'text_document';
  if ((VISUAL_IMAGE_EXTENSIONS as readonly string[]).includes(ext)) {
    return isInlineStyleImageName(fileName) ? 'decorative_or_inline' : 'visual_image';
  }
  return 'unsupported';
}

/** Eligible for a DOCUMENT (text-reading) request. */
export function isDocumentCandidate(fileName: string): boolean {
  return capabilityOf(fileName) === 'text_document';
}

/** Eligible for a VISUAL request (explicit "look at…" intent). */
export function isVisualCandidate(fileName: string): boolean {
  const capability = capabilityOf(fileName);
  return capability === 'visual_image' || capability === 'decorative_or_inline';
}
