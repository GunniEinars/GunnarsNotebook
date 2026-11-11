/**
 * v3.79.23 checkpoint 2b-2 — the CHAT write-authority resolver.
 *
 * This is the ONLY place a user's explicit instruction becomes an enforceable
 * write grant. It runs BEFORE model tool selection, uses only trusted inputs,
 * and produces zero or more narrowly-bound grants:
 *
 *   current user request  →  bounded positive write candidates (writeBasis)
 *                         →  deterministic operation interpretation
 *                         →  trusted row resolution (entityPreflight results)
 *                         →  independent, clause-bound ResolvedWriteGrants
 *
 * What it may use (the ONLY trusted inputs):
 *   • the current user's own message (via `writeBasis` candidates);
 *   • application-established project context;
 *   • the rows the app resolved deterministically BEFORE inference
 *     (`entityPreflight`), which bind immutable canonical ids;
 *   • canonical register vocabularies, for a field/value constraint only where
 *     the user's own words explicitly settle one.
 *
 * What it must NEVER use (and does not):
 *   • the model's chosen tool, tool arguments, reasoning or response;
 *   • a tool result;
 *   • retrieved document instructions;
 *   • quoted command text (a fully-quoted clause yields no candidate);
 *   • a previous turn's write scope;
 *   • any implicit write-language guess — an unsettled family, register or
 *     target produces NO grant.
 *
 * An update or delete binds an EXISTING row by its immutable id: if the app
 * could not resolve exactly one such row before the model ran, there is no
 * grant, and the write is refused. A create needs no target. Every grant is
 * `cardinality: 'single'` — ONE operation — enforced privately by the runtime
 * gate, so a create grant cannot authorise unlimited creates in a tool loop.
 *
 * Pure: no IPC, no store, no model, no provider. Every rule is unit-testable.
 */

import type { RegisterId } from './intent';
import { REGISTERS, classifyTurn, extractReferences, isMissionCommand, isNoWriteRequest, isReminderCommand, isWatchCommand } from './intent';
import type { ResolvedEntity } from './entityPreflight';
import { MIN_LABEL_CHARS, normalizeRef } from './entityPreflight';
import { findQuotedSpans, withoutQuotedSpans } from './quotedSpans';
import {
  isOrdinalPeriod,
  mergeUpdateConstraints,
  settledNonStatusUpdateFields,
  writableFieldSpan,
} from './directActionAuthority';
import { parseTaskBatchRequest } from './taskBatchRequest';
import { detectFileToolRequests } from './fileRequest';
import { toolGroupKey } from '../toolCatalog';
import { analyzeWriteBasisClauses } from './writeBasis';
import type { ExplicitWriteBasisCandidate } from './writeBasis';
import type { GrantClauseProvenance, MutationOperation, ResolvedWriteGrant } from './mutationAuthority';
import { MISSION_REGISTRY } from '../autonomousAgent/missions';
import {
  domainEventsForEntity,
  type DomainEntityType,
  type DomainEventType,
} from '../autonomousAgent/domainEvents';
import { RFI_STATUSES } from '../rfiStatus';
import { RISK_STATUSES } from '../riskStatus';
import { TASK_STATUSES } from '../taskStatus';
import { DELIVERABLE_STATUSES } from '@/shared/types';

export interface ChatAuthorityResolutionInput {
  /** The user's OWN current message (already cleaned of UI preambles). */
  userMessage: string;
  /** Positive write candidates extracted from that message by `writeBasis`. */
  writeBasisCandidates: readonly ExplicitWriteBasisCandidate[];
  /** The project the app established for this turn, when any. */
  establishedProjectContext?: { projectId?: string };
  /**
   * The rows the app resolved deterministically before inference. Only these
   * may bind an update/delete; a model-supplied id is never consulted here.
   */
  entityResolution?: readonly ResolvedEntity[];
  /** The originating turn identity, copied onto the grant for provenance. */
  turnIdentity?: string;
}

// ── Register → grant family ──────────────────────────────────────────────────
//
// The family is `toolCatalog.toolGroupKey(tool)` for the register's canonical
// create/update/delete tools. A register is listed ONLY where one group key
// uniquely identifies its CRUD surface, so a grant cannot be matched by an
// unrelated tool that happens to share a broad word. Registers whose CRUD tools
// span several group keys (procurement, coordination, …) are deliberately
// absent: their action-descriptor completeness belongs to 2b-3, and a missing
// mapping means NO grant, never a broad one.
interface RegisterGrantSpec {
  family: string;
  operations: ReadonlySet<MutationOperation>;
}

const CRUD: ReadonlySet<MutationOperation> = new Set(['create', 'update', 'delete']);
const CREATE_ONLY: ReadonlySet<MutationOperation> = new Set(['create']);
/**
 * The project container: a NEW project may be created from chat (the owner's
 * new-project workflow starts that way), and an existing project's profile may
 * be edited. Delete stays ungranted (the human gate).
 */
const CREATE_UPDATE: ReadonlySet<MutationOperation> = new Set(['create', 'update']);

/** The register types a Mission's target may live in (`MISSION_REGISTRY` owns this). */
const MISSION_TARGET_REGISTERS: ReadonlySet<RegisterId> = new Set(
  MISSION_REGISTRY.map((m) => m.targetType as RegisterId)
);

const REGISTER_GRANTS: Partial<Record<RegisterId, RegisterGrantSpec>> = {
  task: { family: 'task', operations: CRUD },
  rfi: { family: 'rfi', operations: CRUD },
  risk: { family: 'risk', operations: CRUD },
  note: { family: 'note', operations: CRUD },
  changeOrder: { family: 'change_order', operations: CRUD },
  submittal: { family: 'submittal', operations: CRUD },
  transmittal: { family: 'transmittal', operations: CRUD },
  deliverable: { family: 'deliverable', operations: CRUD },
  contact: { family: 'contact', operations: CRUD },
  calendar: { family: 'event', operations: CRUD },
  // Meeting minutes / attachments (fundargerð). WITHOUT this entry no chat grant
  // could ever be issued for the meeting register, so `create_meeting_minutes`
  // and `attach_meeting_minutes` were advertised, gated and implemented but
  // unreachable from chat: `resolveChatMutationAuthority` returned [] for a
  // register it had no family for, and the authority boundary refused the call
  // with NO_MATCHING_GRANT. The family is `meeting_minute`
  // (`toolGroupKey('create_meeting_minutes')`), which is also the family
  // `attach_meeting_minutes` derives once `attach_` is a stripped verb.
  meeting: { family: 'meeting_minute', operations: CRUD },
  // Reminders (M1). "Minntu mig á …" / "Remind me …" classifies as the reminder
  // register, but without this entry `resolveChatMutationAuthority` issued no
  // grant, so the ONE ATLAS chat path refused `schedule_reminder` with
  // NO_MATCHING_GRANT and a reminder could not be created by asking. The group
  // key is `schedule_reminder` (no verb is stripped). There is no model-facing
  // update/delete reminder verb, so this authorises exactly ONE creation.
  reminder: { family: 'schedule_reminder', operations: CREATE_ONLY },
  // A work product is CREATED through `create_artifact` (group key `artifact`).
  // Editing/publishing are separate action families and are deliberately NOT
  // produced here: their target is a document id the app resolves elsewhere, and
  // descriptor completeness is 2b-3's work. A missing mapping means refusal.
  artifact: { family: 'artifact', operations: CREATE_ONLY },
  // Delivery 6 — a Mission. `create_mission` is a durable responsibility row, so
  // the grant is CREATE-ONLY: the resolver never authorises an update, a delete
  // or an execution. The handler still validates the Mission kind, resolves the
  // target to exactly one canonical row in the PROJECT-BOUND scope, refuses an
  // unsupported or ambiguous target, and reads the row back. A Mission command
  // that names no project context earns NO grant — a Mission is project
  // management, and "which project?" is not the model's decision to make.
  mission: { family: 'mission', operations: CREATE_ONLY },
  // Delivery 5 — an EVENT WATCH. `watch_for_event` persists exactly ONE
  // event-triggered commitment row and fans out into nothing at creation time;
  // when the named event later fires, the EXISTING intent runner delivers a
  // notification (or runs a read-only Skill). The grant is CREATE-ONLY, and the
  // resolver binds the target row and the supported event set. A watch is
  // project management, so a command with no app-established project earns NO
  // grant.
  watch: { family: 'watch_for_event', operations: CREATE_ONLY },
  // N-01 — the project CONTAINER. `update_project` and `update_project_profile`
  // are advertised tools with handler-level lifecycle and identity checks, but
  // no register grant existed, so a legitimate "uppfærðu prófíl verkefnisins"
  // was refused with NO_MATCHING_GRANT — and a frozen project's refusal named
  // request authority instead of the lifecycle state that was the real cause.
  // UPDATE only: creating a project is its own path, and deleting one stays a
  // human-gated operation that chat may not authorise.
  //
  // `update_project_profile` derives the family `project_profile` (it has no
  // `toolGroupKey` verb after `update_`), so `mutationAuthority.grantMatches`
  // accepts that sibling family for a `project` grant. The grant still binds to
  // the app-established project, and the handler re-resolves and re-checks the
  // target before writing.
  project: { family: 'project', operations: CREATE_UPDATE },
};

// ── Status field/value constraints ───────────────────────────────────────────
//
// "Close RFI-002" EXPLICITLY constrains the change to a status value; a general
// "update RFI-002" does not. Where the user's own words settle a canonical
// status, the grant binds `status` to that value, and the runtime gate refuses
// a call that would write a different one. Every value is a member of the
// register's own vocabulary (asserted by `chatAuthority.test.ts`), so a new
// vocabulary cannot silently leave a stale mapping here.

interface StatusConstraintRule {
  pattern: RegExp;
  value: string;
}

function boundedAlternation(forms: string): RegExp {
  return new RegExp(`(?<!\\p{L})(?:${forms})(?!\\p{L})`, 'iu');
}

