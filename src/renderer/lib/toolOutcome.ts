/**
 * Did a tool call actually change anything?
 *
 * Confirmations are composed from the REQUEST — "due → 2026-09-10" is the date
 * that was asked for, not one that was written — so this predicate is the only
 * thing standing between a refused write and a sentence claiming it happened.
 *
 * From a live Ölgerðin re-baseline: twelve `update_task` calls carried invented
 * ids. The resolver refused every one and nothing was written to the wrong row,
 * but the user still read twelve lines of
 *
 *   "task" updated (status → todo, due → 2026-09-10). No task matching
 *   "task_olgerdin_008". … Nothing was changed.
 *
 * because the confirmation builder never asked whether the tool had succeeded.
 *
 * Pure by design — no imports — so the rule is unit-testable without dragging in
 * the 4,000-line controller it serves.
 */

/**
 * Prefixes the tool handlers use to report a failure without throwing.
 * `update_risk` with no id returns `{ content: 'Error: id is required.' }` — a
 * plain string, no exception, no flag.
 */
const FAILURE_PREFIXES = ['error', 'failed', 'execution failed', 'could not', 'unable to', '✗', '⚠'];

/**
 * Two signals, structural first:
 *   • `notApplied` — set by every write that resolved no row and refused;
 *     `isError` / `skipped` — already used by the alert gate and failure paths.
 *   • the text conventions the executor has always used — a failure prefix, or
 *     the resolver's closing "Nothing was changed." — so handlers written before
 *     the metadata flag existed are covered too.
 *
 * The resolver's refusals are why the text check cannot be prefix-only: "No task
 * matching …", "No task with id … exists here" and "I need to know which task to
 * update" all begin with an ordinary word. The autonomous action log used a
 * prefix-only test and therefore recorded every refused write as a success.
 *
 * Unknown shapes count as applied: a missing confirmation on a successful write
 * is a worse failure than a slightly redundant one.
 */
export function wasApplied(
  toolResultText: string,
  metadata?: Record<string, unknown>
): boolean {
  if (metadata?.notApplied === true || metadata?.isError === true || metadata?.skipped === true) {
    return false;
  }
  const text = (toolResultText || '').trim();
  if (!text) return true;

  const lower = text.toLowerCase();
  if (FAILURE_PREFIXES.some((p) => lower.startsWith(p))) return false;

  // The resolver's own wording, which no prefix test can catch.
  return !text.includes('Nothing was changed.') && !/^I need to know which /.test(text);
}
