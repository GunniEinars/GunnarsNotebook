/**
 * Reasoning-aware completion budget — the ONE place the application decides how
 * much of the provider's completion allowance reasoning may consume.
 *
 * ── THE DEFECT THIS EXISTS FOR ───────────────────────────────────────────────
 *
 * On a route where reasoning tokens are billed and counted INSIDE the completion
 * budget, enabling reasoning silently ate the visible answer. Measured LIVE on
 * 2026-10-07, `openai/gpt-6-luna` (OpenRouter) pinned at fixed `medium`, with the
 * capability probes' own 384-token bound:
 *
 *   read-rfis  @ medium : completion 384 = reasoning 384, finish=length, visible 0
 *   read-tasks @ medium : completion 177, reasoning 149, visible action emitted
 *   tool-use   @ medium : completion 164, reasoning 129, visible action emitted
 *   read-tasks @ high   : completion 384, reasoning 347, truncated
 *
 * The app had one number — `maxTokens` / `num_predict` / `max_tokens` — serving
 * two meanings: "how much visible output I need" AND "the provider's total
 * completion allowance". Reasoning spent the second and the first got nothing.
 *
 * ── THE ARCHITECTURE (Phase 4) ───────────────────────────────────────────────
 *
 *   Atlas/task layer      → desired VISIBLE output budget (taskProfile, caller)
 *   THIS resolver         → total provider completion requirement
 *   provider adapter      → transmits the provider-native total
 *
 * `applyTaskProfile` still resolves the visible budget exactly as before; this
 * module adds the reasoning reserve on top, AT THE PROVIDER BOUNDARY, and only
 * where reasoning actually shares the completion allowance.
 *
 * ── SHARED vs SEPARATE vs NONE vs UNKNOWN (Phase 2) ──────────────────────────
 *
 * `shared_completion` — reasoning tokens are counted inside `max_tokens` (the
 *   OpenRouter `/chat/completions` route; `usage.completion_tokens_details.
 *   reasoning_tokens` is part of `completion_tokens`). Reserve applies.
 * `separate`          — the backend bounds reasoning on its own budget (the
 *   local llama.cpp stack caps the think block with `--reasoning-budget`, a
 *   server-side limit independent of `num_predict`). No reserve — and none was
 *   ever needed, which is why local inference is untouched.
 * `none`              — the route exposes no reasoning this app controls and
 *   spends no completion tokens on it (Gemini Direct here).
 * `unknown`           — the route might share and we have no evidence (a custom
 *   OpenAI-compatible endpoint). We must NOT invent headroom from silence.
 *
 * DeepSeek Direct is `shared_completion`: its documented `completion_tokens`
 * includes `completion_tokens_details.reasoning_tokens`, and the adapter now
 * sends `thinking`/`reasoning_effort`, so reasoning really does share the
 * `max_tokens` allowance.
 *
 * UNKNOWN is deliberately distinct from `none` and from `shared_completion`.
 *
 * This module is PURE apart from the optional telemetry call. It never reads a
 * credential, never inspects a model NAME, and never sends. `semanticsForProvider`
 * is the ONE centralized route rule; there is no `if model === '…luna'` anywhere.
 */

import { REASONING_EFFORT_ORDER, modelMaxOutputTokens } from '../cloudModelCatalog';
import { recordReasoningBudget } from './telemetry';

/** How a route's reasoning tokens relate to its completion allowance. */
export type ReasoningBudgetSemantics = 'shared_completion' | 'separate' | 'none' | 'unknown';

/**
 * The route-level semantics, keyed on the TRANSPORT (provider), never a model.
 *
 * OpenRouter's chat-completions accounting is the one place this app sees
 * reasoning inside the completion budget, so it is a property of that transport
 * — exactly the "acceptable for the OpenRouter transport itself to know" case.
 * A direct route that does not expose an effort control here spends nothing this
 * app directs, so it is `none`; the local server bounds its own think block, so
 * it is `separate`; an arbitrary endpoint is `unknown`.
 */
export function semanticsForProvider(provider: string): ReasoningBudgetSemantics {
  switch (String(provider ?? '')) {
    case 'openrouter':
    case 'deepseek':
      return 'shared_completion';
    case 'gemini':
      return 'none';
    case 'ollama':
    case 'llamacpp':
    case 'local':
      return 'separate';
    case 'openai-compatible':
    default:
      return 'unknown';
  }
}

