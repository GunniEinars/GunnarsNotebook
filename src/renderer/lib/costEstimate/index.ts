/**
 * Cost estimate computation — the deterministic half of the kostnaðaráætlun.
 *
 * Everything here is pure TypeScript with no IPC and no React, for the reason
 * `scheduling.ts` is: this is contractual money, and the arithmetic must be
 * code that can be unit-tested, not a model that can be plausible. Atlas reads
 * these results and explains them; it never computes them.
 */

export {
  MAX_UPLIFT_FACTOR,
  MIN_UPLIFT_FACTOR,
  STALE_INDEX_DAYS,
  readIndexStamp,
  withIndexStamp,
  upliftFactor,
  isPlausibleFactor,
  applyPriceIndex,
  indexAgeDays,
  isStaleIndex,
  formatIndexStamp,
  hydrateStoredEstimate,
} from './priceIndex';
export type { UpliftResult, UpliftRefusal } from './priceIndex';

export { diffEstimates, normalizeCode, rowKey } from './diff';
export type { EstimateDiff, DiffRow, DiffKind, DiffAttribution, DiffOptions } from './diff';

export { reconcileEstimate } from './reconcile';
export type {
  ReconcileInput,
  ReconcileResult,
  ReconcileFinding,
  FindingSeverity,
  ChangeOrderLike,
} from './reconcile';
