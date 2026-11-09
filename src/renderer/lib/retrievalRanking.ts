/**
 * How a retrieval result set is reduced before it reaches the model.
 *
 * The backend returns one row per matching CHUNK plus one row per legacy
 * whole-document hit. Two separate problems followed from that:
 *
 *   • the same source could appear twice (a chunk hit and its whole-document
 *     row), which reads as two documents and spends the caller's budget;
 *   • one long document could fill every slot with its own chunks, hiding the
 *     other notebook the user selected.
 *
 * The backend now dedupes chunk-vs-legacy inside one notebook and labels each
 * hit with a `documentKey`. This module is the renderer half: one identity per
 * source, a per-source cap, and a total cap. It is deliberately pure so the
 * ranking rule is testable without IPC.
 */

export interface RetrievalMatchLike {
  id?: string;
  name?: string;
  /** Backend-provided source identity (asset id or document id). */
  documentKey?: string;
  assetId?: string;
  source?: string;
  score?: number;
}

export const MAX_RETRIEVAL_RESULTS = 10;

/**
 * How many hits ONE source may contribute. More than this stops being evidence
 * and becomes a document dump; the top 3 passages of a document are what a PM
 * needs in order to decide whether to open it.
 */
export const MAX_RESULTS_PER_DOCUMENT = 3;

/** The ONE identity of the source a result belongs to. */
export function retrievalDocumentKey(match: RetrievalMatchLike | null | undefined): string {
  if (!match) return '';
  return String(match.documentKey ?? match.assetId ?? match.id ?? match.name ?? '');
}

/**
 * Keep the highest-scored result per exact id, cap each source, then cap the
 * total. Input is expected to be sorted by score descending; this function
 * preserves that order and never re-sorts, so the caller's relevance decision
 * stands.
 */
export function dedupeRetrievalMatches<T extends RetrievalMatchLike>(
  matches: readonly T[],
  opts: { maxTotal?: number; maxPerDocument?: number } = {}
): T[] {
  const maxTotal = Math.max(1, opts.maxTotal ?? MAX_RETRIEVAL_RESULTS);
  const maxPerDocument = Math.max(1, opts.maxPerDocument ?? MAX_RESULTS_PER_DOCUMENT);
  const seenIds = new Set<string>();
  const perDocument = new Map<string, number>();
  const out: T[] = [];

  for (const match of matches) {
    const exactId = String(match?.id ?? match?.name ?? '');
    if (exactId) {
      if (seenIds.has(exactId)) continue;
      seenIds.add(exactId);
    }
    const documentKey = retrievalDocumentKey(match);
    const used = perDocument.get(documentKey) ?? 0;
    if (used >= maxPerDocument) continue;
    perDocument.set(documentKey, used + 1);
    out.push(match);
    if (out.length >= maxTotal) break;
  }
  return out;
}
