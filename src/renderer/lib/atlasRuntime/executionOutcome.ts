/**
 * WHAT ACTUALLY HAPPENED — the application-owned semantic outcome.
 *
 * Stage 1 answered *am I allowed to write?* (the write/no-write authority).
 * Stage 2 answered *what does this refer to?* (target grounding). Stage 3
 * answered *what does that prior result refer to?* (proposal continuity). Stage
 * 4 answers the question every one of those leaves open once a call has run:
 *
 *     WHAT ACTUALLY HAPPENED, AND WHAT IS SAFE TO DO NEXT?
 *
 * Individual subsystems already know many of the truths this module names —
 * `toolOutcome.wasApplied` reads `metadata.notApplied`; `targetResolution`
 * distinguishes `resolved | ambiguous | not-found`; `projectLifecycle` refuses a
 * frozen project; Rust's artifact CAS refuses a stale revision; the Stage-3
 * proposal coordinator reports per-item `applied | failed | already_applied`.
 * What was missing is ONE vocabulary in which those truths are expressed, so a
 * surface (chat, Telegram, a future API consumer) can tell "refused" from
 * "failed" from "I could not verify it" WITHOUT parsing prose, and so a model
 * saying "I updated the Risk." can be checked against what the APPLICATION did.
 *
 * ── Not a second source of truth ────────────────────────────────────────────
 *
 * This module owns no state and performs no I/O. It is a *pure normalizer* over
 * the metadata the existing owners already set. `wasApplied()` remains the one
 * success predicate; `outcomeFromToolResult` reads it rather than replacing it,
 * and prefers an explicit owner-set code (`metadata.outcomeCode`) over any
 * inference. A handler that already knows why it refused says so; a handler
 * that predates this module is classified from the signals it already emits.
 *
 * ── The asymmetry ───────────────────────────────────────────────────────────
 *
 * An unknown shape is `unknown`, and `unknown` is NEVER success — the same
 * fail-safe direction `taskStatus`/`riskStatus` take. A missing confirmation is
 * only ever treated as success by `wasApplied` itself (a real write with no
 * confirmation is worse than a redundant notice); this module does not re-open
 * that question, it only refuses to *upgrade* an unknown to a verified success.
 *
 * Pure: no IPC, no store, no model.
 */

import { wasApplied } from '../toolOutcome';
import { isWriteOperationName } from '../writePredicate';

/** The smallest useful common status vocabulary. */
export type ExecutionOutcomeStatus =
  | 'success'
  | 'refused'
  | 'ambiguous'
  | 'not_found'
  | 'stale'
  | 'conflict'
  | 'partial'
  | 'failed'
  | 'unavailable'
  | 'cancelled'
  | 'unknown';

/**
 * Stable machine-readable codes, each backed by a real path in this codebase.
 * Only codes an owner can actually produce are listed — inventing a vocabulary
 * the runtime cannot distinguish is exactly the "populate the enum" trap.
 */
export type ExecutionOutcomeCode =
  | 'OK'
  | 'NO_WRITE_REQUEST'
  | 'WRITE_NOT_AUTHORIZED'
  | 'PROJECT_FROZEN'
  | 'PROJECT_CLOSED'
  | 'PROJECT_FINISHED'
  | 'PROJECT_UNKNOWN'
  | 'PROJECT_UNREADABLE'
  | 'TARGET_NOT_FOUND'
  | 'AMBIGUOUS_TARGET'
  | 'STALE_REFERENCE'
  | 'STALE_REVISION'
  | 'VALIDATION_FAILED'
  | 'NO_CHANGE'
  | 'PROPOSAL_ALREADY_APPLIED'
  | 'PROPOSAL_DISMISSED'
  | 'EVIDENCE_UNAVAILABLE'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_AUTH_FAILED'
  | 'PROVIDER_RESPONSE_INVALID'
  | 'TOOL_UNAVAILABLE'
  | 'TOOL_EXECUTION_FAILED'
  | 'READBACK_FAILED'
  | 'PARTIAL_APPLY'
  | 'UNKNOWN';

