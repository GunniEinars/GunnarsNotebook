/**
 * Communication-originated proposals — the producer half of the ONE proposal
 * subsystem.
 *
 * A Mission raises a proposal through `actionProposals.ts`. A communication does
 * the same through this module, with different identity (the source MESSAGE, not a
 * Mission) and different revalidation (the row still exists and the proposed value
 * is still a change), but the same lifecycle, the same `claim()` exactly-once
 * gate, the same `wasApplied()` truth, and the same Activity ledger. There is no
 * second approval system and no second executor.
 *
 * Three things this module owns that nobody else may:
 *   - **The dedupe key.** `communication|tool|scope|field|value`. Two emails
 *     saying "AF-102 is still Thursday" raise ONE proposal; a correction to Friday
 *     SUPERSEDES the pending Thursday proposal rather than sitting beside it
 *     (§27/§28). The value is in the key on purpose: a different value is a
 *     different decision for the PM, not a duplicate of the same one.
 *   - **Supersede, never mutate.** An approved argument set is frozen. New facts
 *     expire it and raise a new proposal, so what the PM approved is always what
 *     executes (§20).
 *   - **Truthful refusal.** Anything this module will not raise is a refusal with
 *     a reason — never a silently dropped finding.
 */

import { ipc } from '../ipc';
import { appError, appWarn } from '../../store/useLogStore';
import { diffUpdate } from '../updateDiff';
import { tauriAdapter } from '../tauriAdapter';
import { recordAtlasActivity } from '../atlasActivity';
import { isAwaitingResponse } from '../rfiStatus';
import { isTerminalStatus } from '../taskStatus';
import { projectAuthority } from '../projectLifecycle';
import type { AtlasActionProposal } from '../bindings';
import type { CommunicationActionType } from './capabilities';
import type { EntityType } from './types';

/** Which field a proposal changes. Part of the identity, never decoration. */
export type ProposalField = 'plannedDue' | 'plannedStart' | 'dueDate' | 'startDate' | 'status' | 'title';

export interface RaiseProposalInput {
  actionType: CommunicationActionType;
  projectId: string;
  communicationId: string;
  toolName: string;
  args: Record<string, unknown>;
  targetType: EntityType | '';
  targetId: string;
  field: ProposalField;
  /** A stable, human-meaningful value key (ISO date, status, normalized title). */
  valueKey: string;
  /** The verbatim excerpt that supports this. */
  evidence: string;
  /** ONE sentence for the card: why Atlas thinks this. */
  reason: string;
  /** The Activity item this belongs to, when there is one. */
  sourceActivityId?: string;
}

export interface RaiseProposalResult {
  created: boolean;
  /** The proposal that ended up carrying this action (new or already pending). */
  proposalId: string | null;
  /** Pending proposals this one replaced. */
  superseded: number;
  /** Why nothing was raised, when nothing was. */
  refused?: string;
}

/**
 * Structural identity of one proposed change.
 *
 * `scope` is the ROW for an update and the PROJECT for a creation, and `field`
 * is part of it so that a deliverable's planned START date cannot supersede a
 * pending proposal about its planned DUE date — two different decisions that
 * happen to share a row.
 */
export function communicationDedupeKey(input: {
  toolName: string;
  targetType: EntityType | '';
  targetId: string;
  projectId: string;
  field: ProposalField;
  valueKey: string;
}): string {
  const scope = input.targetType && input.targetId ? `${input.targetType}:${input.targetId}` : `project:${input.projectId}`;
  return `communication|${input.toolName}|${scope}|${input.field}|${input.valueKey}`.toLowerCase();
}

/** The prefix that identifies every proposal about one row + one field. */
function supersedePrefix(key: string): string {
  const parts = key.split('|');
  return `${parts.slice(0, 4).join('|')}|`;
}

/** Rows of one register, for revalidation and for the card's "Current" column. */
export async function fetchEntityRow(
  entityType: EntityType,
  projectId: string,
  entityId: string,
): Promise<any | null> {
  const channel =
    entityType === 'rfi'
      ? 'rfi:list'
      : entityType === 'deliverable'
        ? 'deliverable_list'
        : entityType === 'task'
          ? 'task:list'
          : 'risk:list';
  try {
    const rows = (await tauriAdapter.invoke<any[]>(channel, { projectId })) || [];
    return rows.find((r) => String(r?.id ?? '') === entityId) ?? null;
  } catch {
    return null;
  }
}

/**
 * Raise ONE proposal, superseding any pending proposal about the same field.
 *
 * Fire-and-forget is NOT used here: the caller needs to know whether the finding
 * produced a proposal, a supersede, or nothing, because "nothing" has to be
 * reported rather than inferred.
 */
