/**
 * The intended DEFAULT cloud route for ONE ATLAS.
 *
 * Product direction: ONE ATLAS is primarily a cloud-powered assistant whose
 * default cloud intelligence is DeepSeek V4.1 Flash 1017. The pinned OpenRouter
 * snapshot is the preferred default because it names ONE immutable model
 * (`deepseek/deepseek-v4.1-flash-1017`); DeepSeek Direct
 * (`deepseek-flash`, the same model on the vendor's own API) remains fully
 * selectable.
 *
 * Precedence — this is the whole rule, and it is deliberately narrow:
 *
 *   1. An EXPLICIT stored selection wins, always. A user who chose Gemini, a
 *      specific OpenRouter model, DeepSeek Direct or a custom endpoint keeps
 *      exactly that. Nothing here rewrites a stored value.
 *   2. `cloud_provider` is the explicit provider choice; it is never inferred
 *      from a credential's presence.
 *   3. ONLY an OpenRouter selection with NO stored model is "unconfigured".
 *      That is the one state this module fills with the intended default.
 *      A stored `open_router_model` (even one the user later wants to change)
 *      is an explicit choice and is left alone.
 *
 * This is why the module can be applied at hydration without a migration: it
 * reads existing settings, never writes them, and the production user's
 * `cloud_provider=deepseek, deepseek_model=deepseek-flash` resolves as
 * `explicit` on line 1.
 *
 * Credentials are NOT assumed. A default is a SELECTION, not an account: with
 * no OpenRouter key the app reports that cloud is selected but unconfigured
 * (and answers locally with an explicit notice) rather than silently switching
 * to an unrelated model.
 */

/**
 * The pinned OpenRouter snapshot of DeepSeek V4.1 Flash 1017.
 *
 * This module deliberately imports NOTHING from `cloudProviderFactory`: the
 * factory imports this module to resolve the default, and a back-edge made the
 * canonical Direct id depend on module evaluation order. `defaultCloudRoute`
 * is a leaf; its test asserts the Direct id still equals the factory's one.
 */
export const INTENDED_DEFAULT_CLOUD_PROVIDER = 'openrouter' as const;
export const INTENDED_DEFAULT_CLOUD_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
/** The same model on DeepSeek's own API — selectable, never auto-substituted. */
export const INTENDED_DIRECT_PROVIDER = 'deepseek' as const;
export const INTENDED_DIRECT_MODEL = 'deepseek-flash';

/** The model label the UI shows for the intended default. */
export const INTENDED_DEFAULT_CLOUD_LABEL = 'DeepSeek V4.1 Flash 1017';

/** Stored OpenRouter model, or the intended pinned default when none is stored. */
export function resolveOpenRouterModel(stored: unknown): string {
  const value = String(stored ?? '').trim();
  return value || INTENDED_DEFAULT_CLOUD_MODEL;
}

export type CloudSelectionSource = 'explicit' | 'unconfigured-default';

export interface CloudSelection {
  provider: 'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible';
  model: string;
  /** `unconfigured-default` means NO stored model existed for an OpenRouter selection. */
  source: CloudSelectionSource;
}

export interface CloudSelectionInput {
  cloudProvider?: string | null;
  openRouterModel?: string | null;
  geminiModel?: string | null;
  deepseekModel?: string | null;
  customEndpointModel?: string | null;
}

/** Documented precedence for the effective cloud provider/model selection. */
export function resolveCloudSelection(input: CloudSelectionInput): CloudSelection {
  const provider = String(input.cloudProvider ?? '').trim() || 'openrouter';
  if (provider === 'gemini') {
    return {
      provider: 'gemini',
      model: String(input.geminiModel ?? '').trim() || 'gemini-3.1-flash-lite',
      source: 'explicit',
    };
  }
  if (provider === 'deepseek') {
    return {
      provider: 'deepseek',
      model: String(input.deepseekModel ?? '').trim() || INTENDED_DIRECT_MODEL,
      source: 'explicit',
    };
  }
  if (provider === 'openai-compatible') {
    return {
      provider: 'openai-compatible',
      model: String(input.customEndpointModel ?? '').trim() || 'gpt-4o',
      source: 'explicit',
    };
  }
  const stored = String(input.openRouterModel ?? '').trim();
  return {
    provider: 'openrouter',
    model: stored || INTENDED_DEFAULT_CLOUD_MODEL,
    source: stored ? 'explicit' : 'unconfigured-default',
  };
}
