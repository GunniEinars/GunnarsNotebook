/**
 * The EVIDENCE CANDIDATE MODEL — one bounded representation used only to
 * select and render the project context a work product is built from.
 *
 * This is Phase 3's answer to "for THIS request, for THIS project, for THIS
 * work-product type, which project evidence is most materially relevant?".
 *
 * WHAT THIS IS NOT
 *
 * It is not a second project truth. Every candidate is a REFERENCE to a real
 * row read through the existing project-scoped commands; nothing here is
 * persisted, cached across turns, or written anywhere. Registers stay truth,
 * communications stay communications, documents stay documents, artifacts stay
 * work products. A candidate that ranks highly becomes visible EVIDENCE — it
 * never gains write authority, which lives where it always did
 * (`writeEnvelope`, `targetResolution`, `projectAuthority`, `toolExecutor`,
 * `wasApplied()`).
 *
 * The two rules the model exists to serve:
 *
 *   • **Selection quality, not volume.** The bundle is bounded, so a fixed
 *     checklist of `list_*` calls is not enough. Candidates are ranked by what
 *     the request asks, what it explicitly names, what is material and open,
 *     how recent the row's own facts make it, and what the work-product type
 *     needs — never by "newest first" alone.
 *   • **Retrieval broadens evidence, never authority.** An explicitly named row
 *     is MUST-INCLUDE evidence, and a communication about it is related
 *     evidence; neither is authorisation to change anything.
 */

import type { AttachmentSourceLocator } from '../attachments/types';

/**
 * The evidence types the bundle can carry. Deliberately exactly the ones the
 * brief names and the product stores — no type is added for symmetry.
 * Change orders, submittals, transmittals, coordination and procurement are
 * NOT here in Phase 3 (see the acceptance contract §5).
 */
export type EvidenceSourceType =
  | 'task'
  | 'risk'
  | 'rfi'
  | 'deliverable'
  | 'event'
  | 'meeting_minutes'
  | 'communication'
  /**
   * A durable PROJECT NOTE. This is also the supported record for a project
   * DECISION (there is no separate decision register), but a note is reported
   * information, never an approval: the candidate's `note` qualifier says
   * `decision note` only when the title carries the documented marker, and the
   * rendered line calls it a project note either way.
   */
  | 'note'
  | 'open_loop'
  | 'document'
  /** Material the user supplied in THIS turn (a paste). Never canonical. */
  | 'material'
  /**
   * Phase 4 — text extracted from a file attached to a project email, read on
   * the user's explicit request THIS conversation. The file's words are
   * EVIDENCE, never project state; provenance resolves to its parent
   * `communication` plus a structured attachment locator.
   */
  | 'attachment'
  /**
   * STAGE 6 — a durable user assertion (`project_memory_assertions`, v41).
   *
   * `assertion` is a MANIFEST-SOURCE extension only. It is NOT a `SourceClass`:
   * an assertion PRESERVES the Stage-5 class it was promoted from, so a promoted
   * conversation statement stays `sourceClass = conversation`. Its manifest
   * identity is `sourceId = <assertion row id>`; the origin source it was
   * promoted from is carried separately as provenance, never as the identity.
   */
  | 'assertion';

export const EVIDENCE_SOURCE_TYPES: readonly EvidenceSourceType[] = [
  'task',
  'risk',
  'rfi',
  'deliverable',
  'event',
  'meeting_minutes',
  'communication',
  'note',
  'open_loop',
  'document',
  'material',
  'attachment',
  'assertion',
];

/**
 * How sure the source is — the five states the brief fixes, mapped onto
 * semantics the product ALREADY has. Never a numeric confidence (§14/§26):
 *
 *   confirmed   the canonical row's own current state (a register row).
 *   observed    a source exists and says this (a message, a meeting record,
 *               a document). The words are real; the claim is the source's.
 *   inferred    the APP derived it from the row's own facts ("overdue").
 *   tentative   the source hedges — `containsHedging` on the rendered excerpt,
 *               or a stored analysis certainty of likely/watch/uncertain.
 *   unknown     no state could be established (no readable status).
 */
