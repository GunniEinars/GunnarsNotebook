/**
 * Does the cost estimate agree with the rest of the project record?
 *
 * The estimate, the project budget and the change-order register are three
 * statements about the same money, maintained in three places, and nothing ever
 * compared them. On the live M-Hús pair the estimate moved −78.287.902 kr. of
 * scope between revisions; whether a change order exists to account for that is
 * exactly the question a PM gets asked in a fundur and currently has to answer
 * from memory.
 *
 * This module only COMPARES. It never edits a row, never decides which of the
 * three is right, and deliberately returns findings rather than a verdict — the
 * numbers legitimately disagree for good reasons (a budget set before design, a
 * CO raised but not yet approved), and an assistant that "corrects" one of them
 * would be destroying the discrepancy that carries the information.
 *
 * Pure: no IPC. Callers pass the rows in.
 */

import { isPendingChangeOrder } from '../registerStatus';
import { formatCurrency } from '../currencyFormat';

export type FindingSeverity = 'info' | 'watch' | 'action';

export interface ReconcileFinding {
  severity: FindingSeverity;
  /** Stable identifier for the rule, so a caller can suppress or test one. */
  code:
    | 'no_estimate'
    | 'no_budget'
    | 'estimate_over_budget'
    | 'estimate_under_budget'
    | 'pending_co_exposure'
    | 'approved_co_not_in_budget'
    | 'scope_move_unexplained'
    | 'stale_index';
  message: string;
}

export interface ChangeOrderLike {
  id?: string;
  coNumber?: string;
  title?: string;
  status?: string | null;
  costImpact?: number | null;
}

export interface ReconcileInput {
  projectName?: string;
  /** `projects.budget`. Null when never set. */
  budget?: number | null;
  /** Grand total of the current estimate. */
  estimateTotal?: number | null;
  /** Unexplained scope movement from `diffEstimates(...).attribution.scopeDelta`. */
  scopeDelta?: number | null;
  changeOrders?: ChangeOrderLike[];
  /** From `isStaleIndex()`. */
  indexIsStale?: boolean;
  indexLabel?: string;
}

export interface ReconcileResult {
  budget: number | null;
  estimateTotal: number | null;
  /** Sum of costImpact across settled-and-approved COs. */
  approvedCoTotal: number;
  /** Sum across COs still awaiting a decision — money that may yet land. */
  pendingCoTotal: number;
  /** budget + approvedCoTotal: what the project is actually authorised to spend. */
  authorisedTotal: number | null;
  /** estimateTotal − authorisedTotal. Positive = the estimate exceeds authority. */
  variance: number | null;
  variancePercent: number | null;
  findings: ReconcileFinding[];
}

/** Materiality floor — below this a variance is rounding, not news. */
const MATERIAL_ISK = 1_000_000;
const MATERIAL_PERCENT = 2;

function num(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export function reconcileEstimate(input: ReconcileInput): ReconcileResult {
  const cos = input.changeOrders ?? [];

  // `isPendingChangeOrder` owns "still awaiting a decision" — never a string
  // compare here. An unknown status counts as pending, the same asymmetry the
  // register predicates settle on everywhere else.
  const pending = cos.filter((co) => isPendingChangeOrder(co));
  const approved = cos.filter(
    (co) => String(co.status ?? '').trim().toLowerCase() === 'approved'
  );

  const approvedCoTotal = approved.reduce((s, co) => s + num(co.costImpact), 0);
  const pendingCoTotal = pending.reduce((s, co) => s + num(co.costImpact), 0);

  const budget = typeof input.budget === 'number' && Number.isFinite(input.budget) ? input.budget : null;
  const estimateTotal =
    typeof input.estimateTotal === 'number' && Number.isFinite(input.estimateTotal)
      ? input.estimateTotal
      : null;

  const authorisedTotal = budget === null ? null : budget + approvedCoTotal;
  const variance = estimateTotal === null || authorisedTotal === null ? null : estimateTotal - authorisedTotal;
  const variancePercent =
    variance === null || !authorisedTotal ? null : (variance / authorisedTotal) * 100;

  const findings: ReconcileFinding[] = [];
  const isk = (n: number) => formatCurrency(n, 'ISK');

  if (estimateTotal === null) {
    findings.push({
      severity: 'info',
      code: 'no_estimate',
      message: 'No cost estimate is recorded for this project, so there is nothing to reconcile against the budget.',
    });
  }

  if (budget === null) {
    findings.push({
      severity: 'watch',
      code: 'no_budget',
      message:
        'This project has no budget set, so an estimate cannot be checked against it. ' +
        'Set the budget on the project to make variance meaningful.',
    });
  }

  if (variance !== null && variancePercent !== null) {
    const material = Math.abs(variance) >= MATERIAL_ISK || Math.abs(variancePercent) >= MATERIAL_PERCENT;
    if (material && variance > 0) {
      findings.push({
        severity: 'action',
        code: 'estimate_over_budget',
        message:
          `The estimate is ${isk(variance)} (${variancePercent.toFixed(1)}%) ABOVE the authorised total ` +
          `(budget ${isk(budget as number)} + ${isk(approvedCoTotal)} of approved change orders). ` +
          'Either the budget needs revising or scope needs taking out.',
      });
    } else if (material && variance < 0) {
      findings.push({
        severity: 'info',
        code: 'estimate_under_budget',
        message:
          `The estimate is ${isk(Math.abs(variance))} (${Math.abs(variancePercent).toFixed(1)}%) below the authorised total — ` +
          'headroom, unless the estimate is missing scope.',
      });
    }
  }

  if (pendingCoTotal !== 0) {
    findings.push({
      severity: 'watch',
      code: 'pending_co_exposure',
      message:
        `${pending.length} change order(s) worth ${isk(pendingCoTotal)} are still awaiting a decision. ` +
        'That money is not in the authorised total yet and would move the variance if approved.',
    });
  }

  // The finding this module was built for: a scope movement between estimate
  // revisions with no change order to account for it.
  const scopeDelta = input.scopeDelta;
  if (typeof scopeDelta === 'number' && Number.isFinite(scopeDelta) && Math.abs(scopeDelta) >= MATERIAL_ISK) {
    const covered = Math.abs(approvedCoTotal + pendingCoTotal);
    const uncovered = Math.abs(scopeDelta) - covered;
    if (uncovered >= MATERIAL_ISK) {
      findings.push({
        severity: 'action',
        code: 'scope_move_unexplained',
        message:
          `The estimate moved ${isk(scopeDelta)} for reasons the vísitala does not explain, but only ` +
          `${isk(covered)} of change orders exist to account for it — ${isk(uncovered)} unexplained. ` +
          'Either a change order is missing, or the movement is a design change that has not been raised commercially.',
      });
    }
  }

  if (input.indexIsStale) {
    findings.push({
      severity: 'watch',
      code: 'stale_index',
      message:
        `The estimate's rates are quoted at ${input.indexLabel ?? 'an old vísitala'}, which is more than six months old. ` +
        'Re-index it before quoting the total to anyone.',
    });
  }

  return {
    budget,
    estimateTotal,
    approvedCoTotal,
    pendingCoTotal,
    authorisedTotal,
    variance,
    variancePercent,
    findings,
  };
}
