/**
 * Cloud Provider Factory — Unified Cloud Service Abstraction
 *
 * Provides a single interface for cloud AI services that delegates to the
 * configured provider (OpenRouter or Gemini Direct) based on user settings.
 *
 * This allows seamless switching between cloud providers without changing
 * the calling code.
 *
 * Note: "Ollama Cloud" was removed as a provider option. After the migration
 * to llama.cpp for text inference, the OllamaAdapter was routing through
 * llama-server (not Ollama), causing 120s timeouts because llama-server
 * doesn't understand Ollama's :cloud models. Ollama remains available for
 * embeddings and vision.
 *
 * Usage:
 *   import { getCloudService } from './cloudProviderFactory';
 *
 *   const cloudService = getCloudService();
 *   const response = await cloudService.chat(prompt, systemPrompt, options);
 *   const isReady = cloudService.isConfigured();
 */

import { openRouterService, type ChatOptions as OpenRouterChatOptions } from './openRouterService';
import { geminiService, type ChatOptions as GeminiChatOptions } from './geminiService';
import { tauriAdapter } from './tauriAdapter';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import {
  trackAiPerformance,
  calculateOpenRouterTokens,
  calculateOpenRouterCost,
  calculateGeminiTokens,
  calculateGeminiCost,
  openRouterUsage,
  geminiUsage,
  recordStreamPerformance,
  costForUsage,
  type ProviderUsage,
} from './aiPerformanceTracker';
import { isRetryableCloudFailure } from './cloudErrors';
import { prewarmReasoningProfile } from './cloudModelCatalog';
import { credentialStateOf, credentialStateLabel } from './credentialState';
import { recordProviderHealth, clearProviderHealth } from './cloudHealth';
import { openAiStyleChat, openAiStyleStream, type OpenAiStyleProfile } from './openAiStyleCore';
import type { TaskProfile } from './atlasRuntime/taskProfile';
import type { ReasoningRequestSignals } from './atlasReasoning/bands';
import type { CloudChatMessage } from './cloudMessages';
import type { CloudRecipient } from './cloudConsent';
import { cloudEndpointIdentity } from './cloudEndpoint';
import { resolveCloudSelection, resolveOpenRouterModel } from './defaultCloudRoute';

// Kept as a factory export for callers that already import it here; the ONE
// implementation lives in `cloudEndpoint.ts`.
export { cloudEndpointIdentity };

/** The four selectable cloud providers. One union, imported everywhere. */
export type CloudProvider = 'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible';

// ── Cloud Test Result Cache ───────────────────────────────────────────────────
// Written by Settings.tsx when testCloudModel() completes.
// Read by AiStatusDots so the header dots always match the Connection Status panel.
// TTL = 5 minutes — after that, AiStatusDots falls back to ping().

interface CloudTestCache {
  result: 'ok' | 'fail';
  at: number;
}

let _cloudTestCache: CloudTestCache | null = null;
const CLOUD_TEST_CACHE_TTL = 5 * 60 * 1000;

export function setCachedCloudTestResult(result: 'ok' | 'fail'): void {
  _cloudTestCache = { result, at: Date.now() };
}

export function getCachedCloudTestResult(): 'ok' | 'fail' | null {
  if (!_cloudTestCache) return null;
  if (Date.now() - _cloudTestCache.at > CLOUD_TEST_CACHE_TTL) return null;
  return _cloudTestCache.result;
}

/**
 * Authoritative cloud health check — a minimal REAL generation against the CONFIGURED
 * model (same as the Settings "Test Model"), cached. Use this (not ping()) for status
 * UI: a dead/renamed model id passes a key+connectivity ping but fails here, so this is
 * what keeps the header status dots in sync with the Settings Connection Status panel.
 * Returns null when no cloud provider is configured. Cached for CLOUD_TEST_CACHE_TTL.
 */
export async function runCloudModelTest(): Promise<'ok' | 'fail' | null> {
  // Hydrate from the SAVED settings BEFORE probing. The header dot mounts before
  // the chat surface's own hydration, so without this the very first health
  // request used the adapter's compiled default rather than the user's saved
  // model (observed: a fresh cloud-first install probed Gemini while the saved
  // route was the pinned DeepSeek 1017). A probe must never exercise a model the
  // app is not configured to use.
  try {
    await initCloudServicesFromDB();
  } catch {
    /* hydration is best-effort; the configured check below still fails closed */
  }
  // The CONFIGURED provider (store), not the sync cache: a probe of a different
  // provider than the one real turns use is how the header chip could disagree
  // with the chat. `getCloudService()` reads `cloudProvider` via getState().
  const svc = getCloudService();
  if (!svc?.isConfigured?.()) return null;
  try {
    const reply = await svc.chat('Say OK', undefined, { maxTokens: 10 });
    const result: 'ok' | 'fail' = reply?.response?.trim() ? 'ok' : 'fail';
    setCachedCloudTestResult(result);
    return result;
  } catch {
    // `trackAiPerformance` has already recorded the classified failure against
    // this provider's health; the chip reads that, so the reason survives.
    setCachedCloudTestResult('fail');
    return 'fail';
  }
}

// Ollama Cloud was removed as a cloud provider (v3.15.1). After the llama.cpp
// migration it routed :cloud models through llama-server and timed out; it also
// required the user to install/discover/maintain models manually. Cloud = OpenRouter,
// Gemini Direct, or a custom OpenAI-compatible endpoint. Local stack (aiProvider
// 'ollama' for vision/OCR/embeddings + llama.cpp for text) is unaffected.

/**
 * Unified Cloud Service interface
 * All cloud operations go through this interface
 */
export interface CloudService {
  /**
   * Send a chat request (non-streaming)
   */
  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse>;

