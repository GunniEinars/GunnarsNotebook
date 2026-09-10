/**
 * Vísitala — bringing a kostnaðaráætlun forward to a new price index.
 *
 * Every real Icelandic cost estimate is quoted at a stated building-cost index:
 * the live M-Hús Safnblað stamps "Vísitala: 129,5 / Dags: Ágúst 2026", the
 * previous revision "Vísitala: 128,7 / Mars 2026". Without that number a unit
 * rate cannot be compared to anything or carried forward, which is why the whole
 * "uppfært 2026" exercise was being done by hand in a new spreadsheet each time.
 *
 * `vísitala` appeared NOWHERE in this codebase before this module.
 *
 * **The arithmetic lives here, in TypeScript, and never in the model.** This is
 * `scheduling.ts`'s rule applied to money: a re-baseline is computed by a real
 * forward pass and refuses a cycle rather than inventing one, because a schedule
 * that looks authoritative and is wrong is worse than no schedule. The same is
 * true of 1.198.697.302 kr. on a Verkís tender document, only more so — an LLM
 * multiplying a rate across 515 rows is precisely where a silent error enters,
 * and the output is contractual.
 *
 * Pure: no IPC, no store, no side effects. Everything here is unit-testable.
 */

import type { EstimateDocument, EstimateRow, PriceIndexStamp } from '@/shared/types/estimate';

/**
 * The widest uplift this module will apply without being told twice.
 *
 * A building-cost index moves single-digit percentages a year. A factor outside
 * this band is almost always a data-entry error — typing `1295` for `129,5` is a
 * 10x factor, and applying it to a 1,2 milljarða estimate produces a number that
 * looks like a real tender and is off by an order of magnitude. Refusing is the
 * only safe direction: a rejected uplift costs a retype, an applied one costs a
 * wrong contract figure that nobody re-derives.
 */
export const MAX_UPLIFT_FACTOR = 3;
export const MIN_UPLIFT_FACTOR = 1 / MAX_UPLIFT_FACTOR;

/** An index older than this is worth flagging when the estimate is read. */
export const STALE_INDEX_DAYS = 180;

export interface UpliftRefusal {
  ok: false;
  /** Ends with the `wasApplied()` contract sentence — see `toolOutcome.ts`. */
  message: string;
}

export interface UpliftResult {
  ok: true;
  document: EstimateDocument;
  factor: number;
  from: PriceIndexStamp;
  to: PriceIndexStamp;
  /** How many rows had a money field rewritten. */
  changedRows: number;
  previousGrandTotal: number;
  newGrandTotal: number;
}

// ── Turning a stored row back into a document ────────────────────────────────

/**
 * A `cost_estimates` row carries the whole `EstimateDocument` as a `data_json`
 * string; the columns beside it (title, grandTotal, counts) are a denormalised
 * index for listing. Anything that wants the SHEETS has to unwrap it.
 *
 * This exists because three call sites had three different answers.
 * `VersionHistoryPanel` parsed `dataJson` correctly; `CostEstimatePanel`'s
 * "load estimate" handed the raw row straight to the store as an
 * `EstimateDocument`, so a loaded estimate had no `sheets` at all — the parse
 * viewer rendered nothing and the next save threw on `document.sheets.length`.
 * The tool layer needed a third. One owner, and the row's authoritative columns
 * win over anything stale inside the JSON.
 */