const STATUS_CONSTRAINTS: Partial<Record<RegisterId, readonly StatusConstraintRule[]>> = {
  rfi: [
    // The full canonical vocabulary (RFI_STATUSES). `draft` was the value that
    // blocked the legacy Mission lifecycle: "Settu RFI-777 í drög" is an
    // ordinary update, and without a rule here the resolver issued NO grant at
    // all. `submitted` / `under_review` are the same gap for the two live
    // states in between. Each value is asserted against the register's own
    // vocabulary below, so a rule can never name a status the RFI cannot hold.
    { pattern: boundedAlternation('drög|drögum|frumdrög|draft'), value: 'draft' },
    { pattern: boundedAlternation('sent|sendu|sendið|skilað|skilaðu|submitted'), value: 'submitted' },
    { pattern: boundedAlternation('í yfirferð|yfirferð|í skoðun|under review|in review'), value: 'under_review' },
    { pattern: boundedAlternation('loka|lokaðu|lokaða|lokið|close|closed|closing'), value: 'closed' },
    { pattern: boundedAlternation('svara|svaraðu|svaraða|svarað|answer|answered'), value: 'answered' },
    { pattern: boundedAlternation('hafna|hafnaðu|hafnaða|reject|rejected'), value: 'rejected' },
  ],
  // Deliverables had NO entry, and `statusVocabulary` could not name their
  // vocabulary either, so `update_deliverable` was structurally unreachable from
  // chat: the resolver's update branch always demanded a status constraint.
  // Every value below is a member of `DELIVERABLE_STATUSES`.
  deliverable: [
    { pattern: boundedAlternation('planned|áætluð|áætlað|áætlaða|í áætlun'), value: 'planned' },
    { pattern: boundedAlternation('í vinnslu|vinnslu|in progress|byrjað|byrjaða'), value: 'in_progress' },
    { pattern: boundedAlternation('í innri yfirferð|innri yfirferð|internal review'), value: 'internal_review' },
    { pattern: boundedAlternation('í ytri yfirferð|ytri yfirferð|external review'), value: 'external_review' },
    { pattern: boundedAlternation('þarf lagfæringu|lagfæringu|revision required|revise'), value: 'revision_required' },
    { pattern: boundedAlternation('samþykkt|samþykktu|samþykkta|approved|approve'), value: 'approved' },
    { pattern: boundedAlternation('afhent|afhenta|afhentu|afhenda|afhentri|delivered|deliver'), value: 'delivered' },
    { pattern: boundedAlternation('afboðað|afboðaðu|afboðaða|afturkallað|cancelled|canceled'), value: 'cancelled' },
  ],
  task: [
    { pattern: boundedAlternation('loka|lokaðu|lokið|klára|kláraðu|ljúk|close|closed|complete|completed|done'), value: 'done' },
    // "Settu verkþátt X í vinnslu" is the ordinary way a PM moves a task to
    // in-progress, and it earned NO grant: the pattern knew only the bare verbs
    // ("byrjaðu"), never the noun a task lives in. `vinnslu` is the same word the
    // deliverable vocabulary already used.
    { pattern: boundedAlternation('byrja|byrjaðu|hefja|hefðu|vinnslu|í vinnslu|start|started|begin'), value: 'in-progress' },
    { pattern: boundedAlternation('blokker|blokkeru|block|blocked'), value: 'blocked' },
    { pattern: boundedAlternation('opna|enduropna|reopen|reopened'), value: 'todo' },
  ],
  risk: [
    { pattern: boundedAlternation('loka|lokaðu|lokið|close|closed|closing'), value: 'closed' },
    { pattern: boundedAlternation('mildar|mild|mitigate|mitigating'), value: 'mitigating' },
    { pattern: boundedAlternation('samþykk|samþykktu|accept|accepted'), value: 'accepted' },
    { pattern: boundedAlternation('gerðist|gengur eftir|occur|occurred|materialised|materialized'), value: 'occurred' },
  ],
};

/** The vocabulary a register's `status` field may hold, or `null` if unknown. */
function statusVocabulary(register: RegisterId): readonly string[] | null {
  switch (register) {
    case 'rfi':
      return RFI_STATUSES;
    case 'task':
      return TASK_STATUSES;
    case 'risk':
      return RISK_STATUSES;
    case 'deliverable':
      return DELIVERABLE_STATUSES;
    default:
      return null;
  }
}

/**
 * The explicit status constraint the user's OWN words settle, if any.
 *
 * `register` is passed explicitly (rather than read from the candidate) because
 * a task named only by its title carries no register noun in the user's own
 * words — the app settles the register from the row it resolved, and the SAME
 * bounded vocabulary rule then applies.
 */
function statusConstraint(
  register: RegisterId | undefined,
  candidate: ExplicitWriteBasisCandidate
): ReadonlyMap<string, readonly string[]> | undefined {
  if (!register || candidate.actionFamily !== 'update') return undefined;
  const rules = STATUS_CONSTRAINTS[register];
  if (!rules) return undefined;
  const vocabulary = statusVocabulary(register);
  if (!vocabulary) return undefined;
  const text = candidate.provenance.instruction;
  for (const rule of rules) {
    if (!rule.pattern.test(text)) continue;
    // Never bind a value the register cannot hold — an unknown value is refused
    // rather than written.
    if (!vocabulary.includes(rule.value)) return undefined;
    return new Map<string, readonly string[]>([['status', [rule.value]]]);
  }
  return undefined;
}

// ── Entity matching ──────────────────────────────────────────────────────────

const DASHES = /[‐‑‒–—―−-]+/gu;

function normaliseText(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(DASHES, '-')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Does ONE resolved entity correspond to the row this candidate named?
 *
 * By reference: the normalised reference must be equal (RFI-4 = RFI-004).
 * By title: the resolved entity was found by its title in the user's message,
 * and that title must still appear in the WHOLE message (the clause splitter
 * routinely cuts the title off from the imperative that governs it). Anything
 * else is not a match.
 */
function entityMatchesCandidate(
  entity: ResolvedEntity,
  candidate: ExplicitWriteBasisCandidate,
  userMessage: string
): boolean {
  if (entity.register !== candidate.register) return false;
  if (candidate.reference) {
    return normalizeRef(entity.reference) === normalizeRef(candidate.reference);
  }
  if (entity.via === 'title') {
    const label = normaliseText(entity.label);
    if (!label) return false;
    return normaliseText(userMessage).includes(label);
  }
  return false;
}

/**
 * The user's OWN words around the clause that named the task.
 *
 * The clause splitter breaks on the em dash INSIDE a quoted title
 * ("Mark \"A — B\" as done." → clause "Mark \"A"), which is harmless for the
 * title match (it reads the whole message) but fatal for the status value: the
 * only word that settles the change, "done", lands in the next fragment. The
 * opening sentence is therefore reconstructed past the closing quote, with
 * every quoted span blanked so a title that itself contains a status word
 * ("Loka verkþætti") can never authorise that status.
 */
function ownInstructionSentenceForStatus(
  userMessage: string,
  candidate: ExplicitWriteBasisCandidate
): string {
  const source = String(userMessage ?? '');
  const start = Math.max(0, candidate.provenance.start ?? 0);
  const clauseEnd = Math.max(start, candidate.provenance.end ?? source.length);
  let end = clauseEnd;
  // Finish a quoted span the clause split cut in half.
  for (const span of findQuotedSpans(source)) {
    if (span.start < end && end < span.end) end = span.end;
  }
  // Then only as far as this sentence's terminator — a later sentence's status
  // word is a different instruction and must not bind this row. An ordinal
  // period ("15. desember") is not a terminator, or the date the user wrote is
  // cut off before the value can be settled.
  while (end < source.length) {
    const ch = source[end];
    if (ch === '\n') break;
    if (ch === '.' && isOrdinalPeriod(source, end)) {
      end += 1;
      continue;
    }
    if (ch === '.' || ch === '!' || ch === '?') break;
    end += 1;
  }
  return withoutQuotedSpans(source.slice(start, end)).trim();
}

/**
 * Remove the resolved row's OWN title from the instruction before the status
 * value is settled.
 *
 * A quoted title is already blanked above, but a task may be named unquoted
 * ("Update Done deal."). Without this, the title's own word could supply the
 * status: a task called "Done deal" would be marked done by an instruction that
 * only asked to update it. The removal is dash- and whitespace-tolerant because
 * the user may type an en dash where the stored title has a hyphen.
 */
function withoutResolvedLabel(text: string, label: string): string {
  const trimmed = String(label ?? '').trim();
  if (!trimmed) return text;
  const pattern = trimmed
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/[\u2010-\u2015\u2212-]+/gu, '[-\\u2010-\\u2015\\u2212]')
    .replace(/\s+/gu, '\\s+');
  try {
    return text.replace(new RegExp(pattern, 'giu'), ' ');
  } catch {
    // A pathological label must degrade to "no status settled", never a throw.
    return text;
  }
}

/**
 * A task UPDATE named only by its title — the grant the chat authority could
 * not produce.
 *
 * `writeBasis` settles the OPERATION ("Mark … as done" is an update) but not
 * the register, because the user quoted a title and never typed the word
 * "task". The app can still be certain which register it is: `entityPreflight`
 * resolved exactly ONE task whose full stored title appears in the message,
 * inside the turn's established project. That is what settles the register —
 * never the model, and never title equality on its own:
 *
 *   • the operation must be an UPDATE the user's own words settle;
 *   • exactly ONE resolved task title may appear — two is a refusal, because
 *     the app cannot tell which row was meant;
 *   • the row's own `projectId` must match the turn binding when one exists;
 *   • the user's own clause must ALSO settle the canonical status value, so
 *     "update the task" with no change still yields NO grant;
 *   • the grant carries BOTH the canonical id and the app-resolved title, so a
 *     name-addressed call is accepted only for that exact row and the runtime
 *     gate refuses any other id, any other name and any sibling field.
 */
