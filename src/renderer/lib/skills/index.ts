/**
 * Registers the built-in Skills once, at import time. Importing this module
 * (from `toolExecutor.ts` and `intentRunner.ts`, the two callers of `runSkill`)
 * is what makes the registry non-empty — there is no dynamic loader.
 */

import { registerSkill, listSkills } from './registry';
import { deadlineReviewSkill } from './deadlineReview';
import { rfiImpactReviewSkill } from './rfiImpactReview';

registerSkill(deadlineReviewSkill);
registerSkill(rfiImpactReviewSkill);

export { runSkill } from './executor';
export { getSkill, listSkills } from './registry';
export type { SkillMetadata } from './registry';

/**
 * Render the Skill→request mapping the model needs, FROM the registry.
 *
 * Reported live: the catalogue advertised `run_skill` correctly and Flash-Lite
 * still answered "review the deadlines" and the RFI impact request inline,
 * without ever invoking the procedure the app ships for them. A tool that is
 * advertised but never chosen is, operationally, not there.
 *
 * The mapping is derived — each Skill declares its own `routingHints` — so this
 * is not a second hand-maintained catalogue that can drift away from the
 * executor. It changes nothing about HOW a Skill runs: model-selected and (if
 * ever needed) deterministically-resolved requests both still reach the ONE
 * `runSkill()` in `executor.ts`.
 *
 * Deterministic Skills are called out as such, because "this exact procedure
 * exists" is a stronger reason to call it than "the model might improvise it".
 */
export function renderSkillRouting(): string {
  const skills = listSkills();
  if (skills.length === 0) return '';
  const lines = skills.map((s) => {
    const hints = s.routingHints.map((h) => `"${h}"`).join(' / ');
    const kind =
      s.execution === 'deterministic'
        ? 'deterministic — runs the exact registered procedure, no model call'
        : 'bounded model inference — resolves an id-restricted dataset, cannot invent rows';
    return `- ${hints}\n  → run_skill(skillId="${s.id}")  [${kind}]`;
  });
  return [
    'PROFESSIONAL PROCEDURES (call `run_skill` — do NOT improvise these yourself):',
    ...lines,
    'When a request matches one of the above, call `run_skill` with that skillId. Do not answer it from a raw listing instead.',
  ].join('\n');
}
export type { SkillDefinition, SkillExecutionContext, SkillExecutionResult, SkillErrorCode, SkillScope, SkillExecutionMode, SkillSource } from './types';
export { deadlineReviewSkill, renderDeadlineReview } from './deadlineReview';
export type { DeadlineReviewInput, DeadlineReviewOutput, DeadlineFinding } from './deadlineReview';
export { rfiImpactReviewSkill, renderRfiImpactReview } from './rfiImpactReview';
export type { RfiImpactReviewInput, RfiImpactReviewOutput, RfiImpactFinding } from './rfiImpactReview';