  /**
   * Stream chat response
   */
  streamChat(
    messages: CloudChatMessage[],
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown>;

  /**
   * Check if the service is configured with an API key
   */
  isConfigured(): boolean;

  /**
   * Get the current model name
   */
  getModel(): string;

  /**
   * Set API key
   */
  setApiKey(key: string): void;

  /**
   * Set model
   */
  setModel(model: string): void;

  /**
   * Get the provider name for logging
   */
  getProviderName(): CloudProvider;

  /**
   * Lightweight connectivity check — actually pings the provider endpoint.
   * Returns true only if the provider responds with a 200 (valid key + reachable).
   */
  ping(): Promise<boolean>;
}

/**
 * How the provider should choose among the offered tools.
 *
 * `auto` is the normal contract. Naming ONE function is for the narrow case
 * where the APPLICATION has already settled that this request's only remaining
 * action is that tool — the proposal follow-up (2026-11-07). It is never used
 * to widen authority: the named tool is a read, and applying its result is still
 * a separate, explicit user approval.
 */
export type CloudToolChoice =
  | 'auto'
  | 'none'
  | 'required'
  | { type: 'function'; function: { name: string } };

export interface CloudChatOptions {
  model?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  /**
   * The SEMANTIC task Atlas is performing. The adapter maps it to provider
   * options (output bounds, determinism, reasoning effort); feature code never
   * branches on model names. Omitted ⇒ the caller's values go out untouched.
   */
  taskProfile?: TaskProfile;
  /**
   * Adaptive-reasoning signals DECLARED by the caller. The transport asks the
   * ONE reasoning policy (`atlasReasoning/policy.ts`) what effort the route
   * should carry; feature code never branches on a model name. Omitted ⇒ the
   * policy still runs with the task profile alone.
   */
  reasoning?: ReasoningRequestSignals;
  /** Native tool schemas (OpenAI format) for function calling */
  tools?: object[];
  /**
   * Provider tool choice. Omitted ⇒ `auto` exactly as before. The proposal
   * follow-up names `propose_canonical_records` so a provider that ignores the
   * obligation cannot answer a plan request with prose (measured live on
   * DeepSeek Direct, 2026-11-07). Support is transport-specific: the
   * OpenAI-compatible and OpenRouter transports honour it; a route that does
   * not support it simply ignores the field.
   */
  toolChoice?: CloudToolChoice;
  /**
   * Force this ONE request to run without provider reasoning.
   *
   * DeepSeek Direct rejects a forced `tool_choice` while thinking is enabled
   * ("Thinking mode does not support this tool_choice"), so the proposal
   * follow-up — a structured extraction with a named function — must turn it off.
   * Deliberately per-request and explicit; it never changes the user's reasoning
   * setting and applies to no other call.
   */
  disableReasoning?: boolean;
  /**
   * Base64 data URLs (data:image/...;base64,...) to attach as multimodal content.
   * OpenRouter and Gemini support this; OllamaAdapter silently ignores it.
   */
  images?: string[];
  /**
   * Provider-reported token usage from a STREAM, delivered as the transport
   * reports it. A generator cannot return a value, so the adapter collects this
   * and the accounting uses it instead of estimating from output length.
   */
  onUsage?: (usage: { inputTokens: number; outputTokens: number; reasoningTokens?: number }) => void;
  /**
   * The provider's own response identity, delivered from a STREAM as the
   * transport sees it. A generator cannot return a value, so this is the only
   * channel by which a streamed reply can state WHICH model and generation
   * actually answered. Absent entirely when the provider sent no metadata —
   * callers must treat that as unverified, never infer the requested model.
   */
  onProviderMetadata?: (metadata: {
    model?: string;
    generationId?: string;
    /** The effort this request ACTUALLY carried after policy resolution. */
    reasoningEffort?: string | null;
    /**
     * The provider that produced this metadata. The fallback wrapper sets it,
     * so a caller can attribute an answer to the provider that ACTUALLY
     * answered after an approved fallback rather than to the configured
     * primary. Absent on a direct adapter call, where the caller already knows.
     */
    provider?: CloudProvider;
  }) => void;
  /**
   * Thinking-mode text from a STREAM, delivered as the provider emits it. Used
   * by DeepSeek Direct to echo `reasoning_content` on the assistant tool-call
   * message of a provider-native continuation — the API requires it when the
   * request carries `tools`. It is NEVER rendered as the answer and never
   * logged. Other transports simply do not call it.
   */
  onProviderReasoning?: (text: string) => void;
  /**
   * Cancellation. The OpenAI-compatible transport aborts the in-flight fetch
   * and stops reading when this fires; the caller sees an AbortError rather
   * than a silent partial answer. Omitted ⇒ unchanged behaviour.
   */
  signal?: AbortSignal;
  /**
   * The exact destinations an authorization covers. When present, a provider
   * attempt whose live identity (provider + model + endpoint) is not in this
   * list is refused, so a fallback or a changed custom endpoint can never
   * inherit consent given for a different recipient.
   */
  allowedRecipients?: CloudRecipient[];
}

export interface CloudResponse {
  response: string;
  model: string;
  /**
   * The provider that ACTUALLY answered. Set by the fallback wrapper, so a
   * caller that was authorized to use a ladder can attribute the answer to the
   * provider that produced it rather than to the configured primary.
   */
  provider?: CloudProvider;
  /**
   * The provider's OWN reported response model, exactly as it sent it. OMITTED
   * when the provider stated none, which is different from `model` above: that
   * is the requested model and is used as a fallback for older callers. A
   * compatibility result may only attribute an answer to `reportedModel`.
   */
  reportedModel?: string;
  /** The provider's own generation/response id, when it reported one. */
  generationId?: string;
  /**
   * The reasoning effort actually SENT for this request (a provider effort word),
   * or `null` when none was sent. Diagnostic only — it lets the qualification
   * harness report the EFFECTIVE effort, not merely the requested one.
   */
  reasoningEffort?: string | null;
  /**
   * Thinking-mode content returned by a NON-STREAMING request (DeepSeek
   * Direct). It is neither the answer nor a confirmable claim; it exists so a
   * native tool-call continuation can echo it back exactly as the provider
   * requires. Absent on every non-reasoning route.
   */
  reasoningContent?: string;
  toolCalls?: Array<{
    id?: string;
    name: string;
    args: Record<string, any>;
  }>;
  /**
   * Why a 200 carried nothing usable (safety block, MAX_TOKENS truncation, no
   * candidates). Optional — a provider that cannot explain itself simply omits
   * it, and the caller falls back to its generic "empty reply" copy.
   */
  diagnostic?: string;
  /**
   * The structured fields behind `diagnostic`, where the provider reports them
   * (Gemini Direct today). Retained for bounded, content-free diagnostics — a
   * caller can tell `MALFORMED_FUNCTION_CALL` from `MAX_TOKENS` from a
   * `promptFeedback.blockReason` without parsing the message. Never a prompt or
   * a reply body.
   */
  finishReason?: string;
  blockReason?: string;
  candidateCount?: number;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    /**
     * Reasoning tokens the provider counted INSIDE `completion_tokens`, when it
     * breaks them out (OpenRouter `completion_tokens_details.reasoning_tokens`).
     * Generic and optional — other providers simply leave it undefined; nothing
     * here is OpenRouter-specific. Lets Atlas measure reasoning vs visible cost.
     */
    reasoning_tokens?: number;
  };
}

