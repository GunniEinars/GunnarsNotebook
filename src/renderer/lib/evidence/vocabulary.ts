/**
 * ATLAS RUNTIME STAGE 5 — THE SHARED EVIDENCE VOCABULARY.
 *
 * One categorical language for the question this stage exists to answer:
 *
 *   WHAT DO I KNOW, WHY DO I KNOW IT, AND HOW STRONG IS THAT KNOWLEDGE?
 *
 * Four axes, deliberately separate, and deliberately NOT a ladder:
 *
 *   • **SourceClass** — what relationship does this source have to THIS
 *     project? (`application_state`, `project_evidence`, `reference_material`,
 *     `work_product`, `conversation`, `model_narrative`, `unknown`.)
 *   • **EvidenceBasis** — WHY the source can speak to the question
 *     (`canonical_application_state`, `direct_visual_record`, `design_intent`,
 *     `regulatory_requirement`, `reported_information`, `model_interpretation`,
 *     …). CATEGORICAL: never ranked, never a number, never "higher beats
 *     lower". Different values answer different questions.
 *   • **EvidenceEpistemic** — how strongly the application can state THIS
 *     candidate (`confirmed`, `observed`, `inferred`, `tentative`, `unknown`).
 *     `confirmed` means confirmed WITHIN the stated basis — never that a
 *     physical condition was independently verified.
 *   • **Currentness** — `current`, `superseded`, `unknown`. Unknown never
 *     implies current; superseded never implies hidden.
 *
 * This module owns the vocabulary, the fail-closed parsers, the per-source
 * defaults, and the canonical rendering tokens. It writes nothing, decides no
 * truth, and grants no authority — it labels what already exists.
 *
 * The document `docRole` (`drawing`, `standard`, `regulation`, …) lives here
 * too, and is kept STRICTLY SEPARATE from `SourceClass`: a current-project
 * drawing is `docRole: drawing` + `sourceClass: project_evidence`; the SAME
 * drawing from a historical project is `docRole: drawing` +
 * `sourceClass: reference_material`. Deriving one from the other is the exact
 * confusion this vocabulary exists to prevent.
 */

import type {
  Currentness,
  DocRole,
  EvidenceBasis,
  EvidenceEpistemic,
  EvidenceModality,
  EvidenceSourceType,
  SourceClass,
} from './types';

export const SOURCE_CLASSES: readonly SourceClass[] = [
  'application_state',
  'project_evidence',
  'reference_material',
  'work_product',
  'conversation',
  'model_narrative',
  'unknown',
];

export const EVIDENCE_BASES: readonly EvidenceBasis[] = [
  'canonical_application_state',
  'direct_visual_record',
  'direct_site_observation',
  'design_intent',
  'regulatory_requirement',
  'technical_reference',
  'reported_information',
  'user_confirmation',
  'authored_work_product',
  'model_interpretation',
  'historical_precedent',
  'unknown',
];

export const CURRENTNESS_STATES: readonly Currentness[] = ['current', 'superseded', 'unknown'];

export const EVIDENCE_MODALITIES: readonly EvidenceModality[] = [
  'native_text',
  'vision_transcription',
  'visual_observation',
  'mixed',
  'unknown',
];

export const DOC_ROLES: readonly DocRole[] = [
  'drawing',
  'specification',
  'manual',
  'standard',
  'regulation',
  'report',
  'correspondence',
  'calculation',
  'photograph',
  'published_work_product',
  'digest',
  'project_state',
  'unknown',
];

