/**
 * Registers the built-in Skills once, at import time. Importing this module
 * (from `toolExecutor.ts` and `intentRunner.ts`, the two callers of `runSkill`)
 * is what makes the registry non-empty — there is no dynamic loader.
 */

import { registerSkill, listSkills } from './registry';
import { deadlineReviewSkill, renderDeadlineReview } from './deadlineReview';
import { rfiImpactReviewSkill, renderRfiImpactReview } from './rfiImpactReview';
import { projectPulseSkill, renderProjectPulse } from './projectPulse';
import type { DeadlineReviewOutput } from './deadlineReview';
import type { RfiImpactReviewOutput } from './rfiImpactReview';
import type { ProjectPulseOutput } from './projectPulse';

registerSkill(deadlineReviewSkill);
registerSkill(rfiImpactReviewSkill);
registerSkill(projectPulseSkill);

export { runSkill } from './executor';
export { getSkill, listSkills } from './registry';
export type { SkillMetadata } from './registry';

/**
 * The ONE Skill → human-readable render dispatch.
 *
 * It used to exist twice — once as `intentRunner.renderSkillResult` (Routine
 * delivery and the deterministic "Atlas Reviews" surface) and once as an inline
 * ternary in `toolExecutor.ts`'s `run_skill` handler — whose own comment claimed
 * there was only one. Adding a third Skill meant editing both, and the second one
 * would have quietly fallen back to `JSON.stringify` for `project_pulse`.
 *
 * `quietWhenEmpty` is the difference between the two legitimate audiences:
 *
 *   - a standing commitment (`source: 'routine'`) must NOT nag. A review that
 *     finds nothing material completes its cycle silently, and `hasFindings`
 *     is the deterministic answer to "is this worth telling the user about?" —
 *     never inferred from prose (brief §20).
 *   - a review the user EXPLICITLY asked for (the Atlas Reviews card, the
 *     `run_skill` tool) always renders the full result, even when the result is
 *     "nothing is wrong". Collapsing those two into one behaviour is what this
 *     option exists to prevent — the first version of this dispatch did, and a
 *     user clicking "Deadline Review" with three upcoming items was shown
 *     "nothing overdue" instead of the list.
 */
export function renderSkillResult(
  skillId: string,
  output: unknown,
  opts: { quietWhenEmpty?: boolean } = {},
): { hasFindings: boolean; text: string } {
  const quiet = opts.quietWhenEmpty === true;

  if (skillId === deadlineReviewSkill.id) {
    const deadline = output as DeadlineReviewOutput;
    const full = renderDeadlineReview(deadline);
    if (deadline.summary.overdueCount === 0 && quiet) {
      return {
        hasFindings: false,
        text: `Deadline review — nothing overdue (${deadline.summary.upcomingCount} item(s) due within the window).`,
      };
    }
    return { hasFindings: deadline.summary.overdueCount > 0, text: full };
  }

  if (skillId === rfiImpactReviewSkill.id) {
    const impact = output as RfiImpactReviewOutput;
    const full = renderRfiImpactReview(impact);
    if (impact.materialCount === 0 && quiet) {
      return {
        hasFindings: false,
        text: `RFI impact review — ${impact.findings.length} unresolved RFI(s) reviewed, none material.`,
      };
    }
    return { hasFindings: impact.materialCount > 0, text: full };
  }

  if (skillId === projectPulseSkill.id) {
    const pulse = output as ProjectPulseOutput;
    const full = renderProjectPulse(pulse);
    if (pulse.priorities.length === 0 && quiet) {
      // A weekly review with nothing to act on should NOT become an Inbox item —
      // it still resolves with a one-line summary, so the routine's own record
      // shows the review happened and found the project healthy.
      return { hasFindings: false, text: pulse.headline };
    }
    return { hasFindings: pulse.priorities.length > 0, text: full };
  }

  // Unknown Skill id — cannot happen from a payload this module itself wrote,
  // but a foreign/future payload shape must still render something rather than
  // throw.
  return { hasFindings: true, text: JSON.stringify(output) };
}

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
export {
  projectPulseSkill,
  renderProjectPulse,
  renderPulseEvidence,
  buildPulseSnapshot,
  planDeterministicPulse,
  deterministicHeadline,
  PROJECT_PULSE_SKILL_ID,
} from './projectPulse';
export type {
  ProjectPulseInput,
  ProjectPulseOutput,
  PulseItem,
  PulseCounts,
  PulseCandidate,
  PulseSnapshot,
  PulseSection,
  PulseEntityType,
} from './projectPulse';
