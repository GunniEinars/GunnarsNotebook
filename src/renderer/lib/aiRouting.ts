/**
 * AI Routing Policy — the single source of truth for two questions.
 *
 *   1. Does this work go to the CLOUD or stay LOCAL?      → cloudEnabled() / cloudAvailable()
 *   2. Which LOCAL backend actually serves a given model? → modelBackend()
 *
 * WHY THIS EXISTS
 *
 * Both answers used to be re-derived by hand at every call site. `aiProvider === 'openrouter'
 * || aiProvider === 'hybrid'` appeared verbatim in five components; question 2 had no shared
 * answer at all, and the qwen3:4b → qwen3.5:4b migration silently broke four places that
 * guessed it:
 *
 *   - warmupModelDirect warmed the llama-server GGUF against Ollama, and because RequestQueue
 *     rejects a request whose warmup fails, any local text request following a vision/OCR
 *     request was rejected outright — including every Atlas planning cycle.
 *   - checkHealth judged the main model by Ollama's tag list and passed only by accident
 *     (an unrelated `qwen3.5:397b-cloud` tag shares the prefix).
 *   - selfAnnealAgent told the user to `ollama pull` a model Ollama does not serve.
 *   - _doEssentialWarmup logged "CRITICAL: AI features will NOT work" on a healthy app.
 *
 * None of those were hard to fix individually. The point is that one policy change had to be
 * found in N hand-written places, and four were missed. Ask this module instead.
 *
 * SCOPE: pure policy. No I/O, no model calls — it reads settings and returns a decision, so it
 * is safe to import from anywhere (components, services, agents) without cycles, and is
 * trivially testable. Anything that performs a request belongs in a service, not here.
 *
 * RELATED, AND DELIBERATELY NOT MERGED:
 *   - smartRouter.ts        — intent/tier routing (what KIND of task this is)
 *   - cloudProviderFactory  — WHICH cloud provider, once we know we are going to cloud
 *   - playbooks/modelRouter — playbook step policy; should delegate here for the base decision
 */

import { MODELS } from './models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { isAnyCloudConfigured, isTestProviderOverrideActive } from './cloudProviderFactory';

/** The two local inference servers. Mirrors AI_BACKEND / BackendRouter in Rust. */
export type LocalBackend = 'llamacpp' | 'ollama';

/**
 * Which local backend serves this model.
 *
 * The split is not negotiable and not a preference: llama-server loads exactly ONE chat GGUF
 * (the main brain), and Ollama holds the vision / OCR / embedding models. A model served by
 * one is simply absent from the other, so asking the wrong one always yields "not found"
 * rather than a slow answer.
 *
 * Keyed on the model id rather than a registry so an unknown/legacy id degrades to Ollama,
 * which is the safe default: Ollama can enumerate and pull, llama-server cannot.
 */
export function modelBackend(model: string): LocalBackend {
  return model === MODELS.foreground ? 'llamacpp' : 'ollama';
}

/** True when `model` is the llama-server-served main brain. Reads better at call sites. */
export function isLlamaServerModel(model: string): boolean {
  return modelBackend(model) === 'llamacpp';
}

/** The models Ollama is actually expected to hold. Use for health checks and setup hints. */
export function ollamaServedModels(): string[] {
  return [MODELS.vision, MODELS.ocr, MODELS.embedding];
}

/**
 * Pure form of the cloud decision, for callers that already hold the provider value.
 *
 * React components that read `aiProvider` through the store HOOK must use this rather than
 * cloudEnabled(): the hook is what makes them re-render when the user switches provider in
 * Settings, and cloudEnabled() reads getState(), which does not subscribe. Same policy,
 * no lost reactivity.
 */
export function providerUsesCloud(provider: string | undefined): boolean {
  return provider === 'openrouter' || provider === 'hybrid';
}

/**
 * Does the configured provider route work to the cloud at all?
 *
 * `'hybrid'` counts: it is cloud-capable and escalates per task. This is the CONFIGURED
 * intent — it does not check that keys exist. Use cloudAvailable() before actually routing.
 *
 * The isolated test-provider override (v3.79.21) is an EXPLICIT operator intent to run
 * cloud on this isolated instance and counts as cloud-capable regardless of the stored
 * `aiProvider`; a fresh isolated root otherwise defaults to the local stack and the
 * override could never be exercised.
 */
export function cloudEnabled(): boolean {
  let overrideActive = false;
  try {
    overrideActive = isTestProviderOverrideActive();
  } catch {
    // A partial module mock in tests may not provide the helper; production
    // always does. A missing helper must not change the ordinary decision.
    overrideActive = false;
  }
  if (overrideActive) return true;
  return providerUsesCloud(useAiSettingsStore.getState()?.aiProvider);
}

/**
 * Cloud is both enabled AND usable (a provider is configured with a key).
 *
 * This is the one to branch on before sending a request. cloudEnabled() alone will happily
 * route to a provider with no key and fail at the network boundary.
 */
export function cloudAvailable(): boolean {
  return cloudEnabled() && isAnyCloudConfigured();
}

/** The fully-local stack — no cloud calls at all. */
export function isLocalOnly(): boolean {
  return useAiSettingsStore.getState()?.aiProvider === 'ollama';
}

/** Cloud-capable but task-dependent. Distinct from plain 'openrouter' (always cloud). */
export function isHybrid(): boolean {
  return useAiSettingsStore.getState()?.aiProvider === 'hybrid';
}
