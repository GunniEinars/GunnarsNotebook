/**
 * Binding a destructive confirmation to an EXACT canonical target.
 *
 * A delete proposal used to store only the model's raw arguments. Replying
 * "yes" re-ran the executor with those arguments, so the row was re-selected at
 * confirm time: a title that had become ambiguous, or a second row created in
 * between, could send the confirmed delete to a different row — or, on an
 * explicit id, to whatever `toolExecutor` chose to resolve that id against. The
 * confirmation was authority to run an OPERATION, not to run it against the row
 * the user was actually shown.
 *
 * The snapshot below is resolved BEFORE the confirmation is presented, and the
 * confirmation text is generated from it. A "yes" then executes exactly that
 * canonical id — the model's original arguments and anything supplied on the
 * confirmation turn are ignored for target selection. The executor still
 * re-verifies the row exists, re-checks lifecycle authority and reads the row
 * back, so a row deleted or a project frozen between the two turns refuses
 * rather than reporting a false success.
 */
export interface ConfirmationTarget {
  /** The destructive tool this proposal will run, e.g. `delete_rfi`. */
  tool: string;
  /** The resolved canonical row id — the ONLY target the confirmation may execute. */
  id: string;
  /** The resolved row's project, when it has one. */
  projectId?: string;
  /** The human label the confirmation names (reference/title). */
  label: string;
  /** When the target was resolved, for diagnostics. */
  resolvedAt: number;
}

/** The stored shape of one pending destructive proposal. */
export interface PendingDestructiveProposal {
  action: string;
  parameters: Record<string, any>;
  proposedAt: number;
  description: string;
  resolvedTarget?: ConfirmationTarget;
}

/**
 * The arguments a confirmed destructive proposal executes with.
 *
 * When a canonical target was resolved, the id the user was SHOWN is the only
 * thing that survives — never the model's original args, never anything the
 * confirmation turn contains. Without a snapshot (a non-destructive proposal,
 * or a legacy one) the original arguments are forwarded, exactly as before; the
 * delete contract re-resolves and verifies them, so the behaviour is unchanged.
 */
export function confirmedExecutionArgs(proposal: {
  resolvedTarget?: ConfirmationTarget;
  parameters?: Record<string, any>;
}): Record<string, any> {
  if (proposal.resolvedTarget) {
    return { id: proposal.resolvedTarget.id };
  }
  return proposal.parameters ?? {};
}