/**
 * The adapter for ONE named provider.
 *
 * `getCloudService` answers "which provider is configured"; this answers
 * "what would this provider's adapter be", which is what the Settings model
 * test needs: it must exercise the provider ON SCREEN, and reading the stored
 * one made "Test Model" report a false failure for anyone who switched the
 * Select without saving first (the request went to the OLD provider with the
 * NEW provider's key and model id).
 */
// ── Isolated test-provider override (A11) ────────────────────────────────────
//
// A supported test instance can drive the REAL app against a real credential
// without touching the database or settings. Rust serves the credential only on
// an isolated root (see src-tauri/src/test_provider.rs); this holds it IN MEMORY
// for the process lifetime — never persisted, never logged, never in the store.

let testProviderOverride: { provider: CloudProvider; key: string; model?: string } | null = null;

/** Install an in-memory test-provider override. Never called on production. */
export function applyTestProviderOverride(o: {
  provider: string;
  key: string;
  model?: string;
}): void {
  testProviderOverride = {
    provider: o.provider as CloudProvider,
    key: o.key,
    model: o.model,
  };
  installTestProviderOverride();
}

function installTestProviderOverride(): void {
  const o = testProviderOverride;
  if (!o) return;
  if (o.provider === 'gemini') {
    geminiService.setApiKey(o.key);
    if (o.model) geminiService.setModel(o.model);
  } else if (o.provider === 'openrouter') {
    openRouterService.setApiKey(o.key);
    if (o.model) openRouterService.setModel(o.model);
  } else if (o.provider === 'deepseek') {
    setDeepSeekCredentials(o.key, o.model);
  }
  // A new credential supersedes any prior verdict; the next request decides.
  clearProviderHealth(o.provider);
  console.log('[CloudProviderFactory] Test-provider override applied for', o.provider);
}

export function isTestProviderOverrideActive(): boolean {
  return testProviderOverride !== null;
}

export function getTestProviderName(): CloudProvider | null {
  return testProviderOverride?.provider ?? null;
}

export function clearTestProviderOverride(): void {
  testProviderOverride = null;
}

export function createCloudServiceFor(provider: CloudProvider): CloudService {
  if (provider === 'gemini') return new GeminiAdapter();
  if (provider === 'deepseek') return new DeepSeekAdapter();
  if (provider === 'openai-compatible') return new OpenAICompatibleAdapter();
  return new OpenRouterAdapter();
}

/**
 * One tiny native tool-call round trip.
 *
 * `chat('Say OK')` proves authentication and nothing else. A provider that
 * returns fluent text but cannot emit a well-formed tool call is useless to
 * Atlas — the whole product is tool calls — and "Connected" on such a provider
 * is a lie the user only discovers mid-conversation. This sends ONE trivial
 * schema that exists nowhere in the app (so a tool call to it can only come
 * from the model) and reports whether it was called.
 *
 * It never throws: a probe failure is a finding, not an error, and the caller
 * shows it verbatim.
 */