/**
 * Conservative reasoning headroom, in tokens, per provider effort word.
 *
 * NOT a guarantee of how many tokens a model will spend reasoning — reasoning is
 * not deterministic. It is HEADROOM, so Atlas's intended VISIBLE budget is not
 * consumed entirely by reasoning under normal qualified operation.
 *
 * Rationale, from the live Luna evidence above: at a 384-token cap, `medium`
 * reasoning consumed the ENTIRE 384 (so its natural demand is at least that, and
 * the cap was binding), and `high` consumed 347. The reserve therefore starts
 * above the observed medium ceiling and scales with effort:
 *
 *   none 0 · minimal 256 · low 512 · medium 1024 · high 2048 · xhigh 3072 · max 4096
 *
 * `medium` 1024 is ~2.7× the observed 384 demand — room to finish, not a promise.
 * A model that spends fewer pays for fewer; the reserve is a ceiling on the
 * REQUEST, not a floor on the spend.
 */
export const REASONING_RESERVE_BY_EFFORT: Readonly<Record<string, number>> = Object.freeze({
  none: 0,
  minimal: 256,
  low: 512,
  medium: 1024,
  high: 2048,
  xhigh: 3072,
  max: 4096,
});

/**
 * An effort word this app cannot order (`standard`, `deep`) still gets a bounded
 * middle reserve — the same size as `medium` — rather than either 0 (unsafe) or
 * a value scaled by a rank we do not have.
 */
export const RESERVE_FOR_UNKNOWN_EFFORT = REASONING_RESERVE_BY_EFFORT.medium;

/** The reserve for one effective effort word. `null`/empty ⇒ no reasoning ⇒ 0. */
export function reserveTokensForEffort(
  effort: string | null | undefined,
  provider: string = 'openrouter',
): number {
  const word = String(effort ?? '').trim().toLowerCase();
  if (!word) return 0;
  // DeepSeek Direct reasons substantially longer on a structured create than
  // OpenRouter's models did at the same word. LIVE 2026-10-22: a `create-plan`
  // probe at `high` streamed ~9.3k reasoning characters and produced NO tool
  // call at the generic 2,048 reserve; the same case completed once given room.
  // Reserve is headroom, not a promise, and the model's own maximum still
  // clamps it (`max_output_tokens` = 393,216).
  if (provider === 'deepseek') {
    const deepseekReserve: Record<string, number> = {
      none: 0,
      minimal: 512,
      low: 1024,
      medium: 2048,
      high: 4096,
      xhigh: 6144,
      max: 8192,
    };
    const known = deepseekReserve[word];
    return typeof known === 'number' ? known : 2048;
  }
  const known = REASONING_RESERVE_BY_EFFORT[word];
  return typeof known === 'number' ? known : RESERVE_FOR_UNKNOWN_EFFORT;
}

export interface ReasoningBudgetInput {
  semantics: ReasoningBudgetSemantics;
  /** The route, for the provider-specific reserve table. Omitted ⇒ OpenRouter. */
  provider?: string;
  /** The effective provider effort word actually transmitted, or `null`. */
  effort: string | null;
  /** The desired VISIBLE output budget, in tokens. */
  visibleBudget: number;
  /** The route/model maximum output tokens, when the provider publishes one. */
  modelMaxOutput?: number | null;
}

export interface ReasoningBudget {
  semantics: ReasoningBudgetSemantics;
  effort: string | null;
  /** The caller-visible allowance Atlas asked for — UNCHANGED by this module. */
  visibleBudget: number;
  /** The reserve the effort justified, before any clamp. */
  requestedReserve: number;
  /** The reserve that actually fits (≤ requestedReserve after a clamp). */
  effectiveReserve: number;
  /** `visibleBudget + requestedReserve`, clamped to the model maximum. */
  effectiveBudget: number;
  /** The provider/model maximum, when known. */
  modelMaxOutput: number | null;
  /** The desired total exceeded the model maximum and was clamped. */
  clamped: boolean;
  /** Why it was clamped, or `null`. */
  clampReason: 'model_max' | null;
  /**
   * True when the clamp left LESS than the desired visible budget — the model
   * cannot honour Atlas's request at all. Surfaced as a deterministic
   * configuration/budget limitation, never an inexplicable empty response.
   */
  insufficientVisibleCapacity: boolean;
}

