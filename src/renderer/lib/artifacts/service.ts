/**
 * The artifact service — the ONE module that talks to the artifact commands.
 *
 * Everything above it (Atlas tools, the workspace UI, publishing) goes through
 * here, so the argument shapes, the read-back and the data-changed event live in
 * one audited place. The pattern is `ipc.ts`'s, applied to the one domain that
 * has a structured document inside it.
 *
 * Three rules this module owns:
 *
 *   • **Validate before writing.** `validateBlocks` runs in the renderer as well
 *     as in Rust: the renderer can refuse with the exact block and the reason in
 *     the same turn, and Rust remains the last gate rather than the only one.
 *   • **Read back after writing.** Every mutation returns the canonical detail
 *     the server replied with, never a locally patched guess. `wasApplied()`'s
 *     rule, one layer up.
 *   • **Announce the change.** A create/edit/publish emits `DATA_CHANGED_EVENT`
 *     so an open workspace, the project page and anything else refreshing on
 *     that event see it.
 */

import { tauriAdapter } from '../tauriAdapter';
import { DATA_CHANGED_EVENT } from '../constants';
import type {
  ArtifactDetail,
  ArtifactPublication,
  ArtifactPublishCommit,
  ArtifactRevision,
  ArtifactSummary,
} from '../bindings';
import { type ArtifactBlock, type ArtifactDocument, validateBlocks } from './blocks';
import type { AttachmentSourceLocator } from '../attachments/types';

export type { ArtifactDetail, ArtifactPublication, ArtifactRevision, ArtifactSummary };

/**
 * Tell every open view that the artifact library changed.
 *
 * Emitted directly rather than through `toolExecutor.emitDataChanged` — that
 * import would be a cycle (`toolExecutor` imports this module), and the event
 * is the app-wide contract, not the executor's.
 */
function emitArtifactChanged(action: 'create' | 'update' | 'delete', id?: string, origin?: string): void {
  window.dispatchEvent(
    new CustomEvent(DATA_CHANGED_EVENT, { detail: { type: 'artifact', action, id, origin } })
  );
}

export interface SourceManifestEntry {
  sourceType: string;
  sourceId: string;
  /** Optional human label; display may prefer the live row's own label. */
  label?: string;
  /** Epoch ms of the evidence as it was when the revision was made. */
  at?: number;
  note?: string;
  /**
   * Phase 4 — structured attachment provenance: when the evidence came from a
   * FILE attached to the parent message (sourceType `communication`), this
   * says which file, its verified format, size and content hash. Never parsed
   * back into identity; never shown in the professional document.
   */
  attachment?: AttachmentSourceLocator;
  /**
   * 3.79.0 — visual-evidence provenance, APP-WRITTEN from the canonical
   * resolver. It records what actually happened, so nothing can imply the
   * synthesis provider saw pixels it never received:
   *
   *   `ingest_vision`  — the image was analysed at ingestion and its resulting
   *                      TEXT (caption / visible text) was what reached the
   *                      synthesis model;
   *   `none_recorded`  — no ingest-time vision analysis is on record for it.
   */
  visual?: VisualManifestRecord;
}

export interface VisualManifestRecord {
  /** SHA-256 of the canonical source bytes this revision embedded. */
  contentSha256?: string;
  format?: string;
  width?: number;
  height?: number;
  analysis: 'ingest_vision' | 'none_recorded';
  visionModel?: string;
}

export interface CreateArtifactInput {
  projectId: string;
  title: string;
  artifactType: string;
  blocks: ArtifactBlock[];
  sourceManifest?: SourceManifestEntry[];
  templateKey?: string;
  createdBy?: string;
}

export interface UpdateArtifactInput {
  id: string;
  blocks?: ArtifactBlock[];
  title?: string;
  changeSummary?: string;
  sourceManifest?: SourceManifestEntry[];
  createdBy?: string;
  /**
   * The revision this edit was computed against. When given, Rust refuses the
   * write if the document has moved on — an edit computed against revision N
   * must never silently replace revision N+1.
   */
  baseRevisionId?: string;
}

/** One transactional publication: bytes, document row, record and status. */
export interface PublishCommitInput {
  artifactId: string;
  revisionId: string;
  knowledgeBaseId: string;
  /** The label the caller rendered into the document; Rust must agree. */
  expectedDocumentRevision: string;
  /** File name WITHOUT the label and extension — Rust appends both. */
  fileStem: string;
  format: 'docx';
  base64Content: string;
  /** Plain text of the document, so the filed row is searchable. */
  documentContent?: string;
  metadata?: Record<string, unknown>;
}