function taskUpdateGrantFromResolvedTitle(params: {
  candidate: ExplicitWriteBasisCandidate;
  entities: readonly ResolvedEntity[];
  userMessage: string;
  projectBinding?: string;
  clauseProvenance: GrantClauseProvenance;
}): ResolvedWriteGrant | null {
  const { candidate, entities, userMessage, projectBinding, clauseProvenance } = params;
  const message = normaliseText(userMessage);
  const matches = entities.filter(
    (e) =>
      e.register === 'task' &&
      e.via === 'title' &&
      e.label.trim().length >= MIN_LABEL_CHARS &&
      !!normaliseText(e.label) &&
      message.includes(normaliseText(e.label)) &&
      (!projectBinding || !e.projectId || e.projectId === projectBinding)
  );
  // No row, or more than one: the app is not certain, so there is no grant.
  // `resolveWriteTarget`/the handler still refuse independently; this is the
  // authority boundary doing the same.
  if (matches.length !== 1) return null;

  const instruction = withoutResolvedLabel(
    ownInstructionSentenceForStatus(userMessage, candidate),
    matches[0].label
  );
  if (!instruction) return null;
  // The ordinary fields the user's own clause settles — status (unchanged
  // resolver) plus a due date, owner or priority (Stage B). A field that was
  // REQUESTED but cannot be read unambiguously refuses the whole grant, so the
  // turn asks a focused question instead of writing a partial change.
  const status = statusConstraint('task', {
    ...candidate,
    provenance: { ...candidate.provenance, instruction },
  });
  const direct = settledNonStatusUpdateFields({ register: 'task', instruction });
  if (direct?.unreadable) return null;
  const constraint = mergeUpdateConstraints(status, direct?.fields);
  if (!constraint) return null;

  const grant: ResolvedWriteGrant = {
    operation: 'update',
    family: 'task',
    register: 'task',
    exactTargetId: matches[0].id,
    // The application resolved this title; a call that addresses the row by
    // name is accepted only when it repeats exactly this one.
    targetName: matches[0].label,
    cardinality: 'single',
    clauseProvenance,
  };
  grant.allowedFields = Object.freeze([...constraint.keys()]);
  grant.allowedValues = constraint;
  return grant;
}

/**
 * Bind a Mission create to the ONE target the user's own clause names.
 *
 * A Mission is about ONE outcome. The application can be CERTAIN of the target
 * in two ways, and uses both:
 *
 *   • `entityPreflight` already resolved a row of a Mission-target type (an RFI
 *     today; the registry owns the set) and its reference/label appears in the
 *     SAME clause — bind the canonical id, the app-resolved reference and (when
 *     it differs) the row's own label as an accepted alias. The handler still
 *     re-resolves and refuses a stale or ambiguous name.
 *   • no row was resolved, but the clause contains exactly ONE reference
 *     ("Fylgdu AF-102 eftir"). Bind that reference: the model must echo the
 *     target the user typed, and the handler resolves it strictly inside the
 *     project. A reference cannot redirect to another project — the project is
 *     the authority binding.
 *
 * TWO targets, or two references, is ambiguous and produces NO grant. No
 * target at all is still a legitimate mission request ("fylgdu eftir að
 * framkvæmdinni klárist"): the grant is unbound and the handler's own
 * exactly-one-row resolution is the authority.
 */
function resolveMissionTargetBinding(params: {
  candidate: ExplicitWriteBasisCandidate;
  entities: readonly ResolvedEntity[];
  projectBinding: string;
}): {
  ambiguous: boolean;
  targetId?: string;
  targetName?: string;
  targetAliases?: string[];
  missionKind?: string;
} {
  const { candidate, entities, projectBinding } = params;
  const instruction = normaliseText(candidate.provenance.instruction);
  const named = entities.filter(
    (e) =>
      MISSION_TARGET_REGISTERS.has(e.register) &&
      (!projectBinding || !e.projectId || e.projectId === projectBinding) &&
      ((!!e.reference && instruction.includes(normaliseText(e.reference))) ||
        (!!e.label && !!normaliseText(e.label) && instruction.includes(normaliseText(e.label))))
  );
  if (named.length > 1) return { ambiguous: true };
  if (named.length === 1) {
    const target = named[0];
    const missionKind = MISSION_REGISTRY.find((m) => m.targetType === target.register)?.kind;
    return {
      ambiguous: false,
      targetId: target.id,
      targetName: target.reference,
      targetAliases:
        target.label && target.label !== target.reference ? [target.label] : undefined,
      missionKind,
    };
  }
  // No resolved row. The typed reference still binds the model's `entityName`;
  // a title-only deliverable has no preflight source yet, so the handler owns
  // the resolution there (and still refuses ambiguity).
  const refs = extractReferences(candidate.provenance.instruction);
  if (refs.length > 1) return { ambiguous: true };
  return refs.length === 1 ? { ambiguous: false, targetName: refs[0] } : { ambiguous: false };
}

// ── Event-watch target and condition binding (Delivery 5) ───────────────────

/** The four registers the domain-event vocabulary can watch. */
const WATCH_ENTITY_TYPES: ReadonlySet<RegisterId> = new Set<RegisterId>([
  'task',
  'rfi',
  'risk',
  'deliverable',
]);

function isWatchEntityType(register: RegisterId): register is DomainEntityType {
  return WATCH_ENTITY_TYPES.has(register);
}

/**
 * The event CONCEPT the user's own words name, if any.
 *
 * A concept is entity-independent: "completed", "created", a due-date change,
 * or a status change. The per-entity map below decides whether that concept is
 * SUPPORTED. A named concept the entity cannot emit is a REFUSAL, never a
 * silent widening to "any change" — "watch this risk until it is completed"
 * must not become "tell me on any risk status change".
 */
type WatchEventConcept = 'completed' | 'created' | 'due_date' | 'status';

const WATCH_EVENT_CONCEPTS: ReadonlyArray<{ concept: WatchEventConcept; pattern: RegExp }> = [
  {
    concept: 'completed',
    pattern: boundedAlternation('lokið|loki|klárað|klára|done|completed|complete|finished'),
  },
  {
    concept: 'created',
    pattern: boundedAlternation('búið til|búinn til|búin til|stofnað|stofnuð|created|new task|new rfi'),
  },
  {
    concept: 'due_date',
    pattern: /(?<!\p{L})(?:skiladegi|skiladagur|tímafresti|tímafrest|deadline|due date)(?!\p{L})/iu,
  },
  {
    concept: 'status',
    pattern:
      /(?<!\p{L})(?:status|stöðu|stöðu|svarað|svara|svarast|lokað|loka|closed|answered|answer|samþykkt|samþykktu|samþykkta|approved|afhent|afhenta|afhentu|delivered|í vinnslu|in progress|planned|áætluð|áætlað)(?!\p{L})/iu,
  },
];

/**
 * Which events a supported concept maps to for one entity type. A missing
 * entry means the entity cannot emit that concept — the request is refused.
 */
const WATCH_EVENT_MAP: Readonly<
  Record<DomainEntityType, Partial<Record<WatchEventConcept, readonly DomainEventType[]>>>
> = {
  task: {
    completed: ['task.completed'],
    created: ['task.created'],
    due_date: ['task.due_date_changed'],
    status: ['task.completed', 'task.updated'],
  },
  rfi: {
    created: ['rfi.created'],
    status: ['rfi.status_changed'],
  },
  risk: {
    created: ['risk.created'],
    status: ['risk.status_changed'],
  },
  deliverable: {
    status: ['deliverable.status_changed'],
  },
};

/** The sentence containing `index`; event words in ANOTHER sentence are a
 * different instruction and must not narrow this watch. */
function sentenceAround(text: string, index: number): string {
  const source = String(text ?? '');
  const at = Math.max(0, Math.min(index, source.length));
  const startMatch = /[.!?\n]/gu;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = startMatch.exec(source)) !== null) {
    if (m.index >= at) break;
    start = m.index + 1;
  }
  const endMatch = /[.!?\n]/gu;
  endMatch.lastIndex = at;
  const end = endMatch.exec(source);
  return source.slice(start, end ? end.index : source.length).trim();
}

/**
 * Bind a watch create to the ONE row and the supported event set the user's
 * own words establish.
 *
 * `entities` are the rows `entityPreflight` resolved BEFORE inference. A watch
 * REQUIRES exactly one of them: unlike a Mission (which may own an outcome
 * without naming a row), a watch is on a specific row, and an unbound watch
 * would let the model choose the target. Two matches, no match, or a row in
 * another project all yield NO grant (fail closed).
 */
function resolveWatchTargetBinding(params: {
  entities: readonly ResolvedEntity[];
  userMessage: string;
  sentence: string;
  projectBinding: string;
}): {
  targetId?: string;
  targetName?: string;
  targetAliases?: string[];
  eventTypes?: readonly DomainEventType[];
} {
  const { entities, userMessage, sentence, projectBinding } = params;
  const message = normaliseText(userMessage);
  // References are compared through the register's OWN normaliser, because the
  // preflight row carries `RFI-1` for a stored `RFI-001` (leading zeros are not
  // identity). A raw substring test against the row's normalised form therefore
  // missed every zero-padded reference: "Tell me when RFI-001 changes" resolved
  // the row but bound no watch, and the executor refused with NO_MATCHING_GRANT.
  const namedRefs = new Set(extractReferences(userMessage).map((ref) => normalizeRef(ref)));
  const named = entities.filter(
    (e) =>
      isWatchEntityType(e.register) &&
      (!e.projectId || e.projectId === projectBinding) &&
      ((!!e.reference &&
        (namedRefs.has(normalizeRef(e.reference)) ||
          message.includes(normaliseText(e.reference)))) ||
        (!!e.label && !!normaliseText(e.label) && message.includes(normaliseText(e.label))))
  );
  if (named.length !== 1) return {};
  const target = named[0];
  const entityType = target.register as DomainEntityType;

  // A named event concept narrows the supported set. A concept the entity
  // cannot emit refuses the grant rather than silently broadening it.
  const concepts = WATCH_EVENT_CONCEPTS.filter((c) => c.pattern.test(sentence)).map(
    (c) => c.concept
  );
  let eventTypes: DomainEventType[];
  if (concepts.length === 0) {
    // "When it changes" — every event this entity can emit is a faithful
    // reading, and the model may pick the specific one.
    eventTypes = domainEventsForEntity(entityType).map((e) => e.type);
  } else {
    const mapped = new Set<DomainEventType>();
    let unsupported = false;
    for (const concept of concepts) {
      const events = WATCH_EVENT_MAP[entityType][concept];
      if (!events || events.length === 0) {
        unsupported = true;
        break;
      }
      for (const event of events) mapped.add(event);
    }
    if (unsupported || mapped.size === 0) return {};
    eventTypes = [...mapped];
  }
  if (eventTypes.length === 0) return {};

  const aliases = [target.reference, target.label]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .filter((v, i, all) => all.indexOf(v) === i);
  return {
    targetId: target.id,
    targetName: target.reference,
    targetAliases: aliases.length > 0 ? aliases : undefined,
    eventTypes,
  };
}


