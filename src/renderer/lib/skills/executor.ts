/**
 * The one canonical Skill execution path. Interactive chat (`run_skill` in
 * `toolExecutor.ts`) and a Routine (`intentRunner.ts`) both call `runSkill()` —
 * neither is allowed a second way to invoke a Skill's `execute()` directly.
 *
 * Responsibilities, in order, matching ATLAS_EVOLUTION_PLAN.md Delivery 3 §8
 * one-to-one: resolve the Skill, verify its version, enforce scope, validate
 * input, execute, validate output, log, and classify any failure truthfully.
 * "Skill success comes from validated execution, not model wording."
 */

import { getSkill } from './registry';
import type { SkillErrorCode, SkillExecutionContext, SkillExecutionResult } from './types';
import { appLog, appError } from '../../store/useLogStore';

function fail(
  skillId: string,
  version: number | undefined,
  error: SkillErrorCode,
  detail?: string
): SkillExecutionResult<never> {
  return { ok: false, skillId, version, error, detail };
}

export async function runSkill<TOutput = unknown>(
  skillId: string,
  rawInput: unknown,
  context: SkillExecutionContext,
  opts: { version?: number } = {}
): Promise<SkillExecutionResult<TOutput>> {
  const def = getSkill(skillId, opts.version);
  if (!def) {
    return fail(
      skillId,
      undefined,
      opts.version !== undefined ? 'version_mismatch' : 'skill_not_found',
      opts.version !== undefined
        ? `Skill "${skillId}" v${opts.version} is not registered.`
        : `No Skill named "${skillId}" is registered.`
    );
  }

  // A Skill declared project-scoped receives its project as trusted, resolved
  // data or not at all — it is never handed a message to go looking with.
  if (def.scope === 'project' && !context.projectId) {
    return fail(def.id, def.version, 'missing_scope', `Skill "${def.id}" requires a project, and none was resolved for this call.`);
  }

  const parsedInput = def.inputSchema.safeParse(rawInput);
  if (!parsedInput.success) {
    return fail(def.id, def.version, 'invalid_input', parsedInput.error.message);
  }

  let rawOutput: unknown;
  try {
    rawOutput = await def.execute(parsedInput.data, context);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // A Skill's own `execute()` throws this exact prefix when IT has already
    // determined its result is invalid (e.g. `rfiImpactReview.ts`'s
    // reference-validity check) — the executor trusts that self-report rather
    // than re-deriving it, and reports the more specific code.
    const isOutputRejection = message.startsWith('invalid_output:');
    appError('[SkillExecutor]', `${def.id} v${def.version} failed`, {
      source: context.source,
      commitmentId: context.commitmentId,
      error: message,
    });
    return fail(def.id, def.version, isOutputRejection ? 'invalid_output' : 'execution_failed', message);
  }

  // Defense in depth: cheap for the deterministic Skill (already correct by
  // construction) and a real second check for the inference Skill (which has
  // already validated stricter, data-dependent rules itself before returning).
  const parsedOutput = def.outputSchema.safeParse(rawOutput);
  if (!parsedOutput.success) {
    return fail(def.id, def.version, 'invalid_output', parsedOutput.error.message);
  }

  appLog('[SkillExecutor]', `${def.id} v${def.version} completed`, { source: context.source });
  return { ok: true, skillId: def.id, version: def.version, output: parsedOutput.data as TOutput };
}