/** What `artifact_publish_commit` stored — generated from the Rust struct. */
export type PublishCommitResult = ArtifactPublishCommit;

class ArtifactServiceError extends Error {}

function assertValid(blocks: ArtifactBlock[]): void {
  const issues = validateBlocks(blocks);
  if (issues.length > 0) {
    const first = issues[0];
    throw new ArtifactServiceError(
      `The document would be invalid (${first.message}). Nothing was changed.`
    );
  }
}

export const artifactService = {
  async list(projectId?: string): Promise<ArtifactSummary[]> {
    return (await tauriAdapter.invoke<ArtifactSummary[]>('artifact_list', {
      projectId: projectId ?? null,
    })) ?? [];
  },

  async get(id: string): Promise<ArtifactDetail | null> {
    return tauriAdapter.invoke<ArtifactDetail | null>('artifact_get', { id });
  },

  /**
   * The document as the block model — the one place the wire JSON is parsed, so
   * a hand-edited or older row cannot crash a caller with a half-shaped object.
   */
  async getDocument(id: string): Promise<{ detail: ArtifactDetail; document: ArtifactDocument } | null> {
    const detail = await this.get(id);
    if (!detail) return null;
    const blocks = Array.isArray(detail.revision.blocks)
      ? (detail.revision.blocks as unknown as ArtifactBlock[])
      : [];
    return {
      detail,
      document: { title: detail.summary.title, artifactType: detail.summary.artifactType, blocks },
    };
  },

  async create(input: CreateArtifactInput): Promise<ArtifactDetail> {
    assertValid(input.blocks);
    const detail = await tauriAdapter.invoke<ArtifactDetail>('artifact_create', {
      data: {
        projectId: input.projectId,
        title: input.title,
        artifactType: input.artifactType,
        templateKey: input.templateKey ?? '',
        blocks: input.blocks,
        sourceManifest: input.sourceManifest ?? [],
        createdBy: input.createdBy ?? 'atlas',
      },
    });
    emitArtifactChanged('create', detail?.summary?.id);
    return detail;
  },

  /** Append a revision — the edit that is meant to be recoverable. */
  async revise(input: UpdateArtifactInput): Promise<ArtifactDetail> {
    if (input.blocks) assertValid(input.blocks);
    const detail = await tauriAdapter.invoke<ArtifactDetail>('artifact_update', {
      data: {
        id: input.id,
        ...(input.blocks ? { blocks: input.blocks } : {}),
        ...(input.title ? { title: input.title } : {}),
        ...(input.changeSummary ? { changeSummary: input.changeSummary } : {}),
        ...(input.sourceManifest ? { sourceManifest: input.sourceManifest } : {}),
        ...(input.baseRevisionId ? { baseRevisionId: input.baseRevisionId } : {}),
        createdBy: input.createdBy ?? 'atlas',
      },
    });
    emitArtifactChanged('update', input.id, input.createdBy ?? 'atlas');
    return detail;
  },

  /**
   * The editor's autosave. Updates the current DRAFT revision in place; a
   * published revision is never rewritten (Rust appends a new working revision
   * instead), and with `baseRevisionId` a save computed against a document that
   * has since moved on is refused rather than erasing the newer revision.
   */
  async autosave(input: {
    id: string;
    blocks: ArtifactBlock[];
    title?: string;
    baseRevisionId?: string;
  }): Promise<ArtifactDetail> {
    assertValid(input.blocks);
    const detail = await tauriAdapter.invoke<ArtifactDetail>('artifact_autosave', {
      data: {
        id: input.id,
        blocks: input.blocks,
        ...(input.title ? { title: input.title } : {}),
        ...(input.baseRevisionId ? { baseRevisionId: input.baseRevisionId } : {}),
      },
    });
    emitArtifactChanged('update', input.id, 'autosave');
    return detail;
  },

  async listRevisions(artifactId: string): Promise<ArtifactRevision[]> {
    return (
      (await tauriAdapter.invoke<ArtifactRevision[]>('artifact_revision_list', { artifactId })) ?? []
    );
  },

  async getRevision(id: string): Promise<ArtifactRevision | null> {
    return tauriAdapter.invoke<ArtifactRevision | null>('artifact_revision_get', { id });
  },

  async restoreRevision(artifactId: string, revisionId: string, createdBy = 'user'): Promise<ArtifactDetail> {
    const detail = await tauriAdapter.invoke<ArtifactDetail>('artifact_revision_restore', {
      data: { artifactId, revisionId, createdBy },
    });
    emitArtifactChanged('update', artifactId);
    return detail;
  },

  /**
   * Publish: file, document row, publication record and status as ONE unit
   * (`artifact_publish_commit`). A failure at any stage leaves nothing behind.
   */
  async publishCommit(input: PublishCommitInput): Promise<PublishCommitResult> {
    const result = await tauriAdapter.invoke<PublishCommitResult>('artifact_publish_commit', {
      data: input,
    });
    emitArtifactChanged('update', input.artifactId, 'publish');
    return result;
  },

  async listPublications(artifactId: string): Promise<ArtifactPublication[]> {
    return (
      (await tauriAdapter.invoke<ArtifactPublication[]>('artifact_publication_list', { artifactId })) ?? []
    );
  },

  async setStatus(id: string, status: 'draft' | 'published' | 'archived'): Promise<ArtifactDetail> {
    const detail = await tauriAdapter.invoke<ArtifactDetail>('artifact_set_status', {
      data: { id, status },
    });
    emitArtifactChanged('update', id);
    return detail;
  },

  async remove(id: string): Promise<boolean> {
    const ok = await tauriAdapter.invoke<boolean>('artifact_delete', { id });
    emitArtifactChanged('delete', id);
    return ok;
  },
};