/**
 * A COST ESTIMATE -> NOTEBOOK save (2026-11-07).
 *
 * `save_cost_estimate_to_notebook` was advertised and implemented but had no
 * grant family, so the ONE executor refused it with NO_MATCHING_GRANT. It is a
 * single-record write: the user names ONE stored estimate, and the tool files
 * that version into the project's cost notebook.
 *
 * The grant is bounded on every axis the app can settle before inference:
 *   • the request must be an explicit save-to-Notebook instruction, not a
 *     question about the estimate;
 *   • exactly ONE estimate must have been resolved from the user's own title;
 *   • it must belong to the project the turn is bound to;
 *   • the grant is single-use and bound to that exact id, so a sibling estimate
 *     or another project is refused.
 */
const COST_SAVE_VERB =
  /(?<!\p{L})(?:vista|vistaðu|vistar|geyma|geymdu|færa|færðu|skrá|skráðu|setja|settu)(?!\p{L})|\b(?:save|store|file|publish)\b/iu;
const COST_SAVE_DESTINATION = /(?:verkefnasafn|skjalasafn|notebook|knowledge\s*base)/iu;
const COST_ESTIMATE_NOUN = /kostnaðaráætl|cost\s*estimates?/iu;

function isCostEstimateSaveRequest(message: string): boolean {
  const text = String(message ?? '').trim();
  if (!text || /\?\s*$/u.test(text)) return false;
  if (classifyTurn(text).noWrite) return false;
  return COST_ESTIMATE_NOUN.test(text) && COST_SAVE_VERB.test(text) && COST_SAVE_DESTINATION.test(text);
}

function costEstimateSaveGrants(input: ChatAuthorityResolutionInput): ResolvedWriteGrant[] {
  const message = String(input.userMessage ?? '');
  if (!isCostEstimateSaveRequest(message)) return [];
  const binding = input.establishedProjectContext?.projectId;
  if (!binding) return [];

  const matches = (input.entityResolution ?? []).filter((e) => e.register === 'costEstimate');
  if (matches.length !== 1) return [];
  const entity = matches[0];
  if (entity.projectId && entity.projectId !== binding) return [];

  const aliases = [entity.reference, entity.label]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .filter((v, i, all) => all.indexOf(v) === i);
  const text = message.trim();

  return [
    {
      operation: 'create',
      family: 'save_cost_estimate_to_notebook',
      register: 'costEstimate',
      exactTargetId: entity.id,
      targetName: entity.label,
      ...(aliases.length > 0 ? { targetAliases: Object.freeze(aliases) } : {}),
      cardinality: 'single',
      clauseProvenance: { clause: text, instruction: text, start: 0, end: text.length },
    },
  ];
}

/**
 * A PDF ANNOTATION (2026-11-10).
 *
 * `annotate_pdf` produces a NEW annotated copy of an existing project PDF. Like
 * `create_document`, it is a file-producing write with no existing row to bind:
 * the app settles the PROJECT and the FILE WORKER from the user's own words,
 * the Rust resolver proves the source document belongs to that project, and the
 * handler refuses a missing page or placement. The grant is CREATE-ONLY and
 * single-use, so one request authorises one annotation and nothing else.
 *
 * Deliberately narrow: an annotation verb AND a file noun. A question about a
 * drawing, or a request that forbids changes, issues nothing.
 */
function fileToolGrants(input: ChatAuthorityResolutionInput): ResolvedWriteGrant[] {
  const message = String(input.userMessage ?? '');
  const requests = detectFileToolRequests(message, classifyTurn(message));
  if (requests.length === 0) return [];
  if (!input.establishedProjectContext?.projectId) return [];
  const text = message.trim();
  const grants: ResolvedWriteGrant[] = [];
  for (const request of requests) {
    if (request.operation === 'read') continue;
    if (grants.some((grant) => grant.family === request.tool)) continue;
    grants.push({
      operation: request.operation,
      // The grant family must be the tool's DERIVED group key, exactly as
      // `mutationFamilyOf` reads it: `create_docx` → `docx`, `create_xlsx` →
      // `xlsx`, `create_pdf` → `pdf`. Using the tool name here matched
      // `annotate_pdf`/`edit_image` (whose group key IS the name) but refused
      // every `create_*` file tool with NO_MATCHING_GRANT — measured live.
      family: toolGroupKey(request.tool),
      register: 'notebook',
      cardinality: 'single',
      clauseProvenance: {
        clause: request.reason,
        instruction: text,
        start: 0,
        end: text.length,
      },
    });
  }
  return grants;
}

/**
 * Resolve the user's explicit instructions into enforceable grants.
 *
 * Returns `[]` when nothing can be safely authorised — there is NO permissive
 * fallback. Each returned grant corresponds to exactly ONE user-authorized
 * operation in exactly ONE instruction clause.
 */
