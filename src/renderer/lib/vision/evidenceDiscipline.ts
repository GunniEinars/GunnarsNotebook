/**
 * The evidence contract for a construction survey built from IMAGES.
 *
 * Reported live (first real construction pilot): two photographs of the same
 * wall were synthesised — by the text model, from the vision captions — into a
 * demolition survey that promoted ambiguous cues into construction facts:
 * specific service identities ("cable ladder", "junction box", "process pipe"),
 * structural conclusions ("wall is primary support", "shear wall") and
 * treatment advice ("must be drained and isolated"). The raw vision output
 * contained none of it: `qwen3-vl:4b-instruct` observed objects and left
 * function, liveness and structural role alone.
 *
 * The reader prompt (`lib/vision/reader.ts`) already carries that discipline
 * for the bytes it reads, but nothing on the Notebook analysis path ever told
 * the synthesis model. This block is that missing contract. It is deliberately
 * generic construction intelligence — it names no wall, no brewery and no
 * specific trade, and it is a statement of evidence rules, not a word filter.
 *
 * App-owned and appended by `EnhancedChatPanel` only when the selected sources
 * include a visual source, so a text-only analysis is not burdened with it.
 */

export const VISUAL_EVIDENCE_DISCIPLINE = [
  '# VISUAL EVIDENCE DISCIPLINE (construction survey)',
  'The sources for this request are images or image-derived text. Keep these levels apart in every row and sentence:',
  '- OBSERVATION — only what the image itself supports (e.g. "a metallic linear service runs at lower wall level").',
  '- INFERENCE — a plausible interpretation the evidence does not prove; write it as an interpretation ("appears to be", "may be"), never as a fact.',
  '- REQUIRED VERIFICATION — what must be confirmed on site or from project documents before anything is acted on.',
  'Rules:',
  '1. If an item cannot be identified confidently, mark it "UNKNOWN — IDENTIFICATION REQUIRED" (or "Óstaðfest — þarf að bera kennsl á"). Never force it into a service category to make the inventory look complete.',
  '2. Never state what a service is for, whether it is live, isolated, drained or disconnected, or who owns it, unless that is visibly written in the source or established by a project document. Treatment advice that depends on a service identity (drain, purge, isolate gas, de-energise) stays conditional on identifying it first.',
  '3. Proximity is not connectivity. Items close together, aligned, on opposite sides of a wall, or near the same penetration are not thereby one system or connected. Where a relationship is plausible but unproven, write "POSSIBLE RELATIONSHIP — VERIFY ON SITE".',
  '4. A photograph shows that things are attached to a wall; it does not say what the wall is FOR. Never state load-bearing, shear wall, primary support or structural dependency from a photograph.',
  '5. Incomplete coverage is not negative evidence. An item absent from a photograph is not thereby absent from the site. State the coverage gap and list what would remove it.',
  '6. Enumerate visually distinct items and interfaces separately (cable ladder 1, conduit run 1, junction box 1, unidentified device 1) instead of one generic row per discipline. Never split one physical item into several to inflate the list, and never count the same physical item twice because two overlapping images show it.',
  '7. Attribute every observation to its source photograph or document by name.',
  '8. Where the evidence does not support releasing work, say so; never conclude that something is safe to remove because no hazard was visible.',
].join('\n');

/** A document whose bytes an image model read: an image, or a page that needed OCR. */
export function isVisualSource(doc: {
  type?: string | null;
  metadata?: unknown;
}): boolean {
  const type = typeof doc?.type === 'string' ? doc.type.toLowerCase() : '';
  if (type.startsWith('image/') || type === 'image') return true;
  const meta = doc && typeof doc.metadata === 'object' && doc.metadata !== null
    ? (doc.metadata as Record<string, unknown>)
    : undefined;
  return meta?.needsOcr === true;
}

/** True when at least one of the documents the turn was built from is visual. */
export function hasVisualSource(docs: Array<{ type?: string | null; metadata?: unknown }>): boolean {
  return Array.isArray(docs) && docs.some((d) => isVisualSource(d));
}

/**
 * The heading that opens the discipline block — the app's marker for the point
 * where its OWN instruction text begins (the block is appended to the end of the
 * turn message by `EnhancedChatPanel`, and anything a later layer appends after
 * it is app-owned too).
 */
const DISCIPLINE_HEADING = '# VISUAL EVIDENCE DISCIPLINE';

/**
 * A line only the app's own block carries. The strip must remove the APP's text,
 * never a user's words that merely mention the heading (3.79.5): the previous
 * rule cut at the FIRST heading occurrence anywhere in the message, so a user
 * asking about the heading ("Hvað þýðir # VISUAL EVIDENCE DISCIPLINE?") lost
 * everything after it, and the router classified the remainder. Anchoring on a
 * sentence from the constant — which `EnhancedChatPanel` appends verbatim —
 * makes a false positive require a verbatim copy of the block.
 */
const DISCIPLINE_SIGNATURE = 'The sources for this request are images or image-derived text.';

/**
 * 3.79.4 — app-owned instruction text is not the user's request.
 *
 * The discipline block rides the turn message so the MODEL reads it. The router
 * was reading it too: `extractCleanMessage` found no marker in the composed
 * Notebook message and handed the whole thing to `classifyTurn` /
 * `routeCapability` / `deriveWriteEnvelope`. On the real Icelandic acceptance
 * request the block's own wording ("mark it \"UNKNOWN …\"", "Enumerate … items")
 * matched the EDIT vocabularies, the router answered `edit_artifact`, and the
 * write envelope then refused the model's correct `create_artifact` with
 * "the request asked to edit the document, not to create one" — a request that
 * says "Gerðu nýja verkvöru" (make a new work product) creating nothing.
 *
 * Same rule as the 3.78.1 fix for source blocks: the request is what the USER
 * wrote. Only the app's OWN block is removed — the LAST heading that is followed
 * by the block's signature sentence, cut to the end (the block is appended
 * last, so anything after it is app-owned too). A message that merely mentions
 * the heading is returned unchanged (3.79.5).
 */
export function stripVisualEvidenceDiscipline(message: string): string {
  const text = String(message ?? '');
  const at = text.lastIndexOf(DISCIPLINE_HEADING);
  if (at === -1) return text;
  if (!text.slice(at).includes(DISCIPLINE_SIGNATURE)) return text;
  return text.slice(0, at).replace(/\s+$/, '');
}