/**
 * Resolve an artifact by a human reference — a title or its id — the same
 * resolve-or-refuse rule every register write follows.
 *
 * Deliberately NOT a substring search with a fallback: two artifacts in one
 * project may legitimately share a title prefix ("Execution Plan — Prework" /
 * "Execution Plan — Construction"), and choosing between them is exactly the
 * guess `targetResolution.ts` exists to end. An exact match (case-insensitive,
 * trimmed) wins outright; a unique substring match is accepted; anything else
 * refuses with the candidates.
 */
export interface ArtifactResolution {
  kind: 'resolved' | 'ambiguous' | 'not-found';
  artifact?: ArtifactSummary;
  candidates: ArtifactSummary[];
  message: string;
}

export function resolveArtifactTarget(
  artifacts: ArtifactSummary[],
  reference: string | undefined
): ArtifactResolution {
  const ref = String(reference ?? '').trim();
  if (!ref) {
    return {
      kind: 'not-found',
      candidates: artifacts.slice(0, 25),
      message: 'No artifact was named and none is open. Tell me which artifact to use.',
    };
  }

  const byId = artifacts.find((a) => a.id === ref);
  if (byId) return { kind: 'resolved', artifact: byId, candidates: [], message: `Matched artifact id ${ref}.` };

  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const exact = artifacts.find((a) => norm(a.title) === norm(ref));
  if (exact) {
    return { kind: 'resolved', artifact: exact, candidates: [], message: `Matched artifact "${exact.title}".` };
  }

  const partial = artifacts.filter((a) => norm(a.title).includes(norm(ref)));
  if (partial.length === 1) {
    return {
      kind: 'resolved',
      artifact: partial[0],
      candidates: [],
      message: `Matched artifact "${partial[0].title}".`,
    };
  }
  if (partial.length > 1) {
    return {
      kind: 'ambiguous',
      candidates: partial.slice(0, 25),
      message:
        `"${ref}" matches ${partial.length} artifacts: ` +
        partial
          .slice(0, 25)
          .map((a) => `"${a.title}" (id: ${a.id})`)
          .join('; ') +
        '. Nothing was changed. Tell me which one you mean.',
    };
  }

  return {
    kind: 'not-found',
    candidates: artifacts.slice(0, 25),
    message:
      `No artifact matches "${ref}". ` +
      (artifacts.length
        ? `Existing artifacts: ${artifacts
            .slice(0, 25)
            .map((a) => `"${a.title}" (id: ${a.id})`)
            .join('; ')}. Do NOT guess an id.`
        : 'This project has no artifacts yet.') +
      ' Nothing was changed.',
  };
}

export type { ArtifactDocument };
