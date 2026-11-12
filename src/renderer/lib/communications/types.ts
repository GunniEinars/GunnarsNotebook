/**
 * Live Communications Intelligence — the read model and the bounded model
 * contract.
 *
 * The record itself lives in SQLite (`communications`, schema v36) because
 * identity is the whole point: `(provider, externalId)` is enforced UNIQUE there
 * and no renderer-side cache can make that claim. This module owns the SHAPES the
 * rest of the feature reasons about — and the analysis contract version, which is
 * what lets a stored conclusion be invalidated when the contract changes.
 */

import type { Communication } from '../bindings';

export type { Communication };

/** `email` | `meeting` — the two normalized shapes. */
export type CommunicationKind = 'email' | 'meeting';

/**
 * Four answers, never three collapsed into one — the `ProjectScopeState` lesson
 * applied to inbound evidence:
 *
 *   trusted     exactly one project is supported by the evidence.
 *   ambiguous   two or more real projects are, and the PM must choose.
 *   unresolved  nothing pointed at a project (most mail). Recorded, never
 *               surfaced, never analysed.
 *   none        the PM said it is not project-related. Never asked again.
 */
export type AssociationState = 'trusted' | 'ambiguous' | 'unresolved' | 'none';

export const ASSOCIATION_STATES: readonly AssociationState[] = ['trusted', 'ambiguous', 'unresolved', 'none'];

/** Which signal produced the association — inspectable, never model prose. */
export type AssociationSource =
  | 'thread'
  | 'number'
  | 'entity'
  | 'name'
  | 'participant'
  | 'abbreviation'
  | 'contact'
  | 'token'
  | 'user'
  | 'none';

/**
 * How sure the evidence is. A small vocabulary on purpose (§18): a fabricated
 * numeric confidence is worse than an honest word, and the UI can render four
 * words.
 *
 * Only `confirmed` and `likely` may raise a proposed update. `watch` and
 * `uncertain` are information, because a proposal is a claim about what the
 * project record should say and a hedge is not good enough for that.
 */
export type Certainty = 'confirmed' | 'likely' | 'watch' | 'uncertain';

export const CERTAINTIES: readonly Certainty[] = ['confirmed', 'likely', 'watch', 'uncertain'];

/** What kind of project-relevant fact this is. */
export type FindingKind =
  | 'rfi_answer'
  | 'deliverable_date_change'
  | 'task_date_change'
  | 'task_status_change'
  | 'new_action'
  | 'decision'
  | 'risk_signal'
  | 'schedule_impact'
  | 'commitment'
  | 'information_only';

export const FINDING_KINDS: readonly FindingKind[] = [
  'rfi_answer',
  'deliverable_date_change',
  'task_date_change',
  'task_status_change',
  'new_action',
  'decision',
  'risk_signal',
  'schedule_impact',
  'commitment',
  'information_only',
];

/**
 * The kinds that CAN become a proposed project update. Everything else is
 * information: `decision`/`commitment`/`schedule_impact`/`information_only`
 * describe what the message MEANS, and a mutation derived from them would be an
 * inference the PM never asked for (§31 — actions are proposed, outcomes are
 * information).
 */
export const PROPOSABLE_FINDING_KINDS: readonly FindingKind[] = [
  'rfi_answer',
  'deliverable_date_change',
  'task_date_change',
  'task_status_change',
  'new_action',
  'risk_signal',
];

export type EntityType = 'rfi' | 'deliverable' | 'task' | 'risk';

export const ENTITY_TYPES: readonly EntityType[] = ['rfi', 'deliverable', 'task', 'risk'];

/**
 * HOW a message stands to the entity it is about.
 *
 * `FindingKind` says what an update WOULD be; this says what the message IS.
 * They are not the same question, and collapsing them is what makes an assistant
 * read "we'll answer the lift-pit question tomorrow" as an answer. The
 * distinction that carries the money is `contradicts` / `supersedes`: a message
 * that withdraws an earlier one must be visibly not-an-update, because the
 * register already holds the earlier value and a silent overwrite loses the fact
 * that a retraction happened.
 *
 * Deliberately NOT a second action vocabulary — it never selects a tool. It maps
 * ONTO `FindingKind`: `answers` produces `rfi_answer`, `modifies` produces the
 * date/status kinds, and `related` / `informs` / `contradicts` / `supersedes`
 * produce no action at all, whatever kind the model named.
 */
export type EntityRelation =
  | 'related'
  | 'informs'
  | 'answers'
  | 'modifies'
  | 'contradicts'
  | 'supersedes';

export const ENTITY_RELATIONS: readonly EntityRelation[] = [
  'related',
  'informs',
  'answers',
  'modifies',
  'contradicts',
  'supersedes',
];