/** Fail-closed membership test for a closed vocabulary. */
function memberOf<T extends string>(values: readonly T[], value: unknown): T | null {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/** Strict parse: `null` for anything not exactly in the vocabulary. */

export function parseSourceClass(value: unknown): SourceClass | null {
  return memberOf(SOURCE_CLASSES, value);
}
export function parseEvidenceBasis(value: unknown): EvidenceBasis | null {
  return memberOf(EVIDENCE_BASES, value);
}
export function parseCurrentness(value: unknown): Currentness | null {
  return memberOf(CURRENTNESS_STATES, value);
}
export function parseModality(value: unknown): EvidenceModality | null {
  return memberOf(EVIDENCE_MODALITIES, value);
}
export function parseDocRole(value: unknown): DocRole | null {
  return memberOf(DOC_ROLES, value);
}

/**
 * A missing/legacy value reads as `unknown` — the fail-closed default. It is
 * NEVER the first entry of the list (which would silently mean something else).
 */
export function sourceClassOrUnknown(value: unknown): SourceClass {
  return parseSourceClass(value) ?? 'unknown';
}
export function basisOrUnknown(value: unknown): EvidenceBasis {
  return parseEvidenceBasis(value) ?? 'unknown';
}
export function currentnessOrUnknown(value: unknown): Currentness {
  return parseCurrentness(value) ?? 'unknown';
}
export function modalityOrUnknown(value: unknown): EvidenceModality {
  return parseModality(value) ?? 'unknown';
}
export function docRoleOrUnknown(value: unknown): DocRole {
  return parseDocRole(value) ?? 'unknown';
}

/**
 * The default relationship a collector's source type has to its project.
 *
 * A register row is the APPLICATION's own state — always. A message is
 * projected evidence (it says something about the project, it does not define
 * it). Material pasted this turn is turn conversation. An open loop is derived
 * assistant memory, not project truth. A document's class comes from its own
 * TRUSTED metadata, never from its file type, and defaults to unknown.
 */
export function defaultSourceClass(type: EvidenceSourceType): SourceClass {
  switch (type) {
    case 'task':
    case 'risk':
    case 'rfi':
    case 'deliverable':
    case 'event':
      return 'application_state';
    case 'communication':
    case 'meeting_minutes':
    case 'note':
      return 'project_evidence';
    case 'material':
      return 'conversation';
    case 'open_loop':
      return 'model_narrative';
    case 'document':
    case 'attachment':
    default:
      return 'unknown';
  }
}

/** The default basis for an application-owned register row. */
export const APPLICATION_STATE_BASIS: EvidenceBasis = 'canonical_application_state';

/** Canonical token order: class → epistemic → basis → currentness → modality. */
export interface EvidenceSemantics {
  sourceClass: SourceClass;
  epistemic: EvidenceEpistemic;
  evidenceBasis: EvidenceBasis;
  currentness?: Currentness;
  modality?: EvidenceModality;
  /** Free-text narrative — render `[reported]` before the source's words. */
  narrative?: boolean;
  /** Model synthesis — render `[model-generated]`. */
  modelGenerated?: boolean;
  /** A confirmation the user stated this turn — render `[user-confirmed]`. */
  userConfirmed?: boolean;
}

/**
 * The canonical line prefix. Only fields that CARRY MEANING are emitted:
 * `currentness` when it is not plain-current (a superseded or unknown state is
 * the thing worth saying), `modality` when it is not native text.
 *
 * The tokens are application-emitted, fixed-position and therefore raw; any
 * source text that looks like them is escaped by `serialize.ts` and can never
 * reach this position (Phase 3C's contract, re-proved for Stage 5 by
 * `stage5Serialization.test.ts`).
 */
export function renderSemanticTokens(semantics: EvidenceSemantics): string {
  const parts: string[] = [
    `[class:${semantics.sourceClass}]`,
    `[${semantics.epistemic}]`,
    `[basis:${semantics.evidenceBasis}]`,
  ];
  if (semantics.currentness && semantics.currentness !== 'current') {
    parts.push(`[currentness:${semantics.currentness}]`);
  } else if (semantics.currentness === 'current') {
    parts.push(`[currentness:current]`);
  }
  if (semantics.modality && semantics.modality !== 'native_text') {
    parts.push(`[modality:${semantics.modality}]`);
  }
  return parts.join('');
}

/** The inline app-owned marker for free-text narrative (never a source token). */
export const REPORTED_MARKER = '[reported]';
/** The inline app-owned marker for model-generated synthesis. */
export const MODEL_GENERATED_MARKER = '[model-generated]';
/** The inline app-owned marker for a user confirmation stated this turn. */
export const USER_CONFIRMED_MARKER = '[user-confirmed]';

/**
 * Row types whose prose is free-text narrative rather than application-owned
 * state. Their manifest entries carry the `[reported]` note so no downstream
 * consumer can read the row's whole prose as independently confirmed.
 */
export const NARRATIVE_ROW_TYPES: readonly EvidenceSourceType[] = [
  'task',
  'rfi',
  'risk',
  'deliverable',
  'communication',
  'meeting_minutes',
];

export function isNarrativeRowType(type: EvidenceSourceType): boolean {
  return NARRATIVE_ROW_TYPES.includes(type);
}

/**
 * Manifest eligibility by class, fail-closed on unknown. This can only ever
 * NARROW the existing rule (`manifestEligible` on the candidate); it never
 * grants provenance to something the collector did not already offer.
 */
export function manifestEligibleForClass(sourceClass: SourceClass): boolean {
  switch (sourceClass) {
    case 'application_state':
    case 'project_evidence':
    case 'reference_material':
    case 'work_product':
      return true;
    case 'conversation':
    case 'model_narrative':
    case 'unknown':
    default:
      return false;
  }
}