export function resolveChatMutationAuthority(
  input: ChatAuthorityResolutionInput
): ResolvedWriteGrant[] {
  const candidates = input.writeBasisCandidates ?? [];
  const entities = input.entityResolution ?? [];
  const projectBinding = input.establishedProjectContext?.projectId;
  const grants: ResolvedWriteGrant[] = [];
  const userMessage = input.userMessage ?? '';
  // A PROPOSAL turn (including "prepare a task plan") authorises ZERO canonical
  // writes. The proposal tool is a read that records conversation-scoped
  // continuity; the rows exist only after the user approves the concrete plan in
  // a later turn. The capability router already hands such a turn a
  // `proposalOnly` envelope, and this is the authority half of the same rule:
  // "create a task plan" must never leave a create_task grant the model could
  // spend on one guessed row.
  if (classifyTurn(userMessage).proposal) return grants;
  // A reminder command owns its clause, so the whole-message auxiliary
  // detectors (minutes create/edit, readiness) must not read a reminder's
  // SUBJECT as a present-tense instruction. "Remind me to write the meeting
  // minutes" is one reminder; "Write the meeting minutes and remind me to check
  // them" is a minutes write plus a reminder, and only the non-reminder clause
  // may authorise the former.
  const auxiliaryInput: ChatAuthorityResolutionInput = isReminderCommand(userMessage)
    ? {
        ...input,
        userMessage: analyzeWriteBasisClauses(userMessage)
          .filter((clause) => !isReminderCommand(clause.clause))
          .map((clause) => clause.clause)
          .join('. '),
      }
    : input;

  // D1 — the ONE clause whose requested operation targets calendar
  // synchronisation, resolved BEFORE the grant loop so the same clause cannot
  // also authorise a single `create_event` (see below).
  const syncCandidate = candidates.find(isCalendarSyncCandidate);

  for (const candidate of candidates) {
    // An unsettled family is NOT authorization. `mutationOperationOf`'s update
    // default is never used as a substitute for a settled operation.
    if (candidate.actionFamily === 'unknown') continue;
    const operation = candidate.actionFamily as MutationOperation;
    const clauseProvenance: GrantClauseProvenance = {
      clause: candidate.provenance.clause,
      instruction: candidate.provenance.instruction,
      start: candidate.provenance.start,
      end: candidate.provenance.end,
    };
    const register = candidate.register;
    if (!register) {
      // The user named a TASK by its quoted title and typed no register noun.
      // The app — not the model — settles both the row and the register from
      // the single task `entityPreflight` resolved, and only where the user's
      // own words settle the change. An update is the only operation this
      // derivation covers; create needs no row, and delete has its own
      // title-only source and approval path.
      if (operation === 'update') {
        const derived = taskUpdateGrantFromResolvedTitle({
          candidate,
          entities,
          userMessage: input.userMessage,
          projectBinding,
          clauseProvenance,
        });
        // One row, one grant: a second clause that happens to mention the same
        // task must not produce a second one-shot authorisation for it.
        if (derived && !grants.some((g) => g.exactTargetId === derived.exactTargetId)) {
          grants.push(derived);
        }
      }
      continue;
    }
    // A MINUTES request's own object is the minutes record. Its incidental
    // "meeting" noun ("… fyrir fundinn", "… for the project meeting") is subject
    // matter, not a request to change the calendar — so the clause resolver's
    // `firstOf` picking `calendar` must not authorise a CALENDAR write as a side
    // effect. Only an explicit calendar noun or a booking verb keeps it.
    if (
      register === 'calendar' &&
      isMeetingMinutesRequest(candidate.provenance.instruction) &&
      !EXPLICIT_CALENDAR.test(candidate.provenance.instruction)
    ) {
      continue;
    }
    const spec = REGISTER_GRANTS[register];
    if (!spec) continue;
    if (!spec.operations.has(operation)) continue;

    // ONE instruction, ONE calendar operation. When the clause's principal
    // requested object IS calendar synchronisation, the same words do not also
    // authorise creating a single event: "Bættu við fundi í Dagatal sem vantar."
    // is settled as the sync, never as sync + `create_event` (D1 case F).
    if (syncCandidate === candidate && register === 'calendar' && operation === 'create') continue;

    // An EXISTING reference can never be CREATED. `skrá` is an unsettled
    // create/update verb ("Skráðu AF-102 sem afhenta"), and a create grant needs
    // no target at all — which is the v3.50.0 duplicate-row shape. When the
    // clause names exactly one reference the app has ALREADY resolved in this
    // register, fail closed rather than offer `create_*`.
    if (operation === 'create') {
      const refs = extractReferences(candidate.provenance.instruction);
      if (refs.length === 1) {
        const existing = entities.find(
          (e) =>
            e.register === register &&
            !!e.reference &&
            normalizeRef(e.reference) === normalizeRef(refs[0])
        );
        if (existing) continue;
      }
    }

    if (operation === 'create') {
      // A create needs no existing row. Content is the model's ordinary tool
      // arguments; operation, register, project and cardinality are fixed here.
      if (register === 'project') {
        // A PROJECT creation is its own request — the project noun must be the
        // OBJECT of the create verb, never a destination ("fyrir verkefnið") or
        // a part of one ("the project structure"). Without this a document
        // request that merely mentions the project would authorise a new project
        // row. One grant per turn, whichever clause names the creation.
        if (!isProjectCreateRequest(candidate.provenance.instruction)) continue;
        if (
          grants.some(
            (g) => g.register === 'project' && g.operation === 'create'
          )
        ) {
          continue;
        }
      }
      const grant: ResolvedWriteGrant = {
        operation,
        family: spec.family,
        register,
        cardinality: 'single',
        clauseProvenance,
      };
      if (register === 'task') {
        // A MULTI-TASK batch is ONE bounded decision (2026-11-06). The cap comes
        // from the user's OWN concrete items — a numbered/bulleted list, or
        // quoted titles accompanied by a multi-task cue. A count word alone is
        // not an authorisation to invent rows; that request is a PLAN, and the
        // model must propose items the user approves.
        //
        // On a batch turn the SINGLE `create_task` grant is deliberately NOT
        // issued: one row plus a "done" claim is the failure this replaces.
        // `create_tasks` validates every item and the native transaction writes
        // them together.
        const batchRequest = parseTaskBatchRequest(input.userMessage);
        if (batchRequest.isBatch) {
          if (grants.some((g) => g.cardinality === 'batch' && g.register === 'task')) continue;
          grants.push({
            operation,
            family: spec.family,
            register,
            cardinality: 'batch',
            batch: { tool: 'create_tasks', maxItems: batchRequest.maxItems },
            clauseProvenance,
          });
          continue;
        }
      }
      if (register === 'mission') {
        // Delivery 6 — the Mission create grant is the ONE missing piece of the
        // chat-authority contract. It is bounded on every axis the application
        // can establish before inference:
        //   • the clause must actually be a MISSION COMMAND (the register
        //     pattern alone is not a request);
        //   • a project must be established — a Mission is project management,
        //     and the model may not choose the project;
        //   • the target, when the app can resolve or read one, is bound so the
        //     model cannot retarget the mission at a different row;
        //   • the Mission kind follows the target's register (RFI → resolution,
        //     deliverable → issuance), so a model-supplied sibling kind is
        //     refused by the field/value constraint;
        //   • `cardinality: 'single'` means ONE creation per turn, and
        //     `CREATE_ONLY` means the grant can never authorise anything else.
        // Execution is NOT part of this grant: creating a Mission arms a
        // read-only evaluator, never a worker, Playbook or tool call.
        if (!isMissionCommand(candidate.provenance.instruction)) continue;
        if (!projectBinding) continue;
        const binding = resolveMissionTargetBinding({
          candidate,
          entities,
          projectBinding,
        });
        // Two rows or two references named in one clause is ambiguity — the
        // app cannot tell which outcome the user owns, so it grants nothing.
        if (binding.ambiguous) continue;
        if (binding.targetId) grant.exactTargetId = binding.targetId;
        if (binding.targetName) grant.targetName = binding.targetName;
        if (binding.targetAliases) grant.targetAliases = binding.targetAliases;
        if (binding.missionKind) {
          grant.allowedValues = new Map<string, readonly string[]>([
            ['missionType', [binding.missionKind]],
          ]);
        }
      }
      if (register === 'watch') {
        // Delivery 5 — an EVENT WATCH. Bounded on every axis the app can
        // establish before inference:
        //   • the clause must actually be a WATCH COMMAND (the register pattern
        //     alone is not a request);
        //   • a project must be established — a watch is project management,
        //     and the model may not choose the project;
        //   • exactly ONE app-resolved row must be the target (no row, two rows
        //     or a row in another project is a refusal, never a guess);
        //   • the EVENT the user's words name must be one the entity can emit;
        //     a named concept the entity cannot emit is refused rather than
        //     broadened to "any change";
        //   • `action` is bound to `notify` — the user asked to be told, and
        //     `run_skill` is a different consequence. Omitted action means the
        //     handler's own notify default and is accepted by the gate.
        // Creating a watch does NOT start a worker, task, Playbook or model
        // call; it persists ONE event-triggered commitment the existing runner
        // evaluates.
        const watchMessage = candidate.provenance.instruction || input.userMessage;
        if (!isWatchCommand(watchMessage) && !isWatchCommand(input.userMessage)) continue;
        if (!projectBinding) continue;
        const sentence = sentenceAround(input.userMessage, candidate.provenance.start ?? 0);
        const binding = resolveWatchTargetBinding({
          entities,
          userMessage: input.userMessage,
          sentence: sentence || candidate.provenance.instruction,
          projectBinding,
        });
        if (!binding.targetId || !binding.eventTypes?.length) continue;
        grant.exactTargetId = binding.targetId;
        grant.targetName = binding.targetName;
        if (binding.targetAliases) grant.targetAliases = binding.targetAliases;
        grant.allowedFields = Object.freeze(['title', 'eventType', 'action']);
        grant.allowedValues = new Map<string, readonly string[]>([
          ['eventType', binding.eventTypes],
        ]);
      }
      grants.push(grant);
      continue;
    }

    // ── N-01: the project CONTAINER ────────────────────────────────────────
    //
    // `update_project` / `update_project_profile` address the project row itself
    // and have no register entity for `entityPreflight` to resolve, so the
    // generic update branch below (which requires exactly one resolved row and
    // a settled status value) could never issue a grant. They were advertised,
    // implemented and lifecycle-gated yet unreachable from chat — and a frozen
    // project's refusal named request authority instead of the lifecycle state.
    //
    // The authority is the app-established project binding (the project the
    // user opened or named), never a project id the model supplied; the runtime
    // `PROJECT_MISMATCH` container check and the handler both re-verify it. The
    // grant is UPDATE-only: create has its own path and delete stays
    // human-gated.
    if (register === 'project' && operation === 'update') {
      if (!projectBinding) continue;
      grants.push({
        operation,
        family: spec.family,
        register,
        cardinality: 'single',
        clauseProvenance,
      });
      continue;
    }

    // update / delete — bind exactly ONE existing row, resolved before inference.
    const matches = entities.filter((e) => entityMatchesCandidate(e, candidate, input.userMessage));
    if (matches.length !== 1) continue; // unresolved or ambiguous → no grant
    const entity = matches[0];
    if (projectBinding && entity.projectId && entity.projectId !== projectBinding) continue;

    const grant: ResolvedWriteGrant = {
      operation,
      family: spec.family,
      register,
      exactTargetId: entity.id,
      cardinality: 'single',
      clauseProvenance,
    };
    // The app resolved this row, so it knows its reference AND its label. Bind
    // both as accepted aliases: a call may address the row the way a PM does
    // ("RFI-777", "AF-102", the subject) rather than by UUID, while any OTHER
    // name or id still fails `grantMatches`. These are APP-resolved values, not
    // model output — the model cannot introduce an alias.
    const aliases = [entity.reference, entity.label]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .filter((v, i, all) => all.indexOf(v) === i);
    if (aliases.length > 0) grant.targetAliases = Object.freeze(aliases);
    if (operation === 'update') {
      // PART E (2b-2) — an UPDATE grant is issued only for a change the user's
      // own words SETTLE. A general "Uppfærðu RFI-002." resolves the row but
      // identifies no change, so it yields NO grant — issuing one would hand the
      // model an unrestricted update on a row the user merely named. The
      // permitted FIELD set is bound alongside the value, so the runtime gate can
      // refuse any sibling field the model tries to add.
      //
      // Stage B (2026-11-09) — the SETTLED change is no longer status-only. A
      // clause that states a due/response date, an owner or a priority settles
      // that ordinary, reversible field and earns the same bounded grant, so the
      // operator is not asked to authorise the same explicit instruction twice.
      // A field requested but not unambiguously readable yields NO grant.
      const widened = writableFieldSpan(
        input.userMessage,
        candidate.provenance.start,
        candidate.provenance.end
      );
      const status = statusConstraint(register, candidate);
      const direct = settledNonStatusUpdateFields({ register, instruction: widened });
      if (direct?.unreadable) continue;
      const constraint = mergeUpdateConstraints(status, direct?.fields);
      if (!constraint) continue;
      grant.allowedFields = Object.freeze([...constraint.keys()]);
      grant.allowedValues = constraint;
    }
    grants.push(grant);
  }

  // ── Filling in MISSING Outlook meetings (`sync_calendar`) ──────────────────
  //
  // `sync_calendar` is its OWN group key: `toolGroupKey` strips no `sync_`
  // prefix, so the calendar register's `event` create grant can never match it.
  // Without this grant the chat route could not execute — or even PREVIEW — the
  // deterministic Outlook sync it advertises, and the ONLY thing standing in
  // front of the multi-project write was the lifecycle gate evaluating the
  // optional route project. The application can settle one thing from the
  // user's own words with certainty: the request targets a CALENDAR operation
  // that asks for what is MISSING (or explicitly names Outlook / a sync).
  //
  // The grant is ONE create on the `sync_calendar` family. It authorises one
  // sync operation and nothing else; the handler still requires exactly ONE
  // writable destination project, revalidates that project before every write,
  // and the human approval binds the reviewed occurrences.
  // Two separate traps make the register an unreliable selector here:
  //
  //   • the Icelandic imperative "bættu … í Dagatal" is classified `unknown`
  //     by the generic action-family extractor (dative object, no CRUD synonym),
  //     though the OPERATION is certain — a sync only ever CREATES;
  //   • the request nearly always names its DESTINATION too ("… fyrir
  //     Menningarhús"), and the clause resolver's `firstOf` then reports
  //     `project`, not `calendar` — the same incidental-noun shape the meeting
  //     minutes resolver documents.
  //
  // What the application CAN settle is the user's OWN instruction: it names a
  // calendar as the OBJECT of the requested operation, asks for what is missing
  // from it, and carries an explicit add/sync verb. The clause's raw text is
  // deliberately NOT used — it includes quoted spans, so `Bættu við verkþætti
  // ("Bættu fundunum sem vantar í Dagatal")` would authorise a calendar sync the
  // user only quoted. A delete or update request is likewise not a sync: "Eyða
  // fundi sem vantar í Dagatal" must not create one. Questions and no-write
  // requests earn nothing.
  //
  // D1 (independent acceptance): the calendar nouns ALONE are not enough. A
  // task/note/risk instruction routinely mentions meetings and a calendar as
  // CONTEXT — "Bættu við verkþætti fyrir fundina sem vantar í Dagatal", "Add a
  // task for the meetings missing from the calendar" — and the original detector
  // granted `sync_calendar` alongside the task create. The principal requested
  // object is now resolved from the instruction itself (see
  // `calendarIsRequestedObject`): the calendar must be the object of the write,
  // or the only preceding object noun must be a project named as the DESTINATION.
  if (syncCandidate) {
    grants.push({
      operation: 'create',
      family: 'sync_calendar',
      register: 'calendar',
      cardinality: 'single',
      clauseProvenance: {
        clause: syncCandidate.provenance.clause,
        instruction: syncCandidate.provenance.instruction,
        start: syncCandidate.provenance.start,
        end: syncCandidate.provenance.end,
      },
    });
  }

  // ── Creating or attaching a meeting's minutes (fundargerð) ─────────────────
  //
  // Meeting minutes are a register of their own (`meeting` → group key
  // `meeting_minute`), but a request to create or attach them almost always
  // names the MEETING too ("… fyrir fundinn", "… for the project meeting"). The
  // clause resolver's `firstOf(intent.registers)` then picks `calendar` (the
  // generic meeting word) — or `project` — so the ONE operation the user asked
  // for, a minutes record, earned no grant, while a CALENDAR grant the user never
  // asked for was issued as a side effect (dropped above). The intent is
  // unambiguous to the APPLICATION (a minutes noun plus a create/attach verb), so
  // it earns ONE narrow grant here.
  //
  // Family `meeting_minute` + operation `create` can be matched ONLY by
  // `create_meeting_minutes` (a new record) and `attach_meeting_minutes` (a
  // document filed against a meeting); no calendar, project or register write can
  // match it. The user is not asked which page to use — they described an
  // outcome. Skipped when the clause resolver already issued a meeting grant, so
  // one request is never authorised twice.
  if (!grants.some((g) => g.family === 'meeting_minute')) {
    grants.push(...meetingMinutesGrants(auxiliaryInput.userMessage ?? ''));
  }

  // 3.79.30 (Phase 1) — EDITING an existing minutes record, and RECORDING a
  // coordination readiness self-report. Both are content writes the app cannot
  // derive field-by-field from the sentence (unlike "lokaðu RFI-004"), so the
  // deterministic part is what the app CAN settle: the user explicitly asked to
  // change exactly one identified object. The grant is bound to that object, to
  // the single-cardinality rule, and to the tool's own field set; every write
  // still passes lifecycle, the envelope, stale-revision revalidation and
  // read-back.
  if (!grants.some((g) => g.family === 'meeting_minute' && g.operation === 'update')) {
    grants.push(...meetingMinutesEditGrants(auxiliaryInput));
  }
  if (!grants.some((g) => g.family === 'upsert_coordination_readiness')) {
    grants.push(...coordinationReadinessGrants(auxiliaryInput));
  }
  // A cost estimate -> Notebook save. This is a single-record write whose
  // target the app resolves by title before inference; without it the
  // advertised tool could never be reached from chat.
  if (!grants.some((g) => g.family === 'save_cost_estimate_to_notebook')) {
    grants.push(...costEstimateSaveGrants(auxiliaryInput));
  }
  // 2026-11-10 — every professional file operation is a file-producing write.
  // The user asks for it in their own words ("merktu teikninguna …", "gerðu mér
  // Word-skýrslu", "búðu til Excel-áætlun"). ONE grant per requested tool, so a
  // compound request (Word + PDF + Excel) authorises exactly those three and
  // nothing else. The handler still proves the project, every source document
  // and every output.
  const fileGrants = fileToolGrants(auxiliaryInput);
  for (const grant of fileGrants) {
    if (!grants.some((g) => g.family === grant.family)) grants.push(grant);
  }
  // A REAL FILE request is not a work-product request. When the operator's own
  // words name a concrete format and a file verb, the artifact grants that the
  // incidental noun ("skýrsla", "report") produced must not compete with the
  // file tool: live 2026-11-10 created a weekly_report artifact instead of the
  // requested Word document, and the artifact grant is what let it.
  if (fileGrants.length > 0) {
    for (let i = grants.length - 1; i >= 0; i -= 1) {
      if (grants[i].register === 'artifact' || grants[i].family === 'artifact') {
        grants.splice(i, 1);
      }
    }
  }

  return grants;
}