export async function raiseCommunicationProposal(input: RaiseProposalInput): Promise<RaiseProposalResult> {
  const dedupeKey = communicationDedupeKey(input);
  const prefix = supersedePrefix(dedupeKey);
  const base: RaiseProposalResult = { created: false, proposalId: null, superseded: 0 };

  try {
    // ── Lifecycle authority, at the PRODUCER ──────────────────────────────
    //
    // A Frozen or Closed project produces no ambient proposals. This is the
    // distinction the release turns on: RECORDING EVIDENCE is not MANAGING A
    // PROJECT. The message is already in the ledger — it was ingested by the
    // provider read before anyone asked this question — and it stays there with
    // its analysis. What it does not do is become a proposed change for a
    // project Atlas has been told to leave alone.
    //
    // Refused rather than silently ignored, so the caller reports a deferral
    // instead of counting a proposal that never existed.
    const project = await tauriAdapter
      .invoke<any>('project:get', { id: input.projectId })
      .catch(() => null);
    if (project) {
      const authority = projectAuthority(project);
      if (!authority.canCreateProposal) {
        return {
          ...base,
          refused: `recording evidence only — the project is ${authority.reason === 'finished' ? 'archived, completed or cancelled' : authority.reason}`,
        };
      }
    }

    const existing =
      (await ipc.atlasProposal.list(undefined, undefined, 200, 'communication', prefix)) ?? [];

    // 1. Same field, same value → this message is SUPPORTING evidence for a
    //    decision that already exists. No second proposal; the excerpt is
    //    preserved on this communication's own analysis (§27).
    const sameValue = existing.find((p) => p.dedupeKey === dedupeKey);
    if (sameValue && (sameValue.status === 'pending' || sameValue.status === 'approved')) {
      return { ...base, proposalId: sameValue.id };
    }

    // 2. Same field, DIFFERENT value → the newer fact supersedes the pending one.
    //    A live PM decision is never silently rewritten (§28).
    for (const other of existing) {
      if (other.dedupeKey === dedupeKey) continue;
      if (other.status !== 'pending' && other.status !== 'approved') continue;
      const expired = await ipc.atlasProposal
        .expire(other.id, 'superseded by newer information')
        .catch(() => false);
      if (expired) {
        base.superseded += 1;
        recordAtlasActivity({
          eventType: 'communication.proposal_superseded',
          projectId: input.projectId,
          title: 'A proposed update was replaced by newer information',
          summary: other.reason || '',
          sourceType: 'communication',
          sourceId: input.communicationId,
          entityType: other.targetType,
          entityId: other.targetId,
          occurrenceId: `superseded:${other.id}`,
        });
      }
    }

    // 3. A TERMINAL row with this exact key (applied, declined, expired) must not
    //    swallow a NEW decision point: the PM answered once and the world has
    //    moved since, so the identity is occurrence-scoped by source message.
    //    Without this, `INSERT OR IGNORE` would silently drop a real proposal.
    let key = dedupeKey;
    if (sameValue && sameValue.status !== 'pending' && sameValue.status !== 'approved') {
      key = `${dedupeKey}|${input.communicationId}`.toLowerCase();
      const already = existing.find((p) => p.dedupeKey === key);
      if (already && (already.status === 'pending' || already.status === 'approved')) {
        return { ...base, proposalId: already.id };
      }
    }

    const created = await ipc.atlasProposal.create({
      sourceKind: 'communication',
      sourceCommunicationId: input.communicationId,
      projectId: input.projectId,
      actionType: input.actionType,
      toolName: input.toolName,
      toolArgs: input.args,
      reason: input.reason,
      evidenceText: input.evidence,
      targetType: input.targetType,
      targetId: input.targetId,
      sourceActivityId: input.sourceActivityId ?? '',
      dedupeKey: key,
    });

    // `INSERT OR IGNORE` returns the row holding the key either way; if it is not
    // OURS, something else already owns this identity and we must say so.
    if (!created || created.dedupeKey !== key) {
      return { ...base, proposalId: created?.id ?? null, refused: 'an identical proposal already exists' };
    }

    recordAtlasActivity({
      eventType: 'communication.proposal_created',
      projectId: input.projectId,
      title: 'Atlas found a possible project update',
      summary: input.reason,
      sourceType: 'communication',
      sourceId: input.communicationId,
      entityType: input.targetType,
      entityId: input.targetId,
      occurrenceId: `created:${created.id}`,
      metadata: { proposalId: created.id, actionType: input.actionType },
    });

    return { created: true, proposalId: created.id, superseded: base.superseded };
  } catch (e) {
    appError('[Communications]', 'Could not raise a communication proposal', {
      communicationId: input.communicationId,
      error: String(e),
    });
    return { ...base, refused: 'the proposal could not be recorded' };
  }
}

