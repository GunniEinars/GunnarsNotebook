/**
 * ATLAS RUNTIME STAGE 6 — THE CONTEXT PROFILE MATRIX.
 *
 * The final profile matrix of §16 (Correction 8). A profile is a CAPABILITY: it
 * decides which candidate kinds may participate at all, which runtime it runs
 * on by default, and whether it admits model-generated narrative. It never
 * ranks and never resolves ambiguity — an unknown profile is a programming
 * error, and ambiguity between profiles resolves to the NARROWER one (the
 * caller's job, recorded here so the rule has a home).
 *
 * Promoted assertions (`durable_user_memory`) are in scope for chat cloud,
 * chat local, artifact and notebook, and are NOT ambient for the loop or for
 * communication analysis. The unattended loop must not act on user memory as if
 * it were a project instruction (§16).
 */

import {
  CONTEXT_CANDIDATE_KINDS,
  type ContextCandidateKind,
  type ContextProfileId,
  type ContextRuntime,
} from './types';
import type { SourceClass } from '../evidence/types';

/**
 * The relative protection of each kind, used for deterministic ordering and for
 * the dedupe winner rule. Higher = protected, trimmed last. Derived from §18.1
 * (turn/current object first) and the local priority list in §18.1's rules
 * (current object, canonical state, focused evidence, promoted memory, open
 * loops, minimal continuity, compact working set).
 */
export const KIND_PRIORITY: Record<ContextCandidateKind, number> = {
  current_object: 8,
  canonical_state: 7,
  project_evidence: 6,
  durable_user_memory: 5,
  open_loop: 4,
  conversation_continuity: 3,
  work_product_ref: 2,
  working_set: 1,
};

export interface ContextProfile {
  id: ContextProfileId;
  /** The runtime the bundle defaults to when the caller names none. */
  runtime: ContextRuntime;
  /** The candidate kinds this capability may admit. Frozen. */
  allowedKinds: readonly ContextCandidateKind[];
  /**
   * True only where a profile may admit model-generated narrative as ambient
   * context. Zero for every local/loop profile; notebook admits it only when a
   * classified Digest / PROJECT_STATE source was explicitly selected.
   */
  allowsGeneratedNarrative: boolean;
}

const ALL_KINDS = CONTEXT_CANDIDATE_KINDS;

export const CONTEXT_PROFILES: Readonly<Record<ContextProfileId, ContextProfile>> = {
  /**
   * CHAT CLOUD — the full bounded surface. Every kind is available; generated
   * narrative prose is not ambient.
   */
  chat_cloud: {
    id: 'chat_cloud',
    runtime: 'cloud',
    allowedKinds: ALL_KINDS,
    allowsGeneratedNarrative: false,
  },

  /**
   * CHAT LOCAL — the same conceptual types, tighter budgets. Zero generated
   * narrative; historical/reference material is not ambient either (the kind
   * list has no such kind in Phase 1).
   */
  chat_local: {
    id: 'chat_local',
    runtime: 'local',
    allowedKinds: ALL_KINDS,
    allowsGeneratedNarrative: false,
  },

  /**
   * LOOP — observation and state only. NO durable user memory, NO conversation
   * continuity, NO generated memory prose. A promoted assertion is durable but
   * not a project instruction, so the unattended loop never sees one (§16).
   */
  loop: {
    id: 'loop',
    runtime: 'local',
    allowedKinds: ['canonical_state', 'open_loop', 'current_object', 'working_set'],
    allowsGeneratedNarrative: false,
  },

  /**
   * ARTIFACT — relevant canonical state, Stage-5 evidence, promoted assertions
   * and work-product references. NO raw conversation continuity.
   */
  artifact: {
    id: 'artifact',
    runtime: 'cloud',
    allowedKinds: [
      'canonical_state',
      'project_evidence',
      'durable_user_memory',
      'work_product_ref',
      'current_object',
    ],
    allowsGeneratedNarrative: false,
  },

  /**
   * NOTEBOOK — the document surface. Canonical state, retrieved evidence,
   * promoted assertions, notebook continuity and work-product references.
   * Classified Digest / PROJECT_STATE may enter only via explicit selection,
   * which is why this is the one profile that admits generated narrative.
   */
  notebook: {
    id: 'notebook',
    runtime: 'cloud',
    allowedKinds: [
      'canonical_state',
      'project_evidence',
      'durable_user_memory',
      'conversation_continuity',
      'work_product_ref',
    ],
    allowsGeneratedNarrative: true,
  },

  /**
   * COMMUNICATION ANALYSIS — a specialist bounded input, not a full project
   * context dump. It receives the source communication (`current_object`) plus
   * canonical candidate records. No assertions, no continuity, no working set.
   */
  communication_analysis: {
    id: 'communication_analysis',
    runtime: 'cloud',
    allowedKinds: ['canonical_state', 'project_evidence', 'current_object'],
    allowsGeneratedNarrative: false,
  },
};

/** Look up a profile. Unknown ids are a programming error, not a fallback. */
export function profileOf(id: ContextProfileId): ContextProfile {
  return CONTEXT_PROFILES[id];
}

/** Does this profile permit the candidate kind at all? */
export function profileAllowsKind(profile: ContextProfile, kind: ContextCandidateKind): boolean {
  return profile.allowedKinds.includes(kind);
}

/**
 * Does this profile permit the candidate — kind permitted AND, for a
 * model-generated candidate, generated narrative permitted?
 *
 * The generated-narrative rule FAILS CLOSED on TWO independent signals, so a
 * mis-stamped candidate cannot slip through:
 *
 *   1. the explicit `modelGenerated` stamp; OR
 *   2. the semantic `sourceClass === 'model_narrative'`.
 *
 * Either one is sufficient to exclude it from a profile whose
 * `allowsGeneratedNarrative` is false. A candidate that is model narrative but
 * was never stamped `modelGenerated` is still generated narrative, and "the
 * stamp is missing" is not evidence that the words are trustworthy.
 */
export function profileAllowsCandidate(
  profile: ContextProfile,
  kind: ContextCandidateKind,
  modelGenerated: boolean | undefined,
  sourceClass?: SourceClass
): boolean {
  if (!profileAllowsKind(profile, kind)) return false;
  if (!profile.allowsGeneratedNarrative) {
    if (modelGenerated) return false;
    if (sourceClass === 'model_narrative') return false;
  }
  return true;
}