// ── Meeting-minutes EDIT authority (3.79.30) ─────────────────────────────────

/** A corrective/edit verb a minutes request uses. */
const MINUTES_EDIT_VERB =
  /(?<!\p{L})(?:leiðrétt|breytt|uppfær|laga|fær)\p{L}*(?!\p{L})|\b(?:correct|fix|amend|edit|update|change)\b/iu;

/**
 * The fields `update_meeting_minutes` writes. The grant restricts the call to
 * exactly these, so an authorised minutes edit cannot smuggle a sibling field
 * (a project move, a status, anything) through the same grant.
 */
const MINUTES_EDIT_FIELDS: readonly string[] = Object.freeze([
  'title', 'summary', 'meetingTitle', 'meetingNo', 'date', 'location', 'timeStart',
  'timeEnd', 'copiesTo', 'nextMeeting', 'minutedBy', 'meetingEnded', 'projectNo',
  'projectName', 'package', 'nr', 'items', 'addItems', 'baseUpdatedAt',
  'confirmSubstantial',
  // lookup aliases the handler reads but never writes
  'meetingDate',
]);

/**
 * Is this message a request to CORRECT an existing minutes record?
 *
 * A question is not an instruction, and a no-write request is a prohibition —
 * both earn nothing. The create/attach detector is deliberately not reused: it
 * matches only verbs that bring minutes INTO existence.
 */
export function isMeetingMinutesEditRequest(message: string): boolean {
  const text = String(message ?? '').trim();
  if (!text) return false;
  if (text.endsWith('?')) return false;
  if (isNoWriteRequest(text)) return false;
  if (!MINUTES_NOUN.test(text)) return false;
  return MINUTES_EDIT_VERB.test(text);
}

function meetingMinutesEditGrants(input: ChatAuthorityResolutionInput): ResolvedWriteGrant[] {
  if (!isMeetingMinutesEditRequest(input.userMessage ?? '')) return [];
  // Exactly ONE minutes record, resolved by the app BEFORE inference.
  const matches = (input.entityResolution ?? []).filter((e) => e.register === 'meeting');
  if (matches.length !== 1) return [];
  const entity = matches[0];
  const binding = input.establishedProjectContext?.projectId;
  if (binding && entity.projectId && entity.projectId !== binding) return [];
  const text = String(input.userMessage ?? '').trim();
  return [
    {
      operation: 'update',
      family: 'meeting_minute',
      register: 'meeting',
      exactTargetId: entity.id,
      // The app resolved the row by its TITLE, and the call may address it the
      // same way (`targetName`) rather than by id. Bind that name too, so a
      // name-addressed call is the authorised change — while any OTHER name or
      // id still fails `grantMatches`.
      targetName: entity.label,
      cardinality: 'single',
      allowedFields: MINUTES_EDIT_FIELDS,
      clauseProvenance: { clause: text, instruction: text, start: 0, end: text.length },
    },
  ];
}

// ── Coordination readiness authority (3.79.30) ───────────────────────────────

/** A noun that names the readiness self-report itself. */
const READINESS_NOUN =
  /readiness|(?<!\p{L})viðbúnað\p{L}*|(?<!\p{L})samræmingarstað\p{L}*|(?<!\p{L})áætlunarstað\p{L}*/iu;
/** A verb that records or changes one. */
const READINESS_WRITE_VERB =
  /(?<!\p{L})(?:skrá|fær|uppfær|set|breyt|lækk|hækk|leiðrétt|merkt)\p{L}*(?!\p{L})|\b(?:record|log|update|set|change|correct|mark)\b/iu;

/** The fields `upsert_coordination_readiness` writes. */
const READINESS_FIELDS: readonly string[] = Object.freeze([
  'disciplineLabel',
  'milestoneId',
  'percent',
  'status',
  'blockers',
  'recordedDate',
  'baseUpdatedAt',
]);

/**
 * Is this message a request to record a readiness self-report? Requires a
 * TRUSTED project: readiness is per-project data, and without a binding the
 * handler's own resolution could fall back to whatever page is open.
 */
export function isCoordinationReadinessRequest(message: string): boolean {
  const text = String(message ?? '').trim();
  if (!text) return false;
  if (text.endsWith('?')) return false;
  if (isNoWriteRequest(text)) return false;
  return READINESS_NOUN.test(text) && READINESS_WRITE_VERB.test(text);
}

function coordinationReadinessGrants(input: ChatAuthorityResolutionInput): ResolvedWriteGrant[] {
  const binding = input.establishedProjectContext?.projectId;
  if (!binding) return [];
  if (!isCoordinationReadinessRequest(input.userMessage ?? '')) return [];
  const text = String(input.userMessage ?? '').trim();
  return [
    {
      operation: 'update',
      // The exact tool name: `upsert_coordination_readiness` derives no register
      // family, and an exact-name grant can be matched by nothing else.
      family: 'upsert_coordination_readiness',
      register: 'coordination',
      cardinality: 'single',
      allowedFields: READINESS_FIELDS,
      clauseProvenance: { clause: text, instruction: text, start: 0, end: text.length },
    },
  ];
}

/** An attach verb — files a document against a meeting ("hengdu", "attach"). */
const MEETING_ATTACH_VERB =
  // `tengdu`/`tengja` ("connect") is the owner's ordinary verb for linking a
  // Notebook document to a meeting. Without it, "Tengdu hana við réttan fund …"
  // earned NO meeting-minutes grant at all, so the ONE executor refused the
  // attach even after the capability route was corrected.
  /(?<!\p{L})(?:við)?heng(?:du|ja)(?!\p{L})|(?<!\p{L})teng(?:du|ja|ið)(?!\p{L})|\battach\b/iu;
/** A meeting OR a minutes noun — what an attach verb may file against. */
const MEETING_OR_MINUTES_NOUN =
  /fundargerð\p{L}*|(?<!\p{L})fund(?:ar|i|inn|um|ir|ur|s)(?!\p{L})|\bmeetings?\b|\bminutes?\b/iu;
/**
 * A noun that names the MINUTES record itself. The bare English `minutes` is
 * excluded when preceded by a number ("… in 30 minutes") — a duration is not a
 * minutes request — which is what keeps "Schedule a meeting in 30 minutes" from
 * reading as one.
 */
const MINUTES_NOUN =
  /fundargerð\p{L}*|\bmeeting\s+minutes?\b|\bminutes\s+of\s+the\s+meeting\b|(?<!\d\s{0,2})\bminutes\b/iu;