export type EvidenceEpistemic = 'confirmed' | 'observed' | 'inferred' | 'tentative' | 'unknown';

export const EVIDENCE_EPISTEMIC_STATES: readonly EvidenceEpistemic[] = [
  'confirmed',
  'observed',
  'inferred',
  'tentative',
  'unknown',
];

/**
 * STAGE 5 — the shared categorical vocabulary. See `evidence/vocabulary.ts`
 * for the semantics and the fail-closed parsers. These are declared here so
 * every consumer imports the types from the one evidence model.
 */

/**
 * WHAT RELATIONSHIP DOES THIS SOURCE HAVE TO THIS PROJECT?
 *
 * `application_state`  — canonical state the application/register owns.
 * `project_evidence`   — evidence belonging directly to the active project.
 * `reference_material` — regulation, standard, manual, historical material.
 * `work_product`       — a persisted/revisioned authored Artifact.
 * `conversation`       — turn-scoped user material / user confirmation.
 * `model_narrative`    — model-generated synthesis, summary or memory prose.
 * `unknown`            — fail-closed default.
 */
export type SourceClass =
  | 'application_state'
  | 'project_evidence'
  | 'reference_material'
  | 'work_product'
  | 'conversation'
  | 'model_narrative'
  | 'unknown';

/**
 * WHY CAN THIS SOURCE SPEAK TO THE QUESTION? CATEGORICAL — never ranked,
 * never numeric, never "higher beats lower".
 */
export type EvidenceBasis =
  | 'canonical_application_state'
  | 'direct_visual_record'
  | 'direct_site_observation'
  | 'design_intent'
  | 'regulatory_requirement'
  | 'technical_reference'
  | 'reported_information'
  | 'user_confirmation'
  | 'authored_work_product'
  | 'model_interpretation'
  | 'historical_precedent'
  | 'unknown';

/** Is this the current source, a superseded one, or undeterminable? Unknown ≠ current. */
export type Currentness = 'current' | 'superseded' | 'unknown';

/** How did the rendered text come to exist? Fail-closed default: `unknown`. */
export type EvidenceModality =
  | 'native_text'
  | 'vision_transcription'
  | 'visual_observation'
  | 'mixed'
  | 'unknown';

/** WHAT KIND OF DOCUMENT IS THIS? Strictly separate from `SourceClass`. */
export type DocRole =
  | 'drawing'
  | 'specification'
  | 'manual'
  | 'standard'
  | 'regulation'
  | 'report'
  | 'correspondence'
  | 'calculation'
  | 'photograph'
  | 'published_work_product'
  | 'digest'
  | 'project_state'
  | 'unknown';

