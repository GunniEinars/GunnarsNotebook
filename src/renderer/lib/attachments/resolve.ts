/**
 * Deterministic attachment resolution.
 *
 * The model expresses SEMANTIC criteria ("the structural engineer's latest PDF");
 * this module turns project-scoped ledger rows into ONE concrete
 * (communication, attachment ordinal) pair -- or refuses. It is pure: no IPC,
 * no store, no model. The caller supplies rows it has ALREADY scoped to the
 * turn's project (the same locks `evidence/collect.ts` uses), and this module
 * never widens that scope.
 *
 * Rules, each deliberate:
 *  - a candidate is a READABLE attachment (supported extension policy; logos,
 *    signatures and tracking images are excluded deterministically);
 *  - every supplied criterion is an AND filter;
 *  - exactly one survivor resolves; more than one refuses as ambiguous unless
 *    `latest` narrows to a single newest message -- the app never picks by
 *    array order;
 *  - a filename is a hint, never identity: candidates are (row, index) pairs,
 *    so two same-named attachments stay distinct.
 */

import type { Communication } from '../bindings';
import { capabilityOf } from './capability';

export interface AttachmentResolveCriteria {
  /** Sender display name or email, substring (case-insensitive). */
  from?: string;
  /** Subject words, ALL must appear (case-insensitive). */
  subject?: string;
  /** Attachment filename, substring (case-insensitive). */
  filename?: string;
  /** Prefer the newest matching message. */
  latest?: boolean;
  /**
   * Phase 3.77 — WHICH KIND of source the request is about.
   *
   * `false`/absent: a document request. Only text documents are candidates;
   * images are never offered, which is what keeps "read the attachment" from
   * becoming a question about logos in a message with nine signature images.
   *
   * `true`: the user explicitly asked to LOOK at something. Image candidates
   * become eligible (and documents are not) — the model expresses the INTENT,
   * the application still resolves the target.
   */
  visual?: boolean;
}

export interface AttachmentCandidate {
  communication: Communication;
  attachmentIndex: number;
  fileName: string;
}

export interface AttachmentAvailableItem {
  fileName: string;
  communicationId: string;
  subject: string;
  sender: string;
  timestamp: number;
  attachmentIndex: number;
}

export type AttachmentResolution =
  | { kind: 'resolved'; candidate: AttachmentCandidate }
  | { kind: 'ambiguous'; candidates: AttachmentCandidate[] }
  | {
      kind: 'not-found';
      available: AttachmentAvailableItem[];
      /**
       * Phase 3.77: images the CLASS FILTER excluded from this document
       * request. The read reports them ("there is an image — ask me to look at
       * it") instead of a bare "no attachments", which is the honest answer and
       * the one that teaches the user the capability exists.
       */
      excludedVisuals?: number;
      /** Images the description actually MATCHED (document search). */
      matchedExcludedImages?: AttachmentAvailableItem[];
      /** Documents the description actually MATCHED (visual search). */
      matchedExcludedDocuments?: AttachmentAvailableItem[];
    };

const MAX_LISTED = 10;

/**
 * Words a criterion can carry that identify NOTHING: articles, prepositions
 * and the attachment vocabulary itself ("the", "attached", "viðhengið",
 * "latest"). A model describing "the structural engineer's latest attached
 * PDF" copies those verbatim; matching them literally is how a resolvable
 * request reports "no attachment matched". A criterion whose words are ALL
 * filler is treated as absent rather than as an unmatched constraint — it
 * cannot narrow anything, and keeping it would only refuse.
 */
const CRITERION_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'of', 'from', 'frá', 'um', 'og', 'með',
  'attached', 'attachment', 'attachments', 'viðhengi', 'viðhengið', 'viðhengis',
  'fylgiskjal', 'fylgiskjalið', 'fylgiskjöl', 'meðfylgjandi',
  'file', 'files', 'skjal', 'skjalið', 'skjöl', 'document', 'documents',
  'latest', 'newest', 'nýjasta', 'nýjustu', 'nýjast', 'seinasta',
]);