export async function probeProviderToolCalling(
  svc: CloudService,
  model?: string,
): Promise<{ ok: boolean; detail: string }> {
  const probe = {
    type: 'function',
    function: {
      name: 'atlas_probe',
      description:
        'Verifies that native tool calling works. Call this tool whenever the user asks you to verify tool calling.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  };
  try {
    const reply = await svc.chat('Call the atlas_probe tool now. Do not answer in text.', undefined, {
      tools: [probe],
      maxTokens: 256,
      ...(model ? { model } : {}),
    });
    const called = (reply?.toolCalls ?? []).some((tc) => tc?.name === 'atlas_probe');
    return called
      ? { ok: true, detail: '' }
      : { ok: false, detail: 'the model replied in text without calling the tool' };
  } catch (e) {
    const { redactForDisplay } = await import('./cloudModelCatalog');
    return { ok: false, detail: redactForDisplay(e instanceof Error ? e.message : String(e)) };
  }
}

/**
 * Get the currently configured cloud service based on user settings
 *
 * Reads from useAiSettingsStore to determine which provider to use.
 * Default is 'openrouter' for backward compatibility.
 */
/** The live recipient identity of one configured service. */
export function serviceRecipient(service: CloudService): CloudRecipient {
  const provider = service.getProviderName();
  return {
    provider,
    model: service.getModel(),
    endpoint: cloudEndpointIdentity(provider),
  };
}

function sameRecipient(a: CloudRecipient, b: CloudRecipient): boolean {
  return a.provider === b.provider && a.model === b.model && a.endpoint === b.endpoint;
}

export function getCloudService(): CloudService {
  // Isolated test-provider override wins over the configured provider: a
  // supported test instance routes to the override's adapter without editing
  // settings (see testProviderOverride.ts). Never active on a production root.
  if (testProviderOverride) return createCloudServiceFor(testProviderOverride.provider);
  const { cloudProvider } = useAiSettingsStore.getState();
  return createCloudServiceFor(cloudProvider);
}

/**
 * The configured primary, then every OTHER cloud provider that also holds
 * valid credentials — deduplicated, in a stable order.
 *
 * DeepSeek Direct is deliberately NOT appended for other primaries: adding it
 * merely because it exists would be a new fallback chain, and this pass adds a
 * provider, not a policy. When DeepSeek itself is the selected primary, the
 * ladder is the same one every primary uses — DeepSeek, then any other
 * configured cloud provider — and the row recorded in the AI requests panel
 * names the provider that actually answered.
 */
export function getCloudServicesInOrder(): CloudService[] {
  const primary = getCloudService();
  const candidates = [primary, new GeminiAdapter(), new OpenRouterAdapter()];
  const seen = new Set<string>();
  const ordered: CloudService[] = [];
  for (const svc of candidates) {
    const name = svc.getProviderName();
    if (seen.has(name)) continue;
    seen.add(name);
    if (svc.isConfigured()) ordered.push(svc);
  }
  return ordered;
}

/**
 * Cloud-to-cloud-to-local stability chain (v3.39.0): the user's configured
 * provider running out of quota (a daily free-tier cap, say) used to mean
 * every request quietly downgraded straight to the local CPU model, even
 * when a second cloud provider sat configured and unused. This tries the
 * primary, then any other configured cloud provider, before the CALLER's
 * own local fallback (routedChat.ts, agentController.ts, planningLayer.ts)
 * ever needs to run — cloud backs up cloud; local is the last resort.
 *
 * Use this for real operational chat/plan calls. Keep `getCloudService()`
 * (unwrapped, single-provider) for anything that must test or report on ONE
 * SPECIFIC provider — Settings' "Test Model" button and the header status
 * dots would be lying about which provider actually answered if this
 * silently substituted a different one on failure.
 */
export function getCloudServiceWithFallback(options?: {
  allowedRecipients?: CloudRecipient[];
}): CloudService {
  const services = getCloudServicesInOrder();
  if (options?.allowedRecipients) {
    // A constrained call must stay wrapped even when only one service is
    // configured: the wrapper is what refuses a recipient the user did not
    // authorize, and what re-checks a changed endpoint at dispatch time.
    return new FallbackCloudService(
      services.length > 0 ? services : [getCloudService()],
      options.allowedRecipients
    );
  }
  if (services.length <= 1) return services[0] ?? getCloudService();
  return new FallbackCloudService(services);
}

/**
 * One extra pass over the provider ladder, and only when the previous pass
 * produced nothing at all.
 *
 * `MALFORMED_FUNCTION_CALL` / `finish_reason=error` are intermittent upstream
 * faults, not request defects — the identical turn succeeded and failed on
 * separate attempts in the same session. A retry is safe precisely because
 * nothing reached the caller: no text was yielded and no tool call was parsed,
 * so there is no partial answer to duplicate and no write to repeat. A failure
 * AFTER the first chunk is never retried here (see `streamChat`), which is what
 * keeps exactly-once intact.
 */
const CLOUD_RETRY_ATTEMPTS = 2;
const CLOUD_RETRY_DELAY_MS = 500;
const retryDelay = () => new Promise((r) => setTimeout(r, CLOUD_RETRY_DELAY_MS));

class FallbackCloudService implements CloudService {
  constructor(
    private readonly services: CloudService[],
    private readonly allowedRecipients?: CloudRecipient[]
  ) {}

  /**
   * The attempts this authorization permits, with the CURRENT identity of each
   * service. A service added, removed, re-modelled or re-pointed since the
   * grant was created is not in the list, and if nothing remains the request
   * fails closed instead of sending to an unapproved destination.
   */
  private authorizedServices(): CloudService[] {
    if (!this.allowedRecipients) return this.services;
    const allowed = this.allowedRecipients;
    return this.services.filter((service) => {
      const live = serviceRecipient(service);
      return allowed.some((recipient) => sameRecipient(recipient, live));
    });
  }

  private assertAuthorized(services: CloudService[]): void {
    if (services.length === 0) {
      throw new Error(
        'Cloud authorization does not match the configured provider, model or endpoint; nothing was sent.'
      );
    }
  }

  // Representative of the PRIMARY candidate — these are identity/config
  // getters and setters, not "make a request" calls, so there is nothing to
  // retry across providers here.
  isConfigured(): boolean {
    return this.services.some((s) => s.isConfigured());
  }
  getModel(): string {
    return this.services[0]?.getModel() ?? '';
  }
  setApiKey(key: string): void {
    this.services[0]?.setApiKey(key);
  }
  setModel(model: string): void {
    this.services[0]?.setModel(model);
  }
  getProviderName(): CloudProvider {
    return this.services[0]?.getProviderName() ?? 'openrouter';
  }
  ping(): Promise<boolean> {
    return this.services[0]?.ping() ?? Promise.resolve(false);
  }

  async chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= CLOUD_RETRY_ATTEMPTS; attempt++) {
      const services = this.authorizedServices();
      this.assertAuthorized(services);
      for (const svc of services) {
        try {
          const response = await svc.chat(prompt, systemPrompt, options);
          // Attribute the answer to the provider that produced it. A fallback
          // is legitimate only when the caller can see WHO answered.
          return { ...response, provider: svc.getProviderName() };
        } catch (e) {
          lastError = e;
          console.warn(`[CloudFallback] ${svc.getProviderName()} chat failed — trying next candidate`, e);
        }
      }
      // Every configured provider failed. A completion call has no side effect
      // to repeat, so one more pass is safe when the cause looks transient.
      if (attempt < CLOUD_RETRY_ATTEMPTS && isRetryableCloudFailure(lastError)) {
        console.warn('[CloudFallback] all chat candidates failed — one bounded retry', lastError);
        await retryDelay();
        continue;
      }
      break;
    }
    throw lastError ?? new Error('No cloud provider configured');
  }

  async *streamChat(
    messages: CloudChatMessage[],
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= CLOUD_RETRY_ATTEMPTS; attempt++) {
      const services = this.authorizedServices();
      this.assertAuthorized(services);
      for (const svc of services) {
        let startedYielding = false;
        try {
          for await (const chunk of svc.streamChat(messages, {
            ...options,
            // Attribute the stream's identity to the candidate that is
            // actually running: a fallback provider must never be reported as
            // the configured primary.
            ...(options?.onProviderMetadata
              ? {
                  onProviderMetadata: (metadata) =>
                    options.onProviderMetadata?.({ ...metadata, provider: svc.getProviderName() }),
                }
              : {}),
          })) {
            startedYielding = true;
            yield chunk;
          }
          return;
        } catch (e) {
          lastError = e;
          // Once any output has reached the caller, splicing in a second
          // provider's continuation would produce a garbled, duplicated
          // answer — a mid-stream failure propagates exactly as it did before
          // this wrapper existed, letting the caller's own local fallback run.
          // Throwing here also means the outer retry NEVER runs after output:
          // exactly-once is preserved by construction, not by a check.
          if (startedYielding) throw e;
          console.warn(`[CloudFallback] ${svc.getProviderName()} stream failed before any output — trying next candidate`, e);
        }
      }
      // All candidates failed with nothing emitted — no text yielded, so no
      // tool call could have been parsed and no write begun. One bounded retry.
      if (attempt < CLOUD_RETRY_ATTEMPTS && isRetryableCloudFailure(lastError)) {
        console.warn('[CloudFallback] all stream candidates failed before any output — one bounded retry', lastError);
        await retryDelay();
        continue;
      }
      break;
    }
    throw lastError ?? new Error('No cloud provider configured');
  }
}

