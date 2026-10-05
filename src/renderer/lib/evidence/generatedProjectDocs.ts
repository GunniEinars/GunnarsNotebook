/**
 * ATLAS RUNTIME STAGE 6 — PHASE 6: GENERATED PROJECT DOCUMENTS.
 *
 * A Digest or a PROJECT_STATE document is a PROJECTION: model synthesis about
 * the project, never the application's own state. It must be classified BEFORE
 * it is rendered to a model, and its `currentness` must be derived AT READ TIME
 * from trusted lineage — never stamped, never inferred from a timestamp.
 *
 * This module is the Stage-6 generated path. It DELEGATES the four semantic
 * axes (sourceClass / evidenceBasis / docRole / modality / epistemic) to the ONE
 * Stage-5 classifier, `classifyDocument`, so there is no competing format, and
 * it only replaces `currentness` for a TRUSTED generated document:
 *
 *   sourceClass  = model_narrative
 *   evidenceBasis= model_interpretation
 *   epistemic    = inferred
 *   modelGenerated = true
 *   currentness  = derived at read time (current | superseded | unknown)
 *
 * PROVENANCE IS TRUSTED, NOT GUESSED. A document is generated only when its
 * trusted row metadata/type says so (`isDigest` / `isProjectState` / a
 * `project_state` type). A file merely NAMED "PROJECT_STATE.md" or
 * "Digest.md" is NOT thereby generated: filename is a display hint, never
 * authority, and it fails closed to `unknown` (architecture §26, Correction 10).
 *
 * NO NEW STORE. This reads stored metadata and a supplied lineage; it writes
 * nothing and adds no index.
 */

import {
  classifyDocument,
  isDigestDocument,
  isProjectStateDocument,
  type ClassifiableDocument,
  type DocumentClassification,
} from './documentClass';
import { manifestEligibleForClass } from './vocabulary';
import type { Currentness } from './types';

/** True only when TRUSTED metadata/type proves a generated document. */
export function isTrustedGeneratedProjectDoc(doc: ClassifiableDocument): boolean {
  return isDigestDocument(doc) || isProjectStateDocument(doc);
}

/** True when a document's NAME looks generated but no trusted metadata proves it. */
export function looksLikeGeneratedDocName(doc: ClassifiableDocument): boolean {
  const name = String(doc.name ?? '').trim().toLowerCase().replace(/\.[a-z0-9]+$/, '');
  return name === 'project_state' || name === 'project state' || name === 'digest' || name === 'samantekt';
}

/** One canonical source document of a knowledge base, as lineage input. */
export interface GeneratedDocSourceDoc {
  id: string;
  /** A trusted revision token (`metadata.revision`), when the writer stamped one. */
  revision?: string | null;
  /** A change token the fingerprint can use when no revision was stamped. */
  updatedAt?: number | null;
}

/** The canonical (non-generated) source documents a generated doc could draw from. */
export interface GeneratedDocLineage {
  sources: readonly GeneratedDocSourceDoc[];
}

/**
 * Deterministic, order-independent fingerprint over a source set. It is the
 * CHANGE detector for read-time currentness: a digest recorded a fingerprint of
 * the exact sources it was built from, and read time recomputes that same
 * fingerprint over those same ids. It is not a timestamp and never ranks.
 */
export function computeSourceFingerprint(sources: readonly GeneratedDocSourceDoc[]): string {
  return sources
    .filter((s) => s && typeof s.id === 'string' && s.id.trim() !== '')
    .map(
      (s) =>
        `${s.id}\u0001${s.revision ?? ''}\u0001${
          typeof s.updatedAt === 'number' ? s.updatedAt : ''
        }`
    )
    .sort()
    .join('\u0002');
}

function metaOf(doc: ClassifiableDocument): Record<string, unknown> {
  return doc.metadata && typeof doc.metadata === 'object'
    ? (doc.metadata as Record<string, unknown>)
    : {};
}

function recordedSourceIds(meta: Record<string, unknown>): string[] | null {
  const raw = meta.sourceDocIds;
  if (!Array.isArray(raw)) return null;
  const ids = raw
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim());
  return ids.length > 0 ? ids : null;
}

function recordedFingerprint(meta: Record<string, unknown>): string | null {
  const raw = meta.sourceFingerprint;
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
}

/**
 * READ-TIME currentness of a generated document, from trusted lineage.
 *
 *   • A recorded `sourceFingerprint` that matches the recomputed fingerprint of
 *     the recorded source ids → `current`.
 *   • A recorded `sourceFingerprint` that no longer matches → `superseded`.
 *   • A recorded id that no longer exists → `superseded`.
 *   • Source ids recorded but NO trusted fingerprint/revision lineage → `unknown`.
 *     Same ids do NOT imply the same revisions or content: a source document can
 *     be edited in place between two digests, and only a fingerprint fixes the
 *     exact revision state a projection was built from. This is the pre-Phase-6
 *     corpus (ids recorded, no fingerprint); it must FAIL CLOSED, never be
 *     treated as current.
 *   • No trustworthy lineage at all → `unknown`. A newer `generatedAt` never
 *     makes a document current: NEWEST != CURRENT, and neither does a complete
 *     id set.
 */
export function deriveGeneratedDocCurrentness(
  doc: ClassifiableDocument,
  lineage: GeneratedDocLineage | null | undefined
): Currentness {
  if (!lineage) return 'unknown';
  const meta = metaOf(doc);
  const ids = recordedSourceIds(meta);
  if (!ids) return 'unknown';

  const byId = new Map(lineage.sources.map((s) => [s.id, s]));
  const resolved: GeneratedDocSourceDoc[] = [];
  for (const id of ids) {
    const source = byId.get(id);
    // Built from a source that no longer exists → it does not describe the
    // current corpus.
    if (!source) return 'superseded';
    resolved.push(source);
  }

  // NO FINGERPRINT = UNKNOWN. An id set that is still fully present proves the
  // sources EXIST, not that they are unchanged. Without a trusted fingerprint
  // there is no read-time basis for `current`, so it fails closed.
  const fingerprint = recordedFingerprint(meta);
  if (!fingerprint) return 'unknown';
  return fingerprint === computeSourceFingerprint(resolved) ? 'current' : 'superseded';
}

/** The four semantic axes plus the read-time derived currentness. */
export interface GeneratedProjectDocClassification extends DocumentClassification {
  /** True only for a trusted generated document (Digest / PROJECT_STATE). */
  generated: boolean;
  /**
   * Generated narrative is never a source manifest entry. Derived from the
   * Stage-5 class rule, so an `unknown` document is still non-eligible.
   */
  manifestEligible: boolean;
}

/**
 * The ONE classifier for the Stage-6 document path. Non-generated documents are
 * returned exactly as Stage 5 classified them; a trusted generated document has
 * its `currentness` replaced with the read-time derivation.
 */
export function classifyProjectDocument(
  doc: ClassifiableDocument,
  lineage?: GeneratedDocLineage | null
): GeneratedProjectDocClassification {
  const base = classifyDocument(doc);
  const generated = isTrustedGeneratedProjectDoc(doc);
  const currentness = generated ? deriveGeneratedDocCurrentness(doc, lineage) : base.currentness;
  return {
    ...base,
    currentness,
    generated,
    manifestEligible: !generated && manifestEligibleForClass(base.sourceClass),
  };
}
