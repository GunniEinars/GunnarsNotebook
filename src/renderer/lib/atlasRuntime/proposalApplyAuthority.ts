/**
 * The grants a task-proposal APPLY turn may carry.
 *
 * ONE coordinator grant covers the bounded `apply_workflow_proposals` call.
 * Existing-row UPDATE items are separate, bounded writes: each gets its own
 * single-record grant for exactly the canonical task the app resolved and
 * exactly the fields the user reviewed. An update carrying a review problem
 * gets no grant, so the executor refuses it instead of the app trusting a
 * "should be fine" decision.
 *
 * This is a BUILDER for the existing `ResolvedWriteGrant` shape — not a second
 * authority system. The grants are still minted by the controller from the
 * APP-recorded proposal set and consumed by the ONE executor.
 */

import type { ResolvedWriteGrant } from './mutationAuthority';
import type { ProposalSet } from './workflowContinuity';

export interface ProposalClauseProvenance {
  clause: string;
  instruction: string;
  start: number;
  end: number;
}

export function buildProposalApplyGrants(
  set: Pick<ProposalSet, 'setId' | 'kind' | 'items'>,
  itemIds: readonly string[],
  clause: ProposalClauseProvenance
): ResolvedWriteGrant[] {
  if (set.kind !== 'task') return [];
  const grants: ResolvedWriteGrant[] = [
    {
      operation: 'create',
      family: 'task',
      register: 'task',
      cardinality: 'batch',
      batch: {
        tool: 'apply_workflow_proposals',
        maxItems: itemIds.length,
        setId: set.setId,
        itemIds: [...itemIds],
      },
      clauseProvenance: clause,
    },
  ];
  for (const item of set.items) {
    if (item.action !== 'update') continue;
    if (!itemIds.includes(item.itemId)) continue;
    if ((item.reviewProblems?.length ?? 0) > 0) continue;
    if (!item.targetId) continue;
    const allowedFields = Object.keys(item.payload ?? {});
    if (allowedFields.length === 0) continue;
    grants.push({
      operation: 'update',
      family: 'task',
      register: 'task',
      exactTargetId: item.targetId,
      ...(item.targetName ? { targetName: item.targetName } : {}),
      allowedFields,
      cardinality: 'single',
      clauseProvenance: clause,
    });
  }
  return grants;
}