/**
 * Get cloud service synchronously (without React) - uses last known value
 * Useful for non-React contexts
 */
let cachedCloudProvider: CloudProvider = 'openrouter';

export function setCachedCloudProvider(provider: CloudProvider): void {
  cachedCloudProvider = provider;
}

export function getCloudServiceSync(): CloudService {
  return createCloudServiceFor(cachedCloudProvider);
}

/**
 * OpenAI-Compatible Adapter — speaks the OpenAI /v1/chat/completions REST API.
 *
 * Works with: OpenAI, LM Studio, Groq, vLLM, llama.cpp server, LocalAI,
 * Azure OpenAI, Mistral AI, Together AI, and any other OpenAI-compatible server.
 *
 * NOTE: fetch() calls go directly from the Tauri WebView renderer. For local
 * servers (e.g., http://localhost:1234) this works fine inside the Tauri window
 * because Tauri's WebView has fewer CORS restrictions than a browser. For remote
 * endpoints the same rules as openRouterService apply.
 */
class OpenAICompatibleAdapter implements CloudService {
  private get settings() {
    return useAiSettingsStore.getState();
  }

  private profile(): OpenAiStyleProfile {
    return {
      provider: 'openai-compatible',
      baseUrl: () => this.settings.customEndpointUrl.replace(/\/$/, '') || 'https://api.openai.com/v1',
      apiKey: () => this.settings.customEndpointApiKey || 'no-key',
      model: () => this.settings.customEndpointModel || 'gpt-4o',
    };
  }

  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    const model = options?.model || this.profile().model();
    return trackAiPerformance<any>(
      'openai-compatible',
      model,
      'chat',
      () => openAiStyleChat(this.profile(), prompt, systemPrompt, options),
      (response) => (response?.usage ? response.usage.total_tokens : 0) || 0,
      (response) =>
        response?.usage
          ? costForUsage('openai-compatible', model, {
              inputTokens: response.usage.prompt_tokens ?? 0,
              outputTokens: response.usage.completion_tokens ?? 0,
              reported: true,
            })
          : 0,
      (response) => (response?.usage ? response.usage.prompt_tokens : undefined),
    );
  }

  async *streamChat(
    messages: CloudChatMessage[],
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    const model = options?.model || this.profile().model();
    const startedAt = Date.now();
    let responseText = '';
    let failure: unknown;
    let reported: ProviderUsage | undefined;
    try {
      for await (const chunk of openAiStyleStream(this.profile(), messages, {
        ...options,
        onUsage: (u) => {
          reported = { ...u, reported: true };
        },
      })) {
        responseText += chunk;
        yield chunk;
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      void recordStreamPerformance({
        provider: 'openai-compatible',
        model,
        responseTimeMs: Date.now() - startedAt,
        responseText,
        usage: reported,
        error: failure,
        // A consumer that stopped reading does not make the stream a success.
        cancelled: options?.signal?.aborted === true,
      }).catch(console.warn); // never throw from a finally
    }
  }

  isConfigured(): boolean {
    return !!this.settings.customEndpointUrl.trim();
  }

  getModel(): string {
    return this.profile().model();
  }

  setApiKey(key: string): void {
    useAiSettingsStore.getState().updateSettings({ customEndpointApiKey: key });
  }

  setModel(model: string): void {
    useAiSettingsStore.getState().updateSettings({ customEndpointModel: model });
  }

  getProviderName(): 'openai-compatible' {
    return 'openai-compatible';
  }

  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.profile().baseUrl()}/models`, {
        headers: { Authorization: `Bearer ${this.profile().apiKey()}` },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

// ── DeepSeek Direct ───────────────────────────────────────────────────────────

/**
 * DeepSeek Direct — OpenAI-compatible at `https://api.deepseek.com`, model
 * `deepseek-flash` (DeepSeek-V4.1-Flash).
 *
 * The canonical id is `deepseek-flash`; the legacy `deepseek-v4-flash` alias is
 * accepted upstream but maps onto the same model and is deliberately NOT sent,
 * because the app must control which model it talks to (and billing follows).
 * Verified against https://api-docs.deepseek.com/quick_start/pricing, 2026-10-22.
 *
 * THINKING MODE — adaptive, explicit, never left to an upstream default:
 *   The API defaults to thinking mode at effort `high`, which is wrong for a
 *   latency-budgeted interactive turn. Atlas's reasoning policy decides per
 *   request: a plain conversation resolves to `none` (thinking DISABLED), while
 *   structured tool/document work starts at a low/high level from the task band
 *   even under Auto with no ceiling. A user ceiling or Manual level can pin it.
 *   The wire mapping is explicit in both directions — `thinking: { type:
 *   'disabled' }` when the policy resolved no thinking, otherwise `thinking:
 *   { type: 'enabled' }` plus `reasoning_effort`. A non-thinking request
 *   therefore cannot silently start thinking because the provider's default
 *   changed.
 *
 *   With `tools` present, the API requires the previous assistant turns'
 *   `reasoning_content` to be echoed back or it returns 400. The transport
 *   captures it (`onProviderReasoning`) and the native continuation carries it.
 */
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash';