/**
 * Relations that may never become a proposed update, whatever else is true.
 *
 * `related` and `informs` are context rather than a change; `contradicts` and
 * `supersedes` are a WITHDRAWAL, and turning one into an update would write the
 * retraction's wording over a value the register should keep until a person
 * decides. All four are surfaced to the user as information with the reason —
 * never silently dropped.
 */
export const NON_ACTIONABLE_RELATIONS: readonly EntityRelation[] = [
  'related',
  'informs',
  'contradicts',
  'supersedes',
];

/** The relation each finding kind implies when the model did not state one. */
export function deriveRelation(kind: FindingKind): EntityRelation {
  switch (kind) {
    case 'rfi_answer':
      return 'answers';
    case 'deliverable_date_change':
    case 'task_date_change':
    case 'task_status_change':
      return 'modifies';
    default:
      return 'related';
  }
}

/**
 * Read a relation off a model response, or derive it from the kind.
 *
 * An unknown value DERIVES rather than rejecting: the relation is a qualifier on
 * a finding, and refusing the whole finding over a word the model invented would
 * lose real information for a cosmetic reason. The kind — which is what selects
 * an action — has already been validated strictly by the caller.
 */
export function normalizeRelation(raw: unknown, kind: FindingKind): EntityRelation {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return (ENTITY_RELATIONS as readonly string[]).includes(value)
    ? (value as EntityRelation)
    : deriveRelation(kind);
}

/**
 * ONE finding, as the model returns it and as it survives validation.
 *
 * Deliberately carries NO tool name and NO computed date. The model says what it
 * read and which candidate row it means; the app decides which canonical tool
 * that maps to (`capabilities.ts`) and resolves every date phrase itself
 * (`dates.ts`) against the communication's own timestamp. A model doing weekday
 * arithmetic on a contractual register is the same class of risk as a model
 * multiplying a rate across 515 rows — the app computes, the model reads.
 */
export interface CommunicationFinding {
  kind: FindingKind;
  entityType?: EntityType;
  /** MUST be one of the candidate ids handed to the model, validated on return. */
  entityId?: string;
  /** The verbatim excerpt that supports this finding. Never fabricated. */
  evidence: string;
  certainty: Certainty;
  /**
   * How this message stands to the entity. Optional on the wire — a model that
   * omits it gets the relation its `kind` implies — but stated, it is what
   * separates "an answer" from "a promise to answer" and "a change" from "a
   * retraction of one".
   */
  relation?: EntityRelation;
  /** The date phrase EXACTLY as written ("Thursday", "25. september"). */
  dateText?: string;
  /**
   * WHICH date the phrase is about. A bounded choice, not a computation: "start
   * work on Friday" and "finish by Friday" both name a date and mean different
   * fields, and no amount of arithmetic recovers which one was meant.
   */
  dateField?: 'due' | 'start';
  /** The status as written ("answered", "closed"). */
  statusText?: string;
  /** A task/risk title for a NEW item (`new_action`, `risk_signal`). */
  title?: string;
  description?: string;
  /**
   * The obligation this message leaves OPEN, when one exists that no register
   * already represents (v3.67.0).
   *
   * The model may only NAME a kind and an owner from a bounded vocabulary and
   * COPY a due phrase; `findings.ts` validates both and the app resolves the
   * date. A loop is dropped entirely when the finding raised an action — the
   * canonical register the action writes IS the obligation, and a parallel loop
   * would be the second task system this release forbids.
   */
  loop?: {
    kind: string;
    owner?: string;
    dueText?: string;
  };
}

/** Everything one analysis produced, as stored in `communications.analysis_json`. */
export interface CommunicationAnalysis {
  summary: string;
  findings: CommunicationFinding[];
  analyzedAt: number;
  /** The contract that produced this — see `ANALYSIS_VERSION`. */
  version: string;
}

/**
 * What the UI reads back. Deliberately NOT the model's shape: what is stored is
 * the VALIDATED result — the findings that survived `findings.ts`, each carrying
 * why it is information-only when it is, and whether an update was proposed from
 * it. Storing the raw reply would put unvalidated model text in front of the PM,
 * which is the one thing the validation layer exists to prevent.
 */
export interface StoredFinding {
  kind: FindingKind;
  entityType?: EntityType;
  entityId?: string;
  entityLabel?: string;
  evidence: string;
  certainty: Certainty;
  /** How the message stands to the entity — see `EntityRelation`. */
  relation?: EntityRelation;
  dateText?: string;
  /** The app-resolved date (ISO), when one was resolved. */
  resolvedDateIso?: string;
  status?: string;
  title?: string;
  description?: string;
  /** Why this is information only. Shown, never hidden. */
  infoReason?: string;
  /** True when a proposed update was raised from this finding. */
  proposed?: boolean;
  /**
   * The open loop this finding created, if any (v3.67.0). Stored so the UI and
   * a later analysis can see WHICH attention item a message produced.
   */
  loopKind?: string;
  loopOwner?: string;
  loopDueIso?: string;
  loopId?: string;
}