function normalize(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Distinctive words of a criterion, in order; [] when it is all filler. */
export function criterionTokens(value: unknown): string[] {
  return normalize(value)
    .split(/[^a-z0-9áéíóúýþæöð]+/u)
    .filter((token) => token.length >= 2 && !CRITERION_STOPWORDS.has(token));
}

function allTokensIn(tokens: string[], haystack: string): boolean {
  return tokens.every((token) => haystack.includes(token));
}

/** The attachment NAMES recorded on the ledger row (data; order = provider ordinal). */
export function attachmentNamesOf(row: Communication): string[] {
  try {
    const parsed = JSON.parse(String(row?.rawMetadata ?? '{}')) as Record<string, unknown>;
    const list = parsed?.attachments;
    if (!Array.isArray(list)) return [];
    return list.map((v) => String(v ?? ''));
  } catch {
    return [];
  }
}

function senderMatches(row: Communication, criterion: string): boolean {
  const tokens = criterionTokens(criterion);
  if (tokens.length === 0) return true;
  const haystack = `${normalize(row.senderName)} ${normalize(row.senderEmail)}`;
  return allTokensIn(tokens, haystack);
}

function subjectMatches(subject: string, criterion: string): boolean {
  const tokens = criterionTokens(criterion);
  if (tokens.length === 0) return true;
  return allTokensIn(tokens, normalize(subject));
}

function availableFrom(candidates: AttachmentCandidate[]): AttachmentAvailableItem[] {
  return candidates.slice(0, MAX_LISTED).map((c) => ({
    fileName: c.fileName,
    communicationId: String(c.communication.id),
    subject: String(c.communication.subject ?? ''),
    sender: String(c.communication.senderName ?? c.communication.senderEmail ?? ''),
    timestamp: Number(c.communication.timestamp ?? 0),
    attachmentIndex: c.attachmentIndex,
  }));
}

type CriterionField = 'from' | 'subject' | 'filename';

function fieldMatches(candidate: AttachmentCandidate, field: CriterionField, criteria: AttachmentResolveCriteria): boolean {
  if (field === 'from') return senderMatches(candidate.communication, criteria.from ?? '');
  if (field === 'subject') return subjectMatches(String(candidate.communication.subject ?? ''), criteria.subject ?? '');
  const tokens = criterionTokens(criteria.filename ?? '');
  if (tokens.length === 0) return true;
  return allTokensIn(tokens, normalize(candidate.fileName));
}

/**
 * Is this criterion a supplied constraint at all? A model describing "the
 * latest attached PDF" hands over words that identify nothing; they are not.
 */
function fieldSupplied(field: CriterionField, criteria: AttachmentResolveCriteria): boolean {
  if (field === 'from') return criterionTokens(criteria.from ?? '').length > 0;
  if (field === 'subject') return criterionTokens(criteria.subject ?? '').length > 0;
  return criterionTokens(criteria.filename ?? '').length > 0;
}

export function resolveAttachment(
  rows: Communication[],
  criteria: AttachmentResolveCriteria,
  expectedProjectId?: string
): AttachmentResolution {
  const visualIntent = criteria.visual === true;
  const documents: AttachmentCandidate[] = [];
  const realImages: AttachmentCandidate[] = [];
  const decorativeImages: AttachmentCandidate[] = [];
  for (const row of rows ?? []) {
    if (!row || row.dismissed) continue;
    // The second lock. The caller already scoped its query; a row that still
    // names a different project is not this project's attachment, whatever
    // the caller passed (the Phase 3 isolation rule, mirrored in Rust).
    if (expectedProjectId && String((row as any).projectId ?? '') !== String(expectedProjectId)) continue;
    const names = attachmentNamesOf(row);
    names.forEach((fileName, attachmentIndex) => {
      const candidate: AttachmentCandidate = { communication: row, attachmentIndex, fileName };
      switch (capabilityOf(fileName)) {
        case 'text_document':
          documents.push(candidate);
          break;
        case 'visual_image':
          realImages.push(candidate);
          break;
        case 'decorative_or_inline':
          decorativeImages.push(candidate);
          break;
        default:
          break;
      }
    });
  }

  // The class filter. A document request never sees an image at all; a visual
  // request sees only images, with provider-inline-looking names (imageNNN)
  // admitted only when nothing else could be the picture — never chosen among
  // peers, never by array order (§64).
  const all: AttachmentCandidate[] = visualIntent
    ? realImages.length > 0
      ? realImages
      : decorativeImages
    : documents;

  if (all.length === 0) {
    const excludedVisuals = visualIntent ? documents.length : realImages.length + decorativeImages.length;
    return {
      kind: 'not-found',
      available: [],
      ...(excludedVisuals > 0 ? { excludedVisuals } : {}),
    };
  }

  const supplied: CriterionField[] = (['from', 'subject', 'filename'] as const).filter((f) =>
    fieldSupplied(f, criteria)
  );

  // STRICT: every supplied criterion matches (all its distinctive words).
  let candidates = all.filter((c) => supplied.every((f) => fieldMatches(c, f, criteria)));
  let viaConsistency = false;

  // CONSISTENCY: a live model describes the file loosely — "the structural
  // engineer's latest attached PDF" became `subject: "structural engineer"`
  // (matching no subject) plus `filename: "PDF"` (matching the file). When the
  // strict pass finds nothing, a candidate consistent with ANY part of the
  // description may still be the file the request meant — but ONLY when exactly
  // one candidate is. Several consistent candidates are asked about (and
  // `latest` is deliberately not allowed to break that tie — see below); none
  // is refused with the list. The rule is the target-resolution one: resolve
  // what is unambiguous; never pick among peers.
  if (candidates.length === 0 && supplied.length > 0) {
    candidates = all.filter((c) => supplied.some((f) => fieldMatches(c, f, criteria)));
    viaConsistency = true;
  }

  if (candidates.length === 0) {
    // Nothing in THIS request's class matched the description — but the other
    // class might have, and saying so is the difference between "no such file"
    // and "that message carries an image; ask me to look at it". A description
    // that matches an image while the project also holds unrelated PDFs must
    // not be answered with a list of those PDFs and nothing else.
    const excludedPool = visualIntent ? documents : [...realImages, ...decorativeImages];
    const excludedMatches = excludedPool.filter((c) => supplied.every((f) => fieldMatches(c, f, criteria)));
    return {
      kind: 'not-found',
      available: availableFrom(all),
      ...(visualIntent
        ? excludedMatches.length
          ? { matchedExcludedDocuments: availableFrom(excludedMatches) }
          : {}
        : excludedMatches.length
          ? { matchedExcludedImages: availableFrom(excludedMatches) }
          : {}),
    };
  }

  const byNewest = (a: AttachmentCandidate, b: AttachmentCandidate) => {
    const at = Number(a.communication.timestamp ?? 0);
    const bt = Number(b.communication.timestamp ?? 0);
    if (bt !== at) return bt - at;
    const aid = String(a.communication.id ?? '');
    const bid = String(b.communication.id ?? '');
    if (aid !== bid) return aid.localeCompare(bid);
    return a.attachmentIndex - b.attachmentIndex;
  };

  // `latest` narrows a STRICT match, where every candidate satisfies everything
  // the request said and only recency is left to choose by. It must NOT break a
  // tie in the CONSISTENCY set: there each candidate FAILED at least one
  // criterion, so picking the newest means dropping a constraint and then
  // choosing by date. Asked for "the structural engineer's latest attached PDF"
  // in a project whose newest PDF is the ARCHITECT's method statement, that
  // resolved the architect's file and read it under the engineer's name, with
  // provenance to match. This is `resolveWriteTarget`'s rule on the newest
  // resolver: resolve what is unambiguous, ask about peers, never pick a
  // fallback.
  if (criteria.latest && candidates.length > 1 && !viaConsistency) {
    const newest = candidates.reduce((acc, c) => Math.max(acc, Number(c.communication.timestamp ?? 0)), 0);
    candidates = candidates.filter((c) => Number(c.communication.timestamp ?? 0) === newest);
  }

  if (candidates.length === 1) {
    return { kind: 'resolved', candidate: candidates[0] };
  }

  candidates.sort(byNewest);
  return { kind: 'ambiguous', candidates: candidates.slice(0, MAX_LISTED) };
}
