/**
 * PROJECT EVIDENCE SELECTION — the one entry point.
 *
 * `buildEvidenceBundle` composes the three pure/impure halves in the only order
 * that is safe:
 *
 *   collect (IPC, project-scoped, bounded, failure-tolerant)
 *     → rank (pure, deterministic, explainable)
 *     → select (pure: budget allocation, anti-starvation, rendering, manifest)
 *
 * It answers one question — for THIS request, for THIS project, for THIS
 * work-product type, which evidence is most materially relevant — and nothing
 * else. It never writes, never caches across turns, never calls a model, and
 * grants no authority. Retrieval broadens evidence; the write envelope, target
 * resolution, lifecycle gates and `wasApplied()` are exactly where they were.
 */

import { profileForArtifactType, profileOf } from './profiles';
import { collectProjectEvidence } from './collect';
import { rankEvidence } from './ranking';
import { selectEvidence } from './selection';
import type { AttachmentMaterial } from '../attachments/types';
import type {
  EvidenceBundle,
  EvidenceDiagnostics,
  EvidenceProfileId,
  EvidenceQuery,
  EvidenceTarget,
} from './types';

export type {
  EvidenceBundle,
  EvidenceCandidate,
  EvidenceDiagnostics,
  EvidenceEpistemic,
  EvidenceManifestEntry,
  EvidenceProfile,
  EvidenceProfileId,
  EvidenceQuery,
  EvidenceSection,
  EvidenceSourceType,
  EvidenceTarget,
  SourceClass,
  EvidenceBasis,
  Currentness,
  EvidenceModality,
  DocRole,
} from './types';
export {
  SOURCE_CLASSES,
  EVIDENCE_BASES,
  CURRENTNESS_STATES,
  EVIDENCE_MODALITIES,
  DOC_ROLES,
  parseSourceClass,
  parseEvidenceBasis,
  parseCurrentness,
  parseModality,
  parseDocRole,
  sourceClassOrUnknown,
  basisOrUnknown,
  currentnessOrUnknown,
  modalityOrUnknown,
  docRoleOrUnknown,
  defaultSourceClass,
  renderSemanticTokens,
  REPORTED_MARKER,
  MODEL_GENERATED_MARKER,
  USER_CONFIRMED_MARKER,
  NARRATIVE_ROW_TYPES,
  isNarrativeRowType,
  manifestEligibleForClass,
} from './vocabulary';
export { EVIDENCE_PROFILE_IDS, profileForArtifactType, profileOf } from './profiles';
export { rankEvidence, EVIDENCE_WEIGHTS, candidateLabel } from './ranking';
export type { RankedEvidence } from './ranking';
export { selectEvidence, selectForProfile } from './selection';
export { anchorSearchTerms, collectProjectEvidence, COLLECT_CAPS } from './collect';

export interface BuildEvidenceInput {
  projectId: string;
  /**
   * The project's own name, used ONLY to decide whether a document from a
   * linked Notebook actually names THIS project. A linked folder can contain
   * another project's material; project linkage alone must not promote unknown
   * provenance to project evidence.
   */
  projectName?: string;
  /** The work-product profile, or an artifact type to derive it from. */
  profile: EvidenceProfileId | { artifactType: string };
  requestText: string;
  /** Rows the app already resolved for this turn — MUST-INCLUDE evidence. */
  explicitTargets?: EvidenceTarget[];
  /** Character budget for the rendered bundle. */
  maxChars: number;
  mode: 'cloud' | 'local';
  /** Test seam. */
  now?: number;
  /** Pasted material for a review turn — evidence, never canonical. */
  materialText?: string;
  /**
   * Phase 4 — attachments read on the user's request this conversation.
   * Provenance maps to their parent communication plus a structured locator.
   */
  attachments?: AttachmentMaterial[];
  /**
   * STAGE 5 — the artifact being authored/edited. Its own prior publications
   * (documents stamped `metadata.artifactId`) are excluded from its evidence,
   * so Artifact A can never cite itself. Artifact B may still cite A.
   */
  excludeArtifactId?: string;
}

function profileIdOf(profile: BuildEvidenceInput['profile']): EvidenceProfileId {
  return typeof profile === 'string' ? profile : profileForArtifactType(profile.artifactType);
}

export async function buildEvidenceBundle(input: BuildEvidenceInput): Promise<EvidenceBundle> {
  const profileId = profileIdOf(input.profile);
  const now = input.now ?? Date.now();
  // Project isolation, at the one boundary every caller crosses. A named row
  // that belongs to a DIFFERENT project is not this project's evidence and is
  // not this project's anchor either — see `EvidenceTarget.projectId`.
  const explicitTargets = (input.explicitTargets ?? []).filter(
    (target) => !target.projectId || target.projectId === input.projectId
  );
  const query: EvidenceQuery = {
    projectId: input.projectId,
    profile: profileId,
    requestText: input.requestText,
    explicitTargets,
    now,
    maxChars: input.maxChars,
    mode: input.mode,
  };

  const { candidates, unavailable } = await collectProjectEvidence({
    projectId: query.projectId,
    profile: profileOf(profileId),
    requestText: query.requestText,
    explicitTargets: query.explicitTargets,
    now: query.now,
    mode: query.mode,
    projectName: input.projectName,
    materialText: input.materialText,
    attachments: input.attachments,
    ...(input.excludeArtifactId ? { excludeArtifactId: input.excludeArtifactId } : {}),
  });

  const ranked = rankEvidence(candidates, query, profileOf(profileId));
  return selectEvidence({ ranked, profile: profileOf(profileId), query, unavailable });
}

/**
 * A bounded, privacy-safe one-line summary for the in-app log. Counts, type
 * keys, budget figures and human references only — never message bodies,
 * prompts, credentials or raw row ids.
 */
export function summarizeEvidenceDiagnostics(diagnostics: EvidenceDiagnostics): string {
  const counts = (record: Record<string, number>) =>
    Object.entries(record)
      .map(([key, value]) => `${key} ${value}`)
      .join(', ');
  const parts = [
    `profile ${diagnostics.profile}`,
    `candidates ${diagnostics.candidateTotal} (${counts(diagnostics.candidates) || 'none'})`,
    `selected ${diagnostics.selectedTotal} (${counts(diagnostics.selected) || 'none'})`,
    `budget ${diagnostics.usedChars}/${diagnostics.budgetChars}`,
  ];
  if (diagnostics.explicitHits.length) parts.push(`named: ${diagnostics.explicitHits.join('; ')}`);
  if (diagnostics.anchorHits.length) parts.push(`related: ${diagnostics.anchorHits.slice(0, 4).join('; ')}`);
  if (diagnostics.truncatedSections.length) parts.push(`capped: ${diagnostics.truncatedSections.join(', ')}`);
  if (diagnostics.omittedTypes.length) parts.push(`omitted: ${diagnostics.omittedTypes.join(', ')}`);
  if (diagnostics.unavailable.length) parts.push(`unavailable: ${diagnostics.unavailable.join(', ')}`);
  return parts.join(' | ');
}

/**
 * Budgets. The artifact bundle keeps its 3.69.0 shape (a document is grounded
 * with everything the work-product profile needs); a focused chat turn that
 * merely NAMES rows gets a small anchored bundle — enough for the target row
 * and the correspondence about it, never a register dump.
 */
export const EVIDENCE_BUDGETS = {
  artifactCloud: 9000,
  artifactLocal: 1500,
  focusedCloud: 2400,
  focusedLocal: 900,
} as const;
