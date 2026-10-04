/**
 * ATLAS RUNTIME STAGE 6 — THE TRANSIENT CONTEXT CANDIDATE MODEL.
 *
 * `ContextBundle` answers ONE question: *given this capability, this effective
 * project and this conversation, which typed remembered things may appear in
 * Atlas's context, in what order, with what provenance, inside what budget?*
 *
 * Its unit is a `ContextCandidate` — a REFERENCE to something that already
 * exists. Nothing here is persisted, cached across turns or written anywhere.
 * The candidate model owns scope, selection, dedupe, budget and rendering and
 * nothing else (architecture §15). It is not a store, not a truth, not a
 * second memory, and it grants no write authority.
 *
 * WHAT THIS IS NOT
 *
 *   • It does not classify Stage-5 evidence. Provenance arrives already stamped
 *     by the producer and is a reference to the Stage-5 vocabulary.
 *   • It does not invent currentness. `currentness` is copied, unknown stays
 *     unknown (invariant: UNKNOWN remains UNKNOWN).
 *   • It does not resolve contradiction or mutate epistemic state.
 *   • It does not add `model_memory`, `minni`, `project_state` or `living_brief`
 *     as first-class kinds. Generated/model narrative is not a canonical
 *     candidate category; a profile may admit a `modelGenerated` candidate only
 *     where the frozen matrix says so.
 *
 * The Stage-5 vocabulary (`SourceClass`, `EvidenceBasis`, `EvidenceEpistemic`,
 * `Currentness`) is IMPORTED, never retyped (architecture §5.1, risk R1). The
 * relation vocabulary is the real `EntityRelation`, not a new enum (§5.3).
 */

import type { EntityRelation } from '../communications/types';
import type {
  Currentness,
  EvidenceBasis,
  EvidenceEpistemic,
  SourceClass,
} from '../evidence/types';

/**
 * The kinds a candidate may take. This is the frozen vocabulary of §15.2 — a
 * durable assertion enters as `durable_user_memory`, never as a new
 * `SourceClass` member (Correction 1).
 */
export type ContextCandidateKind =
  | 'canonical_state'
  | 'project_evidence'
  | 'durable_user_memory'
  | 'open_loop'
  | 'conversation_continuity'
  | 'work_product_ref'
  | 'current_object'
  | 'working_set';

export const CONTEXT_CANDIDATE_KINDS: readonly ContextCandidateKind[] = [
  'canonical_state',
  'project_evidence',
  'durable_user_memory',
  'open_loop',
  'conversation_continuity',
  'work_product_ref',
  'current_object',
  'working_set',
];

/**
 * Structural visibility scope. A `ContextCandidate` supports `conversation`;
 * the durable assertion TABLE later does not (project + global only, §7). The
 * distinction is deliberate: a conversation turn is continuity and can never
 * become project evidence.
 */
export type ContextCandidateScope = 'project' | 'global' | 'conversation';

export const CONTEXT_CANDIDATE_SCOPES: readonly ContextCandidateScope[] = [
  'project',
  'global',
  'conversation',
];

/** The six capability profiles (§16, Correction 8). */
export type ContextProfileId =
  | 'chat_cloud'
  | 'chat_local'
  | 'loop'
  | 'artifact'
  | 'notebook'
  | 'communication_analysis';

export const CONTEXT_PROFILE_IDS: readonly ContextProfileId[] = [
  'chat_cloud',
  'chat_local',
  'loop',
  'artifact',
  'notebook',
  'communication_analysis',
];

/** Which runtime a bundle is built for — the two frozen hard caps (§18). */
export type ContextRuntime = 'local' | 'cloud';

/**
 * Provenance is copied from the source, never inferred here. The four axes are
 * the frozen Stage-5 types.
 */
export interface ContextProvenance {
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  epistemic: EvidenceEpistemic;
  /** Optional: absent stays absent. `unknown` never normalises to `current`. */
  currentness?: Currentness;
}

/**
 * One remembered thing, as a reference. Only the fields a producer needs are
 * forced; everything else is optional and must not be padded onto every kind.
 */
export interface ContextCandidate {
  /** Stable identity. Required and non-empty — an id-less candidate is refused. */
  id: string;
  kind: ContextCandidateKind;
  scope: ContextCandidateScope;
  /** Required for `project` scope; ignored for `global`. */
  projectId?: string | null;
  /** Required for `conversation` scope. */
  conversationId?: string | null;
  /** The underlying row/document/artifact identity, when it differs from `id`. */
  sourceId?: string | null;
  /** Revision of the underlying source, where it has one (documents, artifacts). */
  sourceRevision?: string | null;
  /** The single-line text the model reads. Encoded at render time. */
  body: string;
  /**
   * Deterministic identity for dedupe. When absent a structural fallback is
   * derived (never a semantic/embedding comparison, §17).
   */
  dedupeKey?: string | null;
  /** Higher wins. Absent is 0; never a confidence. */
  priority?: number;
  /** Whether the candidate may become a provenance entry elsewhere. */
  manifestEligible?: boolean;
  provenance: ContextProvenance;
  /** The real Stage-5 relation, when the source states one. Optional. */
  relation?: EntityRelation;
  /** True when the candidate IS model-generated narrative (gated by profile). */
  modelGenerated?: boolean;
  /** Where a durable record came from (`user_promoted` | `user_manual`), if known. */
  origin?: string;
}

/** The effective scope one bundle is built for. */
export interface ContextSelectionContext {
  profile: ContextProfileId;
  /** The one effective project id for this turn. */
  projectId?: string | null;
  /** The current conversation id, when the surface has one. */
  conversationId?: string | null;
  /** Override the profile's default runtime. */
  runtime?: ContextRuntime;
}

/**
 * Developer-facing, bounded diagnostics. Counts and caps only — never a
 * candidate body, never a raw id dump into a prompt.
 */
export interface ContextBundleDiagnostics {
  profile: ContextProfileId;
  runtime: ContextRuntime;
  capChars: number;
  usedChars: number;
  candidateTotal: number;
  validTotal: number;
  includedTotal: number;
  droppedTotal: number;
  includedByKind: Record<string, number>;
  /** Candidates dropped for scope / profile / dedupe / budget, keyed by kind. */
  droppedByKind: Record<string, number>;
  /** Invalid candidates keyed by reason code. */
  rejectedByReason: Record<string, number>;
  dedupedTotal: number;
  /** True when the hard cap or a category ceiling pushed a candidate out. */
  overflowPrevented: boolean;
}

/** The transient result. Lifetime is one prompt build; it is never persisted. */
export interface ContextBundle {
  text: string;
  /** The candidates the rendered text actually contains, in render order. */
  candidates: ContextCandidate[];
  diagnostics: ContextBundleDiagnostics;
}
