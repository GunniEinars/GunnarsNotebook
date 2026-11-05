/**
 * Document deletion — the ONE renderer-side entry point.
 *
 * The Rust purge (commands/knowledge.rs) owns the source's durable records:
 * document row, asset + extracted text/vision, chunks, chunk/question
 * embeddings, ingest jobs, doc-notes, `document_embeddings` keyed by the
 * DOCUMENT id, the ref-tree cache, and app-owned source/library files.
 *
 * The renderer ALSO holds a live copy of the vector index (`vectorStore`) and
 * its source list (`documentIndexer`, persisted in localStorage). Deleting a
 * document without clearing that copy leaves the deleted source searchable for
 * the rest of the session — the backend row is gone, but the in-memory index
 * still answers. This module performs both halves and never reports a cleanup
 * it did not do.
 *
 * It is deliberately thin: no second deletion policy, no new store. The Rust
 * report carries the rows affected, so a zero-row delete is never a success.
 */

import { tauriAdapter } from './tauriAdapter';
import { ragService } from './ragService';
import { refTreeService } from './refTreeService';

/** Mirrors `DocumentPurgeReport` in commands/knowledge.rs. */
export interface DocumentPurgeReport {
  removed: number;
  assetsRemoved: number;
  embeddingsRemoved: number;
  cachedTreesRemoved: number;
  filesRemoved: number;
  fileCleanupErrors: string[];
}

/** Mirrors `KnowledgeBasePurgeReport` in commands/knowledge.rs. */
export interface KnowledgeBasePurgeReport {
  removed: number;
  documentsRemoved: number;
  assetsRemoved: number;
  embeddingsRemoved: number;
  cachedTreesRemoved: number;
  filesRemoved: number;
  fileCleanupErrors: string[];
}

/**
 * Remove one document's vectors from the live in-memory index AND its persisted
 * `document_embeddings` rows. `documentIndexer.removeDocument` is the single
 * owner of that index; this module never edits the Maps directly.
 */
async function clearLocalDocumentIndex(documentId: string): Promise<string[]> {
  const errors: string[] = [];
  try {
    await ragService.removeDocument(documentId);
  } catch (error) {
    errors.push(`search index for ${documentId}: ${String(error)}`);
  }
  try {
    // The Rust purge already removed the SQLite ref_trees row; this evicts the
    // in-memory copy and tombstones a parse that may still be in flight.
    await refTreeService.evict(documentId);
  } catch (error) {
    errors.push(`structure cache for ${documentId}: ${String(error)}`);
  }
  return errors;
}

function normalizeErrors(report: { fileCleanupErrors?: string[] }): string[] {
  return Array.isArray(report.fileCleanupErrors) ? [...report.fileCleanupErrors] : [];
}

/**
 * Delete ONE Notebook document (from the Notebook and every project linked to
 * it) and invalidate its active retrieval index.
 */
export async function deleteKnowledgeBaseDocument(
  documentId: string
): Promise<DocumentPurgeReport> {
  const report = await tauriAdapter.invoke<DocumentPurgeReport>(
    'knowledgebase:deleteDocument',
    documentId
  );

  const fileCleanupErrors = normalizeErrors(report);
  if (report.removed > 0) {
    fileCleanupErrors.push(...(await clearLocalDocumentIndex(documentId)));
  }

  return {
    removed: Number(report.removed) || 0,
    assetsRemoved: Number(report.assetsRemoved) || 0,
    embeddingsRemoved: Number(report.embeddingsRemoved) || 0,
    cachedTreesRemoved: Number(report.cachedTreesRemoved) || 0,
    filesRemoved: Number(report.filesRemoved) || 0,
    fileCleanupErrors,
  };
}

/**
 * Delete a whole Notebook. The document ids are read BEFORE the purge so the
 * same-session vector index can be cleared for every source that lived in it;
 * another Notebook's documents are never touched.
 */
export async function deleteKnowledgeBase(
  knowledgeBaseId: string
): Promise<KnowledgeBasePurgeReport> {
  let documentIds: string[] = [];
  const preflightErrors: string[] = [];
  try {
    const rows = await tauriAdapter.invoke<Array<{ id?: string }>>(
      'knowledgebase:listDocuments',
      knowledgeBaseId
    );
    documentIds = (Array.isArray(rows) ? rows : [])
      .map((row) => String(row?.id ?? ''))
      .filter(Boolean);
  } catch (error) {
    // The Notebook can still be deleted; the live index cleanup is then
    // incomplete and must be reported rather than assumed.
    preflightErrors.push(`search index scopes for this Notebook: ${String(error)}`);
  }

  const report = await tauriAdapter.invoke<KnowledgeBasePurgeReport>(
    'knowledgebase:delete',
    { id: knowledgeBaseId }
  );

  const fileCleanupErrors = [...preflightErrors, ...normalizeErrors(report)];
  if (report.removed > 0) {
    for (const documentId of documentIds) {
      fileCleanupErrors.push(...(await clearLocalDocumentIndex(documentId)));
    }
  }

  return {
    removed: Number(report.removed) || 0,
    documentsRemoved: Number(report.documentsRemoved) || 0,
    assetsRemoved: Number(report.assetsRemoved) || 0,
    embeddingsRemoved: Number(report.embeddingsRemoved) || 0,
    cachedTreesRemoved: Number(report.cachedTreesRemoved) || 0,
    filesRemoved: Number(report.filesRemoved) || 0,
    fileCleanupErrors,
  };
}