export interface StoredAnalysis {
  summary: string;
  findings: StoredFinding[];
  analyzedAt: number;
  version: string;
}

/**
 * Bump when the PROMPT, the finding vocabulary or the validation rules change
 * materially: a stored analysis carrying an older version is re-analysed rather
 * than trusted (§34). Never bumped for a comment or a cosmetic tweak.
 *
 * lci-2 (3.67.0): findings can carry the bounded `loop` clause that produces an
 * open loop, so every lci-1 conclusion is re-derived rather than left without it.
 * lci-3 (3.79.52): thread siblings are labelled `earlier`/`later`, and a later
 * reply that answers the message being read supersedes it instead of producing a
 * stale action. Every lci-2 conclusion is re-derived rather than trusted.
 */
export const ANALYSIS_VERSION = 'lci-3';

/**
 * Parse a STORED analysis. Returns null for anything that is not well-formed — a
 * corrupted column must degrade to "not analysed" (which re-analyses) rather than
 * crash a panel or, worse, be trusted.
 */
export function parseStoredAnalysis(json: string | null | undefined): StoredAnalysis | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') return null;
    const summary = typeof parsed.summary === 'string' ? parsed.summary : '';
    const version = typeof parsed.version === 'string' ? parsed.version : '';
    const findings: StoredFinding[] = Array.isArray(parsed.findings)
      ? parsed.findings
          .filter((f: any) => f && typeof f === 'object' && typeof f.kind === 'string')
          .map((f: any) => ({
            kind: f.kind as FindingKind,
            entityType: f.entityType,
            entityId: typeof f.entityId === 'string' ? f.entityId : undefined,
            entityLabel: typeof f.entityLabel === 'string' ? f.entityLabel : undefined,
            evidence: String(f.evidence ?? ''),
            certainty: (f.certainty ?? 'uncertain') as Certainty,
            // A stored relation from an older analysis is absent, and deriving
            // from the kind is exactly how it was produced — so an existing row
            // reads back as the relation it always meant.
            relation: normalizeRelation(f.relation, f.kind as FindingKind),
            dateText: typeof f.dateText === 'string' ? f.dateText : undefined,
            resolvedDateIso: typeof f.resolvedDateIso === 'string' ? f.resolvedDateIso : undefined,
            status: typeof f.status === 'string' ? f.status : undefined,
            title: typeof f.title === 'string' ? f.title : undefined,
            description: typeof f.description === 'string' ? f.description : undefined,
            infoReason: typeof f.infoReason === 'string' ? f.infoReason : undefined,
            proposed: f.proposed === true,
            loopKind: typeof f.loopKind === 'string' ? f.loopKind : undefined,
            loopOwner: typeof f.loopOwner === 'string' ? f.loopOwner : undefined,
            loopDueIso: typeof f.loopDueIso === 'string' ? f.loopDueIso : undefined,
            loopId: typeof f.loopId === 'string' ? f.loopId : undefined,
          }))
      : [];
    if (!version && findings.length === 0 && !summary) return null;
    return {
      summary,
      findings,
      analyzedAt: typeof parsed.analyzedAt === 'number' ? parsed.analyzedAt : 0,
      version,
    };
  } catch {
    return null;
  }
}

export interface CommunicationParticipant {
  name: string;
  email: string;
}

/** Participants as stored (JSON array), tolerating a legacy/blank value. */
export function participantsOf(communication: Pick<Communication, 'participants'>): CommunicationParticipant[] {
  try {
    const parsed = JSON.parse(communication.participants || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p === 'object')
      .map((p) => ({ name: String(p.name ?? ''), email: String(p.email ?? '') }))
      .filter((p) => p.name || p.email);
  } catch {
    return [];
  }
}

/** Who the message is from, for a card header. Meeting → organizer. */
export function senderDisplay(communication: Communication): string {
  const name = communication.senderName.trim();
  const email = communication.senderEmail.trim();
  if (name && email) return `${name} <${email}>`;
  return name || email || '';
}

/** The participants, without the sender repeating. */
export function otherParticipants(communication: Communication): CommunicationParticipant[] {
  const sender = communication.senderEmail.trim().toLowerCase();
  return participantsOf(communication).filter((p) => p.email.trim().toLowerCase() !== sender);
}
