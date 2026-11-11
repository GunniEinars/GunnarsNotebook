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

/**
 * Should the tool-follow-up loop take another step?
 *
 * This is the ONE decision behind the loop's `break`, extracted so the compound
 * file case is testable. The live 2026-11-10 failure: a Word+PDF+Excel request
 * produced a prose answer and NO tool call on the first leg; the loop's
 * `executedToolCalls.length > 0` entry guard then ended the turn and the files
 * were never produced. An outstanding FILE request is its own reason to enter
 * the loop, and a completed Word document does not satisfy an outstanding PDF or
 * workbook.
 */
export interface ToolLoopNeedsFollowUpInput {
  executedToolCount: number;
  hasOutstandingFileRequest: boolean;
  retrievalNeedsFollowUp: boolean;
  hasCreateResult: boolean;
}

export function toolLoopNeedsFollowUp(input: ToolLoopNeedsFollowUpInput): boolean {
  const canEnter = input.executedToolCount > 0 || input.hasOutstandingFileRequest;
  if (!canEnter) return false;
  // A read needs a synthesis/next action; a create normally ends the loop. An
  // outstanding requested file is the exception that keeps it open.
  if (input.hasCreateResult && !input.hasOutstandingFileRequest) return false;
  return input.retrievalNeedsFollowUp || input.hasOutstandingFileRequest;
}

/**
 * The PROPOSAL obligation for the tool follow-up loop (2026-11-07).
 *
 * The capability router can settle that a turn asks for a reviewable PLAN, but
 * a grounding read is not the plan. Measured live on the real DeepSeek route:
 * "Gerðu mér hagnýta verkefnaáætlun …" ran three document searches, then the
 * follow-up returned the raw search blocks and never called
 * `propose_canonical_records`. The user asked for tasks and got a document dump;
 * "Búðu þau til" then had no proposal set to apply.
 *
 * This mirrors the document obligation beside it: the application's decision
 * (the router settled a proposal turn) is restated at the only point where the
 * model can still act on it. It grants nothing — the proposal tool is a read,
 * and acceptance is still a separate explicit turn.
 */
export function proposalFollowUpObligation(
  capabilityTarget: string | undefined,
  executedToolNames: readonly string[],
): string {
  if (capabilityTarget !== 'propose_canonical_records') return '';
  if (executedToolNames.includes('propose_canonical_records')) return '';
  return (
    '\n\nThe user asked for a PLAN of proposed records, and the plan has NOT been proposed yet. ' +
    'Do NOT answer with a summary of the records you read. ' +
    'Call `propose_canonical_records` NOW with the complete set of proposed items; ' +
    'the user reviews and approves that set in a later turn.'
  );
}

/**
 * The follow-up tool subset for a PROPOSAL turn (2026-11-07).
 *
 * A prompt instruction is advisory; the provider's native schema is the set the
 * model can actually choose from. After a plan turn has grounded itself, the
 * only action the application still needs is the proposal, so the follow-up is
 * offered that one schema. This is not a new authority: the proposal tool is a
 * read, and the user's approval remains a separate turn. It is narrowed, never
 * widened; a filtered result of zero falls back to the full set rather than
 * starving the model.
 */
export function toolsForProposalFollowUp<T extends { function?: { name?: string } }>(
  capabilityTarget: string | undefined,
  tools: readonly T[],
): T[] {
  if (capabilityTarget !== 'propose_canonical_records') return [...tools];
  const narrowed = tools.filter((t) => t.function?.name === 'propose_canonical_records');
  return narrowed.length > 0 ? narrowed : [...tools];
}

/**
 * The `tool_choice` for a PROPOSAL follow-up (2026-11-07).
 *
 * A prompt obligation is advisory, and a provider that decides to answer a plan
 * request with prose has ignored it — measured live on DeepSeek Direct: the
 * proposal-only schema was offered, the obligation was stated, and the follow-up
 * still returned raw search text. Naming the function in the request is the
 * mechanism the provider actually honours. It is safe because the named tool is
 * a READ that stores a PROPOSAL SET: creating rows is still a separate, explicit
 * user approval. Returns `undefined` (⇒ `auto`) unless the proposal schema is
 * actually offered, so a provider is never sent a choice it cannot satisfy.
 */
export function proposalToolChoiceForFollowUp<T extends { function?: { name?: string } }>(
  capabilityTarget: string | undefined,
  tools: readonly T[],
): 'required' | undefined {
  if (capabilityTarget !== 'propose_canonical_records') return undefined;
  if (!tools.some((t) => t.function?.name === 'propose_canonical_records')) return undefined;
  // `required` rather than a NAMED function: the follow-up offers ONLY the
  // proposal schema, so requiring a call forces exactly that tool. Measured live
  // 2026-11-07: DeepSeek Direct accepted a named `tool_choice` with thinking
  // disabled and still answered in prose; `required` is the stronger form the
  // OpenAI-compatible contract defines for "must call one of these tools".
  return 'required';
}
