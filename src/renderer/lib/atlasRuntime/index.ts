/**
 * The Atlas turn runtime — the work the app does so the model does not have to.
 *
 * Atlas is one identity across three pipelines, but the pipelines are different
 * machines. Local is a 4B on CPU where the cost is prefill and the failure mode
 * is silence. Cloud is fast, context is effectively free, and the cost is rate
 * limit. Hybrid is not a third personality — it is a router, and it is only as
 * good as its routing function.
 *
 * This module makes the difference explicit and computable, before inference:
 *
 *   intent.ts          what is this turn about?          (pure, bilingual)
 *   routing.ts         which model should run it?        (pure)
 *   toolSelection.ts   which tools does it need?         (pure)
 *   entityPreflight.ts what did the user already name?   (IPC, resolves ids)
 *
 * The organising principle: **the agent runtime lives in software wherever
 * software can be certain, and in the model only where judgement is genuinely
 * required.** That is already why `scheduling.ts`, `costEstimate/` and
 * `targetResolution.ts` work; this extends it to the turn itself.
 */

export {
  classifyTurn,
  extractReferences,
  detectLanguage,
  groupKeysFor,
  hasExplicitWriteRequest,
  isReviewOnlyTurn,
  REGISTERS,
  CLAIMED_GROUP_KEYS,
} from './intent';
export type { TurnIntent, TurnVerb, WriteKind, RegisterId } from './intent';

export {
  routeTurn,
  scoreForCloud,
  shouldEscalateAfterLocal,
  CLOUD_SIGNAL_WEIGHTS,
  CLOUD_THRESHOLD,
  INTERACTIVE_TTF_BUDGET_MS,
  MIN_LATENCY_SAMPLES,
} from './routing';
export type { RoutingDecision, RoutingInput, ExecutionTarget } from './routing';

export { selectTools, applyWriteKindConstraint, FLOOR_TOOLS, MIN_TOOLS } from './toolSelection';
export type { ToolSelection, SelectionOptions } from './toolSelection';

export { preflightEntities, renderPreflight, preflightProject, renderProjectPreflight } from './entityPreflight';

export {
  deriveTurnMutationPolicy,
  isProjectScopedTool,
  reviewTurnRefusal,
} from './turnPolicy';
export type { TurnMutationPolicy } from './turnPolicy';

export {
  checkTurnClaim,
  fabricationNotice,
  unfulfilledIntentNotice,
  unattemptedWriteNotice,
  isWriteTool,
} from './claimCheck';
export type { ClaimVerdict, ClaimCheckInput } from './claimCheck';
export type { ResolvedEntity, ResolvedProject, ProjectScopeState } from './entityPreflight';