export interface OutcomeTarget {
  kind?: string;
  id?: string;
  projectId?: string;
  title?: string;
}

export interface ExecutionEffects {
  /** How many rows/records the operation actually changed. */
  appliedCount?: number;
  /** Canonical ids the operation produced or changed, when known. */
  canonicalIds?: string[];
  /** Revision number after the write, for a revisioned record (an Artifact). */
  revision?: number;
}

export interface ExecutionVerification {
  /** Did the app attempt to verify the write at all? */
  attempted?: boolean;
  /** Did the application establish that a write persisted? */
  persisted?: boolean;
  /** Did the application READ THE ROW BACK and confirm its expected state? */
  readBackVerified?: boolean;
  /** A human-readable (never secret-bearing) note about the verification. */
  note?: string;
}

export interface ExecutionRecovery {
  /** Safe to repeat the same call unchanged? Advice only — never authority. */
  canRetry?: boolean;
  /** The target could not be identified; ask the user which one. */
  requiresClarification?: boolean;
  /** Re-read the record before trying again (a revision/state moved on). */
  requiresRefresh?: boolean;
  /** A human must change something (reactivate a project, release a lock). */
  requiresUserAction?: boolean;
  /** Bounded, machine-readable next steps the model may OFFER (never auto-run). */
  safeNextActions?: string[];
}

export interface ExecutionOutcome {
  status: ExecutionOutcomeStatus;
  code: ExecutionOutcomeCode;
  /** The tool/operation name, when the outcome came from a tool call. */
  operation?: string;
  target?: OutcomeTarget;
  actualEffects?: ExecutionEffects;
  verification?: ExecutionVerification;
  recovery?: ExecutionRecovery;
}

/** A tool result, as `toolExecutor` returns it. */
export interface ToolResultLike {
  content?: string;
  metadata?: Record<string, any> | null;
}

/**
 * The `kind` of a target, derived from the operation name — never from prose.
 * Bounded to the families the registers and the workspace actually use; a new
 * verb with no mapping yields `undefined` rather than an invented kind.
 */
export function targetKindOf(operation: string): string | undefined {
  const n = String(operation ?? '').toLowerCase().replace(/^(create|update|delete|add|edit|apply|publish|resolve|link|list|read|get|sync|send|schedule|log|fetch|search|reopen|close)_/, '');
  switch (n) {
    case 'task':
    case 'tasks':
      return 'task';
    case 'rfi':
    case 'rfis':
      return 'rfi';
    case 'risk':
      return 'risk';
    case 'change_order':
    case 'change_orders':
      return 'change_order';
    case 'submittal':
      return 'submittal';
    case 'transmittal':
      return 'transmittal';
    case 'deliverable':
      return 'deliverable';
    case 'contact':
      return 'contact';
    case 'artifact':
      return 'artifact';
    case 'note':
      return 'note';
    case 'event':
      return 'event';
    case 'project':
      return 'project';
    case 'interface':
      return 'coordination_interface';
    case 'milestone':
      return 'coordination_milestone';
    case 'proposals':
    case 'workflow_proposals':
      return 'proposal_set';
    default:
      return undefined;
  }
}

/**
 * The canonical target an outcome is ABOUT, read from the structured Stage-2
 * `targetResolution` the register/task handlers already attach (Phase 9) — never
 * from prose and never re-resolved. This is what Stage 4 preserves across the
 * bridge so a claim about Row A cannot be cleared by a write to Row B.
 *
 * A not-found resolution carries no id (the row could not be identified), but an
 * ambiguity/blocked resolution DOES carry the id/project it resolved to, so a
 * failure that never applied still keeps its target scope (Phase 10).
 */
