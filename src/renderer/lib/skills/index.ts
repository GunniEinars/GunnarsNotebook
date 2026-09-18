/**
 * Registers the built-in Skills once, at import time. Importing this module
 * (from `toolExecutor.ts` and `intentRunner.ts`, the two callers of `runSkill`)
 * is what makes the registry non-empty — there is no dynamic loader.
 */

import { registerSkill } from './registry';
import { deadlineReviewSkill } from './deadlineReview';
import { rfiImpactReviewSkill } from './rfiImpactReview';

registerSkill(deadlineReviewSkill);
registerSkill(rfiImpactReviewSkill);

export { runSkill } from './executor';
export { getSkill, listSkills } from './registry';
export type { SkillDefinition, SkillExecutionContext, SkillExecutionResult, SkillErrorCode, SkillScope, SkillExecutionMode, SkillSource } from './types';
export { deadlineReviewSkill, renderDeadlineReview } from './deadlineReview';
export type { DeadlineReviewInput, DeadlineReviewOutput, DeadlineFinding } from './deadlineReview';
export { rfiImpactReviewSkill, renderRfiImpactReview } from './rfiImpactReview';
export type { RfiImpactReviewInput, RfiImpactReviewOutput, RfiImpactFinding } from './rfiImpactReview';