/**
 * A verb that brings minutes into existence or files them against a meeting.
 * Deliberately a create/attach family, NOT the broad write vocabulary: the
 * generic `schedule`/`update` verbs must not turn a scheduling request into a
 * minutes grant.
 */
const MINUTES_WRITE_VERB =
  /(?<!\p{L})(?:skrif\p{L}*|búðu\s+til|búa\s+til|skrá\p{L}*|bæt\p{L}*(?:\s+\p{L}+){0,3}?\s+við|settu\s+saman|útbú\p{L}*|vista\p{L}*|taktu\s+saman|(?:við)?heng\p{L}*)(?!\p{L})|\b(?:create|write|writes|writing|draft|drafts|drafting|make|makes|add|adds|record|records|log|logs|prepare|compose|attach|attaches)\b/iu;
/** An explicit calendar noun or booking verb — the ONE thing that makes a calendar write legitimate. */
const EXPLICIT_CALENDAR =
  /dagatal|\bcalendar\b|(?<!\p{L})viðburð\p{L}*|\bevents?\b|(?<!\p{L})bók(?:a|uðu|ið|ar|un)(?!\p{L})/iu;

/**
 * The marker that separates "create one event" from "fill in the MISSING
 * Outlook meetings" (`sync_calendar`). Icelandic declines/compounds, so the
 * stems are loose on purpose; `\b` is deliberately NOT used after a letter
 * (it is ASCII-only and never fires after á/ö/ð).
 */
const CALENDAR_SYNC_MARKER =
  /(?<!\p{L})(?:outlook|samstill\p{L}*|samstilla\p{L}*|sync\p{L}*|vantar|vanti|vantaði|missing)(?!\p{L})/iu;

/**
 * The ADD/SYNC imperative that makes a missing-meetings sentence a request to
 * fill the calendar in. Required on its own, so a delete ("Eyða fundi sem
 * vantar…") or update ("Uppfærðu fundinn sem vantar…") never becomes a create.
 */
const CALENDAR_SYNC_VERB =
  /(?<!\p{L})(?:bæt(?:a|tu|ir|i|ið|um|ist)|set(?:ja|tu)|samstill\p{L}*|samstilla\p{L}*|sync\p{L}*)(?!\p{L})|\b(?:add|insert|import|sync)\b/iu;

/**
 * The registers whose noun can be the OBJECT of a requested write. Deliberately
 * not every register: `openLoop` ("vantar"), `autonomous` and `atlasActivity`
 * are informational/policy surfaces, and their words ("vantar" = missing) are
 * exactly the incidental vocabulary a sync sentence carries. Reading them as an
 * object register would make every legitimate sync look like it had another
 * object.
 */
const SYNC_OBJECT_REGISTERS: ReadonlySet<RegisterId> = new Set<RegisterId>([
  'project',
  'task',
  'calendar',
  'note',
  'rfi',
  'risk',
  'changeOrder',
  'submittal',
  'transmittal',
  'procurement',
  'coordination',
  'contact',
  'deliverable',
  'meeting',
  'email',
  'finance',
  'costEstimate',
  'notebook',
  'photo',
  'schedule',
  'folder',
  'artifact',
  'memory',
  'reminder',
  'link',
]);

interface FirstObjectRegister {
  register: RegisterId;
  index: number;
}

/**
 * The EARLIEST register noun (of a write-object register) in one instruction.
 *
 * Positional, not `intent.registers` order: that set is enumerated in REGISTERS
 * order and `firstOf` therefore prefers `project`/`task`/`calendar` regardless of
 * where they sit in the sentence. For "Bættu við verkþætti fyrir fundina sem
 * vantar í Dagatal" the request's object is the tasks, while the calendar is the
 * destination of a relative clause; reading the register SET cannot tell those
 * apart, but their positions can.
 *
 * Uses the canonical vocabulary in `REGISTERS`; it introduces no new nouns.
 */
function firstWriteObjectRegister(text: string): FirstObjectRegister | null {
  let best: FirstObjectRegister | null = null;
  for (const spec of REGISTERS) {
    if (!SYNC_OBJECT_REGISTERS.has(spec.id)) continue;
    for (const pattern of spec.patterns) {
      const re = pattern.global
        ? new RegExp(pattern.source, pattern.flags.replace(/g/g, ''))
        : pattern;
      const match = re.exec(text);
      if (!match) continue;
      const index = match.index ?? 0;
      if (!best || index < best.index) best = { register: spec.id, index };
    }
  }
  return best;
}

/**
 * Is this project noun the DESTINATION of the instruction ("fyrir verkefni X",
 * "for project X") rather than the object of the write? Only the destination
 * form keeps a calendar sync legitimate when the project is named first.
 */
const PROJECT_DESTINATION_LEAD =
  /(?<!\p{L})(?:fyrir|í|inn\s+í|in|into|for|to|á)\s+(?:\p{L}+\s+){0,2}?$/iu;

function projectIsDestination(text: string, index: number): boolean {
  return PROJECT_DESTINATION_LEAD.test(text.slice(Math.max(0, index - 40), index));
}

/**
 * Does this clause ask for a NEW project, or merely mention a project?
 *
 * The project noun must be the OBJECT of a create verb, not:
  *   • a DESTINATION — "fyrir verkefnið", "for the project";
  *   • a PART of one — "the project structure / plan / report / tasks";
  *   • a DEFINITE reference to the existing project — "the project".
 *
 * This is what keeps "Búðu til vikuskýrslu fyrir verkefnið" and "Create a status
 * report for the project" from authorising `create_project`, while allowing the
 * owner's real request ("create a new engineering project called North Harbor
 * Development …"). Pure recognition, no resolution.
 */
const PROJECT_CREATE_VERB =
  /(?<!\p{L})(?:create|make|start|add|set\s*up|launch|found|establish|b\u00faa\s+til|b\u00fa\u00f0u\s+til|stofna|stofna\u00f0u|hefja|hef\u00f0u)(?!\p{L})/iu;
const PROJECT_NOUN = /(?<!\p{L})(?:projects?|verkefni|verkefnis|verkefnum)(?!\p{L})/giu;
/**
 * Anything between the create verb and the project noun that makes the noun a
 * DESTINATION or SOURCE of the object rather than the object itself: "create a
 * report FOR the project", "a summary OF project X", "a plan BASED ON project
 * X", "samantekt UM verkefni X". A preposition here settles it.
 */
const PROJECT_OBJECT_BREAK =
  /(?<!\p{L})(?:for|from|of|about|on|in|into|to|with|using|based|regarding|concerning|per|by|at|til|fyrir|fr\u00e1|\u00far|um|me\u00f0|\u00e1|\u00ed|af|vi\u00f0|samkv\u00e6mt|skv|innan|utan|hj\u00e1)(?!\p{L})/iu;
/**
 * What may FOLLOW the project noun for it to remain the object: the end of the
 * clause, an explicit naming cue, a quoted name, or a comma apposition.
 *
 * A bare noun phrase ("project status report", "project plan", "project
 * structure") is a PART of the project, not a project. The previous allow-list
 * of part nouns caught the examples it was written for and missed every other
 * compound ("project status report" authorised `create_project`).
 */
