/**
 * ATLAS RUNTIME STAGE 6 — PHASE 6: RETRIEVAL-LAYER DOCUMENT CLASSIFICATION.
 *
 * CLASSIFY BEFORE RENDER. Every KB retrieval route that can return a document,
 * chunk or projection (semantic RAG, keyword search, the `search_knowledge_base`
 * tool) must classify the ORIGINATING document before any model-visible text is
 * produced. There is no caller-discipline exception (architecture §23): leaving
 * it to `agentController`, the Notebook panel or the tool caller means a Digest
 * or PROJECT_STATE projection can reach the model as unlabelled prose — which is
 * exactly the defect this module closes.
 *
 * This module is the ONE renderer-side bridge from a retrieval result to its
 * canonical Phase-6 classification:
 *
 *   result identity (document id / asset id)
 *     → the owning document row (already scoped to the queried knowledge base)
 *     → `classifyProjectDocument` (the canonical classifier + derived currentness)
 *     → the Stage-5 token cluster, plus `[model-generated]` for a projection.
 *
 * It invents NO second provenance grammar: the tokens come from
 * `renderSemanticTokens`, and the class/currentness come from the ONE classifier.
 * An unresolvable result renders an explicit fail-closed `unknown` cluster —
 * provenance is never silently omitted, and a document is never trusted from its
 * filename, title or query similarity.
 *
 * Reads only; it writes nothing and adds no table or index.
 */

import {
  classifyProjectDocument,
  isTrustedGeneratedProjectDoc,
  type GeneratedDocLineage,
  type GeneratedDocSourceDoc,
  type GeneratedProjectDocClassification,
} from './generatedProjectDocs';
import type { ClassifiableDocument } from './documentClass';
import { MODEL_GENERATED_MARKER, renderSemanticTokens } from './vocabulary';

/** A stored knowledge-base document, as the retrieval callers already hold it. */
export interface RetrievedDocument extends ClassifiableDocument {
  knowledgeBaseId?: string;
  /** Untrusted display content; never used for classification. */
  content?: string;
  updatedAt?: number | null;
}

/** The identity a retrieval result carries for its originating document. */
export interface RetrievedDocumentRef {
  documentId?: string | null;
  assetId?: string | null;
}

function metaOf(doc: RetrievedDocument): Record<string, unknown> {
  return doc.metadata && typeof doc.metadata === 'object'
    ? (doc.metadata as Record<string, unknown>)
    : {};
}

/**
 * The trusted lineage token a source document exposes. Mirrors the digest
 * writer's own `sourceRevisionToken` (`digestService.ts`) so a recorded
 * fingerprint recomputes identically at read time. Never filename, never title.
 */
function sourceRevisionTokenOf(doc: RetrievedDocument): GeneratedDocSourceDoc {
  const meta = metaOf(doc);
  const revision =
    typeof meta.revision === 'string' && meta.revision.trim() ? meta.revision.trim() : null;
  return {
    id: String(doc.id ?? ''),
    revision,
    updatedAt: Number(doc.updatedAt ?? 0) || null,
  };
}

/**
 * Read-time lineage for a knowledge base: every non-generated document is a
 * potential source. Generated projections are excluded — a digest never counts
 * itself as its own source.
 */
export function lineageFromDocuments(docs: readonly RetrievedDocument[]): GeneratedDocLineage {
  return {
    sources: docs.filter((d) => !isTrustedGeneratedProjectDoc(d)).map(sourceRevisionTokenOf),
  };
}

/**
 * Resolve the owning document for a retrieval result, within the ALREADY scoped
 * knowledge base. Document id first (the keyword/legacy branch returns it);
 * otherwise the trusted `metadata.assetId` link the semantic branch returns.
 * Filename and title are deliberately NOT identifiers.
 */
export function resolveRetrievedDocument(
  docs: readonly RetrievedDocument[],
  ref: RetrievedDocumentRef
): RetrievedDocument | null {
  const documentId =
    typeof ref.documentId === 'string' && ref.documentId.trim() ? ref.documentId : null;
  if (documentId) {
    const byId = docs.find((d) => String(d.id ?? '') === documentId);
    if (byId) return byId;
  }
  const assetId = typeof ref.assetId === 'string' && ref.assetId.trim() ? ref.assetId : null;
  if (assetId) {
    const byAsset = docs.find((d) => {
      const meta = metaOf(d);
      return typeof meta.assetId === 'string' && meta.assetId === assetId;
    });
    if (byAsset) return byAsset;
  }
  return null;
}

/** Classify the owning document, or `null` when it could not be resolved. */
export function classifyRetrievedDocument(
  doc: RetrievedDocument | null,
  lineage: GeneratedDocLineage | null | undefined
): GeneratedProjectDocClassification | null {
  return doc ? classifyProjectDocument(doc, lineage) : null;
}

/**
 * The fail-closed cluster for a result whose owning document could not be
 * resolved. Every axis is `unknown`; it is rendered, not omitted.
 */
export const UNRESOLVED_RETRIEVAL_PROVENANCE = renderSemanticTokens({
  sourceClass: 'unknown',
  epistemic: 'unknown',
  evidenceBasis: 'unknown',
  currentness: 'unknown',
});

/** Render one classification's provenance prefix (tokens + `[model-generated]`). */
export function renderRetrievalClassification(c: GeneratedProjectDocClassification): string {
  const tokens = renderSemanticTokens({
    sourceClass: c.sourceClass,
    epistemic: c.epistemic,
    evidenceBasis: c.evidenceBasis,
    currentness: c.currentness,
  });
  return c.modelGenerated ? `${tokens} ${MODEL_GENERATED_MARKER}` : tokens;
}

/**
 * The provenance prefix for a retrieval result's owning document. An unresolved
 * document (or a null lineage) renders the explicit fail-closed cluster.
 */
export function renderRetrievedDocumentProvenance(
  doc: RetrievedDocument | null,
  lineage: GeneratedDocLineage | null | undefined
): string {
  const classification = classifyRetrievedDocument(doc, lineage);
  return classification ? renderRetrievalClassification(classification) : UNRESOLVED_RETRIEVAL_PROVENANCE;
}