/**
 * The ONE central calculation:
 *
 *   effectiveProviderCompletionBudget = visibleBudget + reasoningReserve
 *
 * subject to the model's maximum output. Pure and total. Reserve is applied ONLY
 * on a `shared_completion` route; every other semantics yields 0 (test 9: a
 * separate-budget route does not add a shared reserve; test 7: unknown semantics
 * invents nothing).
 */
export function resolveReasoningBudget(input: ReasoningBudgetInput): ReasoningBudget {
  const visibleBudget = Math.max(0, Math.floor(Number(input.visibleBudget) || 0));
  const effort = input.effort ?? null;
  const requestedReserve =
    input.semantics === 'shared_completion'
      ? reserveTokensForEffort(effort, input.provider)
      : 0;

  const modelMaxOutput =
    typeof input.modelMaxOutput === 'number' && Number.isFinite(input.modelMaxOutput) && input.modelMaxOutput > 0
      ? Math.floor(input.modelMaxOutput)
      : null;

  const desired = visibleBudget + requestedReserve;
  if (modelMaxOutput === null) {
    return {
      semantics: input.semantics,
      effort,
      visibleBudget,
      requestedReserve,
      effectiveReserve: requestedReserve,
      effectiveBudget: desired,
      modelMaxOutput: null,
      clamped: false,
      clampReason: null,
      insufficientVisibleCapacity: false,
    };
  }

  const effectiveBudget = Math.min(desired, modelMaxOutput);
  const clamped = effectiveBudget < desired;
  const visibleHonoured = Math.min(visibleBudget, effectiveBudget);
  const effectiveReserve = Math.max(0, effectiveBudget - visibleHonoured);
  const insufficientVisibleCapacity = effectiveBudget < visibleBudget;
  return {
    semantics: input.semantics,
    effort,
    visibleBudget,
    requestedReserve,
    effectiveReserve,
    effectiveBudget,
    modelMaxOutput,
    clamped,
    clampReason: clamped ? 'model_max' : null,
    insufficientVisibleCapacity,
  };
}

/**
 * Whether an effort word is one the app can rank. Exposed so a caller can tell a
 * scaled reserve from the conservative middle one, for diagnostics only.
 */
export function isRankedEffort(effort: string | null | undefined): boolean {
  const word = String(effort ?? '').trim().toLowerCase();
  return (REASONING_EFFORT_ORDER as readonly string[]).includes(word);
}

/**
 * Resolve, record a content-free budget decision, and return it. Called once per
 * provider request by the transport, right after the reasoning policy has chosen
 * the effort. Observability never throws and never breaks a request.
 */
export function resolveAndRecordReasoningBudget(
  input: ReasoningBudgetInput & { provider: string; model: string },
): ReasoningBudget {
  const budget = resolveReasoningBudget(input);
  try {
    recordReasoningBudget({
      provider: input.provider,
      model: input.model,
      semantics: budget.semantics,
      effort: budget.effort,
      visibleBudget: budget.visibleBudget,
      requestedReserve: budget.requestedReserve,
      effectiveReserve: budget.effectiveReserve,
      effectiveBudget: budget.effectiveBudget,
      modelMaxOutput: budget.modelMaxOutput,
      clamped: budget.clamped,
      clampReason: budget.clampReason,
      insufficientVisibleCapacity: budget.insufficientVisibleCapacity,
      at: Date.now(),
    });
  } catch {
    // Diagnostics must never break a request.
  }
  return budget;
}

/**
 * The whole decision for ONE provider request, from the route rule and the
 * catalogue maximum. A transport calls this once, after the reasoning policy,
 * and sets its native max-output field to `effectiveBudget`. There is no
 * scattered arithmetic anywhere else.
 */
export function completionBudgetForRequest(input: {
  provider: string;
  model: string;
  effort: string | null;
  visibleBudget: number;
}): ReasoningBudget {
  return resolveAndRecordReasoningBudget({
    provider: input.provider,
    model: input.model,
    semantics: semanticsForProvider(input.provider),
    effort: input.effort,
    visibleBudget: input.visibleBudget,
    modelMaxOutput: modelMaxOutputTokens(input.provider, input.model),
  });
}
