/**
 * STAGE 5 — TRUSTED DOCUMENT METADATA (the smallest safe writer).
 *
 * `knowledge_base_documents.metadata` already owns durable document
 * classification. This module is the ONE place Stage-5 semantic metadata is
 * written, and it exists for one reason: `knowledgebase_update_document`
 * replaces the metadata column WHOLESALE, so a naive write silently drops
 * `isArchived`, `isDigest`, `isProjectState`, `needsOcr`, `assetId`,
 * `processingStatus`, `originalPath` and every other key. That is the exact
 * class of loss the brief forbids.
 *
 * The rules:
 *   • READ-MODIFY-WRITE MERGE: the current metadata is read, the Stage-5 keys
 *     are merged in, and the whole blob is written back — unrelated keys are
 *     preserved byte-for-byte.
 *   • ONLY the Stage-5 keys may be written through this path. A model cannot
 *     use it to write arbitrary metadata.
 *   • Values are validated against the shared vocabulary (fail closed); an
 *     unknown value is refused, never stored.
 *   • Supersession resolves WITHIN the same knowledge base (project), never
 *     across projects.
 *
 * No new table, no schema migration. Purely additive JSON metadata.
 */

import { tauriAdapter } from '../tauriAdapter';
import {
  parseCurrentness,
  parseDocRole,
  parseEvidenceBasis,
  parseSourceClass,
} from './vocabulary';
import type { KnowledgeBaseDocument } from '@/shared/types';

/**
 * The ONLY metadata keys this writer may change. Everything else on a document
 * is out of its reach by construction.
 */
export const STAGE5_DOCUMENT_METADATA_KEYS = [
  'docRole',
  'sourceClass',
  'evidenceBasis',
  'currentness',
  'revision',
  'issuedAt',
  'approved',
  'validFrom',
  'supersedesId',
  'supersededById',
] as const;

export type Stage5DocumentMetadataKey = (typeof STAGE5_DOCUMENT_METADATA_KEYS)[number];

export interface DocumentClassificationPatch {
  docRole?: unknown;
  sourceClass?: unknown;
  evidenceBasis?: unknown;
  currentness?: unknown;
  revision?: unknown;
  issuedAt?: unknown;
  approved?: unknown;
  validFrom?: unknown;
  supersedesId?: unknown;
  supersededById?: unknown;
}

export interface DocumentClassificationVerdict {
  ok: boolean;
  /** The merged metadata when `ok`, else undefined. */
  metadata?: Record<string, unknown>;
  reason?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Merge a validated Stage-5 patch into an existing metadata blob. Unrelated
 * keys are preserved; a Stage-5 key is left untouched when the patch does not
 * mention it; an explicit `null` removes it.
 */
export function mergeStage5DocumentMetadata(
  existing: Record<string, unknown> | null | undefined,
  patch: DocumentClassificationPatch
): Record<string, unknown> {
  const out: Record<string, unknown> = isPlainObject(existing) ? { ...existing } : {};
  for (const key of STAGE5_DOCUMENT_METADATA_KEYS) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === null || value === undefined || value === '') {
      delete out[key];
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** The document shape this writer reads; metadata is the only field it trusts. */
export interface ClassifiableStoredDocument {
  id?: string;
  name?: string;
  content?: string;
  metadata?: Record<string, unknown> | null;
}

/**
 * Validate a patch against the vocabulary and the same-project supersession
 * rule. `documents` is the FULL list of the document's knowledge base, so a
 * supersession target can be proved to live in the same project.
 */
export function validateDocumentClassification(
  patch: DocumentClassificationPatch,
  documents: ClassifiableStoredDocument[]
): { ok: true } | { ok: false; reason: string } {
  if (patch.docRole != null && patch.docRole !== '' && parseDocRole(patch.docRole) === null) {
    return { ok: false, reason: `"${String(patch.docRole)}" is not a known document role.` };
  }
  if (patch.sourceClass != null && patch.sourceClass !== '' && parseSourceClass(patch.sourceClass) === null) {
    return { ok: false, reason: `"${String(patch.sourceClass)}" is not a known source class.` };
  }
  if (
    patch.evidenceBasis != null &&
    patch.evidenceBasis !== '' &&
    parseEvidenceBasis(patch.evidenceBasis) === null
  ) {
    return { ok: false, reason: `"${String(patch.evidenceBasis)}" is not a known evidence basis.` };
  }
  if (patch.currentness != null && patch.currentness !== '' && parseCurrentness(patch.currentness) === null) {
    return { ok: false, reason: `"${String(patch.currentness)}" is not a known currentness state.` };
  }
  for (const key of ['revision', 'supersedesId', 'supersededById'] as const) {
    const value = patch[key];
    if (value != null && typeof value !== 'string') {
      return { ok: false, reason: `"${key}" must be text.` };
    }
  }
  for (const key of ['issuedAt', 'validFrom'] as const) {
    const value = patch[key];
    if (value != null && !(typeof value === 'number' && Number.isFinite(value))) {
      return { ok: false, reason: `"${key}" must be a timestamp.` };
    }
  }
  if (patch.approved != null && typeof patch.approved !== 'boolean') {
    return { ok: false, reason: '"approved" must be true or false.' };
  }
  // Supersession is a SAME-KNOWLEDGE-BASE (same project) relationship only.
  const ids = new Set(documents.map((d) => String(d.id ?? '')));
  for (const key of ['supersedesId', 'supersededById'] as const) {
    const value = patch[key];
    if (typeof value === 'string' && value.trim()) {
      if (!ids.has(value.trim())) {
        return {
          ok: false,
          reason: `The ${key === 'supersedesId' ? 'superseded' : 'superseding'} document is not in this project.`,
        };
      }
    }
  }
  return { ok: true };
}

/**
 * Read the document, merge the Stage-5 keys, validate, and write the whole
 * metadata blob back. Returns the merged metadata on success. Never writes
 * when validation fails.
 */
export async function classifyStoredDocument(input: {
  documentId: string;
  knowledgeBaseId: string;
  patch: DocumentClassificationPatch;
}): Promise<DocumentClassificationVerdict> {
  const documents = ((await tauriAdapter.invoke<KnowledgeBaseDocument[] | null>(
    'knowledgebase:listDocuments',
    input.knowledgeBaseId
  )) ?? []) as unknown as ClassifiableStoredDocument[];
  const current = documents.find((d) => String(d.id ?? '') === input.documentId);
  if (!current) {
    return { ok: false, reason: 'That document is not in this project.' };
  }
  const validation = validateDocumentClassification(input.patch, documents);
  if (!validation.ok) return { ok: false, reason: validation.reason };

  const merged = mergeStage5DocumentMetadata(current.metadata ?? {}, input.patch);
  try {
    await tauriAdapter.invoke('knowledgebase:updateDocument', {
      id: input.documentId,
      data: {
        content: current.content ?? '',
        metadata: merged,
      },
    });
  } catch (error) {
    return {
      ok: false,
      reason: `The document metadata could not be saved (${error instanceof Error ? error.message : String(error)}).`,
    };
  }
  return { ok: true, metadata: merged };
}