/** One candidate. `raw` is the source row, kept only for rendering this turn. */
export interface EvidenceCandidate {
  /** The canonical row id (or the ledger id for a communication). */
  id: string;
  sourceType: EvidenceSourceType;
  /** The human reference where the register has one (`RFI-031`, `AF-102`). */
  reference?: string;
  /** What a person calls it. */
  title: string;
  /** The row's own status, verbatim — never normalised here. */
  status?: string;
  /** The row's own meaningful time (due date, message time, meeting start). */
  timestamp?: number | null;
  /** When the row last changed, where the register tracks it. */
  updatedAt?: number | null;
  /**
   * The row's own descriptive text — the RFI question, the task description,
   * the message summary/excerpt. This is where "lift pit" actually lives, so
   * it is what semantic retrieval matches.
   */
  text: string;
  /**
   * Canonical `(type, id)` pairs this candidate is ABOUT — a communication's
   * validated findings name real rows; those ids anchor relatedness.
   */
  entities?: Array<{ type: string; id: string }>;
  /** Explicit-target ids this candidate is related to (entity_links, findings). */
  anchors?: string[];
  /**
   * True when the app DERIVED something from the row's own facts — currently
   * an overdue/due-soon marker. Rendered as a marker, never as the source's
   * own claim.
   */
  inferredFlags?: string[];
  epistemic: EvidenceEpistemic;
  /**
   * STAGE 5 — the relationship and the reason this candidate can speak. Both
   * optional for backward compatibility; a reader that sees neither treats
   * them as `unknown` (fail closed). Collectors set them from the row's own
   * trusted state and metadata, never from a file type or a guess.
   */
  sourceClass?: SourceClass;
  evidenceBasis?: EvidenceBasis;
  /** `current` | `superseded` | `unknown` for a document with trusted metadata. */
  currentness?: Currentness;
  /** How the rendered text was obtained (native text, OCR, visual observation). */
  modality?: EvidenceModality;
  /** The document kind, where a trusted writer assigned one. Never guessed. */
  docRole?: DocRole;
  /**
   * True when the candidate's rendered text is free-text narrative rather than
   * application-owned state — the collector renders `[reported]` before it.
   */
  narrative?: boolean;
  /** True when the candidate is model-generated synthesis — `[model-generated]`. */
  modelGenerated?: boolean;
  /** True when the candidate is a confirmation the user stated THIS turn. */
  userConfirmed?: boolean;
  /** One bounded qualifier rendered with the row (a certainty word, a relation). */
  note?: string;
  /** Bounded numeric weight from the row's OWN facts (risk score, due closeness). */
  materiality?: number;
  /**
   * True when the row is still owed work (through the shared status
   * predicates), false when terminal. Profiles use it to weight unresolved
   * items above finished ones.
   */
  open?: boolean;
  /**
   * Whether this candidate may become a provenance entry on a revision.
   * Open loops are assistant memory (an excerpt, not a record a document can
   * cite) and turn material is the user's paste; neither is a project record,
   * so neither enters the manifest. Everything else does.
   */
  manifestEligible: boolean;
  /** The source row for the renderer. Transient: lifetime is this one turn. */
  raw?: unknown;
}

/** A row the user explicitly named, already resolved by the app. */
export interface EvidenceTarget {
  entityType: string;
  entityId: string;
  /** `RFI-031` as the register shows it, when the register has a reference. */
  reference?: string;
  label?: string;
  /**
   * The row's OWN project, when the resolver knew it.
   *
   * `preflightEntities` resolves a reference across every project, so on a
   * project A page "RFI-031" can resolve to a row of project B when only B
   * holds one. That row is not project A's evidence, and its words must not
   * anchor project A's ranking either: an independent-review probe showed a
   * foreign anchor re-scoring this project's rows and walking this project's
   * ledger with another project's subject. A target whose project is known and
   * different is dropped before collection — the bundle's own project is the
   * only scope there is.
   */
  projectId?: string;
}

/** Everything the selector needs to know about the turn. */
export interface EvidenceQuery {
  projectId: string;
  profile: EvidenceProfileId;
  /** The user's message. */
  requestText: string;
  /** Rows the user named by reference or quoted title, resolved and in scope. */
  explicitTargets: EvidenceTarget[];
  /** One timestamp for the whole selection — determinism, not wall-clock drift. */
  now: number;
  /** Character budget for the rendered bundle. */
  maxChars: number;
  /** The runtime — local keeps the bundle materially smaller. */
  mode: 'cloud' | 'local';
}

/**
 * The work-product profiles. One shared ranking system with bounded per-type
 * weights, never a pipeline per artifact type.
 */
export type EvidenceProfileId =
  | 'execution_plan'
  | 'risk_review'
  | 'meeting_agenda'
  | 'meeting_minutes'
  | 'weekly_report'
  | 'rfi_review'
  | 'project_brief'
  | 'decision_summary'
  | 'checklist'
  | 'freeform_professional'
  /** A chat turn that names rows: a small anchored bundle, nothing more. */
  | 'focused_question'
  /**
   * A broad, read-only project analysis. It is deliberately communication-free
   * (the operator asked about the project and its documents, not the mailbox)
   * and gives documents room to be represented across every linked Notebook.
   */
  | 'project_analysis';