export function hydrateStoredEstimate(rowLike: any): EstimateDocument | null {
  if (!rowLike) return null;

  // Already a hydrated document (the store's in-progress import).
  if (Array.isArray(rowLike.sheets)) return rowLike as EstimateDocument;

  const raw = rowLike.dataJson ?? rowLike.data_json;
  if (typeof raw !== 'string' || !raw.trim()) return null;

  let doc: EstimateDocument;
  try {
    doc = JSON.parse(raw) as EstimateDocument;
  } catch {
    return null;
  }
  if (!doc || typeof doc !== 'object') return null;

  if (!Array.isArray(doc.sheets)) doc.sheets = [];
  if (!Array.isArray(doc.summaryTotals)) doc.summaryTotals = [];
  if (!Array.isArray(doc.validationFlags)) doc.validationFlags = [];
  if (!Array.isArray(doc.mappings)) doc.mappings = [];
  if (!doc.metadata || typeof doc.metadata !== 'object') doc.metadata = {};

  // The row's own columns are what every list and panel renders, so they are the
  // authority when the embedded JSON disagrees (an older save, a partial write).
  if (typeof rowLike.id === 'string') doc.id = rowLike.id;
  if (typeof rowLike.title === 'string' && rowLike.title) doc.title = rowLike.title;
  if (typeof rowLike.grandTotal === 'number') doc.grandTotal = rowLike.grandTotal;
  if (typeof rowLike.projectId === 'string') doc.projectId = rowLike.projectId;

  return doc;
}

// ── Reading and writing the stamp ────────────────────────────────────────────

export function readIndexStamp(doc: EstimateDocument | null | undefined): PriceIndexStamp | null {
  const raw = doc?.metadata?.priceIndex;
  if (!raw || typeof raw.value !== 'number' || !Number.isFinite(raw.value) || raw.value <= 0) {
    return null;
  }
  return raw;
}

/** Non-mutating: returns a copy carrying the stamp. */
export function withIndexStamp(doc: EstimateDocument, stamp: PriceIndexStamp): EstimateDocument {
  return { ...doc, metadata: { ...doc.metadata, priceIndex: stamp } };
}

// ── The factor ───────────────────────────────────────────────────────────────

/**
 * `to / from`, or null when either side is unusable.
 *
 * Deliberately returns null rather than 1 for a bad input. Returning 1 would
 * "succeed" while changing nothing, and the caller would report an uplift that
 * never happened — the `wasApplied()` failure, in arithmetic form.
 */
export function upliftFactor(from: number, to: number): number | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  if (from <= 0 || to <= 0) return null;
  return to / from;
}

export function isPlausibleFactor(factor: number): boolean {
  return factor >= MIN_UPLIFT_FACTOR && factor <= MAX_UPLIFT_FACTOR;
}

// ── Applying it ──────────────────────────────────────────────────────────────

/**
 * Rewrite one row's money at `factor`.
 *
 * `lineTotal` is RE-DERIVED from `quantity × unitPrice` whenever both are
 * present, rather than scaled. Scaling a stored product carries forward any
 * error already in it, and these workbooks demonstrably contain rows where the
 * product does not match the factors (a hand-edited cell, a merged row). Where
 * there is no quantity/rate pair to re-derive from — a lump-sum or a section
 * subtotal — the stored total is scaled, which is the only thing available.
 */
function upliftRow(row: EstimateRow, factor: number): { row: EstimateRow; changed: boolean } {
  const hasRate = typeof row.unitPrice === 'number' && Number.isFinite(row.unitPrice);
  const hasQty = typeof row.quantity === 'number' && Number.isFinite(row.quantity);
  const hasTotal = typeof row.lineTotal === 'number' && Number.isFinite(row.lineTotal);

  if (!hasRate && !hasTotal) return { row, changed: false };

  const next: EstimateRow = { ...row };
  let changed = false;

  if (hasRate) {
    next.unitPrice = (row.unitPrice as number) * factor;
    changed = true;
  }

  if (hasRate && hasQty) {
    next.lineTotal = (next.unitPrice as number) * (row.quantity as number);
    changed = true;
  } else if (hasTotal) {
    next.lineTotal = (row.lineTotal as number) * factor;
    changed = true;
  }

  return { row: next, changed };
}

/**
 * Bring a whole document onto a new index.
 *
 * Refuses — never guesses — when:
 *   - the document carries no source index (you cannot uplift from an unknown
 *     base; assuming 100 would silently rescale a contract figure),
 *   - the target index is missing or non-positive,
 *   - the resulting factor is outside the plausible band (see MAX_UPLIFT_FACTOR).
 *
 * Quantities are never touched. An index moves prices, not scope — if the
 * magntaka changed, that is a new take-off, not a re-indexing, and conflating
 * the two is exactly what makes a version-to-version delta unexplainable.
 */