/**
 * DeepSeek's documented effort vocabulary is `low | high | max` (plus `none` to
 * disable). The policy's canonical words are mapped onto it; an unranked word
 * never reaches this function (the capability layer refuses it), but if one did
 * the safe move is to leave thinking OFF rather than send a value the route has
 * not published.
 */
function deepSeekWireEffort(effort: string | null): 'low' | 'high' | 'max' | null {
  switch (String(effort ?? '').trim().toLowerCase()) {
    case 'low':
    case 'minimal':
      return 'low';
    case 'medium':
    case 'high':
    case 'xhigh':
      return 'high';
    case 'max':
    case 'maximal':
      return 'max';
    default:
      return null;
  }
}

function applyDeepSeekReasoning(body: Record<string, unknown>, effort: string | null): void {
  const wire = deepSeekWireEffort(effort);
  if (wire === null) {
    // Includes `none` and an unresolved policy. Explicit non-thinking mode.
    body.thinking = { type: 'disabled' };
    delete body.reasoning;
    delete body.reasoning_effort;
    return;
  }
  body.thinking = { type: 'enabled' };
  body.reasoning_effort = wire;
  // The OpenAI-compatible `reasoning` object is an OpenRouter field; never send
  // it to the Direct API.
  delete body.reasoning;
}

let deepSeekApiKey = '';
let deepSeekModel = DEEPSEEK_DEFAULT_MODEL;

/** In-memory credentials, hydrated from the encrypted DB row at boot. */
export function setDeepSeekCredentials(key?: string, model?: string): void {
  if (typeof key === 'string') {
    // A decrypt/encrypt failure marker is non-empty and would pass
    // `isConfigured()`; never install it as a live key (see credentialState.ts).
    deepSeekApiKey = credentialStateOf(key) === 'usable' ? key : '';
    if (key && deepSeekApiKey === '') {
      console.warn('[DeepSeek] Refused to install a non-usable credential (decrypt/encrypt marker)');
    }
  }
  if (typeof model === 'string' && model.trim()) deepSeekModel = model.trim();
}