function targetFromMetadata(operation: string, metadata: Record<string, any>): OutcomeTarget {
  const derivedKind = targetKindOf(operation);
  const tr = metadata?.targetResolution;
  if (tr && typeof tr === 'object') {
    const kind = typeof tr.kind === 'string' && tr.kind ? tr.kind : derivedKind;
    const target: OutcomeTarget = {};
    if (kind) target.kind = kind;
    if (typeof tr.id === 'string' && tr.id) target.id = tr.id;
    if (typeof tr.projectId === 'string' && tr.projectId) target.projectId = tr.projectId;
    return target;
  }
  return derivedKind ? { kind: derivedKind } : {};
}

/** Map an explicit owner-set code (reused verbatim) onto a status. */
function statusForCode(code: ExecutionOutcomeCode): ExecutionOutcomeStatus {
  switch (code) {
    case 'OK':
    case 'NO_WRITE_REQUEST':
      return 'success';
    case 'PROJECT_FROZEN':
    case 'PROJECT_CLOSED':
    case 'PROJECT_FINISHED':
    case 'PROJECT_UNKNOWN':
    case 'PROJECT_UNREADABLE':
    case 'WRITE_NOT_AUTHORIZED':
    case 'PROPOSAL_DISMISSED':
      return 'refused';
    case 'TARGET_NOT_FOUND':
      return 'not_found';
    case 'AMBIGUOUS_TARGET':
      return 'ambiguous';
    case 'STALE_REFERENCE':
      return 'stale';
    case 'STALE_REVISION':
      return 'conflict';
    case 'VALIDATION_FAILED':
    case 'TOOL_EXECUTION_FAILED':
    case 'READBACK_FAILED':
      return 'failed';
    case 'NO_CHANGE':
    case 'PROPOSAL_ALREADY_APPLIED':
      return 'success';
    case 'EVIDENCE_UNAVAILABLE':
    case 'PROVIDER_UNAVAILABLE':
    case 'PROVIDER_TIMEOUT':
    case 'PROVIDER_AUTH_FAILED':
    case 'PROVIDER_RESPONSE_INVALID':
    case 'TOOL_UNAVAILABLE':
      return 'unavailable';
    case 'PARTIAL_APPLY':
      return 'partial';
    default:
      return 'unknown';
  }
}

/** Recovery advice derived from the code — advice, never authority. */
function recoveryForStatus(status: ExecutionOutcomeStatus): ExecutionRecovery | undefined {
  switch (status) {
    case 'ambiguous':
      return { requiresClarification: true, requiresUserAction: true, safeNextActions: ['ask_which'] };
    case 'not_found':
    case 'stale':
      return { requiresRefresh: true, requiresClarification: true, safeNextActions: ['re_read', 'ask_which'] };
    case 'conflict':
      return { requiresRefresh: true, safeNextActions: ['refresh', 'rebuild_change'] };
    case 'refused':
      return { requiresUserAction: true, safeNextActions: ['explain_refusal'] };
    case 'unavailable':
      return { canRetry: true, safeNextActions: ['retry_after_provider'] };
    case 'partial':
      return { requiresClarification: true, safeNextActions: ['report_partial', 'ask_which'] };
    case 'failed':
      return { requiresUserAction: true, safeNextActions: ['report_failure'] };
    case 'success':
      return { safeNextActions: ['report_success'] };
    default:
      return undefined;
  }
}

/**
 * Read a `targetResolution` block (Stage 2) into a status/code.
 *
 * `resolveRegisterTarget`/`resolveWriteTarget` already return a structured
 * `ResolutionMeta` — this is the one place it becomes an outcome, so the seven
 * register updates and `update_task` share the mapping instead of each teaching
 * a claim checker to parse "No RFI matching …".
 */
function fromTargetResolution(meta: Record<string, any>): { status: ExecutionOutcomeStatus; code: ExecutionOutcomeCode } | undefined {
  const status = String(meta?.status ?? '').toLowerCase();
  if (status === 'ambiguous') return { status: 'ambiguous', code: 'AMBIGUOUS_TARGET' };
  if (status === 'not_found' || status === 'name-not-found') return { status: 'not_found', code: 'TARGET_NOT_FOUND' };
  if (status === 'stale') return { status: 'stale', code: 'STALE_REFERENCE' };
  return undefined;
}