export function applyPriceIndex(
  doc: EstimateDocument,
  target: PriceIndexStamp,
  now: number = Date.now()
): UpliftResult | UpliftRefusal {
  const from = readIndexStamp(doc);
  if (!from) {
    return {
      ok: false,
      message:
        'That estimate does not record the vísitala its rates are quoted at, so there is no base to bring them forward from. ' +
        'Set the current index on it first (Kostnaðaráætlun tab → Vísitala), then re-index. Nothing was changed.',
    };
  }

  if (typeof target?.value !== 'number' || !Number.isFinite(target.value) || target.value <= 0) {
    return {
      ok: false,
      message: `"${String(target?.value)}" is not a usable vísitala — it must be a positive number such as 129.5. Nothing was changed.`,
    };
  }

  const factor = upliftFactor(from.value, target.value);
  if (factor === null) {
    return {
      ok: false,
      message: `Cannot compute an uplift from ${from.value} to ${target.value}. Nothing was changed.`,
    };
  }

  if (!isPlausibleFactor(factor)) {
    return {
      ok: false,
      message:
        `Refusing to re-index from ${from.value} to ${target.value}: that is a factor of ${factor.toFixed(2)}, ` +
        `outside the ${MIN_UPLIFT_FACTOR.toFixed(2)}–${MAX_UPLIFT_FACTOR} band a building-cost index moves in. ` +
        'This is almost always a typo (1295 for 129,5). Check the figure against Hagstofan and try again. Nothing was changed.',
    };
  }

  let changedRows = 0;
  const sheets = doc.sheets.map((sheet) => ({
    ...sheet,
    rows: sheet.rows.map((row) => {
      const { row: next, changed } = upliftRow(row, factor);
      if (changed) changedRows++;
      return next;
    }),
  }));

  const summaryTotals = doc.summaryTotals.map((s) => ({ ...s, total: s.total * factor }));
  const previousGrandTotal = doc.grandTotal ?? 0;
  const newGrandTotal = previousGrandTotal * factor;

  const history = [
    ...(doc.metadata.priceIndexHistory ?? []),
    { from, to: target, factor, appliedAt: now },
  ];

  return {
    ok: true,
    factor,
    from,
    to: target,
    changedRows,
    previousGrandTotal,
    newGrandTotal,
    document: {
      ...doc,
      sheets,
      summaryTotals,
      grandTotal: newGrandTotal,
      metadata: { ...doc.metadata, priceIndex: target, priceIndexHistory: history },
    },
  };
}

// ── Staleness and display ────────────────────────────────────────────────────

export function indexAgeDays(stamp: PriceIndexStamp | null, now: number = Date.now()): number | null {
  if (!stamp?.date) return null;
  const t = Date.parse(stamp.date);
  if (!Number.isFinite(t)) return null;
  return Math.floor((now - t) / 86_400_000);
}

export function isStaleIndex(stamp: PriceIndexStamp | null, now: number = Date.now()): boolean {
  const age = indexAgeDays(stamp, now);
  return age !== null && age > STALE_INDEX_DAYS;
}

/**
 * One line describing the index, for a model prompt or a panel caption.
 *
 * Never `Intl` — see `currencyFormat.ts`. A trimmed-ICU WebView2 does not throw,
 * it silently renders the machine locale, and this string ends up on a document
 * that goes to a client.
 */
export function formatIndexStamp(stamp: PriceIndexStamp | null): string {
  if (!stamp) return 'no vísitala recorded';
  const value = String(stamp.value).replace('.', ',');
  const parts = [`vísitala ${value}`];
  if (stamp.date) parts.push(stamp.date);
  if (stamp.label) parts.push(stamp.label);
  if (stamp.source) parts.push(stamp.source);
  return parts.join(' · ');
}
