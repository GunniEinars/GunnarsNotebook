/**
 * The ONE bounded Atlas tool-follow-up loop budget.
 *
 * Production's chat turn makes an INITIAL model call, dispatches the tool calls
 * it carried, and then gives the model up to `MAX_TOOL_ITERATIONS` FOLLOW-UP
 * generations to act on those results (`agentController.ts`, PHASE 3). That is
 * at most `1 + MAX_TOOL_ITERATIONS` model generations for one turn, and it is
 * what makes a multi-step `read → read → write` workflow legitimate rather than
 * an error: each iteration is ONE model call on the previous leg's results, not
 * a retry of anything.
 *
 * The capability runner measures the SAME shape, so it must read the SAME bound.
 * A runner stricter than production reports a false negative for a model that
 * would have finished under the real contract; a runner looser than production
 * invents capability. ONE constant, imported by both, so the two cannot drift.
 *
 * This is a budget, never a retry policy: it grants no model-specific allowance,
 * no semantic retry, and no extra opportunity beyond what production itself has.
 */
export const MAX_TOOL_ITERATIONS = 3;

/**
 * Production's wall-clock bound for the same loop (`agentController.ts`). The
 * capability runner bounds each leg individually by its own timeout, so it does
 * not need this; it is kept here so the two production numbers have ONE home.
 */
export const TOOL_LOOP_TIME_BUDGET_MS = 90_000;