/**
 * Revalidate a communication proposal at approval time (§23).
 *
 * Between ingestion and approval the PM may have fixed it by hand. The proposal
 * must then EXPIRE with a truthful reason, never apply a regressive change — a
 * "close this RFI" proposal approved after the RFI was already closed must not
 * reopen the discussion by writing `answered` over `closed`.
 */
export async function revalidateCommunicationProposal(
  proposal: AtlasActionProposal,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!proposal.projectId) return { ok: false, reason: 'its project is no longer recorded' };
  const project = await tauriAdapter.invoke<any>('project:get', { id: proposal.projectId }).catch(() => null);
  if (!project) return { ok: false, reason: 'its project no longer exists' };

  // Lifecycle, re-read here as well as in `actionProposals.revalidateProposal`.
  // That caller checks it too, and the duplication is deliberate: this function
  // is exported and any future caller gets the gate for free, which is the
  // whole reason `projectAuthority` is a module rather than a line of code.
  const authority = projectAuthority(project);
  if (!authority.canApplyMutation) {
    return {
      ok: false,
      reason:
        authority.reason === 'frozen'
          ? 'the project was frozen after this was proposed'
          : authority.reason === 'closed'
            ? 'the project was closed after this was proposed'
            : 'the project was archived, completed or cancelled after this was proposed',
    };
  }

  let args: Record<string, any> = {};
  try {
    args = JSON.parse(proposal.toolArgs || '{}');
  } catch {
    return { ok: false, reason: 'its stored action was unreadable' };
  }

  // A creation has no current row to contradict it; the create path's own
  // duplicate guard is what catches a repeat, and the executor refuses a
  // title-only duplicate with `metadata.skipped`.
  if (proposal.targetType === '' || !proposal.targetId) return { ok: true };

  const row = await fetchEntityRow(proposal.targetType as EntityType, proposal.projectId, proposal.targetId);
  if (!row) return { ok: false, reason: 'the item this action was about no longer exists' };

  // An update that changes nothing is not an action — the SAME predicate every
  // other write path in the app uses.
  const verdict = diffUpdate(row, args, 'the item');
  if (verdict.isNoOp) return { ok: false, reason: verdict.message };

  // The proposed OUTCOME may already be true in a stronger form than the literal
  // comparison can see, which is the live case §23 is about.
  const semantic = semanticStaleness(proposal, row);
  if (semantic) return { ok: false, reason: semantic };

  return { ok: true };
}

/**
 * "Is the thing this proposal wanted already true?" — asked through the register's
 * OWN predicate rather than a second copy of its status vocabulary.
 */
function semanticStaleness(proposal: AtlasActionProposal, row: Record<string, any>): string | null {
  const status = String(row.status ?? '');

  if (proposal.actionType === 'mark_rfi_answered') {
    // `isAwaitingResponse` is the module that owns this meaning: an RFI that is
    // answered, closed or rejected is no longer waiting for anything, and writing
    // `answered` over `rejected` would be a regression. It takes a ROW
    // (`{ status }`), never a bare status string — hand it the string and it
    // reads `undefined` and reports every RFI as already finished.
    if (!isAwaitingResponse({ status })) {
      return `it is already ${status}`;
    }
  }

  if (proposal.actionType === 'update_task_status') {
    if (isTerminalStatus(status)) {
      return `the task is already ${status}`;
    }
  }

  return null;
}

/** Load the pending proposals a communication produced. */
export async function loadCommunicationProposals(options: {
  projectId?: string;
  status?: string;
  limit?: number;
} = {}): Promise<AtlasActionProposal[]> {
  try {
    return (
      (await ipc.atlasProposal.list(options.projectId, options.status ?? 'pending', options.limit ?? 100, 'communication')) ??
      []
    );
  } catch (e) {
    appWarn('[Communications]', 'Could not load communication proposals', { error: String(e) });
    return [];
  }
}

/** Expire ONE proposal with a reason the user can read. */
export async function expireCommunicationProposal(proposalId: string, reason: string): Promise<boolean> {
  try {
    return await ipc.atlasProposal.expire(proposalId, reason);
  } catch (e) {
    appError('[Communications]', 'Could not expire a proposal', { proposalId, error: String(e) });
    return false;
  }
}
