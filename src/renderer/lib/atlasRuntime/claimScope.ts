/**
 * Stage 4 (cross-project remediation) — build the APPLICATION-OWNED claim scope
 * for one turn.
 *
 * A claim may only be verified against evidence about the same canonical row in
 * the same project. `claimCheck` owns the comparison; this owns the CLAIM-side
 * snapshot, and it is the smallest reusable shape that carries it.
 *
 * It is NOT a resolver, NOT a memory record and NOT a new authority layer. Every
 * value here is already known by the application before the model runs:
 *
 *   • the ACTIVE project — the route's `/projects/:id` or the surface's open row
 *     (`effectiveProjectId` in `agentController`);
 *   • a project the user NAMED, only when `preflightProject` resolved exactly one
 *     (`ProjectScopeState` — `trusted` only);
 *   • the Stage-2 GROUNDED object — the open/selected row, again only when
 *     exactly one resolves (`turnContext`);
 *   • the Stage-2 RESOLVED entities — a reference or title the user named that
 *     the app resolved to exactly one canonical row (`preflightEntities`).
 *
 * It is deliberately NOT built from model prose, a visible reference number,
 * `intent.references`, a title or a tool argument. Those are the things this
 * module exists to stop being treated as identity: two live projects routinely
 * both hold an `RFI-01`, so "RFI-01" is not a row.
 *
 * Ambiguity FAILS CLOSED: two candidate targets, or a named project that could
 * not be pinned, leave the corresponding field absent rather than guessed. The
 * verifier then refuses to clear a target-scoped claim on that turn, which is
 * the safe direction — a false correction is noise, a cross-project false
 * certainty is a corrupted contract record.
 *
 * Pure: no IPC, no store, no model.
 */

import type { ClaimScope } from './claimCheck';
import { REGISTER_KINDS, kindForRegisters, resolveTurnObject, type TurnContext } from './turnContext';
import type { TurnIntent } from './intent';
import type { ResolvedEntity, ProjectScopeState } from './entityPreflight';

export interface ClaimScopeInput {
  /** The route/surface project the turn is on, when the app knows one. */
  activeProjectId?: string;
  /** The project the user explicitly named, in the FULL four-state shape. */
  namedProject?: ProjectScopeState;
  /** Rows the app resolved from a reference/title the user named (Stage 2). */
  resolvedTargets?: ResolvedEntity[];
  /** The application-grounded current/selected object(s) (Stage 2). */
  turnContext?: TurnContext;
  /** The turn's classification, used only to pick the requested kind. */
  intent?: TurnIntent;
}

/**
 * Build the bounded claim scope, or `undefined` when the application has no
 * trusted identity to offer at all.
 */
export function buildClaimScope(input: ClaimScopeInput): ClaimScope | undefined {
  const resolved = (input.resolvedTargets ?? []).filter((t) => !!t?.id);
  const distinctIds = new Set(resolved.map((t) => t.id));
  const namedTrusted =
    input.namedProject?.kind === 'trusted' ? input.namedProject.projectId : undefined;
  const projectUncertain =
    input.namedProject?.kind === 'ambiguous' ||
    input.namedProject?.kind === 'explicit_unresolved';

  let targetId: string | undefined;
  let targetKind: string | undefined;
  let targetProject: string | undefined;

  // A CREATE claim is about a row that did not exist before the turn, so an
  // existing row the app grounded or resolved must NOT be treated as its
  // canonical target — that would contradict the newly created row's id and
  // falsely correct a real create. Project scope still applies.
  const targetEligible = input.intent ? input.intent.writeKind !== 'create' : true;

  if (targetEligible && distinctIds.size === 1) {
    // Exactly one canonical row was resolved from what the user named.
    const entity = resolved.find((t) => t.id === [...distinctIds][0])!;
    targetId = entity.id;
    targetKind = REGISTER_KINDS[entity.register];
    targetProject = entity.projectId;
  } else if (targetEligible && distinctIds.size === 0 && input.turnContext && input.intent) {
    // Otherwise, the object the app grounded for "this / þetta" — but only when
    // the turn's registers imply exactly one kind and exactly one row resolves.
    const kind = kindForRegisters(input.intent.registers);
    if (kind) {
      const r = resolveTurnObject(input.turnContext, { kind });
      if (r.status === 'resolved') {
        targetId = r.object.id;
        targetKind = r.object.kind;
        targetProject = r.object.projectId;
      }
    }
  }

  // The turn's project: the resolved target's project outranks a named project,
  // which outranks the active project. A named project the app could NOT pin
  // (ambiguous / explicitly unresolved) only removes the fallback when nothing
  // canonical was resolved — never a guess.
  let projectId = targetProject ?? namedTrusted ?? input.activeProjectId;
  if (!targetId && projectUncertain) projectId = undefined;

  const scope: ClaimScope = {};
  if (targetId) scope.targetId = targetId;
  if (targetKind) scope.targetKind = targetKind;
  if (projectId) scope.projectId = projectId;
  const refs = resolved.map((t) => t.reference).filter((r): r is string => !!r);
  if (refs.length) scope.refs = refs;

  if (!scope.projectId && !scope.targetId && !(scope.refs && scope.refs.length)) return undefined;
  return scope;
}