/**
 * Codes carried explicitly by an owner in `metadata.outcomeCode`, and codes a
 * well-known metadata field already implies. Explicit wins; the rest is derived.
 */
const PROJECT_CODE_FOR_REASON: Record<string, ExecutionOutcomeCode> = {
  frozen: 'PROJECT_FROZEN',
  closed: 'PROJECT_CLOSED',
  finished: 'PROJECT_FINISHED',
  unknown: 'PROJECT_UNKNOWN',
  unverified: 'PROJECT_UNREADABLE',
};

/** Rust artifact CAS wording — the one place a stale revision is detected. */
function isStaleRevisionText(text: string): boolean {
  return /changed since it was read|changed while it was being published/i.test(text);
}

/** Provider failure shapes, from Rust error strings and adapter exceptions. */
function providerCodeFromText(text: string): ExecutionOutcomeCode | undefined {
  const t = text.toLowerCase();
  if (!t) return undefined;
  if (/timed?\s*out|timeout/.test(t)) return 'PROVIDER_TIMEOUT';
  if (/401|403|unauthor|invalid api key|authentication/.test(t)) return 'PROVIDER_AUTH_FAILED';
  if (/429|rate limit|quota/.test(t)) return 'PROVIDER_UNAVAILABLE';
  if (/econnrefused|connection refused|network|unreachable|offline/.test(t)) return 'PROVIDER_UNAVAILABLE';
  if (/not valid json|invalid response|malformed/.test(t)) return 'PROVIDER_RESPONSE_INVALID';
  return undefined;
}

let latestOutcomeForTests: ExecutionOutcome | undefined;
/** Exposed so a native/unit test can assert the last normalized outcome. */
export function __lastOutcomeForTests(): ExecutionOutcome | undefined {
  return latestOutcomeForTests;
}

/**
 * Normalize ONE tool result into an `ExecutionOutcome`.
 *
 * Order of authority:
 *   1. an explicit `metadata.outcomeCode` / `metadata.outcomeStatus` an owner set;
 *   2. a structured field the owner already set (`targetResolution`,
 *      `writeAuthority`, `workflowApply`, lifecycle code, attachment reading);
 *   3. the `wasApplied()` predicate over `content`/`metadata`;
 *   4. a conservative `unknown` — never success.
 */
