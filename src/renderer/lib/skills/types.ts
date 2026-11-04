/**
 * The Skill contract — ATLAS_EVOLUTION_PLAN.md Delivery 3.
 *
 * A Skill is a code-defined, controlled professional procedure with explicit
 * inputs, outputs, scope and execution mode — not another Atlas identity, not
 * a prompt stored in the database, not a bypass around `toolExecutor`. Both
 * interactive Atlas (`run_skill` in `toolExecutor.ts`) and a Routine
 * (`intentRunner.ts`) invoke a Skill through the ONE executor in
 * `executor.ts`; neither is allowed a second path in.
 *
 * `inputSchema`/`outputSchema` are zod schemas, not hand-rolled validators —
 * this is the one place in the codebase reviving that dependency (it shipped
 * unused since the one prior consumer, `shared/utils/validation.ts`, was
 * deleted as dead code). The reason is structural: the executor validates
 * both generically, the same two lines, for every Skill that will ever exist,
 * rather than trusting N bespoke validator functions. A Skill's OWN `execute`
 * may still layer stricter, data-dependent checks on top (see
 * `rfiImpactReview.ts`'s reference-validity check) — the static schema here
 * only proves shape and enums.
 *
 * Project scope is never discovered by a Skill. `SkillExecutionContext.projectId`
 * is a plain, already-resolved string handed down by the caller — interactive
 * chat resolves it the same way every other project-scoped tool does
 * (`resolveProjectRef`/`matchProjectIdentity` in `toolExecutor.ts`), a Routine
 * passes its own row's `projectId`, set once at creation. A Skill's function
 * signature has no parameter a raw user message could occupy.
 */

import { z } from 'zod';

export type SkillScope = 'project' | 'global';
export type SkillExecutionMode = 'deterministic' | 'bounded_inference';
export type SkillSource = 'interactive' | 'routine';
// NOTE: `autonomous` is deliberately absent. The autonomous loop reaches work
// through tools, not Skills. Skills are deterministic user- or routine-driven
// procedures; adding an autonomous source would imply the loop invokes Skills
// directly, which it does not.

export interface SkillExecutionContext {
  /** Trusted, pre-resolved by the CALLER. A Skill must never try to resolve this itself. */
  projectId?: string;
  source: SkillSource;
  /** Interactive only — the chat turn id, for log correlation (matches ExecutionContext.turnId). */
  turnId?: string;
  /** Routine only — the scheduled_intents row id that invoked this run. */
  commitmentId?: string;
  /**
   * The evaluation timestamp from the caller's own clock. A Routine passes the
   * cycle's `now` so the Skill's deadline arithmetic is reproducible and agrees
   * with the condition check that triggered it. Omit for interactive chat
   * (the Skill falls back to `Date.now()`). Never a second `Date.now()` inside
   * a Skill when the caller already knows the answer.
   */
  now?: number;
  /**
   * P1-02: how a bounded-inference Skill may reach the cloud. `interactive` only
   * from a UI surface that can show the ONE consent prompt; a Routine is
   * `headless` and stays local unless it carries a live turn authorization.
   */
  surface?: 'interactive' | 'headless';
  authorization?: import('../cloudConsent').TurnCloudAuthorization | null;
}

export type SkillErrorCode =
  | 'skill_not_found'
  | 'version_mismatch'
  | 'invalid_input'
  | 'invalid_output'
  | 'missing_scope'
  | 'execution_failed'
  // Named in the contract for completeness. Nothing produces this in v1 — no
  // AbortSignal plumbing exists in the one-off model calls a bounded-inference
  // Skill makes (`ollamaService.executeChatRequest` / `CloudService.chat` take
  // none), and neither v1 Skill has an interactive cancel affordance. Stated
  // here rather than silently dropped or silently faked.
  | 'aborted';

export type SkillExecutionResult<TOutput> =
  | { ok: true; skillId: string; version: number; output: TOutput }
  | { ok: false; skillId: string; version?: number; error: SkillErrorCode; detail?: string };

export interface SkillDefinition<TInput = any, TOutput = any> {
  id: string;
  version: number;
  name: string;
  description: string;
  scope: SkillScope;
  execution: SkillExecutionMode;
  /**
   * The natural-language requests this Skill EXISTS to answer, declared next to
   * the Skill itself.
   *
   * Reported live: the cloud catalogue advertised `run_skill` correctly, and
   * Flash-Lite still answered the two canonical requests inline — a bare
   * listing plus, once, an unrequested risk — and never invoked the procedure
   * the app ships for exactly that job. A Skill nobody selects is a Skill that
   * does not exist.
   *
   * These live on the definition, not in a hand-written prompt block, so the
   * routing guidance is rendered FROM the registry: a new Skill declares its own
   * phrasings and the prompt updates itself. Adding a Skill must never mean
   * remembering to edit a second list somewhere in the prompt layer.
   *
   * Keep them short and canonical — the phrasings a PM would actually type, in
   * both languages this app is used in.
   */
  routingHints: string[];
  // `z.ZodType<Output, Def, Input>` — the third parameter is deliberately
  // widened to `any` rather than defaulting to `TOutput`/`TInput`. A schema
  // built with `.default(...)` (both v1 Skills use it for `lookaheadDays`)
  // has an INPUT type narrower than its OUTPUT type (the field is optional
  // going in, always present coming out) — pinning Input === Output here
  // would reject exactly the schemas this contract exists to hold. Only the
  // OUTPUT type is a contract callers rely on; the input shape is whatever
  // `.safeParse()` needs to accept, which is always `unknown` in practice.
  inputSchema: z.ZodType<TInput, z.ZodTypeDef, any>;
  outputSchema: z.ZodType<TOutput, z.ZodTypeDef, any>;
  execute(input: TInput, context: SkillExecutionContext): Promise<TOutput>;
}
