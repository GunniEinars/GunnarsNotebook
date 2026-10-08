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
import type { ResolvedEntity } from './entityPreflight';
import { normalizeRef } from './entityPreflight';
import type { ExplicitWriteBasisCandidate } from './writeBasis';
import type { GrantClauseProvenance, MutationOperation, ResolvedWriteGrant } from './mutationAuthority';
import { RFI_STATUSES } from '../rfiStatus';
import { RISK_STATUSES } from '../riskStatus';
import { TASK_STATUSES } from '../taskStatus';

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
  // A work product is CREATED through `create_artifact` (group key `artifact`).
  // Editing/publishing are separate action families and are deliberately NOT
  // produced here: their target is a document id the app resolves elsewhere, and
  // descriptor completeness is 2b-3's work. A missing mapping means refusal.
  artifact: { family: 'artifact', operations: CREATE_ONLY },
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
    { pattern: boundedAlternation('loka|lokaðu|lokið|close|closed|closing'), value: 'closed' },
    { pattern: boundedAlternation('svara|svaraðu|svarað|answer|answered'), value: 'answered' },
    { pattern: boundedAlternation('hafna|hafnaðu|reject|rejected'), value: 'rejected' },
  ],
  task: [
    { pattern: boundedAlternation('loka|lokaðu|lokið|klára|kláraðu|ljúk|close|closed|complete|completed|done'), value: 'done' },
    { pattern: boundedAlternation('byrja|byrjaðu|hefja|hefðu|start|started|begin'), value: 'in-progress' },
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
    default:
      return null;
  }
}

/** The explicit status constraint the user's OWN words settle, if any. */
function statusConstraint(
  candidate: ExplicitWriteBasisCandidate
): ReadonlyMap<string, readonly string[]> | undefined {
  const register = candidate.register;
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

// ── The resolver ─────────────────────────────────────────────────────────────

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
  if (candidates.length === 0) return [];
  const entities = input.entityResolution ?? [];
  const projectBinding = input.establishedProjectContext?.projectId;
  const grants: ResolvedWriteGrant[] = [];

  for (const candidate of candidates) {
    // An unsettled family is NOT authorization. `mutationOperationOf`'s update
    // default is never used as a substitute for a settled operation.
    if (candidate.actionFamily === 'unknown') continue;
    const register = candidate.register;
    if (!register) continue;
    const spec = REGISTER_GRANTS[register];
    if (!spec) continue;
    const operation = candidate.actionFamily as MutationOperation;
    if (!spec.operations.has(operation)) continue;

    const clauseProvenance: GrantClauseProvenance = {
      clause: candidate.provenance.clause,
      instruction: candidate.provenance.instruction,
      start: candidate.provenance.start,
      end: candidate.provenance.end,
    };

    if (operation === 'create') {
      // A create needs no existing row. Content is the model's ordinary tool
      // arguments; operation, register, project and cardinality are fixed here.
      const grant: ResolvedWriteGrant = {
        operation,
        family: spec.family,
        register,
        cardinality: 'single',
        clauseProvenance,
      };
      grants.push(grant);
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
    if (operation === 'update') {
      // PART E (2b-2) — an UPDATE grant is issued only for a change the user's
      // own words SETTLE. The one deterministic field/value contract the
      // resolver can establish today is a canonical `status` ("Lokaðu RFI-002").
      // A general "Uppfærðu RFI-002." resolves the row but identifies no
      // change, so it yields NO grant — issuing one would hand the model an
      // unrestricted update on a row the user merely named. The permitted FIELD
      // set is bound alongside the value, so the runtime gate can refuse any
      // sibling field the model tries to add.
      const constraint = statusConstraint(candidate);
      if (!constraint) continue;
      grant.allowedFields = Object.freeze([...constraint.keys()]);
      grant.allowedValues = constraint;
    }
    grants.push(grant);
  }

  return grants;
}