export function outcomeFromToolResult(operation: string, result: ToolResultLike | undefined): ExecutionOutcome {
  const content = String(result?.content ?? '');
  const metadata: Record<string, any> = result?.metadata ?? {};
  const isWrite = isWriteOperationName(operation);

  const base: ExecutionOutcome = {
    status: 'unknown',
    code: 'UNKNOWN',
    operation: operation || undefined,
    target: targetFromMetadata(operation, metadata),
  };

  // 1. Explicit owner code.
  const explicitCode = metadata.outcomeCode as ExecutionOutcomeCode | undefined;
  const explicitStatus = metadata.outcomeStatus as ExecutionOutcomeStatus | undefined;
  if (explicitCode || explicitStatus) {
    const code = explicitCode ?? 'UNKNOWN';
    const status = explicitStatus ?? statusForCode(code);
    const outcome: ExecutionOutcome = {
      ...base,
      status,
      code,
      recovery: recoveryForStatus(status),
    };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  // 2a. Lifecycle block (`projectLifecycle.refusal` carries `reason`).
  const lifecycleReason = typeof metadata.reason === 'string' ? metadata.reason : '';
  if (metadata.notApplied === true && PROJECT_CODE_FOR_REASON[lifecycleReason]) {
    const code = PROJECT_CODE_FOR_REASON[lifecycleReason];
    const outcome: ExecutionOutcome = { ...base, status: 'refused', code, recovery: recoveryForStatus('refused') };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  // 2b. Write-authority envelope.
  if (metadata.notApplied === true && typeof metadata.writeAuthority === 'string' && metadata.writeAuthority) {
    const outcome: ExecutionOutcome = {
      ...base,
      status: 'refused',
      code: 'WRITE_NOT_AUTHORIZED',
      recovery: recoveryForStatus('refused'),
    };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  // 2c. Stage 2 target resolution.
  if (metadata.notApplied === true && metadata.targetResolution) {
    const resolved = fromTargetResolution(metadata.targetResolution);
    if (resolved) {
      const outcome: ExecutionOutcome = {
        ...base,
        status: resolved.status,
        code: resolved.code,
        recovery: recoveryForStatus(resolved.status),
      };
      latestOutcomeForTests = outcome;
      return outcome;
    }
  }

  // 2d. Artifact revision conflict (Rust CAS wording — structured nowhere else).
  if (isStaleRevisionText(content)) {
    const outcome: ExecutionOutcome = {
      ...base,
      status: 'conflict',
      code: 'STALE_REVISION',
      recovery: recoveryForStatus('conflict'),
    };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  // 2e. Stage-3 proposal batch (`workflowApply`).
  const workflowApply = metadata.workflowApply as { results?: Array<{ status?: string }> } | undefined;
  if (workflowApply && Array.isArray(workflowApply.results)) {
    const applied = workflowApply.results.filter((r) => r.status === 'applied' || r.status === 'already_applied').length;
    const failed = workflowApply.results.filter((r) => r.status === 'failed').length;
    const status: ExecutionOutcomeStatus =
      applied > 0 && failed > 0 ? 'partial' : applied > 0 ? 'success' : failed > 0 ? 'failed' : 'refused';
    const code: ExecutionOutcomeCode =
      status === 'partial' ? 'PARTIAL_APPLY' : status === 'success' ? 'OK' : status === 'failed' ? 'TOOL_EXECUTION_FAILED' : 'NO_CHANGE';
    const outcome: ExecutionOutcome = {
      ...base,
      status,
      code,
      actualEffects: { appliedCount: applied, canonicalIds: canonicalIdsFromWorkflow(workflowApply) },
      recovery: recoveryForStatus(status),
    };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  // 3. The one success predicate.
  const applied = wasApplied(content, metadata);

  if (applied) {
    const outcome: ExecutionOutcome = {
      ...base,
      status: 'success',
      code: isWrite ? 'OK' : 'NO_WRITE_REQUEST',
      ...(isWrite
        ? {
            actualEffects: effectsFromMetadata(metadata),
            verification: {
              attempted: true,
              persisted: true,
              ...(metadata.readBackVerified === true ? { readBackVerified: true } : {}),
            },
          }
        : {}),
      recovery: recoveryForStatus('success'),
    };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  // 4. Refused / failed / unavailable — never upgraded to success.
  const providerCode = providerCodeFromText(content);
  if (!isWrite && providerCode) {
    const outcome: ExecutionOutcome = {
      ...base,
      status: 'unavailable',
      code: providerCode,
      recovery: recoveryForStatus('unavailable'),
    };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  if (!isWrite) {
    // A FAILED READ is not a refusal of a change — it is evidence that could not
    // be obtained. Conflating the two is how "nothing was changed" came to be
    // said about a document nobody could open.
    const outcome: ExecutionOutcome = {
      ...base,
      status: 'unavailable',
      code: 'EVIDENCE_UNAVAILABLE',
      verification: { attempted: true, persisted: false },
      recovery: recoveryForStatus('unavailable'),
    };
    latestOutcomeForTests = outcome;
    return outcome;
  }

  const failed = metadata.isError === true || providerCode !== undefined;
  const status: ExecutionOutcomeStatus = failed ? 'failed' : 'refused';
  const code: ExecutionOutcomeCode = failed
    ? metadata.isError === true
      ? 'TOOL_EXECUTION_FAILED'
      : (providerCode as ExecutionOutcomeCode)
    : 'UNKNOWN';
  const outcome: ExecutionOutcome = {
    ...base,
    status,
    code,
    verification: { attempted: true, persisted: false },
    recovery: recoveryForStatus(status),
  };
  latestOutcomeForTests = outcome;
  return outcome;
}

function canonicalIdsFromWorkflow(workflowApply: { results?: Array<{ status?: string; ref?: unknown; id?: unknown }> }): string[] {
  const ids: string[] = [];
  for (const r of workflowApply.results ?? []) {
    if (r.status !== 'applied' && r.status !== 'already_applied') continue;
    const id = typeof r.ref === 'string' ? r.ref : typeof r.id === 'string' ? r.id : undefined;
    if (id) ids.push(id);
  }
  return ids;
}

function effectsFromMetadata(metadata: Record<string, any>): ExecutionEffects | undefined {
  const count = typeof metadata.appliedCount === 'number' ? metadata.appliedCount : undefined;
  const revision = typeof metadata.revision === 'number' ? metadata.revision : undefined;
  const canonicalIds = Array.isArray(metadata.canonicalIds) ? metadata.canonicalIds.filter((x: unknown) => typeof x === 'string') : undefined;
  if (count === undefined && revision === undefined && !canonicalIds?.length) return undefined;
  return { ...(count !== undefined ? { appliedCount: count } : {}), ...(canonicalIds?.length ? { canonicalIds } : {}), ...(revision !== undefined ? { revision } : {}) };
}

/**
 * Normalize a BATCH of outcomes. The whole is `partial` when some succeeded and
 * some did not; never `success` unless every item did. `appliedIds` are the
 * successful canonical ids, so a partial failure can never hide what DID land.
 */
export function outcomeFromBatch(operation: string, items: ExecutionOutcome[]): ExecutionOutcome {
  if (items.length === 0) {
    return { status: 'refused', code: 'NO_CHANGE', operation, recovery: recoveryForStatus('refused') };
  }
  const successes = items.filter((o) => o.status === 'success');
  const failures = items.filter((o) => o.status !== 'success');
  const canonicalIds = successes.flatMap((o) => o.actualEffects?.canonicalIds ?? []);
  if (failures.length === 0) {
    return {
      status: 'success',
      code: 'OK',
      operation,
      actualEffects: { appliedCount: successes.length, ...(canonicalIds.length ? { canonicalIds } : {}) },
      verification: { attempted: true, persisted: true },
      recovery: recoveryForStatus('success'),
    };
  }
  if (successes.length === 0) {
    // A uniform failure keeps the FIRST failure's specific status/code, so the
    // caller can still say WHY (frozen project, not found, …) not just "failed".
    const first = failures[0];
    return { ...first, operation, actualEffects: { appliedCount: 0 } };
  }
  return {
    status: 'partial',
    code: 'PARTIAL_APPLY',
    operation,
    actualEffects: { appliedCount: successes.length, ...(canonicalIds.length ? { canonicalIds } : {}) },
    verification: { attempted: true, persisted: true, readBackVerified: false },
    recovery: recoveryForStatus('partial'),
  };
}

/** May a completion claim rest on this outcome? Only a verified success may. */
export function isVerifiedSuccess(outcome: ExecutionOutcome | undefined | null): boolean {
  if (!outcome) return false;
  if (outcome.status !== 'success') return false;
  // A read "success" changes nothing; it must never vouch for a mutation claim.
  if (outcome.code === 'NO_WRITE_REQUEST') return false;
  return true;
}

/** A write `success` whose own verification says it could not be confirmed. */
export function isUnverifiedWrite(outcome: ExecutionOutcome | undefined | null): boolean {
  if (!outcome) return false;
  if (outcome.status === 'success') return false;
  if (outcome.code === 'READBACK_FAILED') return true;
  return outcome.verification?.persisted === false && outcome.verification?.attempted === true;
}

/**
 * Application-authored recovery phrasing — English and Icelandic.
 *
 * The model MAY phrase an outcome naturally; this exists so a surface that is
 * not allowed to let the model phrase it (or that needs a deterministic line on
 * Telegram) can say the SAME thing, truthfully, without exposing a status code.
 * It never authorizes a retry and never claims a rollback.
 */
export function describeOutcome(language: string, outcome: ExecutionOutcome): string {
  const is = String(language).toLowerCase().startsWith('is');
  const target = outcome.target?.title ? `„${outcome.target.title}“` : '';
  switch (outcome.code) {
    case 'TARGET_NOT_FOUND':
      return is
        ? `Atriðið sem þú vísaðir í${target ? ` (${target})` : ''} er ekki lengur til. Engu var breytt.`
        : `The record you referred to${target ? ` (${target})` : ''} no longer exists. Nothing was changed.`;
    case 'AMBIGUOUS_TARGET':
      return is
        ? 'Ég fann fleiri en eitt atriði sem passar við lýsinguna. Hvort þeirra áttu við?'
        : 'I found more than one matching record. Which one do you mean?';
    case 'STALE_REFERENCE':
      return is
        ? 'Atriðið breyttist áður en breytingin var framkvæmd. Ég las það upp á nýtt í stað þess að giska. Engu var breytt.'
        : 'The record changed before the change was applied. I did not guess; nothing was changed.';
    case 'STALE_REVISION':
      return is
        ? 'Verkvaran breyttist áður en breytingin var vistuð. Ég skrifaði ekki yfir nýrri útgáfuna.'
        : 'The Work Product changed before your update could be applied. I did not overwrite the newer revision.';
    case 'PROJECT_FROZEN':
      return is
        ? 'Verkefnið er fryst og því var breytingin ekki framkvæmd. Engu var breytt.'
        : 'The project is frozen, so the change was not applied. Nothing was changed.';
    case 'PROJECT_CLOSED':
      return is
        ? 'Verkefnið er lokað og því var breytingin ekki framkvæmd. Engu var breytt.'
        : 'The project is closed, so the change was not applied. Nothing was changed.';
    case 'PROJECT_FINISHED':
    case 'PROJECT_UNKNOWN':
    case 'PROJECT_UNREADABLE':
      return is
        ? 'Atlas má ekki breyta þessu verkefni eins og staðan er. Engu var breytt.'
        : 'Atlas may not change this project in its current state. Nothing was changed.';
    case 'WRITE_NOT_AUTHORIZED':
      return is
        ? 'Þessi beiðni heimilaði ekki þessa breytingu og hún var ekki framkvæmd. Engu var breytt.'
        : 'That change was not part of this request, so it was not applied. Nothing was changed.';
    case 'PARTIAL_APPLY':
      return is
        ? `Breytingin tókst að hluta (${outcome.actualEffects?.appliedCount ?? 0} tókst). Afgangurinn var ekki framkvæmdur.`
        : `The change was partial (${outcome.actualEffects?.appliedCount ?? 0} applied). The rest was not.`;
    case 'READBACK_FAILED':
      return is
        ? 'Breytingin kann að hafa verið skrifuð, en ég gat ekki staðfest hana.'
        : 'The change may have been written, but I could not verify it.';
    case 'PROPOSAL_ALREADY_APPLIED':
      return is
        ? 'Þetta atriði hafði þegar verið framkvæmt — ekkert var gert tvívegis.'
        : 'That item had already been applied — nothing was duplicated.';
    case 'EVIDENCE_UNAVAILABLE':
      return is
        ? 'Eitthvað af þeim gögnum sem þú valdir er ekki tiltækt, svo ég get ekki fullyrt um það. Engu var breytt.'
        : 'Some of the evidence you selected is unavailable, so I cannot make a complete statement about it. Nothing was changed.';
    case 'PROVIDER_UNAVAILABLE':
    case 'PROVIDER_TIMEOUT':
    case 'PROVIDER_AUTH_FAILED':
    case 'PROVIDER_RESPONSE_INVALID':
      return is
        ? 'Tengillinn við líkanið brást — ekkert var breytt vegna þessa.'
        : 'The model provider failed — nothing was changed because of it.';
    default:
      return is ? 'Engu var breytt.' : 'Nothing was changed.';
  }
}
