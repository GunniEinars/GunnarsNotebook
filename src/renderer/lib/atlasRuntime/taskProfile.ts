/**
 * Atlas task profiles — the SEMANTIC task, decided by the app; the provider
 * adapter decides how it maps to provider options.
 *
 * WHY THIS EXISTS
 *
 * A request's optimal settings are a property of the TASK, not of a call site.
 * A document generation wants room to finish and no reasoning preamble; a tool
 * turn wants determinism; a conversation wants none of it touched. Before this,
 * every call site passed its own ad-hoc `maxTokens`/`temperature`, and the one
 * provider-specific mapping that did exist (bounded reasoning effort for
 * OpenRouter) was applied globally rather than per task.
 *
 * The rule this module enforces: **no `if (modelName.includes('gemini'))` in
 * feature code.** Atlas passes `{ taskProfile: 'document_generation' }`; each
 * transport maps that profile to its own body fields. Provider-specific quirks
 * stay inside the transports.
 *
 * Scope, deliberately small: three profiles. This is NOT an agent planner and
 * NOT a general routing layer — it only carries deterministic request settings.
 */

export type TaskProfile = 'conversation' | 'tool_use' | 'document_generation';

export interface TaskProfilePolicy {
  /**
   * Floor applied to the caller's output-token bound. A caller that asked for
   * 4096 and a profile with a 8192 floor gets 8192 — the profile exists because
   * that caller's task is the one that gets truncated otherwise. Never lowers a
   * caller's bound.
   */
  minOutputTokens: number;
  /** Hard ceiling, applied after the floor. */
  maxOutputTokens: number;
  /**
   * Temperature to apply ONLY when the caller supplied none. An explicit caller
   * temperature always wins (the repair path sets 0 on purpose).
   */
  temperature: number | null;
}

/**
 * Measured, not invented:
 *
 * - `conversation` changes NOTHING. It is the shape the app already ships, so a
 *   request without a profile and a request with this profile go out identically.
 * - `tool_use` bounds the output (a tool turn's answer is short) and asks for
 *   determinism when the caller has not decided otherwise.
 * - `document_generation` raises the floor: a plan/minutes document written as
 *   an action block is the one output that can exceed a chat-sized budget, and
 *   a truncated document is a refused document (the model's JSON never closes).
 *   8,192 is a bound, not a forecast — a model that writes 800 tokens pays for
 *   800 tokens. It caps at the same number.
 */
export const TASK_PROFILE_POLICY: Record<TaskProfile, TaskProfilePolicy> = {
  conversation: { minOutputTokens: 0, maxOutputTokens: 100_000, temperature: null },
  tool_use: { minOutputTokens: 0, maxOutputTokens: 16_384, temperature: 0.2 },
  document_generation: { minOutputTokens: 8_192, maxOutputTokens: 16_384, temperature: null },
};

export interface ResolvedRequestOptions {
  temperature: number | undefined;
  maxTokens: number;
}

/**
 * The task profile for ONE Atlas turn, from what the APPLICATION already knows.
 *
 * `hasInlineDocContext` was the only input before, so a work product created
 * from the project's own registers — which has no attached document — was sent
 * as `conversation`. On a route whose reasoning can be switched off (DeepSeek
 * Direct) that is the band that turns thinking OFF, and the model then made
 * grounding reads without ever emitting `create_artifact`. Measured in the
 * JARVIS document workflow; the capability probe, which declares
 * `document_generation`, created the same plan every time.
 *
 * The router has already settled what the turn IS, so it decides:
 *   • a CREATE is document generation (large output floor, document band);
 *   • an edit / publish / tasks-from-document is tool work (bounded, low
 *     reasoning — the band its structured patch needs);
 *   • an attached document keeps document generation for analysis;
 *   • everything else is a conversation and changes nothing.
 *
 * Pure: no text inspection, no store, no provider.
 */
export interface TurnTaskProfileInput {
  /** A document is attached to the turn (the existing analysis signal). */
  hasInlineDocument: boolean;
  /** The capability router's settled target, when it settled one. */
  capabilityTarget?: string;
  /** The router settled `create_artifact_tasks` for this turn. */
  tasksFromDocument?: boolean;
  /** `isDocumentWriteCapability(capability)` — create, edit or publish. */
  documentWrite: boolean;
}

export function taskProfileForTurn(input: TurnTaskProfileInput): TaskProfile {
  if (input.hasInlineDocument || input.capabilityTarget === 'create_artifact') {
    return 'document_generation';
  }
  if (input.documentWrite || input.tasksFromDocument === true) return 'tool_use';
  return 'conversation';
}

/**
 * Apply a profile to a caller's options. Pure and total: an absent profile
 * returns the caller's values untouched, byte-for-byte.
 */
export function applyTaskProfile(
  profile: TaskProfile | undefined,
  options: { temperature?: number; maxTokens?: number },
  transportDefaults: { temperature: number; maxTokens: number },
): ResolvedRequestOptions {
  const callerMax = Number.isFinite(options.maxTokens) ? Number(options.maxTokens) : transportDefaults.maxTokens;
  const callerTemp = typeof options.temperature === 'number' ? options.temperature : undefined;
  if (!profile) {
    return { temperature: callerTemp ?? transportDefaults.temperature, maxTokens: callerMax };
  }
  const policy = TASK_PROFILE_POLICY[profile];
  const maxTokens = Math.min(policy.maxOutputTokens, Math.max(callerMax, policy.minOutputTokens));
  const temperature = callerTemp ?? policy.temperature ?? transportDefaults.temperature;
  return { temperature, maxTokens };
}