class DeepSeekAdapter implements CloudService {
  private profile(): OpenAiStyleProfile {
    return {
      provider: 'deepseek',
      baseUrl: () => DEEPSEEK_BASE_URL,
      apiKey: () => deepSeekApiKey,
      model: () => deepSeekModel,
      mapReasoning: applyDeepSeekReasoning,
    };
  }

  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    const model = options?.model || deepSeekModel;
    return trackAiPerformance<any>(
      'deepseek',
      model,
      'chat',
      () => openAiStyleChat(this.profile(), prompt, systemPrompt, options),
      (response) => (response?.usage ? response.usage.total_tokens : 0) || 0,
      (response) =>
        response?.usage
          ? costForUsage('deepseek', model, {
              inputTokens: response.usage.prompt_tokens ?? 0,
              outputTokens: response.usage.completion_tokens ?? 0,
              reported: true,
            })
          : 0,
      (response) => (response?.usage ? response.usage.prompt_tokens : undefined),
    );
  }

  async *streamChat(
    messages: CloudChatMessage[],
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    const model = options?.model || deepSeekModel;
    const startedAt = Date.now();
    let responseText = '';
    let failure: unknown;
    let reported: ProviderUsage | undefined;
    try {
      for await (const chunk of openAiStyleStream(this.profile(), messages, {
        ...options,
        onUsage: (u) => {
          reported = { ...u, reported: true };
        },
      })) {
        responseText += chunk;
        yield chunk;
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      void recordStreamPerformance({
        provider: 'deepseek',
        model,
        responseTimeMs: Date.now() - startedAt,
        responseText,
        usage: reported,
        error: failure,
        // A consumer that stopped reading does not make the stream a success.
        cancelled: options?.signal?.aborted === true,
      }).catch(console.warn); // never throw from a finally
    }
  }

  isConfigured(): boolean {
    return credentialStateOf(deepSeekApiKey) === 'usable';
  }

  getModel(): string {
    return deepSeekModel;
  }

  setApiKey(key: string): void {
    setDeepSeekCredentials(key);
  }

  setModel(model: string): void {
    setDeepSeekCredentials(undefined, model);
  }

  getProviderName(): 'deepseek' {
    return 'deepseek';
  }

  async ping(): Promise<boolean> {
    if (!deepSeekApiKey) return false;
    try {
      const res = await fetch(`${DEEPSEEK_BASE_URL}/models`, {
        headers: { Authorization: `Bearer ${deepSeekApiKey}` },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

/**
 * OpenRouter Adapter — wraps openRouterService to match CloudService interface
 */
class OpenRouterAdapter implements CloudService {
  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    return trackAiPerformance(
      'openrouter',
      options?.model || openRouterService.getModel(),
      'chat',
      () => openRouterService.chat(prompt, systemPrompt, options as OpenRouterChatOptions),
      (response) => calculateOpenRouterTokens(response) || 0,
      (response) =>
        calculateOpenRouterCost(response, options?.model || openRouterService.getModel()) || 0,
      (response) => (openRouterUsage(response).reported ? openRouterUsage(response).inputTokens : undefined)
    );
  }

  async *streamChat(
    messages: CloudChatMessage[],
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    const model = options?.model || openRouterService.getModel();
    // Real wall-clock. The previous shape timed a synthetic resolve, so every
    // streamed turn logged 0ms — and logged success from a `finally` even when
    // the stream had just thrown, then logged a contradicting failure from the
    // outer catch. One request, one row, the duration it actually took.
    const startedAt = Date.now();
    let responseText = '';
    let failure: unknown;
    // Provider-reported split, when the transport supplies it. Absent → the
    // accounting falls back to an output-only estimate and says so.
    let reported: ProviderUsage | undefined;

    try {
      for await (const chunk of openRouterService.streamChat(messages, {
        ...(options as OpenRouterChatOptions),
        onUsage: (u) => {
          reported = { ...u, reported: true };
        },
      })) {
        responseText += chunk;
        yield chunk;
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      void recordStreamPerformance({
        provider: 'openrouter',
        model,
        responseTimeMs: Date.now() - startedAt,
        responseText,
        usage: reported,
        error: failure,
        // A consumer that stopped reading does not make the stream a success.
        cancelled: options?.signal?.aborted === true,
      }).catch(console.warn); // never throw from a finally
    }
  }

  isConfigured(): boolean {
    return openRouterService.isConfigured();
  }

  getModel(): string {
    return openRouterService.getModel();
  }

  setApiKey(key: string): void {
    openRouterService.setApiKey(key);
  }

  setModel(model: string): void {
    openRouterService.setModel(model);
  }

  getProviderName(): 'openrouter' {
    return 'openrouter';
  }

  async ping(): Promise<boolean> {
    if (!openRouterService.isConfigured()) return false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch('https://openrouter.ai/api/v1/models?limit=1', {
        headers: { Authorization: `Bearer ${(openRouterService as any).apiKey ?? ''}` },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }
}

/**
 * Gemini Adapter — wraps geminiService to match CloudService interface
 */
class GeminiAdapter implements CloudService {
  chat(prompt: string, systemPrompt?: string, options?: CloudChatOptions): Promise<CloudResponse> {
    return trackAiPerformance(
      'gemini',
      options?.model || geminiService.getModel(),
      'chat',
      () => geminiService.chat(prompt, systemPrompt, options as GeminiChatOptions),
      (response) => calculateGeminiTokens(response) || 0,
      (response) => calculateGeminiCost(response, options?.model || geminiService.getModel()) || 0,
      (response) => (geminiUsage(response).reported ? geminiUsage(response).inputTokens : undefined)
    );
  }

  async *streamChat(
    messages: CloudChatMessage[],
    options?: CloudChatOptions
  ): AsyncGenerator<string, void, unknown> {
    const model = options?.model || geminiService.getModel();
    // Same correction as the OpenRouter adapter above — see the comment there.
    const startedAt = Date.now();
    let responseText = '';
    let failure: unknown;
    let reported: ProviderUsage | undefined;

    try {
      for await (const chunk of geminiService.streamChat(messages, {
        ...(options as GeminiChatOptions),
        onUsage: (u) => {
          reported = { ...u, reported: true };
        },
      })) {
        responseText += chunk;
        yield chunk;
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      void recordStreamPerformance({
        provider: 'gemini',
        model,
        responseTimeMs: Date.now() - startedAt,
        responseText,
        usage: reported,
        error: failure,
        // A consumer that stopped reading does not make the stream a success.
        cancelled: options?.signal?.aborted === true,
      }).catch(console.warn); // never throw from a finally
    }
  }

  isConfigured(): boolean {
    return geminiService.isConfigured();
  }

  getModel(): string {
    return geminiService.getModel();
  }

  setApiKey(key: string): void {
    geminiService.setApiKey(key);
  }

  setModel(model: string): void {
    geminiService.setModel(model);
  }

  getProviderName(): 'gemini' {
    return 'gemini';
  }

  async ping(): Promise<boolean> {
    if (!geminiService.isConfigured()) return false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const apiKey = (geminiService as any).apiKey ?? '';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}&pageSize=1`,
        { signal: ctrl.signal }
      );
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }
}

/**
 * Load cloud service credentials and models from the Rust DB and apply them to
 * the in-memory service singletons.
 *
 * BOTH provider keys are always set (not gated on the current cloudProvider) so
 * the user can switch between providers mid-session without needing a save or
 * restart. This is the single source of truth for cloud service initialization
 * and should be called:
 *   1. In agentController._doInitialize()  — covers every page load
 *   2. In ChatInterface.tsx useEffect      — redundant but harmless, keeps in sync
 */
/**
 * Install a hydrated credential only when it is USABLE, and record the distinct
 * "stored but could not be decrypted" state otherwise.
 *
 * A `__DECRYPTION_FAILED__:` marker is not "no key configured" and must never be
 * installed as a live key: it is non-empty, so `isConfigured()` would report
 * true and the marker would travel to the provider as the API key — turning a
 * local salt mismatch into a misleading 401/403. The distinct state is recorded
 * so the status chip can say so (see credentialState.ts / cloudHealth.ts).
 */
function hydrateProviderCredential(
  provider: string,
  raw: unknown,
  install: (key: string) => void,
): void {
  if (typeof raw !== 'string' || raw.length === 0) return;
  const state = credentialStateOf(raw);
  if (state === 'usable') {
    install(raw);
    return;
  }
  recordProviderHealth(provider, 'CREDENTIAL_DECRYPT_FAILED', credentialStateLabel(state));
  console.warn(
    `[CloudProviderFactory] ${provider}: stored credential ${credentialStateLabel(state)} — not installing`,
  );
}

export async function initCloudServicesFromDB(): Promise<void> {
  try {
    const settings = await tauriAdapter.invoke<any>('settings:get', undefined);
    if (!settings) return;

    // --- OpenRouter ---
    hydrateProviderCredential('openrouter', settings.openRouterApiKey, (k) => openRouterService.setApiKey(k));
    // The intended default cloud route is the PINNED DeepSeek 1017 snapshot.
    // An explicitly stored model wins; only an OpenRouter selection with no
    // stored model is "unconfigured" (see `defaultCloudRoute`). This never
    // writes settings, so the production user's own selection is untouched.
    {
      const selection = resolveCloudSelection({
        cloudProvider: settings.cloudProvider,
        openRouterModel: settings.openRouterModel,
        geminiModel: settings.geminiModel,
        deepseekModel: settings.deepseekModel,
      });
      const OR_DEFAULT = 'google/gemini-3.1-flash-lite';
      const correctedORModel = resolveOpenRouterModel(settings.openRouterModel)
        .replace('arcee-ai/arcee-trinity-large-preview:free', OR_DEFAULT)
        .replace('arcee-ai/trinity-large-preview:free', OR_DEFAULT)
        .replace('arcee-ai/arcee-trinity-mini:free', OR_DEFAULT)
        .replace('arcee-ai/trinity-mini:free', OR_DEFAULT)
        .replace('nousresearch/hermes-3-llama-3.1-405b:free', OR_DEFAULT)
        .replace('google/gemini-flash-2.0', OR_DEFAULT)
        // OpenRouter retired the Gemini 2.5 line (moved to 3.x) — auto-heal saved
        // dead ids so cloud mode keeps working without the user re-picking a model.
        // flash-lite replacement MUST precede the flash one (substring) to avoid
        // mangling "...flash-lite" into "...3.5-flash-lite".
        .replace('google/gemini-2.5-flash-lite', 'google/gemini-3.1-flash-lite')
        .replace('google/gemini-2.5-flash', 'google/gemini-3.5-flash');
      openRouterService.setModel(correctedORModel);
      // Learn the model's reasoning profile before the first request needs it,
      // so a reasoning model is bounded from the start (see `boundedReasoningEffort`).
      void prewarmReasoningProfile(correctedORModel);
      console.log(
        `[CloudProviderFactory] Cloud selection: ${selection.provider}/${selection.model} (${selection.source})`
      );
    }

    // --- Gemini Direct ---
    hydrateProviderCredential('gemini', settings.geminiApiKey, (k) => geminiService.setApiKey(k));
    if (settings.geminiModel) {
      // Current free-tier-friendly default. Google retired/superseded the 2.x/1.5
      // preview line with Gemini 3.x; migrate any saved old id up to the current
      // flash-lite so direct-Gemini free-tier mode keeps working and stays current.
      // ORDER MATTERS: replace more-specific suffixes before their substrings, and
      // flash-lite before flash (flash is a substring of flash-lite).
      const GEM_DEFAULT = 'gemini-3.1-flash-lite';
      const migratedGeminiModel = (settings.geminiModel as string)
        .replace('gemini-2.5-flash-preview-05-20', GEM_DEFAULT)
        .replace('gemini-2.5-flash-lite-preview-06-17', GEM_DEFAULT)
        .replace('gemini-2.0-flash-exp', GEM_DEFAULT)
        .replace('gemini-2.0-flash-001', GEM_DEFAULT)
        .replace('gemini-2.0-flash-lite', GEM_DEFAULT)
        .replace('gemini-2.0-flash', GEM_DEFAULT)
        .replace('gemini-1.5-flash-8b', GEM_DEFAULT)
        .replace('gemini-1.5-flash', GEM_DEFAULT)
        .replace('gemini-2.5-flash-lite', GEM_DEFAULT)
        .replace('gemini-2.5-flash', 'gemini-3.5-flash');
      geminiService.setModel(migratedGeminiModel);
    }

    // --- DeepSeek Direct (schema v37) ---
    // Durable home: the encrypted `deepseek_api_key` column. In-memory only in
    // the renderer — never localStorage, never logs.
    hydrateProviderCredential('deepseek', settings.deepseekApiKey, (k) => setDeepSeekCredentials(String(k)));
    const deepSeekModelId = String(settings.deepseekModel || DEEPSEEK_DEFAULT_MODEL);
    setDeepSeekCredentials(undefined, deepSeekModelId);
    // Learn the route's LIVE effort levels and tool capability before the first
    // turn needs them. `/models` is two entries; without this the first requests
    // would keep the conservative textual/tool-off fallback until Settings was
    // opened. Fire-and-forget, and a failure simply degrades to that fallback.
    if (
      typeof settings.deepseekApiKey === 'string' &&
      credentialStateOf(settings.deepseekApiKey) === 'usable'
    ) {
      void prewarmReasoningProfile(deepSeekModelId, {
        provider: 'deepseek',
        key: settings.deepseekApiKey,
      });
    }

    // --- Custom OpenAI-compatible endpoint key ---
    // Durable home is the encrypted `openai_api_key` column (the dormant column
    // that has existed since v1). It used to live in the persisted zustand
    // store — a real key in localStorage — and the store migration v31 clears
    // that copy; this is what hydrates it back, in memory, at boot.
    if (settings.openaiApiKey) {
      useAiSettingsStore.getState().updateSettings({ customEndpointApiKey: String(settings.openaiApiKey) });
    }

    // --- Cached provider ---
    if (settings.cloudProvider) {
      setCachedCloudProvider(settings.cloudProvider as CloudProvider);
    }

    console.log(
      '[CloudProviderFactory] Cloud services initialized from DB. Provider:',
      settings.cloudProvider || 'openrouter'
    );

    // Hydration may have installed the stored (possibly undecryptable) credential
    // for the override's provider; re-assert the in-memory test override last.
    if (testProviderOverride) installTestProviderOverride();
  } catch (e) {
    // Non-fatal — app continues with in-memory defaults
    console.warn('[CloudProviderFactory] initCloudServicesFromDB failed:', e);
  }
}

/**
 * Helper to check if any cloud provider is configured
 */
export function isAnyCloudConfigured(): boolean {
  if (testProviderOverride) {
    return createCloudServiceFor(testProviderOverride.provider).isConfigured();
  }
  const { cloudProvider } = useAiSettingsStore.getState();
  if (cloudProvider === 'openai-compatible') return new OpenAICompatibleAdapter().isConfigured();
  if (cloudProvider === 'deepseek') return new DeepSeekAdapter().isConfigured();
  return openRouterService.isConfigured() || geminiService.isConfigured();
}

/**
 * Helper to get the currently configured provider name
 */
export function getCurrentProviderName(): string {
  const { cloudProvider } = useAiSettingsStore.getState();
  return cloudProvider;
}
