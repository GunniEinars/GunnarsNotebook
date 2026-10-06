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
import type { Currentness, EvidenceBasis, EvidenceModality, SourceClass } from '../evidence/types';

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
   * STAGE 5 — additive, OPTIONAL provenance semantics. A legacy manifest that
   * omits them reads fail-closed as `unknown`; an existing revision's manifest
   * is an immutable historical snapshot and is never rewritten when a source's
   * metadata later changes. The vocabulary is `evidence/types.ts`.
   */
  sourceClass?: SourceClass;
  evidenceBasis?: EvidenceBasis;
  currentness?: Currentness;
  modality?: EvidenceModality;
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
  /**
   * The `asset_vision_revisions.id` that was current when this revision was
   * authored (v3.79.21). The raw image is pinned by `contentSha256`; this pins
   * the ANALYSIS state, so a later re-analysis cannot change what a published
   * Work Product was built from.
   */
  analysisRevisionId?: string;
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
    // Rows affected: a delete of an id that does not exist is 0, not success.
    const removed = await tauriAdapter.invoke<number>('artifact_delete', { id });
    if (removed > 0) emitArtifactChanged('delete', id);
    return removed > 0;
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
  const exact = artifacts.filter((a) => norm(a.title) === norm(ref));
  if (exact.length === 1) {
    return { kind: 'resolved', artifact: exact[0], candidates: [], message: `Matched artifact "${exact[0].title}".` };
  }
  if (exact.length > 1) {
    // 3.79.6 — two artifacts with the SAME title are not a match: "the first
    // exact one" is the guess `targetResolution` exists to end. Refuse and name
    // both, unless the caller's context (the surface or the turn's resolved
    // document) picks one — which this pure resolver never sees.
    return {
      kind: 'ambiguous',
      candidates: exact.slice(0, 25),
      message:
        `"${ref}" matches ${exact.length} artifacts with the same title: ` +
        exact
          .slice(0, 25)
          .map((a) => `"${a.title}" (id: ${a.id})`)
          .join('; ') +
        '. Nothing was changed. Tell me which one you mean.',
    };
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

/**
 * Which artifacts the message NAMES by their own title.
 *
 * The artifact preflight (`agentController`) needs to resolve the document the
 * user typed out ("Uppfærðu NÚVERANDI verkvöru: V01 — Úttekt á núverandi
 * aðstæðum …") before the model runs — exactly the same certainty the register
 * preflight (`atlasRuntime/entityPreflight.ts`) already applies to a row named
 * by its subject. Without it the model is handed a title and no id, which is
 * where a fabricated id comes from.
 *
 * Deliberately the SAME rules as `entityPreflight`: containment (not equality,
 * because the message wraps the title), only the things that carry no meaning
 * normalised (case, whitespace runs, which dash was typed), and a minimum
 * length so a one-word title cannot be "found" in half of a PM's messages.
 * The caller treats the result as a HINT: two matches are ambiguous and resolve
 * nothing, and the executor still resolves every write on its own.
 */
const ARTIFACT_TITLE_MIN_CHARS = 8;
const TITLE_DASHES = /[\u2010-\u2015\u2212-]+/gu;

function normalizeTitleText(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(TITLE_DASHES, '-')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function artifactsNamedInMessage(
  artifacts: ArtifactSummary[],
  message: string
): ArtifactSummary[] {
  const haystack = normalizeTitleText(message);
  if (!haystack) return [];
  const matches = artifacts.filter((a) => {
    const title = normalizeTitleText(a?.title);
    return title.length >= ARTIFACT_TITLE_MIN_CHARS && haystack.includes(title);
  });
  if (matches.length <= 1) return matches;
  // A shorter title can be a substring of a longer one ("V01 — Úttekt" inside
  // "V01 — Úttekt (endurskoðuð)"). Prefer the most specific (longest) match when
  // every other match nests inside it — the same asymmetric-containment
  // reasoning `preflightProject` and `targetResolution` use. Genuinely
  // independent titles stay ambiguous and resolve nothing.
  const byLength = [...matches].sort(
    (a, b) => normalizeTitleText(b.title).length - normalizeTitleText(a.title).length
  );
  const longest = normalizeTitleText(byLength[0].title);
  if (byLength.slice(1).every((a) => longest.includes(normalizeTitleText(a.title)))) {
    return [byLength[0]];
  }
  return matches;
}

export interface NamedArtifactPreflight {
  /** How a single candidate was settled, or why none was. */
  via: 'title' | 'type' | 'sole' | 'ambiguous' | 'none';
  candidates: ArtifactSummary[];
}

/**
 * The ONE deterministic pick of the document a request NAMES, used by the
 * pre-inference artifact preflight (3.79.6).
 *
 * Order: the TITLE the user typed out (the strongest, and the one the 3.79.5
 * preflight missed because it was gated on a detected artifact TYPE); then the
 * detected type; then the sole document in the project — the same fallback
 * `resolveArtifactForTool` applies. Two matches are `ambiguous` and resolve
 * NOTHING: a coin-flip offered as "already looked up" is the confident-wrong-id
 * failure this app refuses. `none` hands the turn back to the model.
 */
export function preflightArtifactCandidates(
  artifacts: ArtifactSummary[],
  message: string,
  type?: string
): NamedArtifactPreflight {
  const namedByTitle = artifactsNamedInMessage(artifacts, message);
  if (namedByTitle.length > 1) return { via: 'ambiguous', candidates: namedByTitle };
  if (namedByTitle.length === 1) return { via: 'title', candidates: namedByTitle };
  const byType = type ? artifacts.filter((a) => a.artifactType === type) : [];
  if (byType.length > 1) return { via: 'ambiguous', candidates: byType };
  if (byType.length === 1) return { via: 'type', candidates: byType };
  if (artifacts.length === 1) return { via: 'sole', candidates: artifacts };
  return { via: 'none', candidates: [] };
}

/**
 * The deterministic pick for a turn, scoped or not.
 *
 * The global chat has no project in scope, so the 3.79.6 named-document
 * preflight — which needs a project to list — never ran there, and a request
 * that typed the document's FULL title ("Uppfærðu verkvöruna \"V01 — Úttekt á
 * núverandi aðstæðum og undirbúningur niðurrifs\"") was handed to the model with
 * no id: live, the model shortened the target to "V01" and the executor refused
 * it as ambiguous against a similarly-titled duplicate.
 *
 * A title the user typed out is a certainty about WHICH document regardless of
 * which project holds it, so when nothing is scoped the SAME title rule runs
 * across the whole portfolio — and NOTHING ELSE does. A detected type or a sole
 * document is only a certainty WITHIN one project's pool; across every project
 * those are the coin-flip `preflightArtifactCandidates` exists to avoid, so the
 * unscoped path resolves a title or nothing.
 */
export function settleNamedArtifactForTurn(input: {
  artifacts: ArtifactSummary[];
  message: string;
  type?: string;
  /** True when the turn has a trusted project the artifact must belong to. */
  scoped: boolean;
}): NamedArtifactPreflight {
  if (input.scoped) {
    return preflightArtifactCandidates(input.artifacts, input.message, input.type);
  }
  const byTitle = artifactsNamedInMessage(input.artifacts, input.message);
  if (byTitle.length > 1) return { via: 'ambiguous', candidates: byTitle };
  if (byTitle.length === 1) return { via: 'title', candidates: byTitle };
  return { via: 'none', candidates: [] };
}

/**
 * 3.79.6 — a revision number simulated in a TITLE.
 *
 * The real field duplicate: `create_artifact` produced a SECOND V01 artifact
 * titled "… (Rev 02)", while the canonical V01 already had a real revision 2.
 * Revision numbering belongs to `artifact_revisions`, never to the title; a
 * model told "save it as a new revision" and forced onto the create path
 * expresses the revision in the only field it controls.
 */
const REVISION_SUFFIX =
  /[\s([–-]*(?:rev(?:ision)?\.?\s*\d+|útg(?:áfa)?\s*\d+|v\s*\d+)\s*[)\]]?\s*$/iu;

/** A title with any trailing "(Rev 02)" / "(Revision 2)" / "v2" removed. */
export function stripRevisionSuffix(title: string): string {
  return String(title ?? '').replace(REVISION_SUFFIX, '').trim();
}

/** The user explicitly asked for a NEW / separate / copied document. */
const EXPLICIT_NEW_DOCUMENT: RegExp[] = [
  /\b(?:new|another|separate|second|fresh|copy\s+of|duplicate)\s+(?:\w+\s+){0,2}?(?:work\s*products?|documents?|docs?|artifacts?|reports?|plans?)/iu,
  /(?<!\p{L})n[ýy]j\p{L}*\s+(?:\p{L}+\s+){0,2}?(?:verkv[öo]r\p{L}*|skjal\p{L}*|vinnuskjal\p{L}*|sk[ýy]rsl\p{L}*|áætlun\p{L}*)/iu,
  /(?<!\p{L})(?:afrit|eintak)\b/iu,
  /\bmake\s+a\s+copy\b/i,
];

/** The user pointed at the document that already exists. */
const EXISTING_DOCUMENT_REFERENCE: RegExp[] = [
  /(?<!\p{L})(?:n[úu]verandi|fyrirliggjandi|þessa\s+s[öo]mu|s[öo]mu|þetta|þessa|the\s+current|this\s+same|the\s+existing|existing|the\s+open)\b/iu,
];

/** What a create call means when an artifact the user targeted already exists. */
export interface CreateSubstitutionVerdict {
  refuse: boolean;
  reason?: 'names-existing-document' | 'revision-suffix-title';
  target?: ArtifactSummary;
}

/**
 * 3.79.6 — must this `create_artifact` be refused because it substitutes for an
 * EDIT of a document that already exists?
 *
 * A user who names the existing V01 work product, or points at it ("núverandi
 * verkvöru", "þessa sömu verkvöru"), and does not ask for a new/separate
 * document, is asking to CHANGE it — creating a second document of the same
 * logical thing is the duplicate the field produced. A title carrying a
 * revision suffix whose base matches an existing artifact is the same defect in
 * its other shape.
 *
 * Deliberately narrow: an explicit "nýja verkvöru" / "new work product" / a
 * copy request is always allowed (that IS how a second document is asked for).
 */
export function createSubstitutesExistingArtifact(
  createTitle: string,
  message: string,
  existing: ArtifactSummary[]
): CreateSubstitutionVerdict {
  const text = String(message ?? '');
  if (EXPLICIT_NEW_DOCUMENT.some((re) => re.test(text))) return { refuse: false };
  const named = artifactsNamedInMessage(existing, text);
  if (named.length === 1) return { refuse: true, reason: 'names-existing-document', target: named[0] };
  if (existing.length === 1 && EXISTING_DOCUMENT_REFERENCE.some((re) => re.test(text))) {
    return { refuse: true, reason: 'names-existing-document', target: existing[0] };
  }
  if (REVISION_SUFFIX.test(String(createTitle ?? ''))) {
    const base = normalizeTitleText(stripRevisionSuffix(createTitle));
    const match = base ? existing.find((a) => normalizeTitleText(a.title) === base) : undefined;
    if (match) return { refuse: true, reason: 'revision-suffix-title', target: match };
  }
  return { refuse: false };
}
