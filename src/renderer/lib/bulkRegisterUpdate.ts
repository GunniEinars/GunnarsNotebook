/**
 * Applying one change to many selected register rows, and reporting honestly.
 *
 * The four registers (RFI, Fylgibréf, Breytingar, Áhætta) all grew a multi-select
 * banner whose only action was DELETE. Changing the status of a batch — closing
 * six answered RFIs, marking four transmittals superseded — meant opening each
 * row in turn, which is why it did not get done.
 *
 * The reason this is a module and not four `for` loops is the reporting. Two
 * incidents in this codebase came from a batch that lied about its own outcome:
 * Catch-Up's "Accept All" cleared its queue whether or not the items were
 * created, and `restore` counted a rejected row as "already present" — 1,444 of
 * them on the real database. A partial failure is the normal case here (one row
 * deleted underneath you, one FK refusal) and it must be visible.
 *
 * So: every row is attempted, failures never abort the rest, and the caller is
 * told exactly how many of each — never "done" when some did not land.
 */

export interface BulkOutcome {
  total: number;
  succeeded: number;
  failed: number;
  /** One example failure, kept so the toast can say WHY rather than just "failed". */
  firstError?: string;
  /** Ids that did not land, so a caller can keep them selected for a retry. */
  failedIds: string[];
}

/**
 * Run `apply` over every id, continuing past failures.
 *
 * Deliberately sequential: these are IPC round-trips into SQLite, and firing
 * twenty at once buys nothing while making the failure attribution murkier.
 */
export async function applyToSelection(
  ids: Iterable<string>,
  apply: (id: string) => Promise<unknown>
): Promise<BulkOutcome> {
  const list = [...ids];
  const out: BulkOutcome = { total: list.length, succeeded: 0, failed: 0, failedIds: [] };

  for (const id of list) {
    try {
      await apply(id);
      out.succeeded++;
    } catch (err) {
      out.failed++;
      out.failedIds.push(id);
      if (!out.firstError) {
        out.firstError = err instanceof Error ? err.message : String(err);
      }
    }
  }
  return out;
}

/** True when every attempt landed — the only case a caller may report as a plain success. */
export function fullySucceeded(outcome: BulkOutcome): boolean {
  return outcome.total > 0 && outcome.failed === 0;
}

/**
 * One sentence describing a partial outcome, for a toast.
 *
 * Returns null when everything succeeded — the caller has a better success
 * message than this one, and should use it.
 */
export function describePartialFailure(outcome: BulkOutcome): string | null {
  if (outcome.failed === 0) return null;
  if (outcome.succeeded === 0) {
    return outcome.firstError
      ? `None of the ${outcome.total} could be updated: ${outcome.firstError}`
      : `None of the ${outcome.total} could be updated.`;
  }
  return outcome.firstError
    ? `${outcome.succeeded} of ${outcome.total} updated — ${outcome.failed} failed: ${outcome.firstError}`
    : `${outcome.succeeded} of ${outcome.total} updated — ${outcome.failed} failed.`;
}