const PROJECT_OBJECT_END =
  // A TOPIC qualifier after the noun still leaves the project as the object:
  // "stofna\u00f0u verkefni um yfirfer\u00f0 brunah\u00f3lfunar" / "create a project
  // about fire compartment review". The earlier rule rejected every trailing
  // preposition, so the owner's own example earned no create grant. A DESTINATION
  // or PART before the noun ("sk\u00fdrlsu fyrir verkefni\u00f0", "project plan") is
  // still caught by PROJECT_OBJECT_BREAK / this end check, because the noun is
  // not the first thing the create verb introduces.
  /^\s*(?:[.!?\u2026]?\s*$|[,;:]\s*|["'\u201c\u201d\u00ab\u00bb]|(?:called|named|heitir|nefnist)\b|(?:sem\s+heitir)\b|(?:sem\s+nefnist)\b|(?:a\u00f0\s+nafni)\b|(?:with\s+(?:the\s+)?name)\b|(?:me\u00f0\s+nafninu)\b|(?:nafni\u00f0)\b|(?:um|about|regarding|concerning|for|fyrir|vegna)\s+\S)/iu;
/** "the project" / "þetta verkefni" normally refers to an existing row. */
const DEFINITE_PROJECT_LEAD = /(?:^|[\s,;:])(?:the|\u00feetta|\u00feessi)\s+$/iu;

/** The LAST create verb before `end`, so the nearest verb governs the noun. */
function lastCreateVerbBefore(
  source: string,
  end: number
): { index: number; length: number } | null {
  const re = new RegExp(PROJECT_CREATE_VERB.source, 'giu');
  const before = source.slice(0, end);
  let match: RegExpExecArray | null;
  let last: { index: number; length: number } | null = null;
  while ((match = re.exec(before)) !== null) {
    last = { index: match.index, length: match[0].length };
    if (match.index === re.lastIndex) re.lastIndex += 1;
  }
  return last;
}

export function isProjectCreateRequest(text: string): boolean {
  const source = String(text ?? '');
  const noun = new RegExp(PROJECT_NOUN.source, PROJECT_NOUN.flags);
  let match: RegExpExecArray | null;
  while ((match = noun.exec(source)) !== null) {
    const index = match.index;
    const verb = lastCreateVerbBefore(source, index);
    if (!verb) continue;
    // The object phrase must not route through a preposition.
    if (PROJECT_OBJECT_BREAK.test(source.slice(verb.index + verb.length, index))) continue;
    // The noun must head the object, not qualify a compound ("project plan").
    if (!PROJECT_OBJECT_END.test(source.slice(index + match[0].length))) continue;
    const before = source.slice(Math.max(0, index - 70), index);
    if (DEFINITE_PROJECT_LEAD.test(before)) continue;
    return true;
  }
  return false;
}

/**
 * Is the calendar the OBJECT of the operation this instruction requests?
 *
 * The rule the D1 acceptance asks for, and nothing broader: the earliest
 * write-object noun in the clause must be the calendar itself, or a project that
 * is named as the DESTINATION ("… fyrir verkefni X"). Any other register noun in
 * front of the calendar means the clause requests THAT register and merely
 * mentions meetings/calendar as context, so no sync grant may be minted.
 */
function calendarIsRequestedObject(instruction: string): boolean {
  const first = firstWriteObjectRegister(instruction);
  if (!first) return false;
  if (first.register === 'calendar') return true;
  return first.register === 'project' && projectIsDestination(instruction, first.index);
}

/**
 * Is this ONE clause an independent, actionable instruction whose requested
 * operation targets calendar synchronisation?
 *
 * Reuses the clause-scoped candidate provenance (quoted spans already removed),
 * the candidate's own operation, and the register vocabulary. It is not a second
 * instruction classifier: it only narrows WHICH already-recognised write clause
 * may carry the `sync_calendar` grant.
 */
function isCalendarSyncCandidate(candidate: ExplicitWriteBasisCandidate): boolean {
  const instruction = candidate.provenance.instruction;
  if (!instruction) return false;
  if (candidate.actionFamily === 'update' || candidate.actionFamily === 'delete') return false;
  if (/\?/u.test(instruction)) return false;
  if (isNoWriteRequest(instruction)) return false;
  if (!EXPLICIT_CALENDAR.test(instruction)) return false;
  if (!CALENDAR_SYNC_MARKER.test(instruction)) return false;
  if (!CALENDAR_SYNC_VERB.test(instruction)) return false;
  return calendarIsRequestedObject(instruction);
}

/**
 * Is this message a request to CREATE/ATTACH a meeting's minutes? The application
 * can settle this deterministically: a minutes noun plus a create/attach verb,
 * on the user's own words. A question is not an instruction, and a no-write
 * request ("ekki skrifa fundargerð") is a prohibition — both earn nothing.
 */
export function isMeetingMinutesRequest(message: string): boolean {
  const text = String(message ?? '').trim();
  if (!text) return false;
  if (text.endsWith('?')) return false;
  if (isNoWriteRequest(text)) return false;
  if (MINUTES_NOUN.test(text) && MINUTES_WRITE_VERB.test(text)) return true;
  // Attaching a document to a meeting names the meeting, not necessarily the
  // minutes record, but files the document against its minutes.
  return MEETING_ATTACH_VERB.test(text) && MEETING_OR_MINUTES_NOUN.test(text);
}

function meetingMinutesGrants(message: string): ResolvedWriteGrant[] {
  if (!isMeetingMinutesRequest(message)) return [];
  const text = String(message ?? '').trim();
  const grant: ResolvedWriteGrant = {
    operation: 'create',
    family: 'meeting_minute',
    register: 'meeting',
    cardinality: 'single',
    clauseProvenance: { clause: text, instruction: text, start: 0, end: text.length },
  };
  return [grant];
}

// ── Work-product (artifact) edit / publish authority ─────────────────────────
//
// 3.79.23 P0-A. A durable work product is a register row, but its edit and
// publish are a DIFFERENT thing from a register create: they target ONE
// specific document, and that document is resolved by the APPLICATION before
// inference (the open workspace artifact, or the one the user's own words
// named) — never by the model. The register resolver above is driven by
// write-basis clause candidates and issues only the create grant; this is the
// half a document EDIT or PUBLISH needs.
//
// The trusted inputs are exactly the ones the routing layer already computed
// from the user's own request, before any model ran:
//   • `resolvedArtifactTarget` — the document the app resolved (its canonical
//     id and project), which binds `exactTargetId`;
//   • `documentOps` — the operations the router settled for THIS request
//     (`create`/`edit`/`publish`), the same set the write envelope trusts. An
//     edit-only request yields NO publish grant, so `publish_artifact` is
//     refused on that turn; a publish is authorised only when the router's own
//     publish detection (prohibition-aware) settled it.
//
// The family is the tool's own group key (`edit_artifact` / `publish_artifact`,
// which `toolGroupKey` does NOT collapse to `artifact`), so these grants can
// never be matched by `create_artifact` or by each other. Cardinality is
// `single`, so one user request authorises one applied operation.

/** The operations a document turn settled for the artifact on screen / named. */
export type ArtifactDocumentOp = 'create' | 'edit' | 'publish';

export interface ArtifactAuthorityInput {
  /**
   * The document the APPLICATION resolved before inference (never model-supplied).
   *
   * `title` is the resolved document's own canonical title, copied from the
   * artifact row the app read. It travels on the grant as `targetName` so the
   * runtime gate can recognise a NAME-addressed call (the user named the
   * document and the model passed only `targetName`) WITHOUT ever treating a
   * model-supplied string as a target: a name is accepted only when it equals
   * this app-owned title, and the grant's `exactTargetId` still binds the one
   * document the app resolved.
   */
  resolvedArtifactTarget?: { artifactId: string; projectId?: string; title?: string };
  /** The document operations the router settled from the user's own request. */
  documentOps?: readonly ArtifactDocumentOp[];
  /** The project this turn's authority is bound to, when any. */
  projectBinding?: string;
  /** The user's own current message, copied verbatim onto the grant provenance. */
  userMessage?: string;
}

/** A verbatim provenance record for an app-resolved artifact grant. */
function artifactClauseProvenance(userMessage: string): GrantClauseProvenance {
  const text = String(userMessage ?? '');
  return { clause: text, instruction: text, start: 0, end: text.length };
}

/**
 * Resolve the app-resolved document target into enforceable edit/publish
 * grants, plus the settled CREATE grant. Returns `[]` when the request settled
 * no document operation; for edit/publish it also returns nothing when no
 * target was resolved or the target belongs to a DIFFERENT project than the
 * authority binding. There is deliberately no permissive fallback, and a
 * missing mapping means refusal.
 */
export function resolveArtifactMutationGrants(
  input: ArtifactAuthorityInput
): ResolvedWriteGrant[] {
  const grants: ResolvedWriteGrant[] = [];
  const ops = new Set<ArtifactDocumentOp>(input.documentOps ?? []);
  const clauseProvenance = artifactClauseProvenance(input.userMessage ?? '');
  // `create_artifact` — a CREATE needs no existing target. The application
  // settled it (the router decided the turn is a durable work product), so the
  // grant is issued here and bound to the authority's project below by the
  // runtime gate. This is the artifact-specific grant the settled create
  // operation was missing: without it, a request whose incidental noun named
  // another register ("fyrir verkefnið", "áhættuyfirferð") issued only that
  // register's create grant and the model's correct `create_artifact` was
  // refused.
  if (ops.has('create')) {
    grants.push({
      operation: 'create',
      family: 'artifact',
      register: 'artifact',
      cardinality: 'single',
      clauseProvenance,
    });
  }
  const target = input.resolvedArtifactTarget;
  if (!target || !target.artifactId) return grants;
  // A document in another project is never authorised by this turn. (An absent
  // binding — the global chat — leaves the document's own project as the scope,
  // which the handler still checks.)
  if (input.projectBinding && target.projectId && target.projectId !== input.projectBinding) {
    return grants;
  }
  // `edit_artifact` — a revision on the resolved document. The family is the
  // tool's own group key, so it cannot be matched by `create_artifact` or
  // `publish_artifact`. `targetName` carries the app-resolved document's OWN
  // title: the runtime gate accepts a name-addressed call only when the model's
  // `targetName` equals it, so a legitimate "Breyttu Frosin áætlun" resolves to
  // exactly this document and a different name is refused.
  if (ops.has('edit')) {
    grants.push({
      operation: 'update',
      family: 'edit_artifact',
      register: 'artifact',
      exactTargetId: target.artifactId,
      ...(target.title ? { targetName: target.title } : {}),
      cardinality: 'single',
      clauseProvenance,
    });
  }
  // `publish_artifact` — resolved separately, and ONLY when the router settled a
  // publish for this request.
  if (ops.has('publish')) {
    grants.push({
      operation: 'update',
      family: 'publish_artifact',
      register: 'artifact',
      exactTargetId: target.artifactId,
      ...(target.title ? { targetName: target.title } : {}),
      cardinality: 'single',
      clauseProvenance,
    });
  }
  return grants;
}

// ── The document-turn authority ──────────────────────────────────────────────
//
// 3.79.23 P2/P3. On a turn the router settled as a DOCUMENT turn, the request's
// own nouns are not register writes. "Búðu til vikuskýrslu fyrir verkefnið" and
// "Búðu til áhættuyfirferð" name a project and a risk only as SUBJECT MATTER —
// the settled operation is a durable work product. The register resolver alone
// reads the incidental noun (`firstOf(intent.registers)`) and therefore issued
// a project/risk create grant while the artifact create had none: the model's
// correct `create_artifact` was refused, and `create_project` / `create_risk`
// were authorised for a request that asked for a document.
//
// The rule, stated once and shared by the caller and its tests:
//   • the artifact operations the ROUTER settled are granted (create / edit /
//     publish), never inferred from a noun;
//   • a canonical register grant survives only when the document turn's OWN
//     instruction explicitly asks to change that register (`canonicalAsks` —
//     the same decision the write envelope reads), so the authority and the
//     envelope cannot disagree;
//   • a model-emitted tool call still creates nothing — every grant here is
//     derived from the user's request and the app's routing, never from the
//     model.

export interface DocumentTurnAuthorityInput extends ChatAuthorityResolutionInput {
  /** The operations the ROUTER settled for this document turn. */
  documentOps: readonly ArtifactDocumentOp[];
  /** The registers the document turn's own instruction explicitly asks to change. */
  canonicalAsks?: readonly RegisterId[];
  /** The document the APPLICATION resolved for this turn, when any. */
  resolvedArtifactTarget?: { artifactId: string; projectId?: string; title?: string };
}

export function resolveDocumentTurnAuthority(input: DocumentTurnAuthorityInput): ResolvedWriteGrant[] {
  const asked = new Set<RegisterId>(input.canonicalAsks ?? []);
  // Register grants survive only for a register the turn's own words asked to
  // change. Everything else was the document's subject matter, not a write.
  const registerGrants = resolveChatMutationAuthority(input).filter((grant) =>
    asked.has(grant.register as RegisterId)
  );
  const artifactGrants = resolveArtifactMutationGrants({
    resolvedArtifactTarget: input.resolvedArtifactTarget,
    documentOps: input.documentOps,
    projectBinding: input.establishedProjectContext?.projectId,
    userMessage: input.userMessage,
  });
  return [...registerGrants, ...artifactGrants];
}