export interface EvidenceTypePolicy {
  /** Base attention weight for this type under this profile. */
  weight: number;
  /** Rows of this type GUARANTEED when candidates exist (anti-starvation). */
  minRows: number;
  /** Hard cap for this type in the bundle. */
  maxRows: number;
  /** The section title the type renders under. */
  sectionTitle: string;
  /** Open/unresolved candidates get this extra weight. */
  openBoost?: number;
  /** Materiality is multiplied by this before entering the score. */
  materialityWeight?: number;
}

export interface EvidenceProfile {
  id: EvidenceProfileId;
  /** The fixed section order; sections with no candidates are skipped. */
  order: EvidenceSourceType[];
  types: Partial<Record<EvidenceSourceType, EvidenceTypePolicy>>;
  /** Multiplier on the recency bonus (weekly report needs it; a risk review not). */
  recencyWeight: number;
  /** Beyond this age a row earns no recency bonus. 0 disables the window. */
  recencyWindowMs: number;
  /** `weekly_report`: candidates changed inside this window are emphasised. */
  changeWindowMs?: number;
}

/** One rendered section of the bundle. */
export interface EvidenceSection {
  key: EvidenceSourceType;
  title: string;
  lines: string[];
  /** Canonical rows this section drew from, with their register and label. */
  sources: Array<{
    sourceType: string;
    sourceId: string;
    label?: string;
    /** Phase 4: which file of the parent email the evidence came from. */
    attachment?: AttachmentSourceLocator;
    /** STAGE 5: a deterministic provenance note ([reported] for narrative rows). */
    note?: string;
    /** STAGE 5: the relationship/basis carried onto the persisted manifest. */
    sourceClass?: SourceClass;
    evidenceBasis?: EvidenceBasis;
    currentness?: Currentness;
    modality?: EvidenceModality;
  }>;
  /** True when candidates existed beyond what the section shows. */
  truncated?: boolean;
}

/** A provenance entry — structurally the revision manifest's shape. */
export interface EvidenceManifestEntry {
  sourceType: string;
  sourceId: string;
  label?: string;
  at?: number;
  note?: string;
  /** Phase 4: structured attachment provenance (see `AttachmentSourceLocator`). */
  attachment?: AttachmentSourceLocator;
  /**
   * STAGE 5 — additive, optional provenance semantics. A legacy manifest
   * missing them reads fail-closed as `unknown`/absent; an existing manifest is
   * an immutable historical snapshot and is never rewritten.
   */
  sourceClass?: SourceClass;
  evidenceBasis?: EvidenceBasis;
  currentness?: Currentness;
  modality?: EvidenceModality;
}

/**
 * Developer-facing, privacy-safe retrieval diagnostics. Counts, type keys,
 * budget figures and human references only — never message bodies, prompts,
 * credentials or raw UUID dumps.
 */
export interface EvidenceDiagnostics {
  profile: EvidenceProfileId;
  candidates: Record<string, number>;
  selected: Record<string, number>;
  candidateTotal: number;
  selectedTotal: number;
  budgetChars: number;
  usedChars: number;
  truncatedSections: string[];
  omittedTypes: string[];
  /** Human references (`RFI-031`) of named rows found — never UUIDs. */
  explicitHits: string[];
  /** Human labels of evidence that related to an explicit target. */
  anchorHits: string[];
  /** Source types that could not be read, named honestly. */
  unavailable: string[];
  /** How many derived markers (overdue) were rendered. */
  inferredMarkers: number;
}

export interface EvidenceBundle {
  /** The text handed to the model. */
  text: string;
  /** Only rows the rendered text actually contains (plus turn material: never). */
  manifest: EvidenceManifestEntry[];
  sections: EvidenceSection[];
  /** Whole sources that could not be read, named honestly. */
  unavailable: string[];
  diagnostics: EvidenceDiagnostics;
}
